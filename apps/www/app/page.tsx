import type { Metadata } from "next";
import { ArrowDown, Bell, Check, Laptop, Smartphone } from "lucide-react";
import { StatusBadge } from "@school/ui";
import { buildPageMetadata, siteBrand, toJsonLd } from "@/site";
import { ButtonLink, Container, SectionLabel } from "@/site-ui";

export const metadata: Metadata = buildPageMetadata({
  title: siteBrand.tagline,
  description: siteBrand.description,
  path: "/",
});

const platformSchema = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: siteBrand.name,
  description: siteBrand.description,
  url: siteBrand.siteUrl,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
};

const steps = [
  {
    title: "Set and approve fees",
    description: "The school sets the amount for the term, reviews it and approves the bill.",
  },
  {
    title: "Parents pay on their phones",
    description: "The parent sees the new bill, checks the amount and pays through the parent portal.",
  },
  {
    title: "See who’s cleared",
    description: "Once the full payment is confirmed, the school can see the student’s clearance status.",
  },
];

function PaymentIllustration() {
  return (
    <figure className="relative isolate overflow-hidden rounded-3xl bg-[var(--melo-forest)] px-4 pb-5 pt-4 text-[var(--melo-cream)] sm:px-7 sm:pb-7 sm:pt-6">
      <div aria-hidden="true" className="absolute -right-36 -top-32 -z-10 h-96 w-96 rounded-full border border-[var(--melo-pine)] shadow-[0_0_0_2rem_var(--melo-forest),0_0_0_calc(2rem+1px)_var(--melo-pine),0_0_0_4rem_var(--melo-forest),0_0_0_calc(4rem+1px)_var(--melo-pine)]" />
      <figcaption className="border-b border-[var(--melo-pine)] pb-4 text-xs font-semibold uppercase tracking-[0.16em]">Example payment</figcaption>
      <div aria-hidden="true" className="relative mx-auto max-w-[32rem] pb-20 pt-6 sm:pb-16 sm:pt-8">
        <div className="w-[90%] max-w-[24rem]">
          <div className="rounded-t-xl border-[5px] border-[var(--melo-pine)] bg-ui-surface text-ui-fg">
            <div className="flex items-center gap-2 border-b border-ui-border px-3 py-2 text-xs font-semibold sm:px-4">
              <Laptop className="h-4 w-4" /> School office
            </div>
            <div className="px-3 py-4 sm:px-5 sm:py-5">
              <p className="text-xs text-ui-fg-muted">Second term · JSS 2</p>
              <p className="mt-1 font-serif text-2xl sm:text-3xl">Term fees</p>
              <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium">
                <Check className="h-3.5 w-3.5 text-ui-accent-fg" /> Fee approved
              </p>
              <p className="mt-2 text-lg font-semibold tabular-nums sm:text-xl">₦45,000</p>
            </div>
          </div>
          <div className="-mx-2.5 h-2 rounded-b-xl bg-[var(--melo-pine)]" />
        </div>
        <div className="absolute bottom-0 right-0 w-[8.75rem] rounded-2xl border-4 border-[var(--melo-pine)] bg-ui-surface p-2.5 text-ui-fg shadow-xl sm:w-44 sm:p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold"><Smartphone className="h-3.5 w-3.5" /> Parent portal</div>
          <div className="mt-3 flex items-center gap-1.5 rounded-lg bg-ui-surface-subtle p-2 text-xs font-medium"><Bell className="h-3.5 w-3.5 shrink-0 text-ui-accent-fg" /> New fee alert</div>
          <p className="mt-2.5 text-sm font-semibold tabular-nums">₦45,000</p>
          <p className="mt-2 rounded-md bg-ui-accent px-2 py-1.5 text-center text-xs font-semibold text-ui-accent-contrast">Pay fees</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ui-border bg-ui-surface px-3 py-2.5 text-ui-fg sm:px-4">
        <span className="text-xs font-medium sm:text-sm">School office · Payment confirmed</span>
        <StatusBadge label="Cleared" tone="success" borderStyle="solid" icon={<Check className="h-3.5 w-3.5" />} />
      </div>
    </figure>
  );
}

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLd(platformSchema) }} />
      <section aria-labelledby="payment-heading">
        <Container className="grid items-center gap-10 pb-12 pt-12 sm:pb-16 sm:pt-16 lg:grid-cols-[0.88fr_1.12fr] lg:gap-12 lg:py-20">
          <div>
            <SectionLabel>School fees in Nigeria</SectionLabel>
            <h1 id="payment-heading" className="mt-4 max-w-[12ch] text-[clamp(3.35rem,6.6vw,5.3rem)] leading-[0.94]">
              From term fees to <em className="text-ui-accent-fg">cleared.</em>
            </h1>
            <p className="mt-5 max-w-[35ch] text-base leading-relaxed text-ui-fg-muted sm:text-lg">
              Set fees at school, let parents pay on their phones, and see who’s cleared when payment is confirmed.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
              <ButtonLink href="/contact">Request a demo</ButtonLink>
              <a href="#how-it-works" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium underline decoration-ui-border underline-offset-4 hover:decoration-current">
                See how it works <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
          <PaymentIllustration />
        </Container>
      </section>

      <section id="how-it-works" aria-labelledby="workflow-heading" className="scroll-mt-8 border-y border-ui-border bg-ui-surface-subtle">
        <Container className="py-10 sm:py-14">
          <h2 id="workflow-heading" className="text-4xl sm:text-5xl">Follow one term bill</h2>
          <ol className="mt-7 grid gap-6 sm:grid-cols-3 sm:gap-8">
            {steps.map((step, index) => (
              <li key={step.title} className="border-t border-ui-border pt-4">
                <span aria-hidden="true" className="text-xs font-bold tracking-widest text-ui-accent-fg">0{index + 1}</span>
                <h3 className="mt-2 text-3xl leading-tight">{step.title}</h3>
                <p className="mt-2 max-w-[31ch] text-sm leading-relaxed text-ui-fg-muted">{step.description}</p>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      <section aria-labelledby="demo-heading">
        <Container className="flex flex-wrap items-center justify-between gap-6 py-10 sm:py-14">
          <div>
            <h2 id="demo-heading" className="text-4xl sm:text-5xl">See both sides of a payment</h2>
            <p className="mt-2 text-ui-fg-muted">Ask for a walkthrough of the school and parent views.</p>
          </div>
          <ButtonLink href="/contact">Request a demo</ButtonLink>
        </Container>
      </section>
    </>
  );
}
