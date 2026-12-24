import { reportConvexError } from "@school/observability/convex";
import { ConvexError, v, type ObjectType } from "convex/values";
import { internal } from "../../_generated/api";
import { action, internalAction, internalMutation, type ActionCtx } from "../../_generated/server";
import { getMeloMasterPaystackSecretKey } from "../billingGateway";
import { fetchSettlementEvidence, settlementWindow, type SettlementEvidence } from "./paystackSettlementEvidence";
import { settlementScope, type SettlementMatch } from "./paystackSettlementRecords";

type Scope = ObjectType<typeof settlementScope>;
type Result = { matched: number; updated: number };
type Preview = { matches: SettlementMatch[]; previewFingerprint: string; hasSubaccounts: boolean };

async function collectEvidence(ctx: ActionCtx, args: Scope, manual: boolean) {
  const window = settlementWindow(args.from, args.to);
  const subaccounts = await ctx.runQuery(internal.functions.academic.paystackSettlementRecords.listSubaccounts, { schoolId: args.schoolId, manual });
  const observedAt = Date.now();
  const evidence: SettlementEvidence[] = [];
  if (!subaccounts.length) return { evidence, observedAt, hasSubaccounts: false };
  const secret = getMeloMasterPaystackSecretKey("live");
  if (!secret?.startsWith("sk_live_")) throw new ConvexError("Live Paystack settlement access is unavailable.");
  for (const subaccount of subaccounts) {
    try {
      evidence.push(...await fetchSettlementEvidence(secret, subaccount, window, args.status));
    } catch (error) {
      if (error instanceof ConvexError) throw error;
      throw new ConvexError("Paystack could not be reached. Try again later.");
    }
    if (evidence.length > 500) throw new ConvexError("Too many Paystack transactions. Choose a shorter date range.");
  }
  return { evidence, observedAt, hasSubaccounts: true };
}

export const previewSettlementSync = action({
  args: settlementScope,
  handler: async (ctx, args): Promise<Preview> => {
    const { evidence, observedAt, hasSubaccounts } = await collectEvidence(ctx, args, true);
    const preview = await ctx.runQuery(internal.functions.academic.paystackSettlementRecords.previewMatches, { schoolId: args.schoolId, evidence, observedAt });
    return { ...preview, hasSubaccounts };
  },
});

async function sync(ctx: ActionCtx, args: Scope & { idempotencyKey: string; previewFingerprint?: string }): Promise<Result> {
  const { schoolId, from, to, status, idempotencyKey, previewFingerprint } = args;
  const manual = previewFingerprint !== undefined;
  const records = internal.functions.academic.paystackSettlementRecords;
  const request = JSON.stringify([from, to, status ?? null, previewFingerprint ?? null]);
  if (manual) {
    const existing = await ctx.runQuery(records.checkRun, { schoolId, idempotencyKey, request });
    if (existing) return existing;
  }
  try {
    const { evidence, observedAt, hasSubaccounts } = await collectEvidence(ctx, args, manual);
    if (!manual && !hasSubaccounts) return { matched: 0, updated: 0 };
    return await ctx.runMutation(records.applyEvidence, { schoolId, evidence, observedAt, idempotencyKey, request, previewFingerprint });
  } catch (error) {
    await ctx.runMutation(records.auditSyncFailure, { schoolId, manual });
    if (!(error instanceof ConvexError) || !manual) {
      const safeMessage = "Paystack settlement sync failed";
      await reportConvexError(new Error(safeMessage), { safeMessage, surface: "billing", functionName: "paystackSettlementSync" });
    }
    throw error;
  }
}

export const syncSettlements = action({
  args: { ...settlementScope, idempotencyKey: v.string(), previewFingerprint: v.string() },
  handler: async (ctx, args): Promise<Result> => {
    if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/.test(args.idempotencyKey) ||
      !/^[\da-f]{64}$/.test(args.previewFingerprint)) throw new ConvexError("Preview this settlement sync before applying it.");
    return sync(ctx, args);
  },
});

export const syncScheduledSchool = internalAction({
  args: { schoolId: settlementScope.schoolId, from: v.string(), to: v.string() },
  handler: async (ctx, args): Promise<Result | null> => {
    if (process.env.MELO_PAYSTACK_SETTLEMENT_SYNC_ENABLED !== "true" || !getMeloMasterPaystackSecretKey("live")?.startsWith("sk_live_")) return null;
    return sync(ctx, { ...args, idempotencyKey: `scheduled:${args.to}` });
  },
});

export const enqueueScheduledSync = internalMutation({
  args: { cursor: v.optional(v.string()), to: v.optional(v.string()) },
  handler: async (ctx, args): Promise<void> => {
    const jobs = internal.functions.academic.paystackSettlementSync;
    if (process.env.MELO_PAYSTACK_SETTLEMENT_SYNC_ENABLED !== "true" || !getMeloMasterPaystackSecretKey("live")?.startsWith("sk_live_")) return;
    const to = args.to ?? new Date().toISOString().slice(0, 10);
    const from = new Date(Date.parse(to) - 6 * 86_400_000).toISOString().slice(0, 10);
    const schools = await ctx.db.query("schools").withIndex("by_status", q => q.eq("status", "active"))
      .paginate({ cursor: args.cursor ?? null, numItems: 25 });
    const eligibleFlags = await Promise.all(
      schools.page.map(async (school) => {
        const [bankWithLiveSubaccount, routing, ledger] = await Promise.all([
          ctx.db
            .query("schoolBankAccounts")
            .withIndex("by_school", (q) => q.eq("schoolId", school._id))
            .filter((q) => q.neq(q.field("paystackLiveSubaccountCode"), undefined))
            .first(),
          ctx.db
            .query("schoolCommercialRouting")
            .withIndex("by_school", (q) => q.eq("schoolId", school._id))
            .first(),
          ctx.db
            .query("settlementLedgers")
            .withIndex("by_school", (q) => q.eq("schoolId", school._id))
            .order("desc")
            .first(),
        ]);
        return Boolean(
          bankWithLiveSubaccount ||
          routing?.liveSubaccountCode ||
          routing?.routingMode === "mode_b_split" ||
          ledger
        );
      }),
    );
    const eligibleSchools = schools.page.filter((_, index) => eligibleFlags[index]);
    await Promise.all(
      eligibleSchools.map((school, index) =>
        ctx.scheduler.runAfter(index * 5_000, jobs.syncScheduledSchool, { schoolId: school._id, from, to }),
      ),
    );
    if (!schools.isDone) {
      await ctx.scheduler.runAfter(eligibleSchools.length * 5_000, jobs.enqueueScheduledSync, { cursor: schools.continueCursor, to });
    }
  },
});
