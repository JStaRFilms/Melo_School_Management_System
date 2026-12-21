import Link from "next/link";
import { type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDetail, workspaceControlClass } from "@school/ui";

const sections = [
  ["guide-routing", "Routing and Test or Live"], ["guide-fees", "Fees and part payments"],
  ["guide-payment", "Verification, posting and payouts"], ["guide-overdue", "Overdue bills"],
  ["guide-adjustments", "Reductions and sponsor payments"], ["guide-issued", "Issued bills and fee plans"],
] as const;

export function BillingGuide({ schoolId, canViewCollections, canViewSettlements }: {
  schoolId: Id<"schools"> | undefined; canViewCollections: boolean; canViewSettlements: boolean;
}) {
  const context = useQuery(api.functions.billing.getBillingGuideContext, schoolId ? { schoolId } : "skip");
  return <div className="grid gap-3">
    <WorkspaceDetail title="On this page">
      <nav className="mt-2 flex flex-wrap gap-2" aria-label="Billing guide sections">
        {sections.map(([id, title]) => <a key={id} href={`#${id}`} className={workspaceControlClass}>{title}</a>)}
      </nav>
    </WorkspaceDetail>
    <GuideSection section={sections[0]}>
      {context === undefined ? <p role="status">Checking this school&apos;s payment setup…</p> : <dl className="grid gap-1 border-b border-ui-border pb-3">
        <div className="flex justify-between gap-2"><dt>School&apos;s routing</dt><dd className="font-extrabold">{context.routingMode === "mode_b_split" ? "Melo-managed split" : "School-direct"}</dd></div>
        <div className="flex justify-between gap-2"><dt>Payment environment</dt><dd className="font-extrabold">{context.mode === "live" ? "Live" : "Test"}</dd></div>
        {!context.onlinePaymentsEnabled && <p>Online fee payments are turned off.</p>}
      </dl>}
      {context?.routingMode === "mode_a_direct" && <GuideItem title="School-direct">Online payments, when enabled and set up, use the school&apos;s Paystack account. The school can also receive fees offline. Paystack handles payouts for its merchant account.</GuideItem>}
      {context?.routingMode === "mode_b_split" && <GuideItem title="Melo-managed split">Paystack splits eligible online payments between the school&apos;s linked payout account and Melo. Check bank payout evidence separately.</GuideItem>}
      <GuideItem title="Test and Live are separate">Test checks setup. A test payment does not show that the school received real money. Live payments use the school&apos;s live setup.</GuideItem>
    </GuideSection>
    <GuideSection section={sections[1]}>
      {context?.routingMode === "mode_a_direct" && <p>Melo does not take a share of school-direct checkout. Check Paystack for the school&apos;s merchant fees and payouts.</p>}
      {context?.routingMode === "mode_b_split" && <>
        <p>The quote shows what will go toward school fees and what may be added at checkout. Only the school share reduces the invoice balance.</p>
        <GuideItem title="Example">If ₦30,000 is due and ₦11,600 of a part payment applies to school fees, the balance is ₦18,400 once the payment posts.</GuideItem>
      </>}
      <GuideItem title="Paying part or all of an invoice">{context && !context.partialPaymentsAllowed ? "This school's online settings require the full balance. " : "When part payments are available, the payer can enter a custom amount or pay the full remaining balance. "}
        Use the amount limits shown at checkout. An invoice may have a minimum for the first part payment. That minimum does not apply when paying the full remaining balance.</GuideItem>
      <p>Melo&apos;s contracted per-student usage bill is separate. Family payments, sponsor allocations and school fee reductions do not change the contracted rate.</p>
    </GuideSection>
    <GuideSection section={sections[2]}>
      <GuideItem title="1. Payment verified">The provider confirms the payment reference. If a verified payment still needs matching, keep the reference and do not ask the family to pay again.</GuideItem>
      <GuideItem title="2. Payment posted">Melo applies the school share and records the payment. Check Payments and the updated invoice balance.</GuideItem>
      <GuideItem title="3. Bank payout">A confirmed charge or invoice receipt does not prove that the bank received a payout.</GuideItem>
      {canViewSettlements && <Link className={workspaceControlClass} href="/billing/settlements">View settlement records</Link>}
    </GuideSection>
    <GuideSection section={sections[3]}>
      <p>A bill can be part-paid and overdue. Check the original invoice and its remaining balance. A missing balance is not zero.</p>
      {context?.oldestFirstEnabled && canViewCollections ? <p>When checkout asks you to review older bills, check which invoices the payment will cover before continuing.</p> : context && <p>Oldest-first online checkout is not available for this setup.</p>}
      {canViewCollections && <Link className={workspaceControlClass} href="/billing/collections">Open Collections</Link>}
    </GuideSection>
    <GuideSection section={sections[4]}>
      <GuideItem title="Discounts and waivers">These reduce fees owed. They do not record money received. For example, an approved ₦5,000 waiver changes ₦55,000 due to ₦50,000.</GuideItem>
      <GuideItem title="Sponsor payments">A sponsor deposit represents money received. If ₦35,000 of a ₦50,000 deposit is applied to school invoices, ₦15,000 remains as credit. Unallocated credit does not reduce a student&apos;s balance.</GuideItem>
      <p>Buttons for reviewing reductions or allocating sponsor credit are only available once enabled for this workspace. Sponsors do not use a separate checkout.</p>
    </GuideSection>
    <GuideSection section={sections[5]}>
      <GuideItem title="Saved transfer details">A school bank-account change does not rewrite instructions saved on issued bills. Previously downloaded PDFs do not change.</GuideItem>
      <GuideItem title="Turning off a fee plan">Archiving a plan stops new issues from it. Existing bills, payments and receipts remain.</GuideItem>
      <GuideItem title="Cancelling a batch">Review the class and term before cancelling unpaid bills from one batch. Bills with posted payments or payments still being checked stay in place. The fee plan remains available for future billing.</GuideItem>
      {context && <p>{context.billingEmailEnabled ? "A cancellation review shows how many family emails can be queued. Queued does not mean delivered." : "Billing emails are turned off or paused for this school."}</p>}
    </GuideSection>
  </div>;
}

function GuideSection({ section, children }: { section: (typeof sections)[number]; children: ReactNode }) {
  return <section id={section[0]} className="scroll-mt-4"><WorkspaceDetail title={section[1]}>
    <div className="mt-2 grid gap-3 text-sm text-ui-fg-muted">{children}</div>
  </WorkspaceDetail></section>;
}

function GuideItem({ title, children }: { title: string; children: ReactNode }) {
  return <div><h4 className="font-extrabold text-ui-fg">{title}</h4><p>{children}</p></div>;
}
