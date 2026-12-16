import Link from "next/link";
import { workspaceControlClass } from "@school/ui";
import { formatBillingMinor } from "../utils";
import { blockedReason, type BillClass, type BillRun, type Selection } from "./one-off-bill";

const money = (minor: number) => formatBillingMinor(minor, "NGN");
const date = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "UTC" });
const panelClass = "min-w-0 break-words rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm";

export function BillRunDetails({ run, schoolId, selection, lockedClass, uncertain, issuing, onOpenInvoice }: {
  run: BillRun;
  schoolId: string;
  selection: Selection;
  lockedClass?: BillClass;
  uncertain: boolean;
  issuing: boolean;
  onOpenInvoice: () => void;
}) {
  const reviewing = run.state === "review" && !uncertain;
  function invoiceHref(invoiceId: string) {
    const params = new URLSearchParams({ invoiceId });
    if (lockedClass) {
      params.set("schoolId", schoolId);
      params.set("classId", lockedClass.classId);
      params.set("sessionId", run.sessionId);
      params.set("termId", run.termId);
    }
    return `/billing?${params}`;
  }
  return <>
    <div className={panelClass}>
      <h3 className="font-extrabold">{run.name}</h3>
      <p className="text-lg font-extrabold tabular-nums">{money(run.totalMinor)}{!reviewing && <span className="text-xs font-medium"> reviewed</span>}</p>
      <p className="text-xs text-ui-fg-muted">{run.count} {run.count === 1 ? "student" : "students"} · {run.classes.length} {run.classes.length === 1 ? "class" : "classes"} · {money(run.amountMinor)} per student</p>
    </div>
    {!reviewing && <>
      {!uncertain && <p role="status" className="text-sm">
        {run.stopReason ? `${blockedReason(run.stopReason)} Issuance stopped. Confirmed bills are unchanged.`
          : run.state === "finished" ? `${run.issued} issued, ${run.blocked} blocked. No payment was recorded.`
          : issuing ? "Keep this window open to continue issuing. A step already sent may finish after you close it."
          : run.blocked ? "Blocked students stay on this record. You can resume the pending bills."
          : "Issuance won’t continue until you choose Resume issuance."}
      </p>}
      <dl className="grid grid-cols-3 gap-2" aria-label="Issuance totals" aria-live="polite">
        {([['Issued', run.issued], ['Pending', run.pending], ['Blocked', run.blocked]] as const).map(([label, count]) => <div key={label}
          className={`${panelClass} px-2 ${label === "Pending" ? "border-dashed" : label === "Blocked" ? "border-dotted" : ""}`}>
          <dt className="text-xs font-bold">{label}</dt><dd className="font-extrabold tabular-nums">{count}</dd>
          <dd className="text-xs tabular-nums">{money(count * run.amountMinor)}</dd>
        </div>)}
      </dl>
      <p className="text-xs text-ui-fg-muted">{uncertain ? "Last confirmed totals. Bills without a confirmed outcome remain pending." : "Issued means a bill was created, not paid."}
        {lockedClass && run.state === "ready" && " To return to this request, open Bill issuance in All-school Billing."}</p>
    </>}
    <section aria-label={reviewing ? "Exact recipients" : "Issuance by class"} className="grid gap-2">
      <h3 className="text-sm font-extrabold">{reviewing ? "Exact recipients" : "By class"}</h3>
      {reviewing && <p className="text-xs text-ui-fg-muted">One bill per student. Open each class to check the names.</p>}
      {run.classes.map(group => <details key={group.classId} className="rounded-lg border border-ui-border">
        <summary className="min-h-11 cursor-pointer break-words px-3 py-2 text-sm">
          <strong>{group.name}</strong>{" · "}{reviewing ? `${group.count} ${group.count === 1 ? "student" : "students"} · ${money(group.totalMinor)}`
            : `${group.issued} issued (${money(group.issued * run.amountMinor)}) · ${group.pending} pending (${money(group.pending * run.amountMinor)}) · ${group.blocked} blocked (${money(group.blocked * run.amountMinor)})`}
        </summary>
        <ul className="divide-y divide-ui-border border-t border-ui-border px-3 text-sm">
          {group.rows.map(row => {
            const admission = selection.get(group.classId)?.find(student => student.studentId === row.studentId)?.admissionNumber;
            const name = row.name ?? "Student name unavailable";
            return <li key={row.studentId} className="grid min-w-0 gap-1 break-words py-2">
              <span>{name}{admission && <span className="text-ui-fg-muted"> · {admission}</span>}</span>
              {!reviewing && (row.outcome.status === "issued"
                ? <Link className={`${workspaceControlClass} justify-self-start`} href={invoiceHref(row.outcome.invoiceId)}
                  onClick={event => {
                    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onOpenInvoice();
                  }} aria-label={`View issued invoice for ${name}`}>View issued invoice</Link>
                : <span className="text-xs text-ui-fg-muted">{row.outcome.status === "blocked" ? `Blocked · ${blockedReason(row.outcome.reason)}` : "Pending"}</span>)}
            </li>;
          })}
        </ul>
      </details>)}
    </section>
    {reviewing && <dl className={`${panelClass} grid gap-2`}>
      <div><dt className="font-bold">Due date</dt><dd>{date.format(run.dueDate)}</dd></div>
      <div><dt className="font-bold">Bank transfer</dt><dd>{run.bankTransferAccount
        ? `${run.bankTransferAccount.accountName} · ${run.bankTransferAccount.bankName} ${run.bankTransferAccount.maskedAccountNumber}` : "No bank transfer details on these bills"}</dd></div>
      <div><dt className="font-bold">Items per student</dt><dd>{run.lineItems.map((item, index) => <div key={index}>{item.label} · {money(item.amountMinor)}</div>)}</dd></div>
    </dl>}
  </>;
}
