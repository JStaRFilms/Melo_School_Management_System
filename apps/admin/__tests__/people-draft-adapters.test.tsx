import { afterEach, expect, it, vi } from "vitest";
import { parseDraftPayload } from "@school/shared/drafts";

const mocks = vi.hoisted(() => ({
  server: null as null | Record<string, unknown>,
  begin: vi.fn(),
  save: vi.fn(),
  discard: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: () => mocks.server,
  useMutation: (reference: object) => {
    const symbol = Object.getOwnPropertySymbols(reference)[0];
    const name = symbol ? String((reference as Record<symbol, unknown>)[symbol]) : "";
    if (name.endsWith(":beginFormDraft")) return mocks.begin;
    if (name.endsWith(":saveFormDraft")) return mocks.save;
    if (name.endsWith(":discardFormDraft")) return mocks.discard;
    throw new Error(`Unexpected mutation ${name}`);
  },
}));

afterEach(() => {
  mocks.server = null;
  vi.clearAllMocks();
});

const schoolId = "school-one" as never;
const payload = parseDraftPayload("staff_onboarding", {
  name: "Synthetic Teacher",
  email: "teacher@example.test",
});

it("rejects credential and raw-file shaped people payloads", () => {
  expect(() => parseDraftPayload("student_onboarding", {
    firstName: "Synthetic",
    temporaryPassword: "must-not-persist",
  })).toThrow();
  expect(() => parseDraftPayload("family_onboarding", {
    studentFirstName: "Synthetic",
    photoStorageId: "raw-upload",
  })).toThrow();
  expect(() => parseDraftPayload("staff_onboarding", {
    name: "Synthetic Teacher",
    email: "teacher@example.test",
    credentialSummary: { password: "must-not-persist" },
  })).toThrow();
});
