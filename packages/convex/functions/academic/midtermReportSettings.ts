import { ConvexError, v } from "convex/values";
import { CA_SLOTS, type MidtermReportSettings, type SessionScoringPolicy } from "@school/shared/exam-recording";
import type { Doc, Id } from "../../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../../_generated/server";
import { midtermSettingsValidator } from "../../schema/v2MidtermReports";
import { assertAdminForSchool, getAuthenticatedSchoolMembership } from "./auth";
import { recordAuditEventHelper } from "./audit";
import { resolveSessionScoringPolicy } from "./sessionScoring";
import { requireCapability } from "./rbac";

const defaultTitle = "Midterm / CA Progress Report";
const activeSlots = (policy: SessionScoringPolicy) => CA_SLOTS.filter(slot => policy[`${slot}Max`] > 0);

export function resolveMidtermReportSettings(term: Doc<"academicTerms">, policy: SessionScoringPolicy): MidtermReportSettings {
  const active = activeSlots(policy);
  const saved = term.midtermReportSettings;
  const included = active.filter(slot => saved?.includedCaSlots.includes(slot));
  // A later scoring-policy change can deactivate a previously selected slot.
  return {
    includedCaSlots: included.length ? included : active,
    midtermGradingMode: saved?.midtermGradingMode ?? "raw_ca_only",
    reportTitle: saved?.reportTitle ?? defaultTitle,
    ...(saved?.reportSubtitle ? { reportSubtitle: saved.reportSubtitle } : {}),
  };
}

const periodArgs = { schoolId: v.optional(v.id("schools")), termId: v.id("academicTerms") };
const updateArgs = { ...periodArgs, settings: v.union(midtermSettingsValidator.partial(), v.null()) };

async function settingsContext(ctx: QueryCtx, args: { schoolId?: Id<"schools">; termId: Id<"academicTerms"> }) {
  const actor = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId, capability: "academic.grading_bands.manage" });
  await assertAdminForSchool(ctx, actor.userId, actor.schoolId, actor.role);
  const authority = await requireCapability(ctx, actor.schoolId, "academic.grading_bands.manage");
  const term = await ctx.db.get(args.termId);
  if (!term || term.schoolId !== actor.schoolId) throw new ConvexError("Term not found");
  return { actor, term, authority };
}

function normalizeSettings(input: Partial<MidtermReportSettings> | null, policy: SessionScoringPolicy): MidtermReportSettings | null {
  if (input === null) return null;
  const active = activeSlots(policy);
  const slots = input.includedCaSlots ?? active;
  if (!slots.length || new Set(slots).size !== slots.length || slots.some(slot => !active.includes(slot))) {
    throw new ConvexError("Choose one or more active CA slots without duplicates");
  }
  const reportTitle = input.reportTitle?.trim() || defaultTitle;
  const reportSubtitle = input.reportSubtitle?.trim();
  if (reportTitle.length > 100 || (reportSubtitle?.length ?? 0) > 160) throw new ConvexError("Use up to 100 characters for the title and 160 for the subtitle");
  return {
    includedCaSlots: active.filter(slot => slots.includes(slot)),
    midtermGradingMode: input.midtermGradingMode ?? "raw_ca_only", reportTitle,
    ...(reportSubtitle ? { reportSubtitle } : {}),
  };
}

export const getMidtermReportSettings = query({
  args: periodArgs,
  handler: async (ctx, args) => {
    const { actor, term } = await settingsContext(ctx, args);
    const { policy } = await resolveSessionScoringPolicy(ctx, actor.schoolId, term.sessionId);
    return { settings: resolveMidtermReportSettings(term, policy), activeCaSlots: activeSlots(policy), isCustomized: term.midtermReportSettings !== undefined };
  },
});

export const previewMidtermReportSettings = query({
  args: updateArgs,
  handler: async (ctx, args) => {
    const { actor, term } = await settingsContext(ctx, args);
    const { policy } = await resolveSessionScoringPolicy(ctx, actor.schoolId, term.sessionId);
    const settings = normalizeSettings(args.settings, policy);
    return {
      before: resolveMidtermReportSettings(term, policy),
      after: resolveMidtermReportSettings({ ...term, midtermReportSettings: settings ?? undefined }, policy),
    };
  },
});

export const saveMidtermReportSettings = mutation({
  args: { ...updateArgs, idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const { actor, term, authority } = await settingsContext(ctx, args);
    const input = args.settings;
    const intentKey = JSON.stringify(input && [input.includedCaSlots?.slice().sort(), input.midtermGradingMode, input.reportTitle, input.reportSubtitle]);
    const key = args.idempotencyKey.trim();
    if (!key || key.length > 128) throw new ConvexError("Use a request key of 1–128 characters");
    const prior = await ctx.db.query("midtermReportSettingRequests").withIndex("by_school_and_idempotency_key", q =>
      q.eq("schoolId", actor.schoolId).eq("idempotencyKey", key)).unique();
    if (prior) {
      if (prior.termId !== term._id || prior.actorUserId !== actor.userId || prior.intentKey !== intentKey) {
        throw new ConvexError("This request key has already been used for a different request");
      }
      return { replayed: true, settings: prior.settings };
    }
    if (term.isArchived) throw new ConvexError("This term is archived");
    const { policy } = await resolveSessionScoringPolicy(ctx, actor.schoolId, term.sessionId);
    const settings = normalizeSettings(input, policy);
    await ctx.db.patch(term._id, { midtermReportSettings: settings ?? undefined });
    await ctx.db.insert("midtermReportSettingRequests", { schoolId: actor.schoolId, termId: term._id, actorUserId: actor.userId, idempotencyKey: key, intentKey, settings });
    await recordAuditEventHelper(ctx, {
      schoolId: actor.schoolId, actorKind: "user", actorPersonId: authority.personId, actorMembershipId: authority.membershipId,
      actorEmailSnapshot: actor.role, module: "academic", action: "midterm_report.settings_save", targetType: "academicTerms",
      targetId: term._id, outcome: "success", safeSummary: settings ? "Saved midterm report settings" : "Restored default midterm report settings",
      beforeSummary: summarizeSettings(term.midtermReportSettings), afterSummary: summarizeSettings(settings),
    });
    return { replayed: false, settings };
  },
});

function summarizeSettings(settings?: MidtermReportSettings | null) {
  return settings ? `${settings.includedCaSlots.join(", ")} (${settings.midtermGradingMode})` : "Default settings";
}
