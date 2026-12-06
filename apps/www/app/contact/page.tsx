import type { Metadata } from "next";
import { Check } from "lucide-react";
import { Container, SectionLabel } from "@/site-ui";
import { buildPageMetadata } from "@/site";
import { ContactForm } from "../../components/public/contact/contact-form";

export const metadata: Metadata = buildPageMetadata({
  title: "Request a demo",
  description: "Request a walkthrough of school fees, parent payments and clearance in Melo.",
  path: "/contact",
});

const walkthroughTopics = [
  "Setting term fee plans and approving student bills",
  "How parents check bills and pay from their phones",
  "Checking confirmed payment clearance and report-card workflows",
];

export default function ContactPage() {
  return (
    <Container className="grid items-start gap-10 py-14 sm:py-20 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
      <div>
        <SectionLabel>Demo & walkthrough</SectionLabel>
        <h1 className="mt-4 text-5xl leading-none text-ui-fg sm:text-6xl">Request a Melo demo</h1>
        <p className="mt-4 max-w-[35ch] text-base leading-relaxed text-ui-fg-muted sm:text-lg">
          See how your school can set fees, how parents pay, and where staff check clearance after payment is confirmed.
        </p>

        <div className="mt-8 border-t border-ui-border pt-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-ui-fg-muted">
            What we&apos;ll cover
          </p>
          <ul className="mt-4 space-y-3">
            {walkthroughTopics.map((topic) => (
              <li key={topic} className="flex items-start gap-2.5 text-sm text-ui-fg">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-ui-accent-fg" aria-hidden="true" />
                <span>{topic}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <ContactForm />
    </Container>
  );
}
