"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { ClassContextDetails } from "@/ClassWorkspaceContext";
import { CollectionsReadBoundary } from "../collections/collections-data";
import { OneOffBillDialog, type OneOffBillScope } from "./OneOffBillDialog";

const academic = api.functions.academic.academicSetup;
const labelClass = "grid min-w-0 gap-1 text-xs font-extrabold";

export function OneOffBillEntry(props: {
  schoolId: Id<"schools">;
  context?: ClassContextDetails;
  fromCollections: boolean;
  autoOpen: boolean;
  connected: boolean;
  onViewInvoices: () => void;
}) {
  return <CollectionsReadBoundary fallback={retry => <div role="status" className="text-sm text-ui-fg-muted">
    Billing options are unavailable. <button type="button" className={workspaceControlClass} onClick={retry}>Try again</button>
  </div>}><OneOffBillEntryContent {...props} /></CollectionsReadBoundary>;
}

function OneOffBillEntryContent({ schoolId, context, fromCollections, autoOpen, connected, onViewInvoices }: Parameters<typeof OneOffBillEntry>[0]) {
  const [pickedClass, setClass] = useState<Id<"classes">>();
  const [pickedSession, setSession] = useState<Id<"academicSessions">>();
  const [pickedTerm, setTerm] = useState<Id<"academicTerms">>();
  const [open, setOpen] = useState(Boolean(context && fromCollections && autoOpen));
  const trigger = useRef<HTMLButtonElement>(null);
  const classes = useQuery(academic.listClasses, context ? "skip" : { schoolId });
  const sessions = useQuery(academic.listSessions, context ? "skip" : { schoolId });
  const klass = classes?.find(item => item._id === pickedClass);
  const session = sessions?.find(item => item._id === pickedSession) ?? sessions?.find(item => item.isActive);
  const terms = useQuery(academic.listTermsBySession, !context && session ? { schoolId, sessionId: session._id } : "skip");
  const term = terms?.find(item => item._id === pickedTerm) ?? terms?.find(item => item.isActive);
  const scope: OneOffBillScope | undefined = context ? {
    schoolId, classId: context.selection.classId as Id<"classes">, sessionId: context.selection.sessionId as Id<"academicSessions">,
    termId: context.selection.termId as Id<"academicTerms">, className: context.className, sessionName: context.sessionName, termName: context.termName,
  } : klass && session && term ? {
    schoolId, classId: klass._id, sessionId: session._id, termId: term._id, className: klass.name, sessionName: session.name, termName: term.name,
  } : undefined;
  const scopedParams = scope ? new URLSearchParams({ schoolId, classId: scope.classId, sessionId: scope.sessionId, termId: scope.termId }) : undefined;
  function close() {
    setOpen(false);
    if (autoOpen && scopedParams) {
      const params = new URLSearchParams(scopedParams);
      if (fromCollections) params.set("from", "collections");
      window.history.replaceState(null, "", `/billing?${params}`);
    }
    trigger.current?.focus();
  }
  return <section aria-label="One-off bills" className="grid min-w-0 gap-3 rounded-xl border border-ui-border bg-ui-surface p-3 sm:flex sm:flex-wrap sm:items-end sm:justify-between">
    {!context && <>
      <div>
        <p className="text-sm font-extrabold">Bill one student or a class</p>
        <p className="text-xs text-ui-fg-muted">Choose a class and term before selecting students.</p>
      </div>
      <div className="grid min-w-0 gap-2 min-[540px]:grid-cols-3">
        <label className={labelClass}>Class
          <select className={workspaceInputClass} value={pickedClass ?? ""} disabled={!classes?.length} onChange={event => setClass(classes?.find(item => item._id === event.target.value)?._id)}>
            <option value="">{!classes ? "Loading classes…" : classes.length ? "Choose class" : "No classes available"}</option>
            {classes?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
          </select>
        </label>
        <label className={labelClass}>Session
          <select className={workspaceInputClass} value={session?._id ?? ""} disabled={!sessions?.length} onChange={event => {
            setSession(sessions?.find(item => item._id === event.target.value)?._id);
            setTerm(undefined);
          }}>
            <option value="" disabled>{!sessions ? "Loading sessions…" : sessions.length ? "Choose session" : "No sessions available"}</option>
            {sessions?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
          </select>
        </label>
        <label className={labelClass}>Term
          <select className={workspaceInputClass} value={term?._id ?? ""} disabled={!terms?.length} onChange={event => setTerm(terms?.find(item => item._id === event.target.value)?._id)}>
            <option value="" disabled>{!session ? "Choose a session first" : !terms ? "Loading terms…" : terms.length ? "Choose term" : "No terms available"}</option>
            {terms?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
          </select>
        </label>
      </div>
    </>}
    <div className="flex flex-wrap gap-2">
      <button type="button" ref={trigger} className={workspacePrimaryClass} disabled={!scope} onClick={() => setOpen(true)}>Create one-off bill</button>
      {fromCollections && context && <Link className={workspaceControlClass} href={`/billing/collections?${scopedParams}&focus=oneOffBill`}>
        Back to Collections
      </Link>}
    </div>
    {open && scope && <CollectionsReadBoundary fallback={retry => <WorkspaceDialog title="Create one-off bill" onClose={close}>
      <p role="alert" className="mb-3 text-sm">We couldn’t load the students or bank accounts for this bill.</p>
      <button type="button" className={workspaceControlClass} onClick={retry}>Try again</button>
    </WorkspaceDialog>}><OneOffBillDialog scope={scope} onClose={close} connected={connected} invoicesHref={`/billing?${scopedParams}`}
      onViewInvoices={context ? () => { close(); onViewInvoices(); } : undefined} /></CollectionsReadBoundary>}
  </section>;
}
