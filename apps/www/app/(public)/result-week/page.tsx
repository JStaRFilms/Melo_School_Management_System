import type { Metadata } from "next";
import { StatusBadge } from "@school/ui";
import { ButtonLink } from "@/site-ui";
import { buildPageMetadata } from "@/site";
import { ContactForm } from "../../../components/public/contact/contact-form";
import { sample } from "../../../components/public/invoice-story/invoice-sample";
import shared from "../../../components/public/supporting-pages.module.css";
import { WorkflowStep } from "../../../components/public/workflow-step";
import styles from "./result-week.module.css";

export const metadata: Metadata = buildPageMetadata({
  title: "Result Week Workflows",
  description: "See how teachers enter marks and schools check, certify and release reports to families.",
  path: "/result-week",
});

const subjects = [
  { name: "English", ca: 34, exam: 54 },
  { name: "Mathematics", ca: 32, exam: 50 },
  { name: "Basic Science", ca: 29, exam: 52 },
];

function SampleReport() {
  return (
    <figure className={shared.sheet} aria-labelledby="sample-report-title">
      <figcaption className={`${shared.sheetHeader} ${styles.reportHead}`}>
        <p className={shared.sheetKicker}>{sample.school} · Sample report</p>
        <p id="sample-report-title" className={styles.reportTitle}>{sample.term} report card</p>
      </figcaption>
      <div className={styles.reportBody}>
        <p className={styles.learner}>
          <strong>{sample.learner}</strong>
          <small>{sample.className}</small>
        </p>
        <table className={styles.marks} aria-label="Sample subject marks">
          <thead>
            <tr>
              <th scope="col">Subject</th>
              <th scope="col"><abbr title="Continuous assessment">CA</abbr></th>
              <th scope="col">Exam</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {subjects.map(({ name, ca, exam }) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{ca}</td>
                <td>{exam}</td>
                <td><strong>{ca + exam}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={styles.comment}>
          <strong>Teacher’s comment</strong>
          <span>Shows her working clearly.</span>
        </p>
        <div className={styles.certification}>
          <StatusBadge label="Certified" tone="success" borderStyle="solid" className={styles.certifiedBadge} />
          <small>Not yet shared with families</small>
        </div>
      </div>
    </figure>
  );
}

export default function ResultWeekPage() {
  return (
    <div className={shared.page}>
      <section className={styles.hero} aria-labelledby="result-week-title">
        <div>
          <p className={shared.kicker}>Result Week</p>
          <h1 id="result-week-title" className={`${shared.title} ${styles.title}`}>From class marks to <mark>report cards.</mark></h1>
          <p className={shared.intro}>
            Teachers enter scores. The principal checks and certifies reports before the school releases them to families.
          </p>
          <ButtonLink href="#book-walkthrough" className={`${shared.action} ${styles.walkthroughLink}`}>
            Book a walkthrough
          </ButtonLink>
        </div>
        <SampleReport />
      </section>

      <section className={styles.workflow} aria-labelledby="report-workflow-title">
        <p className={shared.kicker}>One report, three steps</p>
        <h2 id="report-workflow-title" className={shared.sectionTitle}>Follow Naya’s report.</h2>
        <ol className={shared.steps} role="list">
          <WorkflowStep number="01" role="Teacher" title="Enter the marks" detail="Naya’s teacher adds the missing Mathematics score. Melo checks that CA and exam marks are within the school’s limits." />
          <WorkflowStep number="02" role="Principal" title="Check and certify" detail="The principal reads the marks and teacher’s comment, then certifies the report. It stays private." />
          <WorkflowStep number="03" role="School and family" title="Release to families" detail="The school releases the class results. Naya’s parent can now open her report in the Parent portal." />
        </ol>
      </section>

      <section id="book-walkthrough" className={styles.request} aria-labelledby="walkthrough-title">
        <header>
          <p className={shared.kicker}>Result Week walkthrough</p>
          <h2 id="walkthrough-title" className={shared.sectionTitle}>Walk through your school’s result week.</h2>
          <p className={shared.intro}>
            Leave your details. The Melo team will get in touch to arrange a look at score entry, grading rules and report card previews.
          </p>
        </header>
        <ContactForm campaign="result-week" />
      </section>
    </div>
  );
}
