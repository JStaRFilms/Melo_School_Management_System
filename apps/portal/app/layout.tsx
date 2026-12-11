import type { Metadata } from "next";
import { headers } from "next/headers";
import { getWorkspaceFaviconBranding } from "@school/auth/src/tenant-favicon-server";
import { faviconStudentHeader, tenantFaviconHref } from "@school/shared/tenant-favicon";
import "@school/ui/tokens.css";
import "./globals.css";
import { AuthProvider } from "@/AuthProvider";
import { ConvexClientProvider } from "@/ConvexClientProvider";
import { hasConvexAuthEnv } from "@school/auth";
import { AppToaster } from "@school/shared/toast";
import { getToken } from "@/auth-server";

export async function generateMetadata(): Promise<Metadata> {
  const metadata: Metadata = {
    title: "Melo Portal",
    description: "Melo - Parent & Student Portal",
    robots: { index: false, follow: false },
  };
  try {
    const [token, requestHeaders] = await Promise.all([getToken(), headers()]);
    const branding = await getWorkspaceFaviconBranding(token, {
      kind: "portal", studentId: requestHeaders.get(faviconStudentHeader),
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
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased" suppressHydrationWarning>
        <ConvexClientProvider initialToken={initialToken}>
          <AuthProvider>
            <AppToaster />
            {children}
          </AuthProvider>
        </ConvexClientProvider>
      </body>
    </html>
  );
}
