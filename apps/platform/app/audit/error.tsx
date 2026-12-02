"use client";
import Link from "next/link";
import { useReportErrorBoundary } from "@school/observability/react";

export default function AuditError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportErrorBoundary(error, { app: "platform", boundary: "audit" });
  return (
    <main className="space-y-4 p-6">
      <h1 className="text-xl font-semibold">Audit access unavailable</h1>
      <p role="alert">
        Your authorized scope may have changed, or the request could not
        complete. No operational support access is inferred.
      </p>
      <button className="rounded-lg border px-4 py-2" onClick={reset}>
        Retry
      </button>
      <Link className="ml-4 underline" href="/schools">
        Return to schools
      </Link>
    </main>
  );
}
