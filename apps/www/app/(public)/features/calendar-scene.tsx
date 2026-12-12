"use client";

import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { sample } from "../../../components/public/invoice-story/invoice-sample";
import shared from "./features.module.css";
import styles from "./calendar-scene.module.css";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weeks = [
  [-28, -29, -30, 1, 2, 3, 4],
  [5, 6, 7, 8, 9, 10, 11],
  [12, 13, 14, 15, 16, 17, 18],
  [19, 20, 21, 22, 23, 24, 25],
  [26, 27, 28, 29, 30, 31, -1],
];

export function CalendarScene() {
  const [moved, setMoved] = useState(false);
  const meetingDay = moved ? 29 : 27;

  return (
    <figure className={styles.stage}>
      <section className={styles.month} aria-labelledby="calendar-month" data-moved={moved || undefined}>
        <header className={styles.monthHead}>
          <div><p className={shared.micro}>{sample.school} · {sample.term}</p><h3 id="calendar-month">October <span>2026</span></h3></div>
          <CalendarDays size={23} aria-hidden="true" />
        </header>
        <table className={styles.grid} aria-label="October 2026 school events">
          <thead><tr>{weekdays.map((day) => <th key={day} scope="col">{day}</th>)}</tr></thead>
          <tbody>{weeks.map((week) => (
            <tr key={week[0]}>{week.map((day) => {
              const inAssessment = day >= 19 && day <= 23;
              return <td key={day} data-outside={day < 0 || undefined} data-range={inAssessment || undefined} data-meeting={day === meetingDay || undefined}>
                {Math.abs(day)}
                {day === 19 && <span className="sr-only">, Assessment Week starts</span>}
                {day === 23 && <span className="sr-only">, Assessment Week ends</span>}
                {day === meetingDay && <span className="sr-only">, Parent meetings</span>}
              </td>;
            })}</tr>
          ))}</tbody>
        </table>
        <div className={styles.band} aria-hidden="true"><strong>Assessment Week</strong><span>19–23 Oct</span></div>
        <div className={styles.meeting} aria-hidden="true">
          <svg width="36" height="32" viewBox="0 0 36 32" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M29.5 10c-1.6-5.3-7.5-6.7-15.1-5.4C6.5 6 3.2 11.6 4.1 17.2c1 6 6.7 10.1 13.8 9.5 8.6-.7 14.7-6.2 14.4-12.1-.2-4.1-3.1-6.5-6.3-7.3m2.5 17.6c3.1-1.6 4.6-4 5-6.5" /></svg>
          <span>Parent meetings</span>
        </div>
      </section>
      <section className={styles.edit} aria-labelledby="event-title">
        <p className={shared.micro}>{moved ? "School event" : "Edit event"}</p>
        <h3 id="event-title">Parent meetings</h3>
        <p className={styles.current} role="status">On the calendar: {moved ? "Thu 29" : "Tue 27"} Oct · All day</p>
        <div className={styles.demoControls}>
          {!moved && <dl className={styles.dates}><div><dt>Start date</dt><dd>29 Oct 2026</dd></div><div><dt>End date</dt><dd>29 Oct 2026</dd></div></dl>}
          <button type="button" className={styles.save} onClick={() => setMoved(!moved)}>{moved ? "Reset example" : "Save changes"}</button>
        </div>
      </section>
      <figcaption className={styles.caption}>Fictional example · Changes only affect this demo.</figcaption>
    </figure>
  );
}
