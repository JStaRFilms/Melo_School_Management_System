"use client";

import { memo, useCallback } from "react";
import { ChevronDown, ChevronUp, Plus, Trash2, GripVertical, LayoutGrid, FileText, BookOpen } from "lucide-react";
import { AdminSurface } from "@/components/ui/AdminSurface";
import type { BundleDraft, BundleFieldDraft, ScaleTemplateRecord } from "../types";
import { 
  createEmptyField, 
  createEmptySection, 
  moveItem,
  STARTER_BUNDLE_PRESETS,
  getShortPresetName,
  createBundleDraftFromPreset,
  createSectionDraftsFromPreset
} from "../utils";
import { FieldEditor } from "./FieldEditor";

interface BundleEditorProps {
  draft: BundleDraft;
  scaleTemplates: ScaleTemplateRecord[];
  onChange: (draft: BundleDraft | ((prev: BundleDraft) => BundleDraft)) => void;
}

export const BundleEditor = memo(function BundleEditor({ draft, scaleTemplates, onChange }: BundleEditorProps) {
  const handleLoadPreset = useCallback((presetIndex: number) => {
    const preset = STARTER_BUNDLE_PRESETS[presetIndex];
    if (!preset) return;
    const defaultScale = scaleTemplates[0]?._id ?? null;
    onChange((current) => {
      const hasContent =
        Boolean(current.name.trim()) ||
        current.sections.length > 1 ||
        (current.sections[0] &&
          (Boolean(current.sections[0].label.trim()) ||
            current.sections[0].fields.some((f) => Boolean(f.label.trim()))));

      if (!hasContent) {
        return createBundleDraftFromPreset(preset, defaultScale);
      }

      const newSections = createSectionDraftsFromPreset(preset, defaultScale);
      return {
        ...current,
        name: current.name.trim() ? current.name : preset.name,
        sections: [...current.sections, ...newSections],
      };
    });
  }, [onChange, scaleTemplates]);

  const presetRequiresScale = useCallback(
    (presetIndex: number) =>
      STARTER_BUNDLE_PRESETS[presetIndex]?.sections.some((section) =>
        section.fields.some((field) => field.type === "scale")
      ) ?? false,
    []
  );

  const handleUpdateField = useCallback(
    (sectionIndex: number, fieldIndex: number, updatedField: BundleFieldDraft) => {
      onChange((current) => ({
        ...current,
        sections: current.sections.map((section, sIdx) => {
          if (sIdx !== sectionIndex) return section;
          return {
            ...section,
            fields: section.fields.map((field, fIdx) =>
              fIdx === fieldIndex ? updatedField : field
            ),
          };
        }),
      }));
    },
    [onChange]
  );

  const handleMoveField = useCallback(
    (sectionIndex: number, fieldIndex: number, direction: -1 | 1) => {
      onChange((current) => ({
        ...current,
        sections: current.sections.map((section, sIdx) =>
          sIdx === sectionIndex
            ? { ...section, fields: moveItem(section.fields, fieldIndex, direction) }
            : section
        ),
      }));
    },
    [onChange]
  );

  const handleDeleteField = useCallback(
    (sectionIndex: number, fieldIndex: number) => {
      onChange((current) => ({
        ...current,
        sections: current.sections.map((section, sIdx) =>
          sIdx === sectionIndex
            ? {
                ...section,
                fields: section.fields.filter((_, fIdx) => fIdx !== fieldIndex),
              }
            : section
        ),
      }));
    },
    [onChange]
  );

  return (
    <div className="space-y-6">
      {/* Starter Template Presets */}
      <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3 sm:px-4 sm:py-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-ui-fg-muted" />
            <span className="text-xs font-bold text-ui-fg">Curriculum Templates</span>
          </div>
          <span className="text-[10px] font-semibold text-ui-fg-muted">1-Click Append</span>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          {STARTER_BUNDLE_PRESETS.map((preset, idx) => {
            const requiresScale = presetRequiresScale(idx);
            const isUnavailable = requiresScale && scaleTemplates.length === 0;
            return (
              <button
                key={preset.name}
                type="button"
                onClick={() => handleLoadPreset(idx)}
                disabled={isUnavailable}
                title={isUnavailable ? "Create a reusable scale before using this preset." : undefined}
                className="px-3 py-1.5 rounded-lg border border-ui-border bg-ui-surface hover:bg-ui-surface-subtle text-xs font-semibold text-ui-fg transition-all shadow-2xs disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
              >
                <Plus className="w-3 h-3 text-ui-fg-muted" />
                <span>{getShortPresetName(idx)}</span>
              </button>
            );
          })}
        </div>
        {scaleTemplates.length === 0 ? (
          <p className="text-[11px] font-medium text-status-warning-fg">Create a reusable scale before using presets with rating fields.</p>
        ) : null}
      </div>

      <AdminSurface intensity="low" className="p-4 sm:p-6 space-y-6">
        <div className="flex items-center gap-3 border-b border-ui-border pb-4">
          <div className="p-2 bg-ui-surface-subtle rounded-lg">
            <LayoutGrid className="w-4 h-4 text-ui-fg-muted" />
          </div>
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold uppercase tracking-widest text-ui-fg">Bundle Details</h2>
            <p className="text-xs font-medium text-ui-fg-muted">Name and describe this report card add-on bundle</p>
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <label className="group space-y-1.5">
            <span className="text-xs font-black uppercase tracking-[0.2em] text-ui-fg-muted group-focus-within:text-ui-fg-muted transition-colors">Bundle Name</span>
            <input
              className="w-full h-11 rounded-xl border border-ui-border bg-ui-surface-subtle px-4 text-sm font-medium outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface"
              onChange={(event) => onChange((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="e.g. Affective & Behavioral Domain"
              value={draft.name}
            />
          </label>
          <label className="group space-y-1.5">
            <span className="text-xs font-black uppercase tracking-[0.2em] text-ui-fg-muted group-focus-within:text-ui-fg-muted transition-colors">Description (Optional)</span>
            <input
              className="w-full h-11 rounded-xl border border-ui-border bg-ui-surface-subtle px-4 text-sm font-medium outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface"
              onChange={(event) => onChange((prev) => ({ ...prev, description: event.target.value }))}
              placeholder="Internal notes on usage"
              value={draft.description}
            />
          </label>
        </div>
      </AdminSurface>

      <div className="space-y-4">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-black uppercase tracking-[0.2em] text-ui-fg-muted flex items-center gap-2">
            <FileText className="w-3 h-3 opacity-50" />
            Sections
          </h3>
          <button
            className="flex items-center gap-2 rounded-lg bg-ui-accent px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-ui-accent-contrast shadow-lg shadow-black/10 hover:bg-ui-accent transition-all active:scale-95 cursor-pointer"
            onClick={() => onChange((prev) => ({ ...prev, sections: [...prev.sections, createEmptySection(false)] }))}
            type="button"
          >
            <Plus className="h-3 w-3" />
            Add Section
          </button>
        </div>

        {draft.sections.map((section, sectionIndex) => (
          <div key={section.key} className="group relative animate-in fade-in slide-in-from-top-2 duration-300">
            <AdminSurface intensity="none" className="overflow-hidden border-ui-border shadow-sm border bg-ui-surface rounded-2xl">
              <div className="flex items-center justify-between gap-4 border-b border-ui-border bg-ui-surface-subtle px-3 py-2.5 sm:px-4 sm:py-3">
                <div className="flex items-center gap-3 flex-1">
                  <GripVertical className="w-4 h-4 text-ui-fg-muted pointer-events-none" />
                  <span className="text-xs font-black text-ui-fg-muted tabular-nums">#{sectionIndex + 1}</span>
                  <input
                    className="flex-1 max-w-sm bg-transparent text-xs font-bold text-ui-fg outline-none placeholder:text-ui-fg-muted focus:text-ui-fg"
                    onChange={(event) => {
                      const value = event.target.value;
                      onChange((prev) => {
                        const sections = prev.sections.slice();
                        sections[sectionIndex] = { ...section, label: value };
                        return { ...prev, sections };
                      });
                    }}
                    placeholder="Enter Section Name..."
                    value={section.label}
                  />
                </div>
                <div className="flex items-center gap-1 opacity-20 group-hover:opacity-100 transition-opacity">
                  <button
                    className="p-1.5 text-ui-fg-muted hover:text-ui-fg transition-colors disabled:opacity-20 cursor-pointer"
                    disabled={sectionIndex === 0}
                    onClick={() => onChange((prev) => ({ ...prev, sections: moveItem(prev.sections, sectionIndex, -1) }))}
                    type="button"
                  >
                    <ChevronUp className="h-4 w-4" />
                  </button>
                  <button
                    className="p-1.5 text-ui-fg-muted hover:text-ui-fg transition-colors disabled:opacity-20 cursor-pointer"
                    disabled={sectionIndex === draft.sections.length - 1}
                    onClick={() => onChange((prev) => ({ ...prev, sections: moveItem(prev.sections, sectionIndex, 1) }))}
                    type="button"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>
                  <button
                    className="ml-1 p-1.5 text-ui-fg-muted hover:text-status-error-fg transition-colors disabled:opacity-20 cursor-pointer"
                    disabled={draft.sections.length === 1}
                    onClick={() =>
                      onChange((prev) => ({
                        ...prev,
                        sections: prev.sections.filter((_, row) => row !== sectionIndex),
                      }))
                    }
                    type="button"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="p-3 sm:p-4 space-y-3 bg-ui-surface">
                {section.fields.map((field, fieldIndex) => (
                  <FieldEditor
                    key={field.key}
                    field={field}
                    fieldIndex={fieldIndex}
                    sectionIndex={sectionIndex}
                    scaleTemplates={scaleTemplates}
                    isFirst={fieldIndex === 0}
                    isLast={fieldIndex === section.fields.length - 1}
                    canDelete={section.fields.length > 1}
                    onUpdateField={handleUpdateField}
                    onMoveField={handleMoveField}
                    onDeleteField={handleDeleteField}
                  />
                ))}

                <button
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-ui-border py-3 text-xs font-bold uppercase tracking-widest text-ui-fg-muted hover:border-ui-border hover:bg-ui-surface-subtle hover:text-ui-fg-muted transition-all cursor-pointer"
                  onClick={() => {
                    onChange((prev) => {
                      const sections = prev.sections.slice();
                      sections[sectionIndex] = {
                        ...section,
                        fields: [...section.fields, createEmptyField()],
                      };
                      return { ...prev, sections };
                    });
                  }}
                  type="button"
                >
                  <Plus className="h-3 w-3" />
                  Add Field to Section
                </button>
              </div>
            </AdminSurface>
          </div>
        ))}
      </div>
    </div>
  );
});
