"use client";

import { memo, useMemo } from "react";
import {
  CheckCircle2,
  Eye,
  ShieldCheck,
  GraduationCap,
  Calendar,
  Clock,
  FileText
} from "lucide-react";
import type { BundleDraft, BundleSectionDraft, ScaleTemplateRecord } from "../types";

interface BundleLiveCanvasProps {
  draft: BundleDraft;
  scaleTemplates: ScaleTemplateRecord[];
}

export const BundleLiveCanvas = memo(function BundleLiveCanvas({
  draft,
  scaleTemplates,
}: BundleLiveCanvasProps) {
  const scaleMap = useMemo(() => {
    const map: Record<string, ScaleTemplateRecord> = {};
    for (const scale of scaleTemplates) {
      map[scale._id] = scale;
    }
    return map;
  }, [scaleTemplates]);

  const totalFields = draft.sections.reduce((acc, s) => acc + s.fields.length, 0);

  return (
    <div className="w-full bg-ui-surface-subtle p-4 sm:p-6 rounded-2xl border border-ui-border">
      {/* Visual Canvas simulating physical printed sheet */}
      <div className="mx-auto max-w-[620px] bg-ui-surface rounded-xl shadow-lg shadow-black/5 border border-ui-border p-6 sm:p-8 space-y-6 text-ui-fg transition-all font-sans">
        {/* Mock Report Card Header */}
        <div className="border-b-2 border-ui-accent-fg pb-4 space-y-2 text-center">
          <div className="inline-flex items-center justify-center p-2 rounded-xl bg-ui-accent text-ui-accent-contrast mb-1 shadow-sm">
            <GraduationCap className="w-5 h-5" />
          </div>
          <h3 className="text-xs font-black uppercase tracking-widest text-ui-fg">
            Official Termly Student Report Card
          </h3>
          <p className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-wider">
            Primary Academic & Non-Academic Assessment
          </p>

          {/* Sample Student Details Banner */}
          <div className="grid grid-cols-3 gap-2 bg-ui-surface-subtle p-2.5 rounded-lg text-left text-[10px] border border-ui-border font-medium text-ui-fg-muted mt-3">
            <div>
              <span className="text-ui-fg-muted block text-[9px] uppercase font-bold tracking-wider">Student:</span>
              <span className="font-bold text-ui-fg">Favour Adebayo</span>
            </div>
            <div>
              <span className="text-ui-fg-muted block text-[9px] uppercase font-bold tracking-wider">Class:</span>
              <span className="font-bold text-ui-fg">Primary 4B</span>
            </div>
            <div>
              <span className="text-ui-fg-muted block text-[9px] uppercase font-bold tracking-wider">Academic Term:</span>
              <span className="font-bold text-ui-fg">First Term</span>
            </div>
          </div>
        </div>

        {/* Dynamic Bundle Title Block */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-black uppercase tracking-wider text-ui-fg">
              {draft.name.trim() || "Untitled Add-on Bundle"}
            </h4>
            <span className="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded bg-ui-surface-subtle text-ui-fg-muted">
              Add-on
            </span>
          </div>
          {draft.description.trim() && (
            <p className="text-[11px] text-ui-fg-muted italic">
              {draft.description.trim()}
            </p>
          )}
        </div>

        {/* Dynamic Sections on the Sheet */}
        {draft.sections.length === 0 || totalFields === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-center rounded-xl border-2 border-dashed border-ui-border bg-ui-surface-subtle space-y-2 p-4">
            <FileText className="w-6 h-6 text-ui-fg-muted" />
            <p className="text-xs font-bold text-ui-fg">No Traits or Fields Added</p>
            <p className="text-[11px] text-ui-fg-muted max-w-[240px]">
              Add traits on the left or select a template to see the live sheet update.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {draft.sections.map((section, sIdx) => (
              <CanvasSection
                key={section.key}
                section={section}
                sectionIndex={sIdx}
                scaleMap={scaleMap}
              />
            ))}
          </div>
        )}

        {/* Sheet Footer */}
        <div className="border-t border-ui-border pt-3 flex items-center justify-between text-[9px] font-bold text-ui-fg-muted uppercase tracking-widest">
          <span className="flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-status-success-fg" />
            Report Card Output
          </span>
          <span>Melo Portal</span>
        </div>
      </div>
    </div>
  );
});

interface CanvasSectionProps {
  section: BundleSectionDraft;
  sectionIndex: number;
  scaleMap: Record<string, ScaleTemplateRecord>;
}

const CanvasSection = memo(function CanvasSection({
  section,
  sectionIndex,
  scaleMap,
}: CanvasSectionProps) {
  const printableFields = section.fields.filter((f) => f.printable);
  const internalFields = section.fields.filter((f) => !f.printable);

  const scaleFields = printableFields.filter((f) => f.type === "scale");
  const otherPrintableFields = printableFields.filter((f) => f.type !== "scale");

  const firstScaleField = scaleFields[0];
  const activeScale = firstScaleField?.scaleTemplateId ? scaleMap[firstScaleField.scaleTemplateId] : null;
  const scaleOptions = activeScale?.options ?? [
    { id: "5", label: "Excellent", shortLabel: "5", order: 0 },
    { id: "4", label: "Good", shortLabel: "4", order: 1 },
    { id: "3", label: "Fair", shortLabel: "3", order: 2 },
    { id: "2", label: "Poor", shortLabel: "2", order: 3 },
    { id: "1", label: "Very Poor", shortLabel: "1", order: 4 },
  ];

  return (
    <div className="space-y-2.5">
      {/* Section Header */}
      <div className="flex items-center justify-between border-b border-ui-border pb-1">
        <h5 className="text-[10px] font-black uppercase tracking-wider text-ui-fg flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-ui-accent" />
          {section.label.trim() || `Section ${sectionIndex + 1}`}
        </h5>
        <span className="text-[8px] font-black uppercase tracking-widest text-ui-fg-muted">
          {printableFields.length} Printed {internalFields.length > 0 && `• ${internalFields.length} Internal`}
        </span>
      </div>

      {/* Scale Ratings Matrix */}
      {scaleFields.length > 0 && (
        <div className="rounded-xl border border-ui-border overflow-hidden bg-ui-surface shadow-xs">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-ui-surface-subtle border-b border-ui-border text-[9px] font-black uppercase tracking-wider text-ui-fg-muted">
                <th className="p-2 text-left">Trait / Characteristic</th>
                {scaleOptions.map((opt, optIdx) => (
                  <th key={opt.id ?? `opt-${optIdx}`} className="p-1.5 text-center w-8" title={opt.label}>
                    <span className="block font-black text-ui-fg">{opt.shortLabel || opt.label}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border font-medium text-ui-fg text-[11px]">
              {scaleFields.map((field, fIdx) => {
                const mockCheckedIndex = fIdx % scaleOptions.length === 0 ? 0 : (fIdx % 2);
                return (
                  <tr key={field.key} className="hover:bg-ui-surface-subtle transition-colors">
                    <td className="p-2 font-bold text-ui-fg truncate max-w-[160px]">
                      {field.label.trim() || "Untitled Trait"}
                    </td>
                    {scaleOptions.map((opt, optIdx) => {
                      const isChecked = optIdx === mockCheckedIndex;
                      return (
                        <td key={opt.id ?? `cell-${optIdx}`} className="p-1.5 text-center">
                          <div className="flex items-center justify-center">
                            {isChecked ? (
                              <div className="w-3.5 h-3.5 rounded-full bg-ui-accent text-ui-accent-contrast flex items-center justify-center shadow-xs">
                                <CheckCircle2 className="w-2.5 h-2.5" />
                              </div>
                            ) : (
                              <div className="w-3 h-3 rounded-full border border-ui-border" />
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Narrative & Metric Fields */}
      {otherPrintableFields.length > 0 && (
        <div className="grid gap-2">
          {otherPrintableFields.map((field) => (
            <div
              key={field.key}
              className="rounded-lg border border-ui-border bg-ui-surface-subtle p-2.5 space-y-1"
            >
              <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-ui-fg-muted">
                <span>{field.label.trim() || "Custom Field"}</span>
                {field.source === "system_term" && (
                  <span className="flex items-center gap-1 text-ui-fg-muted">
                    <Calendar className="w-2.5 h-2.5" /> Term
                  </span>
                )}
                {field.source === "system_attendance" && (
                  <span className="flex items-center gap-1 text-ui-fg-muted">
                    <Clock className="w-2.5 h-2.5" /> Attendance
                  </span>
                )}
              </div>

              {field.type === "text" && (
                <div className="text-[11px] font-semibold text-ui-fg bg-ui-surface p-2 rounded border border-ui-border italic">
                  {field.source === "system_term"
                    ? "28 Dec 2026 (Next Term Resumption)"
                    : "“A calm, obedient, and hardworking pupil. Keep up the good work.”"}
                </div>
              )}

              {field.type === "number" && (
                <div className="text-xs font-black text-ui-fg bg-ui-surface px-2.5 py-1.5 rounded border border-ui-border flex items-center justify-between">
                  <span>62 / 65</span>
                  <span className="text-[9px] font-bold text-ui-fg-muted uppercase tracking-widest">Days Recorded</span>
                </div>
              )}

              {field.type === "boolean" && (
                <div className="text-[11px] font-bold text-status-success-fg bg-status-success-bg px-2.5 py-1.5 rounded border border-status-success-border flex items-center gap-1.5">
                  <CheckCircle2 className="w-3 h-3 text-status-success-fg" />
                  <span>Yes (Completed)</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Internal-only badge */}
      {internalFields.length > 0 && (
        <div className="rounded-md bg-status-warning-bg border border-status-warning-border p-2 flex items-center justify-between text-[9px]">
          <div className="flex items-center gap-1.5">
            <Eye className="w-3 h-3 text-status-warning-fg" />
            <span className="font-bold text-status-warning-fg">
              {internalFields.length} Internal {internalFields.length === 1 ? "Field" : "Fields"}:
            </span>
            <span className="font-medium text-status-warning-fg truncate max-w-[120px]">
              {internalFields.map(f => f.label || "Untitled").join(", ")}
            </span>
          </div>
          <span className="font-bold uppercase tracking-wider text-status-warning-fg">Hidden</span>
        </div>
      )}
    </div>
  );
});
