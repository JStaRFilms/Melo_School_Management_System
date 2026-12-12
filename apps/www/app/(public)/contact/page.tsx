import type { Metadata } from "next";
import { buildPageMetadata } from "@/site";
import { ContactForm } from "../../../components/public/contact/contact-form";
import shared from "../../../components/public/supporting-pages.module.css";
import styles from "./contact.module.css";

export const metadata: Metadata = buildPageMetadata({
  title: "Request a demo",
  description: "Request a walkthrough of school fees, parent payments and clearance in Melo.",
  path: "/contact",
});

const walkthroughTopics = [
  "Set fee plans and approve bills",
  "See how parents check bills and pay",
  "Check clearance or review reports",
];

export default function ContactPage() {
  return (
    <div className={`${shared.page} ${styles.contact}`}>
      <section className={styles.overview} aria-labelledby="contact-title">
        <p className={shared.kicker}>Contact Melo</p>
        <h1 id="contact-title" className={`${shared.title} ${styles.title}`}>Request a Melo demo.</h1>
        <p className={shared.intro}>
          See how your school can set term fees, check confirmed payments and send reports home.
        </p>
      </section>

      <div className={styles.form}>
        <ContactForm />
      </div>

      <section className={styles.next} aria-labelledby="contact-next-title">
        <h2 id="contact-next-title" className={styles.nextTitle}>What happens next?</h2>
        <p>
          The Melo team will contact you to arrange a time. Tell us which part of the school day you’d like to see in the demo.
        </p>
        <ul className={styles.topics} aria-label="Demo topics" role="list">
          {walkthroughTopics.map((topic) => <li key={topic}>{topic}</li>)}
        </ul>
      </section>
    </div>
  );
}
