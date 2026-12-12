import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { InvoiceStory } from "../../components/public/invoice-story/invoice-story";
import { ResultsStory } from "../../components/public/results-story";
import { buildPageMetadata, siteBrand, toJsonLd } from "@/site";
import { ButtonLink, Container, SectionLabel } from "@/site-ui";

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
  url: new URL("/", siteBrand.siteUrl).href,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
};

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLd(platformSchema) }} />
      <InvoiceStory />

      <section id="what-melo-does" aria-labelledby="explore-heading" className="scroll-mt-24 border-y border-ui-border bg-ui-surface-subtle">
        <div className="[font-family:Manrope,system-ui,sans-serif]">
          <Container className="grid items-end gap-8 py-12 sm:py-16 md:grid-cols-[1.4fr_1fr] lg:gap-16 lg:py-24">
            <div>
              <SectionLabel>What Melo does</SectionLabel>
              <h2 id="explore-heading" className="mt-4 max-w-[13ch] font-[inherit] text-[clamp(2.75rem,6.6vw,5.75rem)] font-extrabold leading-[0.98] tracking-[-0.06em]">
                There’s more to the school day than fees.
              </h2>
              <p className="mt-5 max-w-[42ch] text-base leading-relaxed text-ui-fg-muted sm:text-lg">
                Give your school office, teachers and families one place to keep up, from the class roster to the end-of-term report.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
                <ButtonLink href="/features" variant="highlight">Explore Melo’s features</ButtonLink>
                <Link href="/pricing" className="inline-flex min-h-11 items-center text-sm font-bold text-ui-accent-fg underline">See pricing</Link>
              </div>
            </div>
            <dl className="divide-y divide-ui-border border-y border-ui-border">
              <div className="py-4">
                <dt className="text-lg font-extrabold">Send reports home</dt>
                <dd className="mt-1 text-sm text-ui-fg-muted">Check the class broadsheet, certify reports and decide when families can see them.</dd>
              </div>
              <div className="py-4">
                <dt className="text-lg font-extrabold">Keep your school on record</dt>
                <dd className="mt-1 text-sm text-ui-fg-muted">Find students, class rosters and guardian contacts without hunting through separate files.</dd>
              </div>
              <div className="py-4">
                <dt className="text-lg font-extrabold">Plan the term</dt>
                <dd className="mt-1 text-sm text-ui-fg-muted">Set sessions and terms, and organise classes, subjects and teacher assignments.</dd>
              </div>
            </dl>
          </Container>
        </div>
        <ResultsStory />
      </section>
    </>
  );
}
