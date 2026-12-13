"use client";

import { PageHeader } from "@school/ui";

import {
  ChevronRight,
  Layers,
  Library,
  Plus
} from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useDepartureGuard, useDirtyForm } from "@school/shared/drafts";
import type { ScreenProps } from "../types";
import {
  createBundleDraft,
  createEmptyBundleDraft,
  createEmptyScaleDraft,
  createScaleDraft,
  serializeBundleDraft,
  serializeScaleDraft,
  validateBundleDraft,
  validateScaleDraft,
} from "../utils";
import { BundleList } from "./BundleList";
import { EditorActionBar } from "./EditorActionBar";
import { InteractiveSheetEditor } from "./InteractiveSheetEditor";
import { ScaleLiveCanvas } from "./ScaleLiveCanvas";
import { ScaleTemplateEditor } from "./ScaleTemplateEditor";
import { TemplateList } from "./TemplateList";

export const ReportCardBundlesScreen = memo(function ReportCardBundlesScreen({
  scaleTemplates,
  bundles,
  onSaveScaleTemplate,
  onSaveBundle,
  renderAssignmentPanel,
}: ScreenProps) {
  const { requestDeparture } = useDepartureGuard();
  const [tab, setTab] = useState<"bundles" | "scales">("bundles");
  const [selectedScaleId, setSelectedScaleId] = useState<string | "new" | null>(null);
  const [selectedBundleId, setSelectedBundleId] = useState<string | "new" | null>(null);
  const [scaleDraft, setScaleDraft] = useState(createEmptyScaleDraft);
  const [bundleDraft, setBundleDraft] = useState(createEmptyBundleDraft);
  const [bundleSubTab, setBundleSubTab] = useState<"designer" | "distribution">("designer");
  const [isMobile, setIsMobile] = useState(false);

  const loadedScaleIdRef = useRef<string | null>(null);
  const loadedBundleIdRef = useRef<string | null>(null);

  // Serialized snapshots of the clean server state
  const loadedScaleSerializedRef = useRef<string>("");
  const loadedBundleSerializedRef = useRef<string>("");
  const [scaleDirty, setScaleDirty] = useState(false);
  const [bundleDirty, setBundleDirty] = useState(false);
  const scaleSavePromiseRef = useRef<Promise<void> | null>(null);
  const bundleSavePromiseRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 1024);
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  // Initial selection setup
  useEffect(() => {
    if (selectedScaleId === null && scaleTemplates.length > 0) {
      setSelectedScaleId(scaleTemplates[0]._id);
    }
  }, [scaleTemplates, selectedScaleId]);

  useEffect(() => {
    if (selectedBundleId === null && bundles.length > 0) {
      setSelectedBundleId(bundles[0]._id);
    }
  }, [bundles, selectedBundleId]);

  // Sync draft only when selection changes or is first loaded
  useEffect(() => {
    if (!selectedScaleId) return;

    if (selectedScaleId === "new") {
      if (loadedScaleIdRef.current !== "new") {
        const empty = createEmptyScaleDraft();
        setScaleDraft(empty);
        loadedScaleSerializedRef.current = serializeScaleDraft(empty);
        setScaleDirty(false);
        loadedScaleIdRef.current = "new";
      }
      return;
    }

    const selected = scaleTemplates.find((template) => template._id === selectedScaleId);
    if (
      selected &&
      (loadedScaleIdRef.current !== selectedScaleId ||
        (!scaleDirty && scaleDraft.sourceUpdatedAt !== selected.updatedAt))
    ) {
      const initial = createScaleDraft(selected);
      setScaleDraft(initial);
      loadedScaleSerializedRef.current = serializeScaleDraft(initial);
      setScaleDirty(false);
      loadedScaleIdRef.current = selectedScaleId;
    }
  }, [scaleDraft.sourceUpdatedAt, scaleDirty, scaleTemplates, selectedScaleId]);

  useEffect(() => {
    if (!selectedBundleId) return;

    if (selectedBundleId === "new") {
      if (loadedBundleIdRef.current !== "new") {
        const empty = createEmptyBundleDraft();
        setBundleDraft(empty);
        loadedBundleSerializedRef.current = serializeBundleDraft(empty);
        setBundleDirty(false);
        loadedBundleIdRef.current = "new";
      }
      return;
    }

    const selected = bundles.find((bundle) => bundle._id === selectedBundleId);
    if (
      selected &&
      (loadedBundleIdRef.current !== selectedBundleId ||
        (!bundleDirty && bundleDraft.sourceUpdatedAt !== selected.updatedAt))
    ) {
      const initial = createBundleDraft(selected);
      setBundleDraft(initial);
      loadedBundleSerializedRef.current = serializeBundleDraft(initial);
      setBundleDirty(false);
      loadedBundleIdRef.current = selectedBundleId;
    }
  }, [bundleDraft.sourceUpdatedAt, bundleDirty, bundles, selectedBundleId]);

  const handleSelectBundle = useCallback(async (value: string | "new") => {
    if (!await requestDeparture({ kind: "close" })) return;
    setSelectedBundleId(value);
    if (value === "new") {
      const empty = createEmptyBundleDraft();
      setBundleDraft(empty);
      loadedBundleSerializedRef.current = serializeBundleDraft(empty);
      setBundleDirty(false);
      loadedBundleIdRef.current = "new";
    }
  }, [requestDeparture]);

  const handleSelectScale = useCallback(async (value: string | "new") => {
    if (!await requestDeparture({ kind: "close" })) return;
    setSelectedScaleId(value);
    if (value === "new") {
      const empty = createEmptyScaleDraft();
      setScaleDraft(empty);
      loadedScaleSerializedRef.current = serializeScaleDraft(empty);
      setScaleDirty(false);
      loadedScaleIdRef.current = "new";
    }
  }, [requestDeparture]);

  const handleBundleChange = useCallback(
    (nextDraft: typeof bundleDraft | ((prev: typeof bundleDraft) => typeof bundleDraft)) => {
      setBundleDraft((prev) => {
        const resolved = typeof nextDraft === "function" ? nextDraft(prev) : nextDraft;
        setBundleDirty(true);
        return resolved;
      });
    },
    []
  );

  const handleScaleChange = useCallback(
    (nextDraft: typeof scaleDraft | ((prev: typeof scaleDraft) => typeof scaleDraft)) => {
      setScaleDraft((prev) => {
        const resolved = typeof nextDraft === "function" ? nextDraft(prev) : nextDraft;
        setScaleDirty(true);
        return resolved;
      });
    },
    []
  );

  const handleSaveScale = useCallback(() => {
    if (scaleSavePromiseRef.current) return scaleSavePromiseRef.current;
    const savedDraft = scaleDraft;
    const operation = (async () => {
      await Promise.resolve();
      try {
        const issue = validateScaleDraft(savedDraft);
        if (issue) throw new Error(issue);
        const nextId = await onSaveScaleTemplate(savedDraft);
        const savedSerialized = serializeScaleDraft({ ...savedDraft, templateId: nextId });
        loadedScaleIdRef.current = nextId;
        loadedScaleSerializedRef.current = savedSerialized;
        setSelectedScaleId(nextId);
        setScaleDraft((current) => {
          const next = { ...current, templateId: nextId };
          setScaleDirty(serializeScaleDraft(next) !== savedSerialized);
          return next;
        });
      } finally {
        scaleSavePromiseRef.current = null;
      }
    })();
    scaleSavePromiseRef.current = operation;
    return operation;
  }, [onSaveScaleTemplate, scaleDraft]);

  const handleSaveBundle = useCallback(() => {
    if (bundleSavePromiseRef.current) return bundleSavePromiseRef.current;
    const savedDraft = bundleDraft;
    const operation = (async () => {
      await Promise.resolve();
      try {
        const issue = validateBundleDraft(savedDraft, scaleTemplates);
        if (issue) throw new Error(issue);
        const nextId = await onSaveBundle(savedDraft);
        const savedSerialized = serializeBundleDraft({ ...savedDraft, bundleId: nextId });
        loadedBundleIdRef.current = nextId;
        loadedBundleSerializedRef.current = savedSerialized;
        setSelectedBundleId(nextId);
        setBundleDraft((current) => {
          const next = { ...current, bundleId: nextId };
          setBundleDirty(serializeBundleDraft(next) !== savedSerialized);
          return next;
        });
      } finally {
        bundleSavePromiseRef.current = null;
      }
    })();
    bundleSavePromiseRef.current = operation;
    return operation;
  }, [bundleDraft, onSaveBundle, scaleTemplates]);

  const handleDiscardScale = useCallback(() => {
    if (scaleSavePromiseRef.current) throw new Error("Wait for the scale save to finish before discarding.");
    const nextDraft = selectedScaleId && selectedScaleId !== "new"
      ? createScaleDraft(scaleTemplates.find((template) => template._id === selectedScaleId) ?? null)
      : createEmptyScaleDraft();
    loadedScaleSerializedRef.current = serializeScaleDraft(nextDraft);
    setScaleDraft(nextDraft);
    setScaleDirty(false);
  }, [scaleTemplates, selectedScaleId]);

  const handleDiscardBundle = useCallback(() => {
    if (bundleSavePromiseRef.current) throw new Error("Wait for the add-on save to finish before discarding.");
    const nextDraft = selectedBundleId && selectedBundleId !== "new"
      ? createBundleDraft(bundles.find((bundle) => bundle._id === selectedBundleId) ?? null)
      : createEmptyBundleDraft();
    loadedBundleSerializedRef.current = serializeBundleDraft(nextDraft);
    setBundleDraft(nextDraft);
    setBundleDirty(false);
  }, [bundles, selectedBundleId]);

  useDirtyForm({ name: "Report scale configuration", isDirty: scaleDirty, save: handleSaveScale, discard: handleDiscardScale });
  useDirtyForm({ name: "Report bundle configuration", isDirty: bundleDirty, save: handleSaveBundle, discard: handleDiscardBundle });

  const handleSaveScaleAndNext = useCallback(async () => {
    if (scaleDirty) {
      await handleSaveScale();
    }
    setTab("bundles");
    setBundleSubTab("designer");
  }, [handleSaveScale, scaleDirty]);

  const handleSaveScaleAndCreateNew = useCallback(async () => {
    if (scaleDirty) {
      await handleSaveScale();
    } else if (!await requestDeparture({ kind: "close" })) {
      return;
    }
    const empty = createEmptyScaleDraft();
    setSelectedScaleId("new");
    setScaleDraft(empty);
    loadedScaleSerializedRef.current = serializeScaleDraft(empty);
    setScaleDirty(false);
    loadedScaleIdRef.current = "new";
  }, [handleSaveScale, requestDeparture, scaleDirty]);

  const handleSaveBundleAndNext = useCallback(async () => {
    if (bundleDirty) {
      await handleSaveBundle();
    }
    setBundleSubTab("distribution");
  }, [bundleDirty, handleSaveBundle]);

  return (
    <div className="relative min-h-full lg:h-full w-full flex flex-col lg:overflow-hidden bg-ui-surface-subtle">
      <style dangerouslySetInnerHTML={{ __html: `
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: transparent; border-radius: 10px; }
        .custom-scrollbar:hover::-webkit-scrollbar-thumb { background: rgba(15, 23, 42, 0.15); }
      `}} />

      {/* 2-PANE OR 3-PANE WORKBENCH SPLIT */}
      <div className="relative flex-1 flex flex-col lg:flex-row min-h-0 lg:h-full lg:overflow-hidden">

        {/* PANE 1: Left Catalog Sidebar (300px - 320px) */}
        <aside className="w-full lg:w-[280px] xl:w-[300px] lg:h-full lg:overflow-hidden flex flex-col border-b lg:border-b-0 lg:border-r border-ui-border bg-ui-surface backdrop-blur-xl shrink-0 order-2 lg:order-1">
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
            {tab === "bundles" ? (
              <BundleList
                bundles={bundles}
                onSelect={handleSelectBundle}
                selectedId={selectedBundleId ?? "new"}
              />
            ) : (
              <TemplateList
                templates={scaleTemplates}
                onSelect={handleSelectScale}
                selectedId={selectedScaleId ?? "new"}
              />
            )}
          </div>
        </aside>

        {/* PANE 2: Center Workspace */}
        <main className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto custom-scrollbar p-6 lg:p-8 order-1 lg:order-2">
          <div className={`${tab === "scales" ? "max-w-3xl" : "max-w-[960px]"} mx-auto space-y-6 pb-28`}>
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
                <span className="hover:text-ui-fg transition-colors cursor-default">Assessments</span>
                <ChevronRight size={10} className="opacity-50" />
                <span className="text-ui-fg">Setup</span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" eyebrow="Academics / Report card bundles"
                  title={(tab === "bundles" ? bundleDraft.name : scaleDraft.name) || "Report card bundles"}
                  description="Edit the ratings and remarks that appear on report cards." />
              </div>

              {/* 3-STEP GUIDED WORKFLOW STEPPER */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-1.5 bg-ui-surface-subtle rounded-2xl">
                {/* Step 1 */}
                <button
                  type="button"
                  onClick={() => setTab("scales")}
                  className={`flex items-center gap-3 p-3 rounded-xl text-left transition-all ${
                    tab === "scales"
                      ? "bg-ui-surface shadow-sm ring-1 ring-ui-accent-fg text-ui-fg"
                      : "text-ui-fg-muted hover:text-ui-fg hover:bg-ui-surface"
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                      tab === "scales"
                        ? "bg-status-info-border text-ui-accent-contrast shadow-xs"
                        : "bg-ui-surface-subtle text-ui-fg-muted"
                    }`}
                  >
                    1
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-black uppercase tracking-wider">Rating Scales</div>
                    <div className="text-[10px] text-ui-fg-muted font-medium truncate">1–5, Letter grades (A–E)</div>
                  </div>
                </button>

                {/* Step 2 */}
                <button
                  type="button"
                  onClick={() => {
                    setTab("bundles");
                    setBundleSubTab("designer");
                  }}
                  className={`flex items-center gap-3 p-3 rounded-xl text-left transition-all ${
                    tab === "bundles" && bundleSubTab === "designer"
                      ? "bg-ui-surface shadow-sm ring-1 ring-ui-accent-fg text-ui-fg"
                      : "text-ui-fg-muted hover:text-ui-fg hover:bg-ui-surface"
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                      tab === "bundles" && bundleSubTab === "designer"
                        ? "bg-status-info-border text-ui-accent-contrast shadow-xs"
                        : "bg-ui-surface-subtle text-ui-fg-muted"
                    }`}
                  >
                    2
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-black uppercase tracking-wider">Design Add-on Sheet</div>
                    <div className="text-[10px] text-ui-fg-muted font-medium truncate">Traits, remarks & metrics</div>
                  </div>
                </button>

                {/* Step 3 */}
                <button
                  type="button"
                  onClick={() => {
                    setTab("bundles");
                    setBundleSubTab("distribution");
                  }}
                  className={`flex items-center gap-3 p-3 rounded-xl text-left transition-all ${
                    tab === "bundles" && bundleSubTab === "distribution"
                      ? "bg-ui-surface shadow-sm ring-1 ring-ui-accent-fg text-ui-fg"
                      : "text-ui-fg-muted hover:text-ui-fg hover:bg-ui-surface"
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                      tab === "bundles" && bundleSubTab === "distribution"
                        ? "bg-status-info-border text-ui-accent-contrast shadow-xs"
                        : "bg-ui-surface-subtle text-ui-fg-muted"
                    }`}
                  >
                    3
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-black uppercase tracking-wider">Assign to Classes</div>
                    <div className="text-[10px] text-ui-fg-muted font-medium truncate">Link to Primary / Secondary</div>
                  </div>
                </button>
              </div>
            </div>

            {/* Mobile Trigger for new items */}
            {isMobile && (
              <button
                onClick={() => (tab === "bundles" ? handleSelectBundle("new") : handleSelectScale("new"))}
                className="w-full h-12 flex items-center justify-center gap-2 bg-ui-accent text-ui-accent-contrast rounded-xl text-xs font-bold uppercase tracking-[0.2em] shadow-xl shadow-black/10 active:scale-95 transition-all"
                type="button"
              >
                <Plus className="w-4 h-4" />
                New {tab === "bundles" ? "Add-on" : "Rating Scale"}
              </button>
            )}

            <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
              {tab === "bundles" ? (
                <div className="space-y-6">
                  <div className="pt-2">
                    {bundleSubTab === "designer" && (
                      <InteractiveSheetEditor
                        draft={bundleDraft}
                        onChange={handleBundleChange}
                        scaleTemplates={scaleTemplates}
                        onProceedToDistribution={handleSaveBundleAndNext}
                        onNavigateToScales={() => setTab("scales")}
                      />
                    )}
                    {bundleSubTab === "distribution" && (
                      <div className="animate-in fade-in slide-in-from-bottom-2 duration-300 space-y-4">
                        <div className="flex items-center justify-between bg-ui-surface p-4 rounded-xl border border-ui-border shadow-xs">
                          <div className="space-y-0.5">
                            <span className="text-[10px] font-black uppercase tracking-wider text-status-info-fg">
                              Step 3 &bull; Class Distribution
                            </span>
                            <h3 className="text-xs font-bold text-ui-fg">
                              Assigning: {bundleDraft.name || "Untitled Add-on"}
                            </h3>
                          </div>
                          <button
                            type="button"
                            onClick={() => setBundleSubTab("designer")}
                            className="text-xs font-bold text-ui-fg-muted hover:text-ui-fg transition-colors"
                          >
                            ← Back to Sheet Designer
                          </button>
                        </div>
                        {renderAssignmentPanel(bundleDraft.bundleId)}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <ScaleTemplateEditor
                    draft={scaleDraft}
                    onChange={handleScaleChange}
                    hidePreview={true}
                  />
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-ui-surface border border-ui-border shadow-xs">
                    <button
                      type="button"
                      onClick={handleSaveScaleAndCreateNew}
                      className="px-4 py-2.5 rounded-xl border border-ui-border hover:border-ui-border hover:bg-ui-surface-subtle text-ui-fg text-xs font-bold transition-all flex items-center justify-center gap-1.5 active:scale-95"
                    >
                      <Plus className="w-3.5 h-3.5 text-status-info-fg" />
                      <span>{scaleDirty ? "Save & Create Another Scale" : "+ Create Another Scale"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveScaleAndNext}
                      className="px-5 py-2.5 rounded-xl bg-ui-accent hover:bg-ui-accent text-ui-accent-contrast text-xs font-bold uppercase tracking-wider transition-all shadow-xs active:scale-95 flex items-center justify-center gap-2"
                    >
                      <span>{scaleDirty ? "Save & Next: Design Add-on Sheet" : "Next: Design Add-on Sheet"}</span>
                      <span>→</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>

        {/* PANE 3: Pinned Right Live Scale Preview (Only on Rating Scales tab) */}
        {tab === "scales" && (
          <aside className="hidden xl:flex xl:w-[380px] 2xl:w-[420px] flex-col h-full overflow-y-auto custom-scrollbar border-l border-ui-border bg-ui-surface backdrop-blur-md p-6 shrink-0 order-3 space-y-4">
            <div className="sticky top-0 z-10 bg-ui-surface backdrop-blur-md pb-3 border-b border-ui-border flex items-center justify-between">
              <div className="space-y-0.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-ui-fg-muted">
                  Step 1 &bull; Live Visualizer
                </span>
                <h3 className="text-xs font-black uppercase tracking-wider text-ui-fg">
                  Report Card Preview
                </h3>
              </div>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-ui-surface-subtle text-ui-fg-muted">
                PINNED
              </span>
            </div>

            <ScaleLiveCanvas draft={scaleDraft} />

            <div className="p-4 rounded-xl bg-ui-surface-subtle border border-ui-border text-[11px] text-ui-fg-muted leading-relaxed">
              <p className="font-bold text-ui-fg mb-1">Live Table Key & Grid Preview</p>
              Shows how this scale&apos;s symbol keys (e.g. 5–1 or A–E) and rating markers will render in trait assessment matrices on official student report sheets.
            </div>
          </aside>
        )}

      </div>

      {tab === "scales" ? (
        <EditorActionBar
          dirty={scaleDirty}
          onDiscard={handleDiscardScale}
          onSave={handleSaveScale}
          saveLabel="Save Scale"
          successLabel="Scale template saved"
        />
      ) : (
        <EditorActionBar
          dirty={bundleDirty}
          onDiscard={handleDiscardBundle}
          onSave={handleSaveBundle}
          saveLabel="Save Add-on"
          successLabel="Add-on bundle saved"
        />
      )}
    </div>
  );
});
