"use client";

import type { Id } from "@school/convex/_generated/dataModel";
import { useActiveBranch } from "@/useActiveBranch";

import { useEffect, useMemo, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import { getUserFacingErrorMessage, useDebouncedValue } from "@school/shared";

import type { SubjectRecord } from "@/types";

import { InstructionTemplateStudioScreen } from "./components/InstructionTemplateStudioScreen";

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
import type {
  InstructionTemplateDraft,
  InstructionTemplateListResponse,
  InstructionTemplateOutputType,
} from "./types";

function LoadingShell() {
  return (
    <div className="lg:h-full lg:min-h-0 lg:overflow-hidden flex flex-col bg-ui-surface-subtle">
      <div className="flex flex-1 min-h-0 flex-col lg:flex-row">
        <aside className="w-full border-b lg:border-b-0 lg:border-r border-ui-border bg-ui-surface p-4 md:p-6 lg:h-full lg:w-[390px] lg:overflow-y-auto shrink-0">
          <div className="animate-pulse space-y-4">
            <div className="h-16 rounded-2xl bg-ui-surface-subtle" />
            <div className="h-14 rounded-2xl bg-ui-surface-subtle" />
            <div className="h-12 rounded-2xl bg-ui-surface-subtle" />
            <div className="h-10 rounded-2xl bg-ui-surface-subtle" />
            <div className="h-72 rounded-2xl bg-ui-surface-subtle" />
          </div>
        </aside>
        <main className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto p-4 md:p-8">
          <div className="mx-auto max-w-[1500px] space-y-6 md:space-y-8 animate-pulse">
            <div className="h-20 rounded-2xl bg-ui-surface-subtle" />
            <div className="h-14 rounded-2xl bg-ui-surface-subtle" />
            <div className="h-48 rounded-2xl bg-ui-surface-subtle" />
            <div className="grid gap-4 xl:grid-cols-2">
              <div className="h-52 rounded-2xl bg-ui-surface-subtle" />
              <div className="h-52 rounded-2xl bg-ui-surface-subtle" />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function parseWholeNumber(value: string, label: string, minimum: number) {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error(`${label} is required`);
  }

  const next = Number(normalized);
  if (!Number.isFinite(next) || !Number.isInteger(next) || next < minimum) {
    throw new Error(`${label} must be a whole number of ${minimum} or more`);
  }

  return next;
}

export default function InstructionTemplateStudioPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <InstructionTemplateStudioPageContent key={schoolId} schoolId={schoolId} /> : <LoadingShell />;
}

function InstructionTemplateStudioPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const subjects = useQuery("functions/academic/academicSetup:listSubjects" as never, { schoolId } as never) as SubjectRecord[] | undefined;
  const classes = useQuery("functions/academic/academicSetup:listClassOptions" as never, { schoolId } as never) as ClassOptionRecord[] | undefined;
  const [outputType, setOutputType] = useState<InstructionTemplateOutputType>("lesson_plan");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 250);

  const levelOptions = useMemo<LevelOption[]>(() => {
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
  }, [classes]);

  const data = useQuery(
    "functions/academic/lessonKnowledgeTemplates:listInstructionTemplates" as never,
    ({
      schoolId,
      outputType,
      searchQuery: debouncedSearchQuery.trim() || undefined,
    } as never)
  ) as InstructionTemplateListResponse | undefined;

  const saveTemplate = useMutation("functions/academic/lessonKnowledgeTemplates:saveInstructionTemplate" as never);
  const importTemplate = useAction(api.functions.academic.instructionTemplateImportActions.analyze);

  const [hasLoadedCatalog, setHasLoadedCatalog] = useState(false);
  useEffect(() => { if (data) setHasLoadedCatalog(true); }, [data]);
  const templates = useMemo(() => data?.templates ?? [], [data]);
  const summary = useMemo(
    () => data?.summary ?? { total: 0, active: 0, defaultCount: 0, inactive: 0 },
    [data]
  );

  const handleSaveTemplate = async (draft: InstructionTemplateDraft) => {
    try {
      return (await saveTemplate({
        schoolId,
        templateId: draft.templateId ?? null,
        outputType: draft.outputType,
        title: draft.title,
        description: draft.description.trim() ? draft.description : null,
        templateScope: draft.templateScope,
        subjectId: draft.subjectId ?? null,
        level: draft.level.trim() ? draft.level : null,
        isSchoolDefault: draft.isSchoolDefault,
        isActive: draft.isActive,
        sourcePresetId: draft.sourcePresetId,
        sourcePresetVersion: draft.sourcePresetVersion,
        objectiveMinimums: {
          minimumObjectives: parseWholeNumber(draft.objectiveMinimums.minimumObjectives, "Minimum objectives", 1),
          minimumSourceMaterials: parseWholeNumber(
            draft.objectiveMinimums.minimumSourceMaterials,
            "Minimum source materials",
            0
          ),
          minimumSections: parseWholeNumber(draft.objectiveMinimums.minimumSections, "Minimum sections", 1),
        },
        sectionDefinitions: draft.sections.map((section) => ({
          id: section.id,
          label: section.label,
          required: section.required,
          guidance: section.guidance.trim() || null,
          formatHint: section.formatHint || null,
          minimumWordCount: section.minimumWordCount.trim()
            ? parseWholeNumber(section.minimumWordCount, `Minimum word count for ${section.label || "section"}`, 1)
            : null,
        })),
      } as never)) as string;
    } catch (error) {
      throw new Error(getUserFacingErrorMessage(error, "Failed to save template."));
    }
  };

  if (!subjects || !classes || (!data && !hasLoadedCatalog)) {
    return <LoadingShell />;
  }

  return (
    <InstructionTemplateStudioScreen
      subjects={subjects}
      levelOptions={levelOptions}
      templates={templates}
      summary={summary}
      outputType={outputType}
      searchQuery={searchQuery}
      onOutputTypeChange={setOutputType}
      onSearchQueryChange={setSearchQuery}
      onSaveTemplate={handleSaveTemplate}
      onImportTemplate={(file) => importTemplate({ ...file, schoolId })}
    />
  );
}
