"use client";

import { useEffect } from "react";
import { reportClientError } from "./client";
import { createDeduplicator, type ObservabilityApp } from "./core";
import { safeCorrelationId } from "./privacy";

type BoundaryError = Error & { digest?: string };
interface BoundaryContext { app: ObservabilityApp; boundary: string }

const reportedErrors = new WeakSet<BoundaryError>();
const reportedDigests = createDeduplicator();

export function useReportErrorBoundary(error: BoundaryError, { app, boundary }: BoundaryContext): void {
  useEffect(() => {
    if (reportedErrors.has(error)) return;
    reportedErrors.add(error);
    const digest = safeCorrelationId(error.digest);
    if (digest && reportedDigests.isDuplicate(`${app}:${digest}`)) return;
    void reportClientError(error, { app, boundary, handled: true }).catch(() => {
      // The fallback must still work when reporting fails.
    });
  }, [app, boundary, error]);
}

export function GlobalErrorFallback({ error, reset, app, boundary }: BoundaryContext & {
  error: BoundaryError;
  reset: () => void;
}) {
  useReportErrorBoundary(error, { app, boundary });
  return (
    <main
      role="alert"
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "2rem",
        fontFamily: "system-ui, -apple-system, sans-serif",
        backgroundColor: "#f8fafc",
        color: "#0f172a",
      }}
    >
      <section style={{ maxWidth: "28rem", textAlign: "center" }}>
        <h1 style={{ fontSize: "1.25rem", fontWeight: 600, marginBottom: "0.75rem" }}>Something went wrong</h1>
        <p style={{ fontSize: "0.9375rem", color: "#475569", marginBottom: "1.25rem" }}>
          Try again. If the problem continues, contact support.
        </p>
        <button
          type="button"
          onClick={reset}
          style={{
            padding: "0.625rem 1.25rem",
            borderRadius: "0.5rem",
            border: "1px solid #cbd5e1",
            backgroundColor: "#ffffff",
            color: "#0f172a",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Retry
        </button>
      </section>
    </main>
  );
}
