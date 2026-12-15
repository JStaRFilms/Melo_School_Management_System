"use client";

import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { BankAccountsPanel } from "../components/BankAccountsPanel";

export default function BankAccountsPage() {
  const { workspaceAccess } = useAuth();
  const canViewBilling = workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities.includes("finance.reports.view");
  const canViewSettings = canViewBilling && workspaceAccess.effectiveCapabilities.includes("finance.bank_details.manage");
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow={<>Finance <ChevronRight className="size-3" aria-hidden="true" /> Bank accounts</>}
      title="Bank accounts" description="Manage the accounts shown on school fee invoices." />
    {canViewBilling && <div><Link href={canViewSettings ? "/billing#settings" : "/billing"} className={workspaceControlClass}><ArrowLeft className="size-3.5" aria-hidden="true" />{canViewSettings ? "Billing settings" : "Billing & Invoices"}</Link></div>}
    <BankAccountsPanel key={workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId : undefined} />
  </div>;
}
