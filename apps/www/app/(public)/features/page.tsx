import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { buildPageMetadata } from "@/site";
import { ButtonLink } from "@/site-ui";
import { sample } from "../../../components/public/invoice-story/invoice-sample";
import shared from "../../../components/public/supporting-pages.module.css";
import { CalendarScene } from "./calendar-scene";
import { FeatureFolders } from "./feature-folders";
import { ReportScene } from "./report-scene";
import { StudentRoster } from "./student-roster";
import { TeacherScene } from "./teacher-scene";
import styles from "./features.module.css";

export const metadata: Metadata = buildPageMetadata({
  title: "Features",
  description: "See how Melo helps your school send reports home, keep student records, assign teachers and plan the term.",
  path: "/features",
});

const entries = [
  ["School fees", `${sample.total} billed to ${sample.learner}`],
  ["Results", "Naya’s Mathematics mark is missing"],
  ["School records", "Class roster and guardian contacts"],
];

const chapters = [
  { id: "reports", topic: "Results", title: "Send reports home", question: "Which reports are ready for families, and which marks still need attention?" },
  { id: "records", topic: "Student records", title: "Find the right family record", question: "Who should the school call about a student?" },
  { id: "teachers", topic: "Teachers", title: "Put a teacher on the class list", question: "Who teaches Primary 4 Mathematics, and where do they enter marks?" },
  { id: "calendar", topic: "Academic calendar", title: "Set the dates for the term", question: "When does the next term start, and which dates should the school plan around?" },
] as const;

function Chapter({ index, children }: { index: 0 | 1 | 2 | 3; children: ReactNode }) {
  const { id, topic, title, question } = chapters[index];
  return (
    <section id={id} className={styles.chapter} data-folder data-tone={id === "reports" || id === "calendar" ? "forest" : "cream"} aria-labelledby={`${id}-title`}>
      <div className={`${shared.page} ${styles.tabRow}`}>
        <p className={styles.tab}><span>{String(index + 1).padStart(2, "0")}</span>{topic}</p>
      </div>
      <div className={styles.folderBody}>
        <div className={shared.page}>
          <header className={styles.chapterIntro}>
            <h2 id={`${id}-title`}>{title}</h2><p>{question}</p>
          </header>
          <div className={styles.chapterContent}>{children}</div>
        </div>
      </div>
    </section>
  );
}

function Details({ items }: { items: ReadonlyArray<readonly [string, string]> }) {
  return <dl className={styles.details}>{items.map(([name, detail]) => <div key={name}><dt>{name}</dt><dd>{detail}</dd></div>)}</dl>;
}

export default function FeaturesPage() {
  return (
    <div className={styles.page}>
      <section id="features" className={`${shared.page} ${styles.hero}`} aria-labelledby="features-title">
        <p className={shared.kicker}>Melo features</p>
        <h1 id="features-title" className={`${shared.title} ${styles.title}`}>
          Keep the school day <mark>on record.</mark>
        </h1>
        <p className={styles.intro}>
          Send reports home, look up a student’s guardian and keep track of the work behind each school day.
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

      <nav className={`${shared.page} ${styles.index}`} aria-label="On this page">
        <span className={styles.micro}>On this page</span>
        {chapters.map(({ id, topic }) => <a key={id} href={`#${id}`}>{topic}</a>)}
        <a href="#more">More features</a>
      </nav>

      <FeatureFolders>
        <Chapter index={0}>
          <ReportScene />
          <Link className={styles.chapterLink} href="/result-week">See the Result Week walkthrough <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </Chapter>
        <Chapter index={1}>
          <StudentRoster />
          <Details items={[
            ["Start with the class", "Find the student in the class roster and verify their admission number."],
            ["Link the right guardian", "Add a contact or link an existing parent or guardian when enrolling the student."],
            ["Keep records current", "Review class and enrolment details before making a correction. Contact details are for authorised staff."],
          ]} />
        </Chapter>
        <Chapter index={2}>
          <TeacherScene />
          <Details items={[
            ["Invite the teacher", "Create a staff record and invite the teacher to sign in."],
            ["Set the teaching assignment", "Assign the teacher to a class and subject. Teachers enter marks for the work they’re assigned."],
            ["Change assignments when staff move on", "Reassign active class or subject links before archiving a teacher’s record."],
          ]} />
        </Chapter>
        <Chapter index={3}>
          <CalendarScene />
          <Details items={[
            ["Set sessions and terms", "Define the school year and its terms so enrolments and results use the right period."],
            ["Add school events", "Log events such as assessment week and parent meetings. Update the date when plans change."],
          ]} />
        </Chapter>
      </FeatureFolders>

      <section id="more" className={`${shared.page} ${styles.more}`} aria-labelledby="more-title">
        <h2 id="more-title">More Melo features</h2>
        <div>
          <Details items={[
            ["Branch transfers", "Authorised staff can start a transfer. The receiving branch checks the destination class and admission number before accepting."],
            ["Admissions preview", "Schools with online admissions enabled can review applications and check documents. Seat limits and waitlists require a separate preview setting."],
            ["Optional billing", "Schools with Billing enabled can issue class invoices. Families can view bills where the Family Portal is enabled. Term and class views are in the separate Collections preview."],
          ]} />
          <Link className={styles.chapterLink} href="/pricing">See pricing <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </div>
      </section>

      <section className={styles.close} aria-labelledby="features-demo">
        <div className={shared.page}>
          <div><p className={styles.micro}>School walkthrough</p><h2 id="features-demo">What would you like to see in Melo?</h2></div>
          <ButtonLink href="/contact" variant="highlight">Request a demo</ButtonLink>
        </div>
      </section>
    </div>
  );
}
