"use client";

import { GlobalErrorFallback } from "@school/observability/react";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <GlobalErrorFallback error={error} reset={reset} app="platform" boundary="global" />
      </body>
    </html>
  );
}
