"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ADMIN_AGENT_CONTROL_PATH } from "@school/shared";
import { StaffWorkspace } from "@/StaffWorkspace";

/**
 * Explicit allowlist of authenticated Admin workspace route prefixes that share
 * one persistent StaffWorkspace shell. Standalone workspaces (/gate, /ops) and
 * public/auth routes (/sign-in, /forgot-password, /reset-password, /switch-areas,
 * /payments/*, /) are intentionally excluded and bypass this shell completely.
 */
const ADMIN_WORKSPACE_PREFIXES = [
  "/admin",
  "/academic",
  "/assessments",
  "/billing",
  "/students",
] as const;

const ADMIN_WORKSPACE_FULL_BLEED_PREFIXES = [
  "/academic",
  "/assessments",
  "/billing",
  "/students",
] as const;

function matchesPrefix(pathname: string | null | undefined, prefixes: readonly string[]): boolean {
  if (!pathname) return false;
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function isAdminWorkspaceShellRoute(pathname: string | null | undefined): boolean {
  return pathname === ADMIN_AGENT_CONTROL_PATH || matchesPrefix(pathname, ADMIN_WORKSPACE_PREFIXES);
}

export function isAdminWorkspaceFullBleedRoute(pathname: string | null | undefined): boolean {
  return matchesPrefix(pathname, ADMIN_WORKSPACE_FULL_BLEED_PREFIXES);
}

export function PersistentAdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  if (!isAdminWorkspaceShellRoute(pathname)) {
    return <>{children}</>;
  }

  return (
    <StaffWorkspace fullBleed={isAdminWorkspaceFullBleedRoute(pathname)}>
      {children}
    </StaffWorkspace>
  );
}
