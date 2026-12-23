import { mutation, query } from "../../_generated/server";
import { requireCapability } from "./rbac";
import { ConvexError, v } from "convex/values";
import {
  assertAdminForSchool,
  getAuthenticatedSchoolMembership,
} from "./auth";
import {
  assertAggregationContributionTotals,
  listActiveClassSubjectAggregations,
} from "./subjectAggregationHelpers";
import { listClassAggregationOptOuts } from "./subjectAggregationSelectionHelpers";
import { assertBranchDoc } from "../foundation/tenantScope";

async function syncUmbrellaSelectionsForAggregation(
  ctx: any,
  args: {
    schoolId: any;
    classId: any;
    aggregationId: any;
    umbrellaSubjectId: any;
    componentSubjectIds: string[];
  }
) {
  const classSelections = await ctx.db
    .query("studentSubjectSelections")
    .withIndex("by_class", (q: any) => q.eq("classId", args.classId))
    .collect();

  const selectionsByStudentAndSession = new Map<
    string,
    {
      studentId: any;
      sessionId: any;
      subjectIds: Set<string>;
    }
  >();

  for (const selection of classSelections) {
    if (String(selection.schoolId) !== String(args.schoolId)) {
      continue;
    }

    const key = `${String(selection.studentId)}:${String(selection.sessionId)}`;
    if (!selectionsByStudentAndSession.has(key)) {
      selectionsByStudentAndSession.set(key, {
        studentId: selection.studentId,
        sessionId: selection.sessionId,
        subjectIds: new Set<string>(),
      });
    }
    selectionsByStudentAndSession
      .get(key)!
      .subjectIds.add(String(selection.subjectId));
  }

  const sessionIds = Array.from(
    new Set(
      Array.from(selectionsByStudentAndSession.values()).map((entry) =>
        String(entry.sessionId)
      )
    )
  );

  const optOutsBySession = new Map<string, Set<string>>();
  for (const sessionId of sessionIds) {
    const optOuts = await listClassAggregationOptOuts(ctx, {
      classId: args.classId,
      sessionId: sessionId as any,
    });
    optOutsBySession.set(
      sessionId,
      new Set(
        optOuts
          .filter((optOut: any) => String(optOut.aggregationId) === String(args.aggregationId))
          .map((optOut: any) => `${String(optOut.studentId)}:${String(optOut.sessionId)}`)
      )
    );
  }

  for (const entry of selectionsByStudentAndSession.values()) {
    const sessionKey = String(entry.sessionId);
    const studentSessionKey = `${String(entry.studentId)}:${sessionKey}`;
    const sessionOptOuts = optOutsBySession.get(sessionKey) ?? new Set<string>();

    if (sessionOptOuts.has(studentSessionKey)) {
      continue;
    }

    if (entry.subjectIds.has(String(args.umbrellaSubjectId))) {
      continue;
    }

    const allComponentsSelected = args.componentSubjectIds.every((componentSubjectId) =>
      entry.subjectIds.has(componentSubjectId)
    );
    if (!allComponentsSelected) {
      continue;
    }

    await ctx.db.insert("studentSubjectSelections", {
      schoolId: args.schoolId,
      studentId: entry.studentId,
      classId: args.classId,
      subjectId: args.umbrellaSubjectId,
      sessionId: entry.sessionId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
}

export const getClassSubjectAggregations = query({
  args: {
    schoolId: v.optional(v.id("schools")),
    classId: v.id("classes"),
  },
  returns: v.array(
    v.object({
      _id: v.id("classSubjectAggregations"),
      classId: v.id("classes"),
      umbrellaSubjectId: v.id("subjects"),
      umbrellaSubjectName: v.string(),
      strategy: v.union(
        v.literal("fixed_contribution"),
        v.literal("raw_combined_normalized")
      ),
      reportDisplayMode: v.union(
        v.literal("umbrella_only"),
        v.literal("umbrella_with_breakdown")
      ),
      components: v.array(
        v.object({
          _id: v.id("classSubjectAggregationComponents"),
          componentSubjectId: v.id("subjects"),
          componentSubjectName: v.string(),
          order: v.number(),
          contributionMax: v.optional(v.number()),
          rawMaxOverride: v.optional(v.number()),
          includeCA: v.boolean(),
          includeExam: v.boolean(),
        })
      ),
    })
  ),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const classDoc = await ctx.db.get(args.classId);
    assertBranchDoc(classDoc, schoolId, { excludeArchived: true });

    const aggregations = await listActiveClassSubjectAggregations(ctx, {
      schoolId,
      classId: args.classId,
    });

    return aggregations.map((aggregation) => ({
      _id: aggregation._id,
      classId: aggregation.classId,
      umbrellaSubjectId: aggregation.umbrellaSubjectId,
      umbrellaSubjectName: aggregation.umbrellaSubjectName,
      strategy: aggregation.strategy,
      reportDisplayMode: aggregation.reportDisplayMode,
      components: aggregation.components,
    }));
  },
});

export const saveClassSubjectAggregation = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    aggregationId: v.optional(v.id("classSubjectAggregations")),
    classId: v.id("classes"),
    umbrellaSubjectId: v.id("subjects"),
    strategy: v.union(
      v.literal("fixed_contribution"),
      v.literal("raw_combined_normalized")
    ),
    components: v.array(
      v.object({
        componentSubjectId: v.id("subjects"),
        contributionMax: v.optional(v.number()),
        rawMaxOverride: v.optional(v.number()),
      })
    ),
  },
  returns: v.id("classSubjectAggregations"),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const classDoc = await ctx.db.get(args.classId);
    assertBranchDoc(classDoc, schoolId, { excludeArchived: true });

    if (args.components.length === 0) {
      throw new ConvexError("Select at least one component subject.");
    }

    if (args.schoolId) {
      // An offering row alone does not establish ownership of a subject ID.
      const ids = new Set([args.umbrellaSubjectId, ...args.components.map(component => component.componentSubjectId)]);
      for (const id of ids) assertBranchDoc(await ctx.db.get(id), schoolId, { excludeArchived: true });
    }

    const existingOfferings = await ctx.db
      .query("classSubjects")
      .withIndex("by_class", (q) => q.eq("classId", args.classId))
      .collect();
    const offeredSubjectIds = new Set(
      existingOfferings.filter(offering => !offering.inactive).map((offering) => String(offering.subjectId))
    );

    if (!offeredSubjectIds.has(String(args.umbrellaSubjectId))) {
      throw new ConvexError(
        "The umbrella subject must already be offered in the selected class."
      );
    }

    const componentIdSet = new Set<string>();
    for (const component of args.components) {
      const componentId = String(component.componentSubjectId);
      if (!offeredSubjectIds.has(componentId)) {
        throw new ConvexError(
          "Every component subject must already be offered in the selected class."
        );
      }
      if (componentId === String(args.umbrellaSubjectId)) {
        throw new ConvexError(
          "The umbrella subject cannot also be one of its own components."
        );
      }
      if (componentIdSet.has(componentId)) {
        throw new ConvexError(
          "The same component subject cannot be added more than once."
        );
      }
      componentIdSet.add(componentId);
    }

    assertAggregationContributionTotals(args.strategy, args.components);

    const activeAggregations = await listActiveClassSubjectAggregations(ctx, {
      schoolId,
      classId: args.classId,
    });
    const currentAggregationId = args.aggregationId
      ? String(args.aggregationId)
      : null;
    const competingAggregations = activeAggregations.filter(
      (aggregation) => String(aggregation._id) !== currentAggregationId
    );

    const competingUmbrellaIds = new Set(
      competingAggregations.map((aggregation) => String(aggregation.umbrellaSubjectId))
    );
    const competingComponentIds = new Set(
      competingAggregations.flatMap((aggregation) =>
        aggregation.components.map((component) => String(component.componentSubjectId))
      )
    );

    if (competingUmbrellaIds.has(String(args.umbrellaSubjectId))) {
      throw new ConvexError(
        "This umbrella subject already has an active aggregation for the class."
      );
    }

    if (competingComponentIds.has(String(args.umbrellaSubjectId))) {
      throw new ConvexError(
        "A subject already used as a component cannot be reused as an umbrella subject in the same class."
      );
    }

    for (const component of args.components) {
      const componentId = String(component.componentSubjectId);
      if (competingUmbrellaIds.has(componentId)) {
        throw new ConvexError(
          "A subject already used as an umbrella subject cannot be reused as a component in the same class."
        );
      }
      if (competingComponentIds.has(componentId)) {
        throw new ConvexError(
          "A component subject can only belong to one active aggregation in the same class."
        );
      }
    }

    const now = Date.now();
    let aggregationId = args.aggregationId;

    if (aggregationId) {
      const currentAggregationId = aggregationId;
      const existing = await ctx.db.get(currentAggregationId);
      if (
        !existing ||
        existing.schoolId !== schoolId ||
        existing.classId !== args.classId
      ) {
        throw new ConvexError("Aggregation not found.");
      }

      await ctx.db.patch(currentAggregationId, {
        umbrellaSubjectId: args.umbrellaSubjectId,
        strategy: args.strategy,
        reportDisplayMode: "umbrella_only",
        isActive: true,
        updatedAt: now,
        updatedBy: userId,
      });

      const previousComponents = await ctx.db
        .query("classSubjectAggregationComponents")
        .withIndex("by_aggregation", (q) =>
          q.eq("aggregationId", currentAggregationId)
        )
        .collect();

      for (const component of previousComponents) {
        await ctx.db.delete(component._id);
      }
    } else {
      aggregationId = await ctx.db.insert("classSubjectAggregations", {
        schoolId,
        classId: args.classId,
        umbrellaSubjectId: args.umbrellaSubjectId,
        strategy: args.strategy,
        reportDisplayMode: "umbrella_only",
        isActive: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: userId,
      });
    }

    if (!aggregationId) {
      throw new ConvexError("Aggregation could not be saved.");
    }

    for (const [index, component] of args.components.entries()) {
      await ctx.db.insert("classSubjectAggregationComponents", {
        schoolId,
        aggregationId,
        componentSubjectId: component.componentSubjectId,
        order: index,
        ...(component.contributionMax !== undefined
          ? { contributionMax: component.contributionMax }
          : {}),
        ...(component.rawMaxOverride !== undefined
          ? { rawMaxOverride: component.rawMaxOverride }
          : {}),
        includeCA: true,
        includeExam: true,
        createdAt: now,
        updatedAt: now,
      });
    }

    await syncUmbrellaSelectionsForAggregation(ctx, {
      schoolId,
      classId: args.classId,
      aggregationId,
      umbrellaSubjectId: args.umbrellaSubjectId,
      componentSubjectIds: args.components.map((component) =>
        String(component.componentSubjectId)
      ),
    });

    return aggregationId;
  },
});

export const removeClassSubjectAggregation = mutation({
  args: {
    schoolId: v.optional(v.id("schools")),
    aggregationId: v.id("classSubjectAggregations"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, schoolId, role } = await getAuthenticatedSchoolMembership(ctx, { schoolId: args.schoolId });
    if (args.schoolId) await requireCapability(ctx, schoolId, "academic.classes.manage");
    else await assertAdminForSchool(ctx, userId, schoolId, role);

    const aggregation = await ctx.db.get(args.aggregationId);
    if (!aggregation || aggregation.schoolId !== schoolId) {
      throw new ConvexError("Aggregation not found.");
    }

    const components = await ctx.db
      .query("classSubjectAggregationComponents")
      .withIndex("by_aggregation", (q) => q.eq("aggregationId", args.aggregationId))
      .collect();

    for (const component of components) {
      await ctx.db.delete(component._id);
    }

    await ctx.db.patch(args.aggregationId, {
      isActive: false,
      updatedAt: Date.now(),
      updatedBy: userId,
    });

    const optOuts = await ctx.db
      .query("studentSubjectAggregationOptOuts")
      .withIndex("by_aggregation", (q) => q.eq("aggregationId", args.aggregationId))
      .collect();

    for (const optOut of optOuts) {
      await ctx.db.delete(optOut._id);
    }

    return null;
  },
});
