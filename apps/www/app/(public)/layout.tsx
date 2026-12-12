import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/site-ui";

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
    </>
  );
}
