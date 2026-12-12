"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState } from "react";
import { ArrowDownRight, ArrowLeft } from "lucide-react";
import { sample } from "../../../components/public/invoice-story/invoice-sample";
import styles from "./student-roster.module.css";
import shared from "./features.module.css";

const learners = [
  { name: sample.learner, portrait: "naya" },
  { name: "Tobi Akin", portrait: "tobi" },
  { name: "Zainab Danladi", portrait: "zainab" },
  { name: "Chidi Eze", portrait: "chidi" },
];

function Portrait({ portrait }: { portrait: string }) {
  return <Image src={`/feature-portraits/${portrait}.svg`} alt="" width={140} height={140} unoptimized />;
}

export function StudentRoster() {
  const [selected, setSelected] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    if (selected) backButton.current?.focus();
    else openButton.current?.focus();
  }, [selected]);

  function showProfile() {
    restoreFocus.current = true;
    setSelected(true);
  }

  return (
    <figure className={styles.stage}>
      <header className={styles.stageHead}>
        <div>
          <p className={styles.school}>{sample.school}</p>
          {selected ? <button ref={backButton} type="button" className={styles.back} onClick={() => setSelected(false)}><ArrowLeft size={16} aria-hidden="true" /> Back to {sample.className}</button> : <h3>{sample.className}</h3>}
        </div>
        <p className={shared.micro}>Class roster · {sample.term}</p>
      </header>
      <div className={selected ? styles.selected : undefined}>
        <ul className={styles.roster} role="list" aria-label={`${sample.className} students`}>
          {learners.map(({ name, portrait }, i) => (
            <li key={name}>
              {i === 0 && !selected ? (
                <>
                  <button ref={openButton} type="button" className={`${styles.student} ${styles.open}`} onClick={showProfile}>
                    <span className={styles.portrait}><Portrait portrait={portrait} /></span>
                    <strong>{name}</strong><small>Open profile <ArrowDownRight size={13} aria-hidden="true" /></small>
                  </button>
                  <div className={`${styles.student} ${styles.staticNaya}`}><span className={styles.portrait}><Portrait portrait={portrait} /></span><strong>{name}</strong></div>
                </>
              ) : (
                <div className={styles.student} data-selected={i === 0 || undefined}>
                  <span className={styles.portrait}><Portrait portrait={portrait} /></span>
                  <strong>{name}</strong>{i === 0 && <small>Selected</small>}
                </div>
              )}
            </li>
          ))}
        </ul>
        {selected && (
          <section className={styles.profile} aria-labelledby="selected-learner">
            <span className={`${styles.portrait} ${styles.largePortrait}`}><Portrait portrait="naya" /></span>
            <div>
              <p className={`${shared.micro} ${styles.school}`}>Student profile</p>
              <h3 id="selected-learner">{sample.learner}</h3>
              <p className={styles.scope}>{sample.className} · Admission no. JS-024</p>
              <div className={styles.details}>
                <p className={styles.guardian}><span className={shared.micro}>Primary guardian</span><strong>Amara Kuro</strong><small>Mother</small></p>
                <p className={styles.status}><b>Active</b><span>Enrolment</span></p>
              </div>
            </div>
          </section>
        )}
      </div>
      <figcaption className={styles.caption}>Fictional example · No contact numbers shown</figcaption>
    </figure>
  );
}
