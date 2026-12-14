"use client";

import { Monitor, Layout } from "lucide-react";
import { AdminSurface } from "@/components/ui/AdminSurface";
import type { BundleDraft, BundleFieldDraft, ScaleTemplateRecord } from "../types";
import { getBundlePreviewValue, getSectionInternalFields, getSectionPrintableFields } from "../utils";

interface BundlePreviewProps {
  draft: BundleDraft;
  scaleTemplates: ScaleTemplateRecord[];
}

export function BundlePreview({ draft, scaleTemplates }: BundlePreviewProps) {
  const version = (draft as BundleDraft & { version?: string | null }).version?.trim();

  return (
    <AdminSurface intensity="medium" className="p-4 sm:p-6 space-y-6 rounded-2xl animate-in fade-in zoom-in-95 duration-500">
      <div className="flex items-center justify-between border-b border-ui-border pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-status-success-bg rounded-lg">
            <Monitor className="w-4 h-4 text-status-success-fg" />
          </div>
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold uppercase tracking-widest text-ui-fg">Bundle Preview</h2>
            <p className="text-xs font-medium text-ui-fg-muted">Live preview of how this add-on renders and prints</p>
          </div>
        </div>
        <div className="px-2 py-1 bg-status-success-border rounded text-[10px] font-black uppercase tracking-widest text-status-success-fg">
          Preview Mode
        </div>
      </div>

      <div className="space-y-6">
        <div className="bg-ui-accent rounded-2xl p-4 sm:p-6 text-ui-accent-contrast shadow-2xl shadow-black/20">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-accent-contrast">Bundle Overview</span>
              {version && (
                <div className="px-1.5 py-0.5 bg-white/10 rounded text-[9px] font-bold uppercase tracking-widest text-ui-accent-contrast">
                  {version}
                </div>
              )}
            </div>
            <h3 className="text-xl font-black tracking-tight">{draft.name.trim() || "Untitled Bundle"}</h3>
            {draft.description.trim() && (
              <p className="text-xs font-medium text-ui-accent-contrast leading-relaxed max-w-sm line-clamp-2 italic">
                {draft.description.trim()}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-4">
          {draft.sections.map((section) => (
            <div key={section.key} className="space-y-3">
              <div className="flex items-center gap-3 px-1">
                <Layout className="w-3 h-3 text-ui-fg-muted" />
                <span className="text-xs font-black uppercase tracking-[0.2em] text-ui-fg-muted">
                  {section.label.trim() || "Untitled Section"}
                </span>
                <div className="flex-1 h-px bg-ui-surface-subtle" />
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <PreviewSection
                  fields={getSectionPrintableFields(section)}
                  scaleTemplates={scaleTemplates}
                  title="Printed on Report Card"
                  tone="success"
                />
                <PreviewSection
                  fields={getSectionInternalFields(section)}
                  scaleTemplates={scaleTemplates}
                  title="Internal Only"
                  tone="warning"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </AdminSurface>
  );
}

function PreviewSection({
  fields,
  scaleTemplates,
  title,
  tone,
}: {
  fields: BundleFieldDraft[];
  scaleTemplates: ScaleTemplateRecord[];
  title: string;
  tone: "success" | "warning";
}) {
  if (fields.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 px-1">
        <div className={`w-1 h-1 rounded-full ${tone === "success" ? "bg-status-success-bg" : "bg-status-warning-bg"}`} />
        <span className="text-xs font-bold uppercase tracking-widest text-ui-fg-muted">{title}</span>
      </div>
      {fields.map((field) => (
        <div
          key={field.key}
          className="group relative flex items-center justify-between gap-4 border border-ui-border bg-ui-surface-subtle px-4 py-3 rounded-xl hover:bg-ui-surface-subtle transition-colors"
        >
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-ui-fg">{field.label.trim() || "Unnamed Field"}</div>
            <div className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg-muted">
              {field.type} • {field.source}
            </div>
          </div>
          <div className={`text-xs font-black uppercase tracking-widest ${tone === "success" ? "text-status-success-fg" : "text-status-warning-fg"}`}>
            {getBundlePreviewValue(field, scaleTemplates)}
          </div>
        </div>
      ))}
    </div>
  );
}
