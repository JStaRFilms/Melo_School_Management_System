import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { StatusBadge, StudentStatusAvatar, WorkspaceDetail } from "@school/ui";
import type { CollectionStudent } from "./collections-data";

export function zeroBalanceLabel(student: CollectionStudent) {
  if (student.status !== "waived") return undefined;
  return student.discountMinor > 0 || student.fundingMinor.waiver > 0 ? "Fully reduced" : "No balance";
}

export function StudentBalance({ student, className, money, profileHref }: {
  student: CollectionStudent; className: string; money: (minor: number) => string; profileHref?: string;
}) {
  const name = student.displayName ?? "Unnamed student";
  const paymentStatus = student.status === "waived" ? undefined : student.status;
  const statusLabel = zeroBalanceLabel(student);
  const { family, sponsor, grant, loan, legacyUnattributed, waiver } = student.fundingMinor;
  const payments: [string, number][] = [["Family", family], ["Sponsor", sponsor], ["Grant", grant], ["Loan", loan]];
  if (legacyUnattributed !== 0) payments.push(["Source not recorded", legacyUnattributed]);

  return <div className="grid gap-2.5">
    <div className="flex items-center gap-2.5">
      <StudentStatusAvatar name={name} photoUrl={student.photoUrl} status={paymentStatus ?? "neutral"} className="size-[45px]" />
      <div className="min-w-0">
        <p className="break-words text-[25px] font-extrabold leading-tight tracking-[-.041em]">
          {profileHref ? <Link href={profileHref} aria-label={`${name}, student profile`} className="inline-block min-h-11 rounded-sm py-1.5 text-ui-accent-fg underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg">
            {name}<ChevronRight aria-hidden="true" className="ml-1 inline size-4 align-baseline" />
          </Link> : name}
        </p>
        <p className="text-[11px] text-ui-fg-muted">{className}</p>
      </div>
    </div>
    <section aria-label="Outstanding balance" className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-ui-border bg-ui-surface-subtle px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-[11px] text-ui-fg-muted">Still due</p>
        <p className="break-words text-[29px] font-extrabold leading-tight tracking-[-.045em] tabular-nums">{money(student.unpaidMinor)}</p>
        <p className="mt-1 text-[11px] text-ui-fg-muted">{money(student.expectedMinor)} net billed − {money(student.collectedMinor)} applied</p>
      </div>
      {statusLabel ? <StatusBadge label={statusLabel} /> : <StatusBadge paymentStatus={paymentStatus} />}
    </section>
    <WorkspaceDetail title="Fees and reductions" rows={[
      ["Original bill", money(student.subtotalMinor)],
      ["Discounts", money(student.discountMinor ? -student.discountMinor : 0)], ["Waivers", money(waiver ? -waiver : 0)], ["Net billed", money(student.expectedMinor)],
    ]} />
    <WorkspaceDetail title="Payments applied" description="Payments applied to this student's invoices this term." rows={[
      ...payments.map<[string, string]>(([name, amount]) => [name, money(amount)]), ["Total applied", money(student.collectedMinor)],
    ]} />
    {legacyUnattributed !== 0 && <p className="text-[11px] text-ui-fg-muted">The source was not recorded for some earlier payments.</p>}
  </div>;
}
