"use client";

import Link from "next/link";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { useMutation,useQuery } from "convex/react";
import {
Archive,
BookMarked,
BookOpenText,
CalendarDays,
CalendarRange,
Filter,
FolderArchive,
GraduationCap,
Search,
ShieldCheck,
Users
} from "lucide-react";
import { useDeferredValue,useEffect,useMemo,useState } from "react";

import { AdminHeader } from "@/components/ui/AdminHeader";
import { AdminSheet } from "@/components/ui/AdminSheet";
import { AdminSurface } from "@/components/ui/AdminSurface";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { StatGroup } from "@/components/ui/StatGroup";
import { ArchivedRecordDetail } from "./components/ArchivedRecordDetail";
import { ArchivedRecordsFilters } from "./components/ArchivedRecordsFilters";
import { ArchivedRecordsList } from "./components/ArchivedRecordsList";
import type { ArchivedRecordItem,ArchivedRecordsSummary,ArchiveFilterType } from "./components/types";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";

interface ArchivedRecordsQueryResult {
  summary: ArchivedRecordsSummary;
  records: ArchivedRecordItem[];
}

function LoadingShell() {
  return (
    <div className="space-y-4 p-4 md:p-8">
      <div className="h-24 rounded-2xl bg-slate-100/50 animate-pulse" />
      <div className="h-64 rounded-2xl bg-slate-100/50 animate-pulse" />
    </div>
  );
}

export default function ArchivedRecordsPage() {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready"
    ? workspaceAccess.branch.schoolId as Id<"schools">
    : undefined;
  const canManageAssetArchive = useQuery(
    api.functions.academic.rbac.hasViewerCapability,
    schoolId ? { schoolId, capability: "assets.archive.manage" } : "skip",
  );
  const archiveData = useQuery(
    "functions/academic/archiveRecords:listArchivedRecords" as never
  ) as ArchivedRecordsQueryResult | undefined;
  
  const restoreSchoolAdmin = useMutation("functions/academic/adminLeadership:restoreSchoolAdmin" as never);
  const setStaffAccountArchive = useMutation(api.functions.academic.academicSetup.setStaffAccountArchive);
  const restoreTeacher = useMutation("functions/academic/academicSetup:restoreTeacher" as never);
  const restoreSession = useMutation("functions/academic/academicSetup:restoreSession" as never);
  const restoreClass = useMutation("functions/academic/academicSetup:restoreClass" as never);
  const restoreSubject = useMutation("functions/academic/academicSetup:restoreSubject" as never);
  const restoreStudent = useMutation("functions/academic/studentEnrollment:restoreStudent" as never);
  const restoreEvent = useMutation("functions/academic/events:restoreEvent" as never);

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
        case "admin": await restoreSchoolAdmin({ adminId: selectedRecord.recordId as never }); break;
        case "staff":
          if (!schoolId) throw new Error("Select the school first.");
          await setStaffAccountArchive({
            schoolId,
            userId: selectedRecord.recordId as Id<"users">,
            archived: false,
          });
          break;
        case "teacher": await restoreTeacher({ teacherId: selectedRecord.recordId as never }); break;
        case "session": await restoreSession({ sessionId: selectedRecord.recordId as never }); break;
        case "class": await restoreClass({ classId: selectedRecord.recordId as never }); break;
        case "subject": await restoreSubject({ subjectId: selectedRecord.recordId as never }); break;
        case "student": await restoreStudent({ studentId: selectedRecord.recordId as never }); break;
        case "event": await restoreEvent({ eventId: selectedRecord.recordId as never }); break;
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
    <div className="lg:h-full lg:min-h-0 lg:overflow-hidden flex flex-col bg-slate-50/50">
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
            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {restoreError}
          </p>
        )}
      </ConfirmationModal>

      {/* Mobile Audit Sheet */}
      <AdminSheet
        isOpen={Boolean(selectedRecord) && isMobile}
        onClose={() => setSelectedRecord(null)}
        title="Audit Inspector"
        description="Review archived record details."
      >
        {activeRecord && (
          <ArchivedRecordDetail
            record={activeRecord}
            onRestore={handleRestoreRecord}
            onClose={() => setSelectedRecord(null)}
            isRestoring={isRestoring}
            variant="sheet"
          />
        )}
      </AdminSheet>

      <div className="relative flex-1 flex flex-col lg:flex-row-reverse min-h-0 overflow-hidden">
        {/* Mobile Stats: Fixed at top of scroll on mobile only */}
        <div className="lg:hidden bg-white/60 backdrop-blur-xl border-b border-slate-100 p-4 shrink-0 shadow-sm">
          <StatGroup
            variant="double-row"
            stats={[
              { label: "Total", value: archiveData.summary.totalArchived, icon: <Archive /> },
              { label: "Admins", value: archiveData.summary.archivedAdmins, icon: <ShieldCheck /> },
              { label: "Teachers", value: archiveData.summary.archivedTeachers, icon: <Users /> },
              { label: "Students", value: archiveData.summary.archivedStudents, icon: <GraduationCap /> },
              { label: "Classes", value: archiveData.summary.archivedClasses, icon: <FolderArchive /> },
              { label: "Subjects", value: archiveData.summary.archivedSubjects, icon: <BookMarked /> },
              { label: "Sessions", value: archiveData.summary.archivedSessions, icon: <CalendarDays /> },
              { label: "Events", value: archiveData.summary.archivedEvents, icon: <CalendarRange /> },
              { label: "Knowledge", value: archiveData.summary.archivedKnowledgeMaterials, icon: <BookOpenText /> },
            ]}
          />
        </div>

        {/* Sidebar Bucket: Desktop Detail View & Global Filters */}
        <aside className="w-full lg:w-[380px] lg:h-full lg:overflow-y-auto border-l bg-white/40 backdrop-blur-xl custom-scrollbar shrink-0">
          <div className="p-4 md:p-8 space-y-8">
            <div className="hidden lg:block">
              {selectedRecord ? (
                <ArchivedRecordDetail
                  record={selectedRecord}
                  onRestore={handleRestoreRecord}
                  onClose={() => setSelectedRecord(null)}
                  isRestoring={isRestoring}
                />
              ) : (
                <div className="space-y-8 animate-in fade-in duration-500">
                  <div className="space-y-1 px-1">
                    <div className="flex items-center gap-2 text-[10px] font-bold text-blue-600 uppercase tracking-[0.2em]">
                      <Search size={10} />
                      Directory Lookup
                    </div>
                    <h3 className="text-xs lg:text-sm font-bold text-slate-900 tracking-tight">Search Archive</h3>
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

                  <div className="pt-6 border-t border-slate-200/60 px-1">
                    <div className="flex items-center gap-2 text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em]">
                      <Filter size={10} />
                      Audit Context
                    </div>
                    <p className="mt-2 text-[10px] leading-relaxed font-medium text-slate-400">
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
        <main className="flex-1 lg:h-full lg:overflow-y-auto custom-scrollbar">
          <div className="max-w-[1200px] mx-auto px-4 py-6 md:px-8 md:py-10 space-y-8">
            <div className="space-y-6 md:space-y-8">
              {/* Desktop-only Stats */}
              <div className="hidden lg:block">
                <StatGroup
                  variant="wrap"
                  stats={[
                    { label: "Total", value: archiveData.summary.totalArchived, icon: <Archive /> },
                    { label: "Admins", value: archiveData.summary.archivedAdmins, icon: <ShieldCheck /> },
                    { label: "Teachers", value: archiveData.summary.archivedTeachers, icon: <Users /> },
                    { label: "Students", value: archiveData.summary.archivedStudents, icon: <GraduationCap /> },
                    { label: "Classes", value: archiveData.summary.archivedClasses, icon: <FolderArchive /> },
                    { label: "Subjects", value: archiveData.summary.archivedSubjects, icon: <BookMarked /> },
                    { label: "Sessions", value: archiveData.summary.archivedSessions, icon: <CalendarDays /> },
                    { label: "Events", value: archiveData.summary.archivedEvents, icon: <CalendarRange /> },
                    { label: "Knowledge", value: archiveData.summary.archivedKnowledgeMaterials, icon: <BookOpenText /> },
                  ]}
                />
              </div>
              <AdminHeader title="Archive Audit" />
              {canManageAssetArchive === undefined ? (
                <span className="text-slate-500">Loading asset access…</span>
              ) : (
                <Link href={canManageAssetArchive ? "/admin/assets/archive" : "/admin/assets"}>
                  {canManageAssetArchive
                    ? "School Asset Archive and Trash (separate from academic records)"
                    : "School Asset Library (separate from academic records)"}
                </Link>
              )}
            </div>


            {hasInvalidDateRange && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 text-xs font-medium text-amber-800 flex items-center gap-3">
                <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                The archive date range is logically inconsistent. Please re-check from/to values.
              </div>
            )}

            <AdminSurface intensity="low" className="overflow-hidden border-slate-950/5">
               <ArchivedRecordsList
                records={filteredRecords}
                onSelectRecord={setSelectedRecord}
              />
            </AdminSurface>
          </div>
        </main>
      </div>
    </div>
  );
}
