import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { NextRequest } from "next/server";
import { proxy as portalProxy } from "../../portal/proxy";
import { getWorkspaceFaviconBranding } from "@school/auth/src/tenant-favicon-server";
import { faviconBranchForSession } from "@school/shared/tenant-favicon";

const query = vi.hoisted(() => vi.fn());
vi.mock("convex/nextjs", () => ({ fetchQuery: query }));
const branding = { schoolId: "schoolb", status: "active", logoUrl: "https://qa.example.test/icon.png", logoUpdatedAt: 12 };
const access = (schoolId: string) => ({ state: "ready", authSessionId: "session1", branch: { schoolId, status: "active" }, compatibility: { mode: "canonical" } });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://qa.example.test");
  query.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("server tenant favicon resolution", () => {
  it("checks a staff branch hint with the current token before reading its branding", async () => {
    query.mockResolvedValueOnce(access("schoola")).mockResolvedValueOnce(access("schoolb")).mockResolvedValueOnce(branding);
    expect(await getWorkspaceFaviconBranding("test-token", {
      kind: "staff", schoolForSession: session => faviconBranchForSession("session1.schoolb", session),
    })).toBe(branding);
    expect(query.mock.calls.map(([ref, args]) => [getFunctionName(ref), args])).toEqual([
      ["functions/auth:getViewerAccess", {}],
      ["functions/auth:getViewerAccess", { schoolId: "schoolb" }],
      ["functions/academic/schoolBranding:getCurrentSchoolBranding", { schoolId: "schoolb" }],
    ]);
    expect(query.mock.calls.every(([, , options]) => options.token === "test-token")).toBe(true);
  });

  it("does not render a favicon for a denied branch hint", async () => {
    query.mockResolvedValueOnce(access("schoola")).mockResolvedValueOnce({ state: "forbidden" });
    expect(await getWorkspaceFaviconBranding("test-token", { kind: "staff", schoolForSession: () => "schoolb" })).toBeUndefined();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("takes the Portal hint from the requested student, not a supplied header", () => {
    const headers = { "x-melo-favicon-student": "injected" };
    const request = (search: string) => new NextRequest(`https://portal.example.test/${search}`, { headers });
    const supplied = (search: string) => portalProxy(request(search)).headers.get("x-middleware-request-x-melo-favicon-student");
    expect(supplied("")).toBeNull();
    expect(supplied("?studentId=studentb")).toBe("studentb");
    expect(supplied("?studentId=invalid%2Fvalue")).toBe("!");
  });

  it("takes the Portal school only from the authorized student context", async () => {
    query.mockResolvedValueOnce({ schoolId: "schoolb" }).mockResolvedValueOnce(branding);
    expect(await getWorkspaceFaviconBranding("test-token", { kind: "portal", studentId: "studentb" })).toBe(branding);
    expect(query.mock.calls.map(([ref, args]) => [getFunctionName(ref), args])).toEqual([
      ["functions/portal:getPortalShellContext", { studentId: "studentb" }],
      ["functions/academic/schoolBranding:getCurrentSchoolBranding", { schoolId: "schoolb" }],
    ]);
  });
});
