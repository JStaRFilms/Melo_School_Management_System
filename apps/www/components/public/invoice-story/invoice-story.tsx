import { InvoiceMotion } from "./invoice-motion";
import { ParentShot } from "./parent-shot";
import { SchoolShot } from "./school-shot";
import { sample } from "./invoice-sample";
import styles from "./invoice-story.module.css";

export function InvoiceStory() {
  return (
    <InvoiceMotion reading={
      <section className={styles["still-story"]} aria-label="Read the payment story">
        <ol>
          <li><b>Set the fees.</b> {sample.className} tuition of {sample.tuition} plus {sample.materials} for learning materials totals {sample.total} per learner.</li>
          <li><b>Issue the invoices.</b> For {sample.term}, the school issues invoices to eligible {sample.className} learners. {sample.learner} owes {sample.total} on {sample.reference}.</li>
          <li><b>Pay and confirm.</b> Naya’s family pays the same bill in the portal. Once the payment is confirmed and applied, the school sees <strong>Paid · {sample.zero} due</strong> on Naya’s row.</li>
        </ol>
      </section>
    }>
      <header className={styles.intro}>
        <p>School management simplified</p>
        <h1 id="payment-heading">Has this <span className={styles["headline-payoff"]}>family{" "}<span>paid?</span></span></h1>
        <p>Follow one school bill from the bursar’s desk to a parent’s phone.</p>
        <p className={styles.hint} aria-hidden="true"><span>↓</span> Scroll to follow the bill</p>
      </header>
      <p className={`${styles["sr-only"]} ${styles["motion-summary"]}`}>
        In this example, {sample.school} sets tuition and materials at {sample.total} per learner for {sample.className} and issues {sample.term} invoices.
        {" "}{sample.learner}’s family pays {sample.total}. After confirmation and application, the school sees {sample.zero} due on invoice {sample.reference}. No real payment is made.
      </p>
      <SchoolShot />
      <ParentShot />
      <svg className={styles.trace} aria-hidden="true" focusable="false">
        <defs>
          <mask id="invoice-trace-mask" maskUnits="userSpaceOnUse" width="100%" height="100%">
            <path data-field="trace-reveal" pathLength="1" fill="none" stroke="white" strokeWidth="12" />
          </mask>
        </defs>
        <g mask="url(#invoice-trace-mask)"><path className={styles["trace-shadow"]} fill="none" /><path className={styles["trace-dots"]} fill="none" /></g>
      </svg>
      <div className={styles.gesture} aria-hidden="true">
        <span />
        <svg width="23" height="27" viewBox="0 0 23 27" fill="none">
          <path d="M3 2 20 17l-8 .4-3 7L3 2Z" fill="var(--melo-cream)" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      </div>
      <p className={styles.chapter} aria-hidden="true">Set the fees</p>
    </InvoiceMotion>
  );
}
