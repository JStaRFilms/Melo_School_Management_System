"use client";

import { useReportErrorBoundary } from "@school/observability/react";
export default function TransferError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "academic/students/transfers" });
  return (
    <section role="alert" className="space-y-3 p-4">
      <h1>Transfers unavailable</h1>
      <p>
        Access may have changed, the requested record may be invalid, or the
        connection failed. No transfer is performed by opening this page.
      </p>
      <button className="rounded border p-2" onClick={reset}>
        Retry
      </button>
    </section>
  );
}
