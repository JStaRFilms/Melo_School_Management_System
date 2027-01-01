import { useDirtyForm } from "@school/shared/drafts";
import { useId, useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, WorkspaceDetail, WorkspacePanel, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { subscriptionDate } from "./format";

const commercial = api.functions.academic.commercial;
const cadenceLabels = { termly: "Termly", annually: "Annual upfront" };
const field = "grid min-w-0 content-start gap-1 text-xs font-extrabold text-ui-fg";

type Records = FunctionReturnType<typeof commercial.getCommercialWorkspace>;

export function SubscriptionPlanRequest({ schoolId, rates, choices }: Pick<Records, "rates" | "choices"> & { schoolId: Id<"schools"> }) {
  const requestChoice = useMutation(commercial.requestContractChoice);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [dirty, setDirty] = useState(false);
  useDirtyForm({ name: "Subscription request", isDirty: dirty, discard: () => setDirty(false) });
  const hintId = useId();
  const earliest = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(undefined);
    setMessage(undefined);
    const form = event.currentTarget;
    const values = new FormData(form);
    const rate = rates.find(option => option._id === values.get("rateVersionId"));
    const requestedCadence = values.get("cadence");
    const requestedStart = Date.parse(`${values.get("start")}T00:00:00Z`);
    const reason = String(values.get("reason") ?? "").trim();
    const confirmation = values.get("confirmation");
    if (!rate || requestedCadence !== rate.rate.cadence) {
      setError("Choose a published plan and its matching billing frequency.");
    } else if (!Number.isFinite(requestedStart) || requestedStart <= Date.now() || requestedStart < rate.effectiveFrom) {
      setError("Choose a future start date on or after the date this plan version takes effect.");
    } else if (reason.length < 8 || reason.length > 240) {
      setError("Enter a reason between 8 and 240 characters.");
    } else if (confirmation !== "REQUEST") {
      setError("Type REQUEST to confirm.");
    } else {
      setBusy(true);
      try {
        await requestChoice({ schoolId, rateVersionId: rate._id, requestedCadence, requestedStart, reason, confirmation });
        form.reset();
        setDirty(false);
        setMessage("Request recorded. This does not change your current plan.");
      } catch {
        setError("Melo couldn’t confirm your request. Check Previous requests before trying again. Your entries are unchanged.");
      } finally {
        setBusy(false);
      }
    }
  }

  return <WorkspacePanel compact eyebrow="Proprietor" title="Request a subscription plan">
    <div className="space-y-3 px-2.5 pb-3 min-[721px]:px-[15px]">
      <p className="text-xs text-ui-fg-muted">Ask Melo to review a published plan and start date. A request does not activate a plan, issue an invoice or charge the school.</p>
      {!rates.length ? <p className="text-xs text-ui-fg-muted">No published plans are available to request.</p> :
        <form onChange={() => setDirty(true)} onSubmit={submit} aria-describedby={hintId}>
          <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className={field}>Published plan
              <select className={workspaceInputClass} name="rateVersionId" required>
                <option value="">Choose a plan</option>
                {rates.map(rate => <option key={rate._id} value={rate._id}>
                  {rate.name} · {cadenceLabels[rate.rate.cadence]} · Version {rate.version}
                </option>)}
              </select>
            </label>
            <label className={field}>Billing frequency
              <select className={workspaceInputClass} name="cadence" required>
                <option value="">Choose a billing frequency</option>
                <option value="termly">Termly</option>
                <option value="annually">Annual upfront</option>
              </select>
            </label>
            <label className={field}>Requested start date (UTC)
              <input className={workspaceInputClass} name="start" type="date" min={earliest} required />
            </label>
            <label className={field}>Reason for this request
              <input className={workspaceInputClass} name="reason" minLength={8} maxLength={240} required />
            </label>
            <label className={field}>Type REQUEST to confirm
              <input className={workspaceInputClass} name="confirmation" pattern="REQUEST" autoComplete="off" required />
            </label>
            <p id={hintId} className="self-center text-xs text-ui-fg-muted">Choose a future start date and the billing frequency listed for the plan.</p>
            <button type="submit" className={`${workspacePrimaryClass} sm:justify-self-start`}>{busy ? "Submitting request…" : "Submit plan request"}</button>
          </fieldset>
        </form>}
      {message && <p role="status" className="text-sm">{message}</p>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      <WorkspaceDetail title="Previous requests" description="A request is not an active contract. See Subscription plan & terms for the current plan.">
        {!choices.length ? <p className="text-xs text-ui-fg-muted">No plan requests on file.</p> :
          <ul className="divide-y divide-ui-border text-xs">
            {choices.map(choice => <li key={choice._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{cadenceLabels[choice.requestedCadence]} · Requested start: {subscriptionDate(choice.requestedStart)}</span>
              <StatusBadge label="Request recorded" tone="info" borderStyle="dashed" />
            </li>)}
          </ul>}
      </WorkspaceDetail>
    </div>
  </WorkspacePanel>;
}
