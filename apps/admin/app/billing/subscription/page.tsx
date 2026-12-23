"use client";
import Link from "next/link";
import type { Id } from "@school/convex/_generated/dataModel";
import { hasEffectiveCapability } from "@school/shared";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { MeloBalanceStatement } from "./MeloBalanceStatement";
import { SubscriptionRecords } from "./SubscriptionRecords";

export default function SubscriptionPage() {
  const { session, workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const schoolName = workspaceAccess?.state === "ready" ? workspaceAccess.branch.name : "";
  const allowed = workspaceAccess?.state === "ready"
    ? hasEffectiveCapability(workspaceAccess, "finance.reports.view") : undefined;
  const canCheckCheckout = workspaceAccess?.state === "ready" && workspaceAccess.compatibility.legacyDefaultSchoolId === schoolId && allowed === true;
  const canViewSettlements = hasEffectiveCapability(workspaceAccess, "finance.settlements.view");

  if (allowed === false) return <p role="alert">Subscription access denied.</p>;
  if (!schoolId || allowed !== true) return <p role="status">Checking subscription access…</p>;
  const accountId = session?.user.id;
  const checkoutViewer =
    canCheckCheckout &&
    accountId &&
    workspaceAccess?.state === "ready" &&
    workspaceAccess.compatibility.mode !== "platform" &&
    workspaceAccess.compatibility.legacyIsSchoolAdmin &&
    workspaceAccess.compatibility.legacyUserId
      ? (workspaceAccess.compatibility.legacyUserId as Id<"users">)
      : null;

  return (
    <main className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Finance / Billing & Invoices" title="Melo subscription"
        description="The school’s balance to Melo, separate from fees families owe." />
      <nav className="flex flex-wrap gap-2" aria-label="Related billing pages">
        <Link href="/billing#overview" className={workspaceControlClass}>Back to Billing</Link>
        {canViewSettlements && <Link href="/billing/settlements" className={workspaceControlClass}>Collection settlements</Link>}
      </nav>
      <MeloBalanceStatement key={`${schoolId}:${session?.session.id ?? "signed-out"}:${accountId ?? "none"}:${checkoutViewer ?? "statement"}`}
        schoolId={schoolId} schoolName={schoolName}
        checkoutViewer={checkoutViewer} />
      <SubscriptionRecords key={`${schoolId}:${session?.session.id ?? "signed-out"}:${accountId ?? "none"}`} schoolId={schoolId} />
    </main>
  );
}
