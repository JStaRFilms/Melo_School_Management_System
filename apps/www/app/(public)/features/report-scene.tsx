import Image from "next/image";
import { BatteryFull, ChevronLeft, FileText, House, Signal, Wallet } from "lucide-react";
import { StatusBadge } from "@school/ui";
import { sample } from "../../../components/public/invoice-story/invoice-sample";
import styles from "./report-scene.module.css";

const subjects = [
  { name: "English", ca: 34, exam: 54 },
  { name: "Mathematics", ca: 32, exam: 50 },
  { name: "Basic Science", ca: 29, exam: 52 },
];

const marks = [
  { name: sample.learner, scores: [82, 88, 81] },
  { name: "Tobi Akin", scores: [76, 80, 84] },
  { name: "Zainab Danladi", scores: [89, 86, 93] },
  { name: "Chidi Eze", scores: [72, 77, 79] },
];

function Broadsheet() {
  return (
    <div className={styles.broadsheet}>
      <header className={styles.office}><span>{sample.school}</span><span>School office</span></header>
      <div className={styles.recordBody}>
        <p className={styles.micro}>Class broadsheet</p>
        <p className={styles.recordTitle}>{sample.className}</p>
        <p>{sample.term} · Marks out of 100</p>
        <table className={styles.marks} aria-label="Primary 4 broadsheet">
          <thead><tr><th scope="col">Learner</th><th scope="col"><abbr title="Mathematics">Maths</abbr></th><th scope="col">English</th><th scope="col">Science</th></tr></thead>
          <tbody>{marks.map(({ name, scores }) => (
            <tr key={name}><th scope="row">{name}</th>{scores.map((score, i) => <td key={i}>{name === sample.learner && i === 0 ? <mark>{score}</mark> : score}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

function SubjectMarks({ compact = false }: { compact?: boolean }) {
  return (
    <table className={styles.marks} aria-label={compact ? "Released subject marks" : "Certified subject marks"}>
      <thead><tr><th scope="col">Subject</th>{!compact && <><th scope="col"><abbr title="Continuous assessment">CA</abbr></th><th scope="col">Exam</th></>}<th scope="col">{compact ? "Score" : "Total"}</th></tr></thead>
      <tbody>{subjects.map(({ name, ca, exam }) => (
        <tr key={name}><th scope="row">{name}</th>{!compact && <><td>{ca}</td><td>{exam}</td></>}<td><b>{name === "Mathematics" ? <mark>{ca + exam}</mark> : ca + exam}</b></td></tr>
      ))}</tbody>
    </table>
  );
}

function CertifiedReport() {
  return (
    <div className={styles.report}>
      <header className={styles.reportHead}>
        <svg viewBox="0 0 49 56" width="40" height="46" aria-hidden="true"><path fill="var(--melo-forest)" d="M24.5 0 48 7v19c0 12-9 22-23.5 29C10 48 1 38 1 26V7Z"/><path fill="none" stroke="var(--melo-lime)" strokeWidth="1.6" d="M24.5 5 43 11v15c0 10-7 18-18.5 24C13 44 6 36 6 26V11Zm-9 15h18v13h-18zm9 0v13m-8 0-3 3h22l-3-3"/></svg>
        <div><p className={styles.micro}>{sample.school}</p><p className={styles.recordTitle}>Student report card</p></div>
      </header>
      <p className={styles.learner}><b>{sample.learner}</b><span>{sample.className} · {sample.term}</span></p>
      <SubjectMarks />
      <p className={styles.remark}><b>Class teacher’s comment</b>Shows her working clearly.</p>
      <div className={styles.certification}><StatusBadge label="Certified" tone="success" /><p>Private · not released</p></div>
    </div>
  );
}

function ParentReport() {
  return (
    <div className={styles.phone}>
      <Image src="/results-phone.webp" alt="" width={360} height={720} unoptimized fetchPriority="low" />
      <div className={styles.glass}>
        <div className={styles.system} aria-hidden="true"><b>9:41</b><span /><div><Signal /><BatteryFull /></div></div>
        <div className={styles.portal}><ChevronLeft aria-hidden="true" /><div><b>{sample.school}</b><small>Parent portal</small></div></div>
        <div className={styles.phoneBody}>
          <StatusBadge label="Released" tone="success" className={styles.released} />
          <p className={styles.recordTitle}>First Term report</p>
          <p className={styles.phoneLearner}><b>{sample.learner}</b><small>{sample.className} · 2026/27</small></p>
          <SubjectMarks compact />
          <p className={styles.remark}><b>Teacher’s comment</b>Shows her working clearly.</p>
        </div>
        <div className={styles.dock} aria-hidden="true"><span><House />Home</span><strong><FileText />Results</strong><span><Wallet />Fees</span></div>
      </div>
    </div>
  );
}

export function ReportScene() {
  return (
    <figure className={styles.scene}>
      <ol className={styles.beats} role="list">
        <li className={styles.beat}>
          <div className={styles.art}><div><p className={styles.label}>In the class broadsheet</p><Broadsheet /></div></div>
          <div className={styles.copy}><h3>Enter and check marks</h3><p>Teachers enter scores. The school checks for missing marks in the broadsheet.</p></div>
        </li>
        <li className={styles.beat}>
          <div className={styles.art}><div><p className={styles.label}>Before release · School copy</p><CertifiedReport /></div></div>
          <div className={styles.copy}><h3>Review and certify</h3><p>An authorised reviewer checks and certifies the report. It isn’t visible to families yet.</p></div>
        </li>
        <li className={styles.beat}>
          <div className={styles.art}><div><p className={styles.label}>After release · Parent view</p><ParentReport /></div></div>
          <div className={styles.copy}><h3>Release to families</h3><p>Once the school releases class results, families can open the report where the Family Portal is enabled.</p></div>
        </li>
      </ol>
      <svg className={styles.trace} viewBox="0 0 1120 430" preserveAspectRatio="none" fill="none" aria-hidden="true">
        <path strokeDasharray="1 8" d="M373 237c42-1 48-47 91-50m313 43c22 12 63 25 94-31" />
        <path d="m454 181 10 6-10 5m406 8 11-2 2 11" />
      </svg>
      <figcaption className={styles.note}>Fictional example · {sample.school}</figcaption>
    </figure>
  );
}
