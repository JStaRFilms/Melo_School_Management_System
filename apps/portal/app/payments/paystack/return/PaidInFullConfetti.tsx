"use client";

import { useEffect, useState } from "react";
import styles from "./paid-in-full.module.css";

export function PaidInFullConfetti({ paymentId }: { paymentId: string }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    // If the browser cannot coordinate across tabs, keep the text and skip the animation.
    if (!navigator.locks) return;
    let cancelled = false;
    const key = `melo:portal:paid-in-full:${paymentId}`;
    void navigator.locks.request(key, () => {
      if (cancelled || localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setVisible(true);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [paymentId]);

  return visible ? <div aria-hidden="true" data-testid="paid-in-full-confetti" className={styles.burst} onAnimationEnd={event => {
    if (event.target === event.currentTarget) setVisible(false);
  }}>
    <i /><i /><i /><i /><i /><i />
  </div> : null;
}
