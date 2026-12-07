import type { Metadata } from "next";
import type { ReactNode } from "react";
import { fetchQuery } from "convex/nextjs";
import { getConvexAuthEnv } from "@school/auth";
import { getPublicSchoolHeaderRef } from "@school/convex/functions/admissions/refs";
import { tenantFaviconHref } from "@school/shared/tenant-favicon";

export async function generateMetadata({ params }: { params: Promise<{ schoolSlug: string }> }): Promise<Metadata> {
  const env = getConvexAuthEnv();
  if (!env) return {};
  try {
    const { schoolSlug } = await params;
    const branding = await fetchQuery(getPublicSchoolHeaderRef, { schoolSlug }, { url: env.convexUrl });
    return { icons: { icon: tenantFaviconHref(branding) } };
  } catch {
    // Do not advertise a fallback until the school lookup has completed.
    return {};
  }
}

export default function SchoolLayout({ children }: { children: ReactNode }) {
  return children;
}
