import { ConvexError } from "convex/values";
import { formatMoneyMajor } from "@school/shared/format";
import { getErrorMessage } from "@school/shared/toast";

export function formatNaira(kobo: number | null) {
  return kobo === null ? "Unavailable" : formatMoneyMajor(kobo / 100, "NGN");
}

export function currencyAmount(minor: number, currency: string) {
  const formatter = new Intl.NumberFormat("en-NG", { style: "currency", currency });
  const decimals = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(minor / 10 ** decimals);
}

export function utcDay(timestamp: number) { return new Date(timestamp).toISOString().slice(0, 10); }
export function cadenceLabel(cadence: "termly" | "annually") { return cadence === "termly" ? "per term" : "per year"; }

export function commercialError(error: unknown, fallback: string) {
  return getErrorMessage(error instanceof ConvexError ? error.data : error, fallback);
}
