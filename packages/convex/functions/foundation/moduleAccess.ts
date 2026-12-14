import { ConvexError, v } from "convex/values";
import {
  isSchoolModuleEnabled,
  PLATFORM_MODULE_DEFINITIONS,
  resolveSchoolModuleFeatures,
  type ProductModuleKey,
} from "@school/shared/product-modules";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

type ReadCtx = QueryCtx | MutationCtx;

export const schoolModuleFeaturesValidator = v.object({
  familyPortal: v.boolean(),
  billing: v.boolean(),
  curriculum: v.boolean(),
  knowledgeLibrary: v.boolean(),
  admissions: v.boolean(),
  collectionsV2: v.boolean(),
  bulkCertification: v.boolean(),
  admissionsCapacity: v.boolean(),
  gateAttendance: v.boolean(),
  opsFinance: v.boolean(),
  mondayOps: v.boolean(),
  payroll: v.boolean(),
});

/** Allows rolling platform callers that only submit the original five flags. */
export const schoolModuleFeaturesInputValidator = v.object({
  familyPortal: v.boolean(),
  billing: v.boolean(),
  curriculum: v.boolean(),
  knowledgeLibrary: v.boolean(),
  admissions: v.boolean(),
  collectionsV2: v.optional(v.boolean()),
  bulkCertification: v.optional(v.boolean()),
  admissionsCapacity: v.optional(v.boolean()),
  gateAttendance: v.optional(v.boolean()),
  opsFinance: v.optional(v.boolean()),
  mondayOps: v.optional(v.boolean()),
  payroll: v.optional(v.boolean()),
});

const moduleTitleByKey = new Map(
  PLATFORM_MODULE_DEFINITIONS.map((module) => [module.key, module.title]),
);

export async function isSchoolModuleEnabledForSchool(
  ctx: ReadCtx,
  schoolId: Id<"schools">,
  module: ProductModuleKey,
): Promise<boolean> {
  const school = await ctx.db.get("schools", schoolId);
  if (!school) return false;
  return isSchoolModuleEnabled(school.features, module);
}

export async function requireSchoolModule(
  ctx: ReadCtx,
  schoolId: Id<"schools">,
  ...modules: ProductModuleKey[]
) {
  const school = await ctx.db.get("schools", schoolId);
  if (!school) {
    throw new ConvexError("School not found");
  }
  const resolved = resolveSchoolModuleFeatures(school.features);
  for (const module of modules) {
    if (!resolved[module]) {
      const title = moduleTitleByKey.get(module) ?? module;
      throw new ConvexError({
        code: "MODULE_DISABLED",
        module,
        message: `${title} is not enabled for this school.`,
      });
    }
  }
  return resolved;
}
