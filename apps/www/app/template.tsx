import type { ReactNode } from "react";
import styles from "./route-transition.module.css";

// Next remounts the template on a route change, but keeps the masthead and footer.
export default function PublicPageTemplate({ children }: { children: ReactNode }) {
  return <div className={styles.page}>{children}</div>;
}
