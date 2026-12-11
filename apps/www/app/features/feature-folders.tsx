"use client";

import { useEffect, useRef, type FocusEvent, type ReactNode } from "react";
import styles from "./features.module.css";

export function FeatureFolders({ children }: { children: ReactNode }) {
  const stack = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = stack.current;
    if (!root || !window.ResizeObserver) return;

    // Keep the entire folder readable before it rests, even at desktop zoom.
    const panels = root.querySelectorAll<HTMLElement>("[data-folder]");
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target instanceof HTMLElement) {
          entry.target.style.setProperty("--folder-height", `${entry.target.offsetHeight}px`);
        }
      }
      root.dataset.stackReady = "";
    });
    panels.forEach((panel) => observer.observe(panel));
    return () => observer.disconnect();
  }, []);

  function revealFocus({ target, currentTarget }: FocusEvent<HTMLDivElement>) {
    const panel = target.closest<HTMLElement>("[data-folder]");
    if (!panel || !target.matches(":focus-visible")) return;
    const style = getComputedStyle(panel);
    if (style.position !== "sticky") return;

    const bounds = target.getBoundingClientRect();
    const top = currentTarget.getBoundingClientRect().top + window.scrollY;
    if (target.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2))) return;

    // A folder underneath the current one can still receive keyboard focus.
    let offset = top;
    for (const child of currentTarget.children) {
      if (child === panel) break;
      offset += child.getBoundingClientRect().height;
    }
    const header = Number.parseFloat(style.scrollMarginTop);
    const ownTop = bounds.top - panel.getBoundingClientRect().top;
    const beforeOverlap = offset - Number.parseFloat(style.top);
    window.scrollTo({ top: Math.min(beforeOverlap, offset + ownTop - header - 12), behavior: "instant" });
  }

  return <div ref={stack} className={styles.folders} onFocusCapture={revealFocus}>{children}</div>;
}
