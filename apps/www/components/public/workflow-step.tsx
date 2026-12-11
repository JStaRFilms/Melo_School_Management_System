import type { ReactNode } from "react";
import styles from "./supporting-pages.module.css";

export function WorkflowStep({
  number,
  role,
  title,
  detail,
  heading: Heading = "h3",
  children,
}: {
  number: string;
  role: string;
  title: string;
  detail: string;
  heading?: "h2" | "h3";
  children?: ReactNode;
}) {
  return (
    <li className={styles.step}>
      <p className={styles.stepMeta}>
        <span className={styles.stepNumber} aria-hidden="true">{number}</span>
        {role}
      </p>
      <Heading className={styles.stepTitle}>{title}</Heading>
      <p className={styles.stepDetail}>{detail}</p>
      {children}
    </li>
  );
}
