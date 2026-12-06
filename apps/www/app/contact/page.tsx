import type { Metadata } from "next";
import { Container } from "@/site-ui";
import { buildPageMetadata } from "@/site";
import { ContactForm } from "../../components/public/contact/contact-form";

export const metadata: Metadata = buildPageMetadata({
  title: "Request a demo",
  description: "Request a walkthrough of school fees, parent payments and clearance in Melo.",
  path: "/contact",
});

export default function ContactPage() {
  return (
    <Container className="grid items-start gap-8 py-12 sm:py-16 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
      <div>
        <h1 className="text-5xl leading-none sm:text-6xl">Request a Melo demo</h1>
        <p className="mt-4 max-w-[33ch] text-base leading-relaxed text-ui-fg-muted sm:text-lg">
          See how your school can set fees, how parents pay and where staff check clearance.
        </p>
      </div>
      <ContactForm />
    </Container>
  );
}
