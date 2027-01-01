"use client";

import { useDirtyForm } from "@school/shared/drafts";
import { PageHeader, StatusBadge, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { encodeSiteUploadMetadata } from "@school/shared/site-upload-metadata";
import { appToast } from "@school/shared/toast";

import { useEffect, useState } from "react";
import { useAction, useConvex, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { copyableAdminLogo } from "@/site-logo-copy";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { siteManifest, validateSiteContent, type SiteContentV1, type PreviewSiteV1 } from "@school/shared/site-manifests";
import { useAuth } from "@/AuthProvider";
import { isConvexConfigured } from "@/convex-runtime";
import { SettingsNavigationTabs } from "../components/SettingsNavigationTabs";
import { editorialFieldLabel } from "./editorial-labels";

const pageLabels = new Map([["home", "Homepage"], ["about", "About page"], ["contact", "Contact page"]]);

const sites = api.functions.sites;
const input = workspaceInputClass;
const button = workspaceControlClass;
const empty: SiteContentV1 = { fields: [], routeSeo: [] };
type View = Awaited<ReturnType<ReturnType<typeof useAction<typeof sites.management.schoolView>>>>;

function siteErrorKind(error: unknown) {
  const message = error instanceof ConvexError && typeof error.data === "string"
    ? error.data : error instanceof Error ? error.message : "";
  if (/\b(?:Site settings access denied|Not found or access denied)\b/.test(message)) return "denied";
  if (/\bDRAFT_VERSION_CONFLICT\b/.test(message)) return "conflict";
  return "unknown";
}

function actionErrorMessage(error: unknown) {
  const kind = siteErrorKind(error);
  if (kind === "denied") return "You don't have permission to do this for this school.";
  if (kind === "conflict") return "Someone else changed this draft. Your edits are still here. Copy them before reloading.";
  switch (error instanceof Error ? error.message : "") {
    case "No accessible Admin logo for this school": return "No accessible Admin logo for this school.";
    case "Image upload denied": return "The image couldn't be uploaded. Check the file and try again.";
    case "Choose a future expiry within 366 days": return "Choose an expiry date within the next 366 days.";
    case "Select the actual authorization source": return "Select the authorization source.";
    case "Select child classification before approval": return "Select a child classification before approving.";
    default: return "We couldn't complete this action. Check the current status before trying again.";
  }
}

export default function SiteSettingsPage() {
  const { workspaceAccess } = useAuth();
  if (!isConvexConfigured()) return <p role="alert">Site settings require a configured private backend.</p>;
  if (workspaceAccess?.state !== "ready") return <p role="alert">School settings access unavailable.</p>;
  return <SiteEditor key={workspaceAccess.branch.schoolId} schoolId={workspaceAccess.branch.schoolId as Id<"schools">} />;
}

function SiteEditor({ schoolId }: { schoolId: Id<"schools"> }) {
  const convex = useConvex();
  const read = useAction(sites.management.schoolView);
  const save = useMutation(sites.content.saveDraft);
  const preview = useAction(sites.content.previewDraft);
  const validate = useAction(sites.content.validateDraft);
  const publish = useMutation(sites.content.publishDraft);
  const revert = useMutation(sites.content.revertToDraft);
  const candidate = useAction(sites.evidence.getFieldCandidate);
  const approve = useMutation(sites.evidence.approveCandidate);
  const requestDomain = useMutation(sites.domains.requestDomain);
  const instructions = useMutation(sites.domains.getInstructions);
  const rotate = useMutation(sites.domains.rotateChallenge);
  const [view, setView] = useState<View | null>(null);
  const [content, setContent] = useState<SiteContentV1>(empty);
  const [version, setVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [loadError, setLoadError] = useState<"denied" | "failed" | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draftPreview, setDraftPreview] = useState<PreviewSiteV1 | null>(null);
  const [review, setReview] = useState<Awaited<ReturnType<typeof candidate>> | null>(null);
  const [assetCandidate, setAssetCandidate] = useState<{ kind: "asset_rights" | "asset_child_applicability" | "asset_child_consent"; assetId: Id<"schoolSiteAssets">; expectedChecksum: string; classification?: "no_children" | "contains_children" } | null>(null);
  const [reference, setReference] = useState("");
  const [expiry, setExpiry] = useState("");
  const [lifetime, setLifetime] = useState<"dated" | "until_revoked">("dated");
  const [sourceKind, setSourceKind] = useState<"owner_attestation" | "document_review" | "">("");
  const [confirmed, setConfirmed] = useState(false);
  const [hostname, setHostname] = useState("");
  const [intent, setIntent] = useState<"canonical" | "redirect">("canonical");
  const [txt, setTxt] = useState<{recordName: string; recordValue: string; expiresAt: number | null} | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState("");
  const [decorative, setDecorative] = useState(false);
  const [uploadKind, setUploadKind] = useState<"hero" | "logo" | "favicon" | "gallery" | "staff" | "facility" | "social_share">("hero");
  const [validation, setValidation] = useState<boolean | null>(null);
  useDirtyForm({
    name: "School website",
    isDirty: dirty || Boolean(file || alt || hostname || reference || expiry || confirmed),
    discard: () => setDirty(false),
  });
  async function load(replace = false) {
    const result = await read({ schoolId });
    setView(result);
    if (replace) { setContent(result.draft?.content ?? empty); setVersion(result.draft?.version ?? 0); setDirty(false); }
  }
  useEffect(() => {
    let alive = true;
    read({ schoolId }).then(result => {
      if (!alive) return;
      setView(result);
      setContent(result.draft?.content ?? empty);
      setVersion(result.draft?.version ?? 0);
    }).catch((error: unknown) => {
      if (alive) setLoadError(siteErrorKind(error) === "denied" ? "denied" : "failed");
    });
    return () => { alive = false; };
  }, [read, schoolId, loadAttempt]);
  async function run(fn: () => Promise<unknown>, reload = true) {
    setBusy(true); setError("");
    try { await fn(); if (reload) await load(); } catch (error) { setError(actionErrorMessage(error)); } finally { setBusy(false); }
  }
  const manifest = view?.profile ? siteManifest(view.profile.rendererKey ?? "", view.profile.rendererSchemaVersion ?? "") : null;
  function textField(fieldId: string, value: string) {
    setContent(old => ({ ...old, fields: [...old.fields.filter(f => f.fieldId !== fieldId), ...(value ? [{ fieldId, value: { kind: "text" as const, value } }] : [])] })); setDirty(true); setValidation(null);
  }
  async function uploadPrivately(image: File, kind: typeof uploadKind) {
    const response = await fetch("/api/site-assets/upload", {method:"POST",body:image,headers:{"Content-Type":image.type,"X-Site-School":schoolId,"X-Site-Kind":kind,...encodeSiteUploadMetadata(image.name,alt),"X-Site-Decorative":String(decorative)}});
    if (!response.ok) throw Error("Image upload denied");
    const result: unknown = await response.json();
    if (!result || typeof result !== "object" || !("assetId" in result) || typeof result.assetId !== "string") throw Error("Invalid upload response");
    return result.assetId;
  }
  const needsSensitive = !!manifest && (content.fields.some(f => f.value.kind === "asset_ref" || manifest.fields.find(def => def.fieldId === f.fieldId)?.evidence === "sensitive_public") || content.routeSeo.some(seo => seo.shareAssetId));
  if (!view) return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="School settings / Website" title="School website" />
    <SettingsNavigationTabs />
    {!loadError ? <p role="status">Loading private site settings…</p> : (
      <WorkspacePanel compact title="Site settings unavailable">
        <div className="space-y-3 border-t border-ui-border p-3.5 text-sm">
          <p role="alert">{loadError === "denied"
            ? "Site settings access is not granted for your account at this school."
            : "We couldn't load the site settings. Please try again."}</p>
          {loadError === "failed" && <button className={button} onClick={() => {
            setLoadError(null);
            setLoadAttempt(attempt => attempt + 1);
          }}>Retry</button>}
        </div>
      </WorkspacePanel>
    )}
  </main>;
  return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="School settings / Website" title="School website"
      description="Edit a private draft. Saving here does not update the public website or sync Static Sites." />
    <SettingsNavigationTabs />
    <p>Managed site settings are private. Drafts never update the published site. Reviewers must record the actual authorization source before approval.</p>
    {error && <p role="alert" className="text-status-error-fg">{error}</p>}
    {!manifest ? <p role="alert">No managed renderer is provisioned. Ask a platform operator to provision an approved renderer. This school cannot choose or change it.</p> : <>
      <p>Renderer: {manifest.rendererKey} / {manifest.schemaVersion}. Status: {view.profile?.status}.{view.canEdit ? ` Draft version: ${version}. ${dirty ? "Unsaved changes" : "Saved view"}.` : ""}</p>
      <div className="grid items-start gap-3.5 xl:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
      {(view.canEdit || view.draft) && <WorkspacePanel compact title="Website draft"><div className="space-y-3 border-t border-ui-border p-3.5 text-sm">
        {view.canEdit && <>
        {manifest.fields.filter(f => f.kind === "text").map(f => <label key={f.fieldId} className="block">{editorialFieldLabel(f.fieldId)}{f.required ? " (required)" : ""}
          <textarea className={input} maxLength={f.maxLength} value={content.fields.find(item => item.fieldId === f.fieldId)?.value.kind === "text" ? (content.fields.find(item => item.fieldId === f.fieldId)?.value as {kind:"text";value:string}).value : ""} onChange={e => textField(f.fieldId, e.target.value)} /></label>)}
        {manifest.fields.filter(f => f.kind === "asset_ref").map(f => { const selected = content.fields.find(item => item.fieldId === f.fieldId)?.value; return <label key={f.fieldId} className="block">{editorialFieldLabel(f.fieldId)}{f.required ? " (required)" : " (optional)"}
          <select className={input} value={selected?.kind === "asset_ref" ? selected.assetId : ""} onChange={e => { const id = e.target.value; setContent(old => ({...old,fields:[...old.fields.filter(item => item.fieldId !== f.fieldId), ...(id ? [{fieldId:f.fieldId,value:{kind:"asset_ref" as const,assetId:id}}] : [])]})); setDirty(true); setValidation(null); }}><option value="">{f.fieldId === "site_favicon" ? "Use published school logo" : "No image"}</option>{view.assets.filter(a => a.kind === f.assetKind && a.status !== "retired").map(a => <option key={a.id} value={a.id}>{a.fileName} ({a.rightsStatus})</option>)}</select></label>; })}
        <h3 className="font-semibold">Search appearance</h3>{manifest.routes.map(route => { const seo = content.routeSeo.find(s => s.routeId === route.routeId); return <div key={route.routeId}><p>{route.path}</p>{(["title", "description"] as const).map(key => <label key={key} className="block">{pageLabels.get(route.routeId) ?? route.path} search {key}<input className={input} maxLength={key === "title" ? 120 : 300} value={seo?.[key] ?? ""} onChange={e => { const value = e.target.value; setContent(old => ({...old, routeSeo: [...old.routeSeo.filter(s => s.routeId !== route.routeId), {routeId:route.routeId,...seo,[key]:value || undefined}]})); setDirty(true); }} /></label>)}</div>; })}
        <button className={button} disabled={busy} onClick={() => run(async () => { validateSiteContent(content,manifest); const result = await save({schoolId,content:content as Parameters<typeof save>[0]["content"],expectedDraftVersion:version}); setVersion(result.draftVersion); setDirty(false); appToast.success("Draft saved. The public website has not changed. Changed facts may need fresh approval."); })}>Save draft</button>
        <p className="text-xs text-ui-fg-muted">Saving does not publish or change the domain.</p>
        </>}
        {!view.canEdit && view.draft && <div aria-label="Saved draft content"><p>Read-only saved draft, version {version}. Your grants do not allow content editing.</p>{content.fields.map(f => <p key={f.fieldId}>{editorialFieldLabel(f.fieldId)}: {f.value.kind === "text" ? f.value.value : f.value.kind === "asset_ref" ? f.value.assetId : "Typed value"}</p>)}</div>}
        {view.canPreview && <button className={button} disabled={busy} onClick={() => run(async () => { const result = await preview({schoolId}); setDraftPreview(result); }, false)}>Preview saved draft</button>}
        {(view.canPublish || view.canPreview) && <button className={button} disabled={busy} onClick={() => run(async () => { const result = await validate({schoolId}); setValidation(result.valid); }, false)}>Check publication gates</button>}
        {validation !== null && <p role="status">{validation ? "Evidence check passed for this draft at check time. Publish rechecks it." : "Blocked. Check identity reviewer, image rights, child applicability/consent, expiry and publisher independence."}</p>}
        {view.canPublish && needsSensitive && !view.canPublishSensitive && <p role="alert">This draft needs a separate site.publish.sensitive grant. Standard publication alone cannot publish these facts or images.</p>}
        {view.canPublish && <button className={workspacePrimaryClass} disabled={busy || dirty || !view.draft || (needsSensitive && !view.canPublishSensitive)} onClick={() => run(async () => { if (!window.confirm("Publish this saved draft? Current evidence and reviewer independence will be checked again.")) return; const result = await publish({schoolId,expectedDraftVersion:version}); setVersion(result.draftVersion); appToast.success("Publication created. Domain activation is separate."); })}>Publish saved draft</button>}
      </div></WorkspacePanel>}
      {(view.canPreview || draftPreview) && <WorkspacePanel compact title="Private preview">
        <div className="space-y-2 border-t border-ui-border p-3.5 text-sm">
          {draftPreview ? <div className="space-y-2 rounded-lg border border-ui-border bg-ui-surface-subtle p-3">
            <StatusBadge tone="neutral" label="Private draft · Not published" />
            <p className="text-ui-fg-muted">Only authorized staff can see this preview. It has no public link.</p>
            {draftPreview.fields.map(f => <p key={f.fieldId}>{editorialFieldLabel(f.fieldId)}: {f.value.kind === "text" ? f.value.value : f.value.kind === "asset_placeholder" ? f.value.message : "Private value"}</p>)}
          </div> : <p className="text-ui-fg-muted">Open a preview to see the last saved draft. Unsaved changes won’t appear.</p>}
        </div>
      </WorkspacePanel>}
      </div>
      {(view.canEdit || view.canReview) && <WorkspacePanel compact title="Image upload and rights"><div className="space-y-2 border-t border-ui-border p-3.5 text-sm"><p>Uploads stay private. A separate reviewer must check usage rights, whether children appear and, if they do, consent.</p>
        {view.canEdit && <>
        <label className="block">Image type<select className={input} value={uploadKind} onChange={e => setUploadKind(e.target.value as typeof uploadKind)}>{["hero","logo","favicon","gallery","staff","facility","social_share"].map(k => <option key={k}>{k}</option>)}</select></label>
        <label className="block">Image file<input type="file" accept="image/png,image/jpeg" onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
        <label className="block">Alternative text<input className={input} value={alt} onChange={e => setAlt(e.target.value)} /></label><label><input type="checkbox" checked={decorative} onChange={e => setDecorative(e.target.checked)} /> Decorative image</label>
        <button className={button} disabled={!file || busy} onClick={() => run(async () => { if (!file) return; await uploadPrivately(file, uploadKind); appToast.success("Image received privately. Request rights and child review before publication."); })}>Upload privately</button>
        <p>Copying the Admin logo is optional. It uploads a separate private website asset, not a live branding link. For school_logo, enter alternative text and leave Decorative image off before copying.</p>
        <button className={button} disabled={busy} onClick={() => run(async () => {
          if (!window.confirm("Copy this school's current Admin logo into a private website asset? Website rights review and publication are still required.")) return;
          const branding = await convex.query(api.functions.academic.schoolBranding.getCurrentSchoolBranding, {schoolId});
          if (!branding || branding.schoolId !== schoolId || !branding.logoUrl) throw Error("No accessible Admin logo for this school");
          const image = await copyableAdminLogo(branding.logoUrl);
          await uploadPrivately(image, "logo");
          appToast.success("Admin logo copied privately. Select it as the website logo, then save the draft and request independent review.");
        })}>Copy Admin logo privately</button>
        </>}
        {view.assets.map(a => <div key={a.id} className="border border-ui-border p-2"><p>{a.fileName}, {a.kind}, {a.status}, rights {a.rightsStatus}, children {a.childApplicability}{a.rightsExpiresAt ? `, rights expire ${new Date(a.rightsExpiresAt).toLocaleDateString()}` : ""}</p><p>Checksum for reviewer: {a.checksum}</p>{view.canReview && (["asset_rights","asset_child_applicability","asset_child_consent"] as const).map(kind => <button className={button} key={kind} onClick={() => { setReview(null); setAssetCandidate({kind,assetId:a.id,expectedChecksum:a.checksum,classification:undefined}); setConfirmed(false); }}>{kind.replaceAll("_"," ")}</button>)}</div>)}
      </div></WorkspacePanel>}
      {view.canReview && <WorkspacePanel compact title="Independent fact review"><div className="space-y-2 border-t border-ui-border p-3.5 text-sm"><p>The reviewer must hold a separate school-wide privacy.approve grant. Do not self-approve a fact you will publish.</p>{manifest.fields.filter(f => f.evidence).map(f => <button className={button} key={f.fieldId} disabled={busy} onClick={() => run(async () => { const result = await candidate({schoolId,fieldId:f.fieldId}); setReview(result); setAssetCandidate(null); setConfirmed(false); }, false)}>Review {editorialFieldLabel(f.fieldId).toLowerCase()}</button>)}
        {(review || assetCandidate) && <div className="border border-ui-border p-3 space-y-2"><h3 className="font-semibold">Approval candidate</h3>{review ? <p>{editorialFieldLabel(review.fieldId)}: {review.value.kind === "text" ? review.value.value : "Typed value"}. Class {review.evidenceClass}. SHA-256 digest {review.digest}</p> : <><p>{assetCandidate?.kind}, asset {assetCandidate?.assetId}, server storage checksum {assetCandidate?.expectedChecksum}</p>{assetCandidate?.kind === "asset_child_applicability" && <label>Child classification<select className={input} value={assetCandidate.classification ?? ""} onChange={e => { setConfirmed(false); setAssetCandidate({...assetCandidate,classification:e.target.value as "no_children" | "contains_children"}); }}><option value="" disabled>Select after reviewing the image</option><option value="no_children">No children</option><option value="contains_children">Contains children, consent required</option></select></label>}</>}
          <label className="block">Independent source reference<input className={input} value={reference} maxLength={500} onChange={e => { setReference(e.target.value); setConfirmed(false); }} /></label><label className="block">Authorization source<select className={input} value={sourceKind} onChange={e => { setSourceKind(e.target.value as typeof sourceKind); setConfirmed(false); }}><option value="">Select the actual source</option><option value="owner_attestation">Owner attestation</option><option value="document_review">Reviewed documentation</option></select></label>
          <label className="block">Approval lifetime<select className={input} value={lifetime} onChange={e => { setLifetime(e.target.value as typeof lifetime); setConfirmed(false); }}><option value="dated">Dated authorization</option><option value="until_revoked">Until revoked</option></select></label>
          {lifetime === "dated" ? <label className="block">Approval expires on<input className={input} type="date" value={expiry} onChange={e => { setExpiry(e.target.value); setConfirmed(false); }} /></label> : <p>Use only when the source has no end date. Revocation and exact-value review still apply.</p>}
          <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> {sourceKind === "owner_attestation" ? "I record the owner's authorization for this exact value or image checksum. I am not claiming to have inspected consent documents." : "I inspected the referenced documentation for this exact value or image checksum."} {lifetime === "until_revoked" ? "The authorization has no end date and remains valid until revoked." : "The entered date is the authorization's actual end date."}</label>
          <button className={button} disabled={busy || !confirmed || reference.trim().length < 8 || !sourceKind || (lifetime === "dated" && !expiry) || (assetCandidate?.kind === "asset_child_applicability" && !assetCandidate.classification)} onClick={() => run(async () => { const expiresAt = lifetime === "dated" ? new Date(`${expiry}T23:59:59Z`).getTime() : undefined; if (expiresAt !== undefined && (!Number.isFinite(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 366 * 86400_000)) throw Error("Choose a future expiry within 366 days"); if (!sourceKind) throw Error("Select the actual authorization source"); const c = review ? {kind:"field" as const,fieldId:review.fieldId,expectedDigest:review.digest} : assetCandidate?.kind === "asset_child_applicability" ? {kind:"asset_child_applicability" as const,assetId:assetCandidate.assetId,expectedChecksum:assetCandidate.expectedChecksum,classification:assetCandidate.classification!} : assetCandidate?.kind === "asset_rights" ? {kind:"asset_rights" as const,assetId:assetCandidate.assetId,expectedChecksum:assetCandidate.expectedChecksum} : assetCandidate ? {kind:"asset_child_consent" as const,assetId:assetCandidate.assetId,expectedChecksum:assetCandidate.expectedChecksum} : null; if (!c || (c.kind === "asset_child_applicability" && !assetCandidate?.classification)) throw Error("Select child classification before approval"); await approve({schoolId,candidate:c,evidenceReference:reference,expiresAt,...(lifetime === "until_revoked" ? {validity:"until_revoked" as const} : {}),sourceKind,confirmed:true}); setReview(null); setAssetCandidate(null); setConfirmed(false); appToast.success("Evidence recorded; publication rechecks expiry and publisher independence."); })}>Record independent approval</button></div>}
      </div></WorkspacePanel>}
      {view.publications.length > 0 && <WorkspacePanel compact title="Publication history"><div className="space-y-2 border-t border-ui-border p-3.5 text-sm"><p>Latest 20. Revert clones a publication into a private draft and never changes live content until it is reapproved and published.</p>{view.publications.map(r => <p key={r.id}>Revision {r.revisionNumber} {r.publishedAt ? new Date(r.publishedAt).toLocaleString() : ""} {r.current ? "(current)" : ""} {view.canRevert && <button className={button} disabled={busy} onClick={() => run(async () => { if (!window.confirm("Replace your current private draft with a clone of this publication?")) return; await revert({schoolId,sourceRevisionId:r.id}); await load(true); })}>Clone as draft</button>}</p>)}</div></WorkspacePanel>}
      {view.canRequestDomain && <WorkspacePanel compact title="Domain request"><div className="space-y-2 border-t border-ui-border p-3.5 text-sm"><p>A domain request does not activate traffic. Give the TXT record to the DNS owner. Keep the TXT record installed. New proofs stay valid while authoritative DNS and routing checks pass. Routine checks are automatic; rotating proof is a separate disruptive security operation.</p><label className="block">Hostname, without scheme or port<input className={input} value={hostname} onChange={e => setHostname(e.target.value)} /></label><label className="block">Intent<select className={input} value={intent} onChange={e => setIntent(e.target.value as typeof intent)}><option value="canonical">Canonical</option><option value="redirect">Redirect alias</option></select></label><button className={button} disabled={busy} onClick={() => run(async () => { const result = await requestDomain({schoolId,hostname,canonicalIntent:intent}); setTxt(result); })}>Request hostname</button>
        {view.domains.map(d => <div className="border border-ui-border p-2" key={d.id}><p>{d.hostname}: {d.status}. {d.ownershipProofPolicy === "persistent_authoritative_v1" ? "Persistent TXT proof. Keep the record installed; automatic checks must remain current." : `Legacy finite proof. ${d.expiresAt ? `Expires ${new Date(d.expiresAt).toLocaleString()}.` : "No valid deadline recorded."} ${d.renewalRequired ? "Renewal required. Ask an operator about adoption before expiry, or explicitly rotate." : "An operator can adopt persistent proof after a fresh readiness check."}`}</p><button className={button} disabled={busy} onClick={() => run(async () => { const data = await instructions({schoolId,domainId:d.id}); setTxt(data.recordName && data.recordValue ? {recordName:data.recordName,recordValue:data.recordValue,expiresAt:data.expiresAt} : null); },false)}>Show TXT instructions</button><button className={button} disabled={busy} onClick={() => run(async () => { if (!window.confirm("Rotate proof? Active traffic will stop until fresh checks and operator activation.")) return; setTxt(await rotate({schoolId,domainId:d.id})); })}>Rotate TXT proof</button></div>)}
        {txt && <p role="status">Publish TXT {txt.recordName} = {txt.recordValue}. {txt.expiresAt ? `Legacy proof expires ${new Date(txt.expiresAt).toLocaleString()}.` : "Persistent proof. Keep this TXT record installed."} The platform operator must check DNS, routing, TLS and deployment marker before activation.</p>}
      </div></WorkspacePanel>}
    </>}
  </main>;
}
