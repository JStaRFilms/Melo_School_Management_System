import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getActiveSession, getActiveTerm } from "./academic/sessionScope";

export type McpArgs = Record<string, unknown>;
export type Scope = Doc<"agentMcpCredentials">["scopes"][number];
export type McpReadContext = {
  schoolId: Id<"schools">;
  branchId?: Id<"schools">;
  scopes: Scope[];
  effectiveCapabilities: string[];
  executionMode: Doc<"agentMcpCredentials">["executionMode"];
};

export function invalidMcpTarget(): never {
  throw new ConvexError("Record not found in this school or academic period.");
}

export function textArg(args: McpArgs, key: string) {
  const value = args[key];
  return typeof value === "string" ? value.trim() : undefined;
}

export function pageOptions(args: McpArgs, defaultSize = 25) {
  return { cursor: textArg(args, "cursor") ?? null, numItems: typeof args.limit === "number" ? args.limit : defaultSize,
    maximumRowsRead: 200, maximumBytesRead: 2 * 1024 * 1024 };
}

export function pageCursor(page: { isDone: boolean; continueCursor: string }) {
  return page.isDone ? null : page.continueCursor;
}

type SchoolTable = "classes" | "subjects" | "students" | "users" | "academicSessions" | "academicTerms";
export async function schoolRecord<T extends SchoolTable>(ctx: QueryCtx, schoolId: Id<"schools">, table: T, rawId: string): Promise<Doc<T>> {
  const id = ctx.db.normalizeId(table, rawId);
  const row = id ? await ctx.db.get(table, id) : null;
  if (!row || row.schoolId !== schoolId) return invalidMcpTarget();
  return row;
}

export async function period(ctx: QueryCtx, schoolId: Id<"schools">, args: McpArgs, useActive: boolean) {
  const termId = textArg(args, "termId");
  const requestedSessionId = textArg(args, "sessionId");
  const term = termId ? await schoolRecord(ctx, schoolId, "academicTerms", termId) : null;
  const sessionId = requestedSessionId ?? term?.sessionId;
  const session = sessionId ? await schoolRecord(ctx, schoolId, "academicSessions", sessionId)
    : useActive ? await getActiveSession(ctx, schoolId) : null;
  if (term && term.sessionId !== session?._id) return invalidMcpTarget();
  const activeTerm = !term && useActive && session ? await getActiveTerm(ctx, schoolId, session._id) : null;
  return { session, term: term ?? activeTerm ?? null };
}

export function staffProjection(user: Doc<"users"> | null, schoolId: Id<"schools">) {
  return user && user.schoolId === schoolId && !user.isArchived && user.employmentStatus !== "departed" &&
      (user.role === "teacher" || user.role === "staff" || user.role === "admin")
    ? { userId: user._id, name: user.name, role: user.role } : null;
}

export function canViewTeachingAssignments(actor: McpReadContext) {
  return actor.effectiveCapabilities.includes("staff.list.view") || actor.effectiveCapabilities.includes("staff.assignments.manage");
}

export async function boundedRows<T>(query: { take(n: number): Promise<T[]> }, limit: number) {
  const rows = await query.take(limit + 1);
  return { rows: rows.slice(0, limit), complete: rows.length <= limit };
}
