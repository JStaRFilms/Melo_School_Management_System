import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@school/ui/tokens.css";
import "./globals.css";
import { siteBrand } from "@/site";

export const metadata: Metadata = {
  metadataBase: new URL(siteBrand.siteUrl),
  applicationName: siteBrand.name,
  title: {
    default: `${siteBrand.name} — ${siteBrand.tagline}`,
    template: `%s — ${siteBrand.name}`,
  },
  description: siteBrand.description,
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/melo-favicon.png", type: "image/png" }],
    shortcut: ["/melo-favicon.png"],
    apple: [{ url: "/apple-icon.png" }],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="bg-ui-bg text-ui-fg antialiased" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
