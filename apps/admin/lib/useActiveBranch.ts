import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";

export function useActiveBranch() {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const activeBranchId = workspaceAccess?.state === "ready" &&
    (!selectedSchoolId || selectedSchoolId === workspaceAccess.branch.schoolId)
    ? workspaceAccess.branch.schoolId as Id<"schools">
    : undefined;
  return { activeBranchId };
}
