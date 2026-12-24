import { ConvexError, v } from "convex/values";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { agentMcpExecutionMode, agentMcpScope } from "../schema/v2AgentControl";
import type { PermissionCapability } from "./academic/rbac";
import { checkSubjectScoreImpact, getSchoolContext, listAcademicPeriods, listClasses, listSubjects } from "./agentMcpAcademics";
import { listBillingSummary, listFeePlans, listPendingApprovals } from "./agentMcpFinance";
import { getClassRoster, getStudentSummary, listHouseholds, listStaff, searchStudents } from "./agentMcpPeople";
import type { McpArgs, McpReadContext, Scope } from "./agentMcpReadSupport";
import { isSchoolModuleEnabledForSchool } from "./foundation/moduleAccess";
import { changeToolDefinition, changeToolNames, hasChangeTools, isChangeTool } from "./agentMcpChangeSets";

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

type Property = { type: "string"; minLength: number; maxLength: number; enum?: string[] } |
  { type: "integer"; minimum: number; maximum: number } | { type: "boolean" };
type Tool = {
  description: string;
  scopes: readonly Scope[];
  capabilities: readonly PermissionCapability[];
  billing?: boolean;
  properties: Record<string, Property>;
  required?: string[];
  run: (ctx: QueryCtx, actor: McpReadContext, args: McpArgs, now: number) => Promise<object>;
};
const text = (maxLength: number) => ({ type: "string", minLength: 1, maxLength }) as const;
const id = text(128);
const paged = (maximum: number) => ({ cursor: text(8192), limit: { type: "integer", minimum: 1, maximum } as const });
const billingPeriod = { sessionId: id, termId: id, ...paged(50) };
const enrollmentStatus = { ...text(32), enum: ["active", "withdrawn", "suspended", "graduated", "transferred_out"] };

const tools = {
  get_school_context: {
    description: "Read the current school branch, active academic period, enabled modules and permitted summary counts. Null counts are unavailable.",
    scopes: ["read"], capabilities: ["settings.general.view"], properties: {}, run: getSchoolContext,
  },
  list_academic_periods: {
    description: "Page through school sessions and their terms, with dates, active flags and the current assessment editing state.",
    scopes: ["read", "academics"], capabilities: ["academic.classes.manage"], properties: paged(15), run: listAcademicPeriods,
  },
  list_classes: {
    description: "List class arms and current subject counts. The session defaults to active. Form teachers and student counts require additional permissions.",
    scopes: ["read", "academics"], capabilities: ["academic.classes.manage"], properties: { sessionId: id, ...paged(10) }, run: listClasses,
  },
  list_subjects: {
    description: "List subjects and their class links. Filter by class to page its links. Assigned teachers require staff or assignment access.",
    scopes: ["read", "academics"], capabilities: ["academic.subjects.manage"],
    properties: { classId: id, includeInactive: { type: "boolean" }, ...paged(15) }, run: listSubjects,
  },
  check_subject_score_impact: {
    description: "Check for recorded scores before deactivating a subject. Narrow by class, session or term if a bounded check is incomplete. Never treat an incomplete or filtered check as proof of school-wide safety.",
    scopes: ["academics"], capabilities: ["academic.subjects.manage", "academic.assessments.adjust"],
    properties: { subjectId: id, classId: id, sessionId: id, termId: id }, required: ["subjectId"], run: checkSubjectScoreImpact,
  },
  list_staff: {
    description: "List active staff in the current school branch, their roles and bounded teaching assignments. No contact or sign-in details.",
    scopes: ["read", "people"], capabilities: ["staff.list.view"], properties: paged(15), run: listStaff,
  },
  search_students: {
    description: "Find students by name or exact admission number. Optionally filter by class or enrollment status. Continue while nextCursor is present, even after an empty page.",
    scopes: ["read", "people"], capabilities: ["enrollment.intakes.manage"],
    properties: { name: text(120), admissionNumber: id, classId: id, enrollmentStatus, ...paged(50) }, run: searchStudents,
  },
  get_student_summary: {
    description: "Read a student's current placement, enrollment status and linked guardian names and relationships. Fee totals require separate finance access.",
    scopes: ["read", "people"], capabilities: ["enrollment.intakes.manage"], properties: { studentId: id }, required: ["studentId"], run: getStudentSummary,
  },
  get_class_roster: {
    description: "Page through non-archived students in a class and their linked household names. Current-term fees require separate finance access.",
    scopes: ["read", "people"], capabilities: ["enrollment.intakes.manage"], properties: { classId: id, ...paged(20) },
    required: ["classId"], run: getClassRoster,
  },
  list_households: {
    description: "Page through households with linked student counts and guardian names and relationships. No contact or payment details.",
    scopes: ["read", "people"], capabilities: ["enrollment.intakes.manage"], properties: paged(20), run: listHouseholds,
  },
  list_fee_plans: {
    description: "List fee plans applied to a session and term. Amounts are in minor units. An unassigned plan is not a term application.",
    scopes: ["finance"], capabilities: ["finance.fee_plans.manage"], billing: true, properties: billingPeriod, run: listFeePlans,
  },
  list_billing_summary: {
    description: "Summarize posted invoices for a term by currency in minor units. Add page totals across cursors. Only completeTerm means one page covers the whole term.",
    scopes: ["finance"], capabilities: ["finance.reports.view"], billing: true, properties: billingPeriod, run: listBillingSummary,
  },
  list_pending_approvals: {
    description: "List pending fee-relief approvals visible to the caller, without financial amounts, reasons or invoice references.",
    scopes: ["read"], capabilities: ["finance.waivers.approve"], billing: true, properties: paged(50), run: listPendingApprovals,
  },
} satisfies Record<string, Tool>;

type ToolName = keyof typeof tools;
const toolNames = Object.keys(tools) as ToolName[];
const toolName = v.union(...toolNames.map((name) => v.literal(name)));

export function availableMcpTools(scopes: readonly Scope[], capabilities: readonly string[], billingEnabled: boolean) {
  const reads = toolNames.filter((name) => {
    const tool: Tool = tools[name];
    return (!tool.billing || billingEnabled) && tool.scopes.some((scope) => scopes.includes(scope)) &&
      tool.capabilities.every((capability) => capabilities.includes(capability));
  });
  return hasChangeTools(scopes, capabilities, billingEnabled) ? [...reads, ...changeToolNames] : reads;
}

export function toolDefinitions(names: ReturnType<typeof availableMcpTools>) {
  return names.map((name) => {
    if (isChangeTool(name)) return changeToolDefinition(name);
    const tool: Tool = tools[name];
    return { name, description: tool.description,
      inputSchema: { type: "object", properties: tool.properties, required: tool.required ?? [], additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } };
  });
}

function validProperty(value: unknown, property: Property) {
  switch (property.type) {
    case "boolean": return typeof value === "boolean";
    case "integer": return typeof value === "number" && Number.isSafeInteger(value) && value >= property.minimum && value <= property.maximum;
    case "string": return typeof value === "string" && value.trim().length >= property.minLength && value.length <= property.maxLength &&
      (!property.enum || property.enum.includes(value));
  }
}

export const executeMcpRead = internalQuery({
  args: { schoolId: v.id("schools"), branchId: v.optional(v.id("schools")), scopes: v.array(agentMcpScope),
    executionMode: agentMcpExecutionMode, effectiveCapabilities: v.array(v.string()), tool: toolName, argsJson: v.string(), now: v.number() },
  handler: async (ctx, { tool: name, argsJson, now, ...actor }) => {
    const input: unknown = JSON.parse(argsJson);
    const tool: Tool = tools[name];
    if (!isObject(input) || tool.required?.some((key) => !Object.hasOwn(input, key)) ||
        Object.entries(input).some(([key, value]) => !Object.hasOwn(tool.properties, key) || !validProperty(value, tool.properties[key])))
      return { ok: false as const, message: "Invalid tool arguments." };
    const billingEnabled = await isSchoolModuleEnabledForSchool(ctx, actor.schoolId, "billing");
    try {
      const data = await tool.run(ctx, actor, input, now);
      if (name === "get_school_context") {
        const effectiveScopes = actor.scopes.filter((scope) => availableMcpTools([scope], actor.effectiveCapabilities, billingEnabled).length > 0);
        return { ok: true as const, dataJson: JSON.stringify({ ...data, effectiveScopes }) };
      }
      return { ok: true as const, dataJson: JSON.stringify(data) };
    } catch (error) {
      if (!(error instanceof ConvexError) && !(error instanceof Error && error.message.includes("InvalidCursor"))) throw error;
      return { ok: false as const, message: "Requested records or filters are unavailable." };
    }
  },
});
