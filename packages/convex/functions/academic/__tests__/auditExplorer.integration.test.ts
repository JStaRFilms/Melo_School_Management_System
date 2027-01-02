import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import type { FunctionReturnType } from "convex/server";
import schema from "../../../schema";
import { api } from "../../../_generated/api";
import { recordAuditEventHelper, sanitizeAuditSummary } from "../audit";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(
    import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]),
  ).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(root.length)}`,
    module,
  ]),
);
const audit = api.functions.academic.audit;

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Audit school",
      slug: "audit-school",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const otherSchoolId = await ctx.db.insert("schools", {
      name: "Other school",
      slug: "other",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const ownerId = await ctx.db.insert("persons", {
      name: "Owner",
      email: "owner@example.test",
      authTokenIdentifier: "https://auth.melo.test|owner",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const readerId = await ctx.db.insert("persons", {
      name: "Academic auditor",
      email: "reader@example.test",
      authTokenIdentifier: "https://auth.melo.test|reader",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const ownerMembershipId = await ctx.db.insert("branchMemberships", {
      personId: ownerId,
      schoolId,
      status: "active",
      isDefaultBranch: true,
      joinedAt: now,
      updatedAt: now,
    });
    const readerMembershipId = await ctx.db.insert("branchMemberships", {
      personId: readerId,
      schoolId,
      status: "active",
      auditModules: ["academic"],
      isDefaultBranch: true,
      joinedAt: now,
      updatedAt: now,
    });
    for (const capability of [
      "audit.branch.view",
      "audit.group.view",
      "audit.export.csv",
      "audit.export.pdf",
    ])
      await ctx.db.insert("membershipDirectGrants", {
        membershipId: readerMembershipId,
        capability,
        grantedAt: now,
      });
    const groupId = await ctx.db.insert("schoolGroups", {
      name: "Audit group",
      slug: "audit-group",
      proprietorPersonId: ownerId,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("schoolGroupBranches", {
      groupId,
      schoolId,
      isHeadquarters: true,
      linkedAt: now,
    });
    await ctx.db.insert("platformAdmins", {
      authId: "operator",
      authTokenIdentifier: "https://auth.melo.test|operator",
      name: "Platform",
      email: "operator@example.test",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("users", {
      schoolId,
      authId: "legacy-audit-admin",
      authTokenIdentifier: "https://auth.melo.test|legacy-audit-admin",
      name: "Legacy audit admin",
      email: "legacy-audit@example.test",
      role: "admin",
      createdAt: now,
      updatedAt: now,
    });
    return {
      schoolId,
      otherSchoolId,
      ownerId,
      ownerMembershipId,
      readerId,
      readerMembershipId,
      groupId,
    };
  });
  return {
    t,
    ...ids,
    reader: t.withIdentity({
      tokenIdentifier: "https://auth.melo.test|reader",
    }),
    owner: t.withIdentity({ tokenIdentifier: "https://auth.melo.test|owner" }),
    operator: t.withIdentity({
      tokenIdentifier: "https://auth.melo.test|operator",
    }),
    legacyAdmin: t.withIdentity({
      tokenIdentifier: "https://auth.melo.test|legacy-audit-admin",
    }),
  };
}

it("paginates past recent nonmatches, enforces branch/module boundaries and keeps export projections identical", async () => {
  const f = await setup();
  await f.t.run(async (ctx) => {
    // Older matching row deliberately omits groupId, as existing producers may.
    await recordAuditEventHelper(ctx, {
      schoolId: f.schoolId,
      actorKind: "user",
      actorPersonId: f.readerId,
      actorEmailSnapshot: "private-reader@example.test",
      module: "academic",
      action: "historic_result",
      targetType: "result",
      targetId: "result_1",
      outcome: "success",
      safeSummary: "Needle account 0123456789 password=secret",
      beforeSummary: "token=secret",
      afterSummary: "Updated",
    });
    for (let n = 0; n < 155; n++)
      await recordAuditEventHelper(ctx, {
        schoolId: f.schoolId,
        actorKind: "user",
        actorEmailSnapshot: "private@example.test",
        module: "finance",
        action: "recent_noise",
        targetType: "invoice",
        targetId: `invoice_${n}`,
        outcome: "success",
        safeSummary: "Private finance event",
      });
    await recordAuditEventHelper(ctx, {
      schoolId: f.otherSchoolId,
      actorKind: "user",
      actorEmailSnapshot: "private@example.test",
      module: "academic",
      action: "foreign",
      targetType: "result",
      targetId: "foreign",
      outcome: "success",
      safeSummary: "Needle foreign school",
    });
  });
  const args = {
    scope: { kind: "branch" as const, schoolId: f.schoolId },
    search: "Needle",
    module: "academic",
  };
  let cursor: string | null = null;
  let scanned = 0;
  const rows = [];
  do {
    const page: FunctionReturnType<typeof audit.queryAuditPage> =
      await f.reader.query(audit.queryAuditPage, {
        ...args,
        paginationOpts: { numItems: 50, cursor },
      });
    const exported = await f.reader.query(audit.queryAuditPage, {
      ...args,
      exportFormat: "csv",
      paginationOpts: { numItems: 50, cursor },
    });
    expect(exported.page).toEqual(page.page);
    rows.push(...page.page);
    scanned++;
    if (page.isDone) break;
    cursor = page.continueCursor;
  } while (scanned < 10);
  expect(scanned).toBeGreaterThan(3);
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain("0123456789");
  expect(JSON.stringify(rows)).not.toContain("private-reader@example.test");
  expect(JSON.stringify(rows)).not.toContain("password=secret");
  await expect(
    f.reader.query(audit.queryAuditPage, {
      ...args,
      module: "finance",
      paginationOpts: { numItems: 50, cursor: null },
    }),
  ).rejects.toThrow("Module outside");
  await expect(
    f.reader.query(audit.queryAuditPage, {
      ...args,
      branchId: f.otherSchoolId,
      paginationOpts: { numItems: 50, cursor: null },
    }),
  ).rejects.toThrow("Branch outside");
  await expect(
    f.reader.query(audit.queryAuditPage, {
      scope: { kind: "branch", schoolId: f.otherSchoolId },
      paginationOpts: { numItems: 50, cursor: null },
    }),
  ).rejects.toThrow("active membership");
  const ownerPage = await f.owner.query(audit.queryAuditPage, {
    scope: { kind: "group", groupId: f.groupId },
    paginationOpts: { numItems: 100, cursor: null },
  });
  expect(ownerPage.page.every((row) => row.schoolId === f.schoolId)).toBe(true);
  const delegatedGroups = await f.reader.query(
    api.functions.academic.groups.listGroups,
    { paginationOpts: { numItems: 25, cursor: null } },
  );
  expect(delegatedGroups.page.map((group) => group._id)).toContain(f.groupId);
  const delegatedPage = await f.reader.query(audit.queryAuditPage, {
    scope: { kind: "group", groupId: f.groupId },
    paginationOpts: { numItems: 100, cursor: null },
  });
  expect(delegatedPage.page.every((row) => row.schoolId === f.schoolId)).toBe(
    true,
  );
  expect(delegatedPage.page.every((row) => row.module === "academic")).toBe(true);
  await expect(
    f.reader.query(audit.queryAuditPage, {
      scope: { kind: "group", groupId: f.groupId },
      module: "finance",
      paginationOpts: { numItems: 100, cursor: null },
    }),
  ).rejects.toThrow("Module outside");
});

it("proprietor scope changes are explicit, optimistic and do not grant audit capabilities", async () => {
  const f = await setup();
  const config = await f.owner.query(audit.getAuditScopeConfiguration, {
    schoolId: f.schoolId,
  });
  const member = config.find((m) => m.membershipId === f.readerMembershipId)!;
  const args = {
    schoolId: f.schoolId,
    targetMembershipId: f.readerMembershipId,
    modules: [],
    expectedRevision: member.revision,
    reason: "Revoke delegated department visibility",
  };
  await expect(
    f.reader.mutation(audit.setAuditModuleScope, args),
  ).rejects.toThrow("proprietor");
  await f.owner.mutation(audit.setAuditModuleScope, args);
  await expect(
    f.owner.mutation(audit.setAuditModuleScope, args),
  ).rejects.toThrow("CONFLICT");
  expect(
    await f.reader.query(audit.getAuditAccess, {
      scope: { kind: "branch", schoolId: f.schoolId },
    }),
  ).toMatchObject({ scopeConfigured: false, modules: [] });
  await f.t.run((ctx) => recordAuditEventHelper(ctx, {
    schoolId: f.schoolId, actorKind: "system", actorEmailSnapshot: "", module: "operations",
    action: "timetable.cover.assign", targetType: "classTimetableSlots", targetId: "slot_1", outcome: "success", safeSummary: "Assigned class cover.",
  }));
  const query = { scope: { kind: "branch", schoolId: f.schoolId } as const, paginationOpts: { numItems: 10, cursor: null } };
  expect((await f.reader.query(audit.queryAuditPage, query)).page).toEqual([]);
  const updated = (await f.owner.query(audit.getAuditScopeConfiguration, { schoolId: f.schoolId })).find((row) => row.membershipId === f.readerMembershipId);
  if (!updated) throw new Error("Missing auditor membership");
  await f.owner.mutation(audit.setAuditModuleScope, { ...args, modules: ["operations"], expectedRevision: updated.revision, reason: "Delegate operations audit access" });
  expect((await f.reader.query(audit.queryAuditPage, query)).page).toEqual([expect.objectContaining({ module: "operations", action: "timetable.cover.assign" })]);
  expect(sanitizeAuditSummary('password="two word secret"')).not.toContain(
    "word secret",
  );
  expect(sanitizeAuditSummary("medical=private note")).toBe(
    "[REDACTED_SENSITIVE_SUMMARY]",
  );
});
