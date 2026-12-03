import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@school/ui/tokens.css";
import "./globals.css";
import { AuthProvider } from "@/AuthProvider";
import { ConvexClientProvider } from "@/ConvexClientProvider";
import { hasConvexAuthEnv } from "@school/auth";
import { DepartureGuardProvider } from "@school/shared/drafts";
import { AppToaster } from "@school/shared/toast";
import { getToken } from "@/auth-server";

export const metadata: Metadata = {
  title: "Melo Admin",
  description: "Melo - School Admin Portal",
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
      <body className="bg-slate-50 min-h-screen supports-[height:100dvh]:min-h-[100dvh]" suppressHydrationWarning>
        <ConvexClientProvider initialToken={initialToken}>
          <AuthProvider>
            <DepartureGuardProvider>
              <AppToaster />
              {children}
            </DepartureGuardProvider>
          </AuthProvider>
        </ConvexClientProvider>
      </body>
    </html>
  );
}
