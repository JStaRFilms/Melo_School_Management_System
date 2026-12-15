"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { StaffWorkspace } from "@/lib/StaffWorkspace";

const TEACHER_WORKSPACE_PREFIXES = [
  "/assessments",
  "/enrollment",
  "/planning",
] as const;

export function isTeacherWorkspaceShellRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  if (pathname === "/") return true;
  return TEACHER_WORKSPACE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function isTeacherWorkspaceFullBleedRoute(pathname: string | null | undefined): boolean {
  return Boolean(pathname && (pathname === "/planning" || pathname.startsWith("/planning/")));
}

export function PersistentTeacherShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  if (!isTeacherWorkspaceShellRoute(pathname)) {
    return <>{children}</>;
  }

  return (
    <StaffWorkspace fullBleed={isTeacherWorkspaceFullBleedRoute(pathname)}>
      {children}
    </StaffWorkspace>
  );
}
