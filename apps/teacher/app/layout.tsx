import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getWorkspaceFaviconBranding } from "@school/auth/src/tenant-favicon-server";
import { faviconBranchCookie, faviconBranchForSession, tenantFaviconHref } from "@school/shared/tenant-favicon";
import "@school/ui/tokens.css";
import "./globals.css";
import { AuthProvider } from "@/lib/AuthProvider";
import { ConvexClientProvider } from "@/lib/ConvexClientProvider";
import { PersistentTeacherShell } from "@/lib/PersistentTeacherShell";
import { hasConvexAuthEnv } from "@school/auth";
import { DepartureGuardProvider } from "@school/shared/drafts";
import { AppToaster } from "@school/shared/toast";
import { getToken } from "@/lib/auth-server";

export async function generateMetadata(): Promise<Metadata> {
  const metadata: Metadata = {
    title: "Melo Teacher",
    description: "Melo - Teacher Workspace",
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
  children: React.ReactNode;
}) {
  const initialToken = hasConvexAuthEnv() ? await getToken().catch(() => null) : null;

  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased" suppressHydrationWarning>
        <ConvexClientProvider initialToken={initialToken}>
          <AuthProvider>
            <DepartureGuardProvider>
              <AppToaster />
              <PersistentTeacherShell>{children}</PersistentTeacherShell>
            </DepartureGuardProvider>
          </AuthProvider>
        </ConvexClientProvider>
      </body>
    </html>
  );
}
