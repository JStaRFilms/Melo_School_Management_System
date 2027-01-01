"use client";

import { AdminSurface } from "@/components/ui/AdminSurface";
import { getUserFacingErrorMessage } from "@school/shared";
import { useDirtyForm } from "@school/shared/drafts";
import {
  CheckCircle2,
  Circle,
  GraduationCap,
  Loader2,
  Search,
  ShieldCheck,
  Check,
  X,
  Plus
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import type { BundleRecord, ClassAssignmentRecord, ClassSummary } from "../types";
import { buildNextAssignedBundleIds } from "../utils";

interface ClassAssignmentPanelProps {
  bundles: BundleRecord[];
  classes: ClassSummary[];
  initialAssignments?: Record<string, ClassAssignmentRecord>;
  selectedBundleId: string | null;
  onSetClassBundles?: (classId: string, bundleIds: string[]) => Promise<void>;
}

const EMPTY_ASSIGNMENTS: Record<string, ClassAssignmentRecord> = {};

export function StaticClassAssignmentPanel(props: ClassAssignmentPanelProps) {
  return <ClassAssignmentPanelContent {...props} />;
}

export function LiveClassAssignmentPanel(props: ClassAssignmentPanelProps) {
  return <ClassAssignmentPanelContent {...props} />;
}

const ClassAssignmentPanelContent = memo(function ClassAssignmentPanelContent({
  bundles,
  classes,
  initialAssignments = EMPTY_ASSIGNMENTS,
  selectedBundleId,
  onSetClassBundles,
}: ClassAssignmentPanelProps) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "assigned_this" | "assigned_other" | "unassigned">("all");
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [assignmentMap, setAssignmentMap] = useState<Record<string, ClassAssignmentRecord>>(initialAssignments);
  const [workingClassIds, setWorkingClassIds] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  useDirtyForm({
    name: "Report add-on assignments", isDirty: selectedClassIds.length > 0 || workingClassIds.length > 0,
    discard: () => {
      if (workingClassIds.length) throw new Error("Wait for the add-on assignments to finish saving.");
      setSelectedClassIds([]);
    },
  });

  useEffect(() => {
    setAssignmentMap(initialAssignments);
  }, [initialAssignments]);

  const activeBundle = useMemo(
    () => bundles.find((b) => b._id === selectedBundleId) ?? null,
    [bundles, selectedBundleId]
  );

  const applyAssignment = useCallback(
    async (classId: string, bundleIds: string[]) => {
      setWorkingClassIds((current) => Array.from(new Set([...current, classId])));
      const previous = assignmentMap[classId] ?? { classId, bundleAssignments: [] };
      const nextAssignment = {
        classId,
        bundleAssignments: bundleIds.map((bundleId, index) => ({
          bundleId,
          bundleName: bundles.find((bundle) => bundle._id === bundleId)?.name ?? "Add-on",
          order: index,
        })),
      };

      setAssignmentMap((current) => ({ ...current, [classId]: nextAssignment }));

      try {
        if (!onSetClassBundles) {
          throw new Error("Assignment handler is not available");
        }
        await onSetClassBundles(classId, bundleIds);
      } catch (issue) {
        setAssignmentMap((current) => ({ ...current, [classId]: previous }));
        setErrorMessage(getUserFacingErrorMessage(issue, "Failed to update class assignment"));
      } finally {
        setWorkingClassIds((current) => current.filter((entry) => entry !== classId));
      }
    },
    [assignmentMap, bundles, onSetClassBundles]
  );

  const handleToggleThisBundle = useCallback(
    (classId: string) => {
      if (!selectedBundleId) return;
      const currentIds = assignmentMap[classId]?.bundleAssignments.map((e) => e.bundleId) ?? [];
      const isAssigned = currentIds.includes(selectedBundleId);
      const nextIds = isAssigned
        ? currentIds.filter((id) => id !== selectedBundleId)
        : [...currentIds, selectedBundleId];
      void applyAssignment(classId, Array.from(new Set(nextIds)));
    },
    [applyAssignment, assignmentMap, selectedBundleId]
  );

  const handleToggleSelect = useCallback((classId: string) => {
    setSelectedClassIds((prev) =>
      prev.includes(classId) ? prev.filter((id) => id !== classId) : [...prev, classId]
    );
  }, []);

  const handleSelectAllFiltered = useCallback((classIds: string[]) => {
    setSelectedClassIds((prev) => {
      const allSelected = classIds.every((id) => prev.includes(id));
      if (allSelected) {
        return prev.filter((id) => !classIds.includes(id));
      }
      return Array.from(new Set([...prev, ...classIds]));
    });
  }, []);

  // Compute stats
  const stats = useMemo(() => {
    let assignedThis = 0;
    let assignedOther = 0;
    let unassigned = 0;

    classes.forEach((c) => {
      const assignedIds = assignmentMap[c.id]?.bundleAssignments.map((e) => e.bundleId) ?? [];
      if (selectedBundleId && assignedIds.includes(selectedBundleId)) {
        assignedThis++;
      } else if (assignedIds.length > 0) {
        assignedOther++;
      } else {
        unassigned++;
      }
    });

    return { assignedThis, assignedOther, unassigned, total: classes.length };
  }, [assignmentMap, classes, selectedBundleId]);

  const filteredClasses = useMemo(() => {
    return classes.filter((classItem) => {
      const matchesSearch = classItem.name.toLowerCase().includes(search.trim().toLowerCase());
      if (!matchesSearch) return false;

      const assignedBundleIds =
        assignmentMap[classItem.id]?.bundleAssignments.map((entry) => entry.bundleId) ?? [];
      const isThisAssigned = selectedBundleId ? assignedBundleIds.includes(selectedBundleId) : false;

      if (filter === "assigned_this") return isThisAssigned;
      if (filter === "assigned_other") return !isThisAssigned && assignedBundleIds.length > 0;
      if (filter === "unassigned") return assignedBundleIds.length === 0;
      return true;
    });
  }, [assignmentMap, classes, filter, search, selectedBundleId]);

  const handleBulkApply = useCallback(
    async (assignToSelected: boolean) => {
      if (!selectedBundleId) return;
      for (const classId of selectedClassIds) {
        const nextIds = buildNextAssignedBundleIds(
          assignmentMap[classId],
          selectedBundleId,
          assignToSelected
        );
        await applyAssignment(classId, nextIds);
      }
      setSelectedClassIds([]);
    },
    [applyAssignment, assignmentMap, selectedBundleId, selectedClassIds]
  );

  return (
    <div className="space-y-6">
      {/* Header Overview Card */}
      <AdminSurface intensity="low" className="p-5 sm:p-6 bg-ui-surface border border-ui-border rounded-2xl shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-ui-fg bg-ui-surface-subtle border border-ui-border px-2 py-0.5 rounded-md">
                Active Add-on
              </span>
              <h2 className="text-base sm:text-lg font-bold text-ui-fg">
                {activeBundle?.name || "Untitled Add-on"}
              </h2>
            </div>
            <p className="text-xs font-medium text-ui-fg-muted">
              Select which classes should have this report add-on (traits, skills, and metrics) printed on their terminal report cards.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="px-3 py-1.5 rounded-xl bg-status-success-bg border border-status-success-border text-status-success-fg text-xs font-bold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-status-success-fg" />
              <span>{stats.assignedThis} of {stats.total} Classes Assigned</span>
            </div>
          </div>
        </div>

        {/* Filter and Search Bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-ui-border">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ui-fg-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search classes..."
              className="h-10 w-full rounded-xl border border-ui-border bg-ui-surface-subtle pl-9 pr-3 text-xs font-medium text-ui-fg outline-none transition focus:border-ui-accent-fg focus:bg-ui-surface placeholder:text-ui-fg-muted"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-ui-surface-subtle rounded-xl">
            {[
              { id: "all", label: `All (${stats.total})` },
              { id: "assigned_this", label: `This Add-on (${stats.assignedThis})` },
              { id: "assigned_other", label: `Other Add-ons (${stats.assignedOther})` },
              { id: "unassigned", label: `Unassigned (${stats.unassigned})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id as typeof filter)}
                className={`px-3 py-1.5 text-xs font-bold transition-all rounded-lg ${
                  filter === tab.id
                    ? "bg-ui-surface text-ui-fg shadow-xs border border-ui-border font-extrabold"
                    : "text-ui-fg-muted hover:text-ui-fg"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </AdminSurface>

      {/* Batch Actions Bar */}
      {selectedClassIds.length > 0 && (
        <div className="p-3.5 bg-ui-surface-subtle border border-ui-border rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-xs animate-in fade-in slide-in-from-top-2 duration-300">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg bg-ui-accent text-ui-accent-contrast font-black text-xs flex items-center justify-center">
              {selectedClassIds.length}
            </span>
            <span className="text-xs font-bold text-ui-fg">
              {selectedClassIds.length === 1 ? "Class selected" : "Classes selected"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedClassIds([])}
              className="px-3 py-1.5 rounded-xl border border-ui-border bg-ui-surface hover:bg-ui-surface-subtle text-xs font-bold text-ui-fg-muted transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleBulkApply(false)}
              className="px-3.5 py-1.5 rounded-xl border border-status-error-border bg-ui-surface hover:bg-status-error-bg text-xs font-bold text-status-error-fg transition-colors cursor-pointer"
            >
              Remove from Selected
            </button>
            <button
              type="button"
              onClick={() => handleBulkApply(true)}
              className="px-4 py-1.5 rounded-xl bg-ui-accent hover:bg-ui-accent text-ui-accent-contrast text-xs font-bold shadow-xs active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Assign to Selected</span>
            </button>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="p-3 rounded-xl bg-status-error-bg border border-status-error-border text-xs font-bold text-status-error-fg flex items-center justify-between">
          <span>{errorMessage}</span>
          <button type="button" onClick={() => setErrorMessage(null)}>
            <X className="w-4 h-4 text-status-error-fg" />
          </button>
        </div>
      )}

      {/* Class Allocation Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectAllFiltered(filteredClasses.map((c) => c.id))}
              className="flex items-center gap-2 text-xs font-bold text-ui-fg-muted hover:text-ui-fg transition-colors cursor-pointer"
            >
              {filteredClasses.length > 0 &&
              filteredClasses.every((c) => selectedClassIds.includes(c.id)) ? (
                <CheckCircle2 className="w-4 h-4 text-ui-fg" />
              ) : (
                <Circle className="w-4 h-4 text-ui-fg-muted" />
              )}
              <span>Select All Visible ({filteredClasses.length})</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredClasses.map((classItem) => {
            const assignment = assignmentMap[classItem.id];
            const assignedBundleIds = assignment?.bundleAssignments.map((e) => e.bundleId) ?? [];
            const isAssignedToThis = selectedBundleId ? assignedBundleIds.includes(selectedBundleId) : false;
            const isSelected = selectedClassIds.includes(classItem.id);
            const isWorking = workingClassIds.includes(classItem.id);

            const otherBundleNames = assignment?.bundleAssignments
              .filter((e) => e.bundleId !== selectedBundleId)
              .map((e) => e.bundleName) ?? [];

            return (
              <div
                key={classItem.id}
                className={`p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
                  isAssignedToThis
                    ? "bg-ui-surface border-ui-accent-fg shadow-sm ring-1 ring-ui-accent-fg"
                    : "bg-ui-surface border-ui-border hover:border-ui-border shadow-2xs"
                } ${isSelected ? "ring-2 ring-ui-accent-fg" : ""}`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleSelect(classItem.id)}
                      className="flex items-center gap-2.5 text-left group cursor-pointer"
                    >
                      {isSelected ? (
                        <CheckCircle2 className="w-4 h-4 text-ui-fg shrink-0" />
                      ) : (
                        <Circle className="w-4 h-4 text-ui-fg-muted group-hover:text-ui-fg-muted shrink-0 transition-colors" />
                      )}
                      <div className="space-y-0.5">
                        <h4 className="text-xs font-bold text-ui-fg group-hover:text-ui-fg-muted transition-colors">
                          {classItem.name}
                        </h4>
                        <span className="text-[10px] font-medium text-ui-fg-muted block">
                          Academic Class Arm
                        </span>
                      </div>
                    </button>

                    {isWorking && (
                      <Loader2 className="w-3.5 h-3.5 text-ui-fg-muted animate-spin shrink-0" />
                    )}
                  </div>

                  {/* Badges */}
                  <div className="flex flex-wrap gap-1 pt-1">
                    {isAssignedToThis ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-status-success-bg border border-status-success-border text-[10px] font-bold text-status-success-fg">
                        <Check className="w-3 h-3 text-status-success-fg" />
                        <span>Active on Report Card</span>
                      </span>
                    ) : otherBundleNames.length > 0 ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-status-warning-bg border border-status-warning-border text-[10px] font-medium text-status-warning-fg">
                        Has {otherBundleNames.join(", ")}
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-ui-surface-subtle text-[10px] font-medium text-ui-fg-muted">
                        No Add-on Assigned
                      </span>
                    )}
                  </div>
                </div>

                {/* 1-Click Action Button */}
                <div className="pt-2 border-t border-ui-border">
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={() => handleToggleThisBundle(classItem.id)}
                    className={`w-full h-9 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer ${
                      isAssignedToThis
                        ? "bg-status-success-bg hover:bg-status-error-bg text-status-success-fg hover:text-status-error-fg border border-status-success-border hover:border-status-error-border"
                        : "bg-ui-accent hover:bg-ui-accent text-ui-accent-contrast shadow-xs"
                    }`}
                  >
                    {isAssignedToThis ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Assigned (Click to Remove)</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>Assign to Class</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {filteredClasses.length === 0 && (
          <div className="py-16 text-center bg-ui-surface border border-ui-border rounded-2xl space-y-2">
            <GraduationCap className="w-8 h-8 text-ui-fg-muted mx-auto" />
            <p className="text-xs font-bold text-ui-fg">No classes found</p>
            <p className="text-xs text-ui-fg-muted">
              {search ? "No classes match your search query." : "No classes are registered in this academic system."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
});
