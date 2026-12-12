import Image from "next/image";
import { BatteryFull, ChevronLeft, FileText, House, Signal, Wallet } from "lucide-react";
import { StatusBadge } from "@school/ui";
import { ButtonLink, Container, SectionLabel } from "@/site-ui";
import { sample } from "./invoice-story/invoice-sample";
import styles from "./results-story.module.css";

const subjects = [
  { name: "English", ca: 34, exam: 54 },
  { name: "Mathematics", ca: 32, exam: 50 },
  { name: "Basic Science", ca: 29, exam: 52 },
];

export function ResultsStory() {
  return (
    <section className={styles.story} aria-labelledby="results-story-title">
      <Container className={styles.inner}>
        <header className={styles.intro}>
          <SectionLabel>Results &amp; report cards</SectionLabel>
          <h3 id="results-story-title">Are the reports ready to <mark>go home?</mark></h3>
          <p>Follow one First Term report from the class roster to a parent’s phone.</p>
        </header>

        <div className={styles.scene}>
          <svg className={styles.route} viewBox="0 0 1200 330" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <path className={styles.road} d="M-24 252C132 315 230 280 333 190S518 71 620 157 830 317 952 221 1102 117 1224 90" />
            <path className={styles.trail} d="M-24 252C132 315 230 280 333 190S518 71 620 157 830 317 952 221 1102 117 1224 90" />
            <g className={styles.landmarks}>
              <path d="M29 208h109m-96 0v-44l40-36 41 36v44m-92-37 51-46 52 46m-50 37v-27h15v27m-43-48h13v13H56zm26-35V104l20 6-20 6" />
              <path d="M1065 249h104m-94 0v-51l39-33 42 33v51m-89-47 47-42 51 42m-50 47v-25h15v25m-41-48h13v13h-13zm74 10v38m-10-19 10-13 10 13" />
              <path d="M338 232v18m-9-9h18m431-103v18m-9-9h18m288-65v18m-9-9h18M186 284v14m-7-7h14m647-26v14m-7-7h14" />
            </g>
          </svg>
          <ol className={styles.steps}>
            <li className={styles.step}>
              <div className={styles.caption}>
                <p className={styles.role}><span aria-hidden="true">01</span> School</p>
                <h4>Find the missing mark</h4>
                <p>The principal sees that Naya’s First Term report is missing a Mathematics score.</p>
              </div>
              <div className={styles.illustration} aria-hidden="true">
                <div className={styles.roster}>
                  <div className={styles.deskBar}>{sample.school}</div>
                  <div className={styles.cropBody}>
                    <p className={styles.eyebrow}>Class roster</p>
                    <p className={styles.cropTitle}>{sample.className} · {sample.term}</p>
                    <div className={styles.record}><b>{sample.learner}</b><span>Maths <strong>—</strong></span></div>
                    <StatusBadge label="Needs attention" tone="warning" borderStyle="dashed" className={styles.status} />
                    <p className={styles.private}>1 subject missing</p>
                  </div>
                </div>
              </div>
            </li>

            <li className={styles.step}>
              <div className={styles.caption}>
                <p className={styles.role}><span aria-hidden="true">02</span> School</p>
                <h4>Check the report</h4>
                <p>Once the mark is in, the principal checks Naya’s 82 and her teacher’s comment, then certifies the report. It isn’t shared yet.</p>
              </div>
              <div className={styles.illustration} aria-hidden="true">
                <div className={styles.report}>
                  <header className={styles.reportHeader}>
                    <span className={styles.crest}>JS</span>
                    <div><p className={styles.eyebrow}>{sample.school}</p><p className={styles.cropTitle}>Student report card</p></div>
                  </header>
                  <div className={styles.reportDetails}><b>{sample.learner}</b><span>{sample.className} · {sample.term}</span></div>
                  <table className={styles.marks}>
                    <thead><tr><th>Subject</th><th>CA</th><th>Exam</th><th>Total</th></tr></thead>
                    <tbody>{subjects.map(({ name, ca, exam }) => (
                      <tr key={name}><th scope="row">{name}</th><td>{ca}</td><td>{exam}</td><td><b>{ca + exam}</b></td></tr>
                    ))}</tbody>
                  </table>
                  <p className={styles.remark}><b>Class teacher’s comment</b> Shows her working clearly.</p>
                  <div className={styles.certification}>
                    <StatusBadge label="Certified" tone="success" className={styles.status} />
                    <p className={styles.private}>Not yet shared with families</p>
                  </div>
                </div>
              </div>
            </li>

            <li className={styles.step}>
              <div className={styles.caption}>
                <p className={styles.role}><span aria-hidden="true">03</span> Parent</p>
                <h4>See the report at home</h4>
                <p>The school releases class results. Naya’s parent can now open her report in the Parent portal.</p>
              </div>
              <div className={styles.illustration} aria-hidden="true">
                <div className={styles.phone}>
                  <Image className={styles.hardware} src="/results-phone.webp" width={360} height={720} alt="" fetchPriority="low" unoptimized />
                  <div className={styles.glass}>
                    <div className={styles.systemBar}><span>9:41</span><span className={styles.camera} /><span><Signal /><BatteryFull /></span></div>
                    <div className={styles.portalBar}><ChevronLeft /><span><b>{sample.school}</b><small>Parent portal</small></span></div>
                    <div className={styles.phoneBody}>
                      <p className={styles.phoneTitle}>First Term report</p>
                      <div className={styles.learner}><span>NK</span><div><b>{sample.learner}</b><small>{sample.className} · 2026/27</small></div></div>
                      <table className={styles.marks}>
                        <thead><tr><th>Subject</th><th>Score</th></tr></thead>
                        <tbody>{subjects.map(({ name, ca, exam }) => (
                          <tr key={name}><th scope="row">{name}</th><td><b>{ca + exam}</b></td></tr>
                        ))}</tbody>
                      </table>
                      <p className={styles.phoneNote}><b>Teacher’s comment</b>Shows her working clearly.</p>
                    </div>
                    <div className={styles.phoneDock}><span><House />Overview</span><b><FileText />Results</b><span><Wallet />Fees</span></div>
                  </div>
                </div>
              </div>
            </li>
          </ol>
        </div>

        <section className={styles.demo} aria-labelledby="demo-heading">
          <div>
            <h4 id="demo-heading">Walk through it with us.</h4>
            <p>See how your team can manage fees and send reports home with Melo.</p>
          </div>
          <ButtonLink href="/contact" variant="highlight" className={styles.demoLink}>Request a demo</ButtonLink>
        </section>
      </Container>
    </section>
  );
}
