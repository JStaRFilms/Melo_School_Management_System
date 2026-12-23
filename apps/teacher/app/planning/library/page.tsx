"use client";

import { useMemo, useState, useEffect, useLayoutEffect, useRef } from "react";
import { WorkspaceDialog } from "@school/ui";
import { useConvex, useMutation, useQuery } from "convex/react";
import { appToast } from "@school/shared/toast";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { useAuth } from "@/lib/AuthProvider";
import type { Id } from "@school/convex/_generated/dataModel";
import { 
  Plus, 
  Sparkles, 
  Shield,
  BookOpenText, 
  CheckCircle2, 
  Filter,
  Loader2,
  Search
} from "lucide-react";
import {
  parseTeacherLessonPlanSourceIds,
  getUserFacingErrorMessage,
  applyPlanningSourceIdsToReturnTo,
  hasEffectiveCapability,
  useDebouncedValue,
} from "@school/shared";
import {
  resolveKnowledgeMaterialUploadEndpoint,
  type KnowledgeMaterialUploadInput,
  type KnowledgeMaterialUploadReadiness,
} from "@school/shared/components/KnowledgeMaterialUploadForm";

// Feature Imports
import { 
  TeacherLibraryMaterial,
  TeacherLibraryResponse, 
  TeacherLibrarySubject, 
  TeacherLibraryClassSummary,
  MaterialDraft,
  TeacherKnowledgeTopic,
  TeacherKnowledgeMaterialSourceProofResponse
} from "../../../features/planning-library/types";
import { uploadIntentSuccessMessage } from "../../../features/planning-library/constants";
import { MaterialCard } from "../../../features/planning-library/components/MaterialCard";
import { LibrarySidebar } from "../../../features/planning-library/components/LibrarySidebar";
import { MaterialEditForm } from "../../../features/planning-library/components/MaterialEditForm";
import { MaterialPreviewInspector } from "../../../features/planning-library/components/MaterialPreviewInspector";

// UI Components
import { TeacherSheet } from "@/lib/components/ui/TeacherSheet";
import { StatGroup } from "@/lib/components/ui/StatGroup";

export default function TeacherLibraryPage() {
  const { session, workspaceAccess } = useAuth();
  const convex = useConvex();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Filters State
  const [searchQuery, setSearchQuery] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [levelFilter, setLevelFilter] = useState("all");
  const [visibility] = useState<any>("all");
  const [processingStatus] = useState<any>("all");

  // Selection & UI State
  const [isUploading, setIsUploading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isMobileFiltersOpen, setIsMobileFiltersOpen] = useState(false);
  const [isMobileUploadOpen, setIsMobileUploadOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [previewMaterialId, setPreviewMaterialId] = useState<string | null>(null);
  const [materialView, setMaterialView] = useState<"preview" | "mobile-edit" | "desktop-edit" | null>(null);
  const previousView = useRef(materialView);
  const materialTrigger = useRef<HTMLElement | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (materialView === "preview" && previousView.current === "mobile-edit") {
      editButton.current?.focus();
    }
    previousView.current = materialView;
  }, [materialView]);

  useEffect(() => {
    if (materialView !== null || !materialTrigger.current) return;
    const trigger = materialTrigger.current;
    (trigger.isConnected ? trigger : searchInput.current)?.focus({ preventScroll: true });
    materialTrigger.current = null;
  }, [materialView]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(min-width: 1024px)");
    setIsDesktop(media.matches);
    const onChange = (event: MediaQueryListEvent) => setIsDesktop(event.matches);
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    }
  }, []);

  const debouncedSearch = useDebouncedValue(searchQuery, 250);
  const sourceIdsParam = searchParams.get("sourceIds");
  const returnTo = searchParams.get("returnTo");
  const safeReturnTo = returnTo && returnTo.startsWith("/planning/") ? returnTo : null;

  const isSelectionMode = Boolean(safeReturnTo);
  const selectedSourceIds = useMemo(
    () => parseTeacherLessonPlanSourceIds(sourceIdsParam),
    [sourceIdsParam]
  );
  const selectedSourceIdSet = useMemo(() => new Set(selectedSourceIds), [selectedSourceIds]);

  // Queries
  const queryArgs = useMemo(() => ({
    ...(schoolId ? { schoolId } : {}),
    searchQuery: debouncedSearch.trim() || undefined,
    visibility,
    processingStatus,
    limit: 100,
  }), [schoolId, debouncedSearch, visibility, processingStatus]);

  const materialsData = useQuery(
    "functions/academic/lessonKnowledgeTeacher:listTeacherKnowledgeLibraryMaterials" as never,
    queryArgs as never
  ) as TeacherLibraryResponse | undefined;

  const [cachedMaterialsData, setCachedMaterialsData] = useState<TeacherLibraryResponse | null>(null);
  useEffect(() => {
    if (materialsData !== undefined) {
      setCachedMaterialsData(materialsData);
    }
  }, [materialsData]);

  const activeMaterialsData = materialsData ?? cachedMaterialsData;

  const subjects = useQuery(
    "functions/academic/lessonKnowledgeTeacher:listTeacherLibrarySubjects" as never,
    (schoolId ? { schoolId } : {}) as never,
  ) as TeacherLibrarySubject[] | undefined;

  const assignableClasses = useQuery(
    "functions/academic/teacherSelectors:getTeacherAssignableClasses" as never,
    (schoolId ? { schoolId } : {}) as never,
  ) as TeacherLibraryClassSummary[] | undefined;

  const topicQueryArgs = useMemo(
    () => ({ ...(schoolId ? { schoolId } : {}), limit: 50 }),
    [schoolId],
  );
  const topicCandidates = useQuery(
    "functions/academic/lessonKnowledgeTeacher:listTeacherKnowledgeTopics" as never,
    topicQueryArgs as never
  ) as TeacherKnowledgeTopic[] | undefined;

  const isUploadSurfaceOpen = isMobileUploadOpen || (isDesktop && previewMaterialId === null);
  const [readinessObservedAt, setReadinessObservedAt] = useState(() => Date.now());
  useEffect(() => {
    if (!schoolId || !isUploadSurfaceOpen) return;
    setReadinessObservedAt(Date.now());
    const interval = window.setInterval(() => setReadinessObservedAt(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, [isUploadSurfaceOpen, schoolId]);
  const uploadReadinessData = useQuery(
    "functions/academic/knowledgeUploadReadiness:getKnowledgeMaterialUploadReadiness" as never,
    schoolId && isUploadSurfaceOpen ? ({ schoolId, now: readinessObservedAt } as never) : ("skip" as never),
  ) as { fingerprintVersion?: 0 | 1 } & Omit<KnowledgeMaterialUploadReadiness, "isLoading" | "storageStatus" | "availableBytes" | "allocatedBytes" | "maxFileSizeBytes" | "maxPagesPerOperation"> & {
    storage: {
      status: KnowledgeMaterialUploadReadiness["storageStatus"];
      availableBytes: number;
      allocatedBytes: number;
      maxFileSizeBytes: number | null;
      maxPagesPerOperation: number | null;
    };
  } | undefined;

  // Mutations
  const requestKnowledgeMaterialUpload = useMutation(
    "functions/academic/lessonKnowledgeIngestion:requestSecureKnowledgeMaterialUpload" as never,
  );
  const finalizeKnowledgeMaterialUpload = useMutation(
    "functions/academic/lessonKnowledgeIngestion:finalizeSecureKnowledgeMaterialUpload" as never,
  );
  const updateMaterial = useMutation("functions/academic/lessonKnowledgeTeacher:updateTeacherKnowledgeMaterialDetails" as never);
  const publishMaterial = useMutation("functions/academic/lessonKnowledgeTeacher:publishTeacherKnowledgeMaterialToStaff" as never);
  const retryMaterialIngestion = useMutation("functions/academic/lessonKnowledgeIngestion:retryKnowledgeMaterialIngestion" as never);

  // Derived Data
  const materials = useMemo(() => activeMaterialsData?.materials ?? [], [activeMaterialsData]);
  const previewMaterial = useMemo(
    () => materials.find((material) => material._id === previewMaterialId) ?? null,
    [materials, previewMaterialId]
  );

  const sourceProofArgs = useMemo(
    () =>
      previewMaterial
        ? { ...(schoolId ? { schoolId } : {}), materialId: previewMaterial._id }
        : "skip",
    [previewMaterial, schoolId]
  );
  const sourceProof = useQuery(
    "functions/academic/lessonKnowledgeTeacher:getTeacherKnowledgeMaterialSourceProof" as never,
    sourceProofArgs as never
  ) as TeacherKnowledgeMaterialSourceProofResponse | undefined;
  const isSourceProofLoading = Boolean(previewMaterial && sourceProof === undefined);

  const filteredMaterials = useMemo(() => materials.filter((m) => {
    if (subjectFilter !== "all" && m.subjectId !== subjectFilter) return false;
    if (levelFilter !== "all" && m.level !== levelFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const matchTitle = m.title.toLowerCase().includes(q);
      const matchDesc = (m.description ?? "").toLowerCase().includes(q);
      const matchTopic = (m.topicLabel ?? "").toLowerCase().includes(q);
      const matchSubject = (m.subjectName ?? "").toLowerCase().includes(q) || (m.subjectCode ?? "").toLowerCase().includes(q);
      const matchLevel = (m.level ?? "").toLowerCase().includes(q);
      if (!matchTitle && !matchDesc && !matchTopic && !matchSubject && !matchLevel) {
        return false;
      }
    }
    return true;
  }), [materials, subjectFilter, levelFilter, searchQuery]);

  const canUploadMaterials = uploadReadinessData
    ? uploadReadinessData.hasUploadPermission && uploadReadinessData.hasPlanningPermission
    : hasEffectiveCapability(workspaceAccess, "assets.upload") &&
      (hasEffectiveCapability(workspaceAccess, "academic.planning.use") ||
        hasEffectiveCapability(workspaceAccess, "academic.curriculum.manage"));
  const uploadReadiness: KnowledgeMaterialUploadReadiness = {
    isLoading: uploadReadinessData === undefined,
    hasPlanningPermission: uploadReadinessData?.hasPlanningPermission ??
      (hasEffectiveCapability(workspaceAccess, "academic.planning.use") ||
        hasEffectiveCapability(workspaceAccess, "academic.curriculum.manage")),
    hasUploadPermission: uploadReadinessData?.hasUploadPermission ??
      hasEffectiveCapability(workspaceAccess, "assets.upload"),
    hasAssignedContext: uploadReadinessData?.hasAssignedContext ?? false,
    supportsDuplicateProtection: uploadReadinessData?.fingerprintVersion === 1,
    storageStatus: uploadReadinessData?.storage.status ?? "missing_entitlement",
    availableBytes: uploadReadinessData?.storage.availableBytes ?? 0,
    allocatedBytes: uploadReadinessData?.storage.allocatedBytes ?? 0,
    maxFileSizeBytes: uploadReadinessData?.storage.maxFileSizeBytes ?? null,
    maxPagesPerOperation: uploadReadinessData?.storage.maxPagesPerOperation ?? null,
  };

  const summary = activeMaterialsData?.summary ?? {
    loaded: 0,
    privateOwner: 0,
    staffVisible: 0,
    readyToSelect: 0,
    publishable: 0,
    needsAttention: 0,
  };

  const returnLabel = useMemo(() => {
    if (!safeReturnTo) return "Return";
    if (safeReturnTo.includes("/lesson-plans")) return "Return to Note";
    if (safeReturnTo.includes("/question-bank")) return "Return to Bank";
    if (safeReturnTo.includes("/videos")) return "Return to Videos";
    return "Return to Workspace";
  }, [safeReturnTo]);

  const levelOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: { value: string; label: string }[] = [];
    for (const c of assignableClasses ?? []) {
      const level = (c.gradeName ?? c.name).trim();
      if (level && !seen.has(level)) {
        seen.add(level);
        options.push({ value: level, label: level });
      }
    }
    return options;
  }, [assignableClasses]);

  const handleOpenPreview = (id: string, trigger: HTMLElement) => {
    setPreviewMaterialId(id);
    if (!window.matchMedia("(min-width: 1024px)").matches) {
      materialTrigger.current = trigger;
      setMaterialView("preview");
    }
  };

  function closeMaterialDialog() {
    setMaterialView(null);
  }

  const handleToggleSelection = (id: string) => {
    const nextIds = selectedSourceIdSet.has(id)
      ? selectedSourceIds.filter(val => val !== id)
      : [...selectedSourceIds, id];
    
    const params = new URLSearchParams(searchParams.toString());
    if (nextIds.length > 0) params.set("sourceIds", nextIds.join(","));
    else params.delete("sourceIds");
    
    router.replace(params.toString() ? `${pathname}?${params.toString()}` : pathname, { scroll: false });
  };

  const handleUpload = async (data: KnowledgeMaterialUploadInput) => {
    setIsUploading(true);
    try {
      const uploadEndpoint = resolveKnowledgeMaterialUploadEndpoint(
        process.env.NEXT_PUBLIC_CONVEX_SITE_URL,
        process.env.NEXT_PUBLIC_CONVEX_URL,
      );
      const uploadToken = crypto.randomUUID();
      const upload = (await requestKnowledgeMaterialUpload({
        ...(schoolId ? { schoolId } : {}),
        uploadToken,
        fileName: data.file.name,
        contentType: data.contentType,
        size: data.file.size,
        sha256: data.sha256,
        title: data.title,
        description: data.description || null,
        subjectId: data.subjectId ? (data.subjectId as never) : null,
        level: data.level,
        topicLabel: data.topicLabel,
        sourceType: data.isCurriculumReference
          ? "imported_curriculum"
          : "file_upload",
        uploadIntent: data.uploadIntent,
        selectedPageRanges: data.contentType.includes("pdf")
          ? data.selectedPageRanges || null
          : null,
      } as never)) as { uploadIntentId: string };
      const response = await fetch(
        uploadEndpoint,
        {
          method: "POST",
          headers: {
            "Content-Type": data.contentType,
            "X-Knowledge-Upload-Intent": upload.uploadIntentId,
            "X-Knowledge-Upload-Token": uploadToken,
          },
          body: data.file,
        },
      );
      if (!response.ok) throw new Error("The secure file transfer was rejected.");
      await finalizeKnowledgeMaterialUpload({
        uploadIntentId: upload.uploadIntentId as never,
      } as never);
      appToast.success(uploadIntentSuccessMessage(data.uploadIntent));
      setIsMobileUploadOpen(false);
    } catch (err) {
      appToast.error("Upload failed", {
        description: getUserFacingErrorMessage(err, "Upload failed."),
      });
      throw err;
    } finally {
      setIsUploading(false);
    }
  };

  const handleDuplicateCheck = async (sha256: string): Promise<boolean> => {
    if (!schoolId) throw new Error("Select an active school before uploading.");
    const result = await convex.query(
      "functions/academic/knowledgeUploadReadiness:checkKnowledgeMaterialFileDuplicate" as never,
      { schoolId, sha256 } as never,
    ) as { duplicate: boolean };
    return result.duplicate;
  };

  const handleSaveDraft = async (draft: MaterialDraft) => {
    setIsSaving(true);
    try {
      await updateMaterial({
        ...(schoolId ? { schoolId } : {}),
        materialId: draft.materialId as never,
        title: draft.title,
        description: draft.description || null,
        subjectId: draft.subjectId ? (draft.subjectId as never) : null,
        level: draft.level,
        topicLabel: draft.topicLabel,
        topicId: draft.topicId || undefined,
      } as never);
      if (materialView === "mobile-edit") setMaterialView("preview");
      else closeMaterialDialog();
      appToast.success("Changes saved.");
      return null;
    } catch (err) {
      return getUserFacingErrorMessage(err, "Changes could not be saved. Try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRetryMaterial = async (material: TeacherLibraryMaterial) => {
    try {
      await retryMaterialIngestion({ ...(schoolId ? { schoolId } : {}), materialId: material._id as never } as never);
      appToast.success("Text extraction retry queued.");
    } catch (err) {
      appToast.error("Retry failed", { description: getUserFacingErrorMessage(err, "The retry could not be started.") });
    }
  };

  const handleArchive = async (id: string) => {
     console.log("Archive material:", id);
  };

  if (!activeMaterialsData && materialsData === undefined) {
    return (
      <div className="flex h-screen items-center justify-center bg-surface-200">
        <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
      </div>
    );
  }

  const sidebarProps = {
    searchQuery,
    onSearchChange: setSearchQuery,
    subjectFilter,
    onSubjectFilterChange: setSubjectFilter,
    levelFilter,
    onLevelFilterChange: setLevelFilter,
    subjects: subjects ?? [],
    levelOptions,
    subjectsReady: subjects ?? [],
    canUpload: canUploadMaterials,
    uploadReadiness,
    checkDuplicate: handleDuplicateCheck,
    onUpload: handleUpload,
    isUploading,
    isAdmin: session?.user?.role === "admin",
  };

  return (
    <div className="lg:h-full lg:min-h-0 lg:overflow-hidden flex flex-col bg-surface-200 relative overflow-x-hidden">
      {materialView && (
        <WorkspaceDialog
          title={materialView === "preview" ? "Preview material" : "Edit material"}
          description={previewMaterial?.title}
          scrollBody={materialView !== "desktop-edit"}
          closeDisabled={isSaving}
          onClose={closeMaterialDialog}
        >
          {!previewMaterial ? (
            <p role="status" className="text-sm text-ui-fg-muted">This material is no longer in the library view.</p>
          ) : materialView === "preview" ? (
            <MaterialPreviewInspector
              material={previewMaterial}
              sourceProof={sourceProof}
              isSourceProofLoading={isSourceProofLoading}
              isSelectedAsSource={selectedSourceIdSet.has(previewMaterial._id)}
              onToggleSelection={() => handleToggleSelection(previewMaterial._id)}
              onEdit={() => setMaterialView("mobile-edit")}
              editButtonRef={editButton}
              onRetry={() => void handleRetryMaterial(previewMaterial)}
              variant="sheet"
            />
          ) : (
            <MaterialEditForm
              key={previewMaterial._id}
              material={previewMaterial}
              onSave={handleSaveDraft}
              onPublish={async (id) => { await publishMaterial({ ...(schoolId ? { schoolId } : {}), materialId: id as never } as never); }}
              onArchive={handleArchive}
              isSaving={isSaving}
              topicCandidates={topicCandidates}
              levelOptions={levelOptions}
              onBack={materialView === "mobile-edit" ? () => setMaterialView("preview") : undefined}
              onCancel={closeMaterialDialog}
            />
          )}
        </WorkspaceDialog>
      )}

      {/* Mobile Configuration Sheets */}
      <TeacherSheet 
        isOpen={isMobileFiltersOpen} 
        onClose={() => setIsMobileFiltersOpen(false)}
        title="Filter Library"
      >
        <LibrarySidebar {...sidebarProps} view="filters" />
      </TeacherSheet>

      <TeacherSheet 
        isOpen={isMobileUploadOpen} 
        onClose={() => setIsMobileUploadOpen(false)}
        title="Upload Material"
      >
        <LibrarySidebar {...sidebarProps} view="upload" />
      </TeacherSheet>

      <div className="flex-1 flex flex-col lg:flex-row-reverse lg:overflow-hidden min-h-0">
        {/* Sticky Desktop Workbench Sidebar */}
        <aside className="hidden lg:block w-[420px] h-full overflow-y-auto border-l border-slate-200/60 bg-white/40 backdrop-blur-xl custom-scrollbar shrink-0">
          {isDesktop ? (
            previewMaterial ? (
              <MaterialPreviewInspector
                material={previewMaterial}
                sourceProof={sourceProof}
                isSourceProofLoading={isSourceProofLoading}
                isSelectedAsSource={selectedSourceIdSet.has(previewMaterial._id)}
                onToggleSelection={() => handleToggleSelection(previewMaterial._id)}
                onEdit={(trigger) => {
                  materialTrigger.current = trigger;
                  setMaterialView("desktop-edit");
                }}
                onClose={() => setPreviewMaterialId(null)}
                onRetry={async () => { await handleRetryMaterial(previewMaterial); }}
              />
            ) : (
              <LibrarySidebar {...sidebarProps} />
            )
          ) : null}
        </aside>

        {/* Main Resource Catalog */}
        <main className="flex-1 lg:h-full lg:overflow-y-auto overflow-x-hidden custom-scrollbar p-4 md:p-8 lg:p-10">
          <div className="max-w-[1200px] mx-auto space-y-8 lg:space-y-12">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-1">
                <p className="text-[10px] font-black uppercase tracking-[0.25em] text-slate-400">
                  Academic Engine
                </p>
                <h1 className="font-display text-2xl lg:text-3xl font-black tracking-tighter text-slate-950 uppercase">
                  Planning Library
                </h1>
                <p role="status" className="text-sm">Automatic text reading for scanned files is unavailable. Upload a text-based copy instead. Upload limits still apply, and you are not charged for text reading.</p>
              </div>

              <StatGroup
                stats={[
                  { label: "Private", value: summary.privateOwner, icon: <Shield className="h-4 w-4" /> },
                  { label: "Staff Shared", value: summary.staffVisible, icon: <Sparkles className="h-4 w-4" /> },
                  { label: "Selected", value: selectedSourceIds.length, icon: <CheckCircle2 className="h-4 w-4" /> },
                ]}
                className="lg:translate-y-1"
              />
            </div>



            <div className="space-y-6 lg:space-y-8">
              {/* Toolbar */}
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200/60 pb-6">
                 <div className="space-y-1.5 min-w-0">
                   <h3 className="font-display text-lg lg:text-xl font-black tracking-tight text-slate-950 uppercase truncate">
                     {searchQuery ? "Search Results" : "Live Library"}
                   </h3>
                   <div className="flex items-center gap-2">
                     <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                     <p className="text-[11px] font-bold text-slate-400 uppercase tracking-[0.1em]">
                       {filteredMaterials.length} Documents Available
                     </p>
                   </div>
                 </div>
                 
                 <div className="flex gap-2.5 sm:gap-3 w-full sm:w-auto">
                    <div className="relative flex-1 sm:w-72">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-300" />
                      <input
                        ref={searchInput}
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filter catalog..."
                        className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm font-bold text-slate-950 outline-none transition-all focus:border-slate-950 focus:ring-4 focus:ring-slate-950/5 placeholder:text-slate-300 shadow-sm"
                      />
                    </div>
                    {/* Mobile Filters Toggle */}
                    <button 
                      onClick={() => setIsMobileFiltersOpen(true)}
                      className="lg:hidden h-11 w-11 shrink-0 flex items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-950 shadow-sm"
                    >
                      <Filter className="h-4 w-4" />
                    </button>
                 </div>
              </div>

              {/* Resource Grid */}
              {filteredMaterials.length > 0 ? (
                <div className="grid w-full gap-4 sm:gap-5 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
                  {filteredMaterials.map((m) => (
                    <MaterialCard
                      key={m._id}
                      material={m}
                      isSelected={previewMaterialId === m._id}
                      isSelectedAsSource={selectedSourceIdSet.has(m._id)}
                      onSelect={() => handleToggleSelection(m._id)}
                      onInspect={(trigger) => handleOpenPreview(m._id, trigger)}
                      isSelectionMode={isSelectionMode}
                    />
                  ))}
                </div>
              ) : (
                <div className="py-32 flex flex-col items-center justify-center rounded-[2.5rem] border-2 border-dashed border-slate-200 bg-white/50 text-center">
                  <div className="rounded-2xl bg-white p-5 text-slate-200 shadow-sm ring-1 ring-slate-950/5 mb-6">
                    <Filter className="h-10 w-10" />
                  </div>
                  <h4 className="text-base font-black uppercase tracking-widest text-slate-950">Catalog Empty</h4>
                  <p className="mt-2 text-xs font-medium text-slate-400 max-w-[280px]">
                    Try adjusting your subject filters or upload a new source document.
                  </p>
                </div>
              )}
            </div>
          </div>
          <div className="h-32" /> {/* Bottom spacer for floating HUD */}
        </main>
      </div>

      {/* Floating Selection Command Bar */}
      {selectedSourceIds.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-1.5rem)] max-w-2xl animate-in fade-in slide-in-from-bottom-6 duration-700 cubic-bezier(0.16, 1, 0.3, 1)">
          <div className="bg-slate-950/95 backdrop-blur-2xl border border-white/10 rounded-2xl p-2.5 sm:p-3.5 shadow-[0_32px_64px_-16px_rgba(0,0,0,0.6)]">
            <div className="flex items-center justify-between gap-3 sm:gap-6">
              <div className="flex items-center gap-2.5 sm:gap-3.5 pl-1">
                <div className="h-9 w-9 sm:h-11 sm:w-11 rounded-xl bg-white/10 flex items-center justify-center shrink-0 ring-1 ring-white/5">
                  <BookOpenText className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-400" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-white whitespace-nowrap">
                      {selectedSourceIds.length} Selected
                    </span>
                    <span className="hidden md:block h-1 w-1 rounded-full bg-white/20" />
                    <span className="hidden md:block text-[10px] font-bold text-emerald-400 uppercase tracking-widest">
                      Ready
                    </span>
                  </div>
                  <p className="hidden sm:block text-[10px] font-bold text-slate-500 uppercase tracking-tight mt-0.5">
                    Context synced to workspace
                  </p>
                </div>
              </div>
              
              <div className="flex items-center gap-1.5 sm:gap-2">
                <button 
                  onClick={() => {
                    const params = new URLSearchParams(searchParams.toString());
                    params.delete("sourceIds");
                    router.replace(params.toString() ? `${pathname}?${params.toString()}` : pathname, { scroll: false });
                  }}
                  className="h-9 sm:h-11 px-3 sm:px-4 rounded-xl hover:bg-white/5 text-[10px] font-black uppercase tracking-widest text-slate-400 hover:text-white transition-all"
                >
                  Clear
                </button>
                {safeReturnTo && (
                  <button 
                    onClick={() => {
                      const href = applyPlanningSourceIdsToReturnTo(safeReturnTo!, selectedSourceIds);
                      if (href) router.push(href);
                    }}
                    className="h-9 sm:h-11 px-4 sm:px-6 rounded-xl bg-emerald-500 text-white text-[10px] font-black uppercase tracking-widest hover:bg-emerald-400 transition-all shadow-xl shadow-emerald-500/20 flex items-center gap-2 whitespace-nowrap"
                  >
                    <span className="hidden min-[450px]:inline">{returnLabel}</span>
                    <span className="min-[450px]:hidden">Return</span>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Primary Mobile Action */}
      <button
        type="button"
        onClick={() => setIsMobileUploadOpen(true)}
        aria-label="Open upload readiness"
        className="fixed bottom-8 right-8 z-50 flex h-16 w-16 items-center justify-center rounded-full bg-slate-950 text-white shadow-2xl shadow-slate-950/40 lg:hidden"
      >
        <Plus className="h-7 w-7" />
      </button>
    </div>
  );
}
