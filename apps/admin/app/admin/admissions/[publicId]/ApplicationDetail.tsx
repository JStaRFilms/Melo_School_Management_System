"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { Id } from "@school/convex/_generated/dataModel";
import { getAdminWorkspaceAccess, getWorkspaceModuleDenial, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { useAuth } from "@/AuthProvider";
import { useAdminFeatures } from "@/AdminWorkspaceFrame";
import { PageHeader, WorkspaceDialog, workspaceContentClass, StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  executeAcceptedConversionRef, getAdmissionNumberPolicyRef, getApplicationDetailRef, getApplicationWorkflowRef, getConversionWorkflowRef, getDecisionWorkflowRef, getDocumentAccessRef, recordDocumentReviewRef, requestChangesRef, resolveApplicationByPublicIdRef, revealSensitiveApplicationDetailRef,
  type DocumentMetadata,
} from "@school/convex/functions/admissions/refs";
import { admissionsAdminErrorMessage } from "../admissions-errors";
import { applicationStatus } from "../admissions-model";
import { admissionsPath, validatedWaitlistReturn } from "../capacity/navigation";
import { DecisionWorkflowSection } from "./DecisionWorkflowSection";
export { admissionsAdminErrorMessage } from "../admissions-errors";

const inputClass = workspaceInputClass;
const buttonClass = workspacePrimaryClass;
const secondaryButtonClass = workspaceControlClass;
const dangerButtonClass = "inline-flex items-center justify-center rounded-lg border border-status-error-border bg-ui-surface px-4 py-2 text-sm font-semibold text-status-error-fg shadow-sm transition hover:bg-status-error-bg hover:border-status-error-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-error-border focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

function message(error: unknown) { return admissionsAdminErrorMessage(error); }
function statusLabel(value: string) { return value.replaceAll("_", " "); }

export function openAdminAdmissionsDocument(url: string, openedWindow?: Window | null) {
  if (!/^\/api\/admissions\/documents\/[a-f0-9]{64}$/.test(url)) throw new Error("Checked document access is unavailable.");
  if (openedWindow) openedWindow.location.assign(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

function reserveDocumentWindow() {
  const openedWindow = window.open("about:blank", "_blank");
  if (openedWindow) openedWindow.opener = null;
  return openedWindow;
}

export function ApplicationDetail({ publicId, returnTo }: { publicId: string; returnTo?: string }) {
  const { workspaceAccess } = useAuth();
  const features = useAdminFeatures();
  const ready = workspaceAccess?.state === "ready" ? workspaceAccess : null;
  const schoolId = ready?.branch.schoolId as Id<"schools"> | undefined;
  const waitlistReturn = validatedWaitlistReturn(returnTo);
  const canOpenCapacity = Boolean(
    ready &&
    getAdminWorkspaceAccess("/admin/admissions/capacity", workspaceAccess, true).state === "allowed" &&
    !getWorkspaceModuleDenial("admin", "/admin/admissions/capacity", features),
  );
  const backToWaitlist = canOpenCapacity && waitlistReturn && waitlistReturn.school === schoolId ? waitlistReturn.href : null;
  const canSensitive = hasEffectiveCapability(workspaceAccess, "enrollment.applications.view_sensitive");
  const canReviewDocuments = hasEffectiveCapability(workspaceAccess, "enrollment.documents.review");
  const canManage = hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage");
  const canDecide = hasEffectiveCapability(workspaceAccess, "enrollment.decisions.record");
  const canOverrideNumber = hasEffectiveCapability(workspaceAccess, "enrollment.admissions.override_number");
  const [classId, setClassId] = useState("");
  const resolved = useQuery(resolveApplicationByPublicIdRef, schoolId ? { schoolId, publicId } : "skip");
  const detail = useQuery(getApplicationDetailRef, schoolId && resolved ? { schoolId, applicationId: resolved.applicationId } : "skip");
  const basicWorkflow = useQuery(getApplicationWorkflowRef, schoolId && resolved ? { schoolId, applicationId: resolved.applicationId } : "skip");
  const [revealed, setSensitive] = useState<Awaited<ReturnType<typeof reveal>> | null>(null);
  const currentReveal = canSensitive && revealed && revealed.context.snapshotId === detail?.context.snapshotId ? revealed : null;
  const decisionWorkflow = useQuery(getDecisionWorkflowRef, schoolId && resolved ? { schoolId, applicationId: resolved.applicationId, evaluationLimit: 20, revealAuditId: currentReveal?.revealAuditId } : "skip");
  const sensitive = decisionWorkflow?.readiness.blockers.includes("SENSITIVE_REVIEW_REQUIRED") ? null : currentReveal;
  const workflow = sensitive?.workflow ?? basicWorkflow;
  const canConvert = canManage && canDecide;
  const conversionWorkflow = useQuery(getConversionWorkflowRef, schoolId && resolved && canConvert ? { schoolId, applicationId: resolved.applicationId } : "skip");
  const selectedConversionClass = conversionWorkflow?.classes.find((item) => item.classId === classId);
  const admissionNumbering = useQuery(getAdmissionNumberPolicyRef, schoolId && selectedConversionClass ? { schoolId, level: selectedConversionClass.level } : "skip");
  const reveal = useMutation(revealSensitiveApplicationDetailRef), requestChanges = useMutation(requestChangesRef), convert = useMutation(executeAcceptedConversionRef);

  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedFields, setSelectedFields] = useState<string[]>([]), [selectedRequirements, setSelectedRequirements] = useState<Id<"admissionsDocumentRequirements">[]>([]);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionReason, setCorrectionReason] = useState(""), [correctionMessage, setCorrectionMessage] = useState("");
  const [admissionNumber, setAdmissionNumber] = useState(""), [familyKind, setFamilyKind] = useState<"create" | "existing">("create"), [familyName, setFamilyName] = useState(""), [familyId, setFamilyId] = useState("");
  const [overrideReason, setOverrideReason] = useState(""), [overrideConfirmed, setOverrideConfirmed] = useState(false), [keepCounterConfirmed, setKeepCounterConfirmed] = useState(false);
  const [confirmConversion, setConfirmConversion] = useState(false);

  async function run(label: string, operation: () => Promise<unknown>) { setBusy(true); setFeedback(`${label}…`); try { await operation(); setFeedback(`${label} completed.`); appToast.success(`${label} completed`); } catch (error) { const text = message(error); setFeedback(text); appToast.error(`${label} failed`, { description: text }); } finally { setBusy(false); } }
  function runConversion() {
    setConfirmConversion(false);
    if (!conversionWorkflow || !schoolId || !resolved || !selectedConversionClass || !admissionNumbering) return;
    const idempotencyKey = conversionWorkflow.conversion?.idempotencyKey ?? crypto.randomUUID();
    const manualOverride = Boolean(admissionNumbering.policy && admissionNumber.trim());
    const numberingArgs = manualOverride
      ? { overrideReason: overrideReason.trim(), overrideConfirmed, overrideCounterDecision: "keep" as const }
      : admissionNumbering.policy
        ? { numberingVersion: admissionNumbering.version, numberingFormatVersion: admissionNumbering.formatVersion ?? undefined, numberingCounterKey: admissionNumbering.counter?.key, numberingCounterVersion: admissionNumbering.counter?.configVersion, numberingSessionId: admissionNumbering.activeSessionId ?? undefined, numberingResetPeriod: admissionNumbering.resetPeriod ?? undefined }
        : {};
    const selectedFamily = conversionWorkflow.families.find((item) => item.familyId === familyId);
    const familyResolution = familyKind === "existing"
      ? selectedFamily ? { kind: "existing" as const, familyId: selectedFamily.familyId } : null
      : { kind: "create" as const, ...(familyName ? { familyName } : {}) };
    if (!familyResolution) return;
    void run(conversionWorkflow.conversion?.state === "failed_retryable" ? "Conversion retry" : "Conversion start", () => convert({ schoolId, applicationId: resolved.applicationId, idempotencyKey, classId: selectedConversionClass.classId, admissionNumber: admissionNumber.trim(), familyResolution, ...numberingArgs }));
  }
  const numberingPolicyConfigured = Boolean(admissionNumbering?.policy);
  const manualNumberingReady = Boolean(admissionNumber.trim()) && (!numberingPolicyConfigured || (canOverrideNumber && overrideReason.trim().length >= 8 && overrideConfirmed && keepCounterConfirmed));
  const automaticNumberingReady = numberingPolicyConfigured && !admissionNumber.trim() && Boolean(admissionNumbering?.preview && admissionNumbering.formatVersion && admissionNumbering.counter && admissionNumbering.activeSessionId && admissionNumbering.resetPeriod);
  const conversionNumberingReady = admissionNumbering !== undefined && (manualNumberingReady || automaticNumberingReady);
  const returnLink = <Link className={secondaryButtonClass} href={backToWaitlist ?? admissionsPath}>
    {backToWaitlist ? "Back to waitlist" : "Back to application queue"}
  </Link>;
  if (resolved === null) return <main className={workspaceContentClass}><PageHeader tone="first-bell" title="Application unavailable" description="The reference was not found or is outside this school." actions={returnLink} /></main>;
  if (!detail || !basicWorkflow || !workflow || !decisionWorkflow || !resolved || !schoolId) return <main className={workspaceContentClass}><p role="status" className="text-sm text-ui-fg-muted">Loading application…</p></main>;
  const fieldLabel = (key: string) => {
    if (key === "profile") return "Child details (includes school history and emergency contact)";
    if (key === "primaryContact") return "Primary guardian details";
    if (key === "requestedEntryLabel") return "Requested class";
    return workflow.questions?.find(question => question.fieldKey === key)?.label ?? key.replaceAll("_", " ");
  };
  const documents = [...detail.documents, ...(sensitive?.documents ?? [])];
  const applicantName = [detail.profile.firstName, detail.profile.middleName, detail.profile.lastName].filter(Boolean).join(" ");
  return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" className="[&_h1]:break-words [&_h1]:font-[family-name:var(--melo-font-ui)]" eyebrow="Admissions / Applications" title={applicantName || "Application"} description={ready?.branch.name} actions={<>
      {returnLink}
      {canManage && <Link className={secondaryButtonClass} href={`${admissionsPath}?view=campaigns`}>Campaigns and forms</Link>}
    </>} />
    <p role="status" className="rounded-lg border border-ui-border bg-ui-surface-subtle px-3.5 py-2.5 text-sm font-medium text-ui-fg empty:sr-only">
      {feedback}
    </p>
    <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <WorkspacePanel compact title="Submitted application" action={<StatusBadge {...applicationStatus(detail.context.state)} />}>
          <div className="space-y-3 border-t border-ui-border p-3 sm:p-4">
          <div>
            <p className="break-words text-sm font-bold text-ui-fg">{detail.context.publicId}{detail.requestedEntryLabel ? ` · ${detail.requestedEntryLabel}` : ""}</p>
            <p className="mt-1 text-sm text-ui-fg-muted">Version {detail.context.currentRevision} · Submitted {new Date(detail.context.submittedAt).toLocaleString()}</p>
          </div>
          <p className="text-sm text-ui-fg-muted">
            Submitted by {detail.context.signerName} ({detail.context.signerRelationship}). Declaration accepted {new Date(detail.context.declarationAcceptedAt).toLocaleString()}.
          </p>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Fact label="Date of birth" value={new Date(detail.profile.dateOfBirth).toLocaleDateString(undefined, { timeZone: "UTC" })} />
            <Fact label="Primary contact" value={`${detail.primaryContact.fullName} · ${detail.primaryContact.relationship}`} />
        {([
          ["Preferred name", detail.profile.preferredName],
          ["Gender", detail.profile.gender],
          ["Nationality", detail.profile.nationality],
          ["Country of birth", detail.profile.countryOfBirth],
          ["Residential address", detail.profile.address],
          ["Previous school", detail.profile.previousSchool],
          ["Last class attended", detail.profile.lastClass],
          ["Contact phone", detail.primaryContact.phone],
          ["Contact email", detail.primaryContact.email],
          ["Separate address", detail.primaryContact.address],
          ["Emergency contact", detail.profile.emergencyContactName],
          ["Emergency phone", detail.profile.emergencyContactPhone],
        ] as const).map(([label, value]) => value ? <Fact key={label} label={label} value={value} /> : null)}
            {!detail.requestedEntryLabel && <Fact label="Requested entry" value="Not supplied" />}
          </dl>
          <div className="border-t border-ui-border pt-3">
            <AnswerList fieldLabel={fieldLabel} title="Application answers" answers={detail.answers} />
          </div>
          <div className="border-t border-ui-border pt-3 flex flex-wrap items-center gap-3">
            {canSensitive ? (
              <button className={secondaryButtonClass} disabled={busy || Boolean(sensitive)} onClick={() => void run("Sensitive detail reveal", async () => { const result = await reveal({ schoolId, applicationId: resolved.applicationId, reason: "APPLICATION_REVIEW" }); setSensitive(result); })}>
                {sensitive ? "Sensitive details revealed" : "Reveal sensitive details"}
              </button>
            ) : (
              <p className="text-xs text-ui-fg-muted">You do not have permission to open sensitive answers or documents.</p>
            )}
          </div>
          {sensitive ? (
            <div className="border-t border-ui-border pt-3">
              <AnswerList fieldLabel={fieldLabel} title="Sensitive answers" answers={sensitive.answers} />
            </div>
          ) : null}
          </div>
        </WorkspacePanel>
        <WorkspacePanel compact title="Documents" description="Review the documents included in this submission.">
          <div className="space-y-3 border-t border-ui-border p-3 sm:p-4">
          {documents.length ? (
            <div className="space-y-3">
              {documents.map((document) => (
                <DocumentRow key={document.documentKey} schoolId={schoolId} document={document} canReview={canReviewDocuments} onFeedback={setFeedback} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-ui-fg-muted py-2">No documents in this revision.</p>
          )}
          </div>
        </WorkspacePanel>
      </div>
      <div className="min-w-0 space-y-3">
        <DecisionWorkflowSection schoolId={schoolId} applicationId={resolved.applicationId} applicationState={detail.context.state} workflow={decisionWorkflow} revealAuditId={sensitive?.revealAuditId} canReviewDocuments={canReviewDocuments} canDecide={canDecide} canReopenFinalDecision={canManage && canDecide && conversionWorkflow !== undefined && conversionWorkflow.conversion?.state !== "succeeded"} onFeedback={setFeedback} />
        {canReviewDocuments && ["submitted", "under_review"].includes(detail.context.state) ? (
  <WorkspacePanel compact title="Review status">
    <div className="space-y-3 border-t border-ui-border p-4">
      <StatusBadge {...applicationStatus(detail.context.state)} />
      <p className="text-sm text-ui-fg-muted">Request corrections instead of editing the guardian’s submission.</p>
      <button
        className={buttonClass}
        onClick={() => {
          setFeedback("");
          setCorrectionOpen(true);
        }}
      >
        Request corrections
      </button>
    </div>
    {correctionOpen && (
      <WorkspaceDialog
        title="Request corrections"
        scrollBody
        closeDisabled={busy}
        onClose={() => setCorrectionOpen(false)}
      >
        <form
          className="space-y-4 rounded-xl border border-ui-border bg-ui-surface-subtle p-4 sm:p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void run("Correction request", async () => {
              const needsReveal = selectedFields.some(key => !basicWorkflow.fieldKeys.includes(key)) ||
                selectedRequirements.some(id => !basicWorkflow.requirements.some(item => item.requirementId === id));
              await requestChanges({
                schoolId,
                applicationId: resolved.applicationId,
                ...(needsReveal && sensitive ? { revealAuditId: sensitive.revealAuditId } : {}),
                fieldKeys: selectedFields,
                requirementIds: selectedRequirements,
                reasonCode: correctionReason,
                guardianMessage: correctionMessage,
              });
              setCorrectionOpen(false);
              setSelectedFields([]);
              setSelectedRequirements([]);
              setCorrectionReason("");
              setCorrectionMessage("");
            });
          }}
        >
          <p className="text-xs text-ui-fg-muted">
            Only selected items can change. Every item you select must be updated before resubmission.
          </p>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-bold">Application sections and school questions</legend>
            {workflow.fieldKeys.map((key) => (
              <Check
                key={key}
                label={fieldLabel(key)}
                checked={selectedFields.includes(key)}
                onChange={(checked) =>
                  setSelectedFields((current) => (checked ? [...current, key] : current.filter((item) => item !== key)))
                }
              />
            ))}
          </fieldset>
          <div className="grid gap-2">
            {workflow.requirements.map((item) => (
              <Check
                key={item.requirementId}
                label={`Document: ${item.label}`}
                checked={selectedRequirements.includes(item.requirementId)}
                onChange={(checked) =>
                  setSelectedRequirements((current) =>
                    checked ? [...current, item.requirementId] : current.filter((id) => id !== item.requirementId),
                  )
                }
              />
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ui-fg">
              Review reason
              <input
                required
                maxLength={100}
                className={`${inputClass} mt-1`}
                value={correctionReason}
                onChange={(event) => setCorrectionReason(event.target.value)}
              />
            </label>
            <label className="block text-xs font-semibold text-ui-fg">
              Message to guardian
              <textarea
                required
                maxLength={1000}
                className={`${inputClass} mt-1 min-h-20`}
                value={correctionMessage}
                onChange={(event) => setCorrectionMessage(event.target.value)}
              />
            </label>
          </div>
          <p role="status" className="text-sm">
            {feedback}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className={secondaryButtonClass}
              disabled={busy}
              onClick={() => setCorrectionOpen(false)}
            >
              Cancel
            </button>
            <button className={buttonClass} disabled={busy || (!selectedFields.length && !selectedRequirements.length)}>
              Request corrections
            </button>
          </div>
        </form>
      </WorkspaceDialog>
    )}
  </WorkspacePanel>
) : null}
        {detail.context.state === "accepted" && canConvert ? (
          <WorkspacePanel compact title="Enrollment" description="Create the student record and link a family before setting up portal access.">
            <div className="space-y-3 border-t border-ui-border p-3 sm:p-4">
            {conversionWorkflow === undefined ? (
              <p role="status">Loading conversion options...</p>
            ) : (
              <>
                {conversionWorkflow.conversion ? (
                  <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-3.5 text-sm space-y-1">
                    <p><strong>Conversion:</strong> {statusLabel(conversionWorkflow.conversion.state)}</p>
                    <p><strong>Admission number:</strong> {conversionWorkflow.conversion.admissionNumber ?? "Pending"}</p>
                    <p><strong>Onboarding:</strong> {conversionWorkflow.conversion.onboardingState ? statusLabel(conversionWorkflow.conversion.onboardingState) : "Not queued"}</p>
                    {conversionWorkflow.conversion.errorCode ? <p className="text-status-error-fg font-medium">Conversion needs staff attention. Review the current selections before retrying.</p> : null}
                  </div>
                ) : null}
                {!conversionWorkflow.conversion || conversionWorkflow.conversion.state === "failed_retryable" ? (
                  <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); setConfirmConversion(true); }}>
                    <label className="text-xs font-semibold text-ui-fg">
                      Class
                      <select required className={`${inputClass} mt-1`} value={classId} onChange={(event) => { setClassId(event.target.value); setAdmissionNumber(""); setOverrideReason(""); setOverrideConfirmed(false); setKeepCounterConfirmed(false); }}>
                        <option value="">Select class</option>
                        {conversionWorkflow.classes.map((item) => <option key={item.classId} value={item.classId}>{item.name}</option>)}
                      </select>
                    </label>
                    <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-xs sm:col-span-2 text-ui-fg">
                      {!classId ? "Select a class to load governed admission numbering." : admissionNumbering === undefined ? "Loading governed admission numbering…" : admissionNumbering.policy ? admissionNumbering.preview ? `Automatic admission number preview: ${admissionNumbering.preview}. Leave the manual field blank to use it.` : `Automatic numbering is unavailable: ${admissionNumbering.unavailableReason ?? "review the school numbering setup"}.` : "No admission-numbering policy is configured. Enter a manual admission number."}
                    </div>
                    {!numberingPolicyConfigured || canOverrideNumber ? (
                      <label className="text-xs font-semibold text-ui-fg">
                        Manual admission number
                        <input className={`${inputClass} mt-1`} value={admissionNumber} onChange={(event) => setAdmissionNumber(event.target.value)} placeholder={numberingPolicyConfigured ? "Leave blank for automatic numbering" : "Required without a numbering policy"} />
                      </label>
                    ) : null}
                    {numberingPolicyConfigured && admissionNumber.trim() ? (
                      <>
                        <label className="text-xs font-semibold text-ui-fg sm:col-span-2">
                          Override reason
                          <input required minLength={8} maxLength={240} className={`${inputClass} mt-1`} value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} />
                        </label>
                        <Check label="I confirm this manual admission-number override" checked={overrideConfirmed} onChange={setOverrideConfirmed} />
                        <Check label="Keep the automatic counter unchanged" checked={keepCounterConfirmed} onChange={setKeepCounterConfirmed} />
                      </>
                    ) : null}
                    <label className="text-xs font-semibold text-ui-fg">
                      Family resolution
                      <select className={`${inputClass} mt-1`} value={familyKind} onChange={(event) => setFamilyKind(event.target.value === "existing" ? "existing" : "create")}>
                        <option value="create">Create family</option>
                        <option value="existing">Existing family</option>
                      </select>
                    </label>
                    {familyKind === "create" ? (
                      <label className="text-xs font-semibold text-ui-fg">
                        Family name
                        <input className={`${inputClass} mt-1`} value={familyName} onChange={(event) => setFamilyName(event.target.value)} />
                      </label>
                    ) : (
                      <label className="text-xs font-semibold text-ui-fg">
                        Existing family
                        <select required className={`${inputClass} mt-1`} value={familyId} onChange={(event) => setFamilyId(event.target.value)}>
                          <option value="">Select family</option>
                          {conversionWorkflow.families.map((item) => <option key={item.familyId} value={item.familyId}>{item.name}</option>)}
                        </select>
                      </label>
                    )}
                    <div className="sm:col-span-2 pt-2">
                      <button className={buttonClass} disabled={busy || !classId || !conversionNumberingReady || (familyKind === "existing" && !familyId)}>
                        {conversionWorkflow.conversion?.state === "failed_retryable" ? "Retry conversion" : "Start conversion"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="text-sm font-semibold text-ui-fg">
                    {conversionWorkflow.conversion.state === "requested" || conversionWorkflow.conversion.state === "running" ? "Conversion is in progress; another request is not allowed." : conversionWorkflow.conversion.state === "succeeded" ? "Conversion completed successfully." : "Conversion ended with a terminal failure. A new conversion request is not allowed."}
                  </p>
                )}
              </>
            )}
            </div>
          </WorkspacePanel>
        ) : null}
      </div>
    </div>
    <ConfirmDialog open={confirmConversion} title="Start accepted-application conversion?" description="This creates or links the canonical family and student records. Confirm only after reviewing the selected class, admission number, and family resolution." confirmLabel={conversionWorkflow?.conversion?.state === "failed_retryable" ? "Retry conversion" : "Start conversion"} onCancel={() => setConfirmConversion(false)} onConfirm={runConversion} />
  </main>;
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-2.5">
      <dt className="text-xs font-semibold uppercase tracking-wider text-ui-fg-muted">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium text-ui-fg break-words">{value}</dd>
    </div>
  );
}

function AnswerList({ title, answers, fieldLabel }: { fieldLabel: (key: string) => string; title: string; answers: Array<{ fieldKey: string; serializedValue: string }> }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-bold text-ui-fg">{title}</h3>
      {answers.length ? (
        <dl className="grid gap-2 sm:grid-cols-2">
          {answers.map((answer) => <Fact key={answer.fieldKey} label={fieldLabel(answer.fieldKey)} value={answer.serializedValue} />)}
        </dl>
      ) : (
        <p className="text-xs text-ui-fg-muted">No answers in this category.</p>
      )}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={`flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border p-2.5 text-sm transition ${checked ? "border-status-info-border bg-status-info-bg text-status-info-fg font-medium" : "border-ui-border bg-ui-surface text-ui-fg hover:bg-ui-surface-subtle"}`}>
      <input type="checkbox" className="h-4 w-4 rounded border-ui-border text-status-info-fg focus:ring-status-info-border" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function DocumentRow({ schoolId, document, canReview, onFeedback }: { schoolId: Id<"schools">; document: DocumentMetadata; canReview: boolean; onFeedback: (value: string) => void }) {
  const access = useMutation(getDocumentAccessRef), review = useMutation(recordDocumentReviewRef);
  const [reason, setReason] = useState("APPLICATION_REVIEW"), [guardianMessage, setGuardianMessage] = useState("");
  async function perform(operation: () => Promise<unknown>, success: string) { try { await operation(); onFeedback(success); appToast.success(success); } catch (error) { const text = message(error); onFeedback(text); appToast.error("Document action failed", { description: text }); } }
  function performAccess(action: "view" | "download") {
    const openedWindow = reserveDocumentWindow();
    void perform(async () => {
      try {
        const result = await access({ schoolId, documentKey: document.documentKey, action, reason });
        if (result.status !== "available") throw new Error("Checked document access is unavailable.");
        openAdminAdmissionsDocument(result.url, openedWindow);
      } catch (error) {
        openedWindow?.close();
        throw error;
      }
    }, action === "view" ? "Checked document access granted" : "Checked document download granted");
  }
  return (
    <article className="space-y-3 rounded-lg border border-ui-border bg-ui-surface p-3.5 shadow-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <div>
          <h3 className="font-semibold text-ui-fg">{document.fileName}</h3>
          <p className="text-xs text-ui-fg-muted">{document.category} · {document.mimeType} · {document.byteSize.toLocaleString()} bytes · version {document.version}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ui-fg-muted">
            <span>Submitted: <span className="inline-flex items-center rounded-md border border-ui-border bg-ui-surface-subtle px-1.5 py-0.5 text-xs font-medium text-ui-fg">{statusLabel(document.submittedState)}</span></span>
            <span>Current: <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-xs font-medium ${document.currentState === "accepted" ? "border-status-success-border bg-status-success-bg text-status-success-fg" : ["rejected", "needs_replacement"].includes(document.currentState) ? "border-status-error-border bg-status-error-bg text-status-error-fg" : "border-ui-border bg-ui-surface-subtle text-ui-fg"}`}>{statusLabel(document.currentState)}</span></span>
          </div>
        </div>
      </div>
      {canReview ? (
        <div className="space-y-3 pt-2 border-t border-ui-border">
          <label className="block text-xs font-semibold text-ui-fg">
            Access/review reason
            <input className={`${inputClass} mt-1`} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button className={secondaryButtonClass} onClick={() => performAccess("view")}>
              View
            </button>
            <button className={secondaryButtonClass} onClick={() => performAccess("download")}>
              Download
            </button>
            <button className={buttonClass} onClick={() => void perform(() => review({ schoolId, documentKey: document.documentKey, result: "accepted" }), "Document accepted")}>
              Accept document
            </button>
            <button className={dangerButtonClass} disabled={!reason || !guardianMessage} onClick={() => void perform(() => review({ schoolId, documentKey: document.documentKey, result: "needs_replacement", reasonCode: reason, guardianMessage }), "Replacement requested")}>
              Request replacement
            </button>
          </div>
          <label className="block text-xs font-semibold text-ui-fg">
            Guardian-safe replacement message
            <textarea className={`${inputClass} mt-1 min-h-20`} value={guardianMessage} onChange={(event) => setGuardianMessage(event.target.value)} />
          </label>
        </div>
      ) : (
        <p className="text-xs text-ui-fg-muted">Document access and review require the document-review capability.</p>
      )}
    </article>
  );
}
