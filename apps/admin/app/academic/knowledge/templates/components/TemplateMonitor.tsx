"use client";

import { AlertTriangle, Layers3, ShieldCheck } from "lucide-react";
import { AdminSurface } from "@/components/ui/AdminSurface";
import { cn } from "@/utils";
import type { InstructionTemplateDraft, InstructionTemplateListItem } from "../types";
import { 
  instructionTemplateScopeOptions, 
  getInstructionTemplateDraftResolutionRank
} from "../utils";

interface TemplateMonitorProps {
  draft: InstructionTemplateDraft;
  templates: InstructionTemplateListItem[];
  subjectLabel: string;
  scopeSummary: string;
  currentTemplateLabel: string;
  previewPathLabel: string;
  validationIssue: string | null;
}

export function TemplateMonitor({ draft, validationIssue }: TemplateMonitorProps) {
  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-700">
      {/* Logic Waterfall & Matrix View */}
      <div className="grid gap-12 lg:grid-cols-[320px_1fr]">
        {/* Left Column: Resolution Trace Waterfall - Moved to bottom on mobile */}
        <div className="order-2 lg:order-1 space-y-8">
          <div className="space-y-1.5 px-1">
            <h2 className="text-[10px] font-black uppercase tracking-[0.3em] text-ui-fg-muted">Resolution Path</h2>
            <p className="text-sm font-bold text-ui-fg tracking-tight">Configured fallback priority</p>
          </div>

          <div className="relative space-y-2 pl-4">
            {/* The Waterfall Line */}
            <div className="absolute left-1.5 top-2 bottom-2 w-px bg-ui-surface-subtle" />
            
            {instructionTemplateScopeOptions.map((option, idx) => {
              const isCurrent = option.value === draft.templateScope;
              return (
                <div key={option.value} className="relative">
                  {/* Indicator Dot */}
                  <div className={cn(
                    "absolute -left-[18px] top-3.5 h-2 w-2 rounded-full ring-4 ring-ui-border transition-all duration-500",
                    isCurrent ? "bg-ui-accent scale-125" : "bg-ui-surface-subtle"
                  )} />
                  
                  <div className={cn(
                    "rounded-2xl border p-4 transition-all duration-300",
                    isCurrent 
                      ? "border-ui-accent-fg bg-ui-surface shadow-xl shadow-black/5 ring-1 ring-ui-accent-fg"
                      : "border-transparent bg-transparent opacity-40"
                  )}>
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn("text-[10px] font-black uppercase tracking-widest", isCurrent ? "text-ui-fg" : "text-ui-fg-muted")}>
                        {idx === 0 && "Primary Match"}
                        {idx === 1 && "Subject Fallback"}
                        {idx === 2 && "Level Fallback"}
                        {idx === 3 && "Global Default"}
                      </span>
                      {isCurrent && <div className="h-1.5 w-1.5 rounded-full bg-status-success-border animate-pulse" />}
                    </div>
                    <p className={cn("mt-1 text-[10px] font-medium leading-relaxed", isCurrent ? "text-ui-fg-muted" : "text-ui-fg-muted")}>
                      {option.label}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className={cn(
            "rounded-2xl border p-6",
            validationIssue ? "border-status-error-border bg-status-error-bg" : "border-status-success-border bg-status-success-bg"
          )}>
            <div className="mb-2 flex items-center gap-3">
              {validationIssue ? (
                <AlertTriangle className="h-5 w-5 text-status-error-fg" />
              ) : (
                <ShieldCheck className="h-5 w-5 text-status-success-fg" />
              )}
              <p className={cn(
                "text-xs font-black uppercase tracking-widest",
                validationIssue ? "text-status-error-fg" : "text-status-success-fg"
              )}>
                {validationIssue ? "Validation issue" : "Preview status"}
              </p>
            </div>
            <p className={cn("text-sm font-bold", validationIssue ? "text-status-error-fg" : "text-status-success-fg")}>
              {validationIssue ? "Configuration needs attention" : "Configuration preview"}
            </p>
            <p className={cn(
              "mt-1 text-[10px] font-medium leading-relaxed",
              validationIssue ? "text-status-error-fg" : "text-status-success-fg"
            )}>
              {validationIssue ?? "This preview does not test which template a teacher will receive."}
            </p>
          </div>
        </div>

        {/* Right Column: High-Density Section Matrix - Prioritized on mobile */}
        <div className="order-1 lg:order-2 space-y-6">
          <div className="flex items-center justify-between rounded-2xl bg-ui-accent px-6 py-5 text-ui-accent-contrast shadow-xl shadow-black/10">
            <div className="space-y-0.5">
              <h1 className="text-xl font-black tracking-tight">
                {draft.title || "Untitled Resolution"}
              </h1>
              <div className="flex items-center gap-2">
                <div className="h-1 w-1 rounded-full bg-status-success-bg" />
                <span className="text-[10px] font-black uppercase tracking-widest text-ui-accent-contrast">Draft configuration</span>
              </div>
            </div>
            <div className="hidden lg:flex items-center gap-6 border-l border-ui-border pl-6">
              <MatrixStat label="Scope" value={draft.templateScope.replace(/_/g, " ")} color="text-ui-accent-contrast" />
              <MatrixStat label="Rank" value={`#${getInstructionTemplateDraftResolutionRank(draft)}`} color="text-status-success-fg" />
            </div>
          </div>

          <AdminSurface intensity="low" className="p-0 overflow-hidden border-ui-border bg-ui-surface shadow-sm shadow-black/40">
            <div className="flex items-center justify-between border-b border-ui-border bg-ui-surface-subtle px-4 lg:px-8 py-3 lg:py-4">
              <span className="text-[10px] font-black uppercase tracking-[0.3em] text-ui-fg-muted">Structural Units</span>
              <span className="hidden lg:block text-[10px] font-black uppercase tracking-[0.3em] text-ui-fg-muted">Content Constraints</span>
            </div>

            <div className="divide-y divide-ui-border">
              {draft.sections.map((section, idx) => (
                <div key={idx} className="group flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between px-4 lg:px-8 py-5 lg:py-6 transition-all hover:bg-ui-surface-subtle">
                  <div className="flex items-center gap-4 lg:gap-5">
                    <div className="flex h-7 w-7 lg:h-8 lg:w-8 shrink-0 items-center justify-center rounded-xl bg-ui-surface-subtle text-[10px] font-black text-ui-fg-muted transition-all group-hover:bg-ui-accent group-hover:text-ui-accent-contrast">
                      {String(idx + 1).padStart(2, "0")}
                    </div>
                    <div className="space-y-0.5">
                      <p className="text-sm lg:text-base font-bold text-ui-fg tracking-tight">{section.label || "Unnamed Block"}</p>
                      <p className="text-[9px] lg:text-[10px] font-black uppercase tracking-widest text-ui-fg-muted">{section.required ? "Required" : "Optional"}{section.formatHint ? ` · ${section.formatHint}` : ""}</p>
                      {section.guidance && <p className="mt-2 max-w-prose text-xs font-medium text-ui-fg-muted">{section.guidance}</p>}
                    </div>
                  </div>
                  
                  <div className="lg:text-right space-y-0.5 pl-11 lg:pl-0">
                    <p className="text-sm font-black text-ui-fg">{section.minimumWordCount} words</p>
                    <p className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted">Min. Word Count</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-ui-surface-subtle p-6 lg:p-8 border-t border-ui-border">
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <Layers3 className="h-3 w-3 text-ui-fg-muted" />
                  <span className="text-[10px] font-black uppercase tracking-[0.3em] text-ui-fg-muted">Global Objectives</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 lg:gap-8">
                  <SmallStat label="Objectives (only with an objectives section)" value={draft.objectiveMinimums.minimumObjectives} />
                  <SmallStat label="Sources" value={draft.objectiveMinimums.minimumSourceMaterials} />
                  <SmallStat label="Total Sections" value={draft.objectiveMinimums.minimumSections} />
                </div>
              </div>
            </div>
          </AdminSurface>
        </div>
      </div>
    </div>
  );
}

function MatrixStat({ label, value, color }: { label: string; value: string | number; color: string }) {
  return (
    <div className="space-y-0.5 text-center">
      <p className="text-[10px] font-black uppercase tracking-widest text-ui-accent-contrast">{label}</p>
      <p className={cn("text-lg font-black tracking-tight", color)}>{value}</p>
    </div>
  );
}

function SmallStat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="space-y-1">
      <p className="text-[10px] font-black uppercase tracking-widest text-ui-fg-muted">{label}</p>
      <p className="text-xl font-black text-ui-fg tracking-tighter">{value}</p>
    </div>
  );
}
