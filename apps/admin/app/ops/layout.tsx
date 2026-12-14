import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@school/ui/tokens.css";

export const metadata: Metadata = { title: "Purchases · Melo" };

export default function OpsLayout({ children }: { children: ReactNode }) {
  return children;
}
