"use client";

import type { Id } from "@school/convex/_generated/dataModel";
import { useActiveBranch } from "@/useActiveBranch";

import { PageHeader } from "@school/ui";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  BookOpenCheck,
  Check,
  CheckCheck,
  LoaderCircle,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { appToast } from "@school/shared/toast";
import { useDirtyForm } from "@school/shared/drafts";
import { CurriculumImportSidebar } from "./components/CurriculumImportSidebar";
import { CurriculumApprovalDialog } from "./components/CurriculumApprovalDialog";
import { BulkApprovalDialog } from "./components/BulkApprovalDialog";
import { CurriculumUnitCard } from "./components/CurriculumUnitCard";
import { CurriculumUnitEditor, type UnitEditValues } from "./components/CurriculumUnitEditor";
import { getCurriculumErrorMessage } from "./components/curriculumErrorMessage";
import type { CurriculumImportForm, CurriculumImportSummary, CurriculumUnit } from "./components/types";

type Context = { sources: Array<{ _id: string; title: string; level: string; subjectId?: string; createdAt: number }>; imports: CurriculumImportSummary[] };
type Subject = { _id: string; name: string };
type Session = { _id: string; isActive: boolean };
type Term = { _id: string; name: string; isActive: boolean };
type Review = { status: string; errorMessage?: string; units: CurriculumUnit[] };
type FilterTab = "all" | "proposed" | "approved" | "rejected";
type SourceOrder = "newest" | "oldest";

const EMPTY_FORM: CurriculumImportForm = { materialId: "", subjectId: "", level: "", termId: "" };
const BULK_REVIEW_BATCH_SIZE = 20;

function chunkUnits(units: CurriculumUnit[]) {
  const batches: CurriculumUnit[][] = [];
  for (let index = 0; index < units.length; index += BULK_REVIEW_BATCH_SIZE) {
    batches.push(units.slice(index, index + BULK_REVIEW_BATCH_SIZE));
  }
  return batches;
}

export default function CurriculumImportPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <CurriculumImportPageContent key={schoolId} schoolId={schoolId} /> : <p role="status" className="p-6 text-sm font-bold text-ui-fg-muted">Loading curriculum workspace…</p>;
}

function CurriculumImportPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const [sourceQuery, setSourceQuery] = useState("");
  const [sourceOrder, setSourceOrder] = useState<SourceOrder>("newest");
  const currentContext = useQuery(
    "functions/academic/curriculumAdminRead:listCurriculumImportContext" as never,
    { schoolId, sourceQuery, sourceOrder } as never
  ) as Context | undefined;
  const [lastContext, setLastContext] = useState<Context | undefined>();
  useEffect(() => {
    if (currentContext) setLastContext(currentContext);
  }, [currentContext]);
  const context = currentContext ?? lastContext;
  const subjects = useQuery("functions/academic/academicSetup:listSubjects" as never, { schoolId } as never) as Subject[] | undefined;
  const sessions = useQuery("functions/academic/academicSetup:listSessions" as never, { schoolId } as never) as Session[] | undefined;
  const activeSession = sessions?.find((session) => session.isActive);
  const terms = useQuery(
    "functions/academic/academicSetup:listTermsBySession" as never,
    activeSession ? ({ schoolId, sessionId: activeSession._id } as never) : ("skip" as never)
  ) as Term[] | undefined;

  const [selectedImportId, setSelectedImportId] = useState<string | null>(null);
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [approvalUnit, setApprovalUnit] = useState<CurriculumUnit | null>(null);
  const [bulkApprovalUnits, setBulkApprovalUnits] = useState<CurriculumUnit[] | null>(null);
  const [checkedUnitIds, setCheckedUnitIds] = useState<Set<string>>(new Set());
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [form, setForm] = useState<CurriculumImportForm>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  useDirtyForm({
    name: "Curriculum import", isDirty: busy || Object.values(form).some(Boolean),
    discard: () => { if (busy) throw new Error("Wait for the curriculum operation to finish."); setForm(EMPTY_FORM); },
  });

  const review = useQuery(
    "functions/academic/curriculumAdminRead:getCurriculumImportReview" as never,
    selectedImportId ? ({ schoolId, importId: selectedImportId } as never) : ("skip" as never)
  ) as Review | undefined;

  const createImport = useMutation("functions/academic/curriculumImportLifecycle:createCurriculumImport" as never);
  const reviewUnit = useMutation("functions/academic/curriculumReviewLifecycle:reviewCurriculumUnit" as never);
  const approveUnit = useMutation("functions/academic/curriculumReviewLifecycle:approveCurriculumUnit" as never);
  const bulkApproveUnits = useMutation("functions/academic/curriculumReviewLifecycle:bulkApproveCurriculumUnits" as never);
  const bulkRejectUnits = useMutation("functions/academic/curriculumReviewLifecycle:bulkRejectCurriculumUnits" as never);

  const selectedImport = useMemo(
    () => context?.imports.find((item) => item._id === selectedImportId) ?? null,
    [context, selectedImportId]
  );
  const editingUnit = review?.units.find((unit) => unit._id === editingUnitId) ?? null;

  useEffect(() => {
    if (!selectedImportId && context?.imports[0]) setSelectedImportId(context.imports[0]._id);
  }, [context, selectedImportId]);

  useEffect(() => {
    setEditingUnitId(null);
    setCheckedUnitIds(new Set());
    setSearchQuery("");
  }, [selectedImportId]);

  const units = review?.units ?? [];
  const proposedUnits = useMemo(() => units.filter((u) => u.reviewStatus === "proposed"), [units]);
  const approvedUnits = useMemo(() => units.filter((u) => u.reviewStatus === "approved"), [units]);
  const rejectedUnits = useMemo(() => units.filter((u) => u.reviewStatus === "rejected"), [units]);

  const filteredUnits = useMemo(() => {
    return units.filter((unit) => {
      if (filterTab === "proposed" && unit.reviewStatus !== "proposed") return false;
      if (filterTab === "approved" && unit.reviewStatus !== "approved") return false;
      if (filterTab === "rejected" && unit.reviewStatus !== "rejected") return false;

      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const matchTitle = unit.title.toLowerCase().includes(query);
        const matchSubtopics = unit.subtopics.some((s) => s.toLowerCase().includes(query));
        const matchObjectives = unit.learningObjectives.some((o) => o.toLowerCase().includes(query));
        const matchExcerpt = unit.supportingExcerpt.toLowerCase().includes(query);
        if (!matchTitle && !matchSubtopics && !matchObjectives && !matchExcerpt) return false;
      }

      return true;
    });
  }, [units, filterTab, searchQuery]);

  const selectedUnitsList = useMemo(
    () => units.filter((u) => checkedUnitIds.has(u._id)),
    [units, checkedUnitIds]
  );

  const toggleCheckUnit = (unitId: string, checked: boolean) => {
    setCheckedUnitIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(unitId);
      else next.delete(unitId);
      return next;
    });
  };

  const toggleSelectAllFiltered = (checked: boolean) => {
    setCheckedUnitIds((prev) => {
      const next = new Set(prev);
      const selectableUnits = filteredUnits.filter((u) => u.reviewStatus !== "approved");
      if (checked) {
        selectableUnits.forEach((u) => next.add(u._id));
      } else {
        selectableUnits.forEach((u) => next.delete(u._id));
      }
      return next;
    });
  };

  const generateProposal = async (importId: string) => {
    const response = await fetch("/api/ai/curriculum/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ schoolId, importId }),
    });
    const payload = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) throw new Error(getCurriculumErrorMessage(payload, "Generation could not start."));
  };

  const startImport = async () => {
    if (!form.materialId || !form.subjectId || !form.level.trim() || !form.termId || busy) return;
    setBusy(true);
    try {
      const importId = (await createImport({ ...form, schoolId, level: form.level.trim() } as never)) as string;
      setSelectedImportId(importId);
      setForm(EMPTY_FORM);
      await generateProposal(importId);
      appToast.success("Proposal ready", { description: "Review each unit before approving it as an academic topic." });
    } catch (error) {
      appToast.error("Import could not start", {
        description: getCurriculumErrorMessage(error, "Check the source and academic context, then try again."),
      });
    } finally {
      setBusy(false);
    }
  };

  const retryImport = async () => {
    if (!selectedImport || selectedImport.status !== "failed" || busy) return;
    setBusy(true);
    try {
      await generateProposal(selectedImport._id);
      appToast.success("Proposal ready", { description: "The existing import was retried successfully." });
    } catch (error) {
      appToast.error("Retry failed", {
        description: getCurriculumErrorMessage(error, "Check the source and try again."),
      });
    } finally {
      setBusy(false);
    }
  };

  const saveUnit = async (unit: CurriculumUnit, values: UnitEditValues) => {
    if (busy) return;
    setBusy(true);
    try {
      await reviewUnit({ ...values, schoolId, unitId: unit._id, reviewStatus: "proposed" } as never);
      appToast.success("Unit updated");
      setEditingUnitId(null);
    } catch (error) {
      appToast.error("Review update failed", { description: getCurriculumErrorMessage(error, "Try again.") });
    } finally {
      setBusy(false);
    }
  };

  const rejectUnit = async (unit: CurriculumUnit) => {
    if (busy) return;
    setBusy(true);
    try {
      await reviewUnit({ schoolId, unitId: unit._id, reviewStatus: "rejected" } as never);
      appToast.success("Unit rejected");
      if (editingUnitId === unit._id) setEditingUnitId(null);
      setCheckedUnitIds((prev) => {
        const next = new Set(prev);
        next.delete(unit._id);
        return next;
      });
    } catch (error) {
      appToast.error("Review update failed", { description: getCurriculumErrorMessage(error, "Try again.") });
    } finally {
      setBusy(false);
    }
  };

  const approve = async (unit: CurriculumUnit) => {
    setBusy(true);
    try {
      await approveUnit({ schoolId, unitId: unit._id } as never);
      appToast.success("Topic approved", {
        description: `"${unit.title}" is now available in your academic knowledge library.`,
      });
      setApprovalUnit(null);
      if (editingUnitId === unit._id) setEditingUnitId(null);
      setCheckedUnitIds((prev) => {
        const next = new Set(prev);
        next.delete(unit._id);
        return next;
      });
    } catch (error) {
      appToast.error("Approval failed", { description: getCurriculumErrorMessage(error, "Try again.") });
    } finally {
      setBusy(false);
    }
  };

  const handleBulkApproveConfirm = async (unitsToApprove: CurriculumUnit[]) => {
    if (unitsToApprove.length === 0 || busy) return;
    setBusy(true);
    try {
      let approvedCount = 0;
      for (const batch of chunkUnits(unitsToApprove)) {
        const result = (await bulkApproveUnits({
          schoolId,
          unitIds: batch.map((unit) => unit._id),
        } as never)) as { approvedCount: number };
        approvedCount += result.approvedCount;
      }
      appToast.success(`Approved ${approvedCount} topics`, {
        description: "All approved topics are now active in the academic knowledge library.",
      });
      setBulkApprovalUnits(null);
      setCheckedUnitIds(new Set());
    } catch (error) {
      appToast.error("Bulk approval failed", { description: getCurriculumErrorMessage(error, "Try again.") });
    } finally {
      setBusy(false);
    }
  };

  const handleBulkReject = async (unitsToReject: CurriculumUnit[]) => {
    if (unitsToReject.length === 0 || busy) return;
    setBusy(true);
    try {
      let rejectedCount = 0;
      for (const batch of chunkUnits(unitsToReject)) {
        const result = (await bulkRejectUnits({
          schoolId,
          unitIds: batch.map((unit) => unit._id),
        } as never)) as { rejectedCount: number };
        rejectedCount += result.rejectedCount;
      }
      appToast.success(`Rejected ${rejectedCount} units`);
      setCheckedUnitIds(new Set());
    } catch (error) {
      appToast.error("Bulk reject failed", { description: getCurriculumErrorMessage(error, "Try again.") });
    } finally {
      setBusy(false);
    }
  };

  if (!context || !subjects || !sessions || (activeSession && !terms)) {
    return <div className="p-6 text-sm font-bold text-ui-fg-muted">Loading curriculum workspace…</div>;
  }
  if (!activeSession) return <NoActiveSession />;

  const isAllSelectableChecked =
    filteredUnits.filter((u) => u.reviewStatus !== "approved").length > 0 &&
    filteredUnits
      .filter((u) => u.reviewStatus !== "approved")
      .every((u) => checkedUnitIds.has(u._id));

  return (
    <main className="min-h-full bg-ui-bg lg:h-full lg:min-h-0 lg:overflow-hidden flex flex-col">
      {/* Sleek Top Header with integrated Action Bar */}
      <div className="shrink-0 px-5 py-3 lg:px-8 bg-ui-surface border-b border-ui-border">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-0.5">
            <p className="font-[family-name:var(--melo-font-ui)] text-[10px] font-bold uppercase tracking-[0.25em] text-ui-fg-muted">
              Academic Knowledge
            </p>
            <div className="flex items-center gap-3">
              <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" title={selectedImport?.subjectLabel || "Curriculum import"} />
              {selectedImport && (
                <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-ui-surface-subtle text-ui-fg text-xs font-bold">
                  <b className="text-ui-fg">{selectedImport.sourceLabel}</b>
                  <span className="text-ui-fg-muted">•</span>
                  <span>{selectedImport.level}</span>
                  <span className="text-ui-fg-muted">•</span>
                  <span>{selectedImport.termLabel}</span>
                </span>
              )}
            </div>
          </div>

          {/* Header Controls: Search, Tabs, Bulk Approve */}
          {selectedImport && units.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Search */}
              <div className="relative w-40 sm:w-48">
                <Search className="w-3.5 h-3.5 text-ui-fg-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter topics..."
                  className="h-8 w-full rounded-lg border border-ui-border bg-ui-surface-subtle pl-8 pr-6 text-xs text-ui-fg outline-none focus:border-status-info-border focus:bg-ui-surface focus:ring-1 focus:ring-status-info-border transition-all placeholder:text-ui-fg-muted"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-ui-fg-muted hover:text-ui-fg-muted cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Status Filter Tabs */}
              <div className="flex items-center bg-ui-surface-subtle p-0.5 rounded-lg">
                <TabButton active={filterTab === "all"} onClick={() => setFilterTab("all")} label={`All (${units.length})`} />
                <TabButton active={filterTab === "proposed"} onClick={() => setFilterTab("proposed")} label={`Proposed (${proposedUnits.length})`} />
                <TabButton active={filterTab === "approved"} onClick={() => setFilterTab("approved")} label={`Approved (${approvedUnits.length})`} />
                <TabButton active={filterTab === "rejected"} onClick={() => setFilterTab("rejected")} label={`Rejected (${rejectedUnits.length})`} />
              </div>

              {/* 1-Click Approve All Proposed */}
              {proposedUnits.length > 0 && (
                <button
                  type="button"
                  disabled={busy || review?.status === "generating"}
                  onClick={() => setBulkApprovalUnits(proposedUnits)}
                  className="inline-flex h-8 items-center gap-1.5 px-3 rounded-lg bg-status-success-bg hover:bg-status-success-bg text-status-success-fg text-[11px] font-black uppercase tracking-wider transition-all shadow-2xs active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Approve All ({proposedUnits.length})</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main 3-Pane Workbench */}
      <div className="grid min-h-0 flex-1 lg:grid-cols-[300px_minmax(420px,1fr)_340px]">
        {/* Left Panel: Proposal Creator & Recents */}
        <CurriculumImportSidebar
          sources={context.sources}
          sourcesLoading={!currentContext}
          subjects={subjects}
          terms={terms ?? []}
          imports={context.imports}
          form={form}
          busy={busy}
          selectedImportId={selectedImportId}
          sourceQuery={sourceQuery}
          sourceOrder={sourceOrder}
          onSourceQueryChange={(query) => {
            setSourceQuery(query);
            setForm((current) => ({ ...current, materialId: "" }));
          }}
          onSourceOrderChange={(order) => {
            setSourceOrder(order);
            setForm((current) => ({ ...current, materialId: "" }));
          }}
          onFormChange={setForm}
          onSelectImport={setSelectedImportId}
          onSubmit={() => void startImport()}
        />

        {/* Center Panel: Review Queue List */}
        <section className="min-w-0 bg-ui-surface-subtle lg:h-full lg:overflow-y-auto custom-scrollbar flex flex-col">
          {/* Sub-strip: Select all + Extraction status */}
          {selectedImport && review && (
            <div className="sticky top-0 z-10 border-b border-ui-border bg-ui-surface px-5 py-2.5 backdrop-blur flex items-center justify-between text-xs text-ui-fg-muted font-bold shadow-2xs">
              <div className="flex items-center gap-3">
                {filteredUnits.length > 0 && (
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isAllSelectableChecked}
                      onChange={(e) => toggleSelectAllFiltered(e.target.checked)}
                      className="h-4 w-4 rounded border-ui-border text-status-info-fg focus:ring-status-info-border cursor-pointer"
                    />
                    <span>Select All ({filteredUnits.filter((u) => u.reviewStatus !== "approved").length})</span>
                  </label>
                )}
              </div>

              <div className="flex items-center gap-2">
                {review?.status === "generating" && (
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-status-info-fg bg-status-info-bg px-2 py-0.5 rounded">
                    <LoaderCircle className="h-3 w-3 animate-spin text-status-info-fg" /> Extracting…
                  </span>
                )}
                <span className="text-[10px] uppercase tracking-wider text-ui-fg-muted">
                  Showing {filteredUnits.length} of {units.length}
                </span>
              </div>
            </div>
          )}

          {/* Sticky Floating Action Bar when units are selected */}
          {checkedUnitIds.size > 0 && (
            <div className="sticky top-12 z-20 mx-4 my-2 rounded-xl bg-ui-accent text-ui-accent-contrast p-2.5 px-3.5 shadow-xl border border-ui-accent-fg flex items-center justify-between gap-3 animate-in fade-in slide-in-from-top-1 duration-150">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-md bg-status-info-bg text-status-info-fg text-[10px] font-black">
                  {checkedUnitIds.size}
                </span>
                <span className="font-bold text-xs text-ui-fg-muted">
                  {checkedUnitIds.size} selected
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setBulkApprovalUnits(selectedUnitsList)}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-status-success-bg text-status-success-fg hover:bg-status-success-bg text-[11px] font-black uppercase tracking-wider transition-all shadow-2xs active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  <Check className="h-3 w-3" />
                  <span>Approve ({checkedUnitIds.size})</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleBulkReject(selectedUnitsList)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-status-error-border hover:bg-status-error-border text-status-error-fg border border-status-error-border text-[11px] font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  <X className="h-3 w-3" />
                  <span>Reject</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCheckedUnitIds(new Set())}
                  className="text-xs font-semibold text-ui-fg-muted hover:text-ui-accent-contrast px-1.5 py-0.5 transition-colors cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {selectedImport && !review && (
            <div role="status" className="m-4 flex items-center gap-2 rounded-xl border border-ui-border bg-ui-surface p-3.5 text-xs font-semibold text-ui-fg-muted">
              <LoaderCircle className="h-4 w-4 animate-spin text-status-info-fg" />
              Loading proposal details…
            </div>
          )}

          {/* Error Message */}
          {review?.status === "failed" && (
            <div className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-status-error-border bg-status-error-bg p-3.5 text-xs font-semibold text-status-error-fg">
              <p>
                {getCurriculumErrorMessage(
                  review.errorMessage,
                  "Generation failed. Check the extracted source, then retry this proposal."
                )}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void retryImport()}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-status-error-border bg-ui-surface px-3 text-[10px] font-black uppercase tracking-wider text-status-error-fg transition-colors hover:bg-status-error-bg disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                Retry extraction
              </button>
            </div>
          )}

          {/* Unit Cards List */}
          <div className="p-4 space-y-3 flex-1">
            {filteredUnits.map((unit) => (
              <CurriculumUnitCard
                key={unit._id}
                unit={unit}
                busy={busy}
                isEditing={unit._id === editingUnitId}
                isChecked={checkedUnitIds.has(unit._id)}
                onToggleCheck={toggleCheckUnit}
                onEdit={(item) => setEditingUnitId(item._id)}
                onReject={(item) => void rejectUnit(item)}
                onApprove={setApprovalUnit}
              />
            ))}

            {review && filteredUnits.length === 0 && review.status !== "generating" && (
              <EmptyReview
                label={
                  searchQuery
                    ? `No units matching "${searchQuery}"`
                    : filterTab !== "all"
                    ? `No ${filterTab} units in this proposal.`
                    : "No review units are available yet."
                }
              />
            )}

            {!selectedImport && <EmptyReview label="Choose an import to review its proposed topics." />}
          </div>
        </section>

        {/* Right Panel: Unit Inspector */}
        <aside className="border-l border-ui-border bg-ui-surface lg:h-full lg:overflow-y-auto custom-scrollbar flex flex-col">
          <div className="sticky top-0 z-10 border-b border-ui-border bg-ui-surface px-5 py-3 backdrop-blur flex items-center justify-between">
            <p className="text-[10px] font-black uppercase tracking-[.18em] text-ui-fg-muted">Inspector</p>
            {editingUnit && (
              <span className="text-[9px] font-bold text-status-info-fg bg-status-info-bg px-2 py-0.5 rounded">
                Active
              </span>
            )}
          </div>
          <CurriculumUnitEditor unit={editingUnit} busy={busy} onClose={() => setEditingUnitId(null)} onSave={saveUnit} />
        </aside>
      </div>

      {/* Single Unit Approval Dialog */}
      <CurriculumApprovalDialog
        unit={approvalUnit}
        busy={busy}
        onCancel={() => setApprovalUnit(null)}
        onConfirm={(unit) => void approve(unit)}
      />

      {/* Multi-Unit Bulk Approval Dialog */}
      <BulkApprovalDialog
        units={bulkApprovalUnits ?? []}
        busy={busy}
        onCancel={() => setBulkApprovalUnits(null)}
        onConfirm={(unitsToApprove) => void handleBulkApproveConfirm(unitsToApprove)}
      />
    </main>
  );
}

function TabButton({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
        active
          ? "bg-ui-surface text-ui-fg shadow-2xs font-extrabold"
          : "text-ui-fg-muted hover:text-ui-fg"
      }`}
    >
      {label}
    </button>
  );
}

function EmptyReview({ label = "No review units are available yet." }: { label?: string }) {
  return (
    <div className="py-20 text-center text-ui-fg-muted space-y-2">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ui-surface-subtle text-ui-fg-muted mx-auto">
        <BookOpenCheck className="h-5 w-5" />
      </div>
      <p className="text-xs font-bold text-ui-fg-muted">{label}</p>
    </div>
  );
}

function NoActiveSession() {
  return (
    <main className="min-h-screen bg-ui-bg p-6">
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="space-y-1">
          <p className="font-[family-name:var(--melo-font-ui)] text-[10px] font-bold uppercase tracking-[0.25em] text-ui-fg-muted">
            Academic Knowledge
          </p>
          <h1 className="font-[family-name:var(--melo-font-ui)] font-extrabold tracking-tight text-ui-fg text-2xl">
            Curriculum Intelligence
          </h1>
          <p className="text-xs text-ui-fg-muted">
            Review proposed topics before adding them to the curriculum.
          </p>
        </div>
        <section className="rounded-2xl border border-status-warning-border bg-status-warning-bg p-6 text-sm text-status-warning-fg space-y-1.5">
          <b className="font-extrabold text-base">No active session is set up.</b>
          <p className="text-xs leading-relaxed text-status-warning-fg">
            Create and activate an academic school session before starting a curriculum proposal.
          </p>
        </section>
      </div>
    </main>
  );
}
