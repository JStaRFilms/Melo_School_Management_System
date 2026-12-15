import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getWorkspaceFaviconBranding } from "@school/auth/src/tenant-favicon-server";
import { faviconBranchCookie, faviconBranchForSession, tenantFaviconHref } from "@school/shared/tenant-favicon";
import type { ReactNode } from "react";
import "@school/ui/tokens.css";
import "./globals.css";
import { AuthProvider } from "@/AuthProvider";
import { ConvexClientProvider } from "@/ConvexClientProvider";
import { PersistentAdminShell } from "@/PersistentAdminShell";
import { hasConvexAuthEnv } from "@school/auth";
import { DepartureGuardProvider } from "@school/shared/drafts";
import { AppToaster } from "@school/shared/toast";
import { getToken } from "@/auth-server";

export async function generateMetadata(): Promise<Metadata> {
  const metadata: Metadata = {
    title: "Melo Admin",
    description: "Melo - School Admin Portal",
    robots: { index: false, follow: false },
  };
  try {
    const [token, jar] = await Promise.all([getToken(), cookies()]);
    const hint = jar.get(faviconBranchCookie)?.value;
    const branding = await getWorkspaceFaviconBranding(token, {
      kind: "staff", schoolForSession: sessionId => faviconBranchForSession(hint, sessionId),
    });
    if (branding !== undefined) metadata.icons = { icon: tenantFaviconHref(branding) };
  } catch {
    // An unresolved tenant must not pick up a default icon.
  }
  return metadata;
}

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  const initialToken = hasConvexAuthEnv() ? await getToken().catch(() => null) : null;

  return (
    <html lang="en" suppressHydrationWarning>
      <body className="bg-slate-50 min-h-screen supports-[height:100dvh]:min-h-[100dvh]" suppressHydrationWarning>
        <ConvexClientProvider initialToken={initialToken}>
          <AuthProvider>
            <DepartureGuardProvider>
              <AppToaster />
              <PersistentAdminShell>{children}</PersistentAdminShell>
            </DepartureGuardProvider>
          </AuthProvider>
        </ConvexClientProvider>
      </body>
    </html>
  );
}
