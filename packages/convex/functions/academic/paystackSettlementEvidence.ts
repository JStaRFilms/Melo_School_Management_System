import { ConvexError, v, type Infer } from "convex/values";

export const settlementStatus = v.union(v.literal("settled"), v.literal("failed"), v.literal("held_dispute"));
export const settlementEvidence = v.object({
  transactionRef: v.string(),
  subaccount: v.string(),
  currency: v.string(),
  batchReference: v.string(),
  payoutDate: v.number(),
  status: settlementStatus,
});
export type SettlementEvidence = Infer<typeof settlementEvidence>;

const DAY = 86_400_000;
export const isSubaccount = (value: string) => /^ACCT_[A-Za-z0-9]+$/.test(value);

export function settlementWindow(from: string, to: string) {
  function day(value: string) {
    const timestamp = Date.parse(`${value}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
      throw new ConvexError("Choose valid settlement dates.");
    }
    return timestamp;
  }
  const start = day(from);
  const end = day(to) + DAY;
  if (end <= start || end - start > 31 * DAY) throw new ConvexError("Choose a date range of up to 31 days.");
  return { start, end };
}

const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function subaccountCode(value: unknown): unknown {
  return typeof value === "string" ? value : object(value)?.subaccount_code;
}

async function* pages(secret: string, path: string, params: Record<string, string> = {}) {
  const perPage = 100;
  for (let page = 1; page <= 20; page++) {
    const url = new URL(path, "https://api.paystack.co");
    url.search = new URLSearchParams({ ...params, perPage: String(perPage), page: String(page) }).toString();
    const response = await fetch(url, { headers: { Authorization: `Bearer ${secret}` }, redirect: "error" });
    const payload = object(await response.json());
    if (!response.ok || payload?.status !== true || !Array.isArray(payload.data)) {
      throw new ConvexError("Paystack did not return settlement records.");
    }
    const meta = object(payload.meta);
    const pageCount = meta?.pageCount;
    if (meta?.page !== page || typeof pageCount !== "number" || !Number.isSafeInteger(pageCount) || pageCount < 0 ||
      (pageCount < page && !(page === 1 && pageCount === 0 && payload.data.length === 0)) ||
      payload.data.length > perPage || (page < pageCount && payload.data.length === 0)) {
      throw new ConvexError("Paystack returned incomplete settlement pages.");
    }
    for (const item of payload.data as unknown[]) yield object(item);
    if (page >= pageCount) return;
  }
  throw new ConvexError("Too many Paystack records. Choose a shorter date range.");
}

export async function fetchSettlementEvidence(
  secret: string,
  subaccount: string,
  window: ReturnType<typeof settlementWindow>,
  filter?: "success" | "failed",
): Promise<SettlementEvidence[]> {
  if (!secret.startsWith("sk_live_") || !isSubaccount(subaccount)) throw new ConvexError("Live Paystack settlement access is unavailable.");
  const evidence: SettlementEvidence[] = [];
  const seen = new Set<number>();
  for await (const batch of pages(secret, "/settlement", {
    subaccount,
    from: new Date(window.start).toISOString(),
    to: new Date(window.end - 1).toISOString(),
    ...(filter ? { status: filter } : {}),
  })) {
    const code = subaccountCode(batch?.subaccount);
    const date = typeof batch?.settlement_date === "string" ? Date.parse(batch.settlement_date) : NaN;
    const subaccountDomain = object(batch?.subaccount)?.domain;
    if (batch?.domain !== "live" || code !== subaccount || (subaccountDomain != null && subaccountDomain !== "live") ||
      !Number.isFinite(date) || date < window.start || date >= window.end ||
      typeof batch.id !== "number" || !Number.isSafeInteger(batch.id) || batch.id <= 0 ||
      typeof batch.currency !== "string" || !/^[A-Z]{3}$/.test(batch.currency) || (filter && batch.status !== filter)) continue;
    const status = batch.status === "success" ? "settled" : batch.status === "failed" ? "failed" :
      batch.status === "held_dispute" || batch.status === "disputed" ? "held_dispute" : undefined;
    if (!status) continue;
    if (seen.has(batch.id)) throw new ConvexError("Paystack returned duplicate settlement pages. Try again later.");
    seen.add(batch.id);
    for await (const transaction of pages(secret, `/settlement/${batch.id}/transactions`)) {
      const transactionCode = subaccountCode(transaction?.subaccount);
      // Paystack can omit the transaction subaccount; the scoped batch must identify it independently.
      if (typeof transaction?.reference !== "string" || !transaction.reference || transaction.reference.length > 200 ||
        transaction.domain !== "live" || transaction.currency !== batch.currency ||
        (transactionCode != null && transactionCode !== code) ||
        (object(transaction.subaccount)?.domain != null && object(transaction.subaccount)?.domain !== "live")) continue;
      const disputed = transaction.status === "disputed" || transaction.status === "held_dispute";
      if (status === "settled" && !disputed && transaction.status != null && transaction.status !== "success") continue;
      evidence.push({ transactionRef: transaction.reference, subaccount, currency: batch.currency,
        batchReference: String(batch.id), payoutDate: date, status: disputed ? "held_dispute" : status });
      if (evidence.length > 1_000) throw new ConvexError("Too many Paystack transactions. Choose a shorter date range.");
    }
  }
  return evidence;
}
