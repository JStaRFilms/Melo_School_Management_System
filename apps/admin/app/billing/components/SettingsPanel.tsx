import Link from "next/link";
import type { FormEvent } from "react";
import { StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { BillingSettingsDraft, PaystackProviderOverview, PaystackGatewayConfigDraft } from "../types";
import { paymentGatewayStatusLabel, formatDateTime } from "../utils";

interface SettingsPanelProps {
  settingsDraft: BillingSettingsDraft;
  onSettingsChange: (settings: BillingSettingsDraft) => void;
  onSaveSettings: (e: FormEvent<HTMLFormElement>) => void;
  gatewayOverview: PaystackProviderOverview;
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

export function SettingsPanel({ settingsDraft, onSettingsChange, onSaveSettings, gatewayOverview, gatewayConfigDraft,
  onGatewayConfigChange, onSaveGatewayConfig, onValidateGatewayConfig, selectedGatewayMode, setSelectedGatewayMode,
  schoolSlug, canManageBankAccounts, canViewSettlements,
}: SettingsPanelProps) {
  const modeState = gatewayOverview.modes[selectedGatewayMode];
  return <div className="grid items-start gap-3 min-[860px]:grid-cols-[1.5fr_1fr]">
    <WorkspacePanel compact title="Invoice defaults">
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
    </WorkspacePanel>
    <WorkspacePanel compact title="Payment setup">
      <div className="divide-y divide-ui-border border-t border-ui-border px-3.5 text-xs">
        {canManageBankAccounts && <div className="flex items-center justify-between gap-2 py-2"><div><p className="font-extrabold">Bank accounts</p><p className="text-ui-fg-muted">Manage the accounts shown on invoices.</p></div><Link className={`${workspaceControlClass} shrink-0`} href="/billing/bank-accounts">Bank accounts</Link></div>}
        {canViewSettlements && <div className="flex items-center justify-between gap-2 py-2"><div><p className="font-extrabold">Settlement records</p><p className="text-ui-fg-muted">Read recent bank settlement records.</p></div><Link className={`${workspaceControlClass} shrink-0`} href="/billing/settlements">Open settlements</Link></div>}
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
      </div>
    </WorkspacePanel>
  </div>;
}
