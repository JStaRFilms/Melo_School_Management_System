import type { UiPaymentStatus, UiStatusTone } from "./types";

/**
 * Melo V2 Brand Identity — Forest & Cream.
 * Used for `apps/www`, `apps/platform`, and unbranded fallbacks.
 * Live schools override `--school-primary` and `--school-accent` via `@school/shared/theme`.
 */
export const MELO_V2_BRAND = {
  forest: "#173731",
  pine: "#146D59",
  lime: "#D5EC7D",
  cream: "#FAF6EB",
} as const;

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedThemeMode = "light" | "dark";

export function resolveThemeMode(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedThemeMode {
  if (preference === "system") {
    return systemPrefersDark ? "dark" : "light";
  }
  return preference;
}

/**
 * Accessible payment status mapping: never rely on color alone.
 * Combines protected semantic tone + explicit text label + distinct border pattern.
 */
export const PAYMENT_STATUS_META: Record<
  UiPaymentStatus,
  {
    label: string;
    tone: UiStatusTone;
    borderStyle: "solid" | "dashed" | "dotted";
  }
> = {
  paid: {
    label: "Paid",
    tone: "success",
    borderStyle: "solid",
  },
  part_paid: {
    label: "Part-paid",
    tone: "warning",
    borderStyle: "dashed",
  },
  unpaid: {
    label: "Unpaid",
    tone: "error",
    borderStyle: "dotted",
  },
};
