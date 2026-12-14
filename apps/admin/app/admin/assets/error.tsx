"use client";

import { useReportErrorBoundary } from "@school/observability/react";
export default function ErrorBoundary({ error, reset }: { error: Error; reset: () => void }) {
  useReportErrorBoundary(error, { app: "admin", boundary: "admin/assets" });
  return <div className="space-y-3 p-4"><p role="alert">Asset workspace unavailable or permission changed. No successful upload, purge or freed storage is claimed.</p><button className="rounded border border-ui-border px-3 py-2" onClick={reset}>Retry asset workspace</button></div>;
}
