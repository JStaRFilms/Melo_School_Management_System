"use client";

import Link from "next/link";
import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { hasEffectiveCapability } from "@school/shared";
import { getErrorMessage } from "@school/shared/toast";
import { CapabilityChecklist } from "../components/CapabilityChecklist";

const rbac = api.functions.academic.rbac;
const input = workspaceInputClass;
const button = workspacePrimaryClass;
type Workspace = FunctionReturnType<typeof rbac.getPermissionWorkspace>;
type Configuration = FunctionReturnType<
  typeof rbac.getMemberPermissionConfiguration
>;

export default function PermissionsPage() {
  const { workspaceAccess } = useAuth();
  // U1a's ready summary contains a server-validated schools ID; no local branch activation.
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;

  const allowed = useQuery(
    rbac.hasViewerCapability,
    schoolId ? { schoolId, capability: "staff.permissions.manage" } : "skip",
  );
  return (
    <main className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Operations / Permissions" title="Staff permissions" description="Choose a staff member, review their access and preview changes before saving. Job titles do not grant access." />
      <nav aria-label="Related pages" className="flex flex-wrap gap-2">
        {hasEffectiveCapability(workspaceAccess, "staff.list.view") && (
          <Link href="/admin" className={workspaceControlClass}>
            Administration
          </Link>
        )}
        {hasEffectiveCapability(workspaceAccess, "audit.group.view") && (
          <Link href="/admin/group" className={workspaceControlClass}>
            School group
          </Link>
        )}
        {(hasEffectiveCapability(workspaceAccess, "audit.branch.view") ||
          hasEffectiveCapability(workspaceAccess, "audit.view")) && (
          <Link href="/admin/audit" className={workspaceControlClass}>
            Audit
          </Link>
        )}
      </nav>
      {allowed === undefined ? (
        <p role="status">Checking permission-management access…</p>
      ) : !allowed ? (
        <section role="alert" className="rounded-xl border border-ui-border bg-ui-surface p-5">
          <h2 className="font-semibold">Permission denied</h2>
          <p className="mt-2 text-sm">
            The proprietor must explicitly delegate permission management and a
            management ceiling. An administrator title alone is not sufficient.
          </p>
        </section>
      ) : (
        schoolId && <Suspense fallback={<p role="status">Loading staff permissions…</p>}>
          <PermissionWorkspaceLink schoolId={schoolId} />
        </Suspense>
      )}
    </main>
  );
}

function PermissionWorkspaceLink({ schoolId }: { schoolId: Id<"schools"> }) {
  const requestedId = useSearchParams().get("membershipId");
  return <PermissionWorkspace key={`${schoolId}:${requestedId ?? ""}`} schoolId={schoolId} requestedId={requestedId} />;
}

function PermissionWorkspace({ schoolId, requestedId }: { schoolId: Id<"schools">; requestedId: string | null }) {
  const workspace = useQuery(rbac.getPermissionWorkspace, { schoolId });
  const [selection, setSelection] = useState<string | null>(requestedId);
  const member = workspace?.members.find(m => m.membershipId === selection);
  const memberId = member?.membershipId;
  const [tab, setTab] = useState<"members" | "templates">("members");
  const config = useQuery(
    rbac.getMemberPermissionConfiguration,
    memberId ? { schoolId, membershipId: memberId } : "skip",
  );
  if (!workspace) return <p role="status">Loading members and templates…</p>;
  return (
    <>
      <div className="flex flex-wrap gap-2" aria-label="Permission sections">
        <button
          className={
            tab === "members" ? button : workspaceControlClass
          }
          aria-pressed={tab === "members"}
          onClick={() => setTab("members")}
        >
          Member access
        </button>
        <button
          className={
            tab === "templates" ? button : workspaceControlClass
          }
          aria-pressed={tab === "templates"}
          onClick={() => setTab("templates")}
        >
          Template library
        </button>
      </div>
      {tab === "members" ? (
        <div className="grid items-start gap-3.5 lg:grid-cols-[minmax(14rem,1fr)_minmax(0,2fr)]">
          <WorkspacePanel title="Staff members" compact>
          <div className="space-y-3 border-t border-ui-border p-3.5">
          <label className="block space-y-1 text-sm font-semibold">
            Staff member
            <select
              className={input}
              value={memberId ?? ""}
              onChange={event => setSelection(event.target.value || null)}
            >
              <option value="">Select a staff member</option>
              {workspace.members.map((m) => (
                <option key={m.membershipId} value={m.membershipId}>
                  {m.name}
                  {m.displayTitle ? ` — ${m.displayTitle}` : ""}
                  {m.isSelf ? " (you · read only)" : ""}
                </option>
              ))}
            </select>
          </label>
          {selection && !member && <p role="status" className="text-sm text-ui-fg-muted">That staff member isn’t available in this branch.</p>}
          {workspace.members.length === 0 && (
            <p className="rounded-xl border border-ui-border bg-ui-surface p-5 text-sm">
              No canonical active members. Identity reconciliation is a separate
              reviewed process; no roles will be seeded automatically.
            </p>
          )}
          </div>
          </WorkspacePanel>
          {member &&
            (!config ? (
              <p role="status">Loading access configuration…</p>
            ) : (
              <MemberEditor
                key={`${memberId}`}
                schoolId={schoolId}
                memberId={member.membershipId}
                name={member.name}
                workspace={workspace}
                initial={config}
                currentRevision={config.revision}
              />
            ))}
        </div>
      ) : (
        <TemplateLibrary schoolId={schoolId} workspace={workspace} />
      )}
    </>
  );
}

function MemberEditor({
  schoolId,
  memberId,
  name,
  workspace,
  initial,
  currentRevision,
}: {
  schoolId: Id<"schools">;
  memberId: Id<"branchMemberships">;
  name: string;
  workspace: Workspace;
  initial: Configuration;
  currentRevision: number;
}) {
  const [draft, setDraft] = useState(initial);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState(false);
  const save = useMutation(rbac.saveMemberPermissions);
  const saveCeiling = useMutation(rbac.setDelegationCeiling);
  const preview = useQuery(rbac.previewEffectiveCapabilities, {
    schoolId,
    membershipId: memberId,
    candidateRoleTemplateIds: draft.roleTemplateIds,
    candidateDirectGrants: draft.grants,
    candidateDirectRestrictions: draft.restrictions,
  });
  const stale = currentRevision !== draft.revision;
  const locked = pending || !initial.editable || stale;
  const change = (values: Partial<Configuration>) => {
    setDraft((d) => ({ ...d, ...values }));
    setConfirmed(false);
    setMessage("");
  };
  return (
    <section className="space-y-5 rounded-xl border border-ui-border bg-ui-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold tracking-tight">{name}</h2>
        <button
          className="text-sm underline"
          disabled={pending}
          onClick={() => {
            setDraft(initial);
            setConfirmed(false);
            setReason("");
            setMessage("");
          }}
        >
          Reload / discard local changes
        </button>
      </div>
      {!initial.editable && (
        <p role="alert" className="text-sm">
          Protected or superior authority. Self-edit, proprietor and Platform
          identity changes are unavailable here.
        </p>
      )}
      {stale && (
        <p role="alert" className="text-sm">
          Access changed since this editor opened. Reload and review before
          saving.
        </p>
      )}
      {initial.legacyBaseline && (
        <p role="alert" className="text-sm text-status-warning-fg">
          This account still uses the legacy principal baseline. Saving this
          form—even for a display-title-only change or with no templates—retires
          that baseline permanently. The resulting access is exactly the
          effective preview; an empty preview means no gated workspace access.
        </p>
      )}
      <label className="block max-w-xl text-sm font-medium">
        Display title (cosmetic)
        <input
          className={input}
          disabled={locked}
          maxLength={100}
          value={draft.displayTitle}
          onChange={(e) => change({ displayTitle: e.target.value })}
        />
      </label>
      <fieldset disabled={locked}>
        <legend className="mb-2 font-semibold">Assigned templates</legend>
        {workspace.templates.length === 0 && (
          <p className="text-sm text-ui-fg-muted">
            No persisted templates. Review the seven factory definitions in
            Template library and create an explicit branch version if
            authorized.
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {workspace.templates
            .filter((t) => t.code !== "proprietor")
            .map((t) => (
              <label
                key={t._id}
                className="flex items-start gap-2 rounded-lg border border-ui-border p-3 text-sm"
              >
                <input
                  className="mt-1"
                  type="checkbox"
                  checked={draft.roleTemplateIds.includes(t._id)}
                  onChange={(e) =>
                    change({
                      roleTemplateIds: e.target.checked
                        ? [...draft.roleTemplateIds, t._id]
                        : draft.roleTemplateIds.filter((id) => id !== t._id),
                    })
                  }
                />
                <span>
                  {t.name}
                  <span className="block text-xs text-ui-fg-muted">
                    {t.scope} · {t.capabilities.length} permissions
                  </span>
                </span>
              </label>
            ))}
        </div>
      </fieldset>
      <CapabilityChecklist
        catalog={workspace.catalog}
        selected={draft.grants}
        onChange={(grants) =>
          change({
            grants,
            restrictions: draft.restrictions.filter((c) => !grants.includes(c)),
          })
        }
        disabled={locked}
        legend="Direct grants"
      />
      <CapabilityChecklist
        catalog={workspace.catalog}
        selected={draft.restrictions}
        onChange={(restrictions) =>
          change({
            restrictions,
            grants: draft.grants.filter((c) => !restrictions.includes(c)),
          })
        }
        disabled={locked}
        legend="Direct restrictions"
      />
      <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-4">
        <h3 className="font-semibold">Effective access preview</h3>
        {preview === undefined ? (
          <p role="status">Recalculating…</p>
        ) : (
          <>
            <p className="mt-1 text-sm">
              {preview.length} effective capabilities after templates + grants −
              restrictions.
            </p>
            <details className="mt-2">
              <summary className="cursor-pointer text-sm underline">
                Inspect exact capabilities
              </summary>
              <ul className="mt-3 grid gap-1 text-xs sm:grid-cols-2">
                {preview.map((c) => (
                  <li className="break-words" key={c}>
                    {c}
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}
      </div>
      {workspace.canConfigureTemplates && (
        <details className="rounded-lg border border-ui-border p-4">
          <summary className="cursor-pointer font-semibold">
            Proprietor: management ceiling
          </summary>
          <p className="my-3 text-sm text-ui-fg-muted">
            Possessing a permission does not make it delegable. This ceiling
            never permits delegation of permission-manager authority itself.
          </p>
          <CapabilityChecklist
            catalog={workspace.catalog.filter(
              (c) => c !== "staff.permissions.manage",
            )}
            selected={draft.ceiling}
            onChange={(ceiling) => change({ ceiling })}
            disabled={locked}
            legend="Delegable capabilities"
          />
          <button
            disabled={locked || !confirmed || reason.trim().length < 8}
            className={`${button} mt-4`}
            onClick={async () => {
              setPending(true);
              setFailure(false);
              try {
                await saveCeiling({
                  schoolId,
                  targetMembershipId: memberId,
                  allowedCapabilities: draft.ceiling,
                  expectedRevision: draft.revision,
                  reason,
                });
                setMessage(
                  "Ceiling saved. Reload the configuration before further edits.",
                );
              } catch (e) {
                setFailure(true);
                setMessage(getErrorMessage(e));
              } finally {
                setPending(false);
                setConfirmed(false);
              }
            }}
          >
            Confirm ceiling only
          </button>
        </details>
      )}
      <div className="space-y-3 border-t border-ui-border pt-4">
        <label className="block text-sm font-medium">
          Review reason
          <input
            disabled={locked}
            className={input}
            minLength={8}
            maxLength={240}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setConfirmed(false);
            }}
            placeholder="Brief purpose; do not include secrets or private records"
          />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            disabled={locked || preview === undefined}
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <span>
            I reviewed the target <strong>{name}</strong>, effective preview and
            reason.
            {initial.legacyBaseline && (
              <> I understand this save permanently retires legacy access.</>
            )}
          </span>
        </label>
        <p className="text-xs text-ui-fg-muted">
          Clearing a grant, restriction or assignment removes it on save. All
          changes are audited. Permission-manager authority remains
          proprietor-controlled.
        </p>
        {message && (
          <p
            role={failure ? "alert" : "status"}
            className="break-words text-sm"
          >
            {message}
          </p>
        )}
        <button
          disabled={
            locked ||
            !confirmed ||
            reason.trim().length < 8 ||
            preview === undefined
          }
          className={button}
          onClick={async () => {
            setPending(true);
            setFailure(false);
            try {
              await save({
                schoolId,
                targetMembershipId: memberId,
                expectedRevision: draft.revision,
                displayTitle: draft.displayTitle,
                roleTemplateIds: draft.roleTemplateIds,
                grants: draft.grants,
                restrictions: draft.restrictions,
                reason,
              });
              setMessage(
                "Permissions saved. Reload to review the current configuration.",
              );
            } catch (e) {
              setFailure(true);
              setMessage(getErrorMessage(e));
            } finally {
              setPending(false);
              setConfirmed(false);
            }
          }}
        >
          {pending ? "Saving…" : "Confirm access changes"}
        </button>
      </div>
    </section>
  );
}

function TemplateLibrary({
  schoolId,
  workspace,
}: {
  schoolId: Id<"schools">;
  workspace: Workspace;
}) {
  const [name, setName] = useState("");
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const create = useMutation(rbac.createRoleTemplateVersion);
  return (
    <section className="space-y-5">
      <p className="text-sm text-ui-fg-muted">
        Seven approved starting templates. Proprietor is ownership authority,
        not an assignable operational template. Factory definitions are
        read-only; a configured version is a new branch template and does not
        change anyone’s existing assignments.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {workspace.factoryTemplates.map((t) => (
          <article className="rounded-xl border border-ui-border bg-ui-surface p-4" key={t.code}>
            <h2 className="font-semibold">{t.name}</h2>
            <p className="mt-1 text-sm text-ui-fg-muted">{t.description}</p>
            <p className="mt-2 text-xs text-ui-fg-muted">
              {t.capabilities.length} canonical capabilities
            </p>
            {workspace.canConfigureTemplates && t.code !== "proprietor" && (
              <button
                className="mt-3 text-sm underline"
                disabled={pending}
                onClick={() => {
                  setName(`${t.name} — branch version`);
                  setCapabilities(t.capabilities);
                }}
              >
                Use as starting point
              </button>
            )}
          </article>
        ))}
      </div>
      {workspace.canConfigureTemplates ? (
        <form
          className="space-y-4 rounded-xl border border-ui-border bg-ui-surface p-5"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            try {
              await create({ schoolId, name, capabilities, reason });
              setMessage(
                "New template version saved. Assign it explicitly in Member access.",
              );
              setReason("");
            } catch (error) {
              setMessage(getErrorMessage(error));
            } finally {
              setPending(false);
            }
          }}
        >
          <h2 className="text-lg font-semibold">
            Configure a branch template version
          </h2>
          <label className="block text-sm font-medium">
            Version name
            <input
              required
              disabled={pending}
              className={input}
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <CapabilityChecklist
            catalog={workspace.catalog}
            selected={capabilities}
            onChange={setCapabilities}
            disabled={pending}
            legend="Template capabilities"
          />
          <label className="block text-sm font-medium">
            Review reason
            <input
              required
              disabled={pending}
              className={input}
              minLength={8}
              maxLength={240}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <p className="text-sm">
            Confirm creation of <strong>{name || "unnamed template"}</strong>{" "}
            with {capabilities.length} capabilities. No member access changes
            until explicit assignment.
          </p>
          <button disabled={pending} className={button}>
            {pending ? "Saving…" : "Confirm new version"}
          </button>
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
        </form>
      ) : (
        <p className="rounded-lg border border-ui-border p-4 text-sm">
          Template configuration is restricted to the proprietor. Your
          delegation ceiling does not authorize bulk template editing.
        </p>
      )}
    </section>
  );
}
