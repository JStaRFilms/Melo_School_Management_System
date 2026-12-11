import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { InvoiceStory } from "../components/public/invoice-story/invoice-story";
import { buildPageMetadata, siteBrand, toJsonLd } from "@/site";
import { ButtonLink, Container } from "@/site-ui";

const homeDescription = "Manage school fees, student records, attendance and report cards with Melo.";

export const metadata: Metadata = buildPageMetadata({
  title: "School management software",
  description: homeDescription,
  path: "/",
});

export const viewport: Viewport = { viewportFit: "cover" };

const platformSchema = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: siteBrand.name,
  description: homeDescription,
  url: siteBrand.siteUrl,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
};

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLd(platformSchema) }} />
      <InvoiceStory />

      <section id="what-melo-does" aria-labelledby="explore-heading" className="scroll-mt-24 border-y border-ui-border bg-ui-surface-subtle">
        <Container className="grid gap-8 py-10 sm:py-14 md:grid-cols-2 md:gap-14">
          <div>
            <h2 id="explore-heading" className="text-4xl sm:text-5xl">What Melo does</h2>
            <p className="mt-3 max-w-[36ch] text-ui-fg-muted">
              Manage school fees, student records, attendance and report cards in one place.
            </p>
            <p className="mt-3 max-w-[36ch] text-ui-fg-muted">
              Built for Nigerian schools, with term-based billing and class broadsheets.
            </p>
            <Link href="/features" className="mt-3 inline-flex min-h-11 items-center text-sm font-bold text-ui-accent-fg underline">
              Explore Melo’s features
            </Link>
          </div>
          <div className="border-t border-ui-border pt-5 md:border-t-0 md:pt-0">
            <h3 className="text-3xl">From invoice to payment</h3>
            <p className="mt-2 max-w-[44ch] text-sm leading-relaxed text-ui-fg-muted">
              Parents can open their bill in the family portal and pay online when the school has enabled it. The school sees the new balance after the payment is confirmed and applied to the invoice.
            </p>
          </div>
        </Container>
      </section>

      <section aria-labelledby="demo-heading">
        <Container className="flex flex-wrap items-center justify-between gap-6 py-10 sm:py-14">
          <div>
            <h2 id="demo-heading" className="text-4xl sm:text-5xl">See Melo with your team</h2>
            <p className="mt-2 text-ui-fg-muted">Ask for a walkthrough of the school and family views.</p>
          </div>
          <ButtonLink href="/contact">Request a demo</ButtonLink>
        </Container>
      </section>
    </>
  );
}
