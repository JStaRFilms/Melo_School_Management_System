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

it("preserves school audit visibility for an untouched legacy administrator", async () => {
  const f = await setup();
  await f.t.run((ctx) =>
    recordAuditEventHelper(ctx, {
      schoolId: f.schoolId,
      actorKind: "user",
      actorEmailSnapshot: "finance@example.test",
      module: "finance",
      action: "invoice_reviewed",
      targetType: "invoice",
      targetId: "invoice_1",
      outcome: "success",
      safeSummary: "Reviewed invoice",
    }),
  );
  const access = await f.legacyAdmin.query(audit.getAuditAccess, {
    scope: { kind: "branch", schoolId: f.schoolId },
  });
  expect(access.modules).toContain("finance");
  const page = await f.legacyAdmin.query(audit.queryAuditPage, {
    scope: { kind: "branch", schoolId: f.schoolId },
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(page.page).toHaveLength(1);
  expect(page.page[0]).toMatchObject({ module: "finance" });
});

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

it("uses scoped group sources beyond unrelated global pages and preserves relinking history", async () => {
  const f = await setup();
  const secondGroupId = await f.t.run(async ctx => {
    await recordAuditEventHelper(ctx, {
      schoolId: f.schoolId,
      actorKind: "system",
      actorEmailSnapshot: "system",
      module: "groups",
      action: "old_group_snapshot",
      targetType: "school",
      targetId: String(f.schoolId),
      outcome: "success",
      safeSummary: "Historical old-group event",
    });
    const now = Date.now();
    await ctx.db.insert("auditEvents", {
      eventId: "legacy_without_group_snapshot",
      timestamp: now,
      actorKind: "system",
      actorEmailSnapshot: "system",
      schoolId: f.schoolId,
      module: "groups",
      action: "legacy_current_branch",
      targetType: "school",
      targetId: String(f.schoolId),
      outcome: "success",
      safeSummary: "Legacy event without historical group evidence",
      correlationId: "legacy_without_group_snapshot",
      retentionClass: "operational_7yr",
      createdAt: now,
    });
    for (let index = 0; index < 205; index++) {
      await recordAuditEventHelper(ctx, {
        schoolId: f.otherSchoolId,
        actorKind: "system",
        actorEmailSnapshot: "system",
        module: "system",
        action: "unrelated_global_noise",
        targetType: "noise",
        targetId: String(index),
        outcome: "success",
        safeSummary: "Unrelated tenant event",
      });
    }
    const oldLink = await ctx.db.query("schoolGroupBranches").withIndex("by_school", q => q.eq("schoolId", f.schoolId)).unique();
    if (!oldLink) throw new Error("missing old group link");
    await ctx.db.delete(oldLink._id);
    const secondGroupId = await ctx.db.insert("schoolGroups", { name: "Second audit group", slug: "second-audit-group", proprietorPersonId: f.ownerId, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolGroupBranches", { groupId: secondGroupId, schoolId: f.schoolId, isHeadquarters: true, linkedAt: now });
    await recordAuditEventHelper(ctx, {
      schoolId: f.schoolId,
      actorKind: "system",
      actorEmailSnapshot: "system",
      module: "groups",
      action: "new_group_snapshot",
      targetType: "school",
      targetId: String(f.schoolId),
      outcome: "success",
      safeSummary: "Historical new-group event",
    });
    for (const suffix of ["a", "b"]) {
      await ctx.db.insert("auditEvents", {
        eventId: `same_timestamp_${suffix}`,
        timestamp: now + 50_000,
        actorKind: "system",
        actorEmailSnapshot: "system",
        schoolId: f.schoolId,
        groupId: secondGroupId,
        module: "groups",
        action: `same_timestamp_${suffix}`,
        targetType: "school",
        targetId: String(f.schoolId),
        outcome: "success",
        safeSummary: "Same transaction pagination tie",
        correlationId: `same_timestamp_${suffix}`,
        retentionClass: "operational_7yr",
        createdAt: now + 50_000,
      });
    }
    await ctx.db.insert("auditEvents", {
      eventId: "newer_legacy_without_group_snapshot",
      timestamp: now + 100_000,
      actorKind: "system",
      actorEmailSnapshot: "system",
      schoolId: f.schoolId,
      module: "groups",
      action: "newer_legacy_current_branch",
      targetType: "school",
      targetId: String(f.schoolId),
      outcome: "success",
      safeSummary: "Newer legacy event without historical group evidence",
      correlationId: "newer_legacy_without_group_snapshot",
      retentionClass: "operational_7yr",
      createdAt: now + 100_000,
    });
    return secondGroupId;
  });
  const oldGroup = await f.owner.query(audit.queryAuditPage, {
    scope: { kind: "group", groupId: f.groupId },
    paginationOpts: { numItems: 1, cursor: null },
  });
  expect(oldGroup.page.map(row => row.action)).toEqual(["old_group_snapshot"]);
  expect(oldGroup.isDone).toBe(true);

  let cursor: string | null = null;
  const newGroupActions: string[] = [];
  for (let pageNumber = 0; pageNumber < 7; pageNumber++) {
    const page: FunctionReturnType<typeof audit.queryAuditPage> = await f.owner.query(audit.queryAuditPage, {
      scope: { kind: "group", groupId: secondGroupId },
      paginationOpts: { numItems: 1, cursor },
    });
    newGroupActions.push(...page.page.map(row => row.action));
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  expect(
    newGroupActions.filter((action) => !action.startsWith("same_timestamp_")),
  ).toEqual([
    "newer_legacy_current_branch",
    "new_group_snapshot",
    "legacy_current_branch",
  ]);
  expect(
    new Set(newGroupActions.filter((action) => action.startsWith("same_timestamp_"))),
  ).toEqual(new Set(["same_timestamp_a", "same_timestamp_b"]));
  expect(newGroupActions).not.toContain("old_group_snapshot");
  expect(newGroupActions).not.toContain("unrelated_global_noise");
});

it("keeps leadership alerts reachable and records safe export outcomes", async () => {
  const f = await setup();
  const alertId = await f.t.run(async (ctx) => {
    // Linked branches do not require a duplicate proprietor membership.
    await ctx.db.delete(f.ownerMembershipId);
    await recordAuditEventHelper(ctx, {
      schoolId: f.schoolId,
      actorKind: "user",
      actorEmailSnapshot: "owner@example.test",
      module: "academic",
      action: "sensitive_change",
      targetType: "result",
      targetId: "result",
      outcome: "success",
      safeSummary: "Changed academic authority",
      alertTier: "tier1_critical",
    });
    await recordAuditEventHelper(ctx, {
      schoolId: f.schoolId,
      actorKind: "platform_admin",
      actorEmailSnapshot: "operator@example.test",
      module: "groups",
      action: "group_review",
      targetType: "group",
      targetId: f.groupId,
      outcome: "success",
      safeSummary: "Reviewed group metadata",
    });
    return (await ctx.db.query("auditAlerts").first())!._id;
  });
  expect(
    await f.reader.query(audit.listAuditAlerts, { schoolId: f.schoolId }),
  ).toHaveLength(1);
  expect(
    await f.owner.query(audit.listAuditAlerts, { schoolId: f.schoolId }),
  ).toHaveLength(1);
  expect(
    await f.legacyAdmin.query(audit.listAuditAlerts, { schoolId: f.schoolId }),
  ).toHaveLength(1);
  await f.owner.mutation(audit.dismissAuditAlert, {
    schoolId: f.schoolId,
    alertDocId: alertId,
  });
  expect(
    await f.owner.query(audit.listAuditAlerts, { schoolId: f.schoolId }),
  ).toEqual([]);
  const platform = await f.operator.query(audit.queryAuditPage, {
    scope: { kind: "platform" },
    paginationOpts: { numItems: 100, cursor: null },
  });
  expect(platform.page).toHaveLength(1);
  expect(platform.page[0].action).toBe("group_review");
  expect(
    await f.reader.mutation(audit.recordAuditExport, {
      scope: { kind: "branch", schoolId: f.schoolId },
      format: "csv",
      stage: "attempt",
      correlationId: "export_test_1",
    }),
  ).toEqual({ permitted: true });
  await f.t.run(async (ctx) => {
    const grants = await ctx.db
      .query("membershipDirectGrants")
      .withIndex("by_membership", (q) =>
        q.eq("membershipId", f.readerMembershipId),
      )
      .collect();
    for (const g of grants)
      if (g.capability === "audit.export.csv") await ctx.db.delete(g._id);
  });
  expect(
    await f.reader.mutation(audit.recordAuditExport, {
      scope: { kind: "branch", schoolId: f.schoolId },
      format: "csv",
      stage: "attempt",
      correlationId: "export_test_2",
    }),
  ).toEqual({ permitted: false });
  await expect(
    f.reader.query(audit.queryAuditPage, {
      scope: { kind: "branch", schoolId: f.schoolId },
      exportFormat: "csv",
      paginationOpts: { numItems: 100, cursor: null },
    }),
  ).rejects.toThrow("export capability");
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
