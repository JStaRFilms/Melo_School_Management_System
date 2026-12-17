"use client";
import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { MeloBalanceStatement } from "./MeloBalanceStatement";
import { SubscriptionRecords } from "./SubscriptionRecords";

export default function SubscriptionPage() {
  const { session, workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const schoolName = workspaceAccess?.state === "ready" ? workspaceAccess.branch.name : "";
  const allowed = useQuery(api.functions.academic.rbac.hasViewerCapability,
    schoolId ? { schoolId, capability: "finance.reports.view" } : "skip");
  const canCheckCheckout = workspaceAccess?.state === "ready" && workspaceAccess.compatibility.legacyDefaultSchoolId === schoolId && allowed === true;
  const viewer = useQuery(api.functions.auth.getViewerContext,
    canCheckCheckout ? { capability: "finance.reports.view" } : "skip");
  const canViewSettlements = workspaceAccess?.state === "ready" &&
    workspaceAccess.effectiveCapabilities.includes("finance.settlements.view");

  if (allowed === false) return <p role="alert">Subscription access denied.</p>;
  if (!schoolId || allowed !== true) return <p role="status">Checking subscription access…</p>;
  const accountId = session?.user.id;
  const checkoutViewer = accountId && viewer?.authUserId === accountId && viewer.schoolId === schoolId && viewer.isSchoolAdmin ? viewer.appUserId : null;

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
        checkoutViewer={canCheckCheckout && viewer === undefined ? undefined : checkoutViewer} />
      <SubscriptionRecords key={`${schoolId}:${session?.session.id ?? "signed-out"}:${accountId ?? "none"}`} schoolId={schoolId} />
    </main>
  );
}
