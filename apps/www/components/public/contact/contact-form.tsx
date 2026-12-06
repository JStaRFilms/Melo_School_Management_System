"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle } from "lucide-react";
import { siteBrand } from "@/site";

interface ContactFormProps {
  campaign?: string;
  title?: string;
  subtitle?: string;
}

const fieldClass = "mt-1.5 w-full rounded-lg border border-ui-border bg-ui-bg px-3 py-2.5 text-sm text-ui-fg";
const labelClass = "block text-sm font-medium";

export function ContactForm({
  campaign,
  title = "Your school details",
  subtitle = "We’ll use these details to get in touch about your demo.",
}: ContactFormProps) {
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

  const phone = siteBrand.phone.replace(/\s+/g, "");
  const whatsappText = campaign
    ? "Hello Melo team, I'd like to request a result-week walkthrough."
    : "Hello Melo team, I'd like to request a demo for my school.";
  const whatsappLink = `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(whatsappText)}`;
  const emailLink = `mailto:${siteBrand.email}?subject=${encodeURIComponent("Melo demo request")}`;

  return (
    <div className="rounded-2xl border border-ui-border bg-ui-surface p-5 text-ui-fg sm:p-8">
      {status === "success" ? (
        <>
          <CheckCircle aria-hidden="true" className="mb-3 h-7 w-7 text-status-success-fg" />
          <h2 ref={successHeading} tabIndex={-1} className="text-3xl">Request sent</h2>
          <p className="mt-2 text-sm text-ui-fg-muted">The Melo team will contact you to arrange a time.</p>
        </>
      ) : (
        <>
          <h2 id="contact-form-heading" className="text-3xl">{title}</h2>
          <p className="mt-2 text-sm text-ui-fg-muted">{subtitle}</p>
          {status === "error" && (
            <p role="alert" className="mt-4 rounded-lg border border-dotted border-status-error-border bg-status-error-bg p-3 text-sm text-status-error-fg">
              {errorMessage}
            </p>
          )}
          <p role="status" className="sr-only">{status === "pending" ? "Sending your request." : ""}</p>
          <form aria-labelledby="contact-form-heading" className="mt-6" onSubmit={handleSubmit}>
            <fieldset disabled={status === "pending"} className="space-y-4">
              <div hidden>
                <label htmlFor="website-hp">Leave this field empty</label>
                <input id="website-hp" name="website" tabIndex={-1} autoComplete="off" />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="contact-name" className={labelClass}>Your name</label>
                  <input id="contact-name" name="name" autoComplete="name" required minLength={2} maxLength={100} className={fieldClass} />
                </div>
                <div>
                  <label htmlFor="contact-school" className={labelClass}>School name</label>
                  <input id="contact-school" name="school" autoComplete="organization" required minLength={2} maxLength={160} className={fieldClass} />
                </div>
                <div>
                  <label htmlFor="contact-email" className={labelClass}>Email</label>
                  <input id="contact-email" name="email" type="email" autoComplete="email" required maxLength={254} className={fieldClass} />
                </div>
                <div>
                  <label htmlFor="contact-phone" className={labelClass}>Phone (optional)</label>
                  <input id="contact-phone" name="phone" type="tel" autoComplete="tel" maxLength={40} className={fieldClass} />
                </div>
              </div>
              <div>
                <label htmlFor="contact-students" className={labelClass}>Number of students (optional)</label>
                <select id="contact-students" name="students" className={fieldClass}>
                  <option value="">Select a range</option>
                  <option value="1-100">1 – 100</option>
                  <option value="101-300">101 – 300</option>
                  <option value="301-800">301 – 800</option>
                  <option value="800+">801 or more</option>
                </select>
              </div>
              <div>
                <label htmlFor="contact-message" className={labelClass}>What would you like to see? (optional)</label>
                <textarea id="contact-message" name="message" rows={3} maxLength={2000} className={fieldClass} />
              </div>
              <button type="submit" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-ui-accent px-5 py-3 text-sm font-semibold text-ui-accent-contrast hover:brightness-90 disabled:opacity-70">
                {status === "pending" ? "Sending request…" : "Send request"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </fieldset>
          </form>
        </>
      )}
      <div className="mt-5 border-t border-ui-border pt-4 text-sm">
        <p className="text-ui-fg-muted">Prefer to contact Melo directly?</p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 font-semibold underline underline-offset-4">
          <a href={whatsappLink} target="_blank" rel="noopener noreferrer">WhatsApp</a>
          <a href={`tel:${phone}`}>{siteBrand.phone}</a>
          <a href={emailLink}>Email Melo</a>
        </div>
      </div>
    </div>
  );
}
