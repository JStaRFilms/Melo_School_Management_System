import { ConvexError } from "convex/values";
import { minorToNaira, nairaToMinor } from "./billingShared";

export interface PaymentLinkInput {
  amount: number;
  /** Optional exact integer kobo total to charge at Paystack (takes precedence over `amount * 100`). */
  grossAmountKobo?: number;
  email: string;
  schoolId: string;
  invoiceId: string;
  invoiceNumber?: string;
  schoolSlug?: string;
  description: string;
  reference: string;
  callbackUrl?: string;
  providerMode?: "test" | "live";
  /** Mode B Paystack subaccount code (`ACCT_xxx`). */
  subaccount?: string;
  /** Who bears Paystack's transaction fee (`"account"` = Melo master account using collected gross-up). */
  bearer?: "account" | "subaccount";
  /** Exact flat amount in kobo routed to Melo's master account (`Melo Fee + Paystack Fee`). */
  transactionChargeKobo?: number;
  /** Optional extra metadata merged into Paystack metadata payload. */
  extraMetadata?: Record<string, unknown>;
}

export interface PaymentLinkResult {
  provider: "paystack";
  reference: string;
  authorizationUrl: string | null;
  accessCode: string | null;
  checkoutPayload: Record<string, unknown>;
}

export interface PaymentVerificationResult {
  provider: "paystack";
  reference: string;
  status: string;
  amount: number;
  /** Verified gross amount in integer minor units (kobo). */
  amountMinor: number;
  /** Actual Paystack processing fee in integer minor units (kobo), when supplied by Paystack. */
  feesMinor: number | null;
  /** Payment channel reported by Paystack (e.g. "card", "bank_transfer", "ussd"). */
  channel: string | null;
  currency: string;
  raw: unknown;
}

export interface PaymentGateway {
  createPaymentLink(input: PaymentLinkInput): Promise<PaymentLinkResult>;
  verifyPayment(reference: string): Promise<PaymentVerificationResult>;
}

export interface BillingGatewayAdapterInput {
  provider: "paystack";
  secretKey: string;
  mode?: "test" | "live";
}

export type BillingGatewayFailureKind = "definitive_rejection" | "transient";

export class BillingGatewayError extends ConvexError<string> {
  readonly failureKind: BillingGatewayFailureKind;

  constructor(failureKind: BillingGatewayFailureKind, message: string) {
    super(message);
    this.name = "BillingGatewayError";
    this.failureKind = failureKind;
  }
}

export function isDefinitiveBillingGatewayRejection(error: unknown): boolean {
  return error instanceof BillingGatewayError && error.failureKind === "definitive_rejection";
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function normalizeGatewayReference(reference: string) {
  const trimmed = reference.trim();
  if (!trimmed) {
    throw new ConvexError("Payment reference is required");
  }

  return trimmed;
}

function gatewayFailureKind(response: Response, payload: unknown): BillingGatewayFailureKind {
  const providerStatus = recordValue(payload)?.status;
  const unavailableStatus = response.status === 401
    || response.status === 403
    || response.status === 404
    || response.status === 408
    || response.status === 425
    || response.status === 429
    || response.status >= 500;
  return providerStatus === false && !unavailableStatus ? "definitive_rejection" : "transient";
}

function transientGatewayMessage(operation: "initialize" | "verify"): string {
  return operation === "initialize"
    ? "Payment provider is temporarily unavailable"
    : "Payment verification is temporarily unavailable";
}

async function requestGateway(url: string, init: RequestInit, operation: "initialize" | "verify"): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new BillingGatewayError("transient", transientGatewayMessage(operation));
  }
}

function throwGatewayFailure(response: Response, payload: unknown, operation: "initialize" | "verify"): never {
  const failureKind = gatewayFailureKind(response, payload);
  const message = operation === "initialize" && failureKind === "definitive_rejection"
    ? "Payment provider rejected the initialization request"
    : transientGatewayMessage(operation);
  throw new BillingGatewayError(failureKind, message);
}

function buildPaystackGateway(secretKey: string, mode: "test" | "live" = "test"): PaymentGateway {
  const baseUrl = "https://api.paystack.co";

  return {
    async createPaymentLink(input: PaymentLinkInput) {
      const reference = normalizeGatewayReference(input.reference);
      const amountKobo = input.grossAmountKobo ?? nairaToMinor(input.amount);
      if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
        throw new BillingGatewayError("definitive_rejection", "Payment amount is invalid");
      }

      const requestBody: Record<string, unknown> = {
        amount: amountKobo,
        email: input.email,
        reference,
        callback_url: input.callbackUrl,
        metadata: {
          ...(input.extraMetadata ?? {}),
          schoolId: input.schoolId,
          schoolSlug: input.schoolSlug,
          invoiceId: input.invoiceId,
          invoiceNumber: input.invoiceNumber,
          description: input.description,
          paymentProviderMode: input.providerMode ?? mode,
        },
      };

      if (input.subaccount) {
        requestBody.subaccount = input.subaccount;
        requestBody.bearer = input.bearer ?? "account";
        if (
          input.transactionChargeKobo !== undefined &&
          Number.isSafeInteger(input.transactionChargeKobo) &&
          input.transactionChargeKobo > 0
        ) {
          requestBody.transaction_charge = input.transactionChargeKobo;
        }
      }

      const response = await requestGateway(`${baseUrl}/transaction/initialize`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(requestBody),
      }, "initialize");

      const payload = await parseJsonSafe(response);
      const root = recordValue(payload);
      if (!response.ok || root?.status !== true) throwGatewayFailure(response, payload, "initialize");
      const data = recordValue(root.data);

      return {
        provider: "paystack",
        reference,
        authorizationUrl: typeof data?.authorization_url === "string" ? data.authorization_url : null,
        accessCode: typeof data?.access_code === "string" ? data.access_code : null,
        checkoutPayload: root,
      };
    },

    async verifyPayment(reference: string) {
      const normalizedReference = normalizeGatewayReference(reference);
      const response = await requestGateway(
        `${baseUrl}/transaction/verify/${encodeURIComponent(normalizedReference)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${secretKey}`,
          },
        },
        "verify",
      );

      const payload = await parseJsonSafe(response);
      const root = recordValue(payload);
      if (!response.ok || root?.status !== true) throwGatewayFailure(response, payload, "verify");
      const data = recordValue(root.data);
      const verifiedReference = typeof data?.reference === "string" ? data.reference.trim() : "";
      const status = String(data?.status ?? "unknown");
      const amountMinor = data?.amount;
      if (
        !verifiedReference ||
        typeof amountMinor !== "number" ||
        !Number.isSafeInteger(amountMinor) ||
        amountMinor < 0 ||
        (amountMinor === 0 && status.trim().toLowerCase() === "success")
      ) {
        throw new BillingGatewayError("transient", "Payment verification response was incomplete");
      }
      const feesMinor = typeof data?.fees === "number" && Number.isSafeInteger(data.fees) ? data.fees : null;
      const channel = typeof data?.channel === "string" && data.channel.trim() ? data.channel.trim() : null;
      return {
        provider: "paystack",
        reference: verifiedReference,
        status,
        amount: minorToNaira(amountMinor),
        amountMinor,
        feesMinor,
        channel,
        currency: String(data?.currency ?? "NGN"),
        raw: payload,
      };
    },
  };
}

export function createBillingGatewayAdapter(input: BillingGatewayAdapterInput): PaymentGateway {
  switch (input.provider) {
    case "paystack":
      return buildPaystackGateway(input.secretKey, input.mode ?? "test");
    default:
      throw new Error(`Unsupported payment provider: ${input.provider}`);
  }
}

/**
 * Returns Melo's master Paystack secret key for the requested mode from Convex env.
 * Test and live keys are strictly separated so test traffic never touches live settlements.
 */
export function getMeloMasterPaystackSecretKey(mode: "test" | "live"): string | null {
  const key =
    mode === "live"
      ? process.env.MELO_PAYSTACK_LIVE_SECRET_KEY?.trim()
      : process.env.MELO_PAYSTACK_TEST_SECRET_KEY?.trim();
  return key || null;
}

export interface PaystackBankOption {
  name: string;
  code: string;
  slug: string;
  active: boolean;
}

export interface PaystackResolvedAccount {
  accountName: string;
  accountNumber: string;
  bankId: number | null;
}

export interface PaystackSubaccountResult {
  subaccountCode: string;
  businessName: string;
  bankName: string;
  accountNumber: string;
  isVerified: boolean;
}

export async function listPaystackNigerianBanks(secretKey: string): Promise<PaystackBankOption[]> {
  const response = await requestGateway(
    "https://api.paystack.co/bank?country=nigeria&perPage=100",
    {
      method: "GET",
      headers: { Authorization: `Bearer ${secretKey}` },
    },
    "verify",
  );
  const payload = await parseJsonSafe(response);
  const root = recordValue(payload);
  if (!response.ok || root?.status !== true || !Array.isArray(root.data)) {
    throwGatewayFailure(response, payload, "verify");
  }
  return (root.data as unknown[])
    .map((entry) => recordValue(entry))
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry.code === "string" && typeof entry.name === "string"))
    .map((entry) => ({
      name: String(entry.name).trim(),
      code: String(entry.code).trim(),
      slug: typeof entry.slug === "string" ? entry.slug.trim() : String(entry.code).trim(),
      active: entry.active !== false,
    }))
    .filter((entry) => entry.active);
}

export async function resolvePaystackBankAccount(
  secretKey: string,
  args: { accountNumber: string; bankCode: string },
): Promise<PaystackResolvedAccount> {
  const accountNumber = args.accountNumber.replace(/\s+/g, "").trim();
  const bankCode = args.bankCode.trim();
  if (!/^\d{10}$/.test(accountNumber)) {
    throw new ConvexError("Nigerian NUBAN account number must be exactly 10 digits");
  }
  if (!bankCode) {
    throw new ConvexError("Select a Nigerian bank before verifying the account");
  }
  const url = `https://api.paystack.co/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`;
  const response = await requestGateway(
    url,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${secretKey}` },
    },
    "verify",
  );
  const payload = await parseJsonSafe(response);
  const root = recordValue(payload);
  if (!response.ok || root?.status !== true) {
    const providerMsg = typeof root?.message === "string" ? root.message.trim() : null;
    throw new ConvexError(providerMsg || "Could not verify bank account details with Paystack");
  }
  const data = recordValue(root.data);
  const accountName = typeof data?.account_name === "string" ? data.account_name.trim() : "";
  if (!accountName) {
    throw new ConvexError("Paystack returned an incomplete account verification response");
  }
  return {
    accountName,
    accountNumber: typeof data?.account_number === "string" ? data.account_number.trim() : accountNumber,
    bankId: typeof data?.bank_id === "number" ? data.bank_id : null,
  };
}

export async function createPaystackSubaccount(
  secretKey: string,
  args: {
    businessName: string;
    bankCode: string;
    accountNumber: string;
    description?: string;
    primaryContactEmail?: string;
  },
): Promise<PaystackSubaccountResult> {
  const response = await requestGateway(
    "https://api.paystack.co/subaccount",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        business_name: args.businessName.trim(),
        settlement_bank: args.bankCode.trim(),
        account_number: args.accountNumber.replace(/\s+/g, "").trim(),
        percentage_charge: 0,
        description: args.description?.trim() || `Melo payout subaccount for ${args.businessName.trim()}`,
        ...(args.primaryContactEmail ? { primary_contact_email: args.primaryContactEmail.trim() } : {}),
      }),
    },
    "initialize",
  );
  const payload = await parseJsonSafe(response);
  const root = recordValue(payload);
  if (!response.ok || root?.status !== true) {
    const providerMsg = typeof root?.message === "string" ? root.message.trim() : null;
    throw new ConvexError(providerMsg || "Could not create Paystack payout subaccount");
  }
  const data = recordValue(root.data);
  const subaccountCode = typeof data?.subaccount_code === "string" ? data.subaccount_code.trim() : "";
  if (!subaccountCode) {
    throw new ConvexError("Paystack did not return a subaccount code");
  }
  return {
    subaccountCode,
    businessName: typeof data?.business_name === "string" ? data.business_name : args.businessName,
    bankName: typeof data?.settlement_bank === "string" ? data.settlement_bank : args.bankCode,
    accountNumber: typeof data?.account_number === "string" ? data.account_number : args.accountNumber,
    isVerified: data?.is_verified !== false,
  };
}

export async function updatePaystackSubaccount(
  secretKey: string,
  args: {
    subaccountCode: string;
    businessName: string;
    bankCode: string;
    accountNumber: string;
    description?: string;
  },
): Promise<PaystackSubaccountResult> {
  const response = await requestGateway(
    `https://api.paystack.co/subaccount/${encodeURIComponent(args.subaccountCode.trim())}`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        business_name: args.businessName.trim(),
        settlement_bank: args.bankCode.trim(),
        account_number: args.accountNumber.replace(/\s+/g, "").trim(),
        percentage_charge: 0,
        ...(args.description ? { description: args.description.trim() } : {}),
      }),
    },
    "initialize",
  );
  const payload = await parseJsonSafe(response);
  const root = recordValue(payload);
  if (!response.ok || root?.status !== true) {
    const providerMsg = typeof root?.message === "string" ? root.message.trim() : null;
    throw new ConvexError(providerMsg || "Could not update Paystack payout subaccount");
  }
  const data = recordValue(root.data);
  return {
    subaccountCode: typeof data?.subaccount_code === "string" ? data.subaccount_code.trim() : args.subaccountCode,
    businessName: typeof data?.business_name === "string" ? data.business_name : args.businessName,
    bankName: typeof data?.settlement_bank === "string" ? data.settlement_bank : args.bankCode,
    accountNumber: typeof data?.account_number === "string" ? data.account_number : args.accountNumber,
    isVerified: data?.is_verified !== false,
  };
}
