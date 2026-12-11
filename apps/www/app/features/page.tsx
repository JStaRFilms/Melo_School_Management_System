import type { Metadata } from "next";
import Link from "next/link";
import { buildPageMetadata } from "@/site";
import { sample } from "../../components/public/invoice-story/invoice-sample";
import shared from "../../components/public/supporting-pages.module.css";
import { WorkflowStep } from "../../components/public/workflow-step";
import styles from "./features.module.css";

export const metadata: Metadata = buildPageMetadata({
  title: "Features",
  description: "See how Melo helps your school issue term bills, send reports home and manage student records.",
  path: "/features",
});

const entries = [
  ["School fees", `${sample.total} billed to ${sample.learner}`],
  ["Results", "Naya’s Mathematics mark is missing"],
  ["School records", "Class roster and guardian contacts"],
];

export default function FeaturesPage() {
  return (
    <div className={shared.page}>
      <section id="features" className={styles.hero} aria-labelledby="features-title">
        <p className={shared.kicker}>Melo features</p>
        <h1 id="features-title" className={`${shared.title} ${styles.title}`}>
          Keep the school day <mark>on record.</mark>
        </h1>
        <p className={styles.intro}>
          Send out term bills, check a class broadsheet or look up a student’s guardian.
        </p>

        <figure className={`${shared.sheet} ${styles.register}`} aria-labelledby="register-title">
          <figcaption className={`${shared.sheetHeader} ${styles.cover}`}>
            <div>
              <p className={`${shared.sheetKicker} ${styles.coverKicker}`}>Class register</p>
              <p id="register-title" className={styles.className}>{sample.className}</p>
              <p className={styles.school}>{sample.school} · {sample.term}</p>
            </div>
            <svg width="76" height="64" viewBox="0 0 76 64" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
              <path d="M5 58h67M13 57V28L38 8l25 20v29M7 32 38 6l31 26M30 57V39h15v18M19 36h7v7h-7zm31 0h7v7h-7zM38 6V1m0 0 14 2-14 3" />
            </svg>
          </figcaption>
          <div className={styles.leaf}>
            <p className={`${shared.kicker} ${styles.filed}`}>
              <span>Monday morning</span>
              <span>Fictional example</span>
            </p>
            <dl>
              {entries.map(([job, entry]) => (
                <div key={job} className={styles.entry}>
                  <dt>{job}</dt>
                  <dd>{entry}</dd>
                </div>
              ))}
            </dl>
          </div>
        </figure>
      </section>

      <ol className={`${shared.steps} ${styles.jobs}`} aria-label="School jobs" role="list">
        <WorkflowStep number="01" role="Finance" heading="h2" title="Bill the class" detail="Issue term invoices and see which families still owe fees.">
          <Link className={shared.stepLink} href="/pricing">See how fee collection works</Link>
        </WorkflowStep>
        <WorkflowStep number="02" role="Academics" heading="h2" title="Send reports home" detail="Review class broadsheets and release reports when the marks are ready.">
          <Link className={shared.stepLink} href="/result-week">See the result-week workflow</Link>
        </WorkflowStep>
        <WorkflowStep number="03" role="Operations" heading="h2" title="Keep school records" detail="Review class rosters and keep student, guardian and staff records together." />
      </ol>
    </div>
  );
}
