import type { Metadata } from "next";
import { Check } from "lucide-react";
import { ButtonLink, Container, SectionLabel } from "@/site-ui";
import { buildPageMetadata, pricingTiers } from "@/site";

export const metadata: Metadata = buildPageMetadata({
  title: "Pricing",
  description:
    "Simple, transparent pricing for Melo — choose the plan that fits your school size and grow from there.",
  path: "/pricing",
});

const pricingFaqs = [
  {
    q: "What's included in setup?",
    a: "We help configure your school's sessions, terms, classes, subjects, and student records, and onboard your staff accounts.",
  },
  {
    q: "Can we switch plans later?",
    a: "Yes. Contact us and we will move your school to the plan that matches your current student count.",
  },
  {
    q: "Is our school's data kept separate?",
    a: "Yes. Every school's records are isolated with role-based access control and encrypted connections.",
  },
  {
    q: "Do parents need to install an app?",
    a: "No. The parent portal works in any mobile or desktop browser with no app download required.",
  },
  {
    q: "How do online payments work?",
    a: "Melo integrates with Paystack so parents can pay by card, bank transfer, or USSD. Payments are reconciled and receipts are recorded once payment is confirmed.",
  },
];

export default function PricingPage() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 grain" />
        <Container className="relative pb-14 pt-16 sm:pb-20 sm:pt-24">
          <div className="mx-auto max-w-3xl text-center stagger">
            <div className="animate-fade-up">
              <SectionLabel>Pricing</SectionLabel>
            </div>
            <h1 className="mt-5 font-serif text-5xl leading-[1.06] text-ui-fg sm:text-6xl lg:text-7xl animate-fade-up">
              Simple plans. Clear value.
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-ui-fg-muted sm:text-lg animate-fade-up">
              Every plan includes the core school workspace. Pick the tier that matches your school size and upgrade as you grow.
            </p>
          </div>
        </Container>
      </section>

      <section className="border-t border-ui-border bg-ui-surface-subtle py-16 sm:py-24">
        <Container>
          <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-3">
            {pricingTiers.map((tier) => (
              <div
                key={tier.name}
                className={`relative flex flex-col rounded-2xl border p-8 transition-shadow duration-200 ${
                  tier.highlighted
                    ? "border-ui-accent bg-ui-surface shadow-lift ring-1 ring-ui-accent/25"
                    : "border-ui-border bg-ui-surface hover:shadow-soft"
                }`}
              >
                {tier.highlighted && (
                  <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-ui-accent px-4 py-1 text-xs font-semibold text-ui-accent-contrast">
                    Most popular
                  </div>
                )}

                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-ui-fg-muted">{tier.name}</p>
                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="font-serif text-4xl tabular-nums text-ui-fg sm:text-5xl">{tier.price}</span>
                    {tier.period && <span className="text-sm text-ui-fg-muted">{tier.period}</span>}
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-ui-fg-muted">{tier.description}</p>
                </div>

                <div className="my-6 h-px bg-ui-border" />

                <ul className="flex-1 space-y-3">
                  {tier.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-3 text-sm text-ui-fg">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-ui-accent-fg" aria-hidden="true" />
                      {feature}
                    </li>
                  ))}
                </ul>

                <div className="mt-8">
                  {tier.highlighted ? (
                    <ButtonLink href="/contact" className="w-full justify-center">
                      {tier.cta}
                    </ButtonLink>
                  ) : (
                    <ButtonLink href="/contact" variant="outline" className="w-full justify-center">
                      {tier.cta}
                    </ButtonLink>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Container>
      </section>

      <section className="border-t border-ui-border bg-ui-surface py-16 sm:py-24">
        <Container>
          <div className="mx-auto max-w-3xl">
            <div className="text-center">
              <SectionLabel>Questions</SectionLabel>
              <h2 className="mt-4 font-serif text-4xl leading-tight text-ui-fg sm:text-5xl">
                Common questions, straight answers.
              </h2>
            </div>

            <div className="mt-12 space-y-0">
              {pricingFaqs.map((faq) => (
                <details
                  key={faq.q}
                  className="group border-b border-ui-border py-5 first:border-t"
                >
                  <summary className="flex cursor-pointer items-center justify-between text-base font-medium text-ui-fg marker:content-none [&::-webkit-details-marker]:hidden">
                    {faq.q}
                    <span
                      aria-hidden="true"
                      className="ml-4 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-ui-border text-xs text-ui-fg-muted transition-transform duration-200 group-open:rotate-45 group-open:border-ui-accent group-open:text-ui-accent-fg"
                    >
                      +
                    </span>
                  </summary>
                  <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ui-fg-muted">{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </Container>
      </section>

      <section className="border-t border-ui-border bg-ui-bg py-16 sm:py-24">
        <Container>
          <div className="mx-auto max-w-3xl text-center">
            <h2 className="font-serif text-4xl leading-tight text-ui-fg sm:text-5xl">
              Still deciding? <em className="text-ui-accent-fg">Let&apos;s talk.</em>
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-ui-fg-muted">
              We&apos;ll walk you through Melo, answer your questions, and help you pick the right plan for your school.
            </p>
            <div className="mt-8">
              <ButtonLink href="/contact" size="lg">
                Request a demo
              </ButtonLink>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}
