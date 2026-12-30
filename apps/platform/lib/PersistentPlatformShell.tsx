"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PlatformLayoutClient } from "@/PlatformLayoutClient";
import { StreamPrivacyProvider } from "@/StreamPrivacy";

const PLATFORM_WORKSPACE_PREFIXES = [
  "/schools",
  "/groups",
  "/audit",
  "/commercial",
  "/services",
] as const;

function matchesPrefix(pathname: string | null | undefined, prefixes: readonly string[]): boolean {
  if (!pathname) return false;
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function isPlatformWorkspaceShellRoute(pathname: string | null | undefined): boolean {
  return matchesPrefix(pathname, PLATFORM_WORKSPACE_PREFIXES);
}

export function isPlatformPageOwnsMainRoute(pathname: string | null | undefined): boolean {
  return Boolean(pathname && (pathname === "/services" || pathname.startsWith("/services/")));
}

export function PersistentPlatformShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  if (!isPlatformWorkspaceShellRoute(pathname)) {
    return <>{children}</>;
  }

  return (
    <StreamPrivacyProvider scope={pathname ?? undefined}>
      <PlatformLayoutClient pageOwnsMain={isPlatformPageOwnsMainRoute(pathname)}>
        {children}
      </PlatformLayoutClient>
    </StreamPrivacyProvider>
  );
}
