"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import { workspaceInputClass } from "@school/ui";

export function useReportType() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const releaseKind = params.get("releaseKind") === "midterm_ca" ? "midterm_ca" : "full_term";
  const setReleaseKind = (kind: ReportReleaseKind) => {
    const next = new URLSearchParams(params.toString());
    next.set("releaseKind", kind);
    next.delete("view");
    next.delete("preview");
    router.replace(`${pathname}?${next}`, { scroll: false });
  };
  return { releaseKind, setReleaseKind } as const;
}

export function ReportTypeSelect({ inToolbar = false }: { inToolbar?: boolean }) {
  const { releaseKind, setReleaseKind } = useReportType();
  return <label className={`rc-no-print block min-w-0 space-y-1 text-xs font-bold ${inToolbar ? "text-ui-fg" : "max-w-xs text-ui-fg-muted"}`}>
    Report type
    <select className={`${workspaceInputClass} ${inToolbar ? "text-xs" : ""}`} value={releaseKind} onChange={event => setReleaseKind(event.target.value === "midterm_ca" ? "midterm_ca" : "full_term")}>
      <option value="full_term">Full-Term Report Card</option>
      <option value="midterm_ca">Midterm / CA Report</option>
    </select>
  </label>;
}
