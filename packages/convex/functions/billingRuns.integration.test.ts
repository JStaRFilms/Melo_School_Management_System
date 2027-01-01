import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";
import { expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { inspectTenantTableInventory } from "./academic/tenantPurgeAction";
import { billingRunSize } from "./billingRunReview";

const convexRoot = new URL("../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob("../**/*.ts")).map(([path, load]) =>
  [`./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`, load]));
const runs = api.functions.billingRuns;
const limit = { bytesRead: 8 * 1024 * 1024, bytesWritten: 8 * 1024 * 1024,
  documentsRead: 2200, databaseQueries: 2200, documentsWritten: 2000, functionsScheduled: 0 };
const dates = { createdAt: 1, updatedAt: 1 };

const identity = (subject: string) => ({ subject, tokenIdentifier: `https://auth.school.test|${subject}` });

async function fixture(sizes: number[] = [2, 2], withBank = true) {
  const t = convexTest({ schema, modules, transactionLimits: limit });
  const scope = await t.run(async ctx => {
    const schoolId = await ctx.db.insert("schools", { name: "Bill Run School", slug: "bill-run-school", status: "active",
      features: ALL_SCHOOL_MODULE_FEATURES, ...dates });
    const foreignSchoolId = await ctx.db.insert("schools", { name: "Other School", slug: "other-school", status: "active",
      features: ALL_SCHOOL_MODULE_FEATURES, ...dates });
    for (const [subject, role] of [["maker", "admin"], ["checker", "admin"], ["parent", "parent"]] as const) {
      const token = identity(subject).tokenIdentifier;
      const userId = await ctx.db.insert("users", { schoolId, role, name: subject, email: `${subject}@example.test`,
        authId: subject, authTokenIdentifier: token, ...dates });
      if (subject !== "maker") continue;
      const personId = await ctx.db.insert("persons", { authTokenIdentifier: token, name: subject, email: `${subject}@example.test`,
        status: "active", identityReconciliationState: "resolved", ...dates });
      await ctx.db.patch("users", userId, { personId });
      const membershipId = await ctx.db.insert("branchMemberships", { schoolId, personId, legacyUserId: userId,
        displayTitle: "Bursar", status: "active", isDefaultBranch: true, permissionsManagedAt: 1, joinedAt: 1, updatedAt: 1 });
      await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "finance.invoices.issue", grantedAt: 1 });
    }
    const now = Date.now();
    const day = 86_400_000;
    const period = { startDate: now - day, endDate: now + 30 * day, isActive: true, ...dates };
    const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "Billing test session", ...period });
    const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "First Term", ...period });
    const bankId = withBank ? await ctx.db.insert("schoolBankAccounts", { schoolId, bankName: "Example Bank", accountName: "Bill Run School",
      accountNumber: "1234567890", status: "active", currency: "NGN", isDefault: true, ...dates }) : undefined;
    const foreignClassId = await ctx.db.insert("classes", { schoolId: foreignSchoolId, name: "Foreign class", level: "Primary", ...dates });
    return { schoolId, sessionId, termId, bankId, foreignSchoolId, foreignClassId, dueDate: period.endDate };
  });
  const classes = [];
  for (const [index, size] of sizes.entries()) {
    classes.push(await t.run(async ctx => {
      const schoolId = scope.schoolId;
      const classId = await ctx.db.insert("classes", { schoolId, name: `Primary ${index + 1}`, level: "Primary", ...dates });
      const studentIds: Id<"students">[] = [];
      for (let position = 1; position <= size; position++) {
        const name = `Student ${index + 1}-${position}`;
        const userId = await ctx.db.insert("users", { schoolId, role: "student", name,
          authId: `student-${index}-${position}`, email: `${index}-${position}@example.test`, ...dates });
        studentIds.push(await ctx.db.insert("students", { schoolId, classId, userId, admissionNumber: `${index}-${position}`, ...dates }));
      }
      return { classId, studentIds };
    }));
  }
  const { schoolId, sessionId, termId, dueDate } = scope;
  const input: FunctionArgs<typeof runs.previewBillingRun> = { schoolId, sessionId, termId, dueDate, name: "School trip", classes,
    lineItems: [{ label: "Transport", amountMinor: 1205, category: "transport" }] };
  const maker = t.withIdentity(identity("maker"));
  const checker = t.withIdentity(identity("checker"));
  const parent = t.withIdentity(identity("parent"));
  const save = async (bill = input, idempotencyKey = "school-trip") => {
    const { reviewedVersion } = await maker.query(runs.previewBillingRun, bill);
    const request = { ...bill, idempotencyKey, reviewedVersion };
    const saved = await maker.mutation(runs.saveBillingRunReview, request);
    const target = { schoolId, runId: saved.runId };
    return { saved, request, target, confirm: { ...target, reviewedVersion } };
  };
  const records = async () => {
    const invoices: Doc<"studentInvoices">[] = [];
    let cursor: string | null = null;
    do {
      const page = await t.run(ctx => ctx.db.query("studentInvoices").paginate({ cursor, numItems: 25 }));
      invoices.push(...page.page);
      cursor = page.isDone ? null : page.continueCursor;
    } while (cursor !== null);
    return t.run(async ctx => ({ invoices, entries: await ctx.db.query("ledgerEntries").collect(),
      audit: (await ctx.db.query("auditEvents").collect()).map(event => event.action),
      payments: await ctx.db.query("billingPayments").collect(),
    }));
  };
  return { t, ...scope, classes, input, maker, checker, parent, save, records };
}

const discovery = (schoolId: Id<"schools">) => ({ schoolId, paginationOpts: { cursor: null, numItems: 10 } });

test("recovers lost replies and concurrent replays while issuing 200 maximum-item bills under transaction budgets", async () => {
  const f = await fixture(Array<number>(10).fill(20));
  // Historical enrollment exercises indexed evidence reads instead of today's class field.
  const subjectIds = await f.t.run(async ctx => {
    await ctx.db.patch("academicSessions", f.sessionId, { isActive: false });
    return Promise.all(Array.from({ length: 6 }, (_, index) => ctx.db.insert("subjects", {
      schoolId: f.schoolId, name: `Subject ${index}`, code: `S${index}`, ...dates,
    })));
  });
  for (const { classId, studentIds } of f.classes) {
    await f.t.run(async ctx => {
      for (const studentId of studentIds) {
        const student = await ctx.db.get(studentId);
        if (!student) throw new Error("Missing fixture student");
        for (const subjectId of subjectIds) await ctx.db.insert("assessmentRecords", {
          schoolId: f.schoolId, sessionId: f.sessionId, termId: f.termId, classId, studentId, subjectId,
          ca1: 0, ca2: 0, ca3: 0, examRawScore: 0, examScaledScore: 0, total: 0, gradeLetter: "A", remark: "A".repeat(200),
          examInputModeSnapshot: "raw", examRawMaxSnapshot: 100, status: "draft", enteredBy: student.userId,
          updatedBy: student.userId, ...dates,
        });
      }
    });
  }
  const lineItems = Array.from({ length: 30 }, () => ({ label: "界".repeat(500), amountMinor: 1205, category: "transport" as const }));
  const input = { ...f.input, lineItems };
  const review = await f.maker.query(runs.previewBillingRun, input);
  expect(review).toMatchObject({ count: 200, conflictCount: 0, amountMinor: 36_150, totalMinor: 7_230_000,
    bankTransferAccount: { bankName: "Example Bank", maskedAccountNumber: expect.stringMatching(/7890$/) } });
  expect(review.classes).toHaveLength(10);
  expect(review.classes[0]).toMatchObject({ count: 20, totalMinor: 723_000 });
  expect(review.classes[0].rows[0].name).toBe("Student 1-1");
  expect(await f.records()).toEqual({ invoices: [], entries: [], audit: [], payments: [] });

  const first = await f.save(input);
  const reload = f.t.withIdentity(identity("maker"));
  const rediscovered = await reload.query(runs.listBillingRuns, discovery(f.schoolId));
  expect(rediscovered.page).toMatchObject([{ runId: first.saved.runId, idempotencyKey: first.request.idempotencyKey, state: "review", pending: 200, issued: 0 }]);
  expect(await reload.mutation(runs.saveBillingRunReview, first.request)).toEqual(first.saved);
  expect(await reload.query(runs.getBillingRun, first.target)).toEqual(first.saved);
  expect(JSON.stringify(first.saved)).not.toContain("1234567890");
  expect(await f.records()).toEqual({ invoices: [], entries: [], audit: ["billing_run_review_saved"], payments: [] });

  await expect(reload.mutation(runs.advanceBillingRun, { ...first.target, expectedStep: 0 })).rejects.toThrow(/confirm/i);
  await expect(reload.mutation(runs.confirmBillingRun, { ...first.confirm, reviewedVersion: "wrong" })).rejects.toThrow(/review/i);
  await f.maker.mutation(runs.confirmBillingRun, first.confirm); // lost reply
  expect(await reload.mutation(runs.confirmBillingRun, first.confirm)).toMatchObject({ state: "ready", pending: 200, nextStep: 0 });
  expect((await f.records()).invoices).toHaveLength(0);
  await expect(reload.mutation(runs.advanceBillingRun, { ...first.target, expectedStep: 1 })).rejects.toThrow(/reload/i);
  const step = (expectedStep: number) => reload.mutation(runs.advanceBillingRun, { ...first.target, expectedStep });
  const [a, b] = await Promise.all([step(0), step(0)]);
  expect(a).toEqual(b);
  expect(a).toMatchObject({ nextStep: 1, issued: 25, pending: 175 });
  expect(await reload.query(runs.getBillingRun, first.target)).toEqual(a);
  for (let index = 1; index < 8; index++) {
    expect(await step(index)).toMatchObject({ nextStep: index + 1, issued: 25 * (index + 1) });
  }
  const finished = await step(0); // delayed reply/replay must not advance any other step
  expect(finished).toMatchObject({ state: "finished", nextStep: 8, pending: 0, issued: 200, blocked: 0 });
  expect(await step(8)).toEqual(finished);
  expect(await reload.mutation(runs.confirmBillingRun, first.confirm)).toEqual(finished);
  expect(await reload.mutation(runs.saveBillingRunReview, first.request)).toEqual(finished);
  const { invoices, entries, audit, payments } = await f.records();
  expect(invoices).toHaveLength(200);
  expect(invoices.every(invoice => invoice.origin === "adhoc" && !invoice.feePlanId && invoice.status === "issued" &&
    invoice.balanceDue === 361.50 && invoice.currency === "NGN" && invoice.lineItems.length === 30 &&
    invoice.paymentInstructionsSnapshot?.accountNumber === "1234567890")).toBe(true);
  expect(new Set(invoices.map(invoice => invoice.studentId)).size).toBe(200);
  expect(new Set(invoices.map(invoice => invoice.invoiceNumber)).size).toBe(200);
  expect(new Set(entries.map(entry => entry.invoiceId))).toEqual(new Set(invoices.map(invoice => invoice._id)));
  expect(entries).toHaveLength(200);
  expect(entries.every(entry => entry.kind === "charge" && entry.amountMinor === 36_150 && entry.fundingSource === "family")).toBe(true);
  expect(new Set(entries.map(entry => entry.idempotencyKey)).size).toBe(200);
  expect(audit.filter(action => action === "charge")).toHaveLength(200);
  expect(audit.filter(action => action === "billing_run_advanced")).toHaveLength(8);
  expect(audit).toHaveLength(210);
  expect(payments).toHaveLength(0);
  expect(billingRunSize(await f.t.run(ctx => ctx.db.get(first.saved.runId)))).toBeLessThan(128 * 1024);
}, 90_000);

test("rejects unsafe selections and mismatched or cross-actor save replays", async () => {
  const f = await fixture();
  const [one, two] = f.classes;
  const preview = (overrides: Partial<typeof f.input>) => f.maker.query(runs.previewBillingRun, { ...f.input, ...overrides });
  await expect(preview({ classes: [one, { ...two, studentIds: [one.studentIds[0]] }] })).rejects.toThrow(/only once/i);
  await expect(preview({ classes: [one, one] })).rejects.toThrow(/different classes/i);
  await expect(preview({ classes: [{ ...one, studentIds: Array<Id<"students">>(201).fill(one.studentIds[0]) }] })).rejects.toThrow(/200 students/i);
  await expect(preview({ classes: Array<typeof one>(11).fill(one) })).rejects.toThrow(/10 different classes/i);
  await expect(preview({ lineItems: [] })).rejects.toThrow(/1 to 30/);
  await expect(preview({ lineItems: [{ ...f.input.lineItems[0], amountMinor: 1.01 }] })).rejects.toThrow(/whole kobo/i);
  // @ts-expect-error The API must reject tuition from untyped clients as well.
  await expect(preview({ lineItems: [{ ...f.input.lineItems[0], category: "tuition" }] })).rejects.toThrow();
  expect(await preview({ classes: [{ ...one, classId: f.foreignClassId }] })).toMatchObject({ conflictCount: 2, totalMinor: 0,
    classes: [{ name: "Unavailable class", rows: [expect.objectContaining({ name: null, conflict: "class_unavailable" }), expect.anything()] }] });
  expect(await preview({ classes: [{ ...two, studentIds: [one.studentIds[0]] }] })).toMatchObject({ conflictCount: 1, totalMinor: 0,
    classes: [{ rows: [expect.objectContaining({ conflict: "enrollment_changed" })] }] });
  const first = await f.save();
  await expect(f.maker.mutation(runs.saveBillingRunReview, { ...first.request, name: "Different bill" })).rejects.toThrow(/already been used/);
  await expect(f.checker.mutation(runs.saveBillingRunReview, first.request)).rejects.toThrow(/already been used/);
  await expect(f.checker.query(runs.getBillingRun, first.target)).rejects.toThrow(/not found/);
  await expect(f.checker.mutation(runs.confirmBillingRun, first.confirm)).rejects.toThrow(/not found/);
  await expect(f.checker.mutation(runs.advanceBillingRun, { ...first.target, expectedStep: 0 })).rejects.toThrow(/not found/);
  expect(await f.checker.query(runs.listBillingRuns, discovery(f.schoolId))).toMatchObject({ page: [] });
  await expect(f.parent.query(runs.previewBillingRun, f.input)).rejects.toThrow();
  await expect(f.maker.query(runs.listBillingRuns, discovery(f.foreignSchoolId))).rejects.toThrow();
  expect(await f.records()).toEqual({ invoices: [], entries: [], audit: ["billing_run_review_saved"], payments: [] });
});

test("stale saves and confirms post nothing; post-confirmation drift blocks only affected pending rows", async () => {
  const f = await fixture([26, 26, 9]);
  const [one, two, three] = f.classes;
  const mover = one.studentIds[25];
  const args = { ...f.input, reviewedVersion: (await f.maker.query(runs.previewBillingRun, f.input)).reviewedVersion,
    idempotencyKey: "stale-save" };
  const move = (classId: Id<"classes">) => f.t.run(ctx => ctx.db.patch("students", mover, { classId }));
  await move(two.classId);
  await expect(f.maker.mutation(runs.saveBillingRunReview, args)).rejects.toThrow(/review.*again/i);
  await move(one.classId);
  const first = await f.save();
  await move(two.classId);
  await expect(f.maker.mutation(runs.confirmBillingRun, first.confirm)).rejects.toThrow(/review.*again/i);
  expect(await f.records()).toEqual({ invoices: [], entries: [], audit: ["billing_run_review_saved"], payments: [] });
  await move(one.classId);
  await f.maker.mutation(runs.confirmBillingRun, first.confirm);
  const step = (expectedStep: number) => f.maker.mutation(runs.advanceBillingRun, { ...first.target, expectedStep });
  expect(await step(0)).toMatchObject({ issued: 25, pending: 36 });
  await move(two.classId);
  await f.t.run(ctx => ctx.db.patch("classes", three.classId, { isArchived: true }));
  expect(await step(1)).toMatchObject({ issued: 49, blocked: 10, pending: 2 });
  await f.t.run(ctx => ctx.db.patch("classes", three.classId, { isArchived: false }));
  const ended = await step(2);
  expect(ended).toMatchObject({ issued: 51, blocked: 10, pending: 0, state: "finished" });
  expect(ended.classes[0].rows[25].outcome).toEqual({ status: "blocked", reason: "enrollment_changed" });
  expect(ended.classes[2].rows.every(row => row.outcome.status === "blocked" && row.outcome.reason === "class_unavailable")).toBe(true);
  const counts = await f.records();
  expect(counts.invoices).toHaveLength(51);
  expect(counts.entries).toHaveLength(51);
  expect(counts.audit).toHaveLength(56);
});

test("rechecks the initiating grant and required modules on every call, even on a replay", async () => {
  const f = await fixture([26, 26]);
  const run = await f.save();
  await f.maker.mutation(runs.confirmBillingRun, run.confirm);
  await f.maker.mutation(runs.advanceBillingRun, { ...run.target, expectedStep: 0 });
  const allCalls = () => [f.maker.query(runs.previewBillingRun, f.input), f.maker.query(runs.getBillingRun, run.target),
    f.maker.query(runs.listBillingRuns, discovery(f.schoolId)), f.maker.mutation(runs.saveBillingRunReview, run.request),
    f.maker.mutation(runs.confirmBillingRun, run.confirm), f.maker.mutation(runs.advanceBillingRun, { ...run.target, expectedStep: 0 }),
    f.maker.mutation(runs.advanceBillingRun, { ...run.target, expectedStep: 1 })];
  const grant = await f.t.run(async ctx => {
    const row = await ctx.db.query("membershipDirectGrants").first();
    if (!row) throw new Error("Missing fixture grant");
    await ctx.db.delete(row._id);
    const { _id, _creationTime, ...fields } = row;
    return fields;
  });
  expect((await Promise.allSettled(allCalls())).map(result => result.status)).toEqual(Array(7).fill("rejected"));
  await f.t.run(ctx => ctx.db.insert("membershipDirectGrants", grant));
  for (const feature of ["billing", "collectionsV2"]) {
    await f.t.run(ctx => ctx.db.patch("schools", f.schoolId, { features: { ...ALL_SCHOOL_MODULE_FEATURES, [feature]: false } }));
    expect((await Promise.allSettled(allCalls())).map(result => result.status)).toEqual(Array(7).fill("rejected"));
  }
  const counts = await f.records();
  expect(counts.invoices).toHaveLength(25);
  expect(counts.entries).toHaveLength(25);
  expect(counts.audit).toHaveLength(28);
  await f.t.run(ctx => ctx.db.patch("schools", f.schoolId, { features: ALL_SCHOOL_MODULE_FEATURES }));
  expect(await f.maker.query(runs.getBillingRun, run.target)).toMatchObject({ nextStep: 1, issued: 25, pending: 27 });
});

test.each(["edit", "retire", "add default", "duplicate default"] as const)("never substitutes a destination after confirmation: %s", async change => {
  const f = await fixture([26, 26], change !== "add default");
  const run = await f.save();
  const bankId = f.bankId;
  const updateDestination = () => f.t.run(async ctx => {
    if (bankId && change !== "duplicate default") {
      await ctx.db.patch("schoolBankAccounts", bankId, change === "retire" ? { status: "archived" } : { accountNumber: "0123456789" });
    } else {
      await ctx.db.insert("schoolBankAccounts", { schoolId: f.schoolId, bankName: "New Bank", accountName: "Bill Run School",
        accountNumber: "0987654321", status: "active", currency: "NGN", isDefault: true, ...dates });
    }
  });
  if (change === "edit" && bankId) {
    await updateDestination();
    await expect(f.maker.mutation(runs.confirmBillingRun, run.confirm)).rejects.toThrow(/review.*again/i);
    expect((await f.records()).invoices).toHaveLength(0);
    await f.t.run(ctx => ctx.db.patch("schoolBankAccounts", bankId, { accountNumber: "1234567890" }));
  }
  await f.maker.mutation(runs.confirmBillingRun, run.confirm);
  await f.maker.mutation(runs.advanceBillingRun, { ...run.target, expectedStep: 0 });
  await updateDestination();
  const stopped = await f.maker.mutation(runs.advanceBillingRun, { ...run.target, expectedStep: 1 });
  expect(stopped).toMatchObject({ state: "stopped", stopReason: "destination_changed", nextStep: 1, issued: 25, blocked: 27, pending: 0 });
  const remaining = stopped.classes.map(({ classId, rows }) => ({ classId, studentIds: rows.flatMap(({ studentId, outcome }) => {
    if (outcome.status !== "blocked") return [];
    expect(outcome.reason).toBe("destination_changed");
    return [studentId];
  }) }));
  expect(await f.maker.mutation(runs.advanceBillingRun, { ...run.target, expectedStep: 1 })).toEqual(stopped);
  const counts = await f.records();
  expect(counts.invoices).toHaveLength(25);
  expect(counts.invoices.every(row => row.paymentInstructionsSnapshot?.accountNumber === (bankId ? "1234567890" : undefined))).toBe(true);
  expect(counts.entries).toHaveLength(25);
  expect(counts.audit).toHaveLength(29);
  if (change !== "edit" || !bankId) return;

  await f.t.run(ctx => ctx.db.patch("schoolBankAccounts", bankId, { accountNumber: "1234567890" }));
  expect(await f.maker.mutation(runs.advanceBillingRun, { ...run.target, expectedStep: 1 })).toEqual(stopped);
  const replacement = await f.save({ ...f.input, classes: remaining }, "replace-confirmed-unissued");
  await f.maker.mutation(runs.confirmBillingRun, replacement.confirm);
  await f.maker.mutation(runs.advanceBillingRun, { ...replacement.target, expectedStep: 0 });
  expect(await f.maker.mutation(runs.advanceBillingRun, { ...replacement.target, expectedStep: 1 }))
    .toMatchObject({ state: "finished", issued: 27, blocked: 0, pending: 0 });
  expect(await f.maker.mutation(runs.advanceBillingRun, { ...run.target, expectedStep: 1 })).toEqual(stopped);
  const final = await f.records();
  expect(final.invoices).toHaveLength(52);
  expect(new Set(final.invoices.map(invoice => invoice.studentId)).size).toBe(52);
  expect(final.entries).toHaveLength(52);
  expect(final.audit).toHaveLength(60);
});

test("a failed step rolls back bills, charges, audit and outcomes; cancellation never requeues an issued row", async () => {
  const f = await fixture();
  const run = await f.save({ ...f.input, classes: [f.classes[0], { ...f.classes[1], studentIds: f.classes[1].studentIds.slice(0, 1) }] });
  await f.maker.mutation(runs.confirmBillingRun, run.confirm);
  const poisonId = await f.t.run(ctx => ctx.db.insert("financeOperations", { schoolId: f.schoolId,
    idempotencyKey: `billing-run:${run.saved.runId}:${f.classes[0].studentIds[1]}`, request: "collision", entryIds: [] }));
  const step = { ...run.target, expectedStep: 0 };
  await expect(f.maker.mutation(runs.advanceBillingRun, step)).rejects.toThrow(/existing charge/);
  expect(await f.maker.query(runs.getBillingRun, run.target)).toMatchObject({ nextStep: 0, pending: 3, issued: 0 });
  expect(await f.records()).toEqual({ invoices: [], entries: [], audit: ["billing_run_review_saved", "billing_run_confirmed"], payments: [] });
  await f.t.run(ctx => ctx.db.delete(poisonId));
  const issued = await f.maker.mutation(runs.advanceBillingRun, step);
  const outcome = issued.classes[0].rows[0].outcome;
  if (outcome.status !== "issued") throw new Error("Expected an issued bill");
  const billing = api.functions.billing;
  const target = { schoolId: f.schoolId, invoiceId: outcome.invoiceId };
  const preview = await f.maker.query(billing.previewCancelSingleInvoice, target);
  expect(preview.blockedReason).toBeNull();
  await f.maker.mutation(billing.cancelSingleInvoice, { ...target, reviewedVersion: preview.reviewedVersion,
    reason: "Wrong charge", idempotencyKey: "cancel-trip" });
  expect(await f.maker.mutation(runs.advanceBillingRun, step)).toEqual(issued);
  const counts = await f.records();
  expect(counts.invoices).toHaveLength(3);
  expect(counts.invoices.some(invoice => invoice.studentId === f.classes[1].studentIds[1])).toBe(false);
  expect(counts.invoices.find(invoice => invoice._id === outcome.invoiceId)?.status).toBe("cancelled");
  expect(counts.entries).toHaveLength(4);
  expect(counts.entries.find(entry => entry.kind === "adjustment")).toMatchObject({ amountMinor: -1205, invoiceId: outcome.invoiceId });
  expect(counts.audit).toHaveLength(8);
});

test("purge inventory pages bill-run records and the exact-tenant purge includes them", async () => {
  const f = await fixture();
  const { saved } = await f.save();
  await f.t.run(async ctx => {
    const run = await ctx.db.get(saved.runId);
    if (!run) throw new Error("Missing fixture run");
    const { _id, _creationTime, ...fields } = run;
    for (let i = 0; i < 25; i++) await ctx.db.insert("billingRuns", { ...fields, idempotencyKey: `extra-${i}` });
  });
  const purge = internal.functions.academic.tenantPurge;
  const target = { schoolId: f.schoolId, schoolSlug: "bill-run-school" };
  const args = { ...target, tableName: "billingRuns" } as const;
  const page = await f.t.query(purge.inspectTenantTableInternal, args);
  expect(page).toMatchObject({ count: 25, truncated: false, continueCursor: expect.any(String) });
  expect(await f.t.query(purge.inspectTenantTableInternal, { ...args, cursor: page.continueCursor })).toEqual({ count: 1, truncated: false });
  expect(await f.t.run(ctx => inspectTenantTableInventory(ctx, args))).toEqual({ count: 26, truncated: false });
  // Existing purge first drains school-owned audit rows, then the billing run table.
  const batches: (string | undefined)[] = [];
  for (let i = 0; i < 3 && !batches.includes("billingRuns"); i++) {
    batches.push((await f.t.mutation(purge.purgeTenantBatchInternal, target)).tableName);
  }
  expect(batches).toContain("billingRuns");
  expect(await f.t.query(purge.verifyTenantTableEmptyInternal, { schoolId: f.schoolId, tableName: "billingRuns" })).toBe(true);
});
