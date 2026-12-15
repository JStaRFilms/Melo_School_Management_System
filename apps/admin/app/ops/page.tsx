"use client";

import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { useConvexConnectionState, useQuery } from "convex/react";
import { ConnectionIndicator, PageHeader, StandaloneRoleWorkspace, WorkspacePriority, workspacePrimaryClass } from "@school/ui";
import { deriveSchoolTheme, getWorkspaceCapabilityDenial, getWorkspaceModuleDenial, MELO_BRAND_PALETTE } from "@school/shared";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { isConvexConfigured } from "@/convex-runtime";
import { PurchaseList } from "../_ops-finance/PurchaseList";
import { LogPurchase } from "./LogPurchase";

export default function OpsPage() {
  if (!isConvexConfigured()) return <StandaloneRoleWorkspace name="Purchases"><p>Purchases are unavailable.</p></StandaloneRoleWorkspace>;
  return <AuthorizedOps />;
}

function AuthorizedOps() {
  const { isWebSocketConnected } = useConvexConnectionState();
  const { isAuthenticated, isLoading, authSessionId, workspaceAccess, signOut } = useAuth();
  const denied = getWorkspaceCapabilityDenial("ops", "/ops", workspaceAccess);
  const access = workspaceAccess?.state === "ready" ? workspaceAccess : undefined;
  const schoolId = !denied && isAuthenticated && !isLoading && authSessionId && access?.authSessionId === authSessionId
    ? access.branch.schoolId as Id<"schools"> : undefined;
  const branding = useQuery(api.functions.academic.schoolBranding.getCurrentSchoolBranding, schoolId ? { schoolId } : "skip");
  const active = branding?.schoolId === schoolId && branding?.status === "active" &&
    !getWorkspaceModuleDenial("ops", "/ops", branding.features);

  return <StandaloneRoleWorkspace name={access?.branch.name ?? "Purchases"} schoolName={active ? branding.name : undefined}
    connectionStatus={active && <ConnectionIndicator connected={isWebSocketConnected} />}
    theme={mode => ({ ...deriveSchoolTheme(
      branding?.theme?.primaryColor ?? MELO_BRAND_PALETTE.pine,
      branding?.theme?.accentColor ?? MELO_BRAND_PALETTE.lime,
      mode,
    ) }) as CSSProperties} signOut={isAuthenticated && !isLoading ? signOut : undefined}>
    {isLoading || (schoolId && branding === undefined) ? <p role="status">Checking purchase access…</p>
      : !isAuthenticated ? <Link className="inline-flex min-h-11 items-center text-ui-accent-fg underline" href="/sign-in?callbackUrl=%2Fops">Sign in to purchases</Link>
      : !schoolId || !active ? <p role="alert">You don’t have access to purchases at this school.</p>
      : <PurchaseLog key={`${authSessionId}:${schoolId}`} schoolId={schoolId} />}
  </StandaloneRoleWorkspace>;
}

function PurchaseLog({ schoolId }: { schoolId: Id<"schools"> }) {
  const [logging, setLogging] = useState(false);
  return <div className="grid min-w-0 gap-3">
    <PageHeader tone="first-bell" eyebrow="Purchases" title="Purchase log" />
    <WorkspacePriority compact title="Record what was bought" description="Check the supplier, prices and receipt reference before submitting."
      action={<button type="button" aria-haspopup="dialog" className={workspacePrimaryClass} onClick={() => setLogging(true)}>Log purchase</button>} />
    <PurchaseList schoolId={schoolId} />
    {logging && <LogPurchase schoolId={schoolId} onClose={() => setLogging(false)} />}
  </div>;
}
