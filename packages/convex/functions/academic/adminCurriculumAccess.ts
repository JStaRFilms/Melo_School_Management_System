import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { requireSchoolModule } from "../foundation/moduleAccess";
import { assertAdminForSchool, getAuthenticatedSchoolMembership } from "./auth";
import { requireCapability } from "./rbac";

export async function requireAdminCurriculumAccess(
  ctx: QueryCtx | MutationCtx,
  selectedSchoolId: Id<"schools"> | undefined,
  module: "curriculum" | "knowledgeLibrary" = "curriculum",
) {
  const capability = "academic.curriculum.manage";
  const actor = await getAuthenticatedSchoolMembership(ctx, { schoolId: selectedSchoolId, capability });
  await assertAdminForSchool(ctx, actor.userId, actor.schoolId, actor.role);
  if (selectedSchoolId) {
    await requireCapability(ctx, actor.schoolId, capability);
    await requireSchoolModule(ctx, actor.schoolId, module);
  }
  return actor;
}
