"use client";

import { canonicalPermissionKeys } from "@school/shared";
import { WorkspacePanel, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { PermissionList } from "../components/CapabilityChecklist";
import { isStartingRoleSelected, roleDescription, type Configuration, type PermissionDraft, type StartingRole } from "./permission-workspace";

export function StartingRoles({ draft, startingIds, roles, allowed, disabled, onChange }: {
  draft: PermissionDraft;
  startingIds: Configuration["roleTemplateIds"];
  roles: StartingRole[];
  allowed: string[] | null;
  disabled: boolean;
  onChange: (values: Partial<PermissionDraft>) => void;
}) {
  const assigned = roles.filter(role => role._id !== undefined && startingIds.includes(role._id));
  const other = roles.filter(role => !assigned.includes(role));
  const unavailable = draft.roleTemplateIds.filter(id => !roles.some(role => role._id === id));

  function card(role: StartingRole) {
    const selected = isStartingRoleSelected(role, draft);
    const outsideLimit = allowed !== null && canonicalPermissionKeys(role.capabilities).some(key => key === "staff.permissions.manage" || !allowed.includes(key));
    const description = role.scope === "global" ? roleDescription(role.code) : undefined;
    return <div key={role.factoryCode ?? role._id} className="rounded-lg border border-ui-border px-2.5">
      <label className="flex min-h-11 items-center gap-2 py-2 text-sm">
        <input type="checkbox" checked={selected} disabled={outsideLimit && !selected} className="size-4 shrink-0 accent-ui-accent-fg"
          onChange={event => {
            if (!event.target.checked) onChange({
              roleTemplateIds: draft.roleTemplateIds.filter(id => id !== role._id),
              factoryRoleCodes: draft.factoryRoleCodes?.filter(code => code !== role.factoryCode),
            });
            else if (role._id !== undefined) onChange({ roleTemplateIds: [...draft.roleTemplateIds, role._id] });
            else onChange({ factoryRoleCodes: [...(draft.factoryRoleCodes ?? []), role.factoryCode] });
          }} />
        <span className="min-w-0 break-words"><span className="block font-extrabold">{role.name}</span>
          <span className="block text-xs text-ui-fg-muted">{outsideLimit && !selected ? "You can’t assign all permissions in this role." : description ?? (role.scope === "group" ? "School group template" : role.scope === "branch" ? "Branch template" : "School role")}</span>
        </span>
      </label>
      <details className="border-t border-ui-border">
        <summary className="min-h-10 cursor-pointer py-2 text-xs font-bold text-ui-accent-fg">See what’s included</summary>
        <PermissionList permissions={role.capabilities} />
      </details>
    </div>;
  }
  return <WorkspacePanel title="1. Starting roles" compact description="Choose the roles that match this person’s work.">
    <fieldset disabled={disabled} className="mt-2 min-w-0 space-y-3 border-t border-ui-border p-3.5">
      <legend className="sr-only">Job title and starting roles</legend>
      <label className="block max-w-lg space-y-1 text-xs font-extrabold">
        Job title
        <input className={workspaceInputClass} maxLength={100} value={draft.displayTitle} aria-describedby="job-title-hint"
          onChange={event => onChange({ displayTitle: event.target.value })} />
        <span id="job-title-hint" className="block font-normal text-ui-fg-muted">Shown on staff lists. It doesn’t change what they can access.</span>
      </label>
      {assigned.length > 0 && <div className="grid gap-2">{assigned.map(card)}</div>}
      {!roles.length && <p className="text-sm text-ui-fg-muted">There are no roles available to assign in this branch.</p>}
      {unavailable.length > 0 && <div className="space-y-2 text-sm text-ui-fg-muted">
        <p>Some assigned roles are no longer available in this branch. Their access is still in place. To save any changes, remove those roles from this draft and review what will change.</p>
        <button type="button" className={workspaceControlClass} onClick={() => onChange({ roleTemplateIds: draft.roleTemplateIds.filter(id => !unavailable.includes(id)) })}>Remove unavailable roles from draft</button>
      </div>}
      {other.length > 0 && <details open={assigned.length === 0}>
        <summary className="min-h-10 cursor-pointer py-2 text-xs font-extrabold text-ui-accent-fg">See other roles and branch templates</summary>
        <div className="space-y-2">{other.map(card)}</div>
      </details>}
    </fieldset>
  </WorkspacePanel>;
}
