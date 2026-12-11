"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle } from "lucide-react";
import { getPhoneHref, getWhatsAppHref, siteBrand } from "@/site";
import shared from "../supporting-pages.module.css";
import styles from "./contact-form.module.css";

export function ContactForm({ campaign }: { campaign?: string }) {
  const [status, setStatus] = useState<"idle" | "pending" | "success" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const successHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (status === "success") successHeading.current?.focus();
  }, [status]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status === "pending") return;

    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setStatus("pending");
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, campaign }),
      });
      const data = await response.json();

      if (response.ok && data.success === true) {
        setStatus("success");
        return;
      }
      setErrorMessage(typeof data.error === "string" ? data.error : "We couldn’t send your request. Try again or contact Melo below.");
    } catch {
      setErrorMessage("We couldn’t confirm your request was sent. Check your connection or contact Melo below.");
    }
    setStatus("error");
  };

  const phoneHref = getPhoneHref();
  const whatsappText = campaign
    ? "Hello Melo team, I'd like to request a result-week walkthrough."
    : "Hello Melo team, I'd like to request a demo for my school.";
  const whatsappLink = getWhatsAppHref(whatsappText);
  const emailLink = `mailto:${siteBrand.email}?subject=${encodeURIComponent("Melo demo request")}`;

  const sent = status === "success";
  const pending = status === "pending";

  return (
    <section id="request" aria-labelledby="contact-form-heading" className={`${shared.sheet} ${styles.request}`}>
      <header className={`${shared.sheetHeader} ${styles.header}`}>
        <p className={shared.sheetKicker}>{campaign ? "Walkthrough request" : "Demo request"}</p>
        <h2 id="contact-form-heading" ref={sent ? successHeading : undefined} tabIndex={sent ? -1 : undefined}>
          {sent ? "Request sent" : "Your school details"}
        </h2>
      </header>
      <div className={styles.body}>
        {sent ? (
          <p className="flex items-start gap-2 text-sm text-ui-fg-muted">
            <CheckCircle aria-hidden="true" className="h-5 w-5 shrink-0 text-status-success-fg" />
            The Melo team will contact you to arrange a time.
          </p>
        ) : (
          <>
            {status === "error" && (
              <p role="alert" className="mb-4 rounded-lg border border-dotted border-status-error-border bg-status-error-bg p-3 text-sm text-status-error-fg">
                {errorMessage}
              </p>
            )}
            <noscript>
              <p className="mb-4 text-sm text-ui-fg-muted">To request a walkthrough, contact Melo by WhatsApp, phone, or email below.</p>
            </noscript>
            <p role="status" className="sr-only">{pending ? "Sending your request." : ""}</p>
            <form className={styles.form} aria-labelledby="contact-form-heading" method="post" onSubmit={handleSubmit}>
              <fieldset disabled={pending} className={styles.fields}>
                <div hidden>
                  <label htmlFor="website-hp">Leave this field empty</label>
                  <input id="website-hp" name="website" tabIndex={-1} autoComplete="off" />
                </div>
                <label htmlFor="contact-name" className={styles.field}>
                  Your name
                  <input id="contact-name" name="name" autoComplete="name" required minLength={2} maxLength={100} />
                </label>
                <label htmlFor="contact-school" className={styles.field}>
                  School name
                  <input id="contact-school" name="school" autoComplete="organization" required minLength={2} maxLength={160} />
                </label>
                <label htmlFor="contact-email" className={styles.field}>
                  Email
                  <input id="contact-email" name="email" type="email" autoComplete="email" required maxLength={254} />
                </label>
                <label htmlFor="contact-phone" className={styles.field}>
                  Phone (optional)
                  <input id="contact-phone" name="phone" type="tel" autoComplete="tel" maxLength={40} />
                </label>
                <label htmlFor="contact-students" className={`${styles.field} ${styles.wide}`}>
                  Number of students (optional)
                  <select id="contact-students" name="students">
                    <option value="">Select a range</option>
                    <option value="1-100">1 – 100</option>
                    <option value="101-300">101 – 300</option>
                    <option value="301-800">301 – 800</option>
                    <option value="800+">801 or more</option>
                  </select>
                </label>
                <label htmlFor="contact-message" className={`${styles.field} ${styles.wide}`}>
                  What would you like to see? (optional)
                  <textarea id="contact-message" name="message" rows={3} maxLength={2000} />
                </label>
                <button type="submit" data-tone={campaign ? undefined : "lime"} className={`${shared.action} ${styles.submit} ${styles.wide}`}>
                  {pending ? "Sending request…" : "Send request"}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </fieldset>
            </form>
          </>
        )}
      </div>
      <aside className={styles.direct} aria-label="Direct contact">
        <p>Prefer to contact Melo directly?</p>
        <div>
          <a href={whatsappLink} target="_blank" rel="noopener noreferrer">WhatsApp</a>
          <a href={phoneHref}>{siteBrand.phone}</a>
          <a href={emailLink}>Email Melo</a>
        </div>
      </aside>
    </section>
  );
}
