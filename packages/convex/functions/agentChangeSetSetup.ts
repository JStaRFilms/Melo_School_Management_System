import { formatClassDisplayName, normalizeClassGradeName, normalizeHumanName } from "@school/shared/name-format";
import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { normalizeClassLevel } from "./academic/academicSetup";
import { createCanonicalStudentEnrollmentHelper } from "./academic/studentEnrollment";
import { currentStudentLifecycleContext } from "./academic/studentLifecycle";
import { getActiveSession } from "./academic/sessionScope";
import { reviewEnrollmentSeats } from "./admissions/capacityPolicy";
import type { ChangePlan } from "./agentChangeSetAcademics";
import type { Operation } from "./agentChangeSetAccess";
import { boundedRows } from "./agentMcpReadSupport";
import { buildBillingInstallmentPolicy, minorToNaira, normalizeBillingLineItems } from "./billingShared";

const setupKinds = ["create_subject", "create_class", "create_class_subject_offering", "create_fee_plan_draft", "create_student_record"] as const;
export type SetupOperation = Extract<Operation, { kind: typeof setupKinds[number] }>;
export const isSetupOperation = (op: Operation): op is SetupOperation => setupKinds.some(kind => op.kind === kind);
export const maxDraftFeeItems = 25;

const key = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
const classKey = (name: string, level: string) => JSON.stringify([key(name), key(level.trim() ? normalizeClassLevel(level) : level)]);
const offeringKey = (classId: Id<"classes">, subjectId: Id<"subjects">) => `${classId}:${subjectId}`;
const blocked = (conflict: string, evidence: unknown = null): ChangePlan => ({ evidence, conflict });

export function setupChangeReader(ctx: QueryCtx, schoolId: Id<"schools">, operations: Operation[]) {
  const { db } = ctx;
  const loadSubjects = () => boundedRows(db.query("subjects").withIndex("by_school", q => q.eq("schoolId", schoolId)), 1_000);
  const loadClasses = () => boundedRows(db.query("classes").withIndex("by_school", q => q.eq("schoolId", schoolId)), 1_000);
  const loadFeePlans = () => boundedRows(db.query("feePlans").withIndex("by_school", q => q.eq("schoolId", schoolId)), 500);
  let subjects: ReturnType<typeof loadSubjects> | undefined;
  let classes: ReturnType<typeof loadClasses> | undefined;
  let feePlans: ReturnType<typeof loadFeePlans> | undefined;
  let activeSession: ReturnType<typeof getActiveSession> | undefined;
  const loadBilling = () => db.query("schoolBillingSettings").withIndex("by_school", q => q.eq("schoolId", schoolId)).first();
  const loadNumbering = () => db.query("admissionNumberPolicies").withIndex("by_school", q => q.eq("schoolId", schoolId)).first();
  let billing: ReturnType<typeof loadBilling> | undefined;
  let numbering: ReturnType<typeof loadNumbering> | undefined;
  const loadStudentContext = async (classId: Id<"classes">) => {
    try {
      const seats = operations.filter(op => op.kind === "create_student_record" && op.classId === classId).length;
      const [calendar, capacity] = await Promise.all([
        currentStudentLifecycleContext(ctx, schoolId, classId), reviewEnrollmentSeats(ctx, { schoolId, classId }, seats),
      ]);
      return { evidence: [calendar, capacity.evidence] };
    } catch (error) {
      if (!(error instanceof ConvexError) || typeof error.data !== "string") throw error;
      return { evidence: null, conflict: error.data };
    }
  };
  const studentContexts = new Map<Id<"classes">, ReturnType<typeof loadStudentContext>>();
  const targets = new Set<string>();
  const seen = (...keys: string[]) => {
    const duplicate = keys.some(k => targets.has(k));
    keys.forEach(k => targets.add(k));
    return duplicate;
  };

  return async (op: SetupOperation): Promise<ChangePlan> => {
    if (op.kind === "create_subject") {
      const name = normalizeHumanName(op.name), code = op.code.trim().toUpperCase();
      if (!name || !code) return blocked("Enter a subject name and code.");
      if (seen(`subject-name:${key(name)}`, `subject-code:${key(code)}`)) return blocked("This batch repeats a subject name or code.");
      const catalog = await (subjects ??= loadSubjects());
      if (!catalog.complete) return blocked("There are too many subjects to verify uniqueness. Review the subject list in Admin.");
      const matches = catalog.rows.filter(row => key(row.name) === key(name) || key(row.code) === key(code));
      if (matches.length === 1 && !matches[0].isArchived && key(matches[0].name) === key(name) && key(matches[0].code) === key(code))
        return { evidence: matches, skipped: true };
      if (matches.length) return blocked("This subject name or code is already in use.", matches);
      return { evidence: matches, apply: async ({ db: writer }, _userId, at) => [{ kind: "created_subject",
        id: await writer.insert("subjects", { schoolId, name, code, isArchived: false, createdAt: at, updatedAt: at }) }] };
    }

    if (op.kind === "create_class") {
      const gradeName = normalizeClassGradeName(op.name);
      if (!gradeName || !op.level.trim()) return blocked("Enter a class name and level.");
      if (op.capacity !== undefined && (!Number.isSafeInteger(op.capacity) || op.capacity < 1))
        return blocked("Class capacity must be a whole number of at least one.");
      const level = normalizeClassLevel(op.level), name = formatClassDisplayName({ gradeName });
      const target = classKey(name, level);
      if (seen(`class:${target}`)) return blocked("This batch repeats a class name and level.");
      const catalog = await (classes ??= loadClasses());
      if (!catalog.complete) return blocked("There are too many classes to verify uniqueness. Review the class list in Admin.");
      const matches = catalog.rows.filter(row => classKey(formatClassDisplayName(row), row.level) === target);
      if (matches.length) return blocked("A class with this name and level already exists.", matches);
      const session = op.capacity === undefined ? null : await (activeSession ??= getActiveSession(ctx, schoolId));
      if (op.capacity !== undefined && !session) return blocked("Set an active academic session before adding a class capacity.");
      return { evidence: session, apply: async ({ db: writer }, userId, at, personId) => {
        const id = await writer.insert("classes", { schoolId, name, level, gradeName, isArchived: false, createdAt: at, updatedAt: at });
        const capacityId = session && op.capacity !== undefined ? await writer.insert("classSeatCapacities", {
          schoolId, academicSessionId: session._id, classId: id, seatLimit: op.capacity,
          updatedByPersonId: personId, updatedByUserId: userId, updatedAt: at,
        }) : undefined;
        return [{ kind: "created_class", id, capacityId }];
      } };
    }

    if (op.kind === "create_class_subject_offering") {
      const { classId, subjectId } = op;
      if (seen(`offering:${offeringKey(classId, subjectId)}`)) return blocked("This batch repeats a class subject offering.");
      const [klass, subject, links] = await Promise.all([db.get(classId), db.get(subjectId),
        db.query("classSubjects").withIndex("by_class_and_subject", q => q.eq("classId", classId).eq("subjectId", subjectId)).take(2)]);
      if (!klass || klass.schoolId !== schoolId || klass.isArchived || !subject || subject.schoolId !== schoolId || subject.isArchived)
        return blocked("Select an active class and subject in this school.");
      const evidence = [klass, subject, links];
      if (links.length) return blocked(links.length === 1 && links[0].schoolId === schoolId && links[0].inactive
        ? "This offering is inactive. Use reactivate_class_subject to restore it." : "This class already has the subject offering.", evidence);
      return { evidence, apply: async ({ db: writer }, _userId, at) => [{ kind: "created_offering",
        id: await writer.insert("classSubjects", { schoolId, classId, subjectId, createdAt: at, updatedAt: at }) }] };
    }

    if (op.kind === "create_fee_plan_draft") {
      const name = op.name.trim(), currency = op.currency.trim().toUpperCase();
      if (!name) return blocked("Enter a fee plan name.");
      if (seen(`fee-plan:${key(name)}`)) return blocked("This batch repeats a fee plan name.");
      if (!op.lineItems.length || op.lineItems.length > maxDraftFeeItems || !op.lineItems.every(({ label, amountMinor }) =>
        label.trim() && Number.isSafeInteger(amountMinor) && amountMinor > 0 && Math.round(minorToNaira(amountMinor) * 100) === amountMinor) ||
        !Number.isSafeInteger(op.lineItems.reduce((sum, item) => sum + item.amountMinor, 0)))
        return blocked("Use 1 to 25 named fee items with positive whole amounts in minor units.");
      const [settings, catalog] = await Promise.all([billing ??= loadBilling(), feePlans ??= loadFeePlans()]);
      if (!/^[A-Z]{3}$/.test(currency) || (currency !== "NGN" && currency !== settings?.defaultCurrency.trim().toUpperCase()))
        return blocked("Use NGN or the school's configured billing currency.");
      if (!catalog.complete) return blocked("There are too many fee plans to verify uniqueness. Review the fee plan list in Admin.");
      const matches = catalog.rows.filter(row => key(row.name) === key(name));
      if (matches.length) return blocked("This fee plan name is already in use.", matches.map(row => row._id));
      const lineItems = normalizeBillingLineItems(op.lineItems.map(item => ({ ...item, amount: minorToNaira(item.amountMinor) })), name);
      return { evidence: settings?.defaultCurrency ?? null, apply: async ({ db: writer }, userId, at) => {
        if (!userId) throw new ConvexError("A linked staff account is required to save a draft fee plan.");
        return [{ kind: "created_fee_plan", id: await writer.insert("feePlans", {
          schoolId, name, currency, billingMode: "class_default", targetClassIds: [], lineItems,
          installmentPolicy: buildBillingInstallmentPolicy(), isActive: false, createdBy: userId, updatedBy: userId, createdAt: at, updatedAt: at,
        }) }];
      } };
    }

    const name = normalizeHumanName(op.name), admissionNumber = op.admissionNumber.trim();
    if (!name || !admissionNumber) return blocked("Enter a student name and admission number.");
    if (seen(`student:${admissionNumber}`)) return blocked("This batch repeats an admission number.");
    const { classId, familyId } = op;
    const [klass, family, policy, duplicate, claim] = await Promise.all([
      db.get(classId), familyId ? db.get(familyId) : null, numbering ??= loadNumbering(),
      db.query("students").withIndex("by_school_and_admission_number", q => q.eq("schoolId", schoolId).eq("admissionNumber", admissionNumber)).first(),
      db.query("admissionNumberClaims").withIndex("by_school_number", q => q.eq("schoolId", schoolId).eq("number", admissionNumber)).first(),
    ]);
    if (!klass || klass.schoolId !== schoolId || klass.isArchived) return blocked("Select an active class in this school.");
    if (familyId && family?.schoolId !== schoolId) return blocked("Select a household in this school.");
    if (duplicate || claim) return blocked("This admission number has already been used.");
    if (policy) return blocked("This school uses a numbering policy. Enroll this student in Admin to review the admission number.");
    const context = studentContexts.get(classId) ?? loadStudentContext(classId);
    studentContexts.set(classId, context);
    const { evidence, conflict } = await context;
    if (conflict) return blocked(conflict);
    return { evidence: [klass, family, evidence], apply: async (writer, userId) => {
      const { studentId, studentUserId } = await createCanonicalStudentEnrollmentHelper(writer, {
        schoolId, classId, name, admissionNumber, requestedByUserId: userId,
      });
      if (familyId) await writer.db.patch(studentId, { familyId, addressMode: "residential", emergencyContactMode: "primary" });
      return [{ kind: "created_student", id: studentId, userId: studentUserId }];
    } };
  };
}
