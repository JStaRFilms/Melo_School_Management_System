import React from "react";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "../report-authority";
import type { ReportCardSheetData } from "./ReportCardSheet";

export function ReportCardSignatures({ report }: { report: ReportCardSheetData }) {
  const slots = [
    { label: "Class teacher signature / date", url: report.classTeacherSignatureUrl, name: "Class teacher signature" },
    { label: `${report.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE} signature`, url: report.headTeacherSignatureUrl },
    { label: "School stamp", url: report.schoolStampUrl },
  ];
  if (!slots.some(slot => slot.url)) return null;

  const issuedDate = report.certifiedAt == null ? null : new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(report.certifiedAt);
  return (
    <section aria-label="Report card signatures" className="break-inside-avoid px-3 py-4 text-sm">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 print:grid-cols-3">
        {slots.map(({ label, url, name }, index) => <figure key={label} className="m-0 min-w-0">
          <div className="flex h-12 items-center">
            {url && <img src={url} alt={name ?? label} className="max-h-full w-36 max-w-full object-contain object-left dark:bg-[var(--melo-cream)]" />}
          </div>
          <figcaption className="border-t border-ui-border pt-1 font-semibold">{label}</figcaption>
          {index === 0 && issuedDate && <p className="mt-0.5 text-xs">Issued: {issuedDate}</p>}
        </figure>)}
      </div>
    </section>
  );
}
