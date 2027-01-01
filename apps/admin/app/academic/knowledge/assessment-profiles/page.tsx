"use client";

import type { Id } from "@school/convex/_generated/dataModel";
import { useActiveBranch } from "@/useActiveBranch";

import { useMutation, useQuery } from "convex/react";
import { AssessmentProfileStudioScreen } from "./components/AssessmentProfileStudioScreen";
import type { AssessmentProfileDraft, Profile } from "./types";

export default function AssessmentGenerationProfilesPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <AssessmentGenerationProfilesPageContent key={schoolId} schoolId={schoolId} /> : <p role="status" className="p-6 text-sm text-ui-fg-muted">Loading assessment profiles…</p>;
}

function AssessmentGenerationProfilesPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const profiles = useQuery(
    "functions/academic/lessonKnowledgeAssessmentProfiles:listAssessmentGenerationProfiles" as never,
    { schoolId, includeInactive: true } as never
  ) as Profile[] | undefined;

  const saveProfileMutation = useMutation(
    "functions/academic/lessonKnowledgeAssessmentProfiles:saveAssessmentGenerationProfile" as never
  );

  const handleSaveProfile = async (draft: AssessmentProfileDraft) => {
    return (await saveProfileMutation({ ...draft, schoolId } as never)) as string;
  };

  if (!profiles) {
    return (
      <div className="flex h-screen items-center justify-center bg-ui-surface-subtle">
        <div className="animate-pulse space-y-4 text-center">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-ui-surface-subtle" />
          <div className="h-4 w-32 rounded-lg bg-ui-surface-subtle" />
        </div>
      </div>
    );
  }

  return (
    <AssessmentProfileStudioScreen
      profiles={profiles}
      onSaveProfile={handleSaveProfile}
    />
  );
}
