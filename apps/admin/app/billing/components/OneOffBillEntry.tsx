"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { ClassContextDetails } from "@/ClassWorkspaceContext";
import { CollectionsReadBoundary } from "../collections/collections-data";
import { OneOffBillDialog } from "./OneOffBillDialog";
import type { BillClass, BillPeriod } from "./one-off-bill";

const academic = api.functions.academic.academicSetup;
const labelClass = "grid min-w-0 gap-1 text-xs font-extrabold";

export function OneOffBillEntry({ schoolId, context, fromCollections, autoOpen, connected }: {
  schoolId: Id<"schools">;
  context?: ClassContextDetails;
  fromCollections: boolean;
  autoOpen: boolean;
  connected: boolean;
}) {
  const [open, setOpen] = useState(Boolean(context && fromCollections && autoOpen));
  const [pickedPeriod, setPeriod] = useState<BillPeriod>();
  const trigger = useRef<HTMLButtonElement>(null);
  const period: BillPeriod | undefined = context ? {
    schoolId, sessionId: context.selection.sessionId as Id<"academicSessions">, termId: context.selection.termId as Id<"academicTerms">,
    sessionName: context.sessionName, termName: context.termName,
  } : pickedPeriod;
  const lockedClass: BillClass | undefined = context ? { classId: context.selection.classId as Id<"classes">, name: context.className } : undefined;
  function close() {
    setOpen(false);
    setPeriod(undefined);
    if (autoOpen && context) {
      const params = new URLSearchParams({ ...context.selection, from: "collections" });
      window.history.replaceState(null, "", `/billing?${params}`);
    }
    trigger.current?.focus();
    // Footer actions unmount the dialog rather than using its native Close button.
    requestAnimationFrame(() => { if (document.activeElement === document.body) trigger.current?.focus(); });
  }
  return <>
    <button type="button" ref={trigger} className={workspacePrimaryClass} onClick={() => setOpen(true)}>Create one-off bill</button>
    {fromCollections && context && <Link className={workspaceControlClass} href={`/billing/collections?${new URLSearchParams({ ...context.selection, focus: "oneOffBill" })}`}>
      Back to Collections
    </Link>}
    {open && <CollectionsReadBoundary fallback={() => <WorkspaceDialog title="Create one-off bill" onClose={close}>
      <p role="alert" className="text-sm">We couldn’t load the bill details. If you already reviewed a bill, check Bill issuance in All-school Billing before starting again.</p>
    </WorkspaceDialog>}>
      {period ? <OneOffBillDialog schoolId={schoolId} period={period} lockedClass={lockedClass} onClose={close} connected={connected} />
        : <OneOffBillPeriodPicker schoolId={schoolId} onClose={close} onContinue={setPeriod} />}
    </CollectionsReadBoundary>}
  </>;
}

function OneOffBillPeriodPicker({ schoolId, onClose, onContinue }: {
  schoolId: Id<"schools">;
  onClose: () => void;
  onContinue: (period: BillPeriod) => void;
}) {
  const [pickedSession, setSession] = useState("");
  const [pickedTerm, setTerm] = useState("");
  const sessions = useQuery(academic.listSessions, { schoolId });
  const session = sessions?.find(item => item._id === pickedSession) ?? sessions?.find(item => item.isActive);
  const terms = useQuery(academic.listTermsBySession, session ? { schoolId, sessionId: session._id } : "skip");
  const term = terms?.find(item => item._id === pickedTerm) ?? terms?.find(item => item.isActive);
  return <WorkspaceDialog title="Create one-off bill" description="Choose a session and term before selecting students." onClose={onClose} placement="right" wide scrollBody>
    <form className="grid gap-3" onSubmit={event => {
      event.preventDefault();
      if (session && term) onContinue({ schoolId, sessionId: session._id, termId: term._id, sessionName: session.name, termName: term.name });
    }}>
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
      <button type="submit" className={`${workspacePrimaryClass} justify-self-end`} disabled={!session || !term}>Choose students</button>
    </form>
  </WorkspaceDialog>;
}
