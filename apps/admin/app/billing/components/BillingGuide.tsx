import Link from "next/link";
import { type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { workspaceIdentityLinkClass } from "@school/ui";

const sections = [
  ["guide-routing", "Payment routing"], ["guide-fees", "Fees and part payments"],
  ["guide-payment", "Payment stages"], ["guide-overdue", "Overdue bills"],
  ["guide-adjustments", "Reductions and sponsors"], ["guide-issued", "Bills and fee plans"],
] as const;

const guideLinkClass = `${workspaceIdentityLinkClass} inline-flex min-h-11 items-center`;

export function BillingGuide({ schoolId, canViewCollections, canViewSettlements }: {
  schoolId: Id<"schools"> | undefined; canViewCollections: boolean; canViewSettlements: boolean;
}) {
  const context = useQuery(api.functions.billing.getBillingGuideContext, schoolId ? { schoolId } : "skip");
  return <article className="w-full max-w-3xl space-y-4 text-sm leading-relaxed text-ui-fg-muted [&_h2]:[font-family:inherit] [&_h3]:[font-family:inherit]">
    <section aria-labelledby="guide-current-setup" className="space-y-2 rounded-lg bg-ui-surface-subtle px-3 py-2.5 sm:px-4">
      <h2 id="guide-current-setup" className="text-sm font-extrabold text-ui-fg">Current school billing setup</h2>
      {context === undefined ? <p role="status">Checking this school&apos;s payment setup…</p> : <>
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          <div><dt className="text-xs">Payment routing</dt><dd className="font-bold text-ui-fg">{context.routingMode === "mode_b_split" ? "Melo-managed split" : "School-direct"}</dd></div>
          <div><dt className="text-xs">Payment environment</dt><dd className="font-bold text-ui-fg">{context.mode === "live" ? "Live" : "Test"}</dd></div>
        </dl>
        {!context.onlinePaymentsEnabled && <p className="text-xs">Online fee payments are turned off.</p>}
      </>}
    </section>
    <nav aria-label="On this page" className="border-y border-ui-border py-1.5">
      <p className="text-xs font-bold">On this page</p>
      <ul className="grid grid-cols-2 gap-x-3 sm:grid-cols-3 xl:flex xl:flex-wrap xl:gap-x-5">
        {sections.map(([id, title]) => <li key={id}><a href={`#${id}`} className={`${guideLinkClass} py-1 text-xs font-bold`}>{title}</a></li>)}
      </ul>
    </nav>
    <GuideSection section={sections[0]}>
      {context?.routingMode === "mode_a_direct" && <GuideItem title="School-direct">When enabled and set up, online payments go through the school&apos;s Paystack account. The school can also collect fees offline. Paystack handles payouts for its merchant account.</GuideItem>}
      {context?.routingMode === "mode_b_split" && <GuideItem title="Melo-managed split">Paystack splits eligible online payments between the school&apos;s linked payout account and Melo. Check bank payouts separately.</GuideItem>}
      <GuideItem title="Test and Live are separate">Use Test to check your setup. Test payments do not show that the school received real money. Live payments use the school&apos;s live setup.</GuideItem>
    </GuideSection>
    <GuideSection section={sections[1]}>
      {context?.routingMode === "mode_a_direct" && <GuideItem title="School-direct checkout">Melo does not take a share. Check Paystack for the school&apos;s merchant fees and payouts.</GuideItem>}
      {context?.routingMode === "mode_b_split" && <GuideItem title="What reduces the balance?">The quote shows what goes toward school fees and what may be added at checkout. Only the school share reduces the balance. For example, if ₦11,600 goes toward a ₦30,000 bill, ₦18,400 is left once the payment posts.</GuideItem>}
      <GuideItem title="Paying part or all of an invoice">
        {context && !context.partialPaymentsAllowed ? "This school requires the full balance for online payments." : "When part payments are available, the payer can choose an amount or pay the full remaining balance."}
      </GuideItem>
      <p>Check the limits shown at checkout. The first part payment may have a minimum, but that minimum does not apply when paying the full remaining balance.</p>
      <GuideItem title="Melo usage charges">Melo bills the school separately at its contracted per-student rate. Family payments, sponsor allocations and fee reductions do not change that rate.</GuideItem>
    </GuideSection>
    <GuideSection section={sections[2]}>
      <ol className="list-decimal space-y-3 pl-5 marker:font-bold marker:text-ui-fg">
        <li><GuideItem title="Payment verified">The provider confirms the payment reference. If you still need to match it to an invoice, keep the reference and do not ask the family to pay again.</GuideItem></li>
        <li><GuideItem title="Payment posted">Melo records the payment and applies the school share. Check the Payments tab and the updated invoice balance.</GuideItem></li>
        <li><GuideItem title="Bank payout">A confirmed charge or invoice receipt does not prove that the bank received a payout.</GuideItem></li>
      </ol>
      {canViewSettlements && <Link className={guideLinkClass} href="/billing/settlements">View settlement records</Link>}
    </GuideSection>
    <GuideSection section={sections[3]}>
      <p>A bill can be part-paid and overdue. Check the original invoice and its remaining balance. A missing balance is not zero.</p>
      {context?.oldestFirstEnabled && canViewCollections ? <p>If checkout asks you to review older bills, check which invoices the payment will cover before continuing.</p> : context && <p>Oldest-first online checkout is not available here.</p>}
      {canViewCollections && <Link className={guideLinkClass} href="/billing/collections">Open Collections</Link>}
    </GuideSection>
    <GuideSection section={sections[4]}>
      <GuideItem title="Discounts and waivers">These reduce fees owed. They do not record money received. For example, an approved ₦5,000 waiver changes ₦55,000 due to ₦50,000.</GuideItem>
      <GuideItem title="Sponsor payments">A sponsor deposit records money received. If ₦35,000 of a ₦50,000 deposit is applied to invoices, ₦15,000 remains as credit. Credit only reduces a student&apos;s balance once it is applied to an invoice.</GuideItem>
      <p>Staff can review reductions or allocate sponsor credit only where those actions are enabled. Sponsors do not use a separate checkout.</p>
    </GuideSection>
    <GuideSection section={sections[5]}>
      <GuideItem title="Saved transfer details">Changing the school bank account does not update instructions on issued bills or previously downloaded PDFs.</GuideItem>
      <GuideItem title="Archiving a fee plan">Archiving stops new bills from that plan. Existing bills, payments and receipts remain.</GuideItem>
      <GuideItem title="Cancelling a batch">Check the class and term before cancelling unpaid bills in a batch. Bills with posted payments or payments still being checked stay in place. You can still use the same fee plan for future bills.</GuideItem>
      {context && <p>{context.billingEmailEnabled ? "The cancellation review shows how many family emails can be queued. Queued does not mean delivered." : "Billing emails are turned off or paused for this school."}</p>}
    </GuideSection>
  </article>;
}

function GuideSection({ section, children }: { section: (typeof sections)[number]; children: ReactNode }) {
  const [id, title] = section;
  return <section aria-labelledby={id} className="space-y-3 border-b border-ui-border pb-4 last:border-b-0">
    <h2 id={id} tabIndex={-1} className="scroll-mt-4 text-lg font-extrabold text-ui-fg">{title}</h2>
    {children}
  </section>;
}

function GuideItem({ title, children }: { title: string; children: ReactNode }) {
  return <div><h3 className="font-bold text-ui-fg">{title}</h3><p>{children}</p></div>;
}
