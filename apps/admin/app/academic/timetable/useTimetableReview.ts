"use client";

import { useRef, useState } from "react";
import { ConvexError } from "convex/values";

type Review<Input, Impact> = { input: Input; impact: Impact; key: string };

/** Confirmation uses the reviewed intent and an idempotency key even if a response is lost. */
export function useTimetableReview<Input, Impact extends { conflicts: readonly string[] }, Result>({
  preview, save, sameImpact, onSaved, confirmationError = "The change wasn’t confirmed. Check the timetable before trying again.",
}: {
  preview: (input: Input) => Promise<Impact>;
  save: (input: Input, key: string, impact: Impact) => Promise<Result>;
  sameImpact?: (reviewed: Impact, latest: Impact) => boolean;
  onSaved: (input: Input, result: Result) => void;
  confirmationError?: string;
}) {
  const [review, setReview] = useState<Review<Input, Impact>>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<string>();
  const inFlight = useRef(false);
  function reset() { setReview(undefined); setIssue(undefined); }
  async function run(action: () => Promise<void>, fallback: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setIssue(undefined);
    try { await action(); }
    catch (error) { setIssue(error instanceof ConvexError && typeof error.data === "string" ? error.data : fallback); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function prepare(input: Input) {
    return run(async () => {
      setReview(undefined);
      setReview({ input, impact: await preview(input), key: crypto.randomUUID() });
    }, "Couldn’t check this change. Try again.");
  }
  function confirm() {
    if (!review || review.impact.conflicts.length) return;
    return run(async () => {
      if (sameImpact) {
        const latest = await preview(review.input);
        if (latest.conflicts.length || !sameImpact(review.impact, latest)) {
          setReview(undefined);
          setIssue("The timetable changed. Review the latest details before confirming.");
          return;
        }
      }
      const result = await save(review.input, review.key, review.impact);
      setReview(undefined);
      onSaved(review.input, result);
    }, confirmationError);
  }
  return { review, busy, issue, prepare, confirm, reset };
}
