"use client";

import Link from "next/link";
import { useDirtyForm } from "@school/shared/drafts";
import { Component, useId, useState, type ReactNode } from "react";
import { formatBranchName } from "@school/shared";
import { StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";

const endpoints = api.functions.academic.groups;
type Domain = FunctionArgs<typeof endpoints.getGroupDomainSetting>["domain"];
type Setting = FunctionArgs<typeof endpoints.saveGroupDomainSetting>["setting"];
type Change = FunctionArgs<typeof endpoints.saveBranchDomainSetting>["change"];
type GroupData = FunctionReturnType<typeof endpoints.getGroupDomainSetting>;
type BranchData = FunctionReturnType<typeof endpoints.getBranchDomainSetting>;

const DOMAINS: Array<{ id: Domain; label: string; note: string }> = [
  { id: "role_templates", label: "Role templates", note: "Choose which templates staff can use when assigning roles. This does not assign roles or change existing assignments." },
  { id: "report_card_template", label: "Report cards", note: "These defaults apply to future reports. Certified reports stay as issued." },
  { id: "notification_preferences", label: "Notification preferences", note: "Choose which academic updates appear in the Family Portal. This does not send email or text messages or change who receives audit notices." },
  { id: "academic_policy", label: "Academic policy", note: "Choose how exam marks are entered and scaled for assessments and reports." },
  { id: "calendar_template", label: "Calendar template", note: "Used when a branch creates a session with automatic terms. Existing dates stay the same." },
];

const sourceLabels: Record<BranchData["source"], string> = {
  factory: "School default",
  branch_legacy: "School default",
  group: "Group default",
  branch_override: "Branch override",
};
const fieldLabelClass = "grid min-w-0 content-start gap-1 text-sm font-semibold";
const choiceInputClass = "size-4 shrink-0 accent-ui-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg";

function initialSetting(domain: Domain, value?: Setting["value"]): Setting {
  const candidate = value as Setting["value"] | undefined;
  switch (domain) {
    case "role_templates":
      return { domain, value: "templateIds" in (candidate ?? {}) ? candidate as Extract<Setting, { domain: "role_templates" }>["value"] : { templateIds: [] } };
    case "report_card_template":
      return { domain, value: "resultCalculationMode" in (candidate ?? {}) ? candidate as Extract<Setting, { domain: "report_card_template" }>["value"] : { resultCalculationMode: "standalone", defaultTimesSchoolOpened: null } };
    case "notification_preferences":
      return { domain, value: "showReportUpdates" in (candidate ?? {}) ? candidate as Extract<Setting, { domain: "notification_preferences" }>["value"] : { showReportUpdates: true, showTeacherComments: true, showUpcomingEvents: true } };
    case "academic_policy":
      return { domain, value: "examInputMode" in (candidate ?? {}) ? candidate as Extract<Setting, { domain: "academic_policy" }>["value"] : { examInputMode: "raw40" } };
    case "calendar_template":
      return { domain, value: "terms" in (candidate ?? {}) ? candidate as Extract<Setting, { domain: "calendar_template" }>["value"] : { terms: [
        { name: "First Term", startOffsetDays: 0, endOffsetDays: 90, resultCalculationMode: "standalone" },
        { name: "Second Term", startOffsetDays: 105, endOffsetDays: 195, resultCalculationMode: "standalone" },
        { name: "Third Term", startOffsetDays: 210, endOffsetDays: 300, resultCalculationMode: "standalone" },
      ] } };
  }
}

export default function GroupDomainDefaults({
  contextSchoolId,
  groupId,
  branches,
  branchOnly = false,
  branchSchoolId,
}: {
  contextSchoolId?: Id<"schools">;
  groupId: Id<"schoolGroups">;
  branches: Array<{ schoolId: Id<"schools">; name: string; slug: string; branchLabel?: string }>;
  branchOnly?: boolean;
  branchSchoolId?: Id<"schools">;
}) {
  const [domain, setDomain] = useState<Domain>("role_templates");
  const [overrideSchoolId, setOverrideSchoolId] = useState<Id<"schools">>();
  const schoolId = branchOnly ? branchSchoolId : overrideSchoolId;
  const memberships = useQuery(endpoints.listUserBranches, { schoolId: contextSchoolId });
  const permitted = branches.filter((branch) =>
    memberships?.some((membership) => membership.schoolId === branch.schoolId),
  );
  const group = useQuery(
    endpoints.getGroupDomainSetting,
    branchOnly ? "skip" : { schoolId: contextSchoolId, groupId, domain },
  );
  const selected = DOMAINS.find((item) => item.id === domain)!;

  return (
    <div className="grid min-w-0 items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
      <WorkspacePanel compact headingTone="hero" eyebrow="Group defaults" title={selected.label}>
        <div className="space-y-4 p-3.5">
          <label className={fieldLabelClass}>
            Setting
            <select className={workspaceInputClass} value={domain} onChange={(event) => setDomain(event.target.value as Domain)}>
              {DOMAINS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          {!branchOnly && (
            <section aria-label="Group default editor" className="space-y-3 border-t border-ui-border pt-4">
              <h3 className="text-sm font-semibold">Edit group default</h3>
              {!group ? <p role="status" className="text-sm text-ui-fg-muted">Loading the group default…</p> : (
                <GroupEditor key={`${domain}:${group.version}`} schoolId={contextSchoolId} data={group} />
              )}
            </section>
          )}
          <div className="space-y-3 border-t border-ui-border pt-4">
            {!branchOnly && (
              <label className={fieldLabelClass}>
                Branch for override
                <select className={workspaceInputClass} value={schoolId ?? ""} onChange={(event) => setOverrideSchoolId(permitted.find((item) => item.schoolId === event.target.value)?.schoolId)}>
                  <option value="">Select a branch</option>
                  {permitted.map((branch) => <option key={branch.schoolId} value={branch.schoolId}>{formatBranchName(branch, permitted)}</option>)}
                </select>
              </label>
            )}
            {memberships && permitted.length === 0 && (
              <p className="text-sm text-ui-fg-muted">You need an active branch membership to manage overrides, even if you own the group.</p>
            )}
            {schoolId && (
              <DomainBranchBoundary key={`${groupId}:${schoolId}:${domain}`}>
                <BranchDomainEditor contextSchoolId={contextSchoolId} groupId={groupId} schoolId={schoolId} domain={domain} />
              </DomainBranchBoundary>
            )}
          </div>
        </div>
      </WorkspacePanel>
      <aside className="grid min-w-0 gap-3.5">
        <WorkspacePanel compact title="How inheritance works">
          <div className="space-y-2 border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">
            <p>Inherited settings follow the school group. Overrides apply to this branch only.</p>
            <p>{selected.note}</p>
          </div>
        </WorkspacePanel>
        <WorkspacePanel compact title="Related settings">
          <div className="space-y-2 border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">
            <p>Manage admission number formats and counters in Admission numbering. Each branch keeps its own counters and assigned numbers.</p>
            <Link className={workspaceControlClass} href="/admin/settings/admission-numbering">Open admission numbering</Link>
          </div>
        </WorkspacePanel>
      </aside>
    </div>
  );
}

function GroupEditor({ schoolId, data }: { schoolId?: Id<"schools">; data: GroupData }) {
  const convex = useConvex();
  const save = useMutation(endpoints.saveGroupDomainSetting);
  const [setting, setSetting] = useState<Setting>(() => initialSetting(data.domain, data.defaults?.value));
  const [allowBranchOverride, setAllowBranchOverride] = useState(data.defaults?.allowBranchOverride ?? true);
  const [expectedVersion, setExpectedVersion] = useState(data.version);
  const [reviewing, setReviewing] = useState(false);
  const [previewWarning, setPreviewWarning] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  return (
    <div className="space-y-3 text-sm">
      {data.version !== expectedVersion && <p role="alert">The group default has changed. Check the latest settings before saving.</p>}
      <TypedFields setting={setting} setSetting={setSetting} roleCandidates={data.roleCandidates} disabled={pending || reviewing} />
      {setting.domain === "role_templates" && (
        <GroupRoleTemplateCreator schoolId={schoolId} data={data} />
      )}
      <label className="flex items-center gap-2"><input type="checkbox" className={choiceInputClass} checked={allowBranchOverride} disabled={pending || reviewing} onChange={(event) => setAllowBranchOverride(event.target.checked)} />Allow branches to override this default</label>
      {!reviewing ? <button type="button" className={workspaceControlClass} disabled={pending} onClick={async () => {
        setPending(true); setMessage("");
        try {
          const preview = await convex.query(endpoints.previewGroupDomainSetting, {
            schoolId,
            groupId: data.groupId,
            expectedVersion,
            allowBranchOverride,
            setting,
          });
          setPreviewWarning(preview.warning); setReviewing(true);
        } catch (error) { setMessage(error instanceof Error ? error.message : "Could not open the review. Try again."); }
        finally { setPending(false); }
      }}>Review default</button> : (
        <div className="space-y-3 border-t border-ui-border pt-3">
          <p>{previewWarning}</p>
          <label className={fieldLabelClass}>Confirm group slug: {data.slug}<input className={workspaceInputClass} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={workspacePrimaryClass} disabled={pending || confirmation !== data.slug} onClick={async () => {
              setPending(true); setMessage("");
              try {
                const version = await save({ schoolId, groupId: data.groupId, expectedVersion, allowBranchOverride, confirmation, setting });
                setExpectedVersion(version); setReviewing(false); setPreviewWarning(""); setConfirmation(""); setMessage("Group default saved");
              } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save the group default. Try again."); }
              finally { setPending(false); }
            }}>Confirm default</button>
            <button type="button" className={workspaceControlClass} disabled={pending} onClick={() => { setReviewing(false); setPreviewWarning(""); setConfirmation(""); }}>Back to edit</button>
          </div>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}

class DomainBranchBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? (
      <div role="alert" className="space-y-2 text-sm">
        <p>These branch settings are unavailable. You need a branch membership and permission to manage this setting.</p>
        <button type="button" className={workspaceControlClass} onClick={() => this.setState({ failed: false })}>Try again</button>
      </div>
    ) : this.props.children;
  }
}

function BranchDomainEditor({ contextSchoolId, groupId, schoolId, domain }: { contextSchoolId?: Id<"schools">; groupId: Id<"schoolGroups">; schoolId: Id<"schools">; domain: Domain }) {
  const data = useQuery(endpoints.getBranchDomainSetting, { contextSchoolId, groupId, schoolId, domain });
  return data ? (
    <BranchEditor key={`${data.groupVersion}:${data.revision}`} contextSchoolId={contextSchoolId} groupId={groupId} schoolId={schoolId} data={data} />
  ) : <p role="status" className="text-sm text-ui-fg-muted">Loading branch settings…</p>;
}

function BranchEditor({ contextSchoolId, groupId, schoolId, data }: { contextSchoolId?: Id<"schools">; groupId: Id<"schoolGroups">; schoolId: Id<"schools">; data: BranchData }) {
  const save = useMutation(endpoints.saveBranchDomainSetting);
  const modeName = useId();
  const [mode, setMode] = useState<"inherit" | "override">(data.mode === "override" ? "override" : "inherit");
  const [setting, setSetting] = useState<Setting>(() =>
    data.domain === "role_templates"
      ? initialSetting(
          data.domain,
          data.mode === "override" ? data.value ?? { templateIds: [] } : { templateIds: [] },
        )
      : initialSetting(data.domain, data.value ?? undefined),
  );
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [dirty, setDirty] = useState(false);
  useDirtyForm({ name: "Branch defaults", isDirty: dirty, discard: () => setDirty(false) });
  const change: Change = mode === "inherit"
    ? { domain: data.domain, mode: "inherit" } as Change
    : { ...setting, mode: "override" } as Change;
  return (
    <div className="space-y-3 text-sm" onChange={() => setDirty(true)}>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ui-border bg-ui-surface-subtle px-3 py-2">
        <span className="font-semibold">Current source</span>
        <StatusBadge label={sourceLabels[data.source]} tone={data.source === "group" ? "info" : "neutral"} />
      </div>
      <fieldset className="grid gap-2 sm:grid-cols-2" disabled={pending}>
        <legend className="sr-only">Branch setting</legend>
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-ui-border px-3 py-2 font-semibold has-[:checked]:bg-ui-surface-subtle">
          <input type="radio" name={modeName} className={choiceInputClass} checked={mode === "inherit"} onChange={() => setMode("inherit")} />
          Follow group default
        </label>
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-ui-border px-3 py-2 font-semibold has-[:checked]:bg-ui-surface-subtle has-[:disabled]:text-ui-fg-muted">
          <input type="radio" name={modeName} className={choiceInputClass} checked={mode === "override"} disabled={!data.allowBranchOverride} onChange={() => setMode("override")} />
          Use branch override
        </label>
      </fieldset>
      {!data.allowBranchOverride && <p className="text-ui-fg-muted">The school group does not allow branches to override this setting.</p>}
      {mode === "inherit" && (data.source === "branch_legacy" || data.source === "branch_override") && (
        <p className="text-ui-fg-muted">Saving this choice stops using the branch’s own setting.</p>
      )}
      {mode === "override" && <TypedFields setting={setting} setSetting={setSetting} roleCandidates={data.roleCandidates} disabled={pending || !data.allowBranchOverride} />}
      <div className="space-y-3 border-t border-ui-border pt-3">
        <label className={fieldLabelClass}>Confirm branch slug: {data.slug}<input className={workspaceInputClass} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
        <button type="button" className={workspacePrimaryClass} disabled={pending || confirmation !== data.slug || (mode === "override" && !data.allowBranchOverride)} onClick={async () => {
          setPending(true); setMessage("");
          try {
            await save({ contextSchoolId, groupId, schoolId, expectedGroupVersion: data.groupVersion, expectedRevision: data.revision, confirmation, change });
            setDirty(false); setConfirmation(""); setMessage(mode === "inherit" ? "Branch now follows group defaults" : "Branch override saved");
          } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save the branch setting. Try again."); }
          finally { setPending(false); }
        }}>Save branch setting</button>
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function GroupRoleTemplateCreator({ schoolId, data }: { schoolId?: Id<"schools">; data: GroupData }) {
  const create = useMutation(endpoints.createGroupRoleTemplateVersion);
  const [name, setName] = useState("");
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  return (
    <details className="rounded-lg border border-ui-border p-3">
      <summary className="cursor-pointer font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg">Create a role template</summary>
      <div className="mt-3 space-y-3">
        <p className="text-ui-fg-muted">This version cannot be edited after it is created. Creating it does not assign a role.</p>
        <label className={fieldLabelClass}>Template name<input className={workspaceInputClass} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <fieldset className="max-h-56 space-y-1 overflow-auto rounded-lg border border-ui-border p-2">
          <legend className="px-1">Permissions</legend>
          {data.capabilityCatalog.map((capability) => <label key={capability} className="flex items-center gap-2"><input type="checkbox" className={choiceInputClass} checked={capabilities.includes(capability)} onChange={(event) => setCapabilities(event.target.checked ? [...capabilities, capability] : capabilities.filter((item) => item !== capability))} />{capability}</label>)}
        </fieldset>
        <label className={fieldLabelClass}>Confirm group slug: {data.slug}<input className={workspaceInputClass} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
        <button type="button" className={workspacePrimaryClass} disabled={!name.trim() || confirmation !== data.slug} onClick={async () => {
          setMessage("");
          try {
            await create({ schoolId, groupId: data.groupId, name, capabilities, confirmation });
            setName(""); setCapabilities([]); setConfirmation(""); setMessage("Template created. No role was assigned.");
          } catch (error) { setMessage(error instanceof Error ? error.message : "Could not create the template. Try again."); }
        }}>Create template version</button>
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  );
}

function TypedFields({ setting, setSetting, roleCandidates, disabled }: { setting: Setting; setSetting: (value: Setting) => void; roleCandidates: GroupData["roleCandidates"]; disabled: boolean }) {
  switch (setting.domain) {
    case "role_templates":
      return (
        <fieldset disabled={disabled} className="space-y-2">
          <legend className="font-semibold">Templates available for assignment</legend>
          {roleCandidates.length === 0 ? <p className="text-ui-fg-muted">No role templates are available for this group.</p> : roleCandidates.map((candidate) => (
            <label key={candidate.id} className="flex items-center gap-2">
              <input type="checkbox" className={choiceInputClass} checked={setting.value.templateIds.includes(candidate.id)} onChange={(event) => setSetting({ domain: setting.domain, value: { templateIds: event.target.checked ? [...setting.value.templateIds, candidate.id] : setting.value.templateIds.filter((id) => id !== candidate.id) } })} />
              {candidate.name}
            </label>
          ))}
        </fieldset>
      );
    case "report_card_template":
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={fieldLabelClass}>
            Calculation mode
            <select disabled={disabled} className={workspaceInputClass} value={setting.value.resultCalculationMode} onChange={(event) => setSetting({ domain: setting.domain, value: { ...setting.value, resultCalculationMode: event.target.value as "standalone" | "cumulative_annual" } })}>
              <option value="standalone">Standalone term</option>
              <option value="cumulative_annual">Cumulative annual</option>
            </select>
          </label>
          <label className={fieldLabelClass}>
            Default days school was open
            <input disabled={disabled} className={workspaceInputClass} type="number" min={0} max={366} value={setting.value.defaultTimesSchoolOpened ?? ""} onChange={(event) => setSetting({ domain: setting.domain, value: { ...setting.value, defaultTimesSchoolOpened: event.target.value === "" ? null : Number(event.target.value) } })} />
          </label>
        </div>
      );
    case "notification_preferences":
      return (
        <fieldset disabled={disabled} className="space-y-2">
          <legend className="font-semibold">Family Portal updates</legend>
          {(["showReportUpdates", "showTeacherComments", "showUpcomingEvents"] as const).map((key) => (
            <label key={key} className="flex items-center gap-2">
              <input type="checkbox" className={choiceInputClass} checked={setting.value[key]} onChange={(event) => setSetting({ domain: setting.domain, value: { ...setting.value, [key]: event.target.checked } })} />
              {{ showReportUpdates: "Report updates", showTeacherComments: "Teacher comments", showUpcomingEvents: "Upcoming calendar events" }[key]}
            </label>
          ))}
        </fieldset>
      );
    case "academic_policy":
      return (
        <label className={fieldLabelClass}>
          Exam marks
          <select disabled={disabled} className={workspaceInputClass} value={setting.value.examInputMode} onChange={(event) => setSetting({ domain: setting.domain, value: { examInputMode: event.target.value as "raw40" | "raw60_scaled_to_40" } })}>
            <option value="raw40">Enter marks out of 40</option>
            <option value="raw60_scaled_to_40">Enter marks out of 60, scale to 40</option>
          </select>
        </label>
      );
    case "calendar_template":
      return (
        <fieldset disabled={disabled} className="min-w-0 space-y-3">
          <legend className="font-semibold">Term dates in days from session start</legend>
          {setting.value.terms.map((term, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-3">
              <label className={fieldLabelClass}>
                Term name
                <input className={workspaceInputClass} value={term.name} onChange={(event) => setSetting({ domain: setting.domain, value: { terms: setting.value.terms.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item) } })} />
              </label>
              <label className={fieldLabelClass}>
                Start day
                <input className={workspaceInputClass} type="number" min={0} value={term.startOffsetDays} onChange={(event) => setSetting({ domain: setting.domain, value: { terms: setting.value.terms.map((item, itemIndex) => itemIndex === index ? { ...item, startOffsetDays: Number(event.target.value) } : item) } })} />
              </label>
              <label className={fieldLabelClass}>
                End day
                <input className={workspaceInputClass} type="number" min={0} value={term.endOffsetDays} onChange={(event) => setSetting({ domain: setting.domain, value: { terms: setting.value.terms.map((item, itemIndex) => itemIndex === index ? { ...item, endOffsetDays: Number(event.target.value) } : item) } })} />
              </label>
            </div>
          ))}
        </fieldset>
      );
  }
}
