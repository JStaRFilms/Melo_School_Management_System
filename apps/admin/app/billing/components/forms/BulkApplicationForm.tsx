import { Users } from "lucide-react";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { FormEvent } from "react";
import { BankAccountSelection } from "../BankAccountSelection";
import type { BillingDashboardData, ClassOption, FeePlanApplicationDraft, SessionOption, TermOption } from "../../types";

const label = "grid gap-1 text-xs font-extrabold";

export function BulkApplicationForm({ draft, onChange, onSubmit, classes, sessions, terms, feePlans, busy, onCancel, canReviewNotice }: {
  draft: FeePlanApplicationDraft;
  onChange: (draft: FeePlanApplicationDraft) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  classes: ClassOption[];
  sessions: SessionOption[];
  terms: TermOption[];
  feePlans: BillingDashboardData["feePlans"];
  busy: boolean;
  onCancel: () => void;
  canReviewNotice?: boolean;
}) {
  const activePlans = feePlans.filter(plan => plan.isActive);
  const plan = activePlans.find(item => item._id === draft.feePlanId);
  const eligibleClasses = plan?.targetClassIds.length ? classes.filter(item => plan.targetClassIds.includes(item._id)) : classes;
  const selectedClass = eligibleClasses.find(item => item._id === draft.classId);

  return <form onSubmit={onSubmit} className="grid gap-3">
    <div className="flex items-start gap-2 rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-status-warning-fg">
      <Users aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div><h3 className="text-[15px] font-extrabold">This applies to the whole class</h3>
        <p className="mt-1 text-xs">Applies to active students {selectedClass ? `in ${selectedClass.name}` : "in the selected class"} who do not already have a bill for this fee plan and term. Students already billed are skipped. Need to bill just one student? Use <strong>Bill one student</strong>.</p></div>
    </div>
    <fieldset disabled={busy} className="grid min-w-0 gap-3">
      <label className={label}>Fee plan<select required className={workspaceInputClass} value={draft.feePlanId} onChange={event => {
        const next = activePlans.find(item => item._id === event.target.value);
        const targets = next?.targetClassIds ?? [];
        onChange({ ...draft, feePlanId: event.target.value, classId: targets.length === 1 ? targets[0] : !targets.length || targets.includes(draft.classId) ? draft.classId : "" });
      }}><option value="">Select a fee plan</option>{activePlans.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label>
      <label className={label}>Class<select required className={workspaceInputClass} value={draft.classId} onChange={event => onChange({ ...draft, classId: event.target.value })}>
        <option value="">Select a class</option>{eligibleClasses.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
      </select></label>
      <div className="grid grid-cols-2 gap-2">
        <label className={label}>Session<select required className={workspaceInputClass} value={draft.sessionId} onChange={event => onChange({ ...draft, sessionId: event.target.value, termId: "" })}>
          <option value="">Select a session</option>{sessions.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
        </select></label>
        <label className={label}>Term<select required disabled={!draft.sessionId} className={workspaceInputClass} value={draft.termId} onChange={event => onChange({ ...draft, termId: event.target.value })}>
          <option value="">Select a term</option>{terms.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
        </select></label>
      </div>
      <BankAccountSelection value={draft.bankAccountId ?? ""} onChange={bankAccountId => onChange({ ...draft, bankAccountId })} />
      {canReviewNotice && <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="reviewGuardianEmail" /> Review a guardian email after issuing invoices
      </label>}
    </fieldset>
    <button type="submit" disabled={busy || !plan || !selectedClass || !draft.sessionId || !terms.some(item => item._id === draft.termId)} className={workspacePrimaryClass}>
      {busy ? "Issuing invoices…" : selectedClass ? `Issue invoices for ${selectedClass.name}` : "Issue invoices"}
    </button>
    <button type="button" className={workspaceControlClass} disabled={busy} onClick={onCancel}>Cancel</button>
  </form>;
}
