import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@school/ui/tokens.css";

export const metadata: Metadata = { title: "Gate attendance · Melo" };

export default function GateLayout({ children }: { children: ReactNode }) {
  return children;
}
