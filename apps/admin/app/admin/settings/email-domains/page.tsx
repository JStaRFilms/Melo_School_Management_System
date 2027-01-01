"use client";

import { PageHeader, WorkspacePanel, StatusBadge, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { StudentLoginPolicy } from "./StudentLoginPolicy";

import { useEffect, useMemo, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { hasEffectiveCapability } from "@school/shared";
import { useDirtyForm, type DraftPayload } from "@school/shared/drafts";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { PersistentFormDraftControls } from "@/components/drafts/PersistentFormDraftControls";
import { SettingsNavigationTabs } from "../components/SettingsNavigationTabs";
import { useDraftConnection } from "@/useDraftConnection";
import { usePersistentFormDraft } from "@/usePersistentFormDraft";

const emailApi = api.functions.academic.institutionalEmail;
type Template = "firstname.lastname" | "f.lastname";
type Provider = "none" | "google" | "microsoft" | "zoho";
const providerNames = { none: "None", google: "Google Workspace", microsoft: "Microsoft 365", zoho: "Zoho Mail" };
const domainBadges = {
  pending_verification: { label: "Pending verification", tone: "warning", borderStyle: "dashed" },
  verified: { label: "Verified", tone: "success" },
  failed: { label: "Verification failed", tone: "error", borderStyle: "dotted" },
} as const;
const mailboxLabels = {
  login_only: "Login-only (no inbox)",
  external_verified: "External mailbox",
  provider_provisioned: "Provider-provisioned",
};
const mailboxStatusBadges = {
  active: { label: "Active", tone: "success" },
  suspended: { label: "Suspended", tone: "warning", borderStyle: "dashed" },
  archived: { label: "Archived", tone: "neutral" },
} as const;
const addressCheckCopy: Readonly<Partial<Record<string, string>>> = {
  "Existing person address retained; no new approval or lifecycle change. Source ownership remains unchanged.": "Already reserved for this person. Nothing changes.",
  "Candidates unavailable or invalid; manually review local part": "No suggested address is available. Edit the part before @ and review it.",
  "Base policy candidate available": "The address matches the template and is available.",
  "Collision: deterministic alternative proposed": "The first choice isn’t available. Review the suggested alternative.",
  "Policy changed; repeat dry run": "The address policy changed. Check the address again.",
  "Invalid syntax or reserved local part": "The part before @ is invalid or reserved.",
  "Address already allocated and permanently reserved (including archived addresses)": "This address is permanently reserved, even if it’s archived.",
};
const panelBody = "space-y-3 border-t border-ui-border p-3.5 text-sm";
const label = "block space-y-1 text-sm font-medium text-ui-fg";
const inset = "space-y-2 rounded-lg border border-ui-border bg-ui-surface-subtle p-3";

export default function EmailDomainsPage() {
  const { workspaceAccess, session } = useAuth();
  if (!workspaceAccess) return <p>Checking email workspace access…</p>;
  if (workspaceAccess.state !== "ready") return <p role="alert">Email workspace unavailable. Resolve sign-in or branch access first.</p>;
  const canAccessEmail =
    hasEffectiveCapability(workspaceAccess, "settings.domains.manage") ||
    hasEffectiveCapability(workspaceAccess, "staff.onboard") ||
    hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage") ||
    hasEffectiveCapability(workspaceAccess, "staff.account.suspend");
  if (!canAccessEmail) return <p role="alert">Email settings access denied. Ask the proprietor for scoped registrar, staff administrator, lifecycle, or domain policy authority.</p>;
  return <EmailWorkbench key={workspaceAccess.branch.schoolId} schoolId={workspaceAccess.branch.schoolId as Id<"schools">} accountId={session?.user.id} />;
}
function EmailWorkbench({ schoolId, accountId }: { schoolId: Id<"schools">; accountId?: string }) {
  const data = useQuery(emailApi.getEmailWorkbench, { schoolId });
  const draftConnection = useDraftConnection();
  const ownedDomains = usePaginatedQuery(emailApi.listEmailDomainsPage, { schoolId, scope: "owned" }, { initialNumItems: 25 });
  const sharedDomainsBefore = usePaginatedQuery(emailApi.listSharedEmailDomainsPage, data?.groupName ? { schoolId, ownerRange: "before" } : "skip", { initialNumItems: 25 });
  const sharedDomainsAfter = usePaginatedQuery(emailApi.listSharedEmailDomainsPage, data?.groupName ? { schoolId, ownerRange: "after" } : "skip", { initialNumItems: 25 });
  const proposalPeople = usePaginatedQuery(emailApi.listEmailProposalPeoplePage, { schoolId }, { initialNumItems: 25 });
  const staffMailboxes = usePaginatedQuery(
    emailApi.listInstitutionalMailboxesPage,
    data?.permissions.staff || data?.permissions.lifecycle ? { schoolId, recipientKind: "staff" } : "skip",
    { initialNumItems: 25 },
  );
  const studentMailboxes = usePaginatedQuery(
    emailApi.listInstitutionalMailboxesPage,
    data?.permissions.student ? { schoolId, recipientKind: "student" } : "skip",
    { initialNumItems: 25 },
  );
  const legacyMailboxes = usePaginatedQuery(
    emailApi.listLegacyInstitutionalMailboxesPage,
    data ? { schoolId } : "skip",
    { initialNumItems: 25 },
  );
  const policyDomain = data?.policyDomain;
  const domains = useMemo(() => [...new Map([
    ...(policyDomain ? [policyDomain] : []),
    ...ownedDomains.results,
    ...sharedDomainsBefore.results,
    ...sharedDomainsAfter.results,
  ].map(domain => [domain._id, domain])).values()], [policyDomain, ownedDomains.results, sharedDomainsBefore.results, sharedDomainsAfter.results]);
  const people = proposalPeople.results;
  const mailboxes = [...staffMailboxes.results, ...studentMailboxes.results, ...legacyMailboxes.results];
  useEffect(() => {
    if (proposalPeople.status === "CanLoadMore" && people.length < 25)
      proposalPeople.loadMore(25);
  }, [proposalPeople.status, proposalPeople.loadMore, people.length]);
  const register = useMutation(emailApi.registerEmailDomain);
  const savePolicy = useMutation(emailApi.saveEmailPolicy);
  const setSharing = useMutation(emailApi.setEmailDomainSharing);
  const approve = useMutation(emailApi.assignInstitutionalMailbox);
  const lifecycle = useMutation(emailApi.suspendOrArchiveMailbox);
  const [domain, setDomain] = useState("");
  const [provider, setProvider] = useState<Provider>("none");
  const [policyDraft, setPolicyDraft] = useState<{ domainId: Id<"schoolEmailDomains">; staffTemplate: Template; studentTemplate: Template; expectedVersion: number } | null>(null);
  const [personId, setPersonId] = useState<Id<"persons"> | null>(null);
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [minor, setMinor] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [aliasOfMailboxId, setAliasOfMailboxId] = useState<Id<"institutionalMailboxes"> | undefined>();
  const [reviewedVersion, setReviewedVersion] = useState(0);
  const [request, setRequest] = useState<{ personId: Id<"persons">; firstName: string; middleName: string; lastName: string; isMinor: boolean; minorPrivacyRequested: boolean } | null>(null);
  const proposals = useQuery(emailApi.proposeEmailAddresses, request ? { schoolId, persons: [request] } : "skip");
  const proposal = proposals?.[0];
  const [manual, setManual] = useState<string | null>(null);
  const localPart = manual ?? proposal?.localPart ?? "";
  const review = useQuery(emailApi.reviewEmailAddress, request && proposal && localPart ? {
    schoolId, personId: request.personId, localPart, expectedPolicyVersion: reviewedVersion,
  } : "skip");
  const [confirmation, setConfirmation] = useState<"domain" | "policy" | "approval" | null>(null);
  const [approvalEmail, setApprovalEmail] = useState("");
  const [sharing, setSharingIntent] = useState<{ domainId: Id<"schoolEmailDomains">; sharedWithGroup: boolean } | null>(null);
  const [departure, setDeparture] = useState<{ mailboxId: Id<"institutionalMailboxes">; action: "suspend" | "archive" } | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [draftInstanceKey, setDraftInstanceKey] = useState(0);
  const reviewDirty = Boolean(personId || firstName || middleName || lastName || manual || aliasOfMailboxId || minor || privacy);
  const draftData = useMemo<DraftPayload<"institutional_email_review">>(() => ({
    personId: personId ?? "", firstName, middleName, lastName, isMinor: minor,
    minorPrivacyRequested: privacy, localPart, aliasOfMailboxId: aliasOfMailboxId ?? "",
  }), [aliasOfMailboxId, firstName, lastName, localPart, middleName, minor, personId, privacy]);
  const resetReview = () => {
    setPersonId(null); setFirstName(""); setMiddleName(""); setLastName(""); setMinor(false);
    setPrivacy(false); setRequest(null); setManual(null); setAliasOfMailboxId(undefined);
    setConfirmation(null); setApprovalEmail("");
  };
  const persistentDraft = usePersistentFormDraft({
    formKey: "institutional_email_review", schoolId, accountId, connection: draftConnection,
    currentData: draftData, isDirty: reviewDirty, instanceKey: draftInstanceKey,
    onRestore: payload => {
      setPersonId(payload.personId ? payload.personId as Id<"persons"> : null);
      setFirstName(payload.firstName); setMiddleName(payload.middleName); setLastName(payload.lastName);
      setMinor(payload.isMinor); setPrivacy(payload.minorPrivacyRequested);
      setManual(payload.localPart || null);
      setAliasOfMailboxId(payload.aliasOfMailboxId ? payload.aliasOfMailboxId as Id<"institutionalMailboxes"> : undefined);
      setRequest(null); setConfirmation(null); setApprovalEmail("");
    },
  });
  const settingsDirty = Boolean(domain || policyDraft || sharing || departure || pending);
  useDirtyForm({ name: "Institutional email settings (not persisted in review drafts)", isDirty: settingsDirty,
    discard: () => {
      if (pending) throw new Error("Wait for the current metadata operation to finish.");
      setDomain(""); setPolicyDraft(null); setConfirmation(null); setDeparture(null); setSharingIntent(null);
    } });
  useDirtyForm({ name: "Private institutional address review", isDirty: reviewDirty,
    save: persistentDraft.retrySave,
    discard: async () => {
      await persistentDraft.handleDiscardDraft();
      resetReview(); setDraftInstanceKey(key => key + 1);
    } });
  const run = async (operation: () => Promise<unknown>, success: string) => {
    if (pending) return;
    setPending(true); setMessage("");
    try { await operation(); setConfirmation(null); setDeparture(null); setSharingIntent(null); setMessage(success); }
    catch { setMessage("Couldn’t save. Your policy or permissions may have changed. Your edits are still here. Reload the page or check the address again before retrying. No provider was contacted."); }
    finally { setPending(false); }
  };
  const invalidate = () => { setRequest(null); setManual(null); setConfirmation(null); setAliasOfMailboxId(undefined); };
  if (!data) return <p>Loading institutional email settings…</p>;
  const defaultDomain = domains.find(d => d._id === data.policy?.domainId)
    ?? domains.find(d => d.schoolId === schoolId && d.isDefault)
    ?? domains[0];
  const value = policyDraft ?? (defaultDomain ? { domainId: defaultDomain._id, staffTemplate: data.policy?.staffTemplate ?? "firstname.lastname",
    studentTemplate: data.policy?.studentTemplate ?? "firstname.lastname", expectedVersion: data.policy?.version ?? 0 } : null);
  const selected = people.find(p => p.personId === personId);
  const duplicateDomain = domains.some(d => d.schoolId === schoolId && d.domain === domain.trim().toLowerCase());
  return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="School settings" title="Institutional email" />
    <SettingsNavigationTabs />
    <p className="rounded-lg border border-dashed border-status-info-border bg-status-info-bg p-3 text-sm text-status-info-fg">
      <strong>Planning mode.</strong> Melo records domain and address choices without verifying domains, contacting providers or creating mailboxes.
      {data.groupName && <> Group: {data.groupName}.</>}
    </p>
    {message && <p role="status" className="rounded-lg border border-ui-border bg-ui-surface p-3 text-sm">{message}</p>}

    <WorkspacePanel compact title="Domains">
      <div className={panelBody}>
        {!domains.length && ownedDomains.status === "Exhausted" && sharedDomainsBefore.status === "Exhausted" && sharedDomainsAfter.status === "Exhausted" && <p className="text-ui-fg-muted">No domains registered. An admin with domain permissions must add one before you can check addresses.</p>}
        {domains.length > 0 && <ul className="space-y-2">
          {domains.map(d => <li key={d._id} className="space-y-2 rounded-lg border border-ui-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <strong className="min-w-0 break-all">{d.domain}</strong>
                  <StatusBadge {...domainBadges[d.status]} />
                  <StatusBadge label={d.schoolId === schoolId ? "Branch-owned" : "Shared by group"} />
                  {d.schoolId === schoolId && d.sharedWithGroup && <StatusBadge label="Shared with group" />}
                </div>
                <p className="text-xs text-ui-fg-muted">Intended provider: {providerNames[d.provider]}</p>
              </div>
              {d.schoolId === schoolId && data.permissions.policy && data.groupName && <button className={workspaceControlClass} disabled={pending} onClick={() => setSharingIntent({ domainId: d._id, sharedWithGroup: !d.sharedWithGroup })}>{d.sharedWithGroup ? "Review stopping group sharing" : "Review sharing with this group"}</button>}
            </div>
            {sharing?.domainId === d._id && <div className={inset}>
              <p>{sharing.sharedWithGroup ? "Let other branches in this group use this domain for login-only addresses? Ownership and provider access don’t change." : "Stop other branches from using this domain for new approvals? Existing addresses stay reserved. Affected branches must review their settings."}</p>
              <div className="flex flex-wrap gap-2">
                <button className={workspacePrimaryClass} disabled={pending} onClick={() => void run(() => setSharing({ ...sharing, confirmed: true }), "Group sharing saved in Melo. Provider access didn’t change.")}>Confirm sharing policy</button>
                <button className={workspaceControlClass} disabled={pending} onClick={() => setSharingIntent(null)}>Cancel</button>
              </div>
            </div>}
          </li>)}
        </ul>}
        {(ownedDomains.status !== "Exhausted" || sharedDomainsBefore.status === "CanLoadMore" || sharedDomainsAfter.status === "CanLoadMore") && <div className="flex flex-wrap gap-2">
          {ownedDomains.status !== "Exhausted" && <button className={workspaceControlClass} disabled={ownedDomains.status === "LoadingMore"} onClick={() => ownedDomains.loadMore(25)}>{ownedDomains.status === "LoadingMore" ? "Loading branch domains…" : "Load more branch domains"}</button>}
          {(sharedDomainsBefore.status === "CanLoadMore" || sharedDomainsAfter.status === "CanLoadMore") && <button className={workspaceControlClass} onClick={() => { if (sharedDomainsBefore.status === "CanLoadMore") sharedDomainsBefore.loadMore(25); if (sharedDomainsAfter.status === "CanLoadMore") sharedDomainsAfter.loadMore(25); }}>Load more shared domains</button>}
        </div>}
        {data.permissions.policy ? <form onSubmit={e => { e.preventDefault(); setConfirmation("domain"); }}>
          <fieldset disabled={pending} className="min-w-0 space-y-3">
            <legend className="mb-1 font-semibold">Add a domain</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className={label}>
                <span>Domain</span>
                <input className={workspaceInputClass} required maxLength={253} placeholder="school.example" value={domain} onChange={e => { setDomain(e.target.value); setConfirmation(null); }} />
              </label>
              <label className={label}>
                <span>Intended provider</span>
                <select className={workspaceInputClass} value={provider} onChange={e => { const next = e.target.value; if (next === "none" || next === "google" || next === "microsoft" || next === "zoho") setProvider(next); setConfirmation(null); }}>
                  {Object.entries(providerNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select>
              </label>
            </div>
            {duplicateDomain && <p role="alert" className="text-status-warning-fg">Domain already registered in this branch. Use the existing domain.</p>}
            <button className={confirmation === "domain" ? workspaceControlClass : workspacePrimaryClass} disabled={duplicateDomain}>Review registration</button>
          </fieldset>
        </form> : <p className="text-ui-fg-muted">Only admins with domain permissions can add domains or change sharing.</p>}
        {confirmation === "domain" && <div className={inset}>
          <p>Save <strong className="break-all">{domain}</strong> as unverified? Melo won’t contact the provider.</p>
          <div className="flex flex-wrap gap-2">
            <button className={workspacePrimaryClass} disabled={pending || duplicateDomain} onClick={() => void run(async () => { await register({ schoolId, domain, provider }); setDomain(""); }, "Domain saved as unverified.")}>Confirm registration</button>
            <button className={workspaceControlClass} disabled={pending} onClick={() => setConfirmation(null)}>Cancel</button>
          </div>
        </div>}
      </div>
    </WorkspacePanel>

    <section aria-labelledby="address-rules-title" className="space-y-2">
      <h2 id="address-rules-title" className="text-sm font-extrabold text-ui-fg">Address rules</h2>
      <div className={`grid grid-cols-1 gap-3.5 ${data.permissions.policy || data.permissions.student ? "xl:grid-cols-2" : ""}`}>
        <WorkspacePanel compact title="Address templates">
          <div className={panelBody}>
            <p className="text-ui-fg-muted">Applies to new address proposals only. Existing addresses are never changed.</p>
            {data.policyDomainUnavailable && <p role="alert" className="text-status-warning-fg">The shared domain is no longer available. Before approving new addresses, ask its owner to restore sharing or review and save a different domain.</p>}
            {value && <fieldset disabled={pending || !data.permissions.policy} className="min-w-0 space-y-3">
              <label className={label}>
                <span>Address domain</span>
                <select className={workspaceInputClass} value={value.domainId} onChange={e => { const option = domains.find(d => d._id === e.target.value); if (option) setPolicyDraft({ ...value, domainId: option._id }); setConfirmation(null); }}>
                  {domains.map(d => <option key={d._id} value={d._id}>{d.domain} — {d.schoolId === schoolId ? "Branch-owned" : "Use shared group domain"}</option>)}
                </select>
              </label>
              {domains.some(d => d.schoolId !== schoolId) && <p className="text-ui-fg-muted">Shared domains remain owned by the branch that added them.</p>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(["staffTemplate", "studentTemplate"] as const).map(key => <label className={label} key={key}>
                  <span>{key === "staffTemplate" ? "Staff template" : "Student template"}</span>
                  <select className={workspaceInputClass} value={value[key]} onChange={e => { const template = e.target.value; if (template === "firstname.lastname" || template === "f.lastname") setPolicyDraft({ ...value, [key]: template }); setConfirmation(null); }}>
                    <option>firstname.lastname</option><option>f.lastname</option>
                  </select>
                </label>)}
              </div>
              <button className={confirmation === "policy" ? workspaceControlClass : workspacePrimaryClass} type="button" onClick={() => { setPolicyDraft({ ...value }); setConfirmation("policy"); }}>Review policy</button>
            </fieldset>}
            {confirmation === "policy" && value && <div className={inset}>
              <p>Apply these templates to future proposals? Confirm you’re authorized and have reviewed naming and notice requirements for students and minors.</p>
              <div className="flex flex-wrap gap-2">
                <button className={workspacePrimaryClass} disabled={pending} onClick={() => void run(async () => { await savePolicy({ schoolId, ...value, confirmed: true }); setPolicyDraft(null); setRequest(null); }, "Address templates saved for new proposals.")}>Confirm policy</button>
                <button className={workspaceControlClass} disabled={pending} onClick={() => setConfirmation(null)}>Cancel</button>
              </div>
            </div>}
          </div>
        </WorkspacePanel>
        {(data.permissions.policy || data.permissions.student) && <StudentLoginPolicy schoolId={schoolId} domains={domains} />}
      </div>
    </section>
    <WorkspacePanel compact title="Preview and approve an address">
      <div className={panelBody}>
        <PersistentFormDraftControls
          draft={persistentDraft}
          formTitle="institutional address review"
          isDirty={reviewDirty}
          excludedFieldsNotice="Drafts are private for 30 days and save only the selected person, names and address choices, not confirmations. Don’t enter provider credentials. Run a fresh check before approving."
          onDiscard={async () => { await persistentDraft.handleDiscardDraft(); resetReview(); setDraftInstanceKey(key => key + 1); }}
        />
        {!people.length && proposalPeople.status === "Exhausted" && <p className="text-ui-fg-muted">No eligible people. Complete onboarding or ask an admin to check the person’s membership.</p>}
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (personId) { setReviewedVersion(data.policy?.version ?? 0); setRequest({ personId, firstName, middleName, lastName, isMinor: minor, minorPrivacyRequested: privacy }); setConfirmation(null); } }}>
          {!data.policy && <p className="text-ui-fg-muted">Save an address policy before checking an address.</p>}
          <fieldset disabled={pending || !data.policy || data.policyDomainUnavailable || !defaultDomain || !people.length} className="min-w-0 space-y-3">
            <label className={label}>
              <span>Person</span>
              <select className={workspaceInputClass} required value={personId ?? ""} onChange={e => { const person = people.find(p => p.personId === e.target.value); setPersonId(person?.personId ?? null); const parts = person?.name.trim().split(/\s+/) ?? []; setFirstName(parts[0] ?? ""); setLastName(parts.length > 1 ? parts[parts.length - 1] : ""); setMiddleName(parts.slice(1, -1).join(" ")); setMinor(person?.kind === "student"); setPrivacy(false); invalidate(); }}>
                <option value="">Select a member</option>
                {personId && !selected && <option value={personId}>Person from draft — load more people to see their name</option>}
                {people.map(p => <option key={p.personId} value={p.personId}>{p.name} ({p.kind})</option>)}
              </select>
            </label>
            {selected?.kind === "unclassified" && <p role="alert" className="text-status-warning-fg">Confirm whether this person is a student or staff member before approving. Reviewing them requires both student and staff address permissions.</p>}
            <div className="grid gap-3 sm:grid-cols-3">
              {[{ label: "First name", value: firstName, set: setFirstName, required: true }, { label: "Middle name", value: middleName, set: setMiddleName, required: false }, { label: "Last name", value: lastName, set: setLastName, required: true }].map(input => <label className={label} key={input.label}>
                <span>{input.label}</span>
                <input className={workspaceInputClass} required={input.required} maxLength={100} value={input.value} onChange={e => { input.set(e.target.value); invalidate(); }} />
              </label>)}
            </div>
            <p className="text-ui-fg-muted">These names only shape the proposed address, not the person’s record. Review single names and transliterations manually.</p>
            <div className="space-y-2">
              <label className="flex items-start gap-2 text-sm font-medium text-ui-fg"><input type="checkbox" className="mt-0.5" checked={minor} onChange={e => { setMinor(e.target.checked); invalidate(); }} /> Review naming for a student or minor</label>
              <label className="flex items-start gap-2 text-sm font-medium text-ui-fg"><input type="checkbox" className="mt-0.5" checked={privacy} onChange={e => { setPrivacy(e.target.checked); invalidate(); }} /> Use a first initial for the minor’s privacy</label>
            </div>
            <button className={workspacePrimaryClass}>Check address</button>
          </fieldset>
        </form>
        {proposalPeople.status !== "Exhausted" && <button className={workspaceControlClass} disabled={proposalPeople.status === "LoadingMore"} onClick={() => proposalPeople.loadMore(25)}>{proposalPeople.status === "LoadingMore" ? "Loading people…" : "Load more people"}</button>}
        {request && !proposals && <p role="status" className="text-ui-fg-muted">Checking address…</p>}
        {request && proposal && <div className="space-y-3 rounded-lg border border-ui-border bg-ui-surface-subtle p-3">
          <div className="space-y-1">
            <h3 className="text-xs font-medium text-ui-fg-muted">{proposal.retainedExistingAddress ? "Existing address" : "Suggested address"}</h3>
            <p className="break-all font-mono font-semibold">{proposal.proposedEmail}</p>
            <p>{addressCheckCopy[proposal.reason] ?? proposal.reason}</p>
          </div>
          <p className="break-words text-ui-fg-muted">Possible addresses (not reserved): {proposal.alternatives.join(", ")}</p>
          <label className={label}>
            <span>Address before @</span>
            <input className={workspaceInputClass} disabled={pending} maxLength={64} value={localPart} onChange={e => { setManual(e.target.value); setConfirmation(null); }} />
          </label>
          <p className="text-ui-fg-muted">{!review ? "Checking the address…" : review.valid ? "Available in Melo. Approval checks again, including across branches using this domain. The provider doesn’t validate it." : addressCheckCopy[review.reason] ?? review.reason}</p>
          <label className={label}>
            <span>Link to an existing address (optional)</span>
            <select className={workspaceInputClass} disabled={pending} value={aliasOfMailboxId ?? ""} onChange={e => { const source = mailboxes.find(m => m._id === e.target.value && m.personId === request.personId); setAliasOfMailboxId(source?._id); setConfirmation(null); }}>
              <option value="">No link</option>
              {mailboxes.filter(m => m.personId === request.personId).map(m => <option key={m._id} value={m._id}>{m.email}</option>)}
            </select>
          </label>
          <p className="text-ui-fg-muted">Approval reserves a login-only address, not an inbox. Existing addresses stay reserved. Melo doesn’t set up external aliases or forwarding.</p>
          <button className={confirmation === "approval" ? workspaceControlClass : workspacePrimaryClass} disabled={pending || !review?.valid} onClick={() => { setApprovalEmail(review?.email ?? ""); setConfirmation("approval"); }}>Review approval</button>
          {confirmation === "approval" && <div className="space-y-2 border-t border-ui-border pt-3">
            {review?.email !== approvalEmail && <p role="alert">Candidate changed after review. Review the current address again before confirming.</p>}
            <p>Approve <strong className="break-all">{approvalEmail}</strong> as a login-only address? Confirm you’ve reviewed the recipient, any address conflict and privacy for students or minors.</p>
            <p className="text-ui-fg-muted">The person’s record, membership and existing login won’t change. Don’t send mail to this address.</p>
            <div className="flex flex-wrap gap-2">
              <button className={workspacePrimaryClass} disabled={pending || !review?.valid || review.email !== approvalEmail} onClick={() => void run(async () => { if (!review?.valid || review.email !== approvalEmail) return; const closure = await persistentDraft.prepareSubmission(); try { await approve({ schoolId, personId: request.personId, email: approvalEmail, expectedPolicyVersion: reviewedVersion, aliasOfMailboxId, isMinor: request.isMinor, minorPrivacyRequested: request.minorPrivacyRequested, ...(closure ? { draftId: closure.draftId, expectedDraftRevision: closure.expectedRevision } : {}) }); persistentDraft.submissionSucceeded(); resetReview(); setDraftInstanceKey(key => key + 1); } catch (error) { persistentDraft.submissionFailed(); throw error; } }, "Login-only address approved. No inbox was created.")}>Confirm login-only approval</button>
              <button className={workspaceControlClass} disabled={pending} onClick={() => setConfirmation(null)}>Cancel</button>
            </div>
          </div>}
        </div>}
      </div>
    </WorkspacePanel>

    <WorkspacePanel compact title="Recorded addresses">
      <div className={panelBody}>
        <p className="text-ui-fg-muted">Suspended or archived addresses are never reused. Status changes stay in Melo and don’t affect external mailboxes. Mailbox badges show the last recorded state, not current delivery or access.</p>
        {!mailboxes.length && staffMailboxes.status === "Exhausted" && studentMailboxes.status === "Exhausted" && legacyMailboxes.status === "Exhausted" && <p>No approved addresses.</p>}
        {mailboxes.length > 0 && <ul className="space-y-2">
          {mailboxes.map(mailbox => <li key={mailbox._id} className="space-y-2 rounded-lg border border-ui-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <p className="break-all font-semibold">{mailbox.email}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge label={mailboxLabels[mailbox.state]} />
                  <StatusBadge {...mailboxStatusBadges[mailbox.status]} />
                  {mailbox.providerType !== "none" && <span className="text-xs text-ui-fg-muted">{providerNames[mailbox.providerType]}</span>}
                </div>
              </div>
              {(mailbox.kind === "student" ? data.permissions.student : data.permissions.lifecycle) && mailbox.status !== "archived" && <div className="flex flex-wrap gap-2">
                {(["suspend", "archive"] as const).map(action => <button className={workspaceControlClass} key={action} disabled={pending || (action === "suspend" && mailbox.status === "suspended")} onClick={() => setDeparture({ mailboxId: mailbox._id, action })}>{action === "suspend" ? "Record suspension" : "Record archive"}</button>)}
              </div>}
            </div>
            {mailbox.aliasOfMailboxId && <p className="text-ui-fg-muted">Linked to an existing address in Melo. The original stays reserved. This isn’t an external alias.</p>}
            {mailbox.reconciliationRequired && <p role="alert" className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-2 text-status-warning-fg">
              <strong>Provider status needs review.</strong> {mailbox.failureClass === "transient" ? "A temporary failure was recorded." : mailbox.failureClass === "permanent" ? "A permanent failure was recorded." : "The provider outcome is unknown."} An authorized operator must review the provider record. Melo can’t retry the operation.
            </p>}
            {departure?.mailboxId === mailbox._id && <div className={inset}>
              <p>{departure.action === "suspend" ? "Suspend" : "Archive"} <strong className="break-all">{mailbox.email}</strong> in Melo? The address stays reserved for the same person. This does not revoke provider or Melo login access.</p>
              <div className="flex flex-wrap gap-2">
                <button className={workspacePrimaryClass} disabled={pending} onClick={() => void run(() => lifecycle(departure), "Address status saved in Melo. No account access changed.")}>{departure.action === "suspend" ? "Confirm suspension" : "Confirm archive"}</button>
                <button className={workspaceControlClass} disabled={pending} onClick={() => setDeparture(null)}>Cancel</button>
              </div>
            </div>}
          </li>)}
        </ul>}
        {(staffMailboxes.status === "CanLoadMore" || studentMailboxes.status === "CanLoadMore" || legacyMailboxes.status === "CanLoadMore") && <button className={workspaceControlClass} onClick={() => { if (staffMailboxes.status === "CanLoadMore") staffMailboxes.loadMore(25); if (studentMailboxes.status === "CanLoadMore") studentMailboxes.loadMore(25); if (legacyMailboxes.status === "CanLoadMore") legacyMailboxes.loadMore(25); }}>Load more addresses</button>}
      </div>
    </WorkspacePanel>
  </main>;
}
