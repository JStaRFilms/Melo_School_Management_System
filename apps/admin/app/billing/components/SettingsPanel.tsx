import Link from "next/link";
import type { FormEvent } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import type { BillingSettingsDraft, PaystackProviderOverview, PaystackGatewayConfigDraft } from "../types";
import { paymentGatewayStatusLabel, formatDateTime } from "../utils";

interface SettingsPanelProps {
  canEditInvoiceDefaults: boolean;
  settingsDraft: BillingSettingsDraft;
  onSettingsChange: (settings: BillingSettingsDraft) => void;
  onSaveSettings: (e: FormEvent<HTMLFormElement>) => void;
  gatewayOverview: PaystackProviderOverview | null;
  gatewayConfigDraft: PaystackGatewayConfigDraft;
  onGatewayConfigChange: (config: PaystackGatewayConfigDraft) => void;
  onSaveGatewayConfig: () => void;
  onValidateGatewayConfig: () => void;
  selectedGatewayMode: "test" | "live";
  setSelectedGatewayMode: (mode: "test" | "live") => void;
  schoolSlug: string;
  canManageBankAccounts: boolean;
  canViewSettlements: boolean;
}
const label = "grid gap-1 text-xs font-extrabold";

export function SettingsPanel({ canEditInvoiceDefaults, settingsDraft, onSettingsChange, onSaveSettings, gatewayOverview, gatewayConfigDraft,
  onGatewayConfigChange, onSaveGatewayConfig, onValidateGatewayConfig, selectedGatewayMode, setSelectedGatewayMode,
  schoolSlug, canManageBankAccounts, canViewSettlements,
}: SettingsPanelProps) {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;
  const commercialRouting = useQuery(
    api.functions.academic.splitBilling.getSchoolCommercialRouting,
    schoolId ? { schoolId } : "skip",
  );
  const modeState = gatewayOverview?.modes[selectedGatewayMode];
  const isModeBSplit = commercialRouting?.routingMode === "mode_b_split";
  const activeSubaccount =
    selectedGatewayMode === "live"
      ? commercialRouting?.liveSubaccountCode
      : commercialRouting?.testSubaccountCode;

  return <div className="grid items-start gap-3 min-[860px]:grid-cols-[1.5fr_1fr]">
    {canEditInvoiceDefaults && <WorkspacePanel compact title="Invoice defaults">
      <form className="grid gap-3 border-t border-ui-border p-3.5" onSubmit={onSaveSettings}>
        <div className="grid grid-cols-2 gap-2.5">
          <label className={label}>Invoice prefix<input className={workspaceInputClass} value={settingsDraft.invoicePrefix} placeholder={schoolSlug.toUpperCase()} onChange={event => onSettingsChange({ ...settingsDraft, invoicePrefix: event.target.value })} /></label>
          <label className={label}>Default currency<input className={workspaceInputClass} value={settingsDraft.defaultCurrency} placeholder="NGN" onChange={event => onSettingsChange({ ...settingsDraft, defaultCurrency: event.target.value })} /></label>
          <label className={label}>Default due days<input className={workspaceInputClass} type="number" value={settingsDraft.defaultDueDays} onChange={event => onSettingsChange({ ...settingsDraft, defaultDueDays: event.target.value })} /></label>
          <label className={label}>Payment mode<select className={workspaceInputClass} value={settingsDraft.paymentProviderMode} onChange={event => {
            const mode = event.target.value === "live" ? "live" : "test";
            onSettingsChange({ ...settingsDraft, paymentProviderMode: mode });
            setSelectedGatewayMode(mode);
          }}><option value="test">Test mode</option><option value="live">Live mode</option></select></label>
        </div>
        <div className="rounded-lg border border-ui-border bg-ui-surface-subtle px-2.5">
          <label className="flex min-h-11 items-center gap-2 text-xs font-bold"><input className="size-4 accent-ui-accent" type="checkbox" checked={settingsDraft.allowManualPayments} onChange={event => onSettingsChange({ ...settingsDraft, allowManualPayments: event.target.checked })} />Allow manual cash or bank-transfer receipts</label>
          <label className="flex min-h-11 items-center gap-2 text-xs font-bold"><input className="size-4 accent-ui-accent" type="checkbox" checked={settingsDraft.allowOnlinePayments} onChange={event => onSettingsChange({ ...settingsDraft, allowOnlinePayments: event.target.checked })} />Enable online payment links</label>
        </div>
        <button type="submit" className={`${workspacePrimaryClass} justify-self-start`}>Save billing settings</button>
      </form>
    </WorkspacePanel>}
    <WorkspacePanel compact title="Payment setup">
      <div className="divide-y divide-ui-border border-t border-ui-border px-3.5 text-xs">
        {canManageBankAccounts && <div className="flex items-center justify-between gap-2 py-2"><div><p className="font-extrabold">Bank accounts</p><p className="text-ui-fg-muted">Manage school accounts and Paystack split payouts.</p></div><Link className={`${workspaceControlClass} shrink-0`} href="/billing/bank-accounts">Bank accounts</Link></div>}
        {canViewSettlements && <div className="flex items-center justify-between gap-2 py-2"><div><p className="font-extrabold">Settlement records</p><p className="text-ui-fg-muted">Read recent bank settlement records.</p></div><Link className={`${workspaceControlClass} shrink-0`} href="/billing/settlements">Open settlements</Link></div>}
        {canManageBankAccounts && modeState && (isModeBSplit ? (
          <div className="grid gap-2 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-extrabold">Melo managed payout routing</p>
              <StatusBadge
                label={activeSubaccount ? `Payout linked (${selectedGatewayMode})` : `Bank not linked (${selectedGatewayMode})`}
                tone={activeSubaccount ? "success" : "warning"}
              />
            </div>
            <p className="text-ui-fg-muted">
              Parent online payments route through Melo&apos;s Paystack split directly to your linked school bank account. No Paystack API keys are needed.
            </p>
            <dl className="grid grid-cols-2 gap-2 rounded-lg border border-ui-border bg-ui-surface-subtle p-2.5">
              <div>
                <dt className="text-[10px] font-bold uppercase text-ui-fg-muted">Subaccount ({selectedGatewayMode})</dt>
                <dd className="mt-0.5 font-mono font-bold">{activeSubaccount ?? "Not linked"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase text-ui-fg-muted">Cadence &amp; partials</dt>
                <dd className="mt-0.5 font-bold capitalize">
                  {commercialRouting?.billingCadence ?? "termly"} · {commercialRouting?.allowPartialPayments ? "Partials on" : "Full only"}
                </dd>
              </div>
            </dl>
          </div>
        ) : (
          <details>
            <summary className="min-h-11 cursor-pointer py-3.5 font-extrabold text-ui-accent-fg">Paystack merchant settings</summary>
            <div className="grid gap-2 pb-3.5">
              <div className="flex flex-wrap items-center justify-between gap-1"><span className="text-ui-fg-muted">{selectedGatewayMode === "live" ? "Live mode" : "Test mode"}</span><StatusBadge label={paymentGatewayStatusLabel(modeState.status)} tone={modeState.readyForPayments ? "success" : "neutral"} /></div>
              <label className={label}>Public key<input className={workspaceInputClass} value={gatewayConfigDraft.publicKey} placeholder={modeState.publicKeyMasked ?? "pk_..."} onChange={event => onGatewayConfigChange({ ...gatewayConfigDraft, publicKey: event.target.value })} /></label>
              <label className={label}>Secret key<input className={workspaceInputClass} type="password" autoComplete="off" value={gatewayConfigDraft.secretKey} onChange={event => onGatewayConfigChange({ ...gatewayConfigDraft, secretKey: event.target.value })} /></label>
              <div className="flex flex-wrap gap-2"><button type="button" className={workspaceControlClass} onClick={onSaveGatewayConfig}>Update credentials</button><button type="button" className={workspacePrimaryClass} onClick={onValidateGatewayConfig}>Verify connection</button></div>
              <p className="text-ui-fg-muted">Last verified: {modeState.lastValidatedAt ? formatDateTime(modeState.lastValidatedAt) : "Never"}</p>
              {modeState.lastValidationMessage && <p className="text-ui-fg-muted">{modeState.lastValidationMessage}</p>}
            </div>
          </details>
        ))}
      </div>
    </WorkspacePanel>
  </div>;
}
