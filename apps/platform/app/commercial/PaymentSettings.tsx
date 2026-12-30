"use client";

import { PlatformPrivateFields, PlatformRedactable } from "@/StreamPrivacy";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { appToast } from "@school/shared/toast";
import { StatusBadge, WorkspaceDialog, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { commercialError, formatNaira } from "./display";

const split = api.functions.academic.splitBilling;
const label = "grid gap-1 text-sm font-bold";

export function PaymentSettings({ schoolId, schoolName, onClose }: {
  schoolId: Id<"schools">;
  schoolName: string;
  onClose: () => void;
}) {
  const routing = useQuery(split.getSchoolCommercialRouting, { schoolId });
  const [pending, setPending] = useState(false);
  return <WorkspaceDialog title="School payment settings" description={<PlatformRedactable id={`${schoolId}:payment-settings`} kind="name" value={schoolName} />} placement="right" wide onClose={onClose} closeDisabled={pending}>
    {!routing ? <p role="status">Loading payment settings…</p> : <SettingsForm routing={routing} pending={pending} setPending={setPending} onClose={onClose} />}
  </WorkspaceDialog>;
}

function SettingsForm({ routing, pending, setPending, onClose }: {
  routing: FunctionReturnType<typeof split.getSchoolCommercialRouting>;
  pending: boolean;
  setPending: (pending: boolean) => void;
  onClose: () => void;
}) {
  const save = useMutation(split.updateSchoolCommercialRouting);
  const [confirmation, setConfirmation] = useState("");
  const [accountName, setAccountName] = useState(routing.meloBankDetails?.accountName ?? "");
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || confirmation !== "CONFIRM") return;
    const form = new FormData(event.currentTarget);
    const bankName = String(form.get("bankName")).trim();
    const accountNumber = String(form.get("accountNumber")).trim();
    const trimmedAccountName = accountName.trim();
    const note = String(form.get("note")).trim();
    setError("");
    setPending(true);
    try {
      await save({
        schoolId: routing.schoolId,
        routingMode: form.get("routingMode") === "mode_a_direct" ? "mode_a_direct" : "mode_b_split",
        billingCadence: form.get("billingCadence") === "annually" ? "annually" : "termly",
        saasFeePerStudentKobo: Math.round(Number(form.get("subscription")) * 100),
        convenienceFeeBps: Math.round(Number(form.get("feePercent")) * 100),
        convenienceFeeCapKobo: Math.round(Number(form.get("feeCap")) * 100),
        allowPartialPayments: form.has("allowPartial"),
        meloBankDetails: bankName && accountNumber && trimmedAccountName ? { bankName, accountNumber, accountName: trimmedAccountName, ...(note ? { note } : {}) } : null,
        confirmation,
      });
      appToast.success("Payment settings saved");
      onClose();
    } catch (error) {
      setError(commercialError(error, "Could not save payment settings. Review the values and try again."));
    } finally {
      setPending(false);
    }
  }

  return <form onSubmit={submit} className="space-y-4">
    <div className="space-y-2">
      <p className="text-sm font-bold">Current payment mode: {routing.activeMode === "live" ? "Live" : "Test"}</p>
      <dl className="space-y-1 text-sm">
        <div className="flex flex-wrap items-baseline gap-2"><dt>Test payout account</dt><dd className="break-all">{routing.testSubaccountCode ?? "Not linked"}</dd></div>
        <div className="flex flex-wrap items-baseline gap-2"><dt>Live payout account</dt><dd className="break-all">{routing.liveSubaccountCode ?? "Not linked"}</dd></div>
      </dl>
      <p className="text-sm text-ui-fg-muted">A linked account does not confirm a payout. The school sets Test or Live in its Billing settings.</p>
      {routing.pendingPeriodTerms && <div className="flex flex-wrap items-center gap-2 text-sm"><StatusBadge label="Scheduled for next period" tone="warning" borderStyle="dashed" /><span>{formatNaira(routing.pendingPeriodTerms.saasFeePerStudentKobo)} per pupil, {routing.pendingPeriodTerms.billingCadence}</span></div>}
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={label}>Who collects parent payments?<select className={workspaceInputClass} name="routingMode" defaultValue={routing.routingMode}><option value="mode_b_split">Melo splits online payments</option><option value="mode_a_direct">School collects directly</option></select></label>
      <label className={label}>Subscription frequency<select className={workspaceInputClass} name="billingCadence" defaultValue={routing.billingCadence}><option value="termly">Each term</option><option value="annually">Each school session</option></select></label>
      <label className={label}>Subscription per pupil (₦)<input className={workspaceInputClass} name="subscription" type="number" min="0" step="0.01" defaultValue={routing.saasFeePerStudentKobo / 100} required /></label>
      <label className={label}>Convenience fee (%)<input className={workspaceInputClass} name="feePercent" type="number" min="0" max="25" step="0.05" defaultValue={routing.convenienceFeeBps / 100} required /></label>
      <label className={label}>Convenience fee cap (₦)<input className={workspaceInputClass} name="feeCap" type="number" min="0" step="1" defaultValue={routing.convenienceFeeCapKobo / 100} required /></label>
      <label className="flex min-h-11 items-center gap-2 text-sm font-bold"><input name="allowPartial" type="checkbox" defaultChecked={routing.allowPartialPayments} /> Allow partial payments</label>
    </div>
    <p className="text-sm text-ui-fg-muted">If the period already has payment activity, changes to the subscription amount or frequency take effect in the next period.</p>
    <fieldset className="grid gap-3 rounded-lg border border-ui-border p-3 sm:grid-cols-2">
      <legend className="px-1 text-sm font-bold">Bank details for paying Melo</legend>
      <p className="text-sm text-ui-fg-muted sm:col-span-2">These optional details appear on the school&apos;s statement. If any of the first three fields are blank, the saved transfer instructions are removed.</p>
      <label className={label}>Bank name<input className={workspaceInputClass} name="bankName" defaultValue={routing.meloBankDetails?.bankName} /></label>
      <label className={label}>Account number<input className={workspaceInputClass} name="accountNumber" defaultValue={routing.meloBankDetails?.accountNumber} /></label>
      <PlatformPrivateFields label="account name field"><label className={label}>Account name<input className={workspaceInputClass} value={accountName} onChange={event => setAccountName(event.target.value)} /></label></PlatformPrivateFields>
      <label className={label}>Transfer note<input className={workspaceInputClass} name="note" defaultValue={routing.meloBankDetails?.note} /></label>
    </fieldset>
    <label className={label}>Type CONFIRM to save<input className={workspaceInputClass} value={confirmation} onChange={event => setConfirmation(event.target.value)} required /></label>
    {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
    <button className={workspacePrimaryClass} type="submit" disabled={pending || confirmation !== "CONFIRM"}>{pending ? "Saving…" : "Save payment settings"}</button>
  </form>;
}
