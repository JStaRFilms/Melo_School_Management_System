"use client";

import Link from "next/link";
import { getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { useDirtyForm } from "@school/shared/drafts";
import { useMutation,useQuery } from "convex/react";
import { Filter, Search } from "lucide-react";
import { useDeferredValue,useEffect,useMemo,useState } from "react";

import { MetricCard, PageHeader, WorkspacePanel, workspaceContentClass } from "@school/ui";
import { AdminSheet } from "@/components/ui/AdminSheet";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { ArchivedRecordDetail } from "./components/ArchivedRecordDetail";
import { ArchivedRecordsFilters } from "./components/ArchivedRecordsFilters";
import { ArchivedRecordsList } from "./components/ArchivedRecordsList";
import type { ArchivedRecordItem,ArchiveFilterType } from "./components/types";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";

function LoadingShell() {
  return (
    <div className="space-y-4 p-4 md:p-8">
      <div className="h-24 rounded-2xl bg-ui-surface-subtle animate-pulse" />
      <div className="h-64 rounded-2xl bg-ui-surface-subtle animate-pulse" />
    </div>
  );
}

export default function ArchivedRecordsPage() {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  if (workspaceAccess?.state !== "ready") return <LoadingShell />;
  const schoolId = workspaceAccess.branch.schoolId as Id<"schools">;
  return <BranchArchive key={`${schoolId}:${workspaceAccess.compatibility.legacyUserId}:${Boolean(selectedSchoolId)}`}
    schoolId={schoolId} explicitSelection={Boolean(selectedSchoolId)}
    canManageAssetArchive={hasEffectiveCapability(workspaceAccess, "assets.archive.manage")} />;
}

function BranchArchive({ schoolId, explicitSelection, canManageAssetArchive }: {
  schoolId: Id<"schools">;
  explicitSelection: boolean;
  canManageAssetArchive: boolean;
}) {
  // The unselected archive retains legacy admin access; selected branches also require audit permission.
  const archiveData = useQuery(api.functions.academic.archiveRecords.listArchivedRecords, explicitSelection ? { schoolId } : {});
  const restoreSchoolAdmin = useMutation(api.functions.academic.adminLeadership.restoreSchoolAdmin);
  const setStaffAccountArchive = useMutation(api.functions.academic.academicSetup.setStaffAccountArchive);
  const restoreTeacher = useMutation(api.functions.academic.academicSetup.restoreTeacher);
  const restoreSession = useMutation(api.functions.academic.academicSetup.restoreSession);
  const restoreClass = useMutation(api.functions.academic.academicSetup.restoreClass);
  const restoreSubject = useMutation(api.functions.academic.academicSetup.restoreSubject);
  const restoreStudent = useMutation(api.functions.academic.studentEnrollment.restoreStudent);
  const restoreEvent = useMutation(api.functions.academic.events.restoreEvent);

  const [activeType, setActiveType] = useState<ArchiveFilterType>("all");
  const [searchValue, setSearchValue] = useState("");
  const deferredSearch = useDeferredValue(searchValue);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedRecord, setSelectedRecord] = useState<ArchivedRecordItem | null>(null);
  const [activeRecord, setActiveRecord] = useState<ArchivedRecordItem | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const [isMobile, setIsMobile] = useState(false);
  useDirtyForm({ name: "Archived record restore", isDirty: isRestoring, discard: () => {
    if (isRestoring) throw new Error("Wait for the record restore to finish.");
  } });

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 1024);
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  // Hybrid Sync: Ensure detail view doesn't collapse during close animation
  useEffect(() => {
    if (selectedRecord) {
      setActiveRecord(selectedRecord);
    }
  }, [selectedRecord]);

  // Smart Focus: Auto-scroll to selected card on mobile
  useEffect(() => {
    if (selectedRecord && typeof window !== "undefined" && window.innerWidth < 1024) {
      const scrollTimer = setTimeout(() => {
        const element = document.getElementById("record-" + selectedRecord.id);
        if (element) {
          const yOffset = -120;
          const y = element.getBoundingClientRect().top + window.scrollY + yOffset;
          window.scrollTo({ top: y, behavior: "smooth" });
        }
      }, 150);
      return () => clearTimeout(scrollTimer);
    }
  }, [selectedRecord]);

  const normalizedSearch = deferredSearch.trim().toLowerCase();
  const hasInvalidDateRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  const handleRestoreRecord = () => {
    setRestoreError("");
    setRestoreOpen(true);
  };

  const executeRestoreRecord = async () => {
    if (!selectedRecord) return;
    setIsRestoring(true);

    try {
      switch (selectedRecord.type) {
        case "admin": await restoreSchoolAdmin({ schoolId, adminId: selectedRecord.recordId as Id<"users"> }); break;
        case "staff":
          await setStaffAccountArchive({
            schoolId,
            userId: selectedRecord.recordId as Id<"users">,
            archived: false,
          });
          break;
        case "teacher": await restoreTeacher({ schoolId, teacherId: selectedRecord.recordId as Id<"users"> }); break;
        case "session": await restoreSession({ schoolId, sessionId: selectedRecord.recordId as Id<"academicSessions"> }); break;
        case "class": await restoreClass({ schoolId, classId: selectedRecord.recordId as Id<"classes"> }); break;
        case "subject": await restoreSubject({ schoolId, subjectId: selectedRecord.recordId as Id<"subjects"> }); break;
        case "student": await restoreStudent({ schoolId, studentId: selectedRecord.recordId as Id<"students"> }); break;
        case "event": await restoreEvent({ schoolId, eventId: selectedRecord.recordId as Id<"schoolEvents"> }); break;
        case "knowledgeMaterial": throw new Error("Restore knowledge materials from the Knowledge Library for now.");
        default: throw new Error("Unsupported record type");
      }
      const label = selectedRecord.typeLabel;
      setRestoreOpen(false);
      setSelectedRecord(null);
      appToast.success("Operation Successful", { description: `${label} restored successfully.` });
    } catch (err) {
      const message = getUserFacingErrorMessage(err, "Failed to restore record");
      setRestoreError(message);
      appToast.error("Operation Failed", { description: message });
    } finally {
      setIsRestoring(false);
    }
  };

  const filteredRecords = useMemo(
    () => archiveData?.records.filter((record) => {
      if (activeType !== "all" && record.type !== activeType) return false;
      if (hasInvalidDateRange) return false;
      const archivedDay = new Date(record.archivedAt).toISOString().slice(0, 10);
      if (dateFrom && archivedDay < dateFrom) return false;
      if (dateTo && archivedDay > dateTo) return false;
      if (!normalizedSearch) return true;
      const haystacks = [record.name, record.subtitle ?? "", record.typeLabel, record.archivedByName ?? "", record.statusNote, record.linkedHistory, ...record.detailFields.map(f => `${f.label} ${f.value}`)];
      return haystacks.some(v => v.toLowerCase().includes(normalizedSearch));
    }) ?? [],
    [activeType, archiveData?.records, dateFrom, dateTo, hasInvalidDateRange, normalizedSearch]
  );

  if (archiveData === undefined) return <LoadingShell />;

  return (
    <div className="lg:h-full lg:min-h-0 lg:overflow-hidden flex flex-col bg-ui-surface-subtle">
      <style jsx>{`
        :global(.custom-scrollbar::-webkit-scrollbar) {
          width: 4px;
        }

        :global(.custom-scrollbar::-webkit-scrollbar-thumb) {
          background: transparent;
        }

        :global(.custom-scrollbar:hover::-webkit-scrollbar-thumb) {
          background: rgba(15, 23, 42, 0.1);
        }
      `}</style>

      <ConfirmationModal
        isOpen={restoreOpen}
        onClose={() => setRestoreOpen(false)}
        onConfirm={() => void executeRestoreRecord()}
        title={`Restore ${selectedRecord?.name ?? "record"}`}
        description="Restore removes the archive restriction. It does not re-enroll a student or rehire a staff member. Independent access restrictions still apply."
        confirmLabel="Restore record"
        isLoading={isRestoring}
      >
        {restoreError && (
          <p
            role="alert"
            className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-fg"
          >
            {restoreError}
          </p>
        )}
      </ConfirmationModal>

      {/* Mobile Audit Sheet */}
      <AdminSheet
        isOpen={Boolean(selectedRecord) && isMobile}
        onClose={() => setSelectedRecord(null)}
        title="Archived record"
        description="Review archived record details."
      >
        {activeRecord && (
          <ArchivedRecordDetail
            record={activeRecord}
            schoolId={schoolId}
            onRestore={handleRestoreRecord}
            onClose={() => setSelectedRecord(null)}
            isRestoring={isRestoring}
            variant="sheet"
          />
        )}
      </AdminSheet>

      <div className="relative flex-1 flex flex-col lg:flex-row-reverse min-h-0 overflow-hidden">
        {/* Mobile Stats: Fixed at top of scroll on mobile only */}
        <div className="lg:hidden bg-ui-surface backdrop-blur-xl border-b border-ui-border p-4 shrink-0 shadow-sm">
          <div className="grid grid-cols-3 gap-2 min-[540px]:grid-cols-4 xl:grid-cols-5">
            <MetricCard compact label="Total" value={String(archiveData.summary.totalArchived)} />
            <MetricCard compact label="Admins" value={String(archiveData.summary.archivedAdmins)} />
            <MetricCard compact label="Teachers" value={String(archiveData.summary.archivedTeachers)} />
            <MetricCard compact label="Students" value={String(archiveData.summary.archivedStudents)} />
            <MetricCard compact label="Classes" value={String(archiveData.summary.archivedClasses)} />
            <MetricCard compact label="Subjects" value={String(archiveData.summary.archivedSubjects)} />
            <MetricCard compact label="Sessions" value={String(archiveData.summary.archivedSessions)} />
            <MetricCard compact label="Events" value={String(archiveData.summary.archivedEvents)} />
            <MetricCard compact label="Knowledge" value={String(archiveData.summary.archivedKnowledgeMaterials)} />
          </div>
        </div>

        {/* Sidebar Bucket: Desktop Detail View & Global Filters */}
        <aside className="w-full lg:w-[380px] lg:h-full lg:overflow-y-auto border-t lg:border-t-0 lg:border-l border-ui-border bg-ui-bg custom-scrollbar shrink-0">
          <div className="p-4 md:p-8 space-y-8">
            <div className="hidden lg:block">
              {selectedRecord ? (
                <ArchivedRecordDetail
                  record={selectedRecord}
                  schoolId={schoolId}
                  onRestore={handleRestoreRecord}
                  onClose={() => setSelectedRecord(null)}
                  isRestoring={isRestoring}
                />
              ) : (
                <div className="space-y-8 animate-in fade-in duration-500">
                  <div className="space-y-1 px-1">
                    <div className="flex items-center gap-2 text-[10px] font-bold text-status-info-fg uppercase tracking-[0.2em]">
                      <Search size={10} />
                      Directory Lookup
                    </div>
                    <h3 className="text-xs lg:text-sm font-bold text-ui-fg tracking-tight">Search Archive</h3>
                  </div>

                  <ArchivedRecordsFilters
                    activeType={activeType}
                    searchValue={searchValue}
                    dateFrom={dateFrom}
                    dateTo={dateTo}
                    onTypeChange={setActiveType}
                    onSearchChange={setSearchValue}
                    onDateFromChange={setDateFrom}
                    onDateToChange={setDateTo}
                  />

                  <div className="pt-6 border-t border-ui-border px-1">
                    <div className="flex items-center gap-2 text-[10px] font-bold text-ui-fg-muted uppercase tracking-[0.2em]">
                      <Filter size={10} />
                      Audit Context
                    </div>
                    <p className="mt-2 text-[10px] leading-relaxed font-medium text-ui-fg-muted">
                      Filter by date or record type to isolate historical academic snapshots for compliance and reporting.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Mobile Filters (Only if no record selected) */}
            <div className="lg:hidden">
              {!selectedRecord && (
                <div className="space-y-8">
                  <ArchivedRecordsFilters
                    activeType={activeType}
                    searchValue={searchValue}
                    dateFrom={dateFrom}
                    dateTo={dateTo}
                    onTypeChange={setActiveType}
                    onSearchChange={setSearchValue}
                    onDateFromChange={setDateFrom}
                    onDateToChange={setDateTo}
                  />
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="min-w-0 flex-1 lg:h-full lg:overflow-y-auto custom-scrollbar">
          <div className={workspaceContentClass}>
            <div className="space-y-6 md:space-y-8">
              {/* Desktop-only Stats */}
              <div className="hidden lg:block">
                <div className="grid grid-cols-3 gap-2 min-[540px]:grid-cols-4 xl:grid-cols-5">
                  <MetricCard compact label="Total" value={String(archiveData.summary.totalArchived)} />
                  <MetricCard compact label="Admins" value={String(archiveData.summary.archivedAdmins)} />
                  <MetricCard compact label="Teachers" value={String(archiveData.summary.archivedTeachers)} />
                  <MetricCard compact label="Students" value={String(archiveData.summary.archivedStudents)} />
                  <MetricCard compact label="Classes" value={String(archiveData.summary.archivedClasses)} />
                  <MetricCard compact label="Subjects" value={String(archiveData.summary.archivedSubjects)} />
                  <MetricCard compact label="Sessions" value={String(archiveData.summary.archivedSessions)} />
                  <MetricCard compact label="Events" value={String(archiveData.summary.archivedEvents)} />
                  <MetricCard compact label="Knowledge" value={String(archiveData.summary.archivedKnowledgeMaterials)} />
                </div>
              </div>
              <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" eyebrow="People / Archived records" title="Archived records" description="Find archived records and review their history." />
              <Link href={canManageAssetArchive ? "/admin/assets/archive" : "/admin/assets"}>
                {canManageAssetArchive
                  ? "School Asset Archive and Trash (separate from academic records)"
                  : "School Asset Library (separate from academic records)"}
              </Link>
            </div>


            {hasInvalidDateRange && (
              <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-xs font-medium text-status-warning-fg flex items-center gap-3">
                <span className="h-2 w-2 rounded-full bg-status-warning-bg animate-pulse" />
                The end date must be on or after the start date.
              </div>
            )}

            <WorkspacePanel compact title="Archive directory">
               <ArchivedRecordsList
                records={filteredRecords}
                onSelectRecord={setSelectedRecord}
              />
            </WorkspacePanel>
          </div>
        </main>
      </div>
    </div>
  );
}
