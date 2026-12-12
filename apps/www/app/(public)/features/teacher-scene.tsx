import { ArrowRight, Check, ClipboardList, School } from "lucide-react";
import { sample } from "../../../components/public/invoice-story/invoice-sample";
import shared from "./features.module.css";
import styles from "./teacher-scene.module.css";

const classes = ["Primary 3", sample.className, "Primary 5"];
const subjects = ["Maths", "English", "Science"];
const learners = [
  { name: sample.learner, ca: 32, exam: 50 },
  { name: "Tobi Akin", ca: 31, exam: 45 },
  { name: "Zainab Danladi", ca: 35, exam: 54 },
  { name: "Chidi Eze", ca: 28, exam: 44 },
];

export function TeacherScene() {
  return (
    <figure className={styles.stage}>
      <section className={styles.office} aria-labelledby="teacher-office">
        <p className={`${shared.micro} ${styles.label}`}><School size={16} aria-hidden="true" /> School office</p>
        <h3 id="teacher-office">Teaching assignments</h3>
        <table className={styles.matrix} aria-label="Class and subject assignments">
          <thead><tr><th scope="col">Class</th>{subjects.map((subject) => <th key={subject} scope="col">{subject}</th>)}</tr></thead>
          <tbody>{classes.map((name) => (
            <tr key={name}><th scope="row">{name}</th>{subjects.map((subject) => (
              name === sample.className && subject === "Maths"
                ? <td key={subject} className={styles.assignment}><Check size={16} aria-hidden="true" /><span className="sr-only">Assigned to Ms. Imani Bello</span></td>
                : <td key={subject}>·</td>
            ))}</tr>
          ))}</tbody>
        </table>
        <div className={styles.assigned}>
          <p className={shared.micro}>Assigned teacher</p><strong>Ms. Imani Bello</strong><p>{sample.className} · Mathematics</p>
        </div>
      </section>
      <ArrowRight className={styles.arrow} size={44} strokeWidth={1.6} aria-hidden="true" />
      <section className={styles.workspace} aria-labelledby="teacher-workspace">
        <header className={styles.toolbar}>
          <p className={`${shared.micro} ${styles.label}`}><ClipboardList size={16} aria-hidden="true" /> Teacher workspace</p>
          <h3 id="teacher-workspace">Exam score entry</h3><p>Ms. Imani Bello</p>
          <div className={styles.filters}><span>{sample.term}</span><b>{sample.className}</b><b>Mathematics</b></div>
        </header>
        <div className={styles.scores}>
          <table aria-label="Example Primary 4 Mathematics score entry">
            <thead><tr><th scope="col">Learner</th><th scope="col"><abbr title="Continuous assessment">CA</abbr> <small>/40</small></th><th scope="col">Exam <small>/60</small></th><th scope="col">Total</th></tr></thead>
            <tbody>{learners.map(({ name, ca, exam }) => (
              <tr key={name}><th scope="row">{name}</th><td><span>{ca}</span></td><td><span className={name === sample.learner ? styles.active : undefined}>{exam}</span></td><td><b>{ca + exam}</b></td></tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      <figcaption className={styles.caption}>Fictional example · {sample.school}</figcaption>
    </figure>
  );
}
