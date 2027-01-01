"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAction, useMutation, useQuery } from "convex/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Id } from "@school/convex/_generated/dataModel";
import {
  buildTeacherPlanningLibraryAttachHref,
  parsePlanningContextFromSearchParams,
} from "@school/shared";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { api } from "@school/convex/_generated/api";
import { useDirtyForm } from "@school/shared/drafts";
import { useAuth } from "@/lib/AuthProvider";

import { TeacherHeader } from "@/lib/components/ui/TeacherHeader";
import { QuestionBankWorkspaceScreen } from "./components/QuestionBankWorkspaceScreen";
import { useAiSpendReview } from "../AiSpendReview";
import { getPlanningSourceSyncKey } from "../source-sync";
import type {
  AssessmentBankGenerationResult,
  AssessmentBankSaveResult,
  AssessmentDraftMode,
  AssessmentWorkspaceData,
} from "./types";
import { normalizeAssessmentSourceIds, assessmentDraftModeOptions } from "./types";

function LoadingShell() {
  return (
    <div className="space-y-4">
      <div className="h-24 rounded-[2rem] border border-slate-200 bg-white shadow-sm animate-pulse" />
      <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)_320px]">
        <div className="h-[520px] rounded-[2rem] border border-slate-200 bg-white shadow-sm animate-pulse" />
        <div className="h-[820px] rounded-[2rem] border border-slate-200 bg-white shadow-sm animate-pulse" />
        <div className="h-[520px] rounded-[2rem] border border-slate-200 bg-white shadow-sm animate-pulse" />
      </div>
    </div>
  );
}

function parseDraftMode(rawValue: string | null): AssessmentDraftMode {
  return assessmentDraftModeOptions.some((option) => option.value === rawValue)
    ? (rawValue as AssessmentDraftMode)
    : "practice_quiz";
}

function getQuestionBankGenerationToast(error: unknown): {
  title: string;
  description: string;
} {
  const message = getErrorMessage(error, "Something went wrong while generating. Please try again.");
  const countMatch = message.match(/returned (\d+) questions?, but (\d+) were requested/i);

  if (countMatch) {
    const actual = Number(countMatch[1]);
    const expected = Number(countMatch[2]);
    return {
      title: "Couldn't generate enough questions",
      description: `Generated ${actual} question${actual === 1 ? "" : "s"}, but ${expected} were requested. Try fewer questions or add more source material.`,
    };
  }

  return {
    title: "Unable to generate assessment draft",
    description: message,
  };
}

export default function QuestionBankPage() {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  if (workspaceAccess?.state !== "ready" || (selectedSchoolId && selectedSchoolId !== workspaceAccess.branch.schoolId)) {
    return <p role="status">Checking branch access…</p>;
  }
  const schoolId = workspaceAccess.branch.schoolId as Id<"schools">;
  return <QuestionBankWorkspace key={schoolId} schoolId={schoolId} actorId={workspaceAccess.compatibility.legacyUserId} />;
}

function QuestionBankWorkspace({ schoolId, actorId }: { schoolId: Id<"schools">; actorId?: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [draftMode, setDraftMode] = useState<AssessmentDraftMode>(parseDraftMode(searchParams.get("mode")));
  const [targetTopicLabel, setTargetTopicLabel] = useState("");
  const [savedTopicLabel, setSavedTopicLabel] = useState("");
  const [settingsKey, setSettingsKey] = useState("");
  const requestDeparture = useDirtyForm({
    name: "Assessment topic",
    isDirty: targetTopicLabel !== savedTopicLabel,
    discard: () => setTargetTopicLabel(savedTopicLabel),
  });

  const sourceIdsParam = searchParams.get("sourceIds");
  const selectedSourceIds = useMemo(
    () => normalizeAssessmentSourceIds(sourceIdsParam),
    [sourceIdsParam]
  );
  const planningContext = useMemo(
    () => parsePlanningContextFromSearchParams(new URLSearchParams(searchParams.toString())),
    [searchParams]
  );

  const workspace = useQuery(
    "functions/academic/lessonKnowledgeAssessmentDrafts:getTeacherAssessmentBankWorkspace" as never,
    {
      schoolId,
      draftMode,
      sourceIds: selectedSourceIds,
      planningContext:
        planningContext?.kind === "topic" || planningContext?.kind === "exam_scope"
          ? planningContext
          : undefined,
    } as never
  ) as AssessmentWorkspaceData | undefined;

  const saveDraft = useMutation(
    "functions/academic/lessonKnowledgeAssessmentDrafts:saveTeacherAssessmentBankDraft" as never
  );
  const quoteDraft = useAction(api.functions.academic.documentGeneration.quoteTeacherAssessmentDraft);
  const generateDraftAction = useAction(api.functions.academic.documentGeneration.generateTeacherAssessmentDraft);
  const effectiveSourceIds = useMemo(() => {
    if (selectedSourceIds.length > 0) {
      return selectedSourceIds;
    }
    if (workspace?.sourceIds && workspace.sourceIds.length > 0) {
      return workspace.sourceIds;
    }
    return workspace?.selectedSources.map((source) => source._id) ?? [];
  }, [selectedSourceIds, workspace?.sourceIds, workspace?.selectedSources]);
  const sourceSyncKey = getPlanningSourceSyncKey(schoolId, actorId ?? undefined, workspace?.planningContext ?? null);

  useEffect(() => {
    if (!sourceSyncKey || selectedSourceIds.length > 0) {
      return;
    }

    const syncedValue = window.localStorage.getItem(sourceSyncKey);
    const syncedSourceIds = normalizeAssessmentSourceIds(syncedValue);
    if (syncedSourceIds.length === 0) {
      return;
    }

    const params = new URLSearchParams(searchParams.toString());
    params.set("sourceIds", syncedSourceIds.join(","));
    params.set("sourceOrigin", "workspace_sync");
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }, [pathname, router, searchParams, selectedSourceIds.length, sourceSyncKey]);

  useEffect(() => {
    if (!sourceSyncKey || !workspace) return;
    window.localStorage.setItem(sourceSyncKey, workspace.selectedSources.map(source => source._id).join(","));
  }, [workspace, sourceSyncKey]);

  const updateSelectedSourceIds = (nextIds: string[]) => {
    const params = new URLSearchParams(searchParams.toString());
    if (nextIds.length > 0) {
      params.set("sourceIds", nextIds.join(","));
    } else {
      params.delete("sourceIds");
    }

    const nextQuery = params.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  };

  const updateDraftMode = useCallback(
    (nextMode: AssessmentDraftMode) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("mode", nextMode);
      const nextQuery = params.toString();
      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
      setDraftMode(nextMode);
    },
    [pathname, router, searchParams]
  );

  const handleRemoveSource = (sourceId: string) => {
    updateSelectedSourceIds(effectiveSourceIds.filter((id) => id !== sourceId));
  };

  const handleOpenLibrary = async () => {
    const currentQuery = searchParams.toString();
    const returnTo = currentQuery ? `${pathname}?${currentQuery}` : pathname;
    const href = buildTeacherPlanningLibraryAttachHref({ returnTo, sourceIds: effectiveSourceIds });
    if (await requestDeparture({ kind: "router", href })) router.push(href);
  };

  const effectiveTopicLabel =
    workspace?.planningContext?.kind === "topic"
      ? workspace.planningContext.topicTitle
      : workspace?.sourceContext.topicLabel ?? (targetTopicLabel.trim() || null);
  const { reviewAfterQuote, reviewDialog } = useAiSpendReview(JSON.stringify({ draftMode, sourceIds: effectiveSourceIds, topic: effectiveTopicLabel, planningContext, settingsKey }), schoolId);

  useEffect(() => {
    if (planningContext?.kind === "exam_scope" && draftMode !== "exam_draft") {
      updateDraftMode("exam_draft");
    }
  }, [draftMode, planningContext, updateDraftMode]);

  useEffect(() => {
    const label = workspace?.sourceContext.topicLabel ?? "";
    setTargetTopicLabel(label);
    setSavedTopicLabel(label);
  }, [workspace?.sourceContext.topicLabel, effectiveSourceIds, draftMode]);

  const handleSaveDraft = async (draft: {
    effectiveGenerationSettings: NonNullable<AssessmentWorkspaceData["draft"]["effectiveGenerationSettings"]>;
    title: string;
    description: string | null;
    items: Array<{
      questionType: "multiple_choice" | "short_answer" | "essay" | "true_false" | "fill_in_the_blank";
      difficulty: "easy" | "medium" | "hard";
      promptText: string;
      answerText: string;
      explanationText: string;
      marks: number | null;
      tags: string[];
    }>;
  }) => {
    if (!workspace) {
      throw new Error("Workspace is still loading.");
    }

    const effectiveSubjectId = workspace.planningContext?.subjectId ?? workspace.sourceContext.subjectId ?? null;
    const effectiveLevel = workspace.planningContext?.level ?? workspace.sourceContext.level ?? null;

    if (!effectiveSubjectId || !effectiveLevel) {
      throw new Error("Resolve a valid subject and level before saving this draft.");
    }

    if (draftMode !== "exam_draft" && !effectiveTopicLabel) {
      throw new Error("Add a target topic before saving this draft.");
    }

    try {
      const result = (await saveDraft({
        schoolId,
        bankId: workspace.draft.bankId ?? null,
        draftMode,
        title: draft.title,
        description: draft.description,
        sourceIds: effectiveSourceIds,
        sourceSelectionSnapshot: workspace.draft.sourceSelectionSnapshot ?? "",
        effectiveGenerationSettings: draft.effectiveGenerationSettings,
        subjectId: effectiveSubjectId,
        level: effectiveLevel,
        topicLabel: effectiveTopicLabel,
        planningContext:
          planningContext?.kind === "topic" || planningContext?.kind === "exam_scope"
            ? planningContext
            : undefined,
        items: draft.items,
      } as never)) as AssessmentBankSaveResult;

      setSavedTopicLabel(targetTopicLabel);
      return result;
    } catch (error) {
      const message = getErrorMessage(error, "Failed to save assessment draft.");
      appToast.error("Unable to save assessment draft", {
        id: "teacher-question-bank-save-error",
        description: message,
      });
      throw new Error(message);
    }
  };

  const handleGenerateDraft = async (
    effectiveGenerationSettings: NonNullable<AssessmentWorkspaceData["draft"]["effectiveGenerationSettings"]>
  ) => {
    try {
      let planningContextArg:
        | {
            kind: "topic";
            classId: Id<"classes">;
            termId: Id<"academicTerms">;
            subjectId: Id<"subjects">;
            level: string;
            topicId: Id<"knowledgeTopics">;
          }
        | {
            kind: "exam_scope";
            classId: Id<"classes">;
            termId: Id<"academicTerms">;
            subjectId: Id<"subjects">;
            level: string;
            scopeKind: "full_subject_term" | "topic_subset";
            topicIds?: Array<Id<"knowledgeTopics">>;
          }
        | undefined;

      if (planningContext?.kind === "topic") {
        planningContextArg = {
          kind: "topic",
          classId: planningContext.classId as Id<"classes">,
          termId: planningContext.termId as Id<"academicTerms">,
          subjectId: planningContext.subjectId as Id<"subjects">,
          level: planningContext.level,
          topicId: planningContext.topicId as Id<"knowledgeTopics">,
        };
      } else if (planningContext?.kind === "exam_scope") {
        planningContextArg = {
          kind: "exam_scope",
          classId: planningContext.classId as Id<"classes">,
          termId: planningContext.termId as Id<"academicTerms">,
          subjectId: planningContext.subjectId as Id<"subjects">,
          level: planningContext.level,
          scopeKind: planningContext.scopeKind as "full_subject_term" | "topic_subset",
          ...(planningContext.topicIds && planningContext.topicIds.length > 0
            ? { topicIds: planningContext.topicIds.map((id) => id as Id<"knowledgeTopics">) }
            : {}),
        };
      } else {
        planningContextArg = undefined;
      }

      const request = {
        schoolId,
        draftMode,
        sourceIds: effectiveSourceIds as Array<Id<"knowledgeMaterials">>,
        targetTopicLabel: effectiveTopicLabel ?? undefined,
        planningContext: planningContextArg,
        effectiveGenerationSettings: {
          ...effectiveGenerationSettings,
          profileId:
            effectiveGenerationSettings.profileId == null
              ? null
              : (effectiveGenerationSettings.profileId as Id<"assessmentGenerationProfiles">),
        },
      };
      const attemptId = await reviewAfterQuote(
        () => quoteDraft({ ...request, idempotencyKey: crypto.randomUUID().replaceAll("-", "") }),
        draftMode.replaceAll("_", " "), effectiveSourceIds.length);
      const result = (await generateDraftAction({ schoolId, attemptId })) as AssessmentBankGenerationResult;
      return result;
    } catch (error) {
      const toastMessage = getQuestionBankGenerationToast(error);
      appToast.error(toastMessage.title, {
        id: "teacher-question-bank-generate-error",
        description: toastMessage.description,
      });
      throw new Error(toastMessage.description);
    }
  };

  const onGenerationSettingsChange = useCallback((settings: NonNullable<AssessmentWorkspaceData["draft"]["effectiveGenerationSettings"]>) => setSettingsKey(JSON.stringify(settings)), []);

  if (!workspace) {
    return <LoadingShell />;
  }

  return (
    <div className="w-full h-full flex flex-col min-h-0 bg-slate-50/50 overflow-hidden">
      <div className="shrink-0 border-b border-slate-200/80 bg-white px-4 py-3 md:px-8 flex items-center justify-between z-10">
        <TeacherHeader
          title="Question Bank Workspace"
          label="Teacher Planning"
          description="Design and refine assessment collections using your course repository and AI-driven generation profiles."
          actions={
            <div className="flex items-center gap-2">
              <Link
                href="/planning/library"
                className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-bold text-slate-600 transition hover:bg-slate-50"
              >
                Back to library
              </Link>
            </div>
          }
        />
      </div>

      {workspace.planningContext?.kind === "topic" || workspace.sourceContext.topicLabel || draftMode === "exam_draft" ? null : (
        <div className="shrink-0 mx-4 md:mx-8 my-3 rounded-xl border border-amber-200 bg-amber-50 p-4 shadow-2xs">
          <label className="block text-[10px] font-black uppercase tracking-widest text-amber-700">Target topic for generation</label>
          <input
            value={targetTopicLabel}
            onChange={(event) => setTargetTopicLabel(event.target.value)}
            placeholder="e.g. Photosynthesis and food chains"
            className="mt-1.5 w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs font-semibold text-slate-950 outline-none focus:ring-2 focus:ring-amber-500/20"
          />
          <p className="mt-1.5 text-[11px] font-medium leading-relaxed text-amber-900/60">
            Your selected sources are broad planning references, so the workspace will not derive a topic from them. Add a target topic to steer this question-bank generation.
          </p>
        </div>
      )}

      {reviewDialog}
      <div className="flex-1 min-h-0 w-full overflow-hidden">
        <QuestionBankWorkspaceScreen
          key={`${draftMode}:${effectiveSourceIds.join(",")}:${workspace.planningContext?.planningContextKey ?? "compat"}`}
          workspace={workspace}
          onDraftModeChange={updateDraftMode}
          onRemoveSource={handleRemoveSource}
          onOpenLibrary={handleOpenLibrary}
          onSaveDraft={handleSaveDraft}
          onGenerateDraft={handleGenerateDraft}
          onGenerationSettingsChange={onGenerationSettingsChange}
        />
      </div>
    </div>
  );
}
