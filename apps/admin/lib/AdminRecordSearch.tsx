"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getAdminWorkspaceAccess, type WorkspaceAccessSummary } from "@school/shared";
import { recordProfileHref } from "./admin-record-links";

const searchRecords = api.functions.adminSearch.searchAdminRecords;
type Hits = FunctionReturnType<typeof searchRecords>;

export function AdminRecordSearch({ search, schoolId, access, branchScopedOnly, hasPages }: {
  search: string; schoolId?: Id<"schools">; access?: WorkspaceAccessSummary; branchScopedOnly: boolean; hasPages: boolean;
}) {
  const [settled, setSettled] = useState("");
  const value = search.trim();
  const searchable = value.length >= 2 && /[\p{L}\p{N}]/u.test(value);
  const tooManyTerms = (value.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) > 16;
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 200);
    return () => clearTimeout(timer);
  }, [value]);
  const sent = Boolean(schoolId) && searchable && !tooManyTerms && settled === value;
  const queries = useMemo((): RequestForQueries => schoolId && sent
    ? { records: { query: searchRecords, args: { schoolId, search: value } } } : {}, [schoolId, sent, value]);
  const { records } = useQueries(queries) as { records?: Hits | Error };
  if (!schoolId || !searchable) return !hasPages && value ? <p role="status" className="py-2 text-sm text-ui-fg-muted">No pages match your search.</p> : null;
  if (tooManyTerms) return <p role="status" className="py-2 text-sm text-ui-fg-muted">Use up to 16 search terms.</p>;
  if (records instanceof Error) return <p role="alert" className="py-2 text-sm text-ui-fg-muted">Couldn’t search school records. Close search and try again.</p>;
  if (!sent || !records) return <p role="status" className="py-2 text-sm text-ui-fg-muted">Searching school records…</p>;

  const groups = [
    { label: "Students", rows: records.students.map(row => ({ ...row, href: recordProfileHref("student", {
      studentId: row.id, classId: row.classId, ...(row.sessionId ? { sessionId: row.sessionId } : {}),
    }) })) },
    { label: "Staff", rows: records.staff.map(row => ({ ...row, href: recordProfileHref("staff", {
      [row.href.includes("?membershipId=") ? "membershipId" : "userId"]: row.id,
    }) })) },
    { label: "Classes", rows: records.classes.map(row => ({ ...row, href: recordProfileHref("class", {
      classId: row.id, ...(row.sessionId ? { sessionId: row.sessionId } : {}),
    }) })) },
  ].map(group => ({ ...group, rows: group.rows.filter(row => row.branchId === schoolId &&
    getAdminWorkspaceAccess(row.href.split("?")[0], access, branchScopedOnly).state === "allowed") }));
  return <>
    {!hasPages && groups.every(group => !group.rows.length) && <p role="status" className="py-2 text-sm text-ui-fg-muted">No pages or records match your search.</p>}
    {groups.filter(group => group.rows.length).map(group => <section key={group.label} className="mt-3">
      <h3 className="px-2 text-xs font-semibold text-ui-fg-muted">{group.label}</h3>
      <ul className="divide-y divide-ui-border">{group.rows.map(row => <li key={row.id}>
        <Link href={row.href} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 rounded-md px-2 py-2 text-sm font-medium hover:bg-ui-surface-subtle">
          <span>{row.label}</span><span className="text-xs text-ui-fg-muted">{row.subtitle}</span>
        </Link>
      </li>)}</ul>
    </section>)}
  </>;
}
