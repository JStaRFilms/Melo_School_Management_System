import type { ReactNode } from "react";

/**
 * Purely presentational types for `@school/ui`.
 * Domain route definitions and RBAC filtering live in `@school/shared`.
 */
export type UiDomainId =
  | "home"
  | "finance"
  | "academics"
  | "people"
  | "admissions"
  | "operations";

export type UiStatusTone = "success" | "warning" | "error" | "info" | "neutral";

export type UiPaymentStatus = "paid" | "part_paid" | "unpaid";

export interface UiNavItem {
  id: string;
  label: string;
  href?: string;
  onSelect?: () => void;
  domain?: UiDomainId;
  badgeCount?: number;
  icon?: ReactNode;
  active?: boolean;
}

export interface UiEntityTab {
  id: string;
  label: string;
  href?: string;
  count?: number;
  active?: boolean;
  onSelect?: () => void;
}
