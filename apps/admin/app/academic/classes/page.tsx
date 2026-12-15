"use client";

import { PageHeader, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { AdminSheet } from "@/components/ui/AdminSheet";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { StatGroup } from "@/components/ui/StatGroup";
import { getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { useMutation, useQuery } from "convex/react";
import {
  Database,
  LayoutGrid,
  Search,
  Sparkles,
  ChevronDown,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useDeferredValue, useEffect, useMemo, useState } from "react";
import { ClassCreationForm } from "./components/ClassCreationForm";
import { ClassEditForm } from "./components/ClassEditForm";
import { ClassSection } from "./components/ClassSection";

type AcademicSession = {
  _id: string;
  name: string;
  startDate: number;
  endDate: number;
  isActive: boolean;
  createdAt: number;
};

type ClassSummary = {
  _id: string;
  name: string;
  level: string;
  gradeName?: string;
  classLabel?: string;
  formTeacherId?: string;
  formTeacherName?: string;
  subjectNames: string[];
  studentCount: number;
  createdAt: number;
};

type Subject = {
  _id: string;
  name: string;
  code: string;
};

type ClassOffering = {
  _id: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  teacherId?: string;
  teacherName?: string;
};

export default function ClassesPage() {
  return <Suspense fallback={<p role="status">Loading classes…</p>}><ClassesSelection /></Suspense>;
}

function ClassTermPicker({ terms, value, onChange }: { terms: { id: string; name: string }[]; value: string; onChange: (id: string) => void }) {
  return <label className="text-sm font-bold text-ui-fg">Term
    <select className={`${workspaceInputClass} ml-2 w-auto max-w-full`} value={value} onChange={event => onChange(event.target.value)}>
      <option value="" disabled>Choose a term</option>
      {terms.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select>
  </label>;
}

function ClassesSelection() {
  const params = useSearchParams();
  const { activeBranchId: schoolId } = useActiveBranch();
  if (!schoolId) return null;
  if (isDifferentClassBranch(params, schoolId)) return <UnavailableClassSelection href="/academic/classes" />;
  const classId = params.get("classId"), sessionId = params.get("sessionId"), termId = params.get("termId");
  return <ClassesWorkspace key={JSON.stringify([schoolId, classId, sessionId, termId])} schoolId={schoolId} initialClass={classId} initialSession={sessionId} initialTerm={termId} />;
}

function ClassesWorkspace({ schoolId, initialClass, initialSession, initialTerm }: {
  schoolId: Id<"schools">; initialClass: string | null; initialSession: string | null; initialTerm: string | null;
}) {
  const router = useRouter();
  const sessions = useQuery("functions/academic/academicSetup:listSessions" as never, { schoolId } as never) as AcademicSession[] | undefined;
  const [sessionChoice, setSessionChoice] = useState(initialSession);
  const [termChoice, setTermChoice] = useState(initialTerm);
  const currentSession = sessionChoice !== null ? sessions?.find(row => row._id === sessionChoice)
    : sessions?.find(row => row.isActive) ?? sessions?.[0];
  const selectedSessionId = currentSession?._id;
  const terms = useQuery(api.functions.academic.adminSelectors.getTermsBySession, selectedSessionId
    ? { schoolId, sessionId: selectedSessionId as Id<"academicSessions">, excludeArchived: true } : "skip");
  const term = terms?.find(row => row.id === termChoice) ?? (terms?.length === 1 && termChoice === null ? terms[0] : undefined);

  const classes = useQuery(
    "functions/academic/academicSetup:listClasses" as never,
    !sessions || (sessionChoice !== null && !currentSession) ? "skip" : selectedSessionId ? ({ schoolId, sessionId: selectedSessionId } as never) : ({ schoolId } as never)
  ) as ClassSummary[] | undefined;
  const subjects = useQuery("functions/academic/academicSetup:listSubjects" as never, { schoolId } as never) as Subject[] | undefined;
  const { workspaceAccess } = useAuth();
  const canViewTeachers = hasEffectiveCapability(workspaceAccess, "staff.list.view");
  const teacherRows = useQuery(api.functions.academic.academicSetup.listTeachers,
    canViewTeachers ? { schoolId } : "skip");
  const teachers = teacherRows ?? [];

  const createClass = useMutation("functions/academic/academicSetup:createClass" as never);
  const backfillClassNaming = useMutation("functions/academic/academicSetup:backfillClassNaming" as never);
  const updateClass = useMutation("functions/academic/academicSetup:updateClass" as never);
  const archiveClass = useMutation("functions/academic/academicSetup:archiveClass" as never);
  const setClassSubjects = useMutation("functions/academic/academicSetup:setClassSubjects" as never);
  const assignTeacherToClassSubject = useMutation("functions/academic/academicSetup:assignTeacherToClassSubject" as never);

  const [search, setSearch] = useState("");
  const [classChoice, setSelectedClassId] = useState(initialClass);
  const selectedClassId = classes?.find(row => row._id === classChoice)?._id ?? null;
  const [builderLevel, setBuilderLevel] = useState<string>("Nursery");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [classToArchive, setClassToArchive] = useState<ClassSummary | null>(null);
  const [hasRequestedBackfill, setHasRequestedBackfill] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [mobileEditorOpen, setMobileEditorOpen] = useState(false);

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 1024);
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  useEffect(() => {
    if (!classes || classes.length === 0 || hasRequestedBackfill ||
      (classChoice !== null && !selectedClassId) || (termChoice !== null && !term)) return;
    let cancelled = false;

    const runBackfill = async () => {
      try {
        await backfillClassNaming({ schoolId } as never);
      } catch (error) {
        console.error("backfillClassNaming failed", error);
      } finally {
        if (!cancelled) {
          setHasRequestedBackfill(true);
        }
      }
    };

    void runBackfill();
    return () => {
      cancelled = true;
    };
  }, [backfillClassNaming, schoolId, classes, hasRequestedBackfill, classChoice, selectedClassId, termChoice, term]);

  const showNotice = (notice: { tone: "success" | "error"; title?: string; message: string }) => {
    const title = notice.title ?? (notice.tone === "success" ? "Success" : "Something went wrong");

    if (notice.tone === "success") {
      appToast.success(title, { description: notice.message });
      return;
    }

    appToast.error(title, { description: notice.message });
  };

  const deferredSearch = useDeferredValue(search);
  const filteredClasses = useMemo(() => {
    if (!classes) return [];
    const query = deferredSearch.trim().toLowerCase();
    const sorted = [...classes].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    );
    if (!query) return sorted;
    return sorted.filter(
      (c) => 
        c.name.toLowerCase().includes(query) || 
        c.gradeName?.toLowerCase().includes(query) ||
        c.classLabel?.toLowerCase().includes(query) ||
        c.formTeacherName?.toLowerCase().includes(query)
    );
  }, [deferredSearch, classes]);

  const currentClass = useMemo(
    () => classes?.find((c) => c._id === selectedClassId) ?? null,
    [classes, selectedClassId]
  );

  const currentOfferings = useQuery(
    "functions/academic/academicSetup:getClassSubjects" as never,
    selectedClassId && (termChoice === null || term) ? ({ schoolId, classId: selectedClassId } as never) : "skip"
  ) as ClassOffering[] | undefined;

  const [activeClass, setActiveClass] = useState<ClassSummary | null>(null);
  const [isEditorDirty, setIsEditorDirty] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<(() => void) | null>(null);
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);

  useEffect(() => {
    if (currentClass) setActiveClass(currentClass);
  }, [currentClass]);

  useEffect(() => {
    if (!selectedClassId) setIsEditorDirty(false);
  }, [selectedClassId]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isEditorDirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isEditorDirty]);

  const guardUnsavedAction = (action: () => void) => {
    if (selectedClassId && isEditorDirty) {
      setPendingNavigation(() => action);
      setShowUnsavedModal(true);
    } else {
      action();
    }
  };

  const openClass = (id: string) => guardUnsavedAction(() => {
    setSelectedClassId(id);
    setMobileEditorOpen(true);
  });
  const closeMobileEditor = () => guardUnsavedAction(() => setMobileEditorOpen(false));

  useEffect(() => {
    if (selectedClassId && mobileEditorOpen && window.innerWidth < 1024) {
      const scrollTimer = setTimeout(() => {
        const element = document.getElementById(`class-${selectedClassId}`);
        if (element) {
          const yOffset = -120;
          const y = element.getBoundingClientRect().top + window.scrollY + yOffset;
          window.scrollTo({ top: y, behavior: "smooth" });
        }
      }, 100);
      return () => clearTimeout(scrollTimer);
    }
  }, [selectedClassId, mobileEditorOpen]);

  const handleRequestCreate = (level: string = "Nursery") => {
    setSelectedClassId(null);
    setMobileEditorOpen(false);
    setBuilderLevel(level);
    setIsEditorDirty(false);
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      const builder = document.getElementById("class-builder-section");
      if (builder) {
        builder.scrollIntoView({ behavior: "smooth" });
      }
    }
  };

  const selectedSessionName = useMemo(() => {
    return (
      sessions?.find((s) => s._id === selectedSessionId)?.name ??
      sessions?.find((s) => s.isActive)?.name ??
      "Active Session"
    );
  }, [sessions, selectedSessionId]);

  const handleProvision = async (data: {
    gradeName: string;
    classLabel?: string;
    level: string;
    formTeacherId: string | null;
    subjectIds: string[];
  }) => {
    setIsSubmitting(true);
    try {
      const classId = (await createClass({
        schoolId,
        gradeName: data.gradeName,
        classLabel: data.classLabel || undefined,
        level: data.level,
        formTeacherId: data.formTeacherId || null,
        sessionId: selectedSessionId ? (selectedSessionId as never) : undefined,
      } as never)) as string;

      if (data.subjectIds.length > 0) {
        await setClassSubjects({
          schoolId,
          classId,
          subjectIds: data.subjectIds,
        } as never);
      }
      showNotice({ tone: "success", title: "Class Records Initialized", message: `New blueprint created for ${data.gradeName}.` });
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Provisioning Failed",
        message: getUserFacingErrorMessage(err, "Failed to create class.")
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdate = async (data: {
    gradeName: string;
    classLabel?: string;
    level: string;
    formTeacherId: string | null;
    subjectIds: string[];
  }) => {
    if (!selectedClassId) return;
    setIsSaving(true);
    try {
      await updateClass({
        schoolId,
        classId: selectedClassId,
        gradeName: data.gradeName,
        classLabel: data.classLabel || null,
        level: data.level,
        formTeacherId: canViewTeachers ? data.formTeacherId : undefined,
        sessionId: selectedSessionId ? (selectedSessionId as never) : undefined,
      } as never);

      await setClassSubjects({
        schoolId,
        classId: selectedClassId,
        subjectIds: data.subjectIds,
      } as never);

      setIsEditorDirty(false);
      showNotice({ tone: "success", title: "Class Records Updated", message: "Blueprint modifications saved successfully." });
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Update Failed",
        message: getUserFacingErrorMessage(err, "Failed to save modifications.")
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleArchivePrompt = (id: string) => {
    const classDoc = classes?.find(c => c._id === id);
    if (!classDoc) return;
    setClassToArchive(classDoc);
  };

  const executeArchive = async () => {
    if (!classToArchive) return;
    setIsArchiving(true);
    try {
      await archiveClass({ schoolId, classId: classToArchive._id } as never);
      if (selectedClassId === classToArchive._id) {
        setSelectedClassId(null);
      }
      setClassToArchive(null);
      showNotice({ tone: "success", title: "Class Archived", message: `${classToArchive.name} moved to historical archives.` });
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Archive Failed",
        message: getUserFacingErrorMessage(err, "Failed to archive record.")
      });
    } finally {
      setIsArchiving(false);
    }
  };

  const handleAssignTeacher = async (classId: string, subjectId: string, teacherId: string) => {
    if (!teacherId || !classId) return;
    try {
      await assignTeacherToClassSubject({
        schoolId,
        classId,
        subjectId,
        teacherId,
      } as never);
      showNotice({ tone: "success", title: "Assignment Saved", message: "Subject instructor updated." });
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Assignment Failed",
        message: getUserFacingErrorMessage(err, "Failed to update instructor.")
      });
    }
  };

  const nurseryClasses = useMemo(() => filteredClasses.filter(c => c.level === "Nursery"), [filteredClasses]);
  const primaryClasses = useMemo(() => filteredClasses.filter(c => c.level === "Primary"), [filteredClasses]);
  const secondaryClasses = useMemo(() => filteredClasses.filter(c => c.level === "Secondary"), [filteredClasses]);

  if ((sessionChoice !== null && sessions && !currentSession) ||
    (termChoice !== null && terms && !term) || (classChoice !== null && classes && !currentClass)) {
    return <UnavailableClassSelection href="/academic/classes" />;
  }
  if (classes === undefined || subjects === undefined || (canViewTeachers && teacherRows === undefined) || (termChoice !== null && !term)) {
    return (
      <div className="mx-auto max-w-[1600px] px-3 py-10 md:px-8">
        <div className="animate-pulse space-y-10">
          <div className="h-10 w-48 rounded-lg bg-ui-surface-subtle" />
          <div className="grid gap-10 lg:grid-cols-3">
             <div className="lg:col-span-2 space-y-8 h-96 rounded-xl bg-ui-surface-subtle" />
             <div className="h-96 rounded-xl bg-ui-surface-subtle" />
          </div>
        </div>
      </div>
    );
  }

  const canChangeTerm = terms && terms.length > 1;
  const classContext = currentClass && currentSession && term ? <ClassWorkspaceContext eyebrow="Academics / Classes"
    selection={{ schoolId, classId: currentClass._id, sessionId: currentSession._id, termId: term.id }}
    className={currentClass.name} sessionName={currentSession.name} termName={term.name}
    actions={(canChangeTerm || isMobile) && <>
      {canChangeTerm && <ClassTermPicker terms={terms} value={term.id} onChange={setTermChoice} />}
      {isMobile && <button className={workspaceControlClass} type="button" onClick={() => openClass(currentClass._id)}>Edit class</button>}
    </>}
    dirtyForm={{ name: "Class record", isDirty: isEditorDirty && !(isMobile && mobileEditorOpen), discard: () => {
      setSelectedClassId(null);
      setIsEditorDirty(false);
    } }} /> : null;
  const classStats = <StatGroup stats={[
    { label: "Active Units", value: classes.length, icon: <LayoutGrid className="h-4 w-4" /> },
    { label: "Curriculum Map", value: subjects.length, icon: <Sparkles className="h-4 w-4" /> },
  ]} />;

  return (
    <div className="relative min-h-full lg:h-full w-full flex flex-col lg:overflow-hidden bg-ui-bg/50">
      <div className="absolute inset-0 bg-ui-bg pointer-events-none" />

      {/* Confirmation Modal for Archiving */}
      <ConfirmationModal
        isOpen={Boolean(classToArchive)}
        onClose={() => setClassToArchive(null)}
        onConfirm={executeArchive}
        title={`Archive ${classToArchive?.name || "Class"}?`}
        description="Past grades, historical performance, and existing student enrollment records are kept in the archive. The class will be removed from active academic sessions."
        confirmLabel="Archive Class"
        confirmVariant="danger"
        isLoading={isArchiving}
      />

      {/* Confirmation Modal for Unsaved Changes */}
      <ConfirmationModal
        isOpen={showUnsavedModal}
        onClose={() => {
          setShowUnsavedModal(false);
          setPendingNavigation(null);
        }}
        onConfirm={() => {
          setIsEditorDirty(false);
          setShowUnsavedModal(false);
          if (pendingNavigation) {
            pendingNavigation();
            setPendingNavigation(null);
          }
        }}
        title="Discard Unsaved Changes?"
        description={`You have unsaved edits in ${currentClass?.name || "this class record"}. If you switch classes or close the editor now, your changes will be discarded.`}
        confirmLabel="Discard & Continue"
        confirmVariant="warning"
      />

      {/* Mobile Editor Sheet */}
      <AdminSheet
        isOpen={Boolean(selectedClassId) && isMobile && mobileEditorOpen}
        onClose={closeMobileEditor}
        title="Edit Class Record"
        description="Modify blueprints and subject mappings."
      >
        {activeClass && (
           <ClassEditForm
             key={activeClass._id}
             classDoc={activeClass}
             allSubjects={subjects}
             allTeachers={teachers}
             currentOfferings={currentOfferings}
             onUpdate={handleUpdate}
             onArchive={() => handleArchivePrompt(activeClass._id)}
             onClose={closeMobileEditor}
             onAssignTeacher={(subId, teachId) => handleAssignTeacher(activeClass._id, subId, teachId)}
             onDirtyChange={mobileEditorOpen ? setIsEditorDirty : undefined}
             isSaving={isSaving}
             variant="sheet"
             sessionName={selectedSessionName}
           />
        )}
      </AdminSheet>

      {classContext && <div className={`${workspaceContentClass} relative shrink-0`}>{classContext}</div>}
      <div className={`relative flex-1 flex flex-col lg:flex-row-reverse min-h-0 lg:h-full lg:overflow-hidden ${classContext ? `${workspaceContentClass} !flex` : ""}`}>
        {/* Sidebar Bucket - Locked & Pinned */}
        <aside className="w-full lg:w-[400px] xl:w-[420px] lg:h-full lg:overflow-hidden flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-ui-border bg-ui-surface backdrop-blur-xl p-4 md:p-5 z-10 shrink-0 gap-2">
          <div id="class-builder-section" className="flex-1 min-h-0 flex flex-col">
            <div className="hidden lg:flex lg:flex-col h-full min-h-0">
              {!isMobile && selectedClassId && currentClass ? (
                <ClassEditForm
                  key={currentClass._id}
                  classDoc={currentClass}
                  allSubjects={subjects}
                  allTeachers={teachers}
                  currentOfferings={currentOfferings}
                  onUpdate={handleUpdate}
                  onArchive={() => handleArchivePrompt(selectedClassId)}
                  onClose={() => guardUnsavedAction(() => setSelectedClassId(null))}
                  onAssignTeacher={(subId, teachId) => handleAssignTeacher(selectedClassId, subId, teachId)}
                  onDirtyChange={setIsEditorDirty}
                  isSaving={isSaving}
                  sessionName={selectedSessionName}
                />
              ) : (
                <ClassCreationForm
                  onProvision={handleProvision}
                  isSubmitting={isSubmitting}
                  teachers={teachers}
                  subjects={subjects}
                  initialLevel={builderLevel}
                  sessionName={selectedSessionName}
                />
              )}
            </div>

            <div className="lg:hidden">
              {!selectedClassId && (
                 <ClassCreationForm
                   onProvision={handleProvision}
                   isSubmitting={isSubmitting}
                   teachers={teachers}
                   subjects={subjects}
                   initialLevel={builderLevel}
                   sessionName={selectedSessionName}
                 />
              )}
            </div>
          </div>

          {!selectedClassId && (
            <div className="pt-3 border-t border-ui-border shrink-0">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-[10px] font-bold uppercase tracking-[0.15em] text-ui-fg-muted">Class Lifecycle</h4>
                  <p className="text-[10px] font-medium text-ui-fg-muted">
                    Archiving preserves past grades.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => router.push("/academic/archived-records")}
                  className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-ui-fg-muted hover:text-ui-fg transition-colors bg-ui-surface-subtle py-1.5 px-2.5 rounded-lg border border-ui-border cursor-pointer"
                >
                  <Database className="h-3 w-3" />
                  <span>Archives</span>
                </button>
              </div>
            </div>
          )}
        </aside>

        {/* Main Content Bucket - Independent Scroll */}
        <main className={`flex-1 min-w-0 lg:h-full lg:overflow-y-auto custom-scrollbar ${classContext ? "" : "px-4 py-6 md:px-10 md:py-12"}`}>
          <div className="max-w-[1200px] mx-auto space-y-8">
            {classContext ? classStats : <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]"
              eyebrow="Academics / Setup" title="Classes" actions={classStats} />}
            {!term && currentClass && currentSession && terms && terms.length > 0 && <ClassTermPicker terms={terms} value="" onChange={setTermChoice} />}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-ui-accent-fg pb-4">
              <div className="space-y-1">
                <h3 className="font-[family-name:var(--melo-font-ui)] text-xl font-bold tracking-tight text-ui-fg uppercase">
                  Academic Units
                </h3>
                <p className="text-xs font-medium text-ui-fg-muted">
                  Search across grade names, class labels, and form teachers.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                {sessions && sessions.length > 0 && (
                  <div className="relative min-w-[180px]">
                    <select
                      value={selectedSessionId ?? ""}
                      onChange={(e) => {
                        const sessionId = e.target.value;
                        guardUnsavedAction(() => {
                          setSessionChoice(sessionId);
                          setMobileEditorOpen(false);
                          setTermChoice(null);
                          setSelectedClassId(null);
                        });
                      }}
                      className="h-10 w-full appearance-none rounded-xl border border-ui-border bg-ui-surface pl-3.5 pr-8 text-xs font-bold text-ui-fg outline-none transition-all focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/10 cursor-pointer"
                    >
                      {sessions.map((s) => (
                        <option key={s._id} value={s._id}>
                          {s.name} {s.isActive ? "(Active)" : ""}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ui-fg-muted" />
                  </div>
                )}
                <div className="relative w-full sm:max-w-xs flex-1">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-ui-fg-muted" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter records..."
                    className="h-10 w-full rounded-xl border border-ui-border bg-ui-surface pl-9 pr-4 text-sm font-bold text-ui-fg outline-none transition-all focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/10 placeholder:text-ui-fg-muted"
                  />
                </div>
              </div>
            </div>

            {/* ═══ CHRONOLOGICAL SECTION PROGRESSION: Nursery ➔ Primary ➔ Secondary ═══ */}
            <div className="space-y-8">
              <ClassSection
                title="Nursery Section"
                level="Nursery"
                accent="N"
                accentClass="bg-status-warning-bg text-status-warning-fg border border-status-warning-border"
                classes={nurseryClasses}
                selectedClassId={selectedClassId}
                onSelect={openClass}
                onArchive={handleArchivePrompt}
                onRequestCreate={(lvl) => guardUnsavedAction(() => handleRequestCreate(lvl))}
              />

              <ClassSection
                title="Primary Section"
                level="Primary"
                accent="P"
                accentClass="bg-status-success-bg text-status-success-fg border border-status-success-border"
                classes={primaryClasses}
                selectedClassId={selectedClassId}
                onSelect={openClass}
                onArchive={handleArchivePrompt}
                onRequestCreate={(lvl) => guardUnsavedAction(() => handleRequestCreate(lvl))}
              />

              <ClassSection
                title="Secondary Section"
                level="Secondary"
                accent="S"
                accentClass="bg-status-info-bg text-status-info-fg border border-status-info-border"
                classes={secondaryClasses}
                selectedClassId={selectedClassId}
                onSelect={openClass}
                onArchive={handleArchivePrompt}
                onRequestCreate={(lvl) => guardUnsavedAction(() => handleRequestCreate(lvl))}
              />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

