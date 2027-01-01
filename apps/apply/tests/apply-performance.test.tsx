import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthPanel,
  findNextOfferingTransitionAt,
  GuardianAccount,
  GuardianApplication,
  IntakeLanding,
  SchoolLanding,
} from "../components/AdmissionsApply";
import { ApplyProvider } from "../lib/ApplyProvider";

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  createIdentity: vi.fn(),
  signOut: vi.fn(),
  setEnabled: vi.fn(),
  setScope: vi.fn(),
  clear: vi.fn(),
  session: null as { user: { id: string; email: string; name: string }; session: { id: string } } | null,
  convexAuthenticated: true,
}));

vi.mock("convex/react", () => ({
  ConvexReactClient: class {
    constructor(public url: string) {}
  },
  useQuery: mocks.useQuery,
  useMutation: () => mocks.createIdentity,
  useAction: () => vi.fn(),
  useConvexAuth: () => ({ isAuthenticated: mocks.convexAuthenticated, isLoading: false }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}));

vi.mock("@school/auth", () => ({
  BetterAuthConvexProvider: ({ children }: { children: React.ReactNode }) => children,
  useWarmQueryCache: () => ({
    setEnabled: mocks.setEnabled,
    setScope: mocks.setScope,
    clear: mocks.clear,
    idleSize: 0,
    hits: 0,
    evictions: 0,
    dispose: vi.fn(),
  }),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: mocks.session, isPending: false }),
    signOut: mocks.signOut,
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
  mocks.useQuery.mockReset();
  mocks.createIdentity.mockReset();
  mocks.signOut.mockReset();
  mocks.setEnabled.mockReset();
  mocks.setScope.mockReset();
  mocks.clear.mockReset();
  mocks.session = null;
  mocks.convexAuthenticated = true;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("apply offering boundary scheduling", () => {
  it("computes earliest future opensAt or closesAt+1 boundary", () => {
    expect(findNextOfferingTransitionAt(1_000, [{ opensAt: 500, closesAt: 900 }])).toBeNull();
    expect(findNextOfferingTransitionAt(1_000, [{ opensAt: 5_000, closesAt: 9_000 }])).toBe(5_000);
    expect(findNextOfferingTransitionAt(5_000, [{ opensAt: 5_000, closesAt: 9_000 }])).toBe(9_001);
    expect(
      findNextOfferingTransitionAt(5_000, [
        { opensAt: 12_000, closesAt: 20_000, priceTransitionAt: 7_500 },
        { opensAt: 4_000, closesAt: 9_000 },
      ]),
    ).toBe(7_500);
    expect(
      findNextOfferingTransitionAt(5_000, [
        { opensAt: 4_000, closesAt: 20_000 },
        { nextTransitionAt: 6_000 },
      ]),
    ).toBe(6_000);
  });

  it("does not poll every 30s on SchoolLanding and fires once at the exact opensAt boundary", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    mocks.useQuery.mockImplementation((ref, args) => {
      if (getFunctionName(ref) === "functions/admissions/catalogue:listPublishedOfferings") {
        const now = (args as { now: number }).now;
        return {
          available: true,
          school: { schoolId: "s1", slug: "demo", name: "Demo", primaryColor: "#111", accentColor: "#222" },
          offerings: [
            {
              intakeSlug: "fall",
              intakeName: "Fall 2027",
              cycleLabel: "2027",
              availability: now < 1_120_000 ? "upcoming" : "open",
              opensAt: 1_120_000,
              closesAt: 1_600_000,
              programmeName: "Primary",
              productSlug: null,
              productName: null,
              amountMinor: null,
              currency: null,
              feeDisclosure: null,
              refundPolicyKey: null,
            },
          ],
        };
      }
      return null;
    });

    render(<SchoolLanding schoolSlug="demo" />);
    const offeringCalls = () =>
      mocks.useQuery.mock.calls
        .filter(([ref]) => getFunctionName(ref) === "functions/admissions/catalogue:listPublishedOfferings")
        .map(([, args]) => (args as { now: number }).now);

    expect(offeringCalls()).toEqual([1_000_000]);

    // Advancing 90s (would have triggered 3 polls under old 30s setInterval) issues ZERO new queries.
    act(() => {
      vi.advanceTimersByTime(90_000);
    });
    expect(offeringCalls()).toEqual([1_000_000]);

    // Advancing remaining 30s to opensAt (1_120_000) fires exactly once!
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(offeringCalls().at(-1)).toBe(1_120_000);
    expect(screen.getByText("open")).toBeInTheDocument();
  });

  it("flips IntakeLanding to closed right after closesAt without 30s polling", () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    mocks.useQuery.mockImplementation((ref, args) => {
      if (getFunctionName(ref) === "functions/admissions/catalogue:getPublishedOffering") {
        const now = (args as { now: number }).now;
        const closed = now > 2_090_000;
        const link = {
          version: "1" as const,
          schoolSlug: "demo",
          href: "/s/demo/i/fall",
          availability: closed ? ("closed" as const) : ("open" as const),
          intakeSlug: "fall",
          opensAt: 1_900_000,
          closesAt: 2_090_000,
        };
        if (closed) return { available: false as const, link };
        return {
          available: true as const,
          link,
          school: { slug: "demo", name: "Demo" },
          programme: { slug: "p", name: "Primary", description: null },
          intake: { slug: "fall", name: "Fall", cycleLabel: "2027", opensAt: 1_900_000, closesAt: 2_090_000, startsAt: null },
          product: { slug: "fee", name: "Fee" },
          price: { amountMinor: 1000, currency: "NGN", feeDisclosure: "Fee", refundPolicyKey: "none" },
          form: { schemaVersion: "1", fields: [], requirements: [] },
          declaration: { title: "Decl", body: "Body", purpose: "Purpose", version: 1 },
        };
      }
      return null;
    });

    render(<IntakeLanding schoolSlug="demo" intakeSlug="fall" />);
    const calls = () =>
      mocks.useQuery.mock.calls
        .filter(([ref]) => getFunctionName(ref) === "functions/admissions/catalogue:getPublishedOffering")
        .map(([, args]) => (args as { now: number }).now);

    expect(calls()).toEqual([2_000_000]);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(calls()).toEqual([2_000_000]);

    act(() => {
      vi.advanceTimersByTime(30_001);
    });
    expect(calls().at(-1)).toBe(2_090_001);
    expect(screen.getByText("Intake unavailable")).toBeInTheDocument();
  });
});

describe("apply warm-cache scope isolation and cached guardian readiness", () => {
  it("scopes warmQueryCache to user:session and disables it before signOut", async () => {
    const events: string[] = [];
    mocks.setEnabled.mockImplementation((enabled: boolean) => events.push(`setEnabled:${enabled}`));
    mocks.signOut.mockImplementation(async () => {
      events.push("signOut");
    });
    mocks.session = {
      user: { id: "guardian-1", email: "g1@example.test", name: "Guardian One" },
      session: { id: "sess-1" },
    };

    render(
      <ApplyProvider>
        <AuthPanel schoolSlug="demo" />
      </ApplyProvider>,
    );

    expect(mocks.setEnabled).toHaveBeenCalledWith(true);
    expect(mocks.setScope).toHaveBeenCalledWith("guardian-1:sess-1");

    events.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledOnce());
    expect(events).toEqual(["setEnabled:false", "signOut"]);
  });

  it("caches verified guardian identity across route transitions for the same (userId, sessionId)", async () => {
    mocks.session = {
      user: { id: "guardian-1", email: "g1@example.test", name: "Guardian One" },
      session: { id: "sess-1" },
    };
    mocks.createIdentity.mockResolvedValue({
      guardianId: "g1",
      normalizedEmail: "g1@example.test",
      emailVerifiedAt: 1,
    });
    mocks.useQuery.mockImplementation((ref, args) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(ref);
      if (name === "functions/admissions/guardian:listWorkspaceBySlug") {
        return { schoolId: "s1", entitlements: [], applications: [], attempts: [] };
      }
      if (name === "functions/admissions/applications:getOwnedApplicationByPublicId") {
        return null;
      }
      return null;
    });

    const { rerender } = render(
      <ApplyProvider>
        <GuardianAccount schoolSlug="demo" />
      </ApplyProvider>,
    );

    await waitFor(() => expect(mocks.createIdentity).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        mocks.useQuery.mock.calls.some(
          ([ref, args]) =>
            getFunctionName(ref) === "functions/admissions/guardian:listWorkspaceBySlug" &&
            args !== "skip",
        ),
      ).toBe(true),
    );

    // Navigate from GuardianAccount -> GuardianApplication under the same ApplyProvider.
    rerender(
      <ApplyProvider>
        <GuardianApplication schoolSlug="demo" publicId="APP-001" />
      </ApplyProvider>,
    );

    // Must NOT call getOrCreateGuardianIdentity again and must immediately query owned application.
    expect(mocks.createIdentity).toHaveBeenCalledTimes(1);
    expect(
      mocks.useQuery.mock.calls.some(
        ([ref, args]) =>
          getFunctionName(ref) === "functions/admissions/applications:getOwnedApplicationByPublicId" &&
          args !== "skip",
      ),
    ).toBe(true);
    expect(screen.getByText("Application unavailable")).toBeInTheDocument();

    // Switching user/session resets cached readiness and calls getOrCreateGuardianIdentity once for the new session.
    mocks.session = {
      user: { id: "guardian-2", email: "g2@example.test", name: "Guardian Two" },
      session: { id: "sess-2" },
    };
    rerender(
      <ApplyProvider>
        <GuardianAccount schoolSlug="demo" />
      </ApplyProvider>,
    );
    await waitFor(() => expect(mocks.createIdentity).toHaveBeenCalledTimes(2));
    expect(mocks.setScope).toHaveBeenLastCalledWith("guardian-2:sess-2");
  });

  it("shows verification recovery controls when guardian identity fails and recovers on retry", async () => {
    mocks.session = {
      user: { id: "guardian-unverified", email: "pending@example.test", name: "Pending Guardian" },
      session: { id: "sess-unverified" },
    };
    mocks.createIdentity
      .mockRejectedValueOnce(new Error("VERIFICATION_REQUIRED"))
      .mockResolvedValueOnce({
        guardianId: "g-ok",
        normalizedEmail: "pending@example.test",
        emailVerifiedAt: 1,
      });
    mocks.useQuery.mockImplementation((ref, args) => {
      if (args === "skip") return undefined;
      if (getFunctionName(ref) === "functions/admissions/guardian:listWorkspaceBySlug") {
        return { schoolId: "s1", entitlements: [], applications: [], attempts: [] };
      }
      return null;
    });

    render(
      <ApplyProvider>
        <GuardianAccount schoolSlug="demo" />
      </ApplyProvider>,
    );

    expect(
      await screen.findByRole("button", { name: "Resend verification email" }),
    ).toBeInTheDocument();
    const retryButton = screen.getByRole("button", { name: "Retry verified identity" });
    fireEvent.click(retryButton);

    await waitFor(() => expect(mocks.createIdentity).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Resend verification email" })).toBeNull(),
    );
  });
});
