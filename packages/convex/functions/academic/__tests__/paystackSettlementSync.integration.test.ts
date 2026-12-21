import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { ALL_SCHOOL_MODULE_FEATURES } from "@school/shared/product-modules";
import schema from "../../../schema";
import { api, internal } from "../../../_generated/api";
import type { Doc } from "../../../_generated/dataModel";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const sync = api.functions.academic.paystackSettlementSync;
const code = "ACCT_primary";
const payoutDate = "2026-03-04T10:00:00.000Z";
const batch = { id: 401, domain: "live", status: "success", currency: "NGN", settlement_date: payoutDate,
  subaccount: { subaccount_code: code } };
const key = "9d660051-316a-446e-8b2f-349385c6dab6";

async function fixture(rows: Record<string, Partial<Doc<"settlementLedgers">>>) {
  vi.stubEnv("MELO_PAYSTACK_LIVE_SECRET_KEY", "sk_live_fixture");
  const t = convexTest(schema, modules);
  const { schoolId, ids } = await t.run(async ctx => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Fixture School", slug: "fixture", status: "active",
      features: ALL_SCHOOL_MODULE_FEATURES, createdAt: now, updatedAt: now });
    await ctx.db.insert("platformAdmins", { authId: "operator", authTokenIdentifier: "test|operator", name: "Operator",
      email: "operator@example.test", isActive: true, createdAt: now, updatedAt: now });
    const entries = await Promise.all(Object.entries(rows).map(async ([ref, details]) => [ref, await ctx.db.insert("settlementLedgers", {
      schoolId, transactionRef: ref, providerMode: "live", routingMode: "mode_b_split", transactionKind: "school_fee",
      grossAmountKobo: 10_000, paystackFeeKobo: 100, platformFeeKobo: 0, netPayoutKobo: 9_900, currency: "NGN",
      destinationAccount: code, clearingCycle: "unavailable", status: "pending_clearing", createdAt: now, ...details,
    })] as const));
    return { schoolId, ids: Object.fromEntries(entries) };
  });
  const operator = t.withIdentity({ issuer: "test", subject: "operator", tokenIdentifier: "test|operator" });
  return { t, operator, ids, scope: { schoolId, from: "2026-03-01", to: "2026-03-07" } };
}

function provider(batches: unknown[], transactions: Record<string, Array<{ reference: string; domain?: string; currency?: string | null; status?: string }>>, failPage?: number) {
  const fetcher = vi.fn(async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe("https://api.paystack.co");
    expect(init.headers).toEqual({ Authorization: "Bearer sk_live_fixture" });
    const page = Number(url.searchParams.get("page"));
    if (url.pathname === "/settlement") {
      expect(url.searchParams.get("from")).toBe("2026-03-01T00:00:00.000Z");
      expect(url.searchParams.get("to")).toBe("2026-03-07T23:59:59.999Z");
      expect(url.searchParams.get("subaccount")).toMatch(/^ACCT_/);
      return Response.json({ status: true, data: batches, meta: { page, pageCount: 1 } });
    }
    if (failPage === page) return Response.json({ status: false }, { status: 503 });
    const id = url.pathname.split("/")[2];
    return Response.json({ status: true, data: (transactions[id] ?? []).map(row => ({ domain: "live", currency: "NGN", subaccount: {}, ...row })),
      meta: { page, pageCount: failPage ?? 1 } });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("previews verified batch membership, applies with an audit trail, and replays without refetching", async () => {
  const { t, operator, ids, scope } = await fixture({ paid: {}, failed: {}, disputed: {} });
  const fetcher = provider([batch, { ...batch, id: 402, status: "failed" }, { ...batch, id: 403, status: "held_dispute" }], {
    "401": [{ reference: "paid", status: "success" }], "402": [{ reference: "failed" }], "403": [{ reference: "disputed" }],
  });
  const preview = await operator.action(sync.previewSettlementSync, scope);
  expect(preview.matches.map(match => match.status).sort()).toEqual(["failed", "held_dispute", "settled"]);
  expect(await t.run(ctx => ctx.db.get(ids.paid))).toMatchObject({ status: "pending_clearing", clearingCycle: "unavailable" });
  const args = { ...scope, previewFingerprint: preview.previewFingerprint, idempotencyKey: key };
  expect(await operator.action(sync.syncSettlements, args)).toEqual({ matched: 3, updated: 3 });
  expect(await t.run(ctx => ctx.db.get(ids.paid))).toMatchObject({ status: "settled", clearingCycle: "provider_reported",
    providerSettlementReference: "401", providerClearingCycle: "Paystack settlement batch", settledAt: Date.parse(payoutDate), netPayoutKobo: 9_900 });
  expect(await t.run(ctx => ctx.db.get(ids.failed))).toMatchObject({ status: "failed", estimatedSettlementDate: Date.parse(payoutDate) });
  const calls = fetcher.mock.calls.length;
  expect(await operator.action(sync.syncSettlements, args)).toEqual({ matched: 3, updated: 3 });
  expect(fetcher).toHaveBeenCalledTimes(calls);
  await expect(operator.action(sync.syncSettlements, { ...args, to: "2026-03-08" })).rejects.toThrow("already used");
  const audit = await t.run(ctx => ctx.db.query("auditEvents").collect());
  expect(audit.filter(event => event.action === "settlement.batch_evidence_applied")).toHaveLength(3);
  expect(audit.filter(event => event.action === "settlement.sync_completed")).toHaveLength(1);
  expect(audit.every(event => event.actorPlatformAdminId && event.actorKind === "platform_admin")).toBe(true);
});

it("leaves missing, ambiguous, test, legacy, other subaccount and other currency evidence unchanged", async () => {
  const { t, operator, ids, scope } = await fixture({ accepted: {}, test: { providerMode: "test" }, legacy: { providerMode: undefined },
    currency: { currency: "USD" }, wrongBank: { destinationAccount: "ACCT_other" }, noBatch: {}, ambiguous: {},
    testDomain: {}, testBatch: {}, pending: {}, noSubaccount: {}, missingCurrency: {} });
  provider([batch, { ...batch, id: 402 }, { ...batch, id: 403, domain: "test" }, { ...batch, id: 404, status: "pending" },
    { ...batch, id: 405, subaccount: undefined }], {
    "401": [...["accepted", "test", "legacy", "currency", "wrongBank", "ambiguous"].map(reference => ({ reference })),
      { reference: "testDomain", domain: "test" }, { reference: "missingCurrency", currency: null }],
    "402": [{ reference: "ambiguous" }], "403": [{ reference: "testBatch" }], "404": [{ reference: "pending" }],
    "405": [{ reference: "noSubaccount" }],
  });
  const preview = await operator.action(sync.previewSettlementSync, scope);
  expect(preview.matches.map(({ transactionRef }) => transactionRef)).toEqual(["accepted"]);
  await operator.action(sync.syncSettlements, { ...scope, previewFingerprint: preview.previewFingerprint, idempotencyKey: key });
  for (const [ref, id] of Object.entries(ids)) {
    expect((await t.run(ctx => ctx.db.get(id)))?.status).toBe(ref === "accepted" ? "settled" : "pending_clearing");
  }
});

it("matches the one eligible ledger row among other rows for the same reference", async () => {
  const { t, operator, ids, scope } = await fixture({ shared: {} });
  const others = await t.run(async ctx => {
    const row = await ctx.db.get(ids.shared);
    if (!row) throw new Error("fixture row missing");
    const { _id, _creationTime, ...fields } = row;
    return Promise.all([{ providerMode: "test" as const }, { destinationAccount: "ACCT_other" }, { currency: "USD" }]
      .map(details => ctx.db.insert("settlementLedgers", { ...fields, ...details })));
  });
  provider([batch], { "401": [{ reference: "shared" }] });
  const preview = await operator.action(sync.previewSettlementSync, scope);
  expect(preview.matches.map(({ transactionRef }) => transactionRef)).toEqual(["shared"]);
  await operator.action(sync.syncSettlements, { ...scope, previewFingerprint: preview.previewFingerprint, idempotencyKey: key });
  expect((await t.run(ctx => ctx.db.get(ids.shared)))?.status).toBe("settled");
  for (const id of others) expect((await t.run(ctx => ctx.db.get(id)))?.status).toBe("pending_clearing");
});

it("fails closed if a page fails or only a test credential is configured, and requires Platform RBAC", async () => {
  const { t, operator, ids, scope } = await fixture({ paid: {} });
  const fetcher = provider([batch], { "401": [{ reference: "paid" }] });
  await expect(t.action(sync.previewSettlementSync, scope)).rejects.toThrow("Platform administrator");
  expect(fetcher).not.toHaveBeenCalled();
  const preview = await operator.action(sync.previewSettlementSync, scope);
  provider([batch], { "401": [{ reference: "paid" }] }, 2);
  await expect(operator.action(sync.syncSettlements, { ...scope, previewFingerprint: preview.previewFingerprint, idempotencyKey: key }))
    .rejects.toThrow("Paystack did not return settlement records");
  expect(await t.run(ctx => ctx.db.get(ids.paid))).toMatchObject({ status: "pending_clearing", clearingCycle: "unavailable" });
  expect(await t.run(ctx => ctx.db.query("auditEvents").unique())).toMatchObject({ action: "settlement.sync_failed" });
  vi.stubEnv("MELO_PAYSTACK_LIVE_SECRET_KEY", "sk_test_fixture");
  await expect(operator.action(sync.previewSettlementSync, scope)).rejects.toThrow("Live Paystack settlement access is unavailable");
});

it("runs scheduled sync only when explicitly enabled and records system attribution", async () => {
  const { t, ids, scope } = await fixture({ paid: {} });
  const fetcher = provider([batch], { "401": [{ reference: "paid" }] });
  const scheduled = internal.functions.academic.paystackSettlementSync.syncScheduledSchool;
  vi.stubEnv("MELO_PAYSTACK_SETTLEMENT_SYNC_ENABLED", "false");
  expect(await t.action(scheduled, scope)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv("MELO_PAYSTACK_SETTLEMENT_SYNC_ENABLED", "true");
  expect(await t.action(scheduled, scope)).toEqual({ matched: 1, updated: 1 });
  expect(await t.run(ctx => ctx.db.get(ids.paid))).toMatchObject({ status: "settled" });
  const audit = await t.run(ctx => ctx.db.query("auditEvents").collect());
  expect(audit.map(event => event.actorKind)).toEqual(["system", "system"]);
});

it("rejects a stale preview after an append-only reversal and does not clear a refund or dispute", async () => {
  const { t, operator, ids, scope } = await fixture({ partial: {}, disputed: { status: "held_dispute" } });
  provider([batch], { "401": [{ reference: "partial" }, { reference: "disputed" }] });
  const preview = await operator.action(sync.previewSettlementSync, scope);
  expect(preview.matches.map(({ transactionRef }) => transactionRef)).toEqual(["partial"]);
  await t.run(ctx => ctx.db.insert("settlementLegs", { schoolId: scope.schoolId, settlementId: ids.partial,
    kind: "refund", amountMinor: -20, evidenceReference: "refund-1", createdAt: Date.now() }));
  await expect(operator.action(sync.syncSettlements, { ...scope, previewFingerprint: preview.previewFingerprint, idempotencyKey: key }))
    .rejects.toThrow("changed after the preview");
  const refreshed = await operator.action(sync.previewSettlementSync, scope);
  expect(refreshed.matches).toEqual([]);
  expect(await t.run(ctx => ctx.db.get(ids.partial))).toMatchObject({ status: "pending_clearing" });
  expect(await t.run(ctx => ctx.db.get(ids.disputed))).toMatchObject({ status: "held_dispute" });
  expect(await t.run(ctx => ctx.db.query("settlementLegs").unique())).toMatchObject({ kind: "refund", amountMinor: -20 });
});
