import { hashPassword } from "better-auth/crypto";
import betterAuthSchema from "../../node_modules/@convex-dev/better-auth/src/component/schema";
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { api, components, internal } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import schema from "../../schema";

const retiredFixture = "test-only-retired-preset";
vi.mock("./retiredPortalPassword", () => ({ readRetiredPortalPassword: () => retiredFixture }));
const root = new URL("../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../**/*.ts", "!../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const authModules = import.meta.glob("../../node_modules/@convex-dev/better-auth/src/component/**/*.ts");
const adapter = components.betterAuth.adapter;
const ops = internal.functions.platform.legacyPortalCredentials;
const issuer = "https://deployment-auth.test";
const personalPassword = "fixture-personal-change";
const replacement = "fixture-new-password-123";
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

async function fixture() {
  vi.stubEnv("BETTER_AUTH_SECRET", "fixture-only-better-auth-key-at-least-thirty-two-characters");
  vi.stubEnv("TRUSTED_ORIGINS", "https://portal.example.test");
  vi.stubEnv("CONVEX_SITE_URL", issuer);
  const t = convexTest(schema, modules);
  t.registerComponent("betterAuth", betterAuthSchema, authModules);
  const now = 1_000;
  const { schoolId, otherSchoolId } = await t.run(async ({ db }) => ({
    schoolId: await db.insert("schools", { name: "School", slug: "school", status: "active", createdAt: now, updatedAt: now }),
    otherSchoolId: await db.insert("schools", { name: "Other School", slug: "other", status: "active", createdAt: now, updatedAt: now }),
  }));
  const retiredHash = await hashPassword(retiredFixture);
  const personalHash = await hashPassword(personalPassword);

  const addUser = (email: string, role: Doc<"users">["role"], password = retiredHash, mixedRole = false) => t.run(async (ctx) => {
    const authUser: unknown = await ctx.runMutation(adapter.create, { input: { model: "user",
      data: { email, name: "Fixture", emailVerified: true, createdAt: now, updatedAt: now } } });
    if (!authUser || typeof authUser !== "object" || !("_id" in authUser) || typeof authUser._id !== "string") throw new Error("Missing test auth ID");
    const authId = authUser._id;
    await ctx.runMutation(adapter.create, { input: { model: "account", data: {
      userId: authId, accountId: authId, providerId: "credential", password, createdAt: now, updatedAt: now,
    } } });
    await ctx.runMutation(adapter.create, { input: { model: "session", data: {
      userId: authId, token: `fixture-session-${authId}`, expiresAt: Date.now() + 60_000, createdAt: now, updatedAt: now,
    } } });
    const tokenIdentifier = `${issuer}|${authId}`;
    const member = { schoolId, authId, authTokenIdentifier: tokenIdentifier, email, name: "Fixture", role, createdAt: now, updatedAt: now };
    const userId = await ctx.db.insert("users", member);
    if (mixedRole) await ctx.db.insert("users", { ...member, schoolId: otherSchoolId, role: "teacher" });
    return { userId, authId, email, tokenIdentifier };
  });
  const authState = (authId: string) => t.run(async (ctx) => ({
    account: await ctx.runQuery(adapter.findOne, { model: "account", where: [{ field: "userId", value: authId }] }),
    session: await ctx.runQuery(adapter.findOne, { model: "session", where: [{ field: "userId", value: authId }] }),
  }));
  const request = (path: string, body: Record<string, unknown>) => t.fetch(`/api/auth/${path}`, {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", origin: "https://portal.example.test" },
  });
  const signIn = (email: string, password: string) => request("sign-in/email", { email, password });
  return { t, schoolId, addUser, authState, request, signIn, personalHash };
}

test("previews, invalidates and revokes only matched pure portal credentials; both recovery paths retain the account", async () => {
  const f = await fixture();
  const parent = await f.addUser("parent@example.test", "parent");
  const local = await f.addUser("student@demo.students.local", "student");
  const changed = await f.addUser("changed@example.test", "student", f.personalHash);
  const mixed = await f.addUser("mixed@example.test", "parent", undefined, true);
  const admin = await f.addUser("admin@example.test", "admin");
  const adminActor = f.t.withIdentity({ subject: admin.authId, tokenIdentifier: admin.tokenIdentifier, issuer });
  const statesBefore = await Promise.all([parent, local, changed, mixed, admin].map((user) => f.authState(user.authId)));
  const audit = () => f.t.run(({ db }) => db.query("auditEvents").withIndex("by_school", (q) => q.eq("schoolId", f.schoolId)).take(15));
  const args = { schoolId: f.schoolId, cursor: null };
  const review = await f.t.query(ops.previewLegacyDefaultPortalCredentials, args);
  expect(review).toMatchObject({ totalScanned: 2, matchedTotal: 2, matchedRealEmailCount: 1,
    matchedSyntheticLocalCount: 1, skippedAlreadyChangedCount: 0, isDone: false });
  const second = await f.t.query(ops.previewLegacyDefaultPortalCredentials, { ...args, cursor: review.nextCursor });
  expect(second).toMatchObject({ totalScanned: 2, matchedTotal: 0, skippedAlreadyChangedCount: 1, skippedSharedOrPrivilegedCount: 1 });
  expect(await audit()).toEqual([]);
  expect(await Promise.all([parent, local, changed, mixed, admin].map((user) => f.authState(user.authId)))).toEqual(statesBefore);

  const apply = { ...args, reviewToken: review.reviewToken, idempotencyKey: "credential-fixture-1", confirmation: "INVALIDATE_LEGACY_PORTAL_CREDENTIALS" } as const;
  expect(await f.t.mutation(ops.invalidateLegacyDefaultPortalCredentials, apply)).toEqual({ replayed: false, invalidated: 2 });
  for (const [index, user] of [parent, local].entries()) {
    const auth = await f.authState(user.authId);
    expect(auth.session).toBeNull();
    expect(auth.account).toMatchObject({ _id: statesBefore[index].account._id, password: null });
    expect((await f.signIn(user.email, retiredFixture)).status).toBe(401);
  }
  expect(await Promise.all([changed, mixed, admin].map((user) => f.authState(user.authId)))).toEqual(statesBefore.slice(2));
  expect((await audit()).map((event) => event.safeSummary)).toEqual([
    "Invalidated 2 retired portal credentials; 1 email resets and 1 school-issued resets needed.",
  ]);
  expect(await f.t.mutation(ops.invalidateLegacyDefaultPortalCredentials, apply)).toEqual({ replayed: true, invalidated: 0 });

  const oldJwt = f.t.withIdentity({ subject: local.authId, tokenIdentifier: local.tokenIdentifier, issuer, authenticatedAt: 1_000 });
  await expect(oldJwt.query(api.functions.portal.getPortalShellContext, {})).rejects.toThrow("This session ended");

  // Keep the email job queued; the request and redeem paths run against real Better Auth.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  expect((await f.request("request-password-reset", { email: parent.email, redirectTo: "https://portal.example.test/reset-password" })).status).toBe(200);
  const reset: unknown = await f.t.run((ctx) => ctx.runQuery(adapter.findOne, { model: "verification", where: [
    { field: "value", value: parent.authId },
  ] }));
  if (!reset || typeof reset !== "object" || !("identifier" in reset) || typeof reset.identifier !== "string") throw new Error("Forgot Password did not create a reset token");
  const token = reset.identifier.replace(/^reset-password:/, "");
  expect((await f.request("reset-password", { token, newPassword: replacement })).status).toBe(200);
  expect((await f.signIn(parent.email, replacement)).status).toBe(200);
  const adminReset = await adminActor.action(api.functions.academic.studentEnrollment.upsertPortalCredentials, {
    userId: local.userId, temporaryPassword: replacement, requestKey: "local-reset-fixture-1",
  });
  expect(adminReset.userId).toBe(local.userId);
  expect((await f.signIn(local.email, replacement)).status).toBe(200);
  expect((await f.signIn(local.email, retiredFixture)).status).toBe(401);
}, 30_000);

test("refuses an outdated review and preserves the password and session changed after preview", async () => {
  const f = await fixture();
  const local = await f.addUser("changed-after-preview@demo.students.local", "student");
  const args = { schoolId: f.schoolId, cursor: null };
  const review = await f.t.query(ops.previewLegacyDefaultPortalCredentials, args);
  expect(review.matchedTotal).toBe(1);
  await f.t.run((ctx) => ctx.runMutation(adapter.updateOne, { input: {
    model: "account", where: [{ field: "userId", value: local.authId }], update: { password: f.personalHash },
  } }));
  const changed = await f.authState(local.authId);
  await expect(f.t.mutation(ops.invalidateLegacyDefaultPortalCredentials, { ...args, reviewToken: review.reviewToken,
    idempotencyKey: "credential-stale-fixture-1", confirmation: "INVALIDATE_LEGACY_PORTAL_CREDENTIALS" })).rejects.toThrow("matching accounts changed");
  expect(await f.authState(local.authId)).toEqual(changed);
}, 15_000);
