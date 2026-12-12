import { useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation, usePaginatedQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";

const credits = api.functions.billingCredits;
const label = "grid gap-1 text-xs font-extrabold";

export function SponsorDeposit({ schoolId, invoiceNumber, canAttachEvidence, onRecorded, onClose }: {
  schoolId: Id<"schools">; invoiceNumber?: string; canAttachEvidence: boolean;
  onRecorded: (id: Id<"sponsorCredits">) => void; onClose: () => void;
}) {
  const client = useConvex();
  const record = useMutation(credits.recordSponsorCredit);
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [paymentMethod, setMethod] = useState<"cash" | "bank_transfer">("bank_transfer");
  const [evidence, setEvidence] = useState<{ id: Id<"schoolAssets">; name: string }>();
  const [review, setReview] = useState<{ conflict: string | null; key: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amountMinor = parseBillingMinor(amount);
    if (running.current || review?.conflict) return;
    if (amountMinor === null || !reference.trim() || !reason.trim()) {
      setError("Enter the amount received, original reference and sponsor details.");
      return;
    }
    const args = { schoolId, amountMinor, paymentMethod, reference: reference.trim(), reason: reason.trim(), evidenceAssetId: evidence?.id };
    running.current = true;
    setBusy(true);
    setError("");
    try {
      if (review) onRecorded(await record({ ...args, idempotencyKey: review.key }));
      else {
        const result = await client.query(credits.previewSponsorCredit, args);
        setReview({ conflict: result.conflict, key: crypto.randomUUID() });
      }
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, review ? "The deposit wasn't confirmed. Check for the original reference before entering another deposit." : "The deposit couldn't be reviewed."));
    } finally { running.current = false; setBusy(false); }
  }

  async function findDeposit() {
    if (running.current || !reference.trim()) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const existing = await client.query(credits.getSponsorCredit, { schoolId, credit: { reference: reference.trim() } });
      if (existing) onRecorded(existing._id);
      else setError("No sponsor deposit was found for this reference.");
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The deposit couldn't be checked."));
    } finally { running.current = false; setBusy(false); }
  }

  return <WorkspaceDialog title="Record sponsor payment" description={invoiceNumber} onClose={onClose} closeDisabled={busy} placement="right" wide>
    <form className="grid gap-3" onSubmit={submit}>
      <p className="text-sm text-ui-fg-muted">Record money the school already received. The invoice balance changes only when you apply the credit.</p>
      {review ? <WorkspaceDetail title="Review deposit" rows={[
        ["Amount received", formatBillingMinor(parseBillingMinor(amount) ?? 0, "NGN")],
        ["Payment method", paymentMethod === "cash" ? "Cash" : "Bank transfer"],
        ["Original reference", reference.trim()], ["Sponsor and what the payment covers", reason.trim()],
        ...(evidence ? [["Evidence", evidence.name] as [string, string]] : []),
      ]} /> : <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <label className={label}>Amount received (NGN)<input className={workspaceInputClass} required inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></label>
        <label className={label}>Payment method<select className={workspaceInputClass} value={paymentMethod} onChange={event => setMethod(event.target.value === "cash" ? "cash" : "bank_transfer")}>
          <option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option>
        </select></label>
        <label className={label}>{paymentMethod === "cash" ? "Cash receipt reference" : "Original transfer reference"}
          <input className={workspaceInputClass} required maxLength={200} value={reference} onChange={event => setReference(event.target.value)} />
        </label>
        <label className={label}>Sponsor and what the payment covers<textarea className={`${workspaceInputClass} min-h-20 py-2`} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        {canAttachEvidence && <SponsorEvidence schoolId={schoolId} selected={evidence?.id} onSelect={setEvidence} />}
      </fieldset>}
      {(error || review?.conflict) && <p role="alert" className="text-sm text-status-error-fg">{error || review?.conflict}</p>}
      <div className="flex flex-wrap gap-2">
        {!review?.conflict && <button type="submit" disabled={busy} className={workspacePrimaryClass}>{busy ? "Please wait…" : review ? "Record deposit" : "Review deposit"}</button>}
        {review && <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => { setReview(undefined); setError(""); }}>Edit deposit</button>}
        {(review?.conflict || (review && error)) && <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => void findDeposit()}>Find existing deposit</button>}
      </div>
    </form>
  </WorkspaceDialog>;
}

function SponsorEvidence({ schoolId, selected, onSelect }: {
  schoolId: Id<"schools">; selected?: Id<"schoolAssets">; onSelect: (asset?: { id: Id<"schoolAssets">; name: string }) => void;
}) {
  const { results, status, loadMore } = usePaginatedQuery(api.functions.academic.assets.listAssets,
    { schoolId, workspace: "library" }, { initialNumItems: 20 });
  const verified = results.filter(asset => asset.validationStatus === "valid" && asset.scanStatus === "clean");
  return <div className="grid gap-1">
    <label className={label}>Transfer evidence (optional)
      <select className={workspaceInputClass} value={selected ?? ""} disabled={status === "LoadingFirstPage"} onChange={event => {
        const asset = verified.find(item => item._id === event.target.value);
        onSelect(asset && { id: asset._id, name: asset.fileName });
      }}>
        <option value="">{status === "LoadingFirstPage" ? "Loading school files…" : "No file attached"}</option>
        {verified.map(asset => <option key={asset._id} value={asset._id}>{asset.fileName}</option>)}
      </select>
    </label>
    {status === "CanLoadMore" && <button type="button" className={`${workspaceControlClass} justify-self-start`} onClick={() => loadMore(20)}>Load more files</button>}
  </div>;
}
