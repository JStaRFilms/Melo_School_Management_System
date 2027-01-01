"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useConvex, useMutation, useQuery } from "convex/react";
import {
  BookOpenText,
  Clock3,
  Filter,
  Settings2,
  Sparkles,
  ShieldCheck,
  Search,
  Upload,
} from "lucide-react";
import {
  getUserFacingErrorMessage,
  hasEffectiveCapability,
  useDebouncedValue,
} from "@school/shared";
import {
  resolveKnowledgeMaterialUploadEndpoint,
  type KnowledgeMaterialUploadInput,
  type KnowledgeMaterialUploadReadiness,
} from "@school/shared/components/KnowledgeMaterialUploadForm";

const KnowledgeMaterialUploadForm = dynamic(
  () =>
    import("@school/shared/components/KnowledgeMaterialUploadForm").then(
      (mod) => mod.KnowledgeMaterialUploadForm,
    ),
  { ssr: false },
);
import { appToast } from "@school/shared/toast";

import { PageHeader } from "@school/ui";
import { AdminSheet } from "@/components/ui/AdminSheet";
import { StatGroup } from "@/components/ui/StatGroup";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { useDirtyForm } from "@school/shared/drafts";
import type { SubjectRecord } from "@/types";
import type { Id } from "@school/convex/_generated/dataModel";

import { KnowledgeLibraryFilters } from "./components/KnowledgeLibraryFilters";

interface ClassOptionRecord {
  _id: string;
  name: string;
  gradeName: string;
  classLabel?: string;
}

interface LevelOption {
  value: string;
  label: string;
}

import { KnowledgeMaterialDetailPanel } from "./components/KnowledgeMaterialDetailPanel";
import { KnowledgeMaterialList } from "./components/KnowledgeMaterialList";
import type {
  KnowledgeLibraryDetailResponse,
  KnowledgeLibraryFilterState,
  KnowledgeLibraryListResponse,
  KnowledgeMaterialVisibility,
  KnowledgeMaterialReviewStatus,
} from "./components/types";

const DEFAULT_FILTERS: KnowledgeLibraryFilterState = {
  searchQuery: "",
  visibility: "all",
  reviewStatus: "all",
  sourceType: "all",
  processingStatus: "all",
  ownerRole: "all",
  subjectId: "all",
  level: "all",
};

function buildLevelOptions(classes: ClassOptionRecord[] | undefined): LevelOption[] {
  const seen = new Set<string>();
  const options: LevelOption[] = [];

  for (const classDoc of classes ?? []) {
    const level = classDoc.gradeName.trim() || classDoc.name.trim();
    if (!level || seen.has(level)) {
      continue;
    }

    seen.add(level);
    options.push({ value: level, label: level });
  }

  return options;
}

function LoadingShell() {
  return (
    <div className="lg:h-full lg:overflow-hidden flex flex-col bg-ui-bg">
      <div className="flex flex-1 min-h-0 flex-col lg:flex-row-reverse">
        <aside className="w-full border-l bg-ui-surface backdrop-blur-xl p-4 md:p-8 lg:h-full lg:w-[420px] lg:overflow-y-auto shrink-0">
          <div className="animate-pulse space-y-4">
            <div className="h-12 rounded-2xl bg-ui-surface-subtle" />
            <div className="h-40 rounded-2xl bg-ui-surface-subtle" />
            <div className="h-72 rounded-2xl bg-ui-surface-subtle" />
          </div>
        </aside>
        <main className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto p-4 md:p-8">
          <div className="mx-auto max-w-[1400px] space-y-6 md:space-y-8 animate-pulse">
            <div className="h-16 rounded-2xl bg-ui-surface-subtle" />
            <div className="h-48 rounded-2xl bg-ui-surface-subtle" />
            <div className="grid gap-4 xl:grid-cols-2">
              <div className="h-52 rounded-2xl bg-ui-surface-subtle" />
              <div className="h-52 rounded-2xl bg-ui-surface-subtle" />
              <div className="h-52 rounded-2xl bg-ui-surface-subtle" />
              <div className="h-52 rounded-2xl bg-ui-surface-subtle" />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function useKnowledgeLibraryQueryArgs(filters: KnowledgeLibraryFilterState, deferredSearch: string) {
  return useMemo(
    () => ({
      searchQuery: deferredSearch.trim() || undefined,
      visibility: filters.visibility,
      reviewStatus: filters.reviewStatus,
      sourceType: filters.sourceType,
      processingStatus: filters.processingStatus,
      ownerRole: filters.ownerRole,
      subjectId: filters.subjectId,
      level: filters.level,
      limit: 1000,
    }),
    [
      deferredSearch,
      filters.level,
      filters.ownerRole,
      filters.processingStatus,
      filters.reviewStatus,
      filters.sourceType,
      filters.subjectId,
      filters.visibility,
    ]
  );
}

function matchesSearch(material: KnowledgeLibraryListResponse["materials"][number], query: string) {
  if (!query) return true;

  const normalized = query.toLowerCase();
  const haystack = [
    material.title,
    material.description ?? "",
    material.ownerName,
    material.ownerRole,
    material.sourceType,
    material.visibility,
    material.reviewStatus,
    material.processingStatus,
    material.subjectName,
    material.level,
    material.topicLabel,
    material.externalUrl ?? "",
    material.labelSuggestions.join(" "),
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(normalized);
}

export default function KnowledgeLibraryPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <KnowledgeLibraryContent key={schoolId} schoolId={schoolId} /> : <LoadingShell />;
}

function KnowledgeLibraryContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const { workspaceAccess } = useAuth();
  const convex = useConvex();
  const subjects = useQuery("functions/academic/academicSetup:listSubjects" as never, { schoolId } as never) as SubjectRecord[] | undefined;
  const classes = useQuery("functions/academic/academicSetup:listClassOptions" as never, { schoolId } as never) as ClassOptionRecord[] | undefined;
  const topics = useQuery("functions/academic/lessonKnowledgeAdmin:listAdminKnowledgeTopics" as never, { schoolId } as never) as Array<{ _id: string; title: string; subjectId: string; subjectName: string; level: string; termId: string; status: string; }> | undefined;

  const [filters, setFilters] = useState<KnowledgeLibraryFilterState>(DEFAULT_FILTERS);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const isMobile = useIsMobile();
  const debouncedSearch = useDebouncedValue(filters.searchQuery, 250);
  const queryArgs = useKnowledgeLibraryQueryArgs(filters, debouncedSearch);
  const libraryData = useQuery(
    "functions/academic/lessonKnowledgeAdmin:listAdminKnowledgeMaterials" as never,
    { ...queryArgs, schoolId } as never
  ) as KnowledgeLibraryListResponse | undefined;
  const [readinessObservedAt, setReadinessObservedAt] = useState(() => Date.now());
  useEffect(() => {
    if (!isUploadOpen) return;
    setReadinessObservedAt(Date.now());
    const interval = window.setInterval(() => setReadinessObservedAt(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, [isUploadOpen]);
  const uploadReadinessData = useQuery(
    "functions/academic/knowledgeUploadReadiness:getKnowledgeMaterialUploadReadiness" as never,
    isUploadOpen ? ({ schoolId, now: readinessObservedAt } as never) : ("skip" as never),
  ) as {
    fingerprintVersion?: 0 | 1;
    hasPlanningPermission: boolean;
    hasUploadPermission: boolean;
    hasAssignedContext: boolean;
    storage: {
      status: KnowledgeMaterialUploadReadiness["storageStatus"];
      availableBytes: number;
      allocatedBytes: number;
      maxFileSizeBytes: number | null;
      maxPagesPerOperation: number | null;
    };
  } | undefined;

  const levelOptions = useMemo(() => buildLevelOptions(classes), [classes]);
  const uploadSubjects = useMemo(
    () => (subjects ?? []).map((subject) => ({ id: subject._id, name: subject.name })),
    [subjects],
  );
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
    hasAssignedContext: uploadReadinessData?.hasAssignedContext ?? true,
    supportsDuplicateProtection: uploadReadinessData?.fingerprintVersion === 1,
    storageStatus: uploadReadinessData?.storage.status ?? "missing_entitlement",
    availableBytes: uploadReadinessData?.storage.availableBytes ?? 0,
    allocatedBytes: uploadReadinessData?.storage.allocatedBytes ?? 0,
    maxFileSizeBytes: uploadReadinessData?.storage.maxFileSizeBytes ?? null,
    maxPagesPerOperation: uploadReadinessData?.storage.maxPagesPerOperation ?? null,
  };

  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<KnowledgeLibraryDetailResponse | null>(null);
  const [isSavingDetails, setIsSavingDetails] = useState(false);
  const [isSavingState, setIsSavingState] = useState(false);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [trackedUploadIds, setTrackedUploadIds] = useState<string[]>([]);
  useDirtyForm({
    name: "Knowledge library", isDirty: isUploadOpen || isSavingDetails || isSavingState,
    discard: () => {
      if (isUploading || isSavingDetails || isSavingState) throw new Error("Wait for the library changes to finish saving.");
      setIsUploadOpen(false);
    },
  });

  const requestKnowledgeMaterialUpload = useMutation(
    "functions/academic/lessonKnowledgeIngestion:requestSecureKnowledgeMaterialUpload" as never,
  );
  const finalizeKnowledgeMaterialUpload = useMutation(
    "functions/academic/lessonKnowledgeIngestion:finalizeSecureKnowledgeMaterialUpload" as never,
  );
  const updateDetails = useMutation("functions/academic/lessonKnowledgeAdmin:updateAdminKnowledgeMaterialDetails" as never);
  const updateState = useMutation("functions/academic/lessonKnowledgeAdmin:updateAdminKnowledgeMaterialState" as never);
  const createTopic = useMutation("functions/academic/lessonKnowledgeAdmin:createAdminKnowledgeTopic" as never);
  const trackedUploadStatuses = useQuery(
    "functions/academic/knowledgeUploadReadiness:getTrackedKnowledgeMaterialProcessingStatuses" as never,
    trackedUploadIds.length > 0
      ? ({ schoolId, materialIds: trackedUploadIds } as never)
      : ("skip" as never),
  ) as Array<{
    materialId: string;
    title: string;
    processingStatus: "awaiting_upload" | "queued" | "extracting" | "ready" | "ocr_needed" | "failed";
  }> | undefined;

  const detailQuery = useQuery(
    "functions/academic/lessonKnowledgeAdmin:getAdminKnowledgeMaterial" as never,
    selectedMaterialId ? ({ schoolId, materialId: selectedMaterialId } as never) : ("skip" as never)
  ) as KnowledgeLibraryDetailResponse | undefined;

  useEffect(() => {
    if (!selectedMaterialId) {
      setActiveDetail(null);
      return;
    }

    if (detailQuery?.material._id === selectedMaterialId) {
      setActiveDetail(detailQuery);
      return;
    }

    setActiveDetail(null);
  }, [detailQuery, selectedMaterialId]);

  const materials = useMemo(() => libraryData?.materials ?? [], [libraryData]);

  useEffect(() => {
    if (!trackedUploadStatuses) return;
    const terminalIds = new Set<string>();
    for (const material of trackedUploadStatuses) {
      if (material.processingStatus === "failed") {
        appToast.error("Material ingestion failed", {
          id: `knowledge-ingestion-failed-${material.materialId}`,
          description: `${material.title} could not be indexed. Open it for details or retry ingestion.`,
        });
        terminalIds.add(material.materialId);
      } else if (material.processingStatus === "ocr_needed") {
        appToast.warning("Material needs OCR", {
          id: `knowledge-ingestion-ocr-${material.materialId}`,
          description: `${material.title} has no usable embedded text. Open it to request OCR when a provider is available.`,
        });
        terminalIds.add(material.materialId);
      } else if (material.processingStatus === "ready") {
        terminalIds.add(material.materialId);
      }
    }
    if (terminalIds.size > 0) {
      setTrackedUploadIds((current) => current.filter((id) => !terminalIds.has(id)));
    }
  }, [trackedUploadStatuses]);

  const showNotice = (notice: { tone: "success" | "error" | "warning"; title?: string; message: string }) => {
    const title = notice.title ?? (notice.tone === "success" ? "Success" : notice.tone === "warning" ? "Review required" : "Something went wrong");

    if (notice.tone === "success") {
      appToast.success(title, { description: notice.message });
      return;
    }

    if (notice.tone === "warning") {
      appToast.warning(title, { description: notice.message });
      return;
    }

    appToast.error(title, { description: notice.message });
  };

  const filteredMaterials = useMemo(() => {
    const searchQuery = filters.searchQuery.trim();
    return materials.filter((material) => {
      if (searchQuery && !matchesSearch(material, searchQuery)) {
        return false;
      }
      return true;
    });
  }, [filters.searchQuery, materials]);

  useEffect(() => {
    if (!selectedMaterialId) {
      return;
    }

    if (filteredMaterials.some((material) => material._id === selectedMaterialId)) {
      return;
    }

    setSelectedMaterialId(filteredMaterials[0]?._id ?? null);
  }, [filteredMaterials, selectedMaterialId]);

  const summary = useMemo(() => {
    return filteredMaterials.reduce(
      (acc, material) => {
        acc.loaded += 1;
        if (material.reviewStatus === "approved") acc.approved += 1;
        if (material.reviewStatus === "pending_review") acc.pendingReview += 1;
        if (material.reviewStatus === "archived") acc.archived += 1;
        if (material.visibility === "student_approved") acc.studentApproved += 1;
        if (material.processingStatus !== "ready" || material.searchStatus !== "indexed") {
          acc.needsAttention += 1;
        }
        return acc;
      },
      {
        loaded: 0,
        approved: 0,
        pendingReview: 0,
        archived: 0,
        studentApproved: 0,
        needsAttention: 0,
      }
    );
  }, [filteredMaterials]);

  const handleClearFilters = () => setFilters(DEFAULT_FILTERS);

  const handleUpload = async (data: KnowledgeMaterialUploadInput) => {
    setIsUploading(true);
    try {
      const uploadEndpoint = resolveKnowledgeMaterialUploadEndpoint(
        process.env.NEXT_PUBLIC_CONVEX_SITE_URL,
        process.env.NEXT_PUBLIC_CONVEX_URL,
      );
      const uploadToken = crypto.randomUUID();
      const upload = (await requestKnowledgeMaterialUpload({
        schoolId,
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
      const finalized = await finalizeKnowledgeMaterialUpload({
        schoolId,
        uploadIntentId: upload.uploadIntentId as never,
      } as never) as { materialId: string };
      setTrackedUploadIds((current) =>
        current.includes(finalized.materialId)
          ? current
          : [...current, finalized.materialId].slice(-20),
      );
      appToast.success("Material uploaded", {
        description: "The material is securely stored and queued for indexing.",
      });
      setIsUploadOpen(false);
    } catch (error) {
      appToast.error("Upload failed", {
        description: getUserFacingErrorMessage(error, "Failed to upload the material."),
      });
      throw error;
    } finally {
      setIsUploading(false);
    }
  };

  const handleDuplicateCheck = async (sha256: string): Promise<boolean> => {
    const result = await convex.query(
      "functions/academic/knowledgeUploadReadiness:checkKnowledgeMaterialFileDuplicate" as never,
      { schoolId, sha256 } as never,
    ) as { duplicate: boolean };
    return result.duplicate;
  };

  const handleSaveDetails = async (args: {
    materialId: string;
    title: string;
    description?: string;
    subjectId: string;
    level: string;
    topicLabel: string;
    topicId?: string;
  }) => {
    
    setIsSavingDetails(true);
    try {
      await updateDetails({
        schoolId,
        materialId: args.materialId,
        title: args.title,
        description: args.description ?? null,
        subjectId: args.subjectId,
        level: args.level,
        topicLabel: args.topicLabel,
        ...(args.topicId ? { topicId: args.topicId } : {}),
      } as never);
      showNotice({ tone: "success", title: "Material updated", message: "Material details were saved." });
    } catch (error) {
      showNotice({
        tone: "error",
        title: "Save failed",
        message: getUserFacingErrorMessage(error, "Failed to update material details."),
      });
      throw error;
    } finally {
      setIsSavingDetails(false);
    }
  };

  const handleCreateTopic = async (args: {
    title: string;
    summary?: string;
    subjectId: string;
    level: string;
  }) => {
    
    setIsSavingDetails(true);
    try {
      const result = (await createTopic({
        schoolId,
        title: args.title,
        summary: args.summary ?? null,
        subjectId: args.subjectId,
        level: args.level,
      } as never)) as {
        _id: string;
        title: string;
        subjectId: string;
        subjectName: string;
        level: string;
        termId: string;
        status: "draft" | "active" | "retired";
      };

      showNotice({
        tone: "success",
        title: "Topic ready",
        message: `Topic "${result.title}" is now available for attachment.`,
      });

      return result;
    } catch (error) {
      showNotice({
        tone: "error",
        title: "Topic creation failed",
        message: getUserFacingErrorMessage(error, "Failed to create the topic."),
      });
      throw error;
    } finally {
      setIsSavingDetails(false);
    }
  };

  const handleSaveState = async (args: {
    materialId: string;
    visibility?: KnowledgeMaterialVisibility;
    reviewStatus?: KnowledgeMaterialReviewStatus;
  }) => {
    
    setIsSavingState(true);
    try {
      const result = (await updateState({
        schoolId,
        materialId: args.materialId,
        ...(args.visibility ? { visibility: args.visibility } : {}),
        ...(args.reviewStatus ? { reviewStatus: args.reviewStatus } : {}),
      } as never)) as {
        materialId: string;
        visibility: KnowledgeMaterialVisibility;
        reviewStatus: KnowledgeMaterialReviewStatus;
      };

      setActiveDetail((current) => {
        if (!current || current.material._id !== result.materialId) {
          return current;
        }

        return {
          ...current,
          material: {
            ...current.material,
            visibility: result.visibility,
            reviewStatus: result.reviewStatus,
          },
        };
      });

      showNotice({ tone: "success", title: "Material state updated", message: "The material access settings were updated." });
    } catch (error) {
      showNotice({
        tone: "error",
        title: "State update failed",
        message: getUserFacingErrorMessage(error, "Failed to update visibility or review state."),
      });
      throw error;
    } finally {
      setIsSavingState(false);
    }
  };

  const handleArchiveMaterial = async (materialId: string) => {
    await handleSaveState({
      materialId,
      visibility: "private_owner",
      reviewStatus: "archived",
    });
  };

  if (!subjects || !classes || !libraryData) {
    return <LoadingShell />;
  }

  return (
    <div className="lg:h-full lg:overflow-hidden flex flex-col bg-ui-bg">
      <style jsx global>{`
        .knowledge-scrollbar::-webkit-scrollbar {
          width: 5px;
        }
        .knowledge-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .knowledge-scrollbar::-webkit-scrollbar-thumb {
          background: transparent;
          border-radius: 9999px;
        }
        .knowledge-scrollbar:hover::-webkit-scrollbar-thumb {
          background: rgba(15, 23, 42, 0.15);
        }
      `}</style>

      <AdminSheet
        isOpen={isFiltersOpen && isMobile}
        onClose={() => setIsFiltersOpen(false)}
        title="Library Filters"
        description="Filter by visibility, review state, or source type."
      >
        <div className="pt-4">
          <KnowledgeLibraryFilters
            filters={filters}
            subjects={subjects}
            onChange={(patch) => setFilters((current) => ({ ...current, ...patch }))}
            onClear={handleClearFilters}
          />
          <div className="mt-8">
            <button
              onClick={() => setIsFiltersOpen(false)}
              className="w-full h-11 rounded-xl bg-ui-accent text-ui-accent-contrast text-[11px] font-black uppercase tracking-widest hover:bg-ui-accent transition-all"
            >
              Apply Filters
            </button>
          </div>
        </div>
      </AdminSheet>

      <AdminSheet
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        title="Upload material"
        description="Add a secure source to the school knowledge library."
      >
        <KnowledgeMaterialUploadForm
          subjects={uploadSubjects}
          levelOptions={levelOptions}
          isAdmin
          isUploading={isUploading}
          readiness={uploadReadiness}
          checkDuplicate={handleDuplicateCheck}
          onUpload={handleUpload}
        />
      </AdminSheet>

      <AdminSheet
        isOpen={Boolean(selectedMaterialId) && isMobile}
        onClose={() => setSelectedMaterialId(null)}
        title="Library inspector"
        description="Review and override knowledge materials."
      >
        <KnowledgeMaterialDetailPanel
          detail={activeDetail}
          subjects={subjects}
          topics={topics ?? []}
          levelOptions={levelOptions}
          variant="sheet"
          isSavingDetails={isSavingDetails}
          isSavingState={isSavingState}
          onSaveDetails={handleSaveDetails}
          onCreateTopic={handleCreateTopic}
          onSaveState={handleSaveState}
          onArchiveMaterial={handleArchiveMaterial}
          onClose={() => setSelectedMaterialId(null)}
        />
      </AdminSheet>

      <div className="flex flex-1 min-h-0 flex-col lg:flex-row-reverse">
        <aside className="hidden lg:block w-full border-l bg-ui-surface backdrop-blur-xl p-4 md:p-6 lg:h-full lg:w-[420px] lg:overflow-y-auto knowledge-scrollbar shrink-0">
          <KnowledgeMaterialDetailPanel
            detail={activeDetail}
            subjects={subjects}
            topics={topics ?? []}
            levelOptions={levelOptions}
            isSavingDetails={isSavingDetails}
            isSavingState={isSavingState}
            onSaveDetails={handleSaveDetails}
            onCreateTopic={handleCreateTopic}
            onSaveState={handleSaveState}
            onArchiveMaterial={handleArchiveMaterial}
            onClose={() => setSelectedMaterialId(null)}
          />
        </aside>

        <main className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto knowledge-scrollbar p-4 md:p-5">
          <div className="mx-auto max-w-[1400px] space-y-1.5">
            <PageHeader tone="first-bell"
              eyebrow="Academics / Knowledge library"
              title="Curriculum and teaching resources"
              description="Review and manage the materials available at your school."
              className="gap-1.5 [&_h1]:font-[family-name:var(--melo-font-ui)]"
              actions={
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsUploadOpen(true)}
                    aria-label={canUploadMaterials ? "Upload material" : "Review upload readiness"}
                    className="group flex h-7 items-center gap-1.5 rounded-lg bg-ui-accent px-2.5 text-[8px] font-black uppercase tracking-[0.2em] text-ui-accent-contrast shadow-sm transition-all hover:bg-ui-accent"
                  >
                    <Upload className="h-3 w-3" />
                    Upload
                  </button>
                  <Link
                    href="/academic/knowledge/assessment-profiles"
                    className="group flex h-7 items-center gap-1.5 rounded-lg border border-ui-border bg-ui-surface px-2.5 text-[8px] font-black uppercase tracking-[0.2em] text-ui-fg-muted shadow-sm transition-all hover:border-ui-accent-fg hover:bg-ui-accent hover:text-ui-accent-contrast"
                  >
                    <Settings2 className="h-3 w-3 opacity-40 group-hover:opacity-100" />
                    Profiles
                  </Link>
                </div>
              }
            />

            <div className="flex flex-wrap items-center gap-2 border-b border-ui-border pb-1.5">
              <StatGroup
                stats={[
                  { label: "Loaded", value: summary.loaded, icon: <BookOpenText className="h-3.5 w-3.5" /> },
                  { label: "Approved", value: summary.approved, icon: <ShieldCheck className="h-3.5 w-3.5" /> },
                  { label: "Pending", value: summary.pendingReview, icon: <Clock3 className="h-3.5 w-3.5" /> },
                  { label: "Needs attention", value: summary.needsAttention, icon: <Filter className="h-3.5 w-3.5" /> },
                ]}
                variant="scroll"
              />
            </div>


            <div className="space-y-2.5">
              {!isMobile ? (
                <KnowledgeLibraryFilters
                  filters={filters}
                  subjects={subjects}
                  onChange={(patch) => setFilters((current) => ({ ...current, ...patch }))}
                  onClear={handleClearFilters}
                />
              ) : (
                <div className="flex items-center gap-2 py-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ui-fg-muted" />
                    <input
                      value={filters.searchQuery}
                      onChange={(e) => setFilters(curr => ({ ...curr, searchQuery: e.target.value }))}
                      placeholder="Search title, owner..."
                      className="h-10 w-full rounded-xl border border-ui-border bg-ui-surface pl-9 pr-3 text-xs font-bold text-ui-fg outline-none transition-all placeholder:text-ui-fg-muted focus:border-ui-accent-fg shadow-sm"
                    />
                  </div>
                  <button
                    onClick={() => setIsFiltersOpen(true)}
                    className="flex h-10 w-10 items-center justify-center rounded-xl border border-ui-border bg-ui-surface text-ui-fg-muted shadow-sm transition-all hover:border-ui-accent-fg hover:text-ui-fg"
                  >
                    <Filter className="h-4 w-4" />
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between border-b border-ui-accent-fg pb-1">
                <div className="flex items-center gap-1">
                  <div className="h-1 w-1 rounded-full bg-status-success-border animate-pulse" />
                  <h2 className="text-base font-extrabold tracking-tight text-ui-fg">Library materials</h2>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-ui-border bg-ui-surface px-1 py-0.5 text-[7px] font-black uppercase tracking-[0.18em] text-ui-fg-muted">
                  <Sparkles className="h-2 w-2 text-ui-fg-muted" />
                  {filteredMaterials.length} Documents
                </span>
              </div>
            </div>

            <KnowledgeMaterialList
              materials={filteredMaterials}
              selectedMaterialId={selectedMaterialId}
              onSelectMaterial={setSelectedMaterialId}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
