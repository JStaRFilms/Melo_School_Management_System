"use node";

import { action, type ActionCtx } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import { ConvexError, v } from "convex/values";
import { demoPortraitPng } from "./demoAssets";
import { findExistingAuthId, reconcileAuthUser } from "./seedRunnerSecurity";
import { V2QA_ACCOUNTS, type V2QaAccountKey } from "./v2QaFixtureSeedData";

const CLOUD = "https://content-poodle-172.eu-west-1.convex.cloud";
type SeedResult = {
  northSchoolId: Id<"schools">; southSchoolId: Id<"schools">; accountEmails: string[];
  students: number; issuedReportCards: number; releasedReportCards: number;
};

function assertGate(args: { operatorToken: string; targetIdentity: string; fixturePassword: string }) {
  const token = process.env.DEMO_SEED_OPERATOR_TOKEN?.trim();
  const identity = process.env.DEMO_SEED_DEPLOYMENT_IDENTITY?.trim();
  // One message for every failed condition, so a caller cannot probe which one failed.
  if (process.env.CONVEX_CLOUD_URL !== CLOUD || process.env.DEMO_SEED_DEPLOYMENT_ENV !== "development" || !token || !identity ||
      args.operatorToken !== token || args.targetIdentity !== identity || args.fixturePassword.length < 12) {
    throw new ConvexError("Exact isolated QA operator gate failed");
  }
}

function authIssuer() {
  const configured = process.env.CONVEX_SITE_URL?.trim();
  let issuer: URL | null = null;
  try {
    issuer = configured ? new URL(configured) : null;
  } catch {
    issuer = null;
  }
  if (!configured || !issuer || issuer.protocol !== "https:" || (configured !== issuer.origin && configured !== `${issuer.origin}/`)) {
    throw new ConvexError("CONVEX_SITE_URL must be a valid HTTPS issuer.");
  }
  return configured;
}

async function preflight(ctx: ActionCtx, authIds: string[]): Promise<{ missingPortraits: number }> {
  const result = await ctx.runQuery(internal.functions.academic.v2QaFixtureSeedData.inspectV2QaFixtureTargetsInternal, {
    emails: Object.values(V2QA_ACCOUNTS).map(account => account.email), authIds,
  });
  if (result.conflicts.length) throw new ConvexError(`V2 QA fixture preflight failed: ${result.conflicts.join("; ")}`);
  return result;
}

/**
 * Operator-only, additive V2 QA fixture seed for the isolated QA backend. It never resets,
 * and it changes only the V2 QA school group and its synthetic accounts.
 */
export const seedV2QaFixtures = action({
  args: { operatorToken: v.string(), targetIdentity: v.string(), fixturePassword: v.string() },
  returns: v.object({
    northSchoolId: v.id("schools"), southSchoolId: v.id("schools"), accountEmails: v.array(v.string()),
    students: v.number(), issuedReportCards: v.number(), releasedReportCards: v.number(),
  }),
  handler: async (ctx, args): Promise<SeedResult> => {
    assertGate(args);
    const data = internal.functions.academic.v2QaFixtureSeedData;
    const issuer = authIssuer();
    const keys = Object.keys(V2QA_ACCOUNTS) as V2QaAccountKey[];
    const accounts = keys.map(key => ({ key, ...V2QA_ACCOUNTS[key], password: args.fixturePassword }));
    // Check every existing link before any password or session change.
    const existing = await Promise.all(accounts.map(account => findExistingAuthId(ctx, account)));
    await preflight(ctx, existing.filter((id): id is string => id !== null));
    const authIds = {} as Record<V2QaAccountKey, string>;
    for (const account of accounts) authIds[account.key] = await reconcileAuthUser(ctx, account);
    const { missingPortraits } = await preflight(ctx, Object.values(authIds));

    const stored: Id<"_storage">[] = [];
    try {
      for (let index = 0; index < missingPortraits; index += 1) {
        stored.push(await ctx.storage.store(new Blob([demoPortraitPng(index)], { type: "image/png" })));
      }
      const foundation: { unusedStorageIds: Id<"_storage">[] } = await ctx.runMutation(data.reconcileV2QaFoundationInternal, { authIssuer: issuer, authIds, portraitStorageIds: stored });
      await Promise.all(foundation.unusedStorageIds.map(storageId => ctx.storage.delete(storageId)));
    } catch (error) {
      // The failed mutation attached nothing, so every blob from this run is still unowned.
      await Promise.allSettled(stored.map(storageId => ctx.storage.delete(storageId)));
      throw error;
    }
    await ctx.runMutation(data.reconcileV2QaRecordsInternal, {});
    await ctx.runMutation(data.reconcileV2QaReportsInternal, {});
    const summary: Omit<SeedResult, "accountEmails"> = await ctx.runQuery(data.summarizeV2QaFixtureInternal, {});
    return { ...summary, accountEmails: accounts.map(account => account.email) };
  },
});
