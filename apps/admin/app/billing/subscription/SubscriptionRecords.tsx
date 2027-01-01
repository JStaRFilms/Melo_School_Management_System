import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, WorkspaceDetail, WorkspacePanel } from "@school/ui";
import { formatBillingMinor } from "../utils";
import { SubscriptionPlanRequest } from "./SubscriptionPlanRequest";
import { subscriptionDate } from "./format";

const commercial = api.functions.academic.commercial;
const percentFormatter = new Intl.NumberFormat("en-NG", { style: "percent", maximumFractionDigits: 2 });
const panelBody = "space-y-2 px-2.5 pb-3 min-[721px]:px-[15px]";
const muted = "text-xs text-ui-fg-muted";
const disclosure = "min-h-11 cursor-pointer py-3 text-xs font-extrabold text-ui-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg";
const contractStates = [
  { state: "current", label: "Current plan", tone: "success", border: "solid" },
  { state: "future", label: "Upcoming plan", tone: "info", border: "dashed" },
  { state: "legacy", label: "Previous plan", tone: "neutral", border: "dotted" },
] as const;
const legacyLabels = { active: "Active", trial: "Trial", past_due: "Past due", suspended: "Suspended", cancelled: "Cancelled" };
const permissionLabels = { active: "Active", suspended: "Suspended", revoked: "Revoked" };
const setupLabels = { charge_once: "One-time fee", previously_paid: "Previously paid", waived: "Waived" };

const signedMoney = (value: number, currency: string) =>
  `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatBillingMinor(Math.abs(value), currency)}`;

export function SubscriptionRecords({ schoolId }: { schoolId: Id<"schools"> }) {
  const data = useQuery(commercial.getCommercialWorkspace, { schoolId });
  const group = useQuery(commercial.getGroupCommercialSummary,
    data?.commercialGroupId && !data.truncated ? { groupId: data.commercialGroupId } : "skip");

  if (!data) return <p role="status">Loading subscription records…</p>;

  return <>
    {data.truncated && <p role="status" className="text-sm text-ui-fg-muted">
      Only the latest 100 records of each kind are shown. Invoice adjustments may be incomplete, so adjusted amounts and group totals aren’t shown.
    </p>}
    <div className="grid min-w-0 items-start gap-3 lg:grid-cols-2">
      <WorkspacePanel compact title="Subscription plan & terms">
        <div className={panelBody}>
          {!data.contracts.length && <p className={muted}>No subscription plan terms are on file.</p>}
          {contractStates.flatMap(({ state, label, tone, border }) => data.contracts.filter(contract => contract.state === state).map(contract => {
            const { rate } = contract;
            const money = (value: number) => formatBillingMinor(value, rate.currency);
            const name = data.rates.find(option => option._id === contract.rateVersionId)?.name
              ?? contract.code.replaceAll("_", " ").replace(/\b[a-z]/g, letter => letter.toUpperCase());
            return <WorkspaceDetail key={contract._id} title={`${name} · ${label}`}
              titleContent={<span className="flex flex-wrap items-center gap-2"><span className="min-w-0 [overflow-wrap:anywhere]">{name}</span><StatusBadge label={label} tone={tone} borderStyle={border} /></span>}
              rows={[
                ["Starts", subscriptionDate(contract.effectiveFrom)],
                // Stored contract boundaries are UTC midnights; the end date is not covered.
                ["Last day", subscriptionDate(contract.effectiveTo - 1)],
                ["Price", `${money(rate.perStudentMinor)} per billed student`],
                ["Billing frequency", rate.cadence === "annually" ? "Annual upfront" : "Each term"],
              ]}>
              <details>
                <summary className={disclosure}>Rate details</summary>
                <WorkspaceDetail title="Recorded rates" rows={[
                  ["Plan version", contract.version],
                  ["Minimum charge", money(rate.minimumMinor)],
                  ["Discount", percentFormatter.format(rate.discountBps / 10_000)],
                  ["Setup fee", `${money(rate.setupMinor)} · ${setupLabels[contract.setupHandling]}`],
                  ["Part-period pricing", rate.proration === "daily" ? "Based on days covered" : "Not prorated"],
                  ...rate.bands.map((band): [string, string] => [
                    `From ${band.fromStudents.toLocaleString("en-NG")} students`, `${money(band.perStudentMinor)} per student`,
                  ]),
                ]}>
                  {rate.bands.length > 0 && <p className={muted}>The rate for the matching band applies to every billed student.</p>}
                  {contract.overrideReason && <p className={`${muted} mt-2 [overflow-wrap:anywhere]`}>Reason for custom terms: {contract.overrideReason}</p>}
                </WorkspaceDetail>
              </details>
            </WorkspaceDetail>;
          }))}
          {data.legacy && <details>
            <summary className={disclosure}>Earlier subscription record</summary>
            <p className={muted}>Recorded status: {legacyLabels[data.legacy.status]}. The price wasn’t saved with this record. This page doesn’t substitute today’s rates.</p>
          </details>}
        </div>
      </WorkspacePanel>
      <WorkspacePanel compact title="Subscription invoices">
        <div className={panelBody}>
          <p className={muted}>These invoices are separate from the balance owed to Melo above. Paying that balance does not mark these invoices paid.</p>
          {!data.invoices.length && <p className={muted}>No subscription invoices have been issued.</p>}
          {data.invoices.map(invoice => {
            const { currency } = invoice.rate;
            const money = (value: number) => formatBillingMinor(value, currency);
            const adjustment = data.corrections.reduce((sum, row) => row.invoiceId === invoice._id ? sum + row.amountMinor : sum, 0);
            return <WorkspaceDetail key={invoice._id} title={invoice.periodLabel}
              titleContent={<span className="flex flex-wrap items-center gap-2"><span className="min-w-0 [overflow-wrap:anywhere]">{invoice.periodLabel}</span><StatusBadge label="Issued · Unpaid" tone="warning" borderStyle="dashed" /></span>}
              rows={[
                ["Original invoice", money(invoice.totalMinor)],
                [data.truncated ? "Adjustments shown" : "Recorded adjustments", signedMoney(adjustment, currency)],
                ["Amount after adjustments", data.truncated ? "Unavailable" : money(invoice.totalMinor + adjustment)],
              ]}>
              <details>
                <summary className={disclosure}>Invoice details</summary>
                <WorkspaceDetail title="Invoice breakdown" rows={[
                  ["Students billed", invoice.studentCount], ["Records not billed", invoice.excludedCount],
                  ["Student count taken", subscriptionDate(invoice.createdAt)],
                  ["Share of billing period", percentFormatter.format(invoice.prorationNumerator / invoice.prorationDenominator)],
                  ["Subscription charge", money(invoice.proratedMinor)], ["Discount", signedMoney(-invoice.discountMinor, currency)],
                  ["Setup fee", money(invoice.setupMinor)], ["Other fees", "None"],
                ]} />
              </details>
            </WorkspaceDetail>;
          })}
          {data.invoices.length > 0 && <>
            <p className={muted}>Adjustments change the invoice record. They don’t charge the school or issue a refund.</p>
            <details>
              <summary className={disclosure}>How students are counted</summary>
              <p className={muted}>Melo counts each active student once if they have an active student account and class at this school. An older student record without an enrollment status counts as active unless archived.</p>
            </details>
          </>}
        </div>
      </WorkspacePanel>
    </div>
    {data.commercialGroupId && !data.truncated && <WorkspacePanel compact title="Group subscription totals">
      <div className={panelBody}>
        {!group ? <p role="status" className={muted}>Loading group subscription totals…</p> : <>
          <p className={muted}>Subscription invoices and their adjustments across the group. School fees, usage and settlements aren’t included.</p>
          {Object.keys(group.currencies).length === 0 && <p className={muted}>No group subscription invoices have been issued.</p>}
          <div className="grid gap-2 lg:grid-cols-2">
            {Object.entries(group.currencies).map(([currency, total]) => <WorkspaceDetail key={currency} title={currency} rows={[
              ["Invoices", total.invoiceCount],
              ["Original invoices", formatBillingMinor(total.originalMinor, currency)],
              ["Recorded adjustments", signedMoney(total.correctionsMinor, currency)],
              ["Amount after adjustments", formatBillingMinor(total.effectiveMinor, currency)],
            ]} />)}
          </div>
        </>}
      </div>
    </WorkspacePanel>}
    <WorkspacePanel compact title="Recurring billing & verification">
      <div className={panelBody}>
        <WorkspaceDetail title="Payment settings" rows={[
          ["School payment connection", <StatusBadge key="connection" label="Not verified" tone="warning" borderStyle="dashed" />],
          ["Automatic payments", <StatusBadge key="automatic" label="Unavailable" borderStyle="dotted" />],
          ["Permission for automatic payments", data.mandates.length ? "See past records" : "None on file"],
        ]} />
        <p className={muted}>Automatic payments can’t be set up here. This doesn’t change your one-time payment options above.</p>
        {data.mandates.length > 0 && <details>
          <summary className={disclosure}>Past automatic payment records</summary>
          <p className={muted}>These records don’t confirm that the payment provider approved automatic payments.</p>
          <ul className="mt-2 divide-y divide-ui-border text-xs">
            {data.mandates.map(record => <li className="py-2" key={record.id}>
              {subscriptionDate(record.updatedAt)} · Recorded as {permissionLabels[record.recordedStatus].toLowerCase()} · Consent {record.consentRecorded ? "on file" : "not on file"}
            </li>)}
          </ul>
        </details>}
      </div>
    </WorkspacePanel>
    {data.canRequestContract && <SubscriptionPlanRequest schoolId={schoolId} rates={data.rates} choices={data.choices} />}
  </>;
}
