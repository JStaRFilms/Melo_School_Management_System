"use client";

import { PlatformRedactable } from "@/StreamPrivacy";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { APPROVED_CORE_BASIC_RATE, type CommercialRate } from "@school/convex/functions/foundation/commercialContract";
import { appToast } from "@school/shared/toast";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { cadenceLabel, commercialError, currencyAmount, utcDay } from "./display";

const commercial = api.functions.academic.commercial;
export type CommercialData = FunctionReturnType<typeof commercial.getCommercialWorkspace>;
type RateVersion = CommercialData["rates"][number];
type Contract = CommercialData["contracts"][number];
type SchoolId = Id<"schools">;
const label = "grid gap-1 text-sm font-bold";
const fields = "grid gap-3 sm:grid-cols-2";

function day(form: FormData, name: string) { return Date.parse(String(form.get(name))); }
function setupLabel(handling: Contract["setupHandling"]) {
  return { charge_once: "Include once if not already invoiced", previously_paid: "Previously paid", waived: "Waived" }[handling];
}

function PriceTerms({ title, rate }: { title: string; rate: CommercialRate }) {
  return <WorkspaceDetail title={title} rows={[
    ["Per active pupil", `${currencyAmount(rate.perStudentMinor, rate.currency)} ${cadenceLabel(rate.cadence)}`],
    ["Setup fee", currencyAmount(rate.setupMinor, rate.currency)],
    ["Minimum", currencyAmount(rate.minimumMinor, rate.currency)], ["Discount", `${rate.discountBps / 100}%`],
    ["Partial periods", rate.proration === "daily" ? "Covered days (UTC)" : "Full period only"],
    ...rate.bands.map((band): [string, string] => [`${band.fromStudents} or more pupils`, `${currencyAmount(band.perStudentMinor, rate.currency)} per pupil`]),
  ]} />;
}

function Field({ name, title, type = "text", value, min, maxLength }: {
  name: string; title: string; type?: string; value?: string | number; min?: number; maxLength?: number;
}) {
  return <label className={label}>{title}<input className={workspaceInputClass} name={name} type={type} defaultValue={value} min={min} maxLength={maxLength} required /></label>;
}

function RateFields() {
  return <fieldset className={`${fields} rounded-lg border border-ui-border p-3`}>
    <legend className="px-1 text-sm font-bold">Price terms</legend>
    <p className="text-sm text-ui-fg-muted sm:col-span-2">Enter whole minor units. For NGN, ₦1 is 100 kobo.</p>
    <Field name="currency" title="Currency code" value="NGN" maxLength={3} />
    <Field name="perStudentMinor" title="Price per active pupil" type="number" min={0} value={APPROVED_CORE_BASIC_RATE.perStudentMinor} />
    <Field name="setupMinor" title="One-time setup fee" type="number" min={0} value={APPROVED_CORE_BASIC_RATE.setupMinor} />
    <Field name="minimumMinor" title="Minimum per period" type="number" min={0} value={0} />
    <Field name="discountBps" title="Discount (100 basis points = 1%)" type="number" min={0} value={0} />
    <label className={label}>Frequency<select className={workspaceInputClass} name="cadence"><option value="termly">Termly</option><option value="annually">Annually</option></select></label>
    <label className={label}>Partial periods<select className={workspaceInputClass} name="proration"><option value="none">Full period only</option><option value="daily">Charge for covered days (UTC)</option></select></label>
    <label className={`${label} sm:col-span-2`}>Volume pricing (one pupil count:price per line)<textarea className={workspaceInputClass} name="bands" placeholder="No volume pricing" rows={2} /></label>
    <p className="text-sm text-ui-fg-muted sm:col-span-2">The highest matching price applies to all billable pupils. Apply the minimum, then adjust for covered days, then apply the discount. The setup fee is not prorated or discounted.</p>
  </fieldset>;
}

function readRate(form: FormData): CommercialRate {
  const bands = String(form.get("bands") ?? "").trim();
  return {
    currency: String(form.get("currency")), perStudentMinor: Number(form.get("perStudentMinor")), setupMinor: Number(form.get("setupMinor")),
    minimumMinor: Number(form.get("minimumMinor")), discountBps: Number(form.get("discountBps")),
    cadence: form.get("cadence") === "annually" ? "annually" : "termly", proration: form.get("proration") === "daily" ? "daily" : "none",
    bands: bands ? bands.split("\n").map(line => {
      const parts = line.split(":");
      if (parts.length !== 2) throw new Error("Enter one pupil count:price pair on each line.");
      return { fromStudents: Number(parts[0]), perStudentMinor: Number(parts[1]) };
    }) : [],
  };
}

function useRecordWrite(onClose: () => void) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function save(work: () => Promise<unknown>, success: string) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await work();
      appToast.success(success);
      onClose();
    } catch (error) {
      setError(commercialError(error, "Could not confirm the save. Review the record before retrying."));
    } finally { setPending(false); }
  }
  return { pending, error, save };
}

function Confirm({ text, pending, disabled, error }: { text: string; pending: boolean; disabled?: boolean; error: string }) {
  return <div className="space-y-3">
    <label className={label}>Type CONFIRM<input name="confirmation" className={workspaceInputClass} pattern="CONFIRM" autoComplete="off" required /></label>
    {error && <p role="alert" className="break-words text-sm text-status-error-fg">{error}</p>}
    <button className={workspacePrimaryClass} type="submit" disabled={pending || disabled}>{pending ? "Saving…" : text}</button>
  </div>;
}

export function PublishPriceDialog({ schoolId, schoolName, onClose }: { schoolId: SchoolId; schoolName: string; onClose: () => void }) {
  const [code, setCode] = useState("core_basic");
  const latest = useQuery(commercial.getLatestCommercialRateVersion, /^[a-z][a-z0-9_]{2,39}$/.test(code.trim()) ? { code: code.trim() } : "skip");
  const publish = useMutation(commercial.publishRateVersion);
  const { pending, error, save } = useRecordWrite(onClose);
  return <WorkspaceDialog title="Publish a price version" description={<>Audit record: <PlatformRedactable id={`${schoolId}:publish-price`} kind="name" value={schoolName} /></>} placement="right" wide closeDisabled={pending} onClose={onClose}>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (latest === undefined) return;
      const form = new FormData(event.currentTarget);
      void save(() => publish({ journalSchoolId: schoolId, code: code.trim(), name: String(form.get("name")), effectiveFrom: day(form, "effective"), expectedVersion: latest?.version ?? 0, rate: readRate(form), confirmation: String(form.get("confirmation")) }), "Price version published");
    }}>
      <p className="text-sm text-ui-fg-muted">This publishes a catalog price. It does not change any existing contract or payment setting.</p>
      <div className={fields}>
        <label className={label}>Price code<input className={workspaceInputClass} pattern="[a-z][a-z0-9_]{2,39}" value={code} onChange={event => setCode(event.target.value)} required /></label>
        <Field name="name" title="Price name" value="Core / Basic" />
        <Field name="effective" title="Effective date (UTC)" type="date" />
      </div>
      <RateFields />
      <Confirm text="Publish price version" pending={pending} disabled={latest === undefined} error={error} />
    </form>
  </WorkspaceDialog>;
}

export function RecordContractDialog({ schoolId, schoolName, rates, choices, moreRates, onClose }: {
  schoolId: SchoolId; schoolName: string; rates: RateVersion[]; choices: CommercialData["choices"]; moreRates?: React.ReactNode; onClose: () => void;
}) {
  const [rate, setRate] = useState<RateVersion>();
  const [override, setOverride] = useState(false);
  const create = useMutation(commercial.createContract);
  const { pending, error, save } = useRecordWrite(onClose);
  return <WorkspaceDialog title="Record a school contract" description={<PlatformRedactable id={`${schoolId}:record-contract`} kind="name" value={schoolName} />} placement="right" wide onClose={onClose} closeDisabled={pending}>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (!rate) return;
      const form = new FormData(event.currentTarget);
      const choice = choices.find(row => row._id === form.get("choice"));
      const handling = form.get("setupHandling");
      void save(() => create({ schoolId, rateVersionId: rate._id, choiceRequestId: choice?._id, effectiveFrom: day(form, "start"), effectiveTo: day(form, "end"),
        setupHandling: handling === "waived" || handling === "previously_paid" ? handling : "charge_once", setupReason: String(form.get("setupReason")),
        ...(override ? { overrideRate: readRate(form), overrideReason: String(form.get("overrideReason")) } : {}), confirmation: String(form.get("confirmation")),
      }), "School contract recorded");
    }}>
      <label className={label}>Published price version<select className={workspaceInputClass} value={rate?._id ?? ""} onChange={event => setRate(rates.find(row => row._id === event.target.value))} required>
        <option value="">Choose a price version</option>{rates.map(row => <option key={row._id} value={row._id}>{row.name} · v{row.version} · {utcDay(row.effectiveFrom)}</option>)}
      </select></label>
      {moreRates}
      {rate && <PriceTerms title="Published terms" rate={rate.rate} />}
      <label className={label}>Proprietor&apos;s request (optional)<select className={workspaceInputClass} name="choice"><option value="">No linked request</option>{choices.filter(row => row.rateVersionId === rate?._id).map(row => <option key={row._id} value={row._id}>{row.requestedCadence} · {utcDay(row.requestedStart)}</option>)}</select></label>
      <div className={fields}><Field name="start" title="Contract start (UTC)" type="date" /><Field name="end" title="Contract end (UTC, end date excluded)" type="date" /></div>
      <label className={label}>Setup fee handling<select className={workspaceInputClass} name="setupHandling"><option value="charge_once">Include on the first eligible invoice</option><option value="previously_paid">Previously paid (evidence reviewed)</option><option value="waived">Waived</option></select></label>
      <Field name="setupReason" title="Setup fee reason or evidence reference (no sensitive data)" />
      <label className="flex min-h-11 items-center gap-2 text-sm font-bold"><input type="checkbox" checked={override} onChange={event => setOverride(event.target.checked)} /> Use different prices for this contract</label>
      {override && <><RateFields /><Field name="overrideReason" title="Reason for using different prices" /></>}
      <p className="text-sm text-ui-fg-muted">This saves the terms for this school and these dates. It does not charge the school.</p>
      <Confirm text="Record contract" pending={pending} disabled={!rate} error={error} />
    </form>
  </WorkspaceDialog>;
}

export function IssueInvoiceDialog({ schoolId, schoolName, contracts, roster, moreContracts, onClose }: {
  schoolId: SchoolId; schoolName: string; contracts: Contract[]; roster: CommercialData["rosterPreview"]; moreContracts?: React.ReactNode; onClose: () => void;
}) {
  const [contract, setContract] = useState<Contract>();
  const [draft, setDraft] = useState<{ periodLabel: string; start: string; end: string; count: string; total: string }>();
  const [review, setReview] = useState(false);
  const issue = useMutation(commercial.issueSubscriptionInvoice);
  const { pending, error, save } = useRecordWrite(onClose);
  return <WorkspaceDialog title="Issue an unpaid contract invoice" description={<PlatformRedactable id={`${schoolId}:issue-invoice`} kind="name" value={schoolName} />} placement="right" wide onClose={onClose} closeDisabled={pending}>
    {review && draft && contract ? <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void save(() => issue({ schoolId, contractId: contract._id, periodLabel: draft.periodLabel, periodStart: Date.parse(draft.start), periodEnd: Date.parse(draft.end), expectedStudentCount: Number(draft.count), expectedTotalMinor: Number(draft.total), confirmation: String(form.get("confirmation")) }), "Unpaid invoice issued");
    }}>
      <WorkspaceDetail title="Review invoice to issue" rows={[
        ["Contract", `${contract.code} · v${contract.version}`], ["Invoice period", `${draft.periodLabel} · ${draft.start} to ${draft.end} (UTC, end date excluded)`],
        ["Reviewed billable pupils", draft.count], ["Pinned base price", `${currencyAmount(contract.rate.perStudentMinor, contract.rate.currency)} ${cadenceLabel(contract.rate.cadence)}`],
        ["Setup fee", setupLabel(contract.setupHandling)], ["Reviewed total", `${currencyAmount(Number(draft.total), contract.rate.currency)} · ${contract.rate.currency}`],
      ]} />
      <p className="text-sm text-ui-fg-muted">Melo checks the pupil count and total again before issuing. This saves an unpaid invoice. It does not collect money or match a payment credit.</p>
      <Confirm text="Issue unpaid invoice" pending={pending} error={error} />
      <button className={workspaceControlClass} type="button" disabled={pending} onClick={() => setReview(false)}>Edit invoice details</button>
    </form> : <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (!contract || !roster) return;
      const form = new FormData(event.currentTarget);
      setDraft({ periodLabel: String(form.get("periodLabel")), start: String(form.get("start")), end: String(form.get("end")), count: String(form.get("count")), total: String(form.get("total")) });
      setReview(true);
    }}>
      <label className={label}>Current contract<select className={workspaceInputClass} value={contract?._id ?? ""} onChange={event => setContract(contracts.find(row => row._id === event.target.value))} required>
        <option value="">Choose a current contract</option>{contracts.filter(row => row.state === "current").map(row => <option key={row._id} value={row._id}>{row.code} · v{row.version}</option>)}
      </select></label>
      {moreContracts}
      {contract && <>
        <PriceTerms title="Pinned contract terms" rate={contract.rate} />
        <p className="text-sm text-ui-fg-muted">Setup: {setupLabel(contract.setupHandling)}.</p>
      </>}
      <p className="text-sm text-ui-fg-muted">{roster ? `Roster today: ${roster.studentCount} billable, ${roster.excludedCount} excluded. Enter the count and total you reviewed.` : "This school has more than 500 pupil records. An invoice cannot be issued here."}</p>
      <Field name="periodLabel" title="Term or annual period label" value={draft?.periodLabel} />
      <div className={fields}><Field name="start" title="Start date (UTC)" type="date" value={draft?.start} /><Field name="end" title="End date (UTC, end date excluded)" type="date" value={draft?.end} />
        <Field name="count" title="Reviewed billable pupil count" type="number" min={0} value={draft?.count} /><Field name="total" title="Reviewed total in minor units, including setup if due" type="number" min={0} value={draft?.total} /></div>
      <button className={workspacePrimaryClass} type="submit" disabled={!contract || !roster}>Review invoice</button>
    </form>}
  </WorkspaceDialog>;
}

export function CorrectInvoiceDialog({ invoice, effectiveMinor, onClose }: { invoice: CommercialData["invoices"][number]; effectiveMinor: number | null; onClose: () => void }) {
  const correct = useMutation(commercial.appendInvoiceCorrection);
  const { pending, error, save } = useRecordWrite(onClose);
  return <WorkspaceDialog title="Record an invoice correction" description={invoice.periodLabel} placement="right" wide onClose={onClose} closeDisabled={pending}>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const kind = form.get("kind");
      void save(() => correct({ schoolId: invoice.schoolId, invoiceId: invoice._id, kind: kind === "credit" || kind === "debit" || kind === "void" ? kind : "note", amountMinor: Number(form.get("amountMinor")), idempotencyKey: String(form.get("reference")), reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) }), "Invoice correction recorded");
    }}>
      <p className="text-sm text-ui-fg-muted">The original invoice stays on record. A void must bring the invoice amount after all corrections to zero. A correction does not move money.</p>
      {effectiveMinor === null ? <p className="text-sm text-status-warning-fg">The full correction history is not available here. Check the exact amount before recording a void.</p> : <WorkspaceDetail title="Invoice after corrections" rows={[["Reviewed amount", currencyAmount(effectiveMinor, invoice.rate.currency)], ["Void amount in minor units", String(-effectiveMinor)]]} />}
      <label className={label}>Correction type<select className={workspaceInputClass} name="kind"><option value="note">Note (zero)</option><option value="credit">Credit (negative)</option><option value="debit">Debit (positive)</option><option value="void">Void (negative)</option></select></label>
      <Field name="amountMinor" title="Signed amount in minor units" type="number" />
      <Field name="reference" title="Unique correction reference" maxLength={128} />
      <Field name="reason" title="Correction reason" maxLength={240} />
      <Confirm text="Record correction" pending={pending} error={error} />
    </form>
  </WorkspaceDialog>;
}
