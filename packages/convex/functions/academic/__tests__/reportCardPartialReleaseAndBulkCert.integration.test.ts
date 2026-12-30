declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import { api } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import schema from "../../../schema";
import { PARTIAL_RELEASE_CONFIRMATION } from "../resultPartialRelease";

const modules = import.meta.glob("../../../**/*.ts");
const convexRoot = new URL("../../../", import.meta.url).pathname;
const mapped = Object.fromEntries(Object.entries(modules).map(([path, module]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, module]));
const identity = (name: string) => ({ subject: name, tokenIdentifier: `https://school.test|${name}` });
const { bulkReportCertification: bulk, reportCards, resultPartialRelease: partial, resultPublication } = api.functions.academic;
const FULL_RELEASE_CONFIRMATION = "I reviewed this roster and understand that releasing it makes these reports visible to families.";

// Five students in one class. S1-S4 have a complete mark; S5 has no term evidence yet.
async function fixture() {
  const t = convexTest({ schema, modules: mapped });
  const ids = await t.run(async (ctx) => {
    const now = 1;
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "partial-release", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, createdAt: now, updatedAt: now });
    const otherSchoolId = await ctx.db.insert("schools", { name: "Other", slug: "partial-other", status: "active", features: ALL_SCHOOL_MODULE_FEATURES, createdAt: now, updatedAt: now });
    const user = (name: string, role: "admin" | "staff" | "parent" | "student", school = schoolId) => ctx.db.insert("users", {
      schoolId: school, authId: name, authTokenIdentifier: identity(name).tokenIdentifier, name, email: `${name}@test.invalid`,
      role, isSchoolAdmin: role === "admin" ? true : undefined, createdAt: now, updatedAt: now,
    });
    const adminId = await user("admin", "admin");
    const staff = async (name: string, capabilities: string[], school = schoolId) => {
      const userId = await user(name, "staff", school);
      const personId = await ctx.db.insert("persons", { authTokenIdentifier: identity(name).tokenIdentifier, email: `${name}@test.invalid`,
        name, status: "active", primarySchoolId: school, createdAt: now, updatedAt: now });
      const membershipId = await ctx.db.insert("branchMemberships", { personId, schoolId: school, status: "active", isDefaultBranch: true,
        legacyUserId: userId, joinedAt: now, updatedAt: now });
      for (const capability of capabilities) await ctx.db.insert("membershipDirectGrants", { membershipId, capability, grantedAt: now });
      return userId;
    };
    await staff("officer", ["academic.report_cards.preview", "academic.report_cards.publish_final"]);
    await staff("viewer", ["academic.report_cards.preview"]);
    await staff("clerk", []);
    await staff("outsider", ["academic.report_cards.preview", "academic.report_cards.publish_final"], otherSchoolId);
    const classId = await ctx.db.insert("classes", { schoolId, name: "JSS 1", level: "Junior", createdAt: now, updatedAt: now });
    const otherClassId = await ctx.db.insert("classes", { schoolId: otherSchoolId, name: "Other", level: "Junior", createdAt: now, updatedAt: now });
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2026/27", startDate: 1, endDate: Date.now() + 100000, isActive: true, createdAt: now, updatedAt: now });
    const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "First", startDate: 2, endDate: Date.now() + 100000, isActive: true, createdAt: now, updatedAt: now });
    const subjectId = await ctx.db.insert("subjects", { schoolId, name: "Math", code: "MAT", createdAt: now, updatedAt: now });
    await ctx.db.insert("classSubjects", { schoolId, classId, subjectId, createdAt: now, updatedAt: now });
    await ctx.db.insert("gradingBands", { schoolId, minScore: 0, maxScore: 100, gradeLetter: "A", remark: "Pass", isActive: true, version: 1, createdAt: now, updatedAt: now, updatedBy: adminId });
    const students: Id<"students">[] = [];
    const marks: Id<"assessmentRecords">[] = [];
    for (let n = 1; n <= 5; n++) {
      const userId = await user(`student-${n}`, "student");
      const studentId = await ctx.db.insert("students", { schoolId, classId, userId, admissionNumber: `S${n}`, createdAt: now, updatedAt: now });
      await ctx.db.insert("studentSubjectSelections", { schoolId, studentId, classId, sessionId, subjectId, createdAt: now, updatedAt: now });
      students.push(studentId);
      if (n === 5) continue;
      marks.push(await ctx.db.insert("assessmentRecords", { schoolId, studentId, classId, sessionId, termId, subjectId, ca1: 10, ca2: 10, ca3: 10,
        examRawScore: 40, examScaledScore: 40, total: 70, gradeLetter: "A", remark: "Pass", examInputModeSnapshot: "raw_70", examRawMaxSnapshot: 70,
        status: "draft", enteredBy: adminId, updatedBy: adminId, createdAt: now, updatedAt: now }));
    }
    return { schoolId, otherSchoolId, classId, otherClassId, sessionId, termId, students, marks };
  });
  const admin = t.withIdentity(identity("admin"));
  const officer = t.withIdentity(identity("officer"));
  const period = { classId: ids.classId, sessionId: ids.sessionId, termId: ids.termId };
  const tuple = { ...period, schoolId: ids.schoolId };
  const certify = async (index: number) => {
    const studentId = ids.students[index];
    const report = await admin.query(reportCards.getStudentReportCard, { ...period, studentId });
    await admin.mutation(reportCards.certifyStudentReportCard, { ...period, studentId, confirmation: `S${index + 1}`, reviewedKey: reportCardReviewKey(report) });
  };
  const parentOf = async (index: number) => {
    const name = `parent-${index + 1}`;
    await t.run(async (ctx) => {
      const parentUserId = await ctx.db.insert("users", { schoolId: ids.schoolId, authId: name, authTokenIdentifier: identity(name).tokenIdentifier,
        name, email: `${name}@test.invalid`, role: "parent", createdAt: 1, updatedAt: 1 });
      const familyId = await ctx.db.insert("families", { schoolId: ids.schoolId, name, createdAt: 1, updatedAt: 1, createdBy: parentUserId, updatedBy: parentUserId });
      await ctx.db.insert("familyMembers", { schoolId: ids.schoolId, familyId, parentUserId, isPrimaryContact: true, createdAt: 1, updatedAt: 1, createdBy: parentUserId, updatedBy: parentUserId });
      await ctx.db.patch(ids.students[index], { familyId });
    });
    const parent = t.withIdentity(identity(name));
    return async () => (await parent.query(api.functions.portalResultViews.getReleasedTermReportCards,
      { studentId: ids.students[index], sessionId: ids.sessionId, termId: ids.termId })).fullTerm;
  };
  const preview = (studentIds?: Id<"students">[]) => officer.query(partial.previewPartialClassRelease, { ...tuple, studentIds });
  const publish = async (studentIds: Id<"students">[], idempotencyKey: string) => {
    const { reviewedKey } = await preview(studentIds);
    return officer.mutation(partial.publishReadyClassReports, { ...tuple, studentIds, reviewedKey, idempotencyKey, confirmation: PARTIAL_RELEASE_CONFIRMATION });
  };
  return { t, ids, admin, officer, period, tuple, certify, parentOf, preview, publish };
}

describe("bulk report-card certification (#163)", () => {
  it("certifies only ready reports with single-student snapshot parity and reports stale or concurrent changes", async () => {
    const f = await fixture();
    const [s1, s2, s3, s4, s5] = f.ids.students;
    const readS2 = await f.parentOf(1);
    await f.certify(0);
    const { rows } = await f.officer.query(bulk.previewClassCertification, f.tuple);
    const status = Object.fromEntries(rows.map((row) => [row.studentId, row.status]));
    expect(status).toEqual({ [s1]: "already_certified", [s2]: "ready", [s3]: "ready", [s4]: "ready", [s5]: "blocked" });
    expect(rows.find((row) => row.studentId === s5)).toMatchObject({ blockers: ["missing_scores"], missingScores: [expect.objectContaining({ subjectName: "Math" })] });

    // After review: S3 is certified by another approver and S4's score changes.
    await f.certify(2);
    await f.t.run((ctx) => ctx.db.patch(f.ids.marks[3], { ca1: 11, total: 71 }));
    const selected = rows.flatMap((row) => row.status === "ready" ? [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] : []);
    const request = { ...f.tuple, idempotencyKey: "bulk-1", selected: [...selected, { studentId: s5, reviewedKey: selected[0].reviewedKey }] };
    const first = await f.officer.mutation(bulk.certifyClassReports, request);
    expect(first.outcomes).toEqual([
      expect.objectContaining({ studentId: s2, status: "certified" }),
      expect.objectContaining({ studentId: s3, status: "already_certified" }),
      { studentId: s4, status: "changed" },
      { studentId: s5, status: "blocked", blockers: ["missing_scores"] },
    ]);
    const issuedBefore = await f.t.run((ctx) => ctx.db.query("issuedReportCards").collect());
    expect(await f.officer.mutation(bulk.certifyClassReports, request)).toEqual({ replayed: true, outcomes: first.outcomes });
    expect(await f.t.run((ctx) => ctx.db.query("issuedReportCards").collect())).toEqual(issuedBefore);

    const single = issuedBefore.find((row) => row.studentId === s1);
    const batched = issuedBefore.find((row) => row.studentId === s2);
    if (!single || !batched) throw new Error("Missing issued snapshots");
    expect(Object.keys(batched).sort()).toEqual(Object.keys(single).sort());
    expect(Object.keys(batched.report).sort()).toEqual(Object.keys(single.report).sort());
    expect(batched).toMatchObject({ revision: 1, report: { certifiedAt: batched.issuedAt, gradingPolicy: { source: "snapshot" } } });
    expect(batched.report.results).toEqual(single.report.results);

    expect(await readS2()).toBeNull();
    expect(await f.t.run((ctx) => ctx.db.query("classResultPublications").first())).toBeNull();
    const audit = await f.t.run((ctx) => ctx.db.query("auditEvents").collect());
    expect(audit.filter(({ action }) => action === "report_card.certify").map(({ targetId }) => targetId).sort()).toEqual([s1, s2, s3].sort());
    expect(audit.filter(({ action }) => action === "report_card.certify_batch")).toEqual([
      expect.objectContaining({ actorMembershipId: expect.any(String), outcome: "success", safeSummary: expect.stringContaining("1 of 4") }),
    ]);
  });

  it("denies users without the certification capability and other schools", async () => {
    const f = await fixture();
    const [row] = (await f.officer.query(bulk.previewClassCertification, f.tuple)).rows;
    if (row?.status !== "ready") throw new Error("Missing ready row");
    const request = { ...f.tuple, idempotencyKey: "denied", selected: [{ studentId: row.studentId, reviewedKey: row.reviewedKey }] };
    for (const name of ["viewer", "clerk", "outsider"]) {
      const caller = f.t.withIdentity(identity(name));
      await expect(caller.query(bulk.previewClassCertification, f.tuple)).rejects.toThrow();
      await expect(caller.mutation(bulk.certifyClassReports, request)).rejects.toThrow();
    }
    await expect(f.officer.query(bulk.previewClassCertification, { ...f.tuple, classId: f.ids.otherClassId })).rejects.toThrow("Class not found");
    expect(await f.t.run((ctx) => ctx.db.query("issuedReportCards").first())).toBeNull();
  });
});

describe("partial class release (#143)", () => {
  it("denies preview and publication without the right capability or school", async () => {
    const f = await fixture();
    await f.certify(0);
    const { reviewedKey } = await f.preview([f.ids.students[0]]);
    const request = { ...f.tuple, studentIds: [f.ids.students[0]], reviewedKey, idempotencyKey: "denied", confirmation: PARTIAL_RELEASE_CONFIRMATION };
    for (const name of ["clerk", "outsider"]) {
      const caller = f.t.withIdentity(identity(name));
      await expect(caller.query(partial.previewPartialClassRelease, f.tuple)).rejects.toThrow();
      await expect(caller.mutation(partial.publishReadyClassReports, request)).rejects.toThrow();
    }
    const viewer = f.t.withIdentity(identity("viewer"));
    expect((await viewer.query(partial.previewPartialClassRelease, f.tuple)).counts.readyCount).toBe(1);
    await expect(viewer.mutation(partial.publishReadyClassReports, request)).rejects.toThrow("capability");
    await expect(f.officer.query(partial.previewPartialClassRelease, { ...f.tuple, classId: f.ids.otherClassId })).rejects.toThrow("Invalid class");
    expect(await f.t.run((ctx) => ctx.db.query("classResultPublications").first())).toBeNull();
  });

  it("publishes ready reports in additive waves, keeps pending students private and never excludes them", async () => {
    const f = await fixture();
    const [s1, s2, s3, s4, s5] = f.ids.students;
    const [readS1, readS3] = [await f.parentOf(0), await f.parentOf(2)];
    await f.certify(0);
    await f.certify(1);

    const before = await f.preview();
    const states = (view: typeof before) => Object.fromEntries(view.rows.map((row) => [row.studentId, row.state]));
    expect(states(before)).toEqual({ [s1]: "ready_to_publish", [s2]: "ready_to_publish", [s3]: "pending", [s4]: "pending", [s5]: "pending" });
    expect(before.rows.find((row) => row.studentId === s3)).toMatchObject({ reasonCode: "not_certified", needsReview: false });
    // #142: missing term evidence stays a review blocker. It is shown, never selectable and never excluded.
    expect(before.rows.find((row) => row.studentId === s5)).toMatchObject({ reasonCode: "evidence_missing", needsReview: true });
    expect((await f.preview([s1, s2])).counts).toMatchObject({ publishNowCount: 2, remainPendingCount: 3, needsReviewCount: 1 });
    const blockedSelection = await f.preview([s1, s5]);
    expect(blockedSelection.selection).toEqual([{ studentId: s1, disposition: "will_publish" }, { studentId: s5, disposition: "pending" }]);
    await expect(f.officer.mutation(partial.publishReadyClassReports, { ...f.tuple, studentIds: [s1, s5], reviewedKey: blockedSelection.reviewedKey,
      idempotencyKey: "with-s5", confirmation: PARTIAL_RELEASE_CONFIRMATION })).rejects.toThrow("Only certified reports");

    const wave1 = await f.publish([s1, s2], "wave-1");
    expect(wave1).toMatchObject({ replayed: false, waveNumber: 1, remainPendingCount: 3 });
    expect(await f.t.run((ctx) => ctx.db.query("classResultExclusions").collect())).toEqual([]);
    expect(await readS1()).toMatchObject({ student: { _id: s1 } });
    expect(await readS3()).toBeNull();

    // Replays return the stored wave. A different request cannot reuse the key.
    const replayRequest = { ...f.tuple, studentIds: [s2, s1], reviewedKey: "unused", idempotencyKey: "wave-1", confirmation: "" };
    await expect(f.officer.mutation(partial.publishReadyClassReports, replayRequest)).rejects.toThrow("different request");
    const wave1Doc = await f.t.run((ctx) => ctx.db.get(wave1.waveId));
    if (!wave1Doc) throw new Error("Missing wave");
    const { reviewedKey: wave1Key } = await f.t.run(async (ctx) => ({ reviewedKey: (await ctx.db.get(wave1.publicationId))?.reviewKey ?? "" }));
    await expect(f.officer.mutation(partial.publishReadyClassReports, { ...replayRequest, reviewedKey: wave1Key }))
      .resolves.toEqual({ ...wave1, replayed: true });

    const frozenWave1 = await f.t.run(async (ctx) => ({
      inclusions: await ctx.db.query("classResultPublicationStudents").collect(),
      issued: await ctx.db.query("issuedReportCards").collect(),
      publication: await ctx.db.get(wave1.publicationId),
    }));
    expect(frozenWave1.inclusions).toHaveLength(2);

    // A review goes stale when a pending student's state changes before publish.
    const stale = await f.preview([s1]);
    await f.certify(3);
    await expect(f.officer.mutation(partial.publishReadyClassReports, { ...f.tuple, studentIds: [s1], reviewedKey: stale.reviewedKey,
      idempotencyKey: "stale", confirmation: PARTIAL_RELEASE_CONFIRMATION })).rejects.toThrow("changed since review");

    // A pending student's certified report can still be corrected before its own wave.
    await f.t.run((ctx) => ctx.db.patch(f.ids.marks[3], { ca1: 11, total: 71 }));
    const state = await f.admin.query(reportCards.getStudentReportCardCertificationState, { ...f.period, studentId: s4 });
    expect(state).toMatchObject({ drift: "outdated", canRecertify: true, publication: { isIncluded: false } });
    await f.admin.mutation(reportCards.recertifyStudentReportCard, { ...f.period, studentId: s4, expectedIssuedReportCardId: state.issued!.id,
      expectedPublicationId: wave1.publicationId, liveReviewedKey: state.liveReviewedKey!, confirmation: "S4", reason: "Correct the CA1 score" });

    await f.certify(2);
    const wave2 = await f.publish([s3], "wave-2");
    expect(wave2).toMatchObject({ replayed: false, waveNumber: 2, publicationId: wave1.publicationId, remainPendingCount: 2 });
    expect(await readS3()).toMatchObject({ student: { _id: s3 } });
    expect(await readS1()).toMatchObject({ student: { _id: s1 } });

    const after = await f.t.run(async (ctx) => ({
      inclusions: await ctx.db.query("classResultPublicationStudents").collect(),
      issued: await ctx.db.query("issuedReportCards").collect(),
      publication: await ctx.db.get(wave1.publicationId),
    }));
    for (const inclusion of frozenWave1.inclusions) expect(after.inclusions).toContainEqual(inclusion);
    for (const report of frozenWave1.issued.filter((row) => row.studentId === s1 || row.studentId === s2)) expect(after.issued).toContainEqual(report);
    expect(after.publication).toEqual(frozenWave1.publication);

    const history = await f.preview();
    expect(states(history)).toEqual({ [s1]: "published", [s2]: "published", [s3]: "published", [s4]: "ready_to_publish", [s5]: "pending" });
    expect(history.waves).toEqual([
      { waveNumber: 1, releasedAt: wave1.releasedAt, publishedCount: 2, remainPendingCount: 3, releasedByName: "Officer" },
      { waveNumber: 2, releasedAt: wave2.releasedAt, publishedCount: 1, remainPendingCount: 2, releasedByName: "Officer" },
    ]);
    const audit = await f.t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter(({ action }) => action === "result_release.publish_wave"));
    expect(audit.map(({ targetId }) => targetId)).toEqual([wave1.waveId, wave2.waveId]);
    expect(audit.every(({ actorMembershipId }) => typeof actorMembershipId === "string")).toBe(true);

    // The existing release view reports the cumulative wave count and validates all wave inclusions.
    const legacyView = await f.officer.query(resultPublication.getClassReadiness, f.period);
    expect(legacyView.released).toMatchObject({ releaseMode: "partial" });
    expect(legacyView.certifiedCount).toBe(3);
    expect(legacyView.rows.map(({ studentId }) => studentId).sort()).toEqual([s1, s2, s3].sort());

    // Dropping a wave-2 inclusion breaks frozen-roster parity against the wave history.
    const wave2Inclusion = after.inclusions.find((row) => row.studentId === s3);
    if (!wave2Inclusion) throw new Error("Missing wave 2 inclusion");
    await f.t.run((ctx) => ctx.db.delete(wave2Inclusion._id));
    await expect(f.officer.query(resultPublication.getClassReadiness, f.period)).rejects.toThrow("Frozen roster requires reconciliation");
  });

  it("keeps a legacy full class release visible to parents and refuses waves on it", async () => {
    const f = await fixture();
    await f.t.run(async (ctx) => {
      // A class whose only student is certified can use the existing full release.
      const others = new Set(f.ids.students.slice(1));
      for (const row of await ctx.db.query("studentSubjectSelections").collect()) if (others.has(row.studentId)) await ctx.db.delete(row._id);
      for (const row of await ctx.db.query("assessmentRecords").collect()) if (others.has(row.studentId)) await ctx.db.delete(row._id);
      for (const studentId of others) await ctx.db.delete(studentId);
    });
    const readS1 = await f.parentOf(0);
    await f.certify(0);
    const readiness = await f.officer.query(resultPublication.getClassReadiness, f.period);
    expect(readiness.ready).toBe(true);
    await f.officer.mutation(resultPublication.releaseClassResults, { ...f.period, reviewedKey: readiness.reviewKey!, confirmation: FULL_RELEASE_CONFIRMATION });
    expect(await readS1()).toMatchObject({ student: { _id: f.ids.students[0] } });
    const view = await f.preview();
    expect(view).toMatchObject({ publication: { releaseMode: "full" }, waves: [],
      unavailableReason: "This class was released in full. Use individual release for students excluded from it.",
      rows: [{ studentId: f.ids.students[0], state: "published" }] });
  });
});
