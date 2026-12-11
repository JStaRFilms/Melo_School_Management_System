import type { Metadata } from "next";
import { ButtonLink, Container, SectionLabel } from "@/site-ui";
import { buildPageMetadata } from "@/site";

export const metadata: Metadata = buildPageMetadata({
  title: "Pricing",
  description: "Melo costs ₦2,000 per active student per term or ₦5,000 per active student per year. See how each way of collecting school fees works.",
  path: "/pricing",
});

const rates = [
  { name: "Termly", price: "₦2,000", period: "per active student per term" },
  { name: "Annual", price: "₦5,000", period: "per active student per year" },
];

const questions = [
  {
    question: "What if a family pays part of a tuition bill online?",
    answer: "With Melo Managed Collections, if the school allows part payments, Melo takes a proportional share of its unpaid student fee from the payment amount. The rest goes toward the school bill. Paystack adds its processing charge on top.",
  },
  {
    question: "What if a family pays the school outside the Parent portal?",
    answer: "Record the payment in Melo. Any remaining Melo software fee stays on the school’s statement for the school to pay separately.",
  },
  {
    question: "When does the separate service fee apply?",
    answer: "With Melo Managed Collections, a service fee may apply to admissions and other payments that aren’t for tuition. For tuition, it can apply only after the student’s Melo software fee has been paid. Melo’s standard service fee is 1%, capped at ₦500. Paystack processing fees are separate. Families see the total before they confirm.",
  },
];

export default function PricingPage() {
  return (
    <div className="[font-family:Manrope,system-ui,sans-serif]">
      <section aria-labelledby="price-heading">
        <Container className="py-10 sm:py-16">
          <SectionLabel>Pricing</SectionLabel>
          <h1 id="price-heading" className="mt-3 max-w-3xl font-[inherit] text-5xl font-extrabold leading-none tracking-tight text-ui-fg sm:text-6xl">
            Pay by the term or the year.
          </h1>
          <p className="mt-4 max-w-xl text-ui-fg-muted sm:text-lg">
            One price per active student for the school workspace. How you collect school fees is a separate choice.
          </p>
          <dl className="mt-8 grid max-w-4xl gap-px overflow-hidden rounded-xl border border-ui-border bg-ui-border sm:grid-cols-2">
            {rates.map(({ name, price, period }) => (
              <div key={name} className="bg-ui-surface px-5 py-5 sm:px-7">
                <dt className="text-sm font-bold text-ui-accent-fg">{name}</dt>
                <dd className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <strong className="text-4xl font-extrabold tracking-tight text-ui-fg tabular-nums">{price}</strong>
                  <span className="text-sm text-ui-fg-muted">{period}</span>
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-sm text-ui-fg-muted">If setup is needed and there’s a charge, we’ll quote it separately.</p>
        </Container>
      </section>

      <section aria-labelledby="collection-heading" className="border-y border-ui-border bg-ui-surface-subtle">
        <Container className="py-10 sm:py-14">
          <h2 id="collection-heading" className="font-[inherit] text-3xl font-extrabold tracking-tight text-ui-fg sm:text-4xl">Who collects the school fees?</h2>
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <article className="rounded-xl border border-ui-border bg-ui-surface p-5 sm:p-7">
              <h3 className="font-[inherit] text-2xl font-extrabold text-ui-fg">School Direct</h3>
              <p className="mt-3 text-ui-fg">Your school collects fees and pays Melo separately.</p>
              <ul className="mt-4 list-disc space-y-3 pl-5 text-sm leading-relaxed text-ui-fg-muted">
                <li>Collect fees yourself and record them in the bursary, or connect your own Paystack account for online payments.</li>
                <li>Melo doesn’t add a transaction fee. If you use your own Paystack account, its processing fees still apply.</li>
                <li>Your Melo statement shows what the school owes for the software.</li>
              </ul>
            </article>
            <article className="rounded-xl border border-ui-border bg-ui-surface p-5 sm:p-7">
              <h3 className="font-[inherit] text-2xl font-extrabold text-ui-fg">Melo Managed Collections</h3>
              <p className="mt-3 text-ui-fg">When Managed Collections is available and enabled for your school, families can pay in the Parent portal. Paystack sends the school’s share to its verified bank account.</p>
              <ul className="mt-4 list-disc space-y-3 pl-5 text-sm leading-relaxed text-ui-fg-muted">
                <li>No separate Paystack account to manage. Ask about availability for your school.</li>
                <li>When a parent pays the tuition balance in full, any unpaid Melo student fee and Paystack processing are added on top of tuition.</li>
                <li>The school only pays the part of each student’s Melo software fee that families haven’t already covered online.</li>
              </ul>
            </article>
          </div>
        </Container>
      </section>

      <section aria-labelledby="payment-questions" className="border-b border-ui-border">
        <Container className="py-10 sm:py-14">
          <h2 id="payment-questions" className="font-[inherit] text-3xl font-extrabold tracking-tight text-ui-fg">Payment questions</h2>
          <div className="mt-5 max-w-3xl divide-y divide-ui-border border-y border-ui-border">
            {questions.map(({ question, answer }) => (
              <details key={question} className="group">
                <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-3 font-semibold text-ui-fg marker:content-none [&::-webkit-details-marker]:hidden">
                  {question}
                  <span aria-hidden="true" className="text-ui-accent-fg group-open:rotate-45">+</span>
                </summary>
                <p className="pb-4 pr-6 text-sm leading-relaxed text-ui-fg-muted">{answer}</p>
              </details>
            ))}
          </div>
          <div className="mt-9 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[var(--melo-forest)] p-5 text-[var(--melo-cream)] sm:p-7">
            <div>
              <h2 className="font-[inherit] text-2xl font-extrabold">See how it works for your school.</h2>
              <p className="mt-1 text-sm">We’ll walk through both collection options with your team.</p>
            </div>
            <ButtonLink href="/contact" variant="highlight">Request a demo</ButtonLink>
          </div>
        </Container>
      </section>
    </div>
  );
}
