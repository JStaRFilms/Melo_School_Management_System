import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@school/ui/tokens.css";
import "./globals.css";
import { AuthProvider } from "@/AuthProvider";
import { ConvexClientProvider } from "@/ConvexClientProvider";
import { PersistentPlatformShell } from "@/PersistentPlatformShell";
import { hasConvexAuthEnv } from "@school/auth";
import { AppToaster } from "@school/shared/toast";
import { getToken } from "@/auth-server";

export const metadata: Metadata = {
  title: "Melo Platform Admin",
  description: "Internal super-admin workspace for Melo.",
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [{ url: "/melo-favicon.png", type: "image/png" }],
    shortcut: ["/melo-favicon.png"],
    apple: [{ url: "/apple-icon.png" }],
  },
};

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  const initialToken = hasConvexAuthEnv() ? await getToken().catch(() => null) : null;

  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-slate-50 text-slate-900" suppressHydrationWarning>
        <ConvexClientProvider initialToken={initialToken}>
          <AuthProvider>
            <AppToaster />
            <PersistentPlatformShell>{children}</PersistentPlatformShell>
          </AuthProvider>
        </ConvexClientProvider>
      </body>
    </html>
  );
}
