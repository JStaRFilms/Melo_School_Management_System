import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError, v, type Infer } from "convex/values";
import { components, internal } from "../_generated/api";
import { action, internalMutation } from "../_generated/server";
import { authComponent, createAuth } from "../betterAuth";
import { studentContactDetails } from "./academic/studentEnrollment";
import { getReadableUserName } from "./academic/studentNameCompat";
import { auditGateOperation, getGateStudent, requireGateAccess } from "./gateAccess";

const contactLimiter = new RateLimiter(components.rateLimiter, {
  gateContactVerification: { kind: "fixed window", rate: 5, period: MINUTE },
});

const revealTarget = {
  schoolId: v.id("schools"),
  studentId: v.id("students"),
  field: v.union(v.literal("lastName"), v.literal("emergencyContact")),
  reason: v.union(v.literal("confirm_identity"), v.literal("contact_guardian"), v.literal("emergency")),
};
const nullableString = v.union(v.string(), v.null());
const revealedField = v.union(
  v.object({ field: v.literal("lastName"), lastName: nullableString }),
  v.object({
    field: v.literal("emergencyContact"),
    emergencyContact: v.object({ name: nullableString, phone: nullableString, email: nullableString }),
  }),
);

export const reserveGateContactVerification = internalMutation({
  args: { schoolId: v.id("schools") },
  returns: v.boolean(),
  handler: async (ctx, { schoolId }) => {
    const access = await requireGateAccess(ctx, schoolId, true);
    return (await contactLimiter.limit(ctx, "gateContactVerification", { key: access.personId })).ok;
  },
});

export const discloseGateStudentField = internalMutation({
  args: revealTarget,
  returns: revealedField,
  handler: async (ctx, { schoolId, studentId, field, reason }) => {
    const access = await requireGateAccess(ctx, schoolId, true);
    await authComponent.getAuthUser(ctx);
    const student = await ctx.db.get(studentId);
    const row = student && await getGateStudent(ctx, schoolId, student);
    if (!row) throw new ConvexError("Student unavailable at this Gate.");

    const name = getReadableUserName(row.user);
    const legacyParts = name.displayName.split(/\s+/);
    const lastName = name.lastName ?? (legacyParts.length > 1 ? legacyParts.at(-1) ?? null : null);
    const result: Infer<typeof revealedField> = field === "lastName"
      ? { field, lastName }
      : { field, emergencyContact: await studentContactDetails(ctx, row.student).then(({ emergencyContact }) => ({
        name: emergencyContact.name, phone: emergencyContact.phone, email: emergencyContact.email,
      })) };
    await auditGateOperation(ctx, access, {
      action: "gate.contact_reveal",
      targetType: "student",
      targetId: studentId,
      safeSummary: `Revealed ${field === "lastName" ? "last name" : "emergency contact"} (${reason}).`,
    });
    return result;
  },
});

export const revealGateStudentContact = action({
  args: { ...revealTarget, password: v.string() },
  returns: revealedField,
  handler: async (ctx, { password, ...target }): Promise<Infer<typeof revealedField>> => {
    if (!password || password.length > 128) throw new ConvexError("Enter your current password.");
    const permitted: boolean = await ctx.runMutation(
      internal.functions.gateContact.reserveGateContactVerification, { schoolId: target.schoolId },
    );
    if (!permitted) throw new ConvexError("Too many attempts. Try again in a minute.");

    // Better Auth resolves the live session and its credential account from the caller's identity.
    const user = await authComponent.getAuthUser(ctx);
    const auth = await createAuth(ctx).$context;
    const accounts = await auth.internalAdapter.findAccounts(user._id);
    const credential = accounts.find(account => account.providerId === "credential");
    if (!credential?.password || !await auth.password.verify({ hash: credential.password, password })) {
      throw new ConvexError("Incorrect password.");
    }
    return await ctx.runMutation(internal.functions.gateContact.discloseGateStudentField, target);
  },
});
