import { registerBetterAuth } from "./betterAuth.fixture";
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api, components } from "../../../_generated/api";
import type { Doc } from "../../../_generated/dataModel";
import schema from "../../../schema";

const convexRoot = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    module,
  ]),
);
const { academicSetup, adminLeadership } = api.functions.academic;
const adapter = components.betterAuth.adapter;
const timestamps = { createdAt: 1, updatedAt: 1 };
const staffDetails = { name: "Staff Member", email: "staff@example.test", ...timestamps };
const authId = "staff-auth-id";
const operator = { subject: "operator", tokenIdentifier: "https://legacy-auth.test|operator" };

async function fixture({
  role = "teacher",
  canonicalSubject,
  registerComponent = true,
}: {
  role?: "teacher" | "admin";
  canonicalSubject?: string;
  registerComponent?: boolean;
} = {}) {
  const t = convexTest(schema, modules);
  if (registerComponent) registerBetterAuth(t);
  // Exercise an exact-token-only legacy teacher and a trusted subject-only legacy admin.
  const issuer = role === "teacher" ? "https://other-auth.test" : "https://legacy-auth.test";
  const subject = canonicalSubject ?? authId;
  const tokenIdentifier = `${issuer}|${subject}`;
  const ids = await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", { name: "Main", slug: "main", ...timestamps });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "other", ...timestamps });
    const operatorId = await ctx.db.insert("users", {
      schoolId, role: "admin", authId: operator.subject, authTokenIdentifier: operator.tokenIdentifier,
      name: "Operator", email: "operator@example.test", ...timestamps,
    });
    const personId = canonicalSubject ? await ctx.db.insert("persons", {
      ...staffDetails, authTokenIdentifier: tokenIdentifier, status: "active", primarySchoolId: schoolId,
    }) : undefined;
    const staffId = await ctx.db.insert("users", {
      ...staffDetails, createdAt: 2, role, schoolId, personId, authId,
      authTokenIdentifier: canonicalSubject || role === "teacher" ? tokenIdentifier : undefined,
    });
    const membershipId = personId ? await ctx.db.insert("branchMemberships", {
      personId, schoolId, legacyUserId: staffId, status: "active", isDefaultBranch: true, joinedAt: 1, updatedAt: 1,
    }) : undefined;
    return { schoolId, otherSchoolId, operatorId, staffId, personId, membershipId };
  });
  const admin = t.withIdentity(operator);
  return {
    t, ...ids, tokenIdentifier,
    viewer: t.withIdentity({ subject, tokenIdentifier, issuer }),
    archive: () => role === "teacher"
      ? admin.mutation(academicSetup.archiveTeacher, { teacherId: ids.staffId })
      : admin.mutation(adminLeadership.archiveSchoolAdmin, { adminId: ids.staffId }),
    seedSessions: (userId = authId, count = 1) => t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 0; i < count; i++) {
        await ctx.runMutation(adapter.create, {
          input: {
            model: "session",
            data: { userId, token: `${userId}-${i}`, expiresAt: now + 60_000, createdAt: now, updatedAt: now },
          },
        });
      }
    }),
    sessions: (userId = authId) => t.query(adapter.findMany, {
      model: "session", where: [{ field: "userId", value: userId }],
      paginationOpts: { cursor: null, numItems: 200 },
    }),
  };
}

async function canonicalFixture(options: Parameters<typeof fixture>[0] = {}) {
  const f = await fixture({ ...options, canonicalSubject: options.canonicalSubject ?? authId });
  const { personId, membershipId } = f;
  if (!personId || !membershipId) throw new Error("Missing canonical records");
  return { ...f, personId, membershipId };
}

it("revokes every session for both auth IDs when the last teacher membership is archived", async () => {
  const canonicalSubject = "canonical-staff-id";
  const f = await canonicalFixture({ canonicalSubject });
  await f.seedSessions(canonicalSubject, 101);
  await f.seedSessions();
  await f.seedSessions("unrelated");

  await f.archive();

  expect(await f.t.run((ctx) => ctx.db.get("persons", f.personId))).toMatchObject({ status: "archived" });
  expect(await f.sessions(canonicalSubject)).toMatchObject({ page: [] });
  expect(await f.sessions()).toMatchObject({ page: [] });
  expect(await f.sessions("unrelated")).toMatchObject({ page: [expect.objectContaining({ userId: "unrelated" })] });
});

it("preserves a teacher's session when another branch membership is active", async () => {
  const f = await canonicalFixture();
  await f.seedSessions();
  const otherMembershipId = await f.t.run((ctx) => ctx.db.insert("branchMemberships", {
    personId: f.personId, schoolId: f.otherSchoolId,
    status: "active", isDefaultBranch: false, joinedAt: 1, updatedAt: 1,
  }));

  await f.archive();

  expect(await f.t.run((ctx) => ctx.db.get("branchMemberships", otherMembershipId))).toMatchObject({
    status: "active", isDefaultBranch: true,
  });
  expect(await f.sessions()).toMatchObject({ page: [expect.objectContaining({ userId: authId })] });
});

it("keeps the session when a teacher with family links becomes a parent", async () => {
  const f = await canonicalFixture();
  await f.seedSessions();
  await f.t.run(async (ctx) => {
    const auditFields = { schoolId: f.schoolId, createdBy: f.operatorId, updatedBy: f.operatorId, ...timestamps };
    const familyId = await ctx.db.insert("families", { name: "Staff Family", ...auditFields });
    await ctx.db.insert("familyMembers", { familyId, parentUserId: f.staffId, isPrimaryContact: true, ...auditFields });
  });

  await f.archive();

  expect(await f.t.run((ctx) => ctx.db.get("users", f.staffId))).toMatchObject({ role: "parent" });
  expect(await f.sessions()).toMatchObject({ page: [expect.objectContaining({ userId: authId })] });
});

it.each(["teacher", "admin"] as const)("keeps sessions for an archived %s with active platform access", async (role) => {
  const f = await fixture({ role, canonicalSubject: role === "teacher" ? authId : undefined });
  await f.seedSessions();
  await f.t.run((ctx) => ctx.db.insert("platformAdmins", {
    ...staffDetails, isActive: true,
    ...(role === "teacher"
      ? { authId: "different-id", authTokenIdentifier: f.tokenIdentifier }
      : { authId }),
  }));

  await f.archive();

  expect(await f.t.run((ctx) => ctx.db.get("users", f.staffId))).toMatchObject({ isArchived: true });
  expect(await f.sessions()).toMatchObject({ page: [expect.objectContaining({ userId: authId })] });
});

it.each(["teacher", "admin"] as const)("revokes legacy %s sessions and reports archived access", async (role) => {
  const f = await fixture({ role });
  await f.seedSessions();

  await f.archive();

  expect(await f.sessions()).toMatchObject({ page: [] });
  const archived = { state: "forbidden", message: expect.stringMatching(/archived/) };
  await expect(f.viewer.query(api.functions.auth.getViewerAccess, {})).resolves.toMatchObject(archived);
  await expect(f.viewer.query(api.functions.auth.getViewerAccess, { schoolId: f.schoolId })).resolves.toMatchObject(archived);
  if (role === "admin") {
    const untrustedViewer = f.t.withIdentity({ subject: authId, issuer: "https://other-auth.test" });
    await expect(untrustedViewer.query(api.functions.auth.getViewerAccess, {})).resolves.toMatchObject({
      state: "reconciliation_required",
    });
  }
});

it.each(["teacher", "admin"] as const)("keeps legacy %s sessions when another user row is not archived", async (role) => {
  const f = await fixture({ role });
  await f.seedSessions();
  const sameIdentity: Pick<Doc<"users">, "authId" | "authTokenIdentifier" | "isArchived"> = role === "teacher"
    ? { authId: "different-id", authTokenIdentifier: f.tokenIdentifier }
    : { authId, isArchived: false };
  await f.t.run((ctx) => ctx.db.insert("users", {
    ...staffDetails, ...sameIdentity, schoolId: f.otherSchoolId, role: "teacher",
  }));

  await f.archive();

  expect(await f.sessions()).toMatchObject({ page: [expect.objectContaining({ userId: authId })] });
  await expect(f.viewer.query(api.functions.auth.getViewerAccess, {})).resolves.toMatchObject({
    state: "ready", branch: { schoolId: f.otherSchoolId },
  });
});

it.each([false, true])("keeps admin canonical records intact with another active branch: %s", async (hasOtherBranch) => {
  const f = await canonicalFixture({ role: "admin" });
  await f.seedSessions();
  if (hasOtherBranch) {
    await f.t.run((ctx) => ctx.db.insert("branchMemberships", {
      personId: f.personId, schoolId: f.otherSchoolId,
      status: "active", isDefaultBranch: false, joinedAt: 1, updatedAt: 1,
    }));
  }
  const state = () => f.t.run(async (ctx) => ({
    person: await ctx.db.get("persons", f.personId),
    memberships: await ctx.db.query("branchMemberships").collect(),
  }));
  const before = await state();

  await f.archive();

  expect(await state()).toEqual(before);
  expect(await f.sessions()).toMatchObject({ page: hasOtherBranch ? [expect.objectContaining({ userId: authId })] : [] });
});

it("rolls back the archive when the session adapter call fails", async () => {
  const f = await canonicalFixture({ registerComponent: false });

  await expect(f.archive()).rejects.toThrow('Component "betterAuth" is not registered');

  expect(await f.t.run((ctx) => ctx.db.get("users", f.staffId))).not.toHaveProperty("isArchived");
  expect(await f.t.run((ctx) => ctx.db.get("persons", f.personId))).toMatchObject({ status: "active" });
  expect(await f.t.run((ctx) => ctx.db.get("branchMemberships", f.membershipId))).toMatchObject({ status: "active" });
});

it.each(["teacher", "admin"] as const)(
  "ignores stale archived-admin memberships when revoking sessions at the last usable %s branch and reports archived access",
  async (secondRole) => {
    const f = await canonicalFixture({ role: "admin" });
    await f.seedSessions();
    const secondSchool = await f.t.run(async (ctx) => {
      const otherOperatorId = await ctx.db.insert("users", {
        schoolId: f.otherSchoolId, role: "admin", authId: "other-op",
        authTokenIdentifier: "https://legacy-auth.test|other-op",
        name: "Other Op", email: "other-op@example.test", ...timestamps,
      });
      const secondUserId = await ctx.db.insert("users", {
        ...staffDetails, createdAt: 3, role: secondRole, schoolId: f.otherSchoolId,
        personId: f.personId, authId: "other-branch-auth",
      });
      await ctx.db.insert("branchMemberships", {
        personId: f.personId, schoolId: f.otherSchoolId, legacyUserId: secondUserId,
        status: "active", isDefaultBranch: false, joinedAt: 1, updatedAt: 1,
      });
      return { otherOperatorId, secondUserId };
    });

    await f.archive();
    expect(await f.sessions()).toMatchObject({ page: [expect.objectContaining({ userId: authId })] });
    await expect(f.viewer.query(api.functions.auth.getViewerAccess, { schoolId: f.schoolId })).resolves.toMatchObject({
      state: "forbidden",
      message: expect.stringMatching(/archived/),
    });

    const otherAdmin = f.t.withIdentity({ subject: "other-op", tokenIdentifier: "https://legacy-auth.test|other-op" });
    if (secondRole === "teacher") {
      await otherAdmin.mutation(academicSetup.archiveTeacher, { teacherId: secondSchool.secondUserId });
    } else {
      await otherAdmin.mutation(adminLeadership.archiveSchoolAdmin, { adminId: secondSchool.secondUserId });
    }

    expect(await f.sessions()).toMatchObject({ page: [] });
  },
);

it.each(["teacher", "admin"] as const)(
  "revokes sessions when a canonical %s only has a remaining membership in a suspended school",
  async (role) => {
    const f = await canonicalFixture({ role });
    await f.seedSessions();
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.otherSchoolId, { status: "suspended" });
      const suspendedBranchUserId = await ctx.db.insert("users", {
        ...staffDetails,
        createdAt: 3,
        role,
        schoolId: f.otherSchoolId,
        personId: f.personId,
        authId,
        authTokenIdentifier: f.tokenIdentifier,
      });
      await ctx.db.insert("branchMemberships", {
        personId: f.personId,
        schoolId: f.otherSchoolId,
        legacyUserId: suspendedBranchUserId,
        status: "active",
        isDefaultBranch: false,
        joinedAt: 1,
        updatedAt: 1,
      });
    });

    await f.archive();

    expect(await f.sessions()).toMatchObject({ page: [] });
  },
);

it("revokes sessions when a legacy staff member only has another non-archived row in a suspended school", async () => {
  const f = await fixture({ role: "teacher" });
  await f.seedSessions();
  await f.t.run(async (ctx) => {
    await ctx.db.patch(f.otherSchoolId, { status: "suspended" });
    await ctx.db.insert("users", {
      ...staffDetails,
      createdAt: 3,
      role: "teacher",
      schoolId: f.otherSchoolId,
      authId,
      authTokenIdentifier: f.tokenIdentifier,
    });
  });

  await f.archive();

  expect(await f.sessions()).toMatchObject({ page: [] });
});
