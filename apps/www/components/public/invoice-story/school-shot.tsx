import Image from "next/image";
import { sample } from "./invoice-sample";
import styles from "./invoice-story.module.css";

export function SchoolShot() {
  return (
    <div className={styles.laptop} aria-hidden="true">
      <Image className={styles.hardware} src="/invoice-story/laptop.webp" width={1586} height={992} alt="" loading="eager" fetchPriority="high" unoptimized />
      <div className={styles.screen}>
        <aside><strong><i>JS</i> {sample.school}</strong><span>Home</span><b>Finance</b><span>Academics</span><span>People</span><span>Admissions</span><span>Operations</span></aside>
        <div className={styles.workspace}>
          <header className={styles["workspace-head"]}>
            <p>Finance <span>›</span> Billing &amp; Invoices</p>
            <h2>Billing &amp; Invoices</h2>
          </header>
          <div className={styles.tabs}><span>Overview</span><b className={styles["invoices-tab"]}>Invoices</b><span>Payments</span><b className={styles["plans-tab"]}>Fee plans</b></div>
          <div className={styles.plan}>
            <header className={styles["plan-head"]}><div><h3>New fee plan</h3><p>Primary school fees</p></div></header>
            <div className={styles["class-field"]}>
              <b>Target class</b>
              <div className={styles["select-wrap"]}>
                <div className={styles.select}><span data-field="class-value">{sample.className}</span><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg></div>
                <div className={styles.options} hidden><span>Primary 3</span><strong>{sample.className}</strong><span>Primary 5</span></div>
              </div>
            </div>
            <div className={styles["fee-items"]}>
              <h4>Fee breakdown</h4>
              <div className={styles.line + " " + styles.tuition}><b>Tuition</b><div className={styles.money}><span>₦</span><span className={styles.digits}>{sample.tuition.slice(1)}</span></div></div>
              <div className={styles.line}><span>Learning materials</span><b>{sample.materials}</b></div>
            </div>
            <div className={styles.total}><span>Total per learner</span><b className={styles["total-value"]}>{sample.total}</b></div>
            <div className={styles["plan-action"]}><span className={styles.action}>Create fee plan</span></div>
          </div>
          <div className={styles.issue + " " + styles.panel}>
            <header className={styles["plan-head"]}><div><h3>Bulk invoice a class</h3><p>Includes every eligible learner in {sample.className}.</p></div></header>
            <dl className={styles["issue-grid"]}><div><dt>Fee plan</dt><dd>Primary school fees</dd></div><div><dt>Class</dt><dd>{sample.className}</dd></div><div><dt>Session</dt><dd>2026/27</dd></div><div><dt>Term</dt><dd>{sample.term}</dd></div></dl>
            <div className={styles["plan-action"]}><span className={styles.action}>Issue invoices for {sample.className}</span></div>
          </div>
          <div className={styles.records + " " + styles.panel}>
            <header className={styles["plan-head"]}><div><h3>Recent invoices</h3><p>{sample.className} · {sample.term}</p></div></header>
            <div className={styles["invoice-row"]}><div><b>{sample.learner}</b><small>{sample.reference}</small></div><div className={styles["row-reading"]}><strong className={styles["row-status"]}>Issued</strong><b className={styles["row-balance"]}>{`${sample.total} due`}</b></div><span className={styles["row-chevron"]}>›</span></div>
            <div className={styles["school-details"]}>
              <header><h4>Invoice details</h4><p>{sample.reference} · {sample.learner}</p></header>
              <dl><div><dt>Tuition</dt><dd>{sample.tuition}</dd></div><div><dt>Learning materials</dt><dd>{sample.materials}</dd></div><div className={styles["school-due"]}><dt>Balance due</dt><dd>{sample.total}</dd></div></dl>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
