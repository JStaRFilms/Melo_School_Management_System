"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { canonicalPermissionKeys } from "@school/shared";
import { useDirtyForm } from "@school/shared/drafts";
import { StatusBadge, WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { Id } from "@school/convex/_generated/dataModel";
import { CapabilityChecklist, PermissionList } from "../components/CapabilityChecklist";
import { PermissionReviewFields } from "./PermissionReview";
import { rbac, roleDescription, type Workspace } from "./permission-workspace";

type RolePreview = { name: string; capabilities: string[]; description?: string; builtInCode?: string };

export function RoleTemplates({ schoolId, branchName, workspace }: { schoolId: Id<"schools">; branchName: string; workspace: Workspace }) {
  const [preview, setPreview] = useState<RolePreview>();
  const [startingRole, setStartingRole] = useState<RolePreview>();
  const [message, setMessage] = useState("");
  if (startingRole) return <TemplateBuilder schoolId={schoolId} branchName={branchName} catalog={workspace.catalog} startingRole={startingRole}
    onClose={() => setStartingRole(undefined)} onSaved={() => { setStartingRole(undefined); setMessage("Branch template created. No staff access changed."); }} />;

  const branchVersions = workspace.branchVersions ?? workspace.templates.filter(template => template.scope === "branch");
  return <section className="space-y-3.5">
    {message && <p role="status" className="rounded-lg border border-ui-border bg-ui-surface p-3 text-sm">{message}</p>}
    <div>
      <h2 className="text-lg font-extrabold">Built-in roles</h2>
      <p className="text-sm text-ui-fg-muted">Preview what each role includes. A branch copy won’t change the original or anyone’s access.</p>
    </div>
    <ul className="grid auto-rows-fr gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
      {workspace.factoryTemplates.map(role => {
        const owner = role.code === "proprietor";
        const description = roleDescription(role.code);
        return <li key={role.code} className="flex min-w-0 flex-col gap-2 rounded-[14px] border border-ui-border bg-ui-surface p-3.5">
          <div className="flex flex-wrap items-start justify-between gap-1.5">
            <h3 className="text-sm font-extrabold">{role.name}</h3>
            {owner && <StatusBadge label="Ownership" className="px-1.5 py-0 text-[10px] leading-4" />}
          </div>
          {description && <p className="text-xs leading-relaxed text-ui-fg-muted">{description}</p>}
          <div className="mt-auto">
            <button type="button" className="flex min-h-11 items-center gap-1 rounded-sm text-xs font-extrabold text-ui-accent-fg hover:underline focus-visible:outline focus-visible:outline-ui-accent-fg" aria-haspopup="dialog"
              onClick={() => setPreview({ name: role.name, capabilities: role.capabilities, description, builtInCode: role.code })}>
              <ChevronRight className="size-3" aria-hidden="true" /> Preview permissions<span className="sr-only"> for {role.name}</span>
            </button>
          </div>
        </li>;
      })}
    </ul>
    <WorkspacePanel title="Branch versions" description="Templates saved for this branch, separate from the built-in roles." compact>
      {!branchVersions.length ? <p className="px-4 pb-4 pt-2 text-sm text-ui-fg-muted">No branch versions yet.</p> :
        <ul className="mt-2 border-t border-ui-border px-3.5">
          {branchVersions.map(role => <li key={role._id} className="flex flex-wrap items-center justify-between gap-x-3 border-b border-ui-border py-2 last:border-b-0">
            <div className="min-w-0"><h3 className="break-words text-sm font-extrabold">{role.name}</h3>
              <p className="text-xs text-ui-fg-muted">{workspace.templates.some(template => template._id === role._id) ? "Available in Staff access" : "Not available to assign under this branch’s current settings"}</p>
            </div>
            <button type="button" aria-haspopup="dialog" className={workspaceControlClass} onClick={() => setPreview({ name: role.name, capabilities: role.capabilities })}>Preview permissions<span className="sr-only"> for {role.name}</span></button>
          </li>)}
        </ul>}
    </WorkspacePanel>
    {preview && <WorkspaceDialog title={preview.name} description={preview.description} placement="right" scrollBody dismissOnBackdrop onClose={() => setPreview(undefined)}>
      {preview.builtInCode === "proprietor" && <p className="mb-2 text-sm text-ui-fg-muted">This role comes with ownership. It cannot be assigned or copied here.</p>}
      <p className="text-sm font-extrabold">{canonicalPermissionKeys(preview.capabilities).length} permissions</p>
      {workspace.canConfigureTemplates && preview.builtInCode && preview.builtInCode !== "proprietor" && <button type="button" className={`${workspacePrimaryClass} my-3`} onClick={() => {
        setPreview(undefined); setMessage(""); setStartingRole(preview);
      }}>Customize for this branch</button>}
      <PermissionList permissions={preview.capabilities} />
    </WorkspaceDialog>}
  </section>;
}

function TemplateBuilder({ schoolId, branchName, catalog, startingRole, onClose, onSaved }: {
  schoolId: Id<"schools">;
  branchName: string;
  catalog: string[];
  startingRole: RolePreview;
  onClose: () => void;
  onSaved: () => void;
}) {
  const defaultName = `${startingRole.name} (branch version)`;
  const defaultPermissions = canonicalPermissionKeys(startingRole.capabilities);
  const [name, setName] = useState(defaultName);
  const [permissions, setPermissions] = useState(defaultPermissions);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const create = useMutation(rbac.createRoleTemplateVersion);
  const changed = defaultPermissions.length !== permissions.length || defaultPermissions.some(key => !permissions.includes(key));
  const requestDeparture = useDirtyForm({ name: "Branch role template", isDirty: changed || name !== defaultName || !!reason || pending, discard: () => {
    if (pending) throw new Error("Wait for the template save to finish.");
    onClose();
  } });
  const canSave = !pending && !!name.trim() && reason.trim().length >= 8 && confirmed;

  return <section className="space-y-3">
    <button type="button" className={workspaceControlClass} disabled={pending} onClick={async () => {
      if (await requestDeparture({ kind: "close" })) onClose();
    }}><ArrowLeft className="size-4" aria-hidden="true" /> Back to role templates</button>
    <form className="space-y-3" onSubmit={async event => {
      event.preventDefault();
      if (!canSave) return;
      setPending(true); setError("");
      try {
        await create({ schoolId, name: name.trim(), capabilities: permissions, reason: reason.trim() });
        onSaved();
      } catch {
        setError("Couldn’t confirm the save. Check Branch versions before trying again.");
      } finally { setPending(false); setConfirmed(false); }
    }}>
      <WorkspacePanel title="Customize a role for this branch" description={`${branchName} · Based on ${startingRole.name}`} compact>
        <label className="block max-w-lg space-y-1 px-3.5 pb-3.5 pt-2 text-xs font-extrabold">
          Template name
          <input className={workspaceInputClass} required maxLength={100} disabled={pending} value={name} onChange={event => {
            setName(event.target.value); setConfirmed(false);
          }} />
        </label>
      </WorkspacePanel>
      <WorkspacePanel title="Permissions in this template" compact>
        <div className="border-t border-ui-border p-3.5"><CapabilityChecklist catalog={catalog} selected={permissions} disabled={pending} legend="Permissions in this template"
          onChange={keys => { setPermissions(keys); setConfirmed(false); }} /></div>
      </WorkspacePanel>
      <WorkspacePanel title="Review new template" compact>
        <div className="space-y-2 border-t border-ui-border p-3.5">
          <p className="text-sm">{permissions.length} permissions selected. Creating this template won’t change anyone’s access.</p>
          <PermissionReviewFields reason={reason} onReason={value => { setReason(value); setConfirmed(false); }} confirmed={confirmed} onConfirm={setConfirmed}
            confirmLabel="I reviewed the permissions in this branch template." disabled={pending} />
          {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={!canSave} className={workspacePrimaryClass}>{pending ? "Saving…" : "Create branch template"}</button>
            <button type="button" disabled={pending} className={workspaceControlClass} onClick={onClose}>Discard draft</button>
          </div>
        </div>
      </WorkspacePanel>
    </form>
  </section>;
}
