import { z } from "zod";

const attemptSchema = z.object({
  targets: z.array(z.object({ invoiceId: z.string().min(1), amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).strict()).min(1).max(50),
  reason: z.string().min(1).max(500),
  idempotencyKey: z.string().uuid(),
  reviewedVersion: z.string().min(1),
}).strict();

export type SponsorAllocationAttempt = z.infer<typeof attemptSchema>;

export function sponsorAllocationStorageKey(operatorId: string, schoolId: string, creditId: string) {
  return `melo.billing.sponsor-allocation.v1:${JSON.stringify([operatorId, schoolId, creditId])}`;
}

export function readSponsorAllocationAttempt(key: string) {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const result = attemptSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
