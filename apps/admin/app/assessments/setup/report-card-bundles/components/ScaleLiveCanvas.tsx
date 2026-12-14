"use client";

import { memo } from "react";
import { CheckCircle2, GraduationCap, Layers, ShieldCheck, SlidersHorizontal } from "lucide-react";
import type { ScaleTemplateDraft } from "../types";

interface ScaleLiveCanvasProps {
  draft: ScaleTemplateDraft;
}

export const ScaleLiveCanvas = memo(function ScaleLiveCanvas({ draft }: ScaleLiveCanvasProps) {
  return (
    <div className="w-full space-y-4">
      <div className="w-full rounded-2xl border border-ui-border bg-ui-surface p-5 sm:p-6 shadow-xl shadow-black/5 space-y-5 transition-all text-ui-fg">
        {/* Header */}
        <div className="border-b-2 border-ui-accent-fg pb-4 space-y-2.5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-ui-accent text-ui-accent-contrast flex items-center justify-center font-black text-xs shadow-md shrink-0">
              <GraduationCap className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-black uppercase tracking-wider text-ui-fg truncate">
                Rating Scale Preview
              </h3>
              <p className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-widest truncate">
                Evaluation Key on Report Cards
              </p>
            </div>
          </div>
        </div>

        {/* Scale Details */}
        <div className="space-y-1">
          <h4 className="text-xs font-black uppercase tracking-wider text-ui-fg">
            {draft.name.trim() || "Untitled Rating Scale"}
          </h4>
          {draft.description.trim() && (
            <p className="text-[10px] text-ui-fg-muted italic">{draft.description.trim()}</p>
          )}
        </div>

        {/* Scale Grid Preview */}
        {draft.options.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-center rounded-xl border-2 border-dashed border-ui-border bg-ui-surface-subtle space-y-2 p-4">
            <SlidersHorizontal className="w-6 h-6 text-ui-fg-muted" />
            <p className="text-xs font-bold text-ui-fg">No Rating Levels Added</p>
            <p className="text-[11px] text-ui-fg-muted max-w-[240px]">
              Add levels or click a preset on the left to see how this scale renders on report cards.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Table Matrix Demo */}
            <div className="space-y-1.5">
              <span className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted">
                How It Appears In Report Card Tables:
              </span>
              <div className="rounded-xl border border-ui-border overflow-hidden bg-ui-surface shadow-xs">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-ui-surface-subtle border-b border-ui-border text-[9px] font-black uppercase tracking-wider text-ui-fg-muted">
                      <th className="p-2 text-left">Sample Trait</th>
                      {draft.options.map((opt, optIdx) => (
                        <th key={opt.key ?? `opt-${optIdx}`} className="p-1.5 text-center w-8" title={opt.label}>
                          <span className="block font-black text-ui-fg">{opt.shortLabel || opt.label}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ui-border font-medium text-ui-fg text-[11px]">
                    {["Punctuality & Neatness", "Attentiveness & Focus", "Honesty & Integrity"].map((trait, tIdx) => (
                      <tr key={trait} className="hover:bg-ui-surface-subtle transition-colors">
                        <td className="p-2 font-bold text-ui-fg truncate max-w-[160px]">{trait}</td>
                        {draft.options.map((opt, optIdx) => {
                          const isChecked = optIdx === (tIdx % draft.options.length);
                          return (
                            <td key={opt.key ?? `cell-${optIdx}`} className="p-1.5 text-center">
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
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Scale Key Breakdown */}
            <div className="space-y-1.5">
              <span className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted">
                Evaluation Key Legend:
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {draft.options.map((opt, idx) => (
                  <div
                    key={opt.key ?? `key-${idx}`}
                    className="p-2 rounded-lg bg-ui-surface-subtle border border-ui-border flex items-center gap-2"
                  >
                    <span className="w-5 h-5 rounded-md bg-ui-surface border border-ui-border text-[10px] font-black text-ui-fg flex items-center justify-center shrink-0">
                      {opt.shortLabel || idx + 1}
                    </span>
                    <span className="text-[11px] font-bold text-ui-fg truncate">{opt.label || "Untitled"}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="border-t border-ui-border pt-3 flex items-center justify-between text-[9px] font-bold text-ui-fg-muted uppercase tracking-widest">
          <span className="flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-status-success-fg" />
            Reusable Matrix Scale
          </span>
          <span>Melo Portal</span>
        </div>
      </div>
    </div>
  );
});
