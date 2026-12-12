"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { mountInvoiceTimeline } from "./invoice-timeline";
import styles from "./invoice-story.module.css";

export function InvoiceMotion({ children, reading }: { children: ReactNode; reading: ReactNode }) {
  const story = useRef<HTMLElement>(null);

  useEffect(() => {
    const section = story.current;
    if (!section) return;
    const stop = mountInvoiceTimeline(section);
    const artwork = section.querySelector<HTMLImageElement>(`.${styles.laptop} img`);
    // Reveal the glass and hardware together. If the image fails, keep the story readable.
    const reveal = () => section.setAttribute("data-laptop-ready", "");
    if (artwork) void artwork.decode().then(reveal, reveal);
    return stop;
  }, []);

  return (
    <section ref={story} className={styles.story} aria-labelledby="payment-heading">
      <div className={styles.shot}>{children}</div>
      {reading}
    </section>
  );
}
