import type { Metadata } from "next";
import { ArrowDown, Check, CheckCircle2, ClipboardEdit, FileSpreadsheet, Info, Sliders } from "lucide-react";
import { StatusBadge } from "@school/ui";
import { Container, SectionLabel } from "@/site-ui";
import { buildPageMetadata } from "@/site";
import { ContactForm } from "../../components/public/contact/contact-form";

export const metadata: Metadata = buildPageMetadata({
  title: "Result Week Workflows",
  description:
    "Melo helps teachers enter scores, apply your school's grading rules, and preview report cards from one clean workflow.",
  path: "/result-week",
});

const workflowSections = [
  {
    title: "Score entry without the friction",
    description:
      "Give teachers a clean, structured interface to enter scores, with validation checks that flag out-of-range marks before approval.",
    Icon: ClipboardEdit,
    bullets: [
      "Validation checks to keep CA and exam scores within configured limits",
      "Draft saving so teachers can continue score entry without losing work",
      "Progress indicators to track completed score entries per class",
    ],
  },
  {
    title: "Grading rules applied consistently",
    description:
      "Define your school's grading tiers, weightings, and remarks in one place so Melo applies them consistently across students.",
    Icon: Sliders,
    bullets: [
      "Support for Nigerian primary and secondary grading scales",
      "Consistent calculation of class averages and cumulative performance",
      "Structured rules for pass/fail and promotion summaries",
    ],
  },
  {
    title: "Report card previews before release",
    description:
      "Preview draft report cards to verify layout, comments, and scores before publishing records to parents.",
    Icon: FileSpreadsheet,
    bullets: [
      "Printable draft report cards previewed inside the workspace",
      "Configurable attendance summaries, principal remarks, and school branding",
      "Multi-term compilation helpers for cumulative academic reviews",
    ],
  },
];

const exampleGrades = [
  { grade: "A1", range: "75–100" },
  { grade: "B2", range: "70–74" },
  { grade: "B3", range: "65–69" },
  { grade: "C4", range: "60–64" },
  { grade: "F9", range: "0–39" },
];

export default function ResultWeekPage() {
  return (
    <>
      <section className="relative isolate overflow-hidden bg-[var(--melo-forest)] text-[var(--melo-cream)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-40 -top-40 -z-10 h-[28rem] w-[28rem] rounded-full border border-[var(--melo-pine)] shadow-[0_0_0_2.5rem_var(--melo-forest),0_0_0_calc(2.5rem+1px)_var(--melo-pine),0_0_0_5rem_var(--melo-forest),0_0_0_calc(5rem+1px)_var(--melo-pine)]"
        />
        <Container className="relative py-20 sm:py-28">
          <div className="mx-auto max-w-3xl text-center stagger">
            <div className="animate-fade-up">
              <SectionLabel tone="on-dark">Result-week workflow</SectionLabel>
            </div>
            <h1 className="mt-5 font-serif text-5xl leading-[1.05] text-[var(--melo-cream)] sm:text-6xl lg:text-7xl animate-fade-up">
              Result week doesn&apos;t have to scatter your school.
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-[var(--melo-cream)]/80 sm:text-lg animate-fade-up">
              Melo helps teachers enter scores, apply your school&apos;s grading rules, and preview report cards from one calm workflow.
            </p>
            <div className="mt-9 animate-fade-up">
              <a
                href="#book-walkthrough"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[var(--melo-lime)] px-7 py-3.5 text-sm font-semibold text-[var(--melo-forest)] transition-colors hover:brightness-95"
              >
                Book a result-week walkthrough
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </Container>
      </section>

      <section className="bg-ui-bg py-16 sm:py-24">
        <Container>
          <div className="space-y-16 sm:space-y-24">
            {workflowSections.map((section, idx) => {
              const Icon = section.Icon;
              const isEven = idx % 2 === 0;
              return (
                <div
                  key={section.title}
                  className="grid gap-10 lg:grid-cols-2 lg:items-center lg:gap-14"
                >
                  <div className={isEven ? "lg:pr-6" : "lg:order-2 lg:pl-6"}>
                    <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl border border-ui-border bg-ui-surface text-ui-accent-fg">
                      <Icon className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <h2 className="font-serif text-3xl leading-tight text-ui-fg sm:text-4xl">
                      {section.title}
                    </h2>
                    <p className="mt-3 text-base leading-relaxed text-ui-fg-muted">
                      {section.description}
                    </p>
                    <ul className="mt-6 space-y-3">
                      {section.bullets.map((bullet) => (
                        <li key={bullet} className="flex items-start gap-3 text-sm font-medium text-ui-fg">
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ui-accent-fg" aria-hidden="true" />
                          {bullet}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div
                    className={`flex min-h-[280px] flex-col justify-center rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-soft sm:p-8 ${
                      isEven ? "" : "lg:order-1"
                    }`}
                  >
                    <div className="w-full space-y-4">
                      {idx === 0 && (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-widest text-ui-fg-muted">
                            <span>Example score entry</span>
                            <span className="tabular-nums text-ui-accent-fg">85% completed</span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-ui-surface-subtle">
                            <div className="h-full w-[85%] rounded-full bg-ui-accent" />
                          </div>
                          <div className="mt-4 space-y-2 border-t border-ui-border pt-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ui-surface-subtle p-2.5 text-sm">
                              <span className="font-medium text-ui-fg">CA 1 (15 marks)</span>
                              <StatusBadge label="Valid" tone="success" borderStyle="solid" icon={<Check className="h-3 w-3" />} />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ui-surface-subtle p-2.5 text-sm">
                              <span className="font-medium text-ui-fg">CA 2 (15 marks)</span>
                              <StatusBadge label="Valid" tone="success" borderStyle="solid" icon={<Check className="h-3 w-3" />} />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dotted border-status-error-border bg-status-error-bg p-2.5 text-sm">
                              <span className="font-medium text-ui-fg">Exam (70 marks)</span>
                              <StatusBadge label="Out of bounds (85/70)" tone="error" borderStyle="dotted" />
                            </div>
                          </div>
                        </div>
                      )}

                      {idx === 1 && (
                        <div className="space-y-3">
                          <div className="text-xs font-semibold uppercase tracking-widest text-ui-fg-muted">
                            Example grading scale
                          </div>
                          <div className="grid grid-cols-5 gap-2 text-center text-xs">
                            {exampleGrades.map(({ grade, range }) => (
                              <div key={grade} className="rounded-lg border border-ui-border bg-ui-surface-subtle p-2.5">
                                <div className="font-bold text-ui-fg">{grade}</div>
                                <div className="mt-0.5 tabular-nums text-ui-fg-muted">{range}</div>
                              </div>
                            ))}
                          </div>
                          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-dashed border-status-info-border bg-status-info-bg p-3.5 text-xs leading-relaxed text-status-info-fg">
                            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <p>
                              Your school&apos;s configured grading scale applies consistently when computing subject grades and class summaries.
                            </p>
                          </div>
                        </div>
                      )}

                      {idx === 2 && (
                        <div className="space-y-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-5">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ui-border pb-3">
                            <div className="flex items-center gap-2">
                              <div className="grid h-6 w-6 place-items-center rounded bg-[var(--melo-forest)] text-[10px] font-bold text-[var(--melo-lime)]">
                                M
                              </div>
                              <span className="text-xs font-semibold text-ui-fg">Example report card draft</span>
                            </div>
                            <StatusBadge label="Draft preview" tone="info" borderStyle="dashed" />
                          </div>
                          <div className="space-y-2 text-xs text-ui-fg-muted">
                            <div className="flex justify-between gap-4">
                              <span>Student</span>
                              <span className="font-semibold text-ui-fg">Chidi Obi</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span>Class</span>
                              <span className="font-semibold text-ui-fg">JSS 2 Gold</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span>Cumulative average</span>
                              <span className="font-semibold tabular-nums text-ui-fg">82.4%</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span>Class position</span>
                              <span className="font-semibold text-ui-fg">3rd of 28</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Container>
      </section>

      <section id="book-walkthrough" className="scroll-mt-20 border-t border-ui-border bg-ui-surface-subtle py-16 sm:py-24">
        <Container>
          <div className="mx-auto max-w-3xl">
            <div className="mb-10 text-center">
              <SectionLabel>Get started</SectionLabel>
              <h2 className="mt-4 font-serif text-4xl leading-tight text-ui-fg sm:text-5xl">
                Bring order to result week.
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-base leading-relaxed text-ui-fg-muted">
                Leave your school details below and we&apos;ll arrange a walkthrough of score entry, grading rules, and report card previews.
              </p>
            </div>

            <ContactForm
              campaign="result-week"
              title="Book a walkthrough"
              subtitle="Tell us about your school so we can tailor your walkthrough."
            />
          </div>
        </Container>
      </section>
    </>
  );
}
