import { paginationOptsValidator } from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { recordAuditEventHelper } from "./academic/audit";
import { maskAccountNumber, resolveInvoiceBankAccount, snapshotInvoicePaymentInstructionsHelper } from "./academic/bankAccounts";
import { getActiveSession } from "./academic/sessionScope";
import { classifySessionPhase, getStudentClassForSession, isStudentEnrolledInClassForSession, listActiveStudentsInClassForSession, studentMembershipReadBudget } from "./academic/studentClassMembership";
import { getReadableUserName } from "./academic/studentNameCompat";
import { financeActor, requireUniqueBatch, runFinanceBatch } from "./billingFinanceAccess";
import { financeKey, financeReason, invoiceVersion, postLedgerEntry, requirePositiveMinor } from "./billingLedger";
import { billingLineItemCategoryValidator, generateBillingInvoiceNumber, minorToNaira } from "./billingShared";

const classBillValidator = v.object({
  schoolId: v.id("schools"), classId: v.id("classes"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  studentIds: v.array(v.id("students")), name: v.string(), dueDate: v.number(),
  bankAccountId: v.optional(v.id("schoolBankAccounts")),
  lineItems: v.array(v.object({ label: v.string(), amountMinor: v.number(), category: billingLineItemCategoryValidator })),
});
type ClassBill = Infer<typeof classBillValidator>;

async function previewBill(ctx: QueryCtx, args: ClassBill) {
  requireUniqueBatch(args.studentIds);
  const name = financeReason(args.name);
  if (!Number.isSafeInteger(args.dueDate) || args.dueDate <= 0) throw new ConvexError("Enter a valid due date");
  if (!args.lineItems.length || args.lineItems.length > 30) throw new ConvexError("Provide 1 to 30 invoice items");
  const [school, classDoc, session, term] = await Promise.all([
    ctx.db.get("schools", args.schoolId), ctx.db.get("classes", args.classId),
    ctx.db.get("academicSessions", args.sessionId), ctx.db.get("academicTerms", args.termId),
  ]);
  if (!school || classDoc?.schoolId !== args.schoolId || session?.schoolId !== args.schoolId ||
      term?.schoolId !== args.schoolId || term.sessionId !== session._id) {
    throw new ConvexError("The class, session and term must belong to this school");
  }
  if (args.bankAccountId) await resolveInvoiceBankAccount(ctx, args.schoolId, "NGN", args.bankAccountId);
  let amountMinor = 0;
  const lineItems = args.lineItems.map((item, order) => {
    requirePositiveMinor(item.amountMinor);
    amountMinor += item.amountMinor;
    return { id: `item-${order + 1}`, label: financeReason(item.label), category: item.category,
      amount: minorToNaira(item.amountMinor), order };
  });
  requirePositiveMinor(amountMinor * args.studentIds.length);
  const rows = await Promise.all(args.studentIds.map(async studentId => {
    const student = await ctx.db.get("students", studentId);
    const enrolled = student?.schoolId === args.schoolId && !student.isArchived && await isStudentEnrolledInClassForSession(ctx, {
      schoolId: args.schoolId, student, classId: args.classId, sessionId: args.sessionId, session,
    });
    return { studentId, amountMinor, conflict: enrolled ? null : "Student is not enrolled in this class for the selected session" };
  }));
  const count = rows.filter(row => row.conflict === null).length;
  return { name, lineItems, rows, count, conflictCount: rows.length - count, totalMinor: count * amountMinor,
    amountMinor, schoolPrefix: school.slug.toUpperCase() };
}

const arrearsArgs = v.object({
  schoolId: v.id("schools"), studentId: v.id("students"), sessionId: v.id("academicSessions"), termId: v.id("academicTerms"),
  sourceReference: v.string(), asOf: v.number(), dueDate: v.number(), amountMinor: v.number(), reason: v.string(),
  bankAccountId: v.optional(v.id("schoolBankAccounts")),
});
type ArrearsArgs = Infer<typeof arrearsArgs>;

const arrearsReferenceArgs = arrearsArgs.pick("schoolId", "studentId", "sourceReference");
type ArrearsReferenceArgs = Infer<typeof arrearsReferenceArgs>;

function activeInvoice(invoice: Doc<"studentInvoices">) {
  return invoice.status !== "cancelled" && invoice.revokedAt == null;
}

async function arrearsInvoiceHistory(ctx: QueryCtx, { schoolId, studentId }: Omit<ArrearsReferenceArgs, "sourceReference">) {
  const history = await ctx.db.query("studentInvoices").withIndex("by_student", q => q.eq("studentId", studentId)).take(101);
  if (history.length > 100) throw new ConvexError("This student's invoice history is too large to review here");
  return history.filter(invoice => invoice.schoolId === schoolId && activeInvoice(invoice));
}

async function arrearsReferenceInUse(ctx: QueryCtx, schoolId: ArrearsArgs["schoolId"], sourceReference: string,
  history: Doc<"studentInvoices">[]) {
  const normalized = sourceReference.toLowerCase();
  if (history.some(invoice => invoice.manualOutstandingFee?.sourceReference.trim().toLowerCase() === normalized ||
      invoice.invoiceNumber.toLowerCase() === normalized)) return true;
  const claim = await ctx.db.query("documentedArrearsReferences").withIndex("by_school_and_reference_and_status", q =>
    q.eq("schoolId", schoolId).eq("normalizedReference", normalized).eq("status", "active")).first();
  if (claim) return true;
  const variants = [...new Set([sourceReference, sourceReference.toUpperCase(), normalized])];
  const hits = await Promise.all(variants.map(number => ctx.db.query("studentInvoices")
    .withIndex("by_school_and_number", q => q.eq("schoolId", schoolId).eq("invoiceNumber", number))
    .filter(q => q.and(q.neq(q.field("status"), "cancelled"),
      q.or(q.eq(q.field("revokedAt"), undefined), q.eq(q.field("revokedAt"), null)))).first()));
  return hits.some(Boolean);
}

export const checkDocumentedArrearsReference = query({
  args: arrearsReferenceArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.invoices.issue");
    const student = await ctx.db.get("students", args.studentId);
    if (student?.schoolId !== args.schoolId || student.isArchived) throw new ConvexError("Choose a student in this school");
    const reference = financeKey(args.sourceReference);
    return { available: !await arrearsReferenceInUse(ctx, args.schoolId, reference, await arrearsInvoiceHistory(ctx, args)) };
  },
});

async function previewArrears(ctx: QueryCtx, args: ArrearsArgs) {
  requirePositiveMinor(args.amountMinor);
  if (!Number.isSafeInteger(args.asOf) || args.asOf <= 0 || !Number.isSafeInteger(args.dueDate) || args.dueDate <= 0) {
    throw new ConvexError("Enter valid balance and due dates");
  }
  const sourceReference = financeKey(args.sourceReference);
  const reason = financeReason(args.reason);
  const [student, session, term] = await Promise.all([
    ctx.db.get("students", args.studentId), ctx.db.get("academicSessions", args.sessionId), ctx.db.get("academicTerms", args.termId),
  ]);
  if (student?.schoolId !== args.schoolId || student.isArchived || session?.schoolId !== args.schoolId ||
      term?.schoolId !== args.schoolId || term.sessionId !== session._id) {
    throw new ConvexError("Choose a student, session and term in this school");
  }
  const activeSession = session.isActive ? session : await getActiveSession(ctx, args.schoolId);
  const classId = await getStudentClassForSession(ctx, { student, schoolId: args.schoolId, sessionId: session._id,
    preferHistoricalSource: classifySessionPhase(session, activeSession) === "historical" });
  if ((await ctx.db.get("classes", classId))?.schoolId !== args.schoolId) {
    throw new ConvexError("Choose a student, session and term in this school");
  }
  const existing = await arrearsInvoiceHistory(ctx, args);
  if (await arrearsReferenceInUse(ctx, args.schoolId, sourceReference, existing)) {
    throw new ConvexError("This school record reference already appears on a bill in this school.");
  }
  const review = existing.filter(invoice => invoice.manualOutstandingFee || invoice.status !== "draft");
  const account = await resolveInvoiceBankAccount(ctx, args.schoolId, "NGN", args.bankAccountId);
  const evidence = JSON.stringify([{ ...args, sourceReference, reason }, classId,
    account ? [account._id, account.updatedAt, account.accountNumber] : null,
    review.map(invoice => [invoice._id, invoice.invoiceNumber, invoice.sessionId, invoice.termId, invoice.manualOutstandingFee, invoiceVersion(invoice)])]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(evidence));
  return { classId, sourceReference, reason,
    bankTransferAccount: account ? {
      bankAccountId: account._id, label: account.label, bankName: account.bankName, accountName: account.accountName,
      maskedAccountNumber: maskAccountNumber(account.accountNumber), currency: account.currency, isDefault: account.isDefault,
    } : null,
    existingBills: review.map(invoice => ({ invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, currency: invoice.currency,
      termId: invoice.termId, name: invoice.feePlanNameSnapshot, status: invoice.status, balanceDue: invoice.balanceDue })),
    reviewedVersion: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("") };
}

async function findArrearsStudents(ctx: QueryCtx, schoolId: ArrearsArgs["schoolId"], number: string, search: string,
  sessionId?: Id<"academicSessions">, preferHistoricalSource = false) {
  const exactAdmission = async (value: string) => {
    if (!value || value.length > 200) return [];
    const variants = [...new Set([value, value.toUpperCase(), value.toLowerCase()])];
    const hits = await Promise.all(variants.map(candidate =>
      ctx.db.query("students").withIndex("by_school_and_admission_number", q =>
        q.eq("schoolId", schoolId).eq("admissionNumber", candidate)).take(2),
    ));
    return hits.flat();
  };
  const needle = search.toLowerCase();
  const tokens = search.length >= 2 && search.length <= 200 ? needle.match(/[\p{L}\p{N}]+/gu) ?? [] : [];
  const nameQueries = tokens.length ? [...new Set([search, ...tokens.slice(0, 3)])] : [];
  const [legacyExact, searchExact, candidates, nameBatches, schoolClasses] = await Promise.all([
    exactAdmission(number),
    search.length >= 2 && search !== number ? exactAdmission(search) : Promise.resolve([]),
    // A bounded directory fallback supports admission-number substrings that aren't full-text indexed.
    tokens.length ? ctx.db.query("students").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(400) : Promise.resolve([]),
    Promise.all(nameQueries.map(term => ctx.db.query("users").withSearchIndex("search_name_and_school", q =>
      q.search("name", term).eq("schoolId", schoolId)).filter(q => q.eq(q.field("role"), "student")).take(32))),
    tokens.length ? ctx.db.query("classes").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(200) : Promise.resolve([]),
  ]);
  const classMap = new Map(schoolClasses.map(klass => [klass._id, Promise.resolve<Doc<"classes"> | null>(klass)]));
  const matchingClasses = schoolClasses.filter(klass => !klass.isArchived && tokens.some(token => klass.name.toLowerCase().includes(token)))
    .sort((a, b) => Number(b.name.toLowerCase() === needle) - Number(a.name.toLowerCase() === needle))
    .slice(0, 6);
  const uniqueUsers = new Map(nameBatches.flat().map(user => [user._id, user]));
  const [indexedStudents, classStudents, promotionBatches] = await Promise.all([
    Promise.all([...uniqueUsers.keys()].map(userId => ctx.db.query("students")
      .withIndex("by_school_and_user", q => q.eq("schoolId", schoolId).eq("userId", userId)).take(2))),
    Promise.all(matchingClasses.map(klass => ctx.db.query("students")
      .withIndex("by_school_and_class", q => q.eq("schoolId", schoolId).eq("classId", klass._id)).take(100))),
    // Raw class indexes cannot find promoted students outside the directory sample.
    sessionId ? Promise.all(matchingClasses.flatMap(klass => [
      ctx.db.query("studentPromotions").withIndex("by_to_class_and_to_session", q =>
        q.eq("toClassId", klass._id).eq("toSessionId", sessionId)).take(50),
      ...(preferHistoricalSource ? [ctx.db.query("studentPromotions").withIndex("by_from_class_and_from_session", q =>
        q.eq("fromClassId", klass._id).eq("fromSessionId", sessionId)).take(50)] : []),
    ])) : [],
  ]);
  const admissionCandidates = candidates.filter((row) => {
    if (row.isArchived) return false;
    const adm = row.admissionNumber.toLowerCase();
    return adm.includes(needle) || (tokens.length > 0 && tokens.every((token) => adm.includes(token)));
  });
  const unique = new Map([...legacyExact, ...searchExact, ...indexedStudents.flat(), ...classStudents.flat(), ...admissionCandidates].map(row => [row._id, row]));
  const promotedIds = new Set(promotionBatches.flat().filter(row => row.schoolId === schoolId).map(row => row.studentId));
  await Promise.all([...promotedIds].filter(id => !unique.has(id)).map(async id => {
    const row = await ctx.db.get("students", id);
    if (row?.schoolId === schoolId) unique.set(id, row);
  }));
  const summaries = await Promise.all([...unique.values()].map(async row => {
    if (row.isArchived) return null;
    const [user, classId] = await Promise.all([
      uniqueUsers.get(row.userId) ?? ctx.db.get("users", row.userId),
      sessionId ? getStudentClassForSession(ctx, { student: row, schoolId, sessionId, preferHistoricalSource }) : row.classId,
    ]);
    if (!classMap.has(classId)) classMap.set(classId, ctx.db.get("classes", classId));
    const klass = await classMap.get(classId);
    if (user?.schoolId !== schoolId || klass?.schoolId !== schoolId) return null;
    const { displayName, firstName, middleName, lastName } = getReadableUserName(user);
    const summary = { id: row._id, name: displayName, className: klass.name, admissionNumber: row.admissionNumber };
    const text = [displayName, firstName, middleName, lastName, klass.name, row.admissionNumber].join(" ").toLowerCase();
    const exact = row.admissionNumber.toLowerCase() === needle;
    const matches = search.length >= 2 && (exact || (tokens.length > 0 && tokens.every(token => text.includes(token))));
    return { summary, matches, exact };
  }));
  const legacyUnique = [...new Map(legacyExact.map(row => [row._id, row])).values()];
  return {
    student: legacyUnique.length === 1 ? summaries.find(row => row?.summary.id === legacyUnique[0]._id)?.summary ?? null : null,
    students: summaries.filter(row => row !== null).filter(row => row.matches)
      .sort((a, b) => Number(b.exact) - Number(a.exact) || a.summary.name.localeCompare(b.summary.name))
      .slice(0, 10).map(row => row.summary),
  };
}

export const getDocumentedArrearsOptions = query({
  args: { schoolId: v.id("schools"), sessionId: v.optional(v.id("academicSessions")), admissionNumber: v.optional(v.string()),
    search: v.optional(v.string()), includePeriods: v.optional(v.boolean()) },
  handler: async (ctx, { schoolId, sessionId, admissionNumber, search, includePeriods }) => {
    await financeActor(ctx, schoolId, "finance.invoices.issue");
    const [activeSession, requestedSession] = await Promise.all([
      getActiveSession(ctx, schoolId), sessionId ? ctx.db.get("academicSessions", sessionId) : null,
    ]);
    if (sessionId && requestedSession?.schoolId !== schoolId) throw new ConvexError("Choose a session in this school");
    const session = requestedSession ?? activeSession;
    const number = admissionNumber?.trim() ?? "";
    const withPeriods = includePeriods !== false;
    const limit = 500;
    const [sessions, terms, matches] = await Promise.all([
      withPeriods ? ctx.db.query("academicSessions").withIndex("by_school", q => q.eq("schoolId", schoolId)).take(limit + 1) : Promise.resolve([]),
      withPeriods ? ctx.db.query("academicTerms").withIndex("by_school_and_start_date", q => q.eq("schoolId", schoolId)).order("desc").take(limit + 1) : Promise.resolve([]),
      findArrearsStudents(ctx, schoolId, number, search?.trim() ?? number, session?._id,
        classifySessionPhase(session, activeSession) === "historical"),
    ]);
    if (sessions.length > limit || terms.length > limit) return { student: null, students: [], sessions: [], periodsUnavailable: true };
    return { ...matches, periodsUnavailable: false, sessions: sessions.filter(session => !session.isArchived)
      .sort((a, b) => b.startDate - a.startDate).map(session => ({ id: session._id, name: session.name,
        terms: terms.filter(term => term.sessionId === session._id && !term.isArchived).map(term => ({ id: term._id, name: term.name })) })) };
  },
});

export const previewDocumentedArrears = query({
  args: arrearsArgs,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.invoices.issue");
    // Keep the flag for Admin builds that still read it; the access check now decides eligibility.
    return { ...await previewArrears(ctx, args), canRecord: true };
  },
});

const recordArrearsArgs = arrearsArgs.extend({ reviewedVersion: v.string(), confirmedNotAlreadyBilled: v.literal(true), idempotencyKey: v.string() });

async function recordArrears(ctx: MutationCtx, args: Infer<typeof recordArrearsArgs>) {
    const actor = await financeActor(ctx, args.schoolId, "finance.invoices.issue");
    const { idempotencyKey: key, reviewedVersion, confirmedNotAlreadyBilled, ...charge } = args;
    const idempotencyKey = `outstanding-fee:${financeKey(key)}`;
    const request = JSON.stringify([charge, reviewedVersion, confirmedNotAlreadyBilled]);
    return runFinanceBatch(ctx, args.schoolId, idempotencyKey, request, async () => {
      const preview = await previewArrears(ctx, charge);
      if (preview.reviewedVersion !== reviewedVersion) throw new ConvexError("The student’s class or existing fees changed, or the bank transfer details were updated. Review again before recording the charge");
      const now = Date.now();
      if (charge.asOf > now) throw new ConvexError("The balance date cannot be in the future");
      const invoiceDoc = {
        schoolId: charge.schoolId, studentId: charge.studentId, classId: preview.classId, sessionId: charge.sessionId, termId: charge.termId,
        manualOutstandingFee: { sourceReference: preview.sourceReference, asOf: charge.asOf },
        origin: "adhoc" as const, ledgerVersion: 0, invoiceNumber: "", feePlanNameSnapshot: "Manually recorded fees", currency: "NGN",
        lineItems: [{ id: "recorded-fees", label: "Manually recorded fees", amount: minorToNaira(charge.amountMinor), category: "other" as const, order: 0 }],
        installmentSchedule: [], subtotal: 0, waiverAmount: 0, discountAmount: 0, totalAmount: 0, amountPaid: 0, balanceDue: 0,
        status: "issued" as const, dueDate: charge.dueDate, issuedAt: now, issuedBy: actor.userId, createdAt: now, updatedAt: now,
      };
      const invoiceId = await ctx.db.insert("studentInvoices", invoiceDoc);
      const invoice: Doc<"studentInvoices"> = { ...invoiceDoc, _id: invoiceId, _creationTime: now };
      const entryId = await postLedgerEntry(ctx, { kind: "charge", schoolId: charge.schoolId, invoice,
        idempotencyKey: `charge:${invoiceId}`, request, actor, amountMinor: charge.amountMinor, reason: preview.reason,
        externalReference: preview.sourceReference });
      await ctx.db.patch("studentInvoices", invoiceId, { invoiceNumber: generateBillingInvoiceNumber({ prefix: "OF", invoiceId }) });
      await snapshotInvoicePaymentInstructionsHelper(ctx, invoiceId, charge.bankAccountId);
      await ctx.db.insert("documentedArrearsReferences", {
        schoolId: charge.schoolId, invoiceId, normalizedReference: preview.sourceReference.toLowerCase(),
        sourceReference: preview.sourceReference, status: "active", createdAt: now, updatedAt: now,
      });
      return [entryId];
    });
}

export const recordDocumentedArrears = internalMutation({ args: recordArrearsArgs, handler: (ctx, args) => recordArrears(ctx, args) });

const arrearsClassRepairTargets = v.object({ schoolId: v.id("schools"), invoiceIds: v.array(v.id("studentInvoices")) });

async function reviewArrearsClassRepair(ctx: QueryCtx, { schoolId, invoiceIds }: Infer<typeof arrearsClassRepairTargets>) {
  requireUniqueBatch(invoiceIds);
  const activeSession = await getActiveSession(ctx, schoolId);
  const changes = [];
  const skipped: { invoiceId: Id<"studentInvoices">; reason: string }[] = [];
  for (const invoiceId of invoiceIds) {
    const invoice = await ctx.db.get("studentInvoices", invoiceId);
    if (!invoice || invoice.schoolId !== schoolId || !invoice.manualOutstandingFee || !activeInvoice(invoice)) {
      skipped.push({ invoiceId, reason: "Not an active documented-arrears invoice in this school." });
      continue;
    }
    const [student, session] = await Promise.all([
      ctx.db.get("students", invoice.studentId), ctx.db.get("academicSessions", invoice.sessionId),
    ]);
    if (student?.schoolId !== schoolId || session?.schoolId !== schoolId) {
      skipped.push({ invoiceId, reason: "Learner or session not found in this school." });
      continue;
    }
    const newClassId = await getStudentClassForSession(ctx, { student, schoolId, sessionId: session._id,
      preferHistoricalSource: classifySessionPhase(session, activeSession) === "historical" });
    if (newClassId === invoice.classId) {
      skipped.push({ invoiceId, reason: "Class already matches." });
      continue;
    }
    if ((await ctx.db.get("classes", newClassId))?.schoolId !== schoolId) {
      skipped.push({ invoiceId, reason: "Class not found in this school." });
      continue;
    }
    changes.push({ invoiceId, invoiceNumber: invoice.invoiceNumber, oldClassId: invoice.classId, newClassId });
  }
  return { changes, skipped };
}

export const previewDocumentedArrearsInvoiceClassRepair = internalQuery({
  args: arrearsClassRepairTargets.fields,
  handler: reviewArrearsClassRepair,
});

export const repairDocumentedArrearsInvoiceClass = internalMutation({
  args: { ...arrearsClassRepairTargets.fields, reason: v.string() },
  handler: async (ctx, args) => {
    const reason = financeReason(args.reason);
    const { changes, skipped } = await reviewArrearsClassRepair(ctx, args);
    const updatedAt = Date.now();
    for (const { invoiceId, invoiceNumber, oldClassId, newClassId } of changes) {
      await ctx.db.patch("studentInvoices", invoiceId, { classId: newClassId, updatedAt });
      await recordAuditEventHelper(ctx, {
        schoolId: args.schoolId, actorKind: "system", actorEmailSnapshot: "documented arrears class repair",
        module: "finance", action: "billing.documented_arrears_class_repaired", targetType: "studentInvoice", targetId: invoiceId,
        outcome: "success", safeSummary: JSON.stringify({ invoiceNumber, reason }),
        beforeSummary: JSON.stringify({ classId: oldClassId }), afterSummary: JSON.stringify({ classId: newClassId }),
      });
    }
    return { repaired: changes, skipped };
  },
});

export const confirmDocumentedArrears = mutation({
  args: recordArrearsArgs,
  handler: async (ctx, args) => {
    const [entryId] = await recordArrears(ctx, args);
    const entry = await ctx.db.get("ledgerEntries", entryId);
    const invoice = entry?.invoiceId ? await ctx.db.get("studentInvoices", entry.invoiceId) : null;
    if (!invoice) throw new ConvexError("Fee record not found");
    return { invoiceNumber: invoice.invoiceNumber };
  },
});

export const listAdHocBillRecipients = query({
  args: { ...classBillValidator.pick("schoolId", "classId", "sessionId", "termId").fields, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { schoolId, classId, sessionId, termId, paginationOpts }) => {
    await financeActor(ctx, schoolId, "finance.invoices.issue");
    const [klass, session, term, activeSession] = await Promise.all([
      ctx.db.get("classes", classId), ctx.db.get("academicSessions", sessionId),
      ctx.db.get("academicTerms", termId), getActiveSession(ctx, schoolId),
    ]);
    if (klass?.schoolId !== schoolId || session?.schoolId !== schoolId ||
        term?.schoolId !== schoolId || term.sessionId !== sessionId) {
      throw new ConvexError("Choose a class and term in this school");
    }
    const project = (student: Doc<"students">, user: Doc<"users"> | null) => ({
      studentId: student._id, name: getReadableUserName(user).displayName || "Unnamed student", admissionNumber: student.admissionNumber,
    });
    const read = studentMembershipReadBudget();
    if (classifySessionPhase(session, activeSession) !== "historical") {
      const roster = await listActiveStudentsInClassForSession(ctx, { schoolId, classId, session, activeSession, read });
      return { page: roster.map(({ student, user }) => project(student, user)), isDone: true, continueCursor: "" };
    }
    // Historical eligibility can come from an enrollment period, not the student's current class.
    // Page the school's candidates; only matching recipients leave the server.
    const candidates = await ctx.db.query("students").withIndex("by_school", q => q.eq("schoolId", schoolId))
      .paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, 25), maximumRowsRead: 25 });
    const matches = await Promise.all(candidates.page.map(async student => {
      if (student.isArchived) return null;
      const user = await ctx.db.get("users", student.userId);
      return await isStudentEnrolledInClassForSession(ctx, { schoolId, student, studentUser: user, classId, sessionId, session, activeSession, read })
        ? project(student, user) : null;
    }));
    return { ...candidates, page: matches.filter(row => row !== null) };
  },
});

export const previewAdHocClassBill = query({
  args: classBillValidator,
  handler: async (ctx, args) => {
    await financeActor(ctx, args.schoolId, "finance.invoices.issue");
    return previewBill(ctx, args);
  },
});

export const issueAdHocClassBill = mutation({
  args: { ...classBillValidator.fields, idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await financeActor(ctx, args.schoolId, "finance.invoices.issue");
    const { idempotencyKey: key, ...bill } = args;
    const idempotencyKey = `adhoc:${financeKey(key)}`;
    const request = JSON.stringify(bill);
    return runFinanceBatch(ctx, args.schoolId, idempotencyKey, request, async () => {
      const preview = await previewBill(ctx, bill);
      if (preview.conflictCount) throw new ConvexError("Resolve enrollment conflicts before issuing bills");
      const settings = await ctx.db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", args.schoolId)).unique();
      const now = Date.now();
      const entryIds = [];
      for (const studentId of bill.studentIds) {
        const invoiceDoc = {
          schoolId: args.schoolId, studentId, classId: bill.classId, sessionId: bill.sessionId, termId: bill.termId,
          origin: "adhoc" as const, ledgerVersion: 0, invoiceNumber: "", feePlanNameSnapshot: preview.name, currency: "NGN",
          lineItems: preview.lineItems, installmentSchedule: [], subtotal: 0, waiverAmount: 0, discountAmount: 0,
          totalAmount: 0, amountPaid: 0, balanceDue: 0, status: "issued" as const, dueDate: bill.dueDate,
          issuedAt: now, issuedBy: actor.userId, createdAt: now, updatedAt: now,
        };
        const invoiceId = await ctx.db.insert("studentInvoices", invoiceDoc);
        const invoice: Doc<"studentInvoices"> = { ...invoiceDoc, _id: invoiceId, _creationTime: now };
        entryIds.push(await postLedgerEntry(ctx, {
          kind: "charge", schoolId: args.schoolId, invoice, idempotencyKey: `charge:${invoiceId}`,
          request: String(invoiceId), actor, amountMinor: preview.amountMinor, reason: preview.name,
        }));
        await ctx.db.patch("studentInvoices", invoiceId, {
          invoiceNumber: generateBillingInvoiceNumber({ prefix: settings?.invoicePrefix ?? preview.schoolPrefix, invoiceId }),
        });
        await snapshotInvoicePaymentInstructionsHelper(ctx, invoiceId, bill.bankAccountId);
      }
      return entryIds;
    });
  },
});
