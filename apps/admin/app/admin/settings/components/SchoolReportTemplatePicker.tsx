"use client";

import { listReportCardPdfTemplates, type ReportCardTemplateId } from "@school/shared/report-card-pdf";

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
      <legend className="text-sm font-semibold text-ui-fg">Report card PDF template</legend>
      <p className="text-sm text-ui-fg-muted">
        Choose the default A4 print layout for graded report cards. Your school colors apply to every template.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {templates.map((template) => {
          const selected = value === template.id;
          return (
            <label
              key={template.id}
              className={`block cursor-pointer rounded-xl border p-4 transition-all focus-within:ring-2 focus-within:ring-ui-accent-fg ${
                selected
                  ? "border-ui-accent-fg bg-ui-surface-subtle shadow-xs"
                  : "border-ui-border bg-ui-surface hover:border-ui-border"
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
                <span className="text-sm font-bold text-ui-fg">{template.name}</span>
                {selected && (
                  <span className="rounded-full bg-ui-accent px-2 py-0.5 text-[11px] font-semibold text-ui-accent-contrast">
                    Selected
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ui-fg-muted">{template.description}</p>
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
      <div aria-hidden="true" className="overflow-hidden rounded-lg border border-ui-border bg-ui-surface p-3">
        <div className="flex h-1 w-full overflow-hidden rounded-full">
          <div className="w-4/5" style={{ backgroundColor: primaryColor }} />
          <div className="w-1/5" style={{ backgroundColor: accentColor }} />
        </div>
        <div className="mt-2.5 flex items-start justify-between gap-2 border-b border-ui-border pb-2">
          <div className="flex items-start gap-2">
            <div className="h-6 w-6 rounded border border-ui-border bg-ui-surface-subtle" />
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
          <div className="h-7 w-7 rounded border border-ui-border bg-ui-surface-subtle" />
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1 rounded bg-ui-surface-subtle p-1.5">
          <div className="h-2 rounded bg-ui-surface-subtle" />
          <div className="h-2 rounded bg-ui-surface-subtle" />
          <div className="h-2 rounded bg-ui-surface-subtle" />
        </div>
        <div className="mt-2 space-y-1.5">
          <div className="h-0.5 w-14 rounded" style={{ backgroundColor: accentColor }} />
          <div className="h-1.5 w-full rounded bg-ui-surface-subtle" />
          <div className="h-1.5 w-full rounded bg-ui-surface-subtle" />
          <div className="h-1.5 w-4/5 rounded bg-ui-surface-subtle" />
        </div>
        <div className="mt-2.5 border-l-2 pl-2" style={{ borderColor: accentColor }}>
          <div className="h-1.5 w-16 rounded bg-ui-surface-subtle" />
        </div>
      </div>
    );
  }

  return (
    <div aria-hidden="true" className="overflow-hidden rounded-lg border border-ui-border bg-ui-surface p-3">
      <div className="flex items-center justify-between gap-2 border-b border-ui-border pb-2" style={{ borderColor: accentColor }}>
        <div className="h-6 w-6 border border-ui-border bg-ui-surface-subtle" style={{ borderColor: primaryColor }} />
        <div className="flex flex-col items-center gap-1">
          <div className="h-2 w-20 rounded bg-ui-surface-subtle" />
          <div
            className="rounded px-2 py-0.5 text-[6px] font-bold uppercase tracking-wider"
            style={{ backgroundColor: primaryColor, color: primaryContrast }}
          >
            Student Report Card
          </div>
        </div>
        <div className="h-6 w-6 border border-ui-border bg-ui-surface-subtle" style={{ borderColor: primaryColor }} />
      </div>
      <div className="mt-2 grid grid-cols-2 border border-ui-border">
        <div className="h-2.5 border-b border-r border-ui-border bg-ui-surface-subtle" />
        <div className="h-2.5 border-b border-ui-border" />
        <div className="h-2.5 border-r border-ui-border bg-ui-surface-subtle" />
        <div className="h-2.5" />
      </div>
      <div className="mt-2 h-2.5 w-full" style={{ backgroundColor: primaryColor }} />
      <div className="border-x border-b border-ui-border">
        <div className="h-2 border-b border-ui-border bg-ui-surface-subtle" />
        <div className="h-2 border-b border-ui-border" />
        <div className="h-2" />
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-2 pt-1">
        <div className="border-t border-ui-accent-fg" />
        <div className="border-t border-ui-accent-fg" />
        <div className="border-t border-ui-accent-fg" />
      </div>
    </div>
  );
}
