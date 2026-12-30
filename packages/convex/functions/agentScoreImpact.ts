import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { boundedRows } from "./agentMcpReadSupport";

type Scope = { classId: Id<"classes"> | null; sessionId: Id<"academicSessions"> | null; termId: Id<"academicTerms"> | null };

// One read budget per review, shared across all operations, including repeated class lookups.
export function scoreImpactReader(ctx: QueryCtx, schoolId: Id<"schools">, onlySubject?: Id<"subjects">) {
  const db = ctx.db;
  let rowsLeft = 1_600;
  let queriesLeft = 400;
  function read<T>(query: { take(n: number): Promise<T[]> }, limit: number) {
    if (queriesLeft-- <= 0 || rowsLeft <= 0) return Promise.resolve({ rows: [] as T[], complete: false });
    const budget = Math.min(rowsLeft, limit);
    rowsLeft -= budget;
    return boundedRows(query, budget).then(result => {
      rowsLeft += budget - result.rows.length;
      return result;
    });
  }
  let terms: ReturnType<typeof loadTerms> | undefined;
  const loadTerms = () => read(db.query("academicTerms").withIndex("by_school", q => q.eq("schoolId", schoolId)), 40);
  let adjustments: ReturnType<typeof loadAdjustments> | undefined;
  const loadAdjustments = () => read(db.query("reportCardManualAdjustments").withIndex("by_school", q => q.eq("schoolId", schoolId)), 400);
  type Source = Doc<"assessmentRecords"> | Doc<"historicalTermTotals"> | Doc<"issuedReportCards">;
  const load = async (scope: Scope) => {
    const { classId, sessionId, termId } = scope;
    const sources: Source[] = [];
    let complete = true;
    if (classId) {
      const exactTerm = termId ? await db.get(termId) : null;
      const periods = termId ? { rows: exactTerm?.schoolId === schoolId ? [exactTerm] : [], complete: Boolean(exactTerm) }
        : sessionId ? await read(db.query("academicTerms").withIndex("by_session", q => q.eq("sessionId", sessionId)), 40)
        : await (terms ??= loadTerms());
      complete = periods.complete;
      // Query every term, including archived ones: prior scores still count.
      for (const term of periods.rows) {
        if (term.schoolId !== schoolId || (sessionId && term.sessionId !== sessionId)) continue;
        const scores = await read(db.query("assessmentRecords").withIndex("by_sheet", q => {
          const slice = q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", term._id).eq("classId", classId);
          return onlySubject ? slice.eq("subjectId", onlySubject) : slice;
        }), 800);
        const totals = await read(db.query("historicalTermTotals").withIndex("by_lookup", q => {
          const slice = q.eq("schoolId", schoolId).eq("sessionId", term.sessionId).eq("termId", term._id).eq("classId", classId);
          return onlySubject ? slice.eq("subjectId", onlySubject) : slice;
        }), 800);
        const cards = await read(db.query("issuedReportCards").withIndex("by_class_and_session_and_term", q =>
          q.eq("classId", classId).eq("sessionId", term.sessionId).eq("termId", term._id)), 200);
        complete &&= scores.complete && totals.complete && cards.complete;
        sources.push(...scores.rows, ...totals.rows, ...cards.rows);
      }
    } else {
      const scores = await read(db.query("assessmentRecords").withIndex("by_school", q => q.eq("schoolId", schoolId)), 800);
      const totals = await read(db.query("historicalTermTotals").withIndex("by_school", q => q.eq("schoolId", schoolId)), 800);
      const cards = await read(db.query("issuedReportCards").withIndex("by_school", q => q.eq("schoolId", schoolId)), 200);
      complete = scores.complete && totals.complete && cards.complete;
      sources.push(...scores.rows, ...totals.rows, ...cards.rows);
    }
    const manual = await (adjustments ??= loadAdjustments());
    return { complete: complete && manual.complete,
      rows: [...sources, ...manual.rows].filter(row => row.schoolId === schoolId && (!classId || row.classId === classId) &&
        (!sessionId || row.sessionId === sessionId) && (!termId || row.termId === termId)) };
  };
  const reads = new Map<string, ReturnType<typeof load>>();
  return (scope: Scope) => {
    const key = `${scope.classId}:${scope.sessionId}:${scope.termId}`;
    const result = reads.get(key) ?? load(scope);
    reads.set(key, result);
    return result;
  };
}

type Evidence = Awaited<ReturnType<ReturnType<typeof scoreImpactReader>>>["rows"][number];

export function evidenceForSubject(rows: Evidence[], subjectId: Id<"subjects">) {
  // The existence of a score row is evidence, including a recorded zero.
  return rows.filter(row => "report" in row
    ? row.report.results.some(item => item.subjectId === subjectId && item.isRecorded)
    : row.subjectId === subjectId);
}
