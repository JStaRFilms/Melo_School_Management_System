import { reportConvexError } from "@school/observability/convex";
import type { Id } from "../_generated/dataModel";
import { httpAction, type ActionCtx } from "../_generated/server";
import { minorToNaira } from "./billingShared";
import { internal } from "../_generated/api";
import { matchesPaymentDispatchProviderModeV1 } from "./foundation/paymentDispatch";
import { recordVerifiedPaymentRef } from "./admissions/refs";
import { getMeloMasterPaystackSecretKey } from "./billingGateway";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
  });
}

function getHeaderValue(request: Request, name: string) {
  return request.headers.get(name) ?? request.headers.get(name.toLowerCase());
}

function normalizeWebhookText(value: unknown) {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed || undefined;
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

function parseIntegerMinor(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      return Number.isSafeInteger(parsed) ? parsed : undefined;
    }
  }
  return undefined;
}

export function extractPayloadMetadata(payload: unknown) {
  const root = objectValue(payload);
  const data = objectValue(root.data);
  const transaction = objectValue(data.transaction);
  const metadata = objectValue(data.metadata ?? transaction.metadata ?? root.metadata);
  const customer = objectValue(data.customer ?? transaction.customer);
  const authorization = objectValue(data.authorization ?? transaction.authorization);
  const eventType = normalizeWebhookText(root.event)?.toLowerCase();
  const isRefundEvent = Boolean(eventType && eventType.includes("refund"));
  const isReversalEvent = Boolean(
    eventType && (eventType.includes("refund") || eventType.includes("dispute")),
  );
  const merchantAcceptedDispute =
    eventType === "charge.dispute.resolve" &&
    normalizeWebhookText(data.resolution)?.toLowerCase() === "merchant-accepted";
  const amount = merchantAcceptedDispute
    ? parseIntegerMinor(data.refund_amount)
    : isRefundEvent
      ? (parseIntegerMinor(data.amount) ?? parseIntegerMinor(data.refund_amount))
      : (parseIntegerMinor(data.amount) ?? parseIntegerMinor(transaction.amount));
  const feesRaw = parseIntegerMinor(data.fees) ?? parseIntegerMinor(transaction.fees);
  // For refund/dispute events, resolve the original charge reference explicitly
  // before falling back to generic `data.reference`.
  const gatewayReference = isReversalEvent
    ? normalizeWebhookText(
        data.transaction_reference ??
          transaction.reference ??
          data.gateway_reference ??
          data.reference ??
          root.reference,
      )
    : normalizeWebhookText(
        data.reference ??
          data.gateway_reference ??
          data.transaction_reference ??
          transaction.reference ??
          root.reference,
      );
  return {
    schoolId: normalizeWebhookText(metadata.schoolId ?? root.schoolId),
    invoiceId: normalizeWebhookText(metadata.invoiceId),
    invoiceNumber: normalizeWebhookText(metadata.invoiceNumber),
    gatewayReference,
    providerMode: normalizeWebhookText(data.domain ?? transaction.domain ?? metadata.paymentProviderMode ?? root.paymentProviderMode),
    amountReceived: amount === undefined ? typeof root.amount === "number" ? root.amount : undefined : minorToNaira(amount),
    amountMinor: amount,
    actualFeesMinor: feesRaw,
    currency: normalizeWebhookText(data.currency ?? transaction.currency)?.toUpperCase(),
    payerEmail: normalizeWebhookText(customer.email ?? authorization.customer_email ?? metadata.email),
    payerName: normalizeWebhookText(customer.name ?? metadata.payerName ?? customer.first_name),
  };
}

export function paystackAdmissionsFinancialOutcome(payload: unknown, eventType: string): "refunded" | "reversed" | undefined {
  const normalizedEvent = eventType.trim().toLowerCase();
  if (normalizedEvent.includes("refund") && (normalizedEvent.includes("processed") || normalizedEvent.includes("success"))) return "refunded";
  if (normalizedEvent.endsWith(".reversed") || ((normalizedEvent.includes("reversal") || normalizedEvent.includes("chargeback")) && (normalizedEvent.includes("processed") || normalizedEvent.includes("success") || normalizedEvent.includes("completed")))) return "reversed";
  if (normalizedEvent === "charge.dispute.resolve") {
    const resolution = normalizeWebhookText(objectValue(objectValue(payload).data).resolution)?.toLowerCase();
    if (resolution === "merchant-accepted") return "reversed";
  }
  return undefined;
}

function paystackEventMarker(root: Record<string, unknown>, data: Record<string, unknown>) {
  const marker = data.refund_reference ?? data.id ?? root.event_id;
  return typeof marker === "number" ? String(marker) : normalizeWebhookText(marker);
}

export function buildPaystackEventId(payload: unknown) {
  const root = objectValue(payload);
  const data = objectValue(root.data);
  const transaction = objectValue(data.transaction);
  const reference = normalizeWebhookText(data.reference ?? transaction.reference ?? root.reference) ?? "unknown";
  const eventType = normalizeWebhookText(root.event)?.toLowerCase() ?? "payment.webhook";
  const eventMarker = paystackEventMarker(root, data) ?? reference;
  return `paystack:${eventType}:${eventMarker}`;
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function verifyPaystackSignature(
  rawBody: string,
  signature: string | null,
  secret: string
) {
  if (!signature || typeof crypto?.subtle === "undefined") {
    return false;
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const signatureBytes = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(rawBody)
  );
  const actual = Array.from(new Uint8Array(signatureBytes))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const provided = signature.trim().toLowerCase();

  if (provided.length !== actual.length) {
    return false;
  }

  return actual === provided;
}

const paystackOperations = new Set([
  "charge.success", "charge.dispute.create", "charge.dispute.remind", "charge.dispute.resolve",
  "refund.pending", "refund.processing", "refund.processed", "refund.failed",
]);

export async function handlePaymentWebhookRequest(ctx: ActionCtx, request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, message: "Method not allowed" }, 405);
  }

  const providerHeader = normalizeWebhookText(getHeaderValue(request, "x-payment-provider"));
  const paystackSignature = getHeaderValue(request, "x-paystack-signature");
  const provider = providerHeader?.toLowerCase() === "flutterwave"
    ? "flutterwave"
    : providerHeader?.toLowerCase() === "stripe"
      ? "stripe"
      : "paystack";

  if (provider !== "paystack") {
    return jsonResponse(
      { ok: false, message: "This webhook foundation currently supports Paystack payloads only." },
      501
    );
  }

  let schoolId: Id<"schools"> | undefined;
  let operation = "payment.webhook";
  try {
    const rawBody = await request.text();
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody) as unknown;
    } catch {
      return jsonResponse({ ok: false, message: "Webhook body must be valid JSON." }, 400);
    }

    const eventType = normalizeWebhookText(objectValue(payload).event) ?? "payment.webhook";
    const normalizedEventType = eventType.toLowerCase();
    // Event names come from request JSON. Only send known code labels to telemetry.
    if (paystackOperations.has(normalizedEventType)) operation = normalizedEventType;

    const metadata = extractPayloadMetadata(payload);
    // Paystack sends disbursements (including outbound transfer.success) to this same URL.
    if (eventType.startsWith("transfer.")) return jsonResponse({ ok: true });
    const reference = metadata.gatewayReference ?? buildPaystackEventId(payload);

    let referenceContext = await ctx.runQuery(
      internal.functions.foundation.paymentDispatch.resolvePaymentDispatchContextInternal,
      { reference }
    );

    // A merchant configures its school/mode URL in Paystack. The path chooses the
    // credential to verify; no invoice or school metadata is trusted for settlement.
    const merchant = /^\/webhooks\/payment\/([^/]+)\/(test|live)$/.exec(new URL(request.url).pathname);
    const merchantMode = merchant?.[2] === "live" ? "live" : merchant?.[2] === "test" ? "test" : null;
    const merchantSchoolId = merchant?.[1] && merchantMode
      ? await ctx.runQuery(internal.functions.billing.resolveUnmatchedWebhookSchoolInternal, { schoolId: merchant[1] }) : null;
    const admissionsFinancialOutcome = paystackAdmissionsFinancialOutcome(payload, eventType);
    const root = objectValue(payload);
    const data = objectValue(root.data);
    const originalChargeRef = normalizeWebhookText(data.transaction_reference ?? objectValue(data.transaction).reference);
    const canQueueCharge = merchantSchoolId && eventType === "charge.success" && !reference.startsWith("adm_") &&
      metadata.gatewayReference && metadata.amountMinor && metadata.amountMinor > 0 && metadata.currency;
    const isProcessedReversal = normalizedEventType === "refund.processed" ||
      (normalizedEventType === "charge.dispute.resolve" && admissionsFinancialOutcome === "reversed");
    const canQueueReversal = merchantSchoolId && isProcessedReversal && originalChargeRef === reference &&
      !reference.startsWith("adm_") && !reference.startsWith("melo_") &&
      paystackEventMarker(root, data) && metadata.amountMinor && metadata.amountMinor > 0;
    if ((canQueueCharge || canQueueReversal) && referenceContext?.domain === "billing" && referenceContext.schoolId === merchantSchoolId &&
        referenceContext.provider === provider && referenceContext.providerMode !== merchantMode) {
      // The merchant URL selects the signing key, not an opposite-mode checkout.
      referenceContext = null;
    }
    schoolId = referenceContext?.schoolId ?? (canQueueCharge || canQueueReversal ? merchantSchoolId : undefined);
    const mode = referenceContext?.providerMode ?? merchantMode;
    if (merchant && (merchantSchoolId !== schoolId || merchantMode !== mode)) {
      return jsonResponse({ ok: false, message: "Payment does not match the merchant webhook URL." }, 400);
    }
    if (!schoolId || !mode) {
      return jsonResponse(
        {
          ok: false,
          message: "Webhook payload must include a resolvable payment reference.",
        },
        400
      );
    }

    if (metadata.schoolId && metadata.schoolId !== schoolId) {
      return jsonResponse(
        { ok: false, message: "Webhook invoice reference does not belong to the resolved school." },
        400
      );
    }

    if (!matchesPaymentDispatchProviderModeV1(referenceContext ?? { provider, providerMode: mode }, provider, metadata.providerMode)) {
      return jsonResponse(
        { ok: false, message: "Webhook payment reference does not match the resolved provider or merchant mode." },
        400
      );
    }

    const usesMeloMasterKey =
      referenceContext?.domain === "melo_saas" ||
      referenceContext?.routingMode === "mode_b_split";

    let verificationSecret: string | null = null;
    if (usesMeloMasterKey) {
      verificationSecret = getMeloMasterPaystackSecretKey(mode);
    } else {
      const gatewayContext = await ctx.runQuery(
        internal.functions.billingProviders.resolveSchoolPaystackGatewaySecretContextInternal,
        {
          schoolId,
          mode,
          purpose: "webhook_verification",
        }
      );
      verificationSecret = gatewayContext?.activeSecretKey ?? null;
    }

    if (!verificationSecret) {
      await reportConvexError(new Error("Paystack webhook verification secret is not configured"), {
        surface: "billing_webhook",
        functionName: "handlePaymentWebhook",
        provider,
        operation,
        schoolId,
        statusCode: 400,
        errorCode: "missing_gateway_secret",
        safeMessage: "Paystack webhook verification secret is not configured",
        handled: true,
        operational: true,
      });
      return jsonResponse(
        {
          ok: false,
          message: "Paystack credentials are not configured for the resolved school and mode.",
        },
        400
      );
    }

    const signatureValid = await verifyPaystackSignature(rawBody, paystackSignature, verificationSecret);
    if (!signatureValid) {
      return jsonResponse({ ok: false, message: "Invalid payment signature." }, 401);
    }

    const eventId = buildPaystackEventId(payload);

    const receivedAt = Date.now();
    if (referenceContext?.domain === "melo_saas") {
      await ctx.runMutation(
        internal.functions.academic.splitBilling.recordVerifiedMeloDirectPaymentInternal,
        {
          platformPaymentId: referenceContext.platformPaymentId,
          schoolId: referenceContext.schoolId,
          reference,
          providerMode: mode,
          eventId,
          eventType,
          amountKobo: metadata.amountMinor,
          ...(metadata.currency ? { currency: metadata.currency } : {}),
          ...(metadata.actualFeesMinor !== undefined
            ? { actualPaystackFeeKobo: metadata.actualFeesMinor }
            : {}),
          ...(admissionsFinancialOutcome ? { financialOutcome: admissionsFinancialOutcome } : {}),
          receivedAt,
        }
      );
    } else if (!referenceContext || referenceContext.domain === "billing") {
      await ctx.runMutation(
        internal.functions.billing.recordVerifiedGatewayEventInternal,
        {
          schoolId,
          provider: "paystack",
          providerMode: mode,
          verifiedRoutingMode: usesMeloMasterKey ? "mode_b_split" : "mode_a_direct",
          eventId,
          eventType,
          reference,
          invoiceId: referenceContext?.invoiceId,
          invoiceNumber: referenceContext?.invoiceNumber,
          gatewayReference: metadata.gatewayReference ?? reference,
          amountMinor: metadata.amountMinor,
          amountReceived: metadata.amountReceived,
          currency: metadata.currency,
          ...(metadata.actualFeesMinor !== undefined
            ? { actualPaystackFeeKobo: metadata.actualFeesMinor }
            : {}),
          ...(admissionsFinancialOutcome ? { financialOutcome: admissionsFinancialOutcome } : {}),
          payerName: metadata.payerName,
          payerEmail: metadata.payerEmail,
          rawBody,
          payload,
          signatureValid: true,
          verificationMessage: "Paystack signature verified",
          attemptReconciliationSource: "webhook",
          receivedAt,
        }
      );
    } else {
      // Admissions payloads never persist raw webhook bodies. The signed,
      // merchant-resolved envelope is fulfilled transactionally and replay-safe.
      if (metadata.amountMinor === undefined || !metadata.currency) {
        return jsonResponse({ ok: false, message: "Verified admissions payment metadata is incomplete." }, 400);
      }
      await ctx.runMutation(
        recordVerifiedPaymentRef,
        {
          schoolId: referenceContext.schoolId,
          purchaseAttemptId: referenceContext.purchaseAttemptId,
          provider: "paystack",
          providerMode: referenceContext.providerMode,
          providerEventId: eventId,
          eventType,
          bodyDigest: await sha256Hex(rawBody),
          amountMinor: metadata.amountMinor,
          ...(metadata.actualFeesMinor !== undefined
            ? { actualPaystackFeeKobo: metadata.actualFeesMinor }
            : {}),
          currency: metadata.currency,
          ...(admissionsFinancialOutcome ? { financialOutcome: admissionsFinancialOutcome } : {}),
          receivedAt,
        }
      );
    }

    return jsonResponse({ ok: true });
  } catch (error) {
    // The original exception can contain mutation arguments or payment data.
    await reportConvexError(new Error("Unexpected payment webhook failure"), {
      surface: "billing_webhook",
      functionName: "handlePaymentWebhook",
      provider,
      operation,
      schoolId,
      statusCode: 500,
      safeMessage: "Unexpected payment webhook failure",
      handled: false,
      operational: true,
    });
    throw error;
  }
}

export const handlePaymentWebhook = httpAction(handlePaymentWebhookRequest);
