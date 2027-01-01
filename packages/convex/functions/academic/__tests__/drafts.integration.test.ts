import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import schema from "../../../schema";
import { api, internal } from "../../../_generated/api";
const convexRoot = new URL("../../../", import.meta.url).pathname;
const rawModules = import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]);
const modules = Object.fromEntries(Object.entries(rawModules).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, module]));
const drafts = api.functions.academic.drafts;
const identity = { subject: "draft-owner", tokenIdentifier: "https://auth.test|draft-owner" };
const otherIdentity = { subject: "other", tokenIdentifier: "https://auth.test|other" };
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "draft-school", status: "active", createdAt: now, updatedAt: now });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "draft-other", status: "active", createdAt: now, updatedAt: now });
    const userId = await ctx.db.insert("users", { schoolId, authId: identity.subject, authTokenIdentifier: identity.tokenIdentifier, name: "Owner", email: "owner@example.test", role: "admin", isSchoolAdmin: true, createdAt: now, updatedAt: now });
    const otherUserId = await ctx.db.insert("users", { schoolId, authId: otherIdentity.subject, authTokenIdentifier: otherIdentity.tokenIdentifier, name: "Other", email: "other@example.test", role: "admin", createdAt: now, updatedAt: now });
    return { schoolId, otherSchoolId, userId, otherUserId };
  });
  const user = t.withIdentity(identity);
  const scope = { schoolId: ids.schoolId, formKey: "student_onboarding" };
  const begin = () => user.mutation(drafts.beginFormDraft, { ...scope, schemaVersion: 1 });
  return { t, user, other: t.withIdentity(otherIdentity), ...ids, scope, begin };
}

describe("Private registered draft lifecycle", () => {
  it("requires explicit recovery and rejects concurrent stale writes", async () => {
    const h = await setup(); const instance = await h.begin();
    await expect(h.begin()).rejects.toThrow(/Preview, resume or discard/);
    const args = { schoolId: h.schoolId, draftId: instance.draftId, expectedRevision: 0, schemaVersion: 1, payload: { firstName: "First tab" } };
    await h.user.mutation(drafts.saveFormDraft, args);
    await expect(h.user.mutation(drafts.saveFormDraft, { ...args, payload: { firstName: "Stale tab" } })).rejects.toThrow(/Conflict/);
    expect((await h.user.query(drafts.getFormDraft, h.scope))?.payload).toMatchObject({ firstName: "First tab" });
  });
  it("closes staff onboarding in the successful local teacher-record transaction", async () => {
    const h = await setup();
    const scope = { schoolId: h.schoolId, formKey: "staff_onboarding" };
    const instance = await h.user.mutation(drafts.beginFormDraft, { ...scope, schemaVersion: 1 });
    const saved = await h.user.mutation(drafts.saveFormDraft, {
      schoolId: h.schoolId,
      draftId: instance.draftId,
      expectedRevision: 0,
      schemaVersion: 1,
      payload: { name: "Synthetic Teacher", email: "teacher@example.test" },
    });
    const { teacherId } = await h.user.mutation(
      internal.functions.academic.academicSetup.createTeacherRecordInternal,
      {
        schoolId: h.schoolId,
        name: "Synthetic Teacher",
        email: "teacher@example.test",
        authId: "synthetic-provider-id",
        draftId: instance.draftId,
        expectedDraftRevision: saved.revision,
      },
    );
    expect(await h.t.run(ctx => ctx.db.get(teacherId))).toMatchObject({ email: "teacher@example.test", role: "teacher" });
    expect(await h.user.query(drafts.getFormDraft, scope)).toBeNull();
    expect(await h.t.run(ctx => ctx.db.get(instance.draftId))).toMatchObject({ status: "committed", payload: {} });
  }, 10000);

  it("reserves teacher drafts before auth provisioning and rejects the wrong form", async () => {
    const h = await setup();
    const staffScope = { schoolId: h.schoolId, formKey: "staff_onboarding" };
    const staff = await h.user.mutation(drafts.beginFormDraft, { ...staffScope, schemaVersion: 1 });
    await h.user.mutation(internal.functions.academic.academicSetup.reserveTeacherProvisioningInternal, {
      schoolId: h.schoolId,
      email: "reserved@example.test",
      draftId: staff.draftId,
      expectedDraftRevision: 0,
    });
    await expect(h.user.mutation(drafts.saveFormDraft, {
      schoolId: h.schoolId,
      draftId: staff.draftId,
      expectedRevision: 0,
      schemaVersion: 1,
      payload: { name: "Changed", email: "reserved@example.test" },
    })).rejects.toThrow(/submission in progress/);
    await h.user.mutation(internal.functions.academic.academicSetup.releaseTeacherProvisioningInternal, {
      schoolId: h.schoolId,
      email: "reserved@example.test",
      draftId: staff.draftId,
      expectedDraftRevision: 0,
    });
    await expect(h.user.mutation(drafts.saveFormDraft, {
      schoolId: h.schoolId,
      draftId: staff.draftId,
      expectedRevision: 0,
      schemaVersion: 1,
      payload: { name: "Changed", email: "reserved@example.test" },
    })).resolves.toMatchObject({ revision: 1 });

    const wrong = await h.begin();
    await expect(h.user.mutation(internal.functions.academic.academicSetup.reserveTeacherProvisioningInternal, {
      schoolId: h.schoolId,
      email: "wrong-form@example.test",
      draftId: wrong.draftId,
      expectedDraftRevision: 0,
    })).rejects.toThrow(/another form/);
  });

  it("atomically closes an academic-session draft and rejects delayed resurrection", async () => {
    const h = await setup();
    const scope = { schoolId: h.schoolId, formKey: "academic_setup" };
    const instance = await h.user.mutation(drafts.beginFormDraft, { ...scope, schemaVersion: 1 });
    const saved = await h.user.mutation(drafts.saveFormDraft, {
      schoolId: h.schoolId,
      draftId: instance.draftId,
      expectedRevision: 0,
      schemaVersion: 1,
      payload: { name: "2030/2031", startDate: "2030-09-01", endDate: "2031-07-01", isActive: false, autoGenerateTerms: false },
    });
    const sessionId = await h.user.mutation(api.functions.academic.academicSetup.createSession, {
      name: "2030/2031",
      startDate: Date.UTC(2030, 8, 1),
      endDate: Date.UTC(2031, 6, 1),
      isActive: false,
      autoGenerateTerms: false,
      draftId: instance.draftId,
      expectedDraftRevision: saved.revision,
    });
    expect(await h.t.run(ctx => ctx.db.get(sessionId))).toMatchObject({ name: "2030/2031" });
    expect(await h.user.query(drafts.getFormDraft, scope)).toBeNull();
    expect(await h.t.run(ctx => ctx.db.get(instance.draftId))).toMatchObject({ status: "committed", payload: {} });
    await expect(h.user.mutation(drafts.saveFormDraft, {
      schoolId: h.schoolId,
      draftId: instance.draftId,
      expectedRevision: saved.revision,
      schemaVersion: 1,
      payload: { name: "resurrect", startDate: "", endDate: "", isActive: false, autoGenerateTerms: false },
    })).rejects.toThrow(/already/);

    const stale = await h.user.mutation(drafts.beginFormDraft, { ...scope, schemaVersion: 1 });
    await h.user.mutation(drafts.saveFormDraft, {
      schoolId: h.schoolId,
      draftId: stale.draftId,
      expectedRevision: 0,
      schemaVersion: 1,
      payload: { name: "Must roll back", startDate: "2032-09-01", endDate: "2033-07-01", isActive: false, autoGenerateTerms: false },
    });
    await expect(h.user.mutation(api.functions.academic.academicSetup.createSession, {
      name: "Must roll back",
      startDate: Date.UTC(2032, 8, 1),
      endDate: Date.UTC(2033, 6, 1),
      isActive: false,
      autoGenerateTerms: false,
      draftId: stale.draftId,
      expectedDraftRevision: 0,
    })).rejects.toThrow(/Conflict/);
    const sessions = await h.t.run(ctx => ctx.db.query("academicSessions").withIndex("by_school", q => q.eq("schoolId", h.schoolId)).collect());
    expect(sessions.map(row => row.name)).not.toContain("Must roll back");
    expect(await h.user.query(drafts.getFormDraft, scope)).toMatchObject({ draftId: stale.draftId, revision: 1 });
  });

  it("denies cross-user, branch, suspended, revoked and unauthenticated access", async () => {
    const h = await setup(); const instance = await h.begin();
    const args = { schoolId: h.schoolId, draftId: instance.draftId, expectedRevision: 0 };
    await expect(h.other.mutation(drafts.discardFormDraft, args)).rejects.toThrow(/unavailable/);
    expect(await h.other.query(drafts.getFormDraft, h.scope)).toBeNull();
    await h.t.run(ctx => ctx.db.patch(h.otherUserId, { role: "teacher" }));
    await expect(h.other.query(drafts.getFormDraft, h.scope)).rejects.toThrow(/not permitted/);
    await expect(h.user.query(drafts.getFormDraft, { ...h.scope, schoolId: h.otherSchoolId })).rejects.toThrow();
    await expect(h.t.query(drafts.getFormDraft, h.scope)).rejects.toThrow(/Unauthorized/);
    await h.t.run(ctx => ctx.db.patch(h.schoolId, { status: "suspended" }));
    await expect(h.user.query(drafts.getFormDraft, h.scope)).rejects.toThrow();
    await h.t.run(async ctx => { await ctx.db.patch(h.schoolId, { status: "active" }); await ctx.db.patch(h.userId, { isArchived: true }); });
    await expect(h.user.mutation(drafts.discardFormDraft, args)).rejects.toThrow();
  });
  it("serializes concurrent begins through the deterministic active scope claim", async () => {
    const h = await setup();
    const results = await Promise.allSettled([h.begin(), h.begin()]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
    const activeRows = await h.t.run(ctx => ctx.db.query("formDrafts").withIndex("by_school_and_user_and_form_and_status", q => q.eq("schoolId", h.schoolId).eq("userId", h.userId).eq("formKey", h.scope.formKey).eq("status", "active")).take(10));
    expect(activeRows).toHaveLength(1);
    expect(activeRows[0].activeScopeKey).toContain(String(h.schoolId));
  });

});
