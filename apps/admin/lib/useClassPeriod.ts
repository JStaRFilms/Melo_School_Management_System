import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";

/** Validate against branch options before querying with a session ID from a link. */
export function useClassPeriod(schoolId: Id<"schools"> | undefined, sessionId: string | null, termId: string | null) {
  const sessions = useQuery(api.functions.academic.adminSelectors.getAdminSessions, schoolId ? { schoolId } : "skip");
  const session = sessions?.find(row => row.id === sessionId);
  const terms = useQuery(api.functions.academic.adminSelectors.getTermsBySession, schoolId && session
    ? { schoolId, sessionId: session.id as Id<"academicSessions">, excludeArchived: true } : "skip");
  const term = terms?.find(row => row.id === termId);
  const invalid = (sessionId !== null && sessions !== undefined && !session) ||
    (termId !== null && (sessionId === null || (terms !== undefined && !term)));
  return { sessions, session, terms, term, invalid };
}
