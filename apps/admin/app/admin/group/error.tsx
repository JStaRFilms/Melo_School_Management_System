"use client";

import { useReportErrorBoundary } from "@school/observability/react";

import Link from "next/link";
export default function GroupError({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "admin/group" });
  return (
    <main className="space-y-4 py-6">
      <h1 className="text-xl font-semibold">Group access unavailable</h1>
      <p role="alert">
        This directory requires active canonical ownership. Your access may have
        changed, or the request could not complete.
      </p>
      <button onClick={reset} className="rounded-lg border border-ui-border px-4 py-2">
        Retry
      </button>
      <Link href="/admin" className="ml-4 underline">
        Administration
      </Link>
    </main>
  );
}
