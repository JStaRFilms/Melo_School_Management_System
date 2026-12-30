import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { WorkspaceDialog, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { BillingDashboardData, ClassOption } from "../../types";
import { BankAccountSelection } from "../BankAccountSelection";

const label = "grid min-w-0 gap-1 text-xs font-extrabold";

export function SingleStudentFeePlanForm({ schoolId, initialFeePlanId, feePlans, classes, connected, onClose }: {
  schoolId: Id<"schools">;
  initialFeePlanId: string;
  feePlans: BillingDashboardData["feePlans"];
  classes?: ClassOption[];
  connected: boolean;
  onClose: () => void;
}) {
  const [feePlanId, setFeePlanId] = useState(initialFeePlanId);
  const [chosenClass, setChosenClass] = useState<string>();
  const [chosenSession, setChosenSession] = useState<string>();
  const [chosenTerm, setChosenTerm] = useState<string>();
  const [studentId, setStudentId] = useState("");
  const [search, setSearch] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);

  const activePlans = feePlans.filter(plan => plan.isActive);
  const plan = activePlans.find(item => item._id === feePlanId);
  const eligibleClasses = plan?.targetClassIds.length ? classes?.filter(item => plan.targetClassIds.includes(item._id)) : classes;
  const selectedClass = eligibleClasses?.find(item => item._id === (chosenClass ?? (eligibleClasses.length === 1 ? eligibleClasses[0]._id : "")));
  const sessions = useQuery(api.functions.academic.academicSetup.listSessions, { schoolId });
  const sessionId = chosenSession === undefined ? sessions?.find(item => item.isActive)?._id : sessions?.find(item => item._id === chosenSession)?._id;
  const terms = useQuery(api.functions.academic.academicSetup.listTermsBySession, sessionId ? { schoolId, sessionId } : "skip");
  const termId = chosenTerm === undefined ? terms?.find(item => item.isActive)?._id : terms?.find(item => item._id === chosenTerm)?._id;
  const scope = plan && selectedClass && sessionId && termId ? {
    schoolId, feePlanId: plan._id as Id<"feePlans">, classId: selectedClass._id as Id<"classes">, sessionId, termId,
  } : undefined;
  const candidates = useQuery(api.functions.billing.listFeePlanSingleStudentCandidates, scope ?? "skip");
  const issueInvoice = useMutation(api.functions.billing.createInvoiceFromFeePlan);
  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matching = (candidates ?? []).filter(row => words.every(word => `${row.name} ${row.admissionNumber}`.toLowerCase().includes(word)))
    .sort((a, b) => Number(a.alreadyBilled) - Number(b.alreadyBilled) || a.name.localeCompare(b.name));
  const selectedStudent = matching.find(item => item.studentId === studentId && !item.alreadyBilled);
  const canSubmit = Boolean(connected && scope && selectedStudent && !busy);

  function resetStudent() {
    setStudentId("");
    setSearch("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !scope || !selectedStudent || inFlight.current) return;
    const fields = new FormData(event.currentTarget);
    const date = String(fields.get("dueDate") ?? "");
    const dueDate = date ? Date.parse(date) : undefined;
    if (dueDate !== undefined && !Number.isFinite(dueDate)) {
      setError("Enter a valid due date or leave it blank.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const invoice = await issueInvoice({ ...scope, studentId: selectedStudent.studentId, dueDate,
        notes: String(fields.get("notes") ?? "").trim() || undefined,
        bankAccountId: bankAccountId ? bankAccountId as Id<"schoolBankAccounts"> : undefined,
      });
      appToast.success(`Invoice ${invoice.invoiceNumber} issued`);
      onClose();
    } catch (error) {
      const fallback = "Couldn’t confirm this invoice. Check the student’s invoices before trying again.";
      setError(error instanceof ConvexError ? getUserFacingErrorMessage(error, fallback) : fallback);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <WorkspaceDialog title="Bill one student" placement="right" wide scrollBody closeDisabled={busy} onClose={onClose}>
    <form className="grid gap-3" onSubmit={submit} onChange={() => { if (error) setError(undefined); }}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <label className={label}>Fee plan<select required className={workspaceInputClass} value={plan?._id ?? ""} onChange={event => {
          setFeePlanId(event.target.value); setChosenClass(undefined); setBankAccountId(""); resetStudent();
        }}><option value="">Select a fee plan</option>{activePlans.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label>
        <label className={label}>Class<select required disabled={!plan || !classes} className={workspaceInputClass} value={selectedClass?._id ?? ""} onChange={event => {
          setChosenClass(event.target.value); resetStudent();
        }}>
          <option value="">{!classes ? "Loading classes…" : plan && !eligibleClasses?.length ? "No classes available for this plan" : "Select a class"}</option>
          {eligibleClasses?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
        </select></label>
        <div className="grid grid-cols-2 gap-2">
          <label className={label}>Session<select required disabled={!sessions} className={workspaceInputClass} value={sessionId ?? ""} onChange={event => {
            setChosenSession(event.target.value); setChosenTerm(undefined); resetStudent();
          }}><option value="">{sessions ? "Select a session" : "Loading sessions…"}</option>{sessions?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label>
          <label className={label}>Term<select required disabled={!sessionId || !terms} className={workspaceInputClass} value={termId ?? ""} onChange={event => {
            setChosenTerm(event.target.value); resetStudent();
          }}>
            <option value="">{sessionId && !terms ? "Loading terms…" : "Select a term"}</option>{terms?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
          </select></label>
        </div>
        <label className={label}>Search students<input type="search" className={workspaceInputClass} placeholder="Name or admission number" disabled={!candidates?.length} value={search}
          onChange={event => { setSearch(event.target.value); setStudentId(""); }} /></label>
        <label className={label}>Student<select required disabled={!matching.length} className={workspaceInputClass} value={selectedStudent?.studentId ?? ""}
          onChange={event => setStudentId(event.target.value)}>
          <option value="">Select a student</option>
          {matching.map(row => <option key={row.studentId} value={row.studentId} disabled={row.alreadyBilled}>
            {row.name} · {row.admissionNumber}{row.alreadyBilled ? ` — Already billed · ${row.invoiceNumber}${row.invoiceCancelled ? " (cancelled)" : ""}` : ""}
          </option>)}
        </select></label>
        <p role="status" className="text-xs text-ui-fg-muted">{!scope ? "Choose a fee plan, class, session and term to see students."
          : !candidates ? "Checking the class for existing invoices…"
          : !candidates.length ? "No active students are enrolled in this class for this session."
          : !matching.length ? "No students match this search."
          : matching.every(row => row.alreadyBilled) ? "All students shown already have an invoice for this plan and term." : ""}</p>
        <BankAccountSelection schoolId={schoolId} value={bankAccountId} onChange={setBankAccountId} currency={plan?.currency} label="Bank transfer account"
          defaultOptionLabel={plan?.bankAccountId ? "Use the fee plan account" : undefined} />
        <label className={label}>Due date (optional)<input type="date" name="dueDate" className={workspaceInputClass} />
          <span className="font-medium text-ui-fg-muted">Leave blank to use the fee plan’s due date.</span>
        </label>
        <label className={label}>Notes (optional)<textarea name="notes" className={`${workspaceInputClass} py-2`} rows={2} placeholder="For example, mid-term enrolment" /></label>
      </fieldset>
      {!connected && <p role="status" className="text-xs text-ui-fg-muted">Reconnect before issuing an invoice.</p>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      <button type="submit" disabled={!canSubmit} className={workspacePrimaryClass}>{busy ? "Issuing invoice…" : "Issue invoice"}</button>
    </form>
  </WorkspaceDialog>;
}
