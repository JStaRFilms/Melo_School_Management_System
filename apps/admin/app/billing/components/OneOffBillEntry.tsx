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

export function OneOffBillEntry({ schoolId, context, fromCollections, autoOpen, connected, onViewInvoices }: {
  schoolId: Id<"schools">;
  context?: ClassContextDetails;
  fromCollections: boolean;
  autoOpen: boolean;
  connected: boolean;
  onViewInvoices: () => void;
}) {
  const [open, setOpen] = useState(Boolean(context && fromCollections && autoOpen));
  const [pickedScope, setScope] = useState<OneOffBillScope>();
  const trigger = useRef<HTMLButtonElement>(null);
  const scope: OneOffBillScope | undefined = context ? {
    schoolId, classId: context.selection.classId as Id<"classes">, sessionId: context.selection.sessionId as Id<"academicSessions">,
    termId: context.selection.termId as Id<"academicTerms">, className: context.className, sessionName: context.sessionName, termName: context.termName,
  } : pickedScope;
  const scopedParams = scope ? new URLSearchParams({ schoolId, classId: scope.classId, sessionId: scope.sessionId, termId: scope.termId }) : undefined;
  function close() {
    setOpen(false);
    setScope(undefined);
    if (autoOpen && scope && context) {
      const params = new URLSearchParams({ ...context.selection, from: "collections" });
      window.history.replaceState(null, "", `/billing?${params}`);
    }
    trigger.current?.focus();
  }
  return <>
    <button type="button" ref={trigger} className={workspacePrimaryClass} onClick={() => setOpen(true)}>Create one-off bill</button>
    {fromCollections && context && <Link className={workspaceControlClass} href={`/billing/collections?${scopedParams}&focus=oneOffBill`}>
      Back to Collections
    </Link>}
    {open && <CollectionsReadBoundary fallback={retry => <WorkspaceDialog title="Create one-off bill" onClose={close}>
      <p role="alert" className="mb-3 text-sm">We couldn’t load the details for this bill.</p>
      <button type="button" className={workspaceControlClass} onClick={retry}>Try again</button>
    </WorkspaceDialog>}>
      {scope ? <OneOffBillDialog scope={scope} onClose={close} connected={connected} invoicesHref={`/billing?${scopedParams}`}
        onViewInvoices={context ? () => { close(); onViewInvoices(); } : undefined} />
        : <OneOffBillScopePicker schoolId={schoolId} onClose={close} onContinue={setScope} />}
    </CollectionsReadBoundary>}
  </>;
}

function OneOffBillScopePicker({ schoolId, onClose, onContinue }: {
  schoolId: Id<"schools">;
  onClose: () => void;
  onContinue: (scope: OneOffBillScope) => void;
}) {
  const [pickedClass, setClass] = useState("");
  const [pickedSession, setSession] = useState("");
  const [pickedTerm, setTerm] = useState("");
  const classes = useQuery(academic.listClasses, { schoolId });
  const sessions = useQuery(academic.listSessions, { schoolId });
  const klass = classes?.find(item => item._id === pickedClass);
  const session = sessions?.find(item => item._id === pickedSession) ?? sessions?.find(item => item.isActive);
  const terms = useQuery(academic.listTermsBySession, session ? { schoolId, sessionId: session._id } : "skip");
  const term = terms?.find(item => item._id === pickedTerm) ?? terms?.find(item => item.isActive);
  return <WorkspaceDialog title="Create one-off bill" description="Choose a class and term before selecting students." onClose={onClose}>
    <form className="grid gap-3" onSubmit={event => {
      event.preventDefault();
      if (klass && session && term) onContinue({ schoolId, classId: klass._id, sessionId: session._id, termId: term._id,
        className: klass.name, sessionName: session.name, termName: term.name });
    }}>
      <label className={labelClass}>Class
        <select className={workspaceInputClass} value={pickedClass} disabled={!classes?.length} onChange={event => setClass(event.target.value)}>
          <option value="">{!classes ? "Loading classes…" : classes.length ? "Choose class" : "No classes available"}</option>
          {classes?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
        </select>
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className={labelClass}>Session
          <select className={workspaceInputClass} value={session?._id ?? ""} disabled={!sessions?.length} onChange={event => {
            setSession(event.target.value);
            setTerm("");
          }}>
            <option value="" disabled>{!sessions ? "Loading sessions…" : sessions.length ? "Choose session" : "No sessions available"}</option>
            {sessions?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
          </select>
        </label>
        <label className={labelClass}>Term
          <select className={workspaceInputClass} value={term?._id ?? ""} disabled={!terms?.length} onChange={event => setTerm(event.target.value)}>
            <option value="" disabled>{!session ? "Choose a session first" : !terms ? "Loading terms…" : terms.length ? "Choose term" : "No terms available"}</option>
            {terms?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
          </select>
        </label>
      </div>
      <button type="submit" className={`${workspacePrimaryClass} justify-self-end`} disabled={!klass || !session || !term}>Choose students</button>
    </form>
  </WorkspaceDialog>;
}
