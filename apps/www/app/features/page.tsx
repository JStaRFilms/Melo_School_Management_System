import type { Metadata } from "next";
import { BookOpen, CreditCard, Settings } from "lucide-react";
import { ButtonLink, Container, SectionLabel } from "@/site-ui";
import { buildPageMetadata, featureGroups } from "@/site";

export const metadata: Metadata = buildPageMetadata({
  title: "Features",
  description:
    "Explore every module in Melo — student records, grade management, fee collection, parent portals, and more.",
  path: "/features",
});

const groupIcons = [Settings, BookOpen, CreditCard];

export default function FeaturesPage() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 grain" />
        <Container className="relative pb-14 pt-16 sm:pb-20 sm:pt-24">
          <div className="mx-auto max-w-3xl text-center stagger">
            <div className="animate-fade-up">
              <SectionLabel>Features</SectionLabel>
            </div>
            <h1 className="mt-5 font-serif text-5xl leading-[1.06] text-ui-fg sm:text-6xl lg:text-7xl animate-fade-up">
              Built for every part of your school.
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-ui-fg-muted sm:text-lg animate-fade-up">
              Operations, academics, and school fees in one connected workspace for admin staff, teachers, and parents.
            </p>
          </div>
        </Container>
      </section>

      {featureGroups.map((group, groupIdx) => {
        const GroupIcon = groupIcons[groupIdx] ?? Settings;
        const isEven = groupIdx % 2 === 0;

        return (
          <section
            key={group.group}
            className={`border-t border-ui-border py-16 sm:py-24 ${isEven ? "bg-ui-surface" : "bg-ui-surface-subtle"}`}
          >
            <Container>
              <div
                className={`grid gap-12 lg:items-start lg:gap-16 ${
                  isEven ? "lg:grid-cols-[1fr_1.3fr]" : "lg:grid-cols-[1.3fr_1fr]"
                }`}
              >
                <div className={isEven ? undefined : "lg:order-2"}>
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-ui-border bg-ui-bg text-ui-accent-fg">
                    <GroupIcon className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <h2 className="mt-5 font-serif text-4xl leading-tight text-ui-fg sm:text-5xl">
                    {group.group}
                  </h2>
                  <div className="mt-4 h-[3px] w-12 rounded-full bg-ui-accent" aria-hidden="true" />
                </div>

                <div className={isEven ? undefined : "lg:order-1"}>
                  {group.features.map((feature, idx) => (
                    <div
                      key={feature.title}
                      className="group border-b border-ui-border py-7 first:pt-0 last:border-b-0 last:pb-0"
                    >
                      <div className="flex items-start gap-4">
                        <span
                          aria-hidden="true"
                          className="mt-0.5 font-serif text-2xl text-ui-fg-muted/50 transition-colors duration-200 group-hover:text-ui-accent-fg"
                        >
                          0{idx + 1}
                        </span>
                        <div>
                          <h3 className="font-sans text-lg font-semibold text-ui-fg">{feature.title}</h3>
                          <p className="mt-1.5 text-sm leading-relaxed text-ui-fg-muted">{feature.description}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </Container>
          </section>
        );
      })}

      <section className="border-t border-ui-border bg-ui-bg py-16 sm:py-24">
        <Container>
          <div className="mx-auto max-w-3xl text-center">
            <SectionLabel>Walkthrough</SectionLabel>
            <h2 className="mt-4 font-serif text-4xl leading-tight text-ui-fg sm:text-5xl">
              See how every module connects.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-ui-fg-muted">
              Bring your school structure and we&apos;ll walk through how your sessions, fee plans, and grading fit into Melo.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4">
              <ButtonLink href="/contact" size="lg">
                Request a demo
              </ButtonLink>
              <ButtonLink href="/pricing" variant="outline" size="lg">
                View pricing
              </ButtonLink>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}
