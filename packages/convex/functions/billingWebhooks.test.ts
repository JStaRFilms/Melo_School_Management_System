import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionCtx } from "../_generated/server";
import { captureObservability } from "./__tests__/observabilityFixtures.fixture";
import {
  buildPaystackEventId,
  extractPayloadMetadata,
  handlePaymentWebhookRequest,
  paystackAdmissionsFinancialOutcome,
} from "./billingWebhooks";

describe("billing webhook observability", () => {
  const schoolId = "private-school-id";
  const payerName = "Jane Example";
  const payerEmail = "jane@example.test";
  const reference = "private-payment-reference";
  const secret = "private-gateway-secret";
  const bodyFor = (event: string) => JSON.stringify({ event, data: { reference, domain: "test", customer: { name: payerName, email: payerEmail } } });

  function context(activeSecretKey: string | null = secret) {
    const runQuery = vi.fn().mockResolvedValueOnce({
      referenceContext: { domain: "billing", schoolId, provider: "paystack", providerMode: "test" },
      merchantSchoolId: null,
      activeSecretKey,
    });
    const runMutation = vi.fn();
    const ctx: ActionCtx = {
      runQuery, runMutation, runAction: vi.fn(), vectorSearch: vi.fn(),
      auth: { getUserIdentity: vi.fn() },
      scheduler: { runAfter: vi.fn(), runAt: vi.fn(), cancel: vi.fn() },
      storage: { get: vi.fn(), getUrl: vi.fn(), getMetadata: vi.fn(), store: vi.fn(), delete: vi.fn(), generateUploadUrl: vi.fn() },
    };
    return { ctx, runQuery, runMutation };
  }

  function post(body: string, signature: string) {
    return new Request("https://webhook.test/billing", { method: "POST", body, headers: { "x-paystack-signature": signature } });
  }

  async function expectResponse(response: Response, status: number, message: string) {
    expect(response.status).toBe(status);
    expect([...response.headers]).toEqual([["content-type", "application/json; charset=utf-8"]]);
    expect(await response.text()).toBe(JSON.stringify({ ok: false, message }));
  }

  function expectPrivateDataAbsent(capture: string, ...extra: string[]) {
    for (const value of [payerName, payerEmail, reference, schoolId, secret, ...extra]) {
      expect(capture).not.toContain(value);
    }
    expect(capture).not.toMatch(/rawBody|payerName|payerEmail|signatureValid|x-paystack-signature/);
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reports an unexpected write failure before rethrowing the original error", async () => {
    const captures = captureObservability();
    const { ctx, runMutation } = context(secret);
    const body = bodyFor("charge.success");
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
    const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
    const signature = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const error = new Error(`Database error: ${body}; ${signature}`);
    runMutation.mockRejectedValueOnce(error);

    await expect(handlePaymentWebhookRequest(ctx, post(body, signature))).rejects.toBe(error);
    expect(captures).toHaveLength(1);
    expect(JSON.parse(captures[0])).toMatchObject({ event: "$exception", properties: {
      app: "convex", provider: "paystack", operation: "charge.success", status_code: 500, handled: false,
      school_id_hash: expect.any(String),
    } });
    expectPrivateDataAbsent(captures[0], body, signature);
  });

  it("reports missing credentials without changing the 400 or accepting arbitrary event labels", async () => {
    const captures = captureObservability();
    const { ctx, runMutation } = context(null);
    const untrustedEvent = "Jane-Example";
    const signature = "private-signature";
    const body = bodyFor(untrustedEvent);

    await expectResponse(await handlePaymentWebhookRequest(ctx, post(body, signature)), 400, "Paystack credentials are not configured for the resolved school and mode.");
    expect(runMutation).not.toHaveBeenCalled();
    expect(captures).toHaveLength(1);
    expect(JSON.parse(captures[0])).toMatchObject({ event: "$exception", properties: {
      app: "convex", provider: "paystack", operation: "payment.webhook", status_code: 400,
      error_code: "missing_gateway_secret", handled: true, school_id_hash: expect.any(String),
    } });
    expectPrivateDataAbsent(captures[0], body, signature, untrustedEvent, untrustedEvent.toLowerCase());
  });

  it("does not report invalid JSON, an invalid signature, an unknown reference or a wrong method", async () => {
    const captures = captureObservability();
    const { ctx, runQuery, runMutation } = context(secret);
    runQuery.mockResolvedValueOnce({ referenceContext: null, merchantSchoolId: null, activeSecretKey: null });

    await expectResponse(await handlePaymentWebhookRequest(ctx, post("{", "bad")), 400, "Webhook body must be valid JSON.");
    await expectResponse(await handlePaymentWebhookRequest(ctx, post(bodyFor("charge.success"), "bad")), 401, "Invalid payment signature.");
    await expectResponse(await handlePaymentWebhookRequest(ctx, post(bodyFor("charge.success"), "bad")), 400, "Webhook payload must include a resolvable payment reference.");
    await expectResponse(await handlePaymentWebhookRequest(ctx, new Request("https://webhook.test/billing")), 405, "Method not allowed");
    expect(runMutation).not.toHaveBeenCalled();
    expect(captures).toHaveLength(0);
  });
});

describe("Paystack admissions webhook normalization", () => {
  it("resolves refund events through the original nested transaction", () => {
    const payload = {
      event: "refund.processed",
      data: {
        id: 91,
        amount: 500_000,
        transaction: {
          reference: "adm_refund_reference",
          domain: "test",
          currency: "NGN",
          metadata: { schoolId: "school-1" },
          customer: { email: "guardian@example.test" },
        },
      },
    };

    expect(extractPayloadMetadata(payload)).toMatchObject({
      schoolId: "school-1",
      gatewayReference: "adm_refund_reference",
      providerMode: "test",
      amountMinor: 500_000,
      currency: "NGN",
      payerEmail: "guardian@example.test",
    });
    expect(paystackAdmissionsFinancialOutcome(payload, payload.event)).toBe("refunded");

    const firstRefund = { ...payload, data: { ...payload.data, id: undefined, refund_reference: "refund-one" } };
    const secondRefund = { ...payload, data: { ...payload.data, id: undefined, refund_reference: "refund-two" } };
    expect(buildPaystackEventId(firstRefund)).not.toBe(buildPaystackEventId(secondRefund));
  });

  it("reverses only merchant-accepted resolved disputes", () => {
    const accepted = {
      event: "charge.dispute.resolve",
      data: {
        id: 92,
        resolution: "merchant-accepted",
        amount: 500_000,
        refund_amount: 250_000,
        transaction: {
          reference: "adm_dispute_reference",
          domain: "live",
          amount: 500_000,
          currency: "NGN",
        },
      },
    };
    const pending = { ...accepted, event: "charge.dispute.create" };
    const declined = {
      ...accepted,
      data: { ...accepted.data, resolution: "declined" },
    };

    expect(extractPayloadMetadata(accepted)).toMatchObject({
      gatewayReference: "adm_dispute_reference",
      providerMode: "live",
      amountMinor: 250_000,
      currency: "NGN",
    });
    // S7: Merchant-accepted dispute missing refund_amount must NOT fall back to original transaction.amount
    const missingRefundAmount = {
      ...accepted,
      data: {
        ...accepted.data,
        refund_amount: undefined,
      },
    };
    expect(extractPayloadMetadata(missingRefundAmount).amountMinor).toBeUndefined();
    expect(paystackAdmissionsFinancialOutcome(accepted, accepted.event)).toBe("reversed");
    expect(paystackAdmissionsFinancialOutcome(pending, pending.event)).toBeUndefined();
    expect(paystackAdmissionsFinancialOutcome(declined, declined.event)).toBeUndefined();
    expect(buildPaystackEventId(pending)).not.toBe(buildPaystackEventId(accepted));
  });
});
