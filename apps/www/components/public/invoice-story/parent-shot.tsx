import Image from "next/image";
import { FileText, House, Wallet } from "lucide-react";
import { sample } from "./invoice-sample";
import styles from "./invoice-story.module.css";

export function ParentShot() {
  return (
    <div className={styles.phone} aria-hidden="true">
      <picture>
        <source media="(width > 600px)" srcSet="/invoice-story/phone.webp" />
        <Image className={styles.hardware} src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" width={887} height={1774} alt="" loading="eager" unoptimized />
      </picture>
      <div className={styles["phone-screen"]}>
        <header className={styles["app-bar"]}>
          <div className={styles["app-brand"]}><span>JS</span><div><b>{sample.school}</b><small className={styles["parent-label"]}>Parent portal</small></div></div><span className={styles["app-avatar"]}>NK</span>
        </header>
        <div className={styles["app-page"] + " " + styles.fees}>
          <div className={styles["app-page-head"]}><h3>Fees &amp; payments</h3><p>{sample.learner} · {sample.className}</p></div>
          <div className={styles["app-summary"]}><span>Total outstanding</span><strong>{sample.total}</strong></div>
          <div className={styles["app-subhead"]}><b>Invoices</b><span>{sample.term}</span></div>
          <div className={styles["app-row"]}><div><b>Primary school fees</b><small>{sample.reference}</small></div><div><b>{sample.total}</b><small>Due <span>›</span></small></div></div>
        </div>
        <div className={styles["app-page"] + " " + styles.detail}>
          <div className={styles["app-page-head"]}><p className={styles["app-back"]}>‹ Fees &amp; payments</p><h3>Primary school fees</h3><p>{sample.term} · {sample.reference}</p></div>
          <div className={styles["app-summary"]}><span>Balance due</span><strong>{sample.total}</strong></div>
          <dl className={styles["app-lines"]}><div><dt>Tuition</dt><dd>{sample.tuition}</dd></div><div><dt>Learning materials</dt><dd>{sample.materials}</dd></div></dl>
        </div>
        <div className={styles["app-page"] + " " + styles.checkout}>
          <div className={styles["app-page-head"]}><p className={styles["app-back"]}>‹ Invoice</p><h3>Review payment</h3></div>
          <div className={styles["app-summary"]}><span>Payment amount</span><strong>{sample.total}</strong></div>
          <dl className={styles["app-lines"]}><div><dt>For</dt><dd>{sample.learner}</dd></div><div><dt>Invoice</dt><dd>{sample.reference}</dd></div></dl>
        </div>
        <div className={styles["app-page"] + " " + styles.result}>
          <div className={styles["app-page-head"]}>
            <div className={styles["verification-progress"]}>
              <svg width="66" height="66" viewBox="0 0 66 66"><circle className={styles["ring-track"]} cx="33" cy="33" r="29"/><circle className={styles["ring-fill"]} cx="33" cy="33" r="29" pathLength="100"/></svg>
              <b className={styles["progress-number"]}>0%</b><span className={styles["progress-done"]}>✓</span>
            </div>
            <h3 data-field="payment-status">Confirming your payment…</h3><p data-field="payment-message">Checking the payment before updating the invoice.</p>
          </div>
          <div className={styles["app-summary"]}><span>Payment amount</span><strong>{sample.total}</strong></div>
          <dl className={styles["app-lines"]}><div><dt>For</dt><dd>{sample.learner}</dd></div><div><dt>Invoice</dt><dd>{sample.reference}</dd></div></dl>
        </div>
        <footer className={styles["app-footer"]}>
          <span className={styles["app-cta"] + " " + styles["open-checkout"]}>Pay {sample.total} now</span><span className={styles["app-cta"] + " " + styles["confirm-checkout"]}>Confirm payment</span>
          <div className={styles["app-nav"]}>
            <span><House />Overview</span>
            <span><FileText />Results</span>
            <strong><Wallet />Fees</strong>
          </div>
        </footer>
        <div className={styles["arrival-wave"]}></div>
        <div className={styles["arrival-contact"]}></div>
      </div>
    </div>
  );
}
