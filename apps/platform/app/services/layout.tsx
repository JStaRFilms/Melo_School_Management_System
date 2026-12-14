import type { ReactNode } from "react";
import { PlatformLayoutClient } from "@/PlatformLayoutClient";

export default function ServicesLayout({ children }: { children: ReactNode }) {
  return <PlatformLayoutClient pageOwnsMain>{children}</PlatformLayoutClient>;
}
