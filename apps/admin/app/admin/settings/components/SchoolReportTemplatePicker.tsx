"use client";

import { listReportCardPdfTemplates, type ReportCardTemplateId } from "@school/shared";

interface SchoolReportTemplatePickerProps {
  value: ReportCardTemplateId;
  onChange: (templateId: ReportCardTemplateId) => void;
  primaryColor: string;
  accentColor: string;
  primaryContrast: string;
  accentContrast: string;
  disabled?: boolean;
}

export function SchoolReportTemplatePicker({
  value,
  onChange,
  primaryColor,
  accentColor,
  primaryContrast,
  accentContrast,
  disabled = false,
}: SchoolReportTemplatePickerProps) {
  const templates = listReportCardPdfTemplates();

  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="text-sm font-semibold text-slate-900">Report card PDF template</legend>
      <p className="text-sm text-slate-600">
        Choose the default A4 print layout for graded report cards. Your school colors apply to every template.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {templates.map((template) => {
          const selected = value === template.id;
          return (
            <label
              key={template.id}
              className={`block cursor-pointer rounded-xl border p-4 transition-all focus-within:ring-2 focus-within:ring-slate-500 ${
                selected
                  ? "border-slate-900 bg-slate-50/70 shadow-xs"
                  : "border-slate-200 bg-white hover:border-slate-300"
              } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
            >
              <input
                type="radio"
                name="reportCardTemplateId"
                value={template.id}
                checked={selected}
                disabled={disabled}
                onChange={() => onChange(template.id)}
                className="sr-only"
              />
              <TemplateThumbnail
                templateId={template.id}
                primaryColor={primaryColor}
                accentColor={accentColor}
                primaryContrast={primaryContrast}
                accentContrast={accentContrast}
              />
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-900">{template.name}</span>
                {selected && (
                  <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                    Selected
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{template.description}</p>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function TemplateThumbnail({
  templateId,
  primaryColor,
  accentColor,
  primaryContrast,
  accentContrast,
}: {
  templateId: ReportCardTemplateId;
  primaryColor: string;
  accentColor: string;
  primaryContrast: string;
  accentContrast: string;
}) {
  if (templateId === "modern") {
    return (
      <div aria-hidden="true" className="overflow-hidden rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex h-1 w-full overflow-hidden rounded-full">
          <div className="w-4/5" style={{ backgroundColor: primaryColor }} />
          <div className="w-1/5" style={{ backgroundColor: accentColor }} />
        </div>
        <div className="mt-2.5 flex items-start justify-between gap-2 border-b border-slate-200 pb-2">
          <div className="flex items-start gap-2">
            <div className="h-6 w-6 rounded border border-slate-200 bg-slate-50" />
            <div className="space-y-1">
              <div className="h-2 w-20 rounded" style={{ backgroundColor: primaryColor }} />
              <div
                className="inline-flex rounded-full px-1.5 py-0.5 text-[6px] font-bold uppercase tracking-wider"
                style={{ backgroundColor: accentColor, color: accentContrast }}
              >
                Report Card
              </div>
            </div>
          </div>
          <div className="h-7 w-7 rounded border border-slate-200 bg-slate-50" />
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1 rounded bg-slate-50 p-1.5">
          <div className="h-2 rounded bg-slate-200" />
          <div className="h-2 rounded bg-slate-200" />
          <div className="h-2 rounded bg-slate-200" />
        </div>
        <div className="mt-2 space-y-1.5">
          <div className="h-0.5 w-14 rounded" style={{ backgroundColor: accentColor }} />
          <div className="h-1.5 w-full rounded bg-slate-100" />
          <div className="h-1.5 w-full rounded bg-slate-100" />
          <div className="h-1.5 w-4/5 rounded bg-slate-100" />
        </div>
        <div className="mt-2.5 border-l-2 pl-2" style={{ borderColor: accentColor }}>
          <div className="h-1.5 w-16 rounded bg-slate-200" />
        </div>
      </div>
    );
  }

  return (
    <div aria-hidden="true" className="overflow-hidden rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2 border-b pb-2" style={{ borderColor: accentColor }}>
        <div className="h-6 w-6 border bg-slate-50" style={{ borderColor: primaryColor }} />
        <div className="flex flex-col items-center gap-1">
          <div className="h-2 w-20 rounded bg-slate-800" />
          <div
            className="rounded px-2 py-0.5 text-[6px] font-bold uppercase tracking-wider"
            style={{ backgroundColor: primaryColor, color: primaryContrast }}
          >
            Student Report Card
          </div>
        </div>
        <div className="h-6 w-6 border bg-slate-50" style={{ borderColor: primaryColor }} />
      </div>
      <div className="mt-2 grid grid-cols-2 border border-slate-200">
        <div className="h-2.5 border-b border-r border-slate-200 bg-slate-50" />
        <div className="h-2.5 border-b border-slate-200" />
        <div className="h-2.5 border-r border-slate-200 bg-slate-50" />
        <div className="h-2.5" />
      </div>
      <div className="mt-2 h-2.5 w-full" style={{ backgroundColor: primaryColor }} />
      <div className="border-x border-b border-slate-200">
        <div className="h-2 border-b border-slate-200 bg-slate-100" />
        <div className="h-2 border-b border-slate-200" />
        <div className="h-2" />
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-2 pt-1">
        <div className="border-t border-slate-400" />
        <div className="border-t border-slate-400" />
        <div className="border-t border-slate-400" />
      </div>
    </div>
  );
}
