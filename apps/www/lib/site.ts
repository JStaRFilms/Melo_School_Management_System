import type { Metadata } from "next";

/* ─── Navigation ─── */
export type SiteNavigationItem = {
  href: string;
  label: string;
};

/* ─── Brand ─── */
export const siteBrand = {
  name: "Melo",
  tagline: "School fees and parent payments",
  description:
    "Melo helps Nigerian schools set fees, collect parent payments and check who is cleared after payment is confirmed.",
  siteUrl: "https://www.meloschool.com",
  phone: "+234 815 265 7887",
  email: "melo@jstarstudios.com",
  address: "Abuja, Nigeria",
} as const;

export const siteNavigation: SiteNavigationItem[] = [
  { href: "/", label: "Home" },
  { href: "/features", label: "Features" },
  { href: "/pricing", label: "Pricing" },
  { href: "/result-week", label: "Result Week" },
  { href: "/contact", label: "Contact" },
];

export function getPhoneHref(): string {
  return `tel:${siteBrand.phone.replace(/\s+/g, "")}`;
}

export function getWhatsAppHref(
  message = "Hello Melo team, I'd like to request a demo for my school.",
): string {
  const digits = siteBrand.phone.replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/* ─── Features Page Data ─── */
export const featureGroups = [
  {
    group: "Operations",
    features: [
      {
        title: "Multi-session & Term Management",
        description: "Configure academic sessions, terms, and class structures. Support for Nigerian school calendar patterns.",
      },
      {
        title: "Student & Staff Profiles",
        description: "Comprehensive records with enrollment tracking, guardian details, and document management.",
      },
      {
        title: "Attendance Tracking",
        description: "Daily attendance with absence flagging, reports, and parent notification triggers.",
      },
    ],
  },
  {
    group: "Academics",
    features: [
      {
        title: "Grade Entry & Broadsheets",
        description: "Teachers enter marks, the system generates broadsheets, rankings, and cumulative reports automatically.",
      },
      {
        title: "Report Card Generation",
        description: "Beautiful, printable report cards with school branding, principal remarks, and attendance summaries.",
      },
      {
        title: "Subject & Class Configuration",
        description: "Flexible subject assignment, class arms, and teacher-subject mapping across the school.",
      },
    ],
  },
  {
    group: "Finance",
    features: [
      {
        title: "Fee Plans & Invoicing",
        description: "Create fee structures, generate bulk invoices, and track payment status per student.",
      },
      {
        title: "Online Payments",
        description: "Paystack-powered collection with automatic reconciliation and digital receipts.",
      },
      {
        title: "Financial Reports",
        description: "Revenue dashboards, outstanding balance tracking, and term-by-term financial summaries.",
      },
    ],
  },
];

/* ─── SEO ─── */
const deploymentUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
export const isIndexableDeployment =
  process.env.NODE_ENV === "production" &&
  (!process.env.VERCEL_ENV || process.env.VERCEL_ENV === "production") &&
  (!process.env.VERCEL_TARGET_ENV || process.env.VERCEL_TARGET_ENV === "production") &&
  (!deploymentUrl || deploymentUrl === siteBrand.siteUrl || deploymentUrl === "https://meloschool.com");

export const noIndexRobots = {
  index: false,
  follow: true,
  googleBot: { index: false, follow: true },
} satisfies NonNullable<Metadata["robots"]>;

export function buildPageMetadata({
  title,
  description = siteBrand.description,
  path = "/",
}: {
  title: string;
  description?: string;
  path?: string;
}): Metadata {
  const url = new URL(path, siteBrand.siteUrl).toString();
  const shareTitle = `${title} — ${siteBrand.name}`;

  const imageUrl = new URL("/og-image.png", siteBrand.siteUrl).toString();

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title: shareTitle,
      description,
      url,
      siteName: siteBrand.name,
      type: "website",
      locale: "en_NG",
      images: [{ url: imageUrl, width: 1731, height: 909, alt: "Melo school management software" }],
    },
    twitter: {
      card: "summary_large_image",
      title: shareTitle,
      description,
      images: [imageUrl],
    },
    robots: isIndexableDeployment
      ? { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large" } }
      : noIndexRobots,
  };
}

export function toJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}
