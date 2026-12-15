"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { ConnectionIndicator, StandaloneRoleWorkspace } from "@school/ui";
import { deriveSchoolTheme, getWorkspaceCapabilityDenial, getWorkspaceModuleDenial, MELO_BRAND_PALETTE } from "@school/shared";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { isConvexConfigured } from "@/convex-runtime";
import { gateDeviceId, purgeGateStorage } from "@/gate-store";
import { GateAttendance } from "./GateAttendance";
import { useGateOnline } from "./useGateAttendance";

export default function GatePage() {
  if (!isConvexConfigured()) return <StandaloneRoleWorkspace name="Gate"><p>Gate attendance is unavailable.</p></StandaloneRoleWorkspace>;
  return <AuthorizedGate />;
}

function AuthorizedGate() {
  const { isAuthenticated, isLoading, authSessionId, workspaceAccess, signOut } = useAuth();
  const denied = getWorkspaceCapabilityDenial("gate", "/gate", workspaceAccess);
  const access = workspaceAccess?.state === "ready" ? workspaceAccess : undefined;
  const schoolId = !denied && isAuthenticated && !isLoading && authSessionId && access?.authSessionId === authSessionId
    ? access.branch.schoolId as Id<"schools"> : undefined;
  const branding = useQuery(api.functions.academic.schoolBranding.getCurrentSchoolBranding, schoolId ? { schoolId } : "skip");
  const active = branding?.schoolId === schoolId && branding?.status === "active" &&
    !getWorkspaceModuleDenial("gate", "/gate", branding?.features);
  const [deviceId, setDeviceId] = useState<string>();
  const [deviceError, setDeviceError] = useState(false);
  const online = useGateOnline();

  useEffect(() => {
    if (!schoolId || !active) return;
    try { setDeviceId(gateDeviceId()); } catch { setDeviceError(true); }
  }, [active, schoolId]);

  useEffect(() => {
    if (schoolId && branding !== undefined && !active) void purgeGateStorage().catch(() => undefined);
  }, [active, branding, schoolId]);

  // In the Gate API a branch is its own school record.
  const scope = useMemo(() => schoolId && authSessionId && deviceId
    ? { schoolId, branchId: schoolId, sessionId: authSessionId, deviceId } : null,
  [schoolId, authSessionId, deviceId]);

  return <StandaloneRoleWorkspace name={access?.branch.name ?? "Gate"} schoolName={active ? branding?.name : undefined}
    connectionStatus={active && <ConnectionIndicator connected={online} />}
    theme={mode => ({ ...deriveSchoolTheme(
      branding?.theme?.primaryColor ?? MELO_BRAND_PALETTE.pine,
      branding?.theme?.accentColor ?? MELO_BRAND_PALETTE.lime,
      mode,
    ) }) as CSSProperties} signOut={isAuthenticated && !isLoading ? signOut : undefined}>
    {isLoading || (schoolId && branding === undefined) ? <p role="status">Checking Gate access…</p>
      : !isAuthenticated ? <Link className="inline-flex min-h-11 items-center text-ui-accent-fg underline" href="/sign-in?callbackUrl=%2Fgate">Sign in to Gate</Link>
      : !schoolId || !active ? <p role="alert">You don’t have access to Gate attendance at this school.</p>
      : deviceError ? <p role="alert">Gate storage is unavailable. Allow browser storage and reload this page.</p>
      : scope ? <GateAttendance key={JSON.stringify(scope)} scope={scope} online={online}
        canReveal={access?.effectiveCapabilities.includes("gate.reveal_contact") === true} />
      : <p role="status">Opening Gate attendance…</p>}
  </StandaloneRoleWorkspace>;
}
