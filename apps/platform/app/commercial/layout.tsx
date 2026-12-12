import type { ReactNode } from "react";
import "@school/ui/tokens.css";
import { PlatformLayoutClient } from "@/PlatformLayoutClient";

export default function CommercialLayout({ children }: { children: ReactNode }) {
  return <PlatformLayoutClient>{children}</PlatformLayoutClient>;
}
