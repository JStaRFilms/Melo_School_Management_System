import type {
  BillingDashboardData,
  BillingSortPreferences,
  FeePlanDraftItem,
  FeePlanDraft,
  FeePlanApplicationDraft,
  BillingSettingsDraft,
  PaystackProviderModeState,
  SortDirection,
} from "./types";
import { formatDateTimeNG } from "@school/shared/format";

export function formatMoney(amount: number, currency: string) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(amount);
}

export function formatBillingMinor(amount: number, currency: string) {
  return formatMoney(amount / 100, currency);
}

export function parseBillingMinor(value: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const amount = Number(`${match[1]}${(match[2] ?? "").padEnd(2, "0")}`);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export function formatDateTime(value: number) {
  return formatDateTimeNG(value);
}

export function toQueryArgs(field: "classId" | "sessionId", value: string) {
  return value.trim()
    ? ({ [field]: value.trim() } as never)
    : ("skip" as never);
}

export function matchesSearch(query: string, values: Array<string | null | undefined>) {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }

  return values.some((value) => value?.toLowerCase().includes(normalizedQuery));
}

export function getPaymentAttemptStatusLabel(
  status: "link_generated" | "awaiting_payer_return" | "verified" | "webhook_reconciled" | "manual_attention_needed"
) {
  switch (status) {
    case "link_generated":
      return "Link generated";
    case "awaiting_payer_return":
      return "Awaiting payer return";
    case "verified":
      return "Verified";
    case "webhook_reconciled":
      return "Webhook reconciled";
    case "manual_attention_needed":
      return "Manual attention needed";
  }
}

export function getPaymentAttemptStatusClass(
  status: "link_generated" | "awaiting_payer_return" | "verified" | "webhook_reconciled" | "manual_attention_needed"
) {
  switch (status) {
    case "link_generated":
      return "bg-slate-100 text-slate-700";
    case "awaiting_payer_return":
      return "bg-amber-50 text-amber-700";
    case "verified":
      return "bg-emerald-50 text-emerald-700";
    case "webhook_reconciled":
      return "bg-sky-50 text-sky-700";
    case "manual_attention_needed":
      return "bg-rose-50 text-rose-700";
  }
}

export function formatAttemptTimestamp(timestamp: number | null) {
  if (!timestamp) {
    return "Never checked";
  }

  return new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

export const BILLING_SORT_STORAGE_KEY = "billing:table-sort-preferences";

export const defaultBillingSortPreferences: BillingSortPreferences = {
  invoices: { key: "date", direction: "desc" },
  payments: { key: "date", direction: "desc" },
  plans: { key: "date", direction: "desc" },
};

function compareText(left: string | null | undefined, right: string | null | undefined) {
  return (left ?? "").localeCompare(right ?? "", undefined, { sensitivity: "base", numeric: true });
}

function compareNumber(left: number, right: number) {
  return left - right;
}

function applyDirection(result: number, direction: SortDirection) {
  return direction === "asc" ? result : result * -1;
}

export function toggleSortDirection<Key extends string>(
  current: { key: Key; direction: SortDirection },
  nextKey: Key,
  initialDirection: SortDirection = "asc"
): { key: Key; direction: SortDirection } {
  if (current.key === nextKey) {
    return {
      key: nextKey,
      direction: current.direction === "asc" ? "desc" : "asc",
    };
  }

  return {
    key: nextKey,
    direction: initialDirection,
  };
}

export function sortInvoiceRows(
  invoices: BillingDashboardData["invoices"],
  sort: BillingSortPreferences["invoices"]
) {
  return [...invoices].sort((left, right) => {
    switch (sort.key) {
      case "reference":
        return applyDirection(compareText(left.invoice.invoiceNumber, right.invoice.invoiceNumber), sort.direction);
      case "recipient":
        return applyDirection(compareText(left.studentName, right.studentName), sort.direction);
      case "amount":
        return applyDirection(compareNumber(left.invoice.totalAmount, right.invoice.totalAmount), sort.direction);
      case "status":
        return applyDirection(compareText(left.invoice.status, right.invoice.status), sort.direction);
      case "date":
      default:
        return applyDirection(compareNumber(left.invoice.issuedAt, right.invoice.issuedAt), sort.direction);
    }
  });
}

export function sortPaymentRows<Row extends import("./components/BillingRecordDetails").DisplayPaymentRow>(
  payments: Row[],
  sort: BillingSortPreferences["payments"]
) {
  const amount = (row: Row) => "scopedAllocations" in row
    ? row.scopedAllocations.reduce((sum, item) => sum + item.amountMinor, 0) / 100 : row.payment.amountReceived;
  return [...payments].sort((left, right) => {
    switch (sort.key) {
      case "reference":
        return applyDirection(compareText(left.payment.reference, right.payment.reference), sort.direction);
      case "identifier":
        return applyDirection(compareText(left.invoiceNumber, right.invoiceNumber), sort.direction);
      case "recipient":
        return applyDirection(compareText(left.studentName, right.studentName), sort.direction);
      case "settlement":
        return applyDirection(compareNumber(amount(left), amount(right)), sort.direction);
      case "date":
      default:
        return applyDirection(compareNumber(left.payment.receivedAt, right.payment.receivedAt), sort.direction);
    }
  });
}

export function sortFeePlans(
  plans: BillingDashboardData["feePlans"],
  sort: BillingSortPreferences["plans"]
) {
  return [...plans].sort((left, right) => {
    const leftAmount = left.lineItems.reduce((sum, item) => sum + item.amount, 0);
    const rightAmount = right.lineItems.reduce((sum, item) => sum + item.amount, 0);
    switch (sort.key) {
      case "name":
        return applyDirection(compareText(left.name, right.name), sort.direction);
      case "amount":
        return applyDirection(compareNumber(leftAmount, rightAmount), sort.direction);
      case "status":
        return applyDirection(compareText(left.isActive ? "active" : "archived", right.isActive ? "active" : "archived"), sort.direction);
      case "date":
      default:
        return applyDirection(compareNumber(left.createdAt, right.createdAt), sort.direction);
    }
  });
}

export const feeCategoryOptions = [
  ["tuition", "Tuition"], ["boarding", "Boarding"], ["transport", "Transport"],
  ["exam", "Exam"], ["activity", "Activity"], ["other", "Other"],
] as const;

export function createDraftLineItem(
  overrides?: Partial<Omit<FeePlanDraftItem, "draftId">>
): FeePlanDraftItem {
  return {
    draftId: crypto.randomUUID(),
    label: overrides?.label ?? "",
    amount: overrides?.amount ?? "",
    category: overrides?.category ?? "other",
    isOptional: overrides?.isOptional ?? false,
  };
}

export function initialPaystackGatewayConfigDraft(): any {
  return {
    publicKey: "",
    secretKey: "",
  };
}

export function initialFeePlanDraft(): FeePlanDraft {
  return {
    name: "",
    description: "",
    currency: "NGN",
    billingMode: "class_default",
    targetClassIds: [],
    allowPartialPayments: true,
    firstPaymentMinimum: "",
    installmentEnabled: false,
    installmentCount: "2",
    intervalDays: "30",
    firstDueDays: "14",
    lineItems: [createDraftLineItem({ label: "Tuition", category: "tuition" })],
  };
}

// Draft names are limited to 500 characters by the existing recovery schema.
export const feePlanNameLimit = 500;
export const normalizedFeePlanName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export function availableFeePlanName(base: string, knownNames: readonly string[]) {
  const known = new Set(knownNames.map(normalizedFeePlanName));
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? "" : ` (${index})`;
    const name = base.slice(0, feePlanNameLimit - suffix.length).trimEnd() + suffix;
    if (!known.has(normalizedFeePlanName(name))) return name;
  }
}

export function duplicateFeePlan(plan: BillingDashboardData["feePlans"][number], knownNames: readonly string[]): FeePlanDraft {
  return {
    name: availableFeePlanName(`Copy of ${plan.name}`, knownNames),
    description: "",
    currency: plan.currency,
    billingMode: plan.billingMode,
    targetClassIds: [],
    allowPartialPayments: plan.allowPartialPayments,
    firstPaymentMinimum: plan.allowPartialPayments && plan.firstPaymentMinMinor !== undefined
      ? (plan.firstPaymentMinMinor / 100).toFixed(2) : "",
    installmentEnabled: plan.installmentPolicy.enabled,
    installmentCount: String(plan.installmentPolicy.installmentCount),
    intervalDays: String(plan.installmentPolicy.intervalDays),
    firstDueDays: String(plan.installmentPolicy.firstDueDays),
    lineItems: [...plan.lineItems].sort((a, b) => a.order - b.order).map(({ label, amount, category, isOptional }) =>
      createDraftLineItem({ label, amount: String(amount), category, isOptional })),
  };
}

export function initialFeePlanApplicationDraft(): FeePlanApplicationDraft {
  return {
    feePlanId: "",
    classId: "",
    sessionId: "",
    termId: "",
    notes: "",
  };
}

export function initialBillingSettingsDraft(schoolSlug = ""): BillingSettingsDraft {
  const normalizedPrefix = schoolSlug.trim().toUpperCase();

  return {
    invoicePrefix: normalizedPrefix,
    defaultCurrency: "NGN",
    defaultDueDays: "14",
    paymentProviderMode: "test",
    allowManualPayments: true,
    allowOnlinePayments: false,
  };
}

export function buildBillingSettingsDraft(
  settings:
    | {
        invoicePrefix: string;
        defaultCurrency: string;
        defaultDueDays: number;
        paymentProviderMode: "test" | "live";
        allowManualPayments: boolean;
        allowOnlinePayments: boolean;
      }
    | null
    | undefined,
  schoolSlug: string
): BillingSettingsDraft {
  if (!settings) {
    return initialBillingSettingsDraft(schoolSlug);
  }

  return {
    invoicePrefix: settings.invoicePrefix,
    defaultCurrency: settings.defaultCurrency,
    defaultDueDays: String(settings.defaultDueDays),
    paymentProviderMode: settings.paymentProviderMode,
    allowManualPayments: settings.allowManualPayments,
    allowOnlinePayments: settings.allowOnlinePayments,
  };
}

export function paymentGatewayStatusLabel(status: PaystackProviderModeState["status"]) {
  switch (status) {
    case "ready":
      return "Ready";
    case "rotation_pending":
      return "Rotation pending";
    case "invalid":
      return "Invalid";
    case "disabled":
      return "Disabled";
    default:
      return "Not configured";
  }
}
