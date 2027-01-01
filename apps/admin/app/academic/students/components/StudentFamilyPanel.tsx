"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { WorkspaceDialog, workspaceControlClass, workspaceDangerTextClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { normalizeStructuredPersonName } from "@school/shared/name-format";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { AdmissionContactFields } from "./AdmissionContactFields";
import { admissionParentGuardian, emptyAdmissionContact } from "./admissionContact";
import { PortalCredentialPanel } from "./PortalCredentialPanel";
import { PortalStateBadge } from "./PortalStateLabel";
import { RelationshipField } from "@school/shared";
import { personInitials, studentCardClass, studentFieldLabelClass, studentPillClass, studentTextButtonClass } from "./studentEditorStyles";
import type { EnrollmentNotice } from "./types";

type Parent = FunctionReturnType<typeof api.functions.academic.studentEnrollment.getStudentFamilyProfile>["parents"][number];
type ContactEdit = {
  parent: Parent; structured: boolean; fullName: string; firstName: string; middleName: string; lastName: string;
  email: string; phone: string; relationship: string; isPrimaryContact: boolean; confirmPrimaryChange: boolean;
  addressMode: "residential" | "different" | "legacy"; addressOverride: string;
};
const labelClass = "block space-y-1 text-xs font-extrabold text-ui-fg";
const checkClass = "flex min-h-11 items-center gap-2 text-xs font-semibold text-ui-fg";

export function StudentFamilyPanel({ schoolId, studentId, studentName, onNotice, familyHref }: {
  schoolId?: Id<"schools">; studentId: string; studentName: string; onNotice: (notice: EnrollmentNotice) => void; familyHref?: string;
}) {
  const profile = useQuery(api.functions.academic.studentEnrollment.getStudentFamilyProfile, { schoolId, studentId: studentId as Id<"students"> });
  const link = useMutation(api.functions.academic.studentEnrollment.upsertStudentFamilyLink);
  const editContact = useMutation(api.functions.academic.studentEnrollment.updateStudentFamilyParentContact);
  const editHousehold = useMutation(api.functions.academic.studentEnrollment.updateHousehold);
  const removeLink = useMutation(api.functions.academic.studentEnrollment.removeStudentFamilyLink);
  const unlinkStudent = useMutation(api.functions.academic.studentEnrollment.unlinkStudentFromFamily);
  const deleteParent = useMutation(api.functions.academic.studentEnrollment.deleteUnusedParent);
  const [contact, setContact] = useState(emptyAdmissionContact);
  const selectedReview = useQuery(api.functions.academic.studentEnrollment.getParentEmailReview, contact.contactChoice === "existing" && contact.parentEmail ? { schoolId, email: contact.parentEmail } : "skip");
  const [linking, setLinking] = useState(false);
  const [edit, setEdit] = useState<ContactEdit | null>(null);
  const [household, setHousehold] = useState<{ name: string; residentialAddress: string } | null>(null);
  const [portalFor, setPortalFor] = useState<Parent | null>(null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<"link" | "edit" | "household" | "unlinkStudent" | null>(null);
  const [remove, setRemove] = useState<Parent | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: Id<"users">; name: string } | null>(null);
  const [lastUnlinked, setLastUnlinked] = useState<{ id: Id<"users">; name: string } | null>(null);
  useEffect(() => { setContact(emptyAdmissionContact); setLinking(false); setEdit(null); setHousehold(null); setPortalFor(null); setReview(null); setLastUnlinked(null); setDeleteTarget(null); }, [studentId]);
  const loaded = Boolean(profile);
  useEffect(() => {
    if (loaded && window.location.hash === "#parents-and-guardians") document.getElementById("parents-and-guardians")?.focus();
  }, [loaded, studentId]);
  const firstName = studentName.trim().split(/\s+/)[0] || "this student";
  const errorNotice = (error: unknown) => onNotice({ tone: "error", message: getUserFacingErrorMessage(error, "The change could not be completed.") });
  const closeLinking = () => { setLinking(false); setContact(emptyAdmissionContact); };
  const submitLink = async (confirmed = false) => {
    if (busy) return;
    setBusy(true);
    try {
      const choice = admissionParentGuardian(contact);
      if (choice.kind === "none") throw new Error("Choose or create a contact first.");
      const { kind, ...args } = choice;
      await link({ schoolId, studentId: studentId as Id<"students">, ...args, confirmDuplicateLink: confirmed });
      closeLinking(); setReview(null);
      onNotice({ tone: "success", message: `Contact linked to ${studentName}. Their details and sign-in were not changed.` });
    } catch (error) {
      const message = getUserFacingErrorMessage(error, "Contact linking failed.");
      if (message.includes("Review the duplicate-link details and confirm")) setReview("link");
      else errorNotice(error);
    } finally { setBusy(false); }
  };
  const saveEdit = async (confirmDuplicateEmail = false) => {
    if (!edit || busy) return;
    setBusy(true);
    try {
      const old = edit.parent;
      const name = normalizeStructuredPersonName(edit);
      if (edit.structured && (!name.firstName || !name.lastName)) throw new Error("First and last name are required when entering name parts.");
      const nameChanged = edit.structured !== Boolean(old.firstName && old.lastName) || edit.firstName !== (old.firstName ?? "") || edit.middleName !== (old.middleName ?? "") || edit.lastName !== (old.lastName ?? "");
      await editContact({
        schoolId,
        familyMemberId: old._id,
        ...(edit.structured ? (nameChanged ? { firstName: name.firstName, middleName: name.middleName || null, lastName: name.lastName } : {}) : edit.fullName !== old.name || old.firstName ? { name: edit.fullName } : {}),
        email: edit.email !== old.email ? edit.email : undefined,
        phone: edit.phone !== (old.phone ?? "") ? edit.phone || null : undefined,
        relationship: edit.relationship !== (old.relationship ?? "") ? edit.relationship || null : undefined,
        isPrimaryContact: edit.isPrimaryContact !== old.isPrimaryContact ? edit.isPrimaryContact : undefined,
        confirmPrimaryChange: edit.confirmPrimaryChange, confirmDuplicateEmail,
        addressMode: edit.addressMode !== (old.addressMode ?? "legacy") && edit.addressMode !== "legacy" ? edit.addressMode : undefined,
        addressOverride: edit.addressOverride !== (old.addressOverride ?? "") ? edit.addressOverride || null : undefined,
      });
      setEdit(null); setReview(null); onNotice({ tone: "success", message: "Contact details saved. The household and sign-in details are unchanged." });
    } catch (error) {
      const message = getUserFacingErrorMessage(error, "Contact edit failed.");
      if (message.includes("confirm") && message.toLowerCase().includes("email")) setReview("edit"); else errorNotice(error);
    } finally { setBusy(false); }
  };
  const saveHousehold = async () => {
    if (!household || !profile?.family || busy) return;
    setBusy(true);
    try {
      await editHousehold({ schoolId, familyId: profile.family._id, name: household.name, residentialAddress: household.residentialAddress || null, confirmed: true });
      setHousehold(null); setReview(null); onNotice({ tone: "success", message: "Household saved." });
    }
    catch (error) { errorNotice(error); } finally { setBusy(false); }
  };
  const confirmRemove = async () => {
    if (!remove || busy) return;
    setBusy(true);
    try {
      await removeLink({ schoolId, familyMemberId: remove._id });
      if (remove.role === "parent") setLastUnlinked({ id: remove.parentUserId, name: remove.name });
      setRemove(null); onNotice({ tone: "success", message: "Contact unlinked. Their account and sign-in remain." });
    } catch (error) { errorNotice(error); } finally { setBusy(false); }
  };
  const confirmDelete = async () => {
    if (!deleteTarget || busy) return;
    setBusy(true);
    try {
      await deleteParent({ schoolId, parentUserId: deleteTarget.id, confirmed: true });
      setDeleteTarget(null); setLastUnlinked(null); closeLinking();
      onNotice({ tone: "success", message: "Parent record deleted. Shared sign-in and records at other schools were kept." });
    }
    catch (error) { errorNotice(error); } finally { setBusy(false); }
  };
  const confirmUnlinkStudent = () => {
    setBusy(true);
    void unlinkStudent({ schoolId, studentId: studentId as Id<"students"> })
      .then(() => { setReview(null); onNotice({ tone: "success", message: `${studentName} was unlinked from the household.` }); })
      .catch(errorNotice).finally(() => setBusy(false));
  };
  const openEdit = (parent: Parent) => setEdit({ parent, structured: Boolean(parent.firstName && parent.lastName), fullName: parent.name, firstName: parent.firstName ?? "", middleName: parent.middleName ?? "", lastName: parent.lastName ?? "", email: parent.email, phone: parent.phone ?? "", relationship: parent.relationship ?? "", isPrimaryContact: parent.isPrimaryContact, confirmPrimaryChange: false, addressMode: parent.addressMode ?? "legacy", addressOverride: parent.addressOverride ?? "" });
  if (!profile) return <p role="status" className="text-sm text-ui-fg-muted">Loading household…</p>;
  const family = profile.family;
  const siblings = profile.students.filter(student => student._id !== studentId);
  const deletableSelection = selectedReview?.matches.find(match => match.userId === contact.selectedContactId && match.role === "parent" && !match.isArchived);
  const count = profile.parents.length;
  return <div className="space-y-4">
    {family ? <section aria-label="Household" className={studentCardClass}>
      <header className="flex flex-wrap items-center justify-between gap-3 bg-[color:var(--melo-nav-selected)] px-4 py-3">
        <div className="min-w-0">
          <p className="font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase tracking-[.13em] text-ui-fg-muted">Household</p>
          <h3 className="break-words text-lg font-extrabold leading-tight tracking-[-.03em] text-ui-fg">{family.name}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={workspaceControlClass} onClick={() => setHousehold({ name: family.name, residentialAddress: family.residentialAddress ?? "" })}>Edit household</button>
          {familyHref && <Link href={familyHref} className={studentTextButtonClass}>Open family</Link>}
        </div>
      </header>
      <div className="grid gap-4 border-t border-ui-border px-4 py-3 sm:grid-cols-2">
        <div className="min-w-0">
          <p className={studentFieldLabelClass}>Residential address</p>
          <p className={`mt-0.5 break-words text-sm ${family.residentialAddress ? "text-ui-fg" : "text-ui-fg-muted"}`}>{family.residentialAddress || "No residential address added"}</p>
        </div>
        <div className="min-w-0">
          <p className={studentFieldLabelClass}>Also linked to this household</p>
          {siblings.length ? <ul aria-label="Other students in this household" className="mt-1 flex flex-wrap gap-1.5">
            {siblings.map(student => <li key={student._id} className={studentPillClass}>{student.studentName} · {student.className}</li>)}
          </ul> : <p className="mt-0.5 text-sm text-ui-fg-muted">No other students</p>}
        </div>
      </div>
      <div className="border-t border-ui-border px-2.5 py-1">
        <button type="button" className={workspaceDangerTextClass} onClick={() => setReview("unlinkStudent")}>Unlink from household</button>
      </div>
    </section> : <section aria-label="Household" className="rounded-xl border border-dashed border-ui-border bg-ui-surface px-4 py-3">
      <p className="font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase tracking-[.13em] text-ui-fg-muted">Household</p>
      <p className="mt-1 text-sm text-ui-fg-muted">No household linked yet.</p>
    </section>}

    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h3 id="parents-and-guardians" tabIndex={-1} className="text-xl font-extrabold leading-tight tracking-[-.04em] text-ui-fg">Linked contacts</h3>
        <p className="text-xs text-ui-fg-muted">{count === 0 ? "No contacts linked yet" : `${count} ${count === 1 ? "contact" : "contacts"} for ${firstName}’s household`}</p>
      </div>
      <button type="button" className={workspacePrimaryClass} onClick={() => setLinking(true)}><Plus size={14} aria-hidden="true" /> Link a contact</button>
    </div>

    {profile.parents.map(parent => <ContactCard key={parent._id} parent={parent}
      onEdit={() => openEdit(parent)} onUnlink={() => setRemove(parent)} onManagePortal={() => setPortalFor(parent)} />)}

    {lastUnlinked && <section aria-label="After unlinking" className={`${studentCardClass} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
      <div className="min-w-0">
        <h4 className="text-sm font-extrabold text-ui-fg">{lastUnlinked.name} was unlinked</h4>
        <p className="text-xs text-ui-fg-muted">Unlinking did not delete this contact’s account.</p>
      </div>
      <button type="button" className={workspaceDangerTextClass} onClick={() => setDeleteTarget(lastUnlinked)}>Review unused parent record</button>
    </section>}

    {household && review !== "household" && <WorkspaceDialog title="Edit household" onClose={() => setHousehold(null)}>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); setReview("household"); }}>
        <label className={labelClass}>Household label<input required className={workspaceInputClass} value={household.name} onChange={event => setHousehold({ ...household, name: event.target.value })} /></label>
        <label className={labelClass}>Residential address<textarea rows={2} className={`${workspaceInputClass} py-2`} value={household.residentialAddress} onChange={event => setHousehold({ ...household, residentialAddress: event.target.value })} /></label>
        <p className="rounded-lg border border-ui-border bg-ui-surface-subtle px-3 py-2 text-xs text-ui-fg">Students and contacts who use the household address will use the new address. Separate addresses are unchanged.</p>
        <DialogActions><button type="button" className={workspaceControlClass} onClick={() => setHousehold(null)}>Cancel</button><button type="submit" className={workspacePrimaryClass}>Review household change</button></DialogActions>
      </form>
    </WorkspaceDialog>}

    {edit && review !== "edit" && <WorkspaceDialog title="Edit contact" description={`Changes apply everywhere ${edit.parent.name} is linked in this school.`} onClose={() => setEdit(null)}>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); void saveEdit(); }}>
        {edit.structured ? <>
          <p className="text-xs text-ui-fg-muted">Recorded name: {edit.fullName}</p>
          <div className="grid gap-3 sm:grid-cols-3">{([['firstName', 'First name'], ['middleName', 'Middle name (optional)'], ['lastName', 'Last name']] as const).map(([key, label]) => <label key={key} className={labelClass}>{label}<input required={key !== "middleName"} className={workspaceInputClass} value={edit[key]} onChange={event => setEdit({ ...edit, [key]: event.target.value })} onBlur={() => { const name = normalizeStructuredPersonName(edit); setEdit({ ...edit, firstName: name.firstName ?? "", middleName: name.middleName ?? "", lastName: name.lastName ?? "" }); }} /></label>)}</div>
          <button type="button" className={studentTextButtonClass} onClick={() => setEdit({ ...edit, structured: false, fullName: edit.parent.name })}>Use full name</button>
        </> : <>
          <label className={labelClass}>Full name<input required className={workspaceInputClass} value={edit.fullName} onChange={event => setEdit({ ...edit, fullName: event.target.value })} /></label>
          <button type="button" className={studentTextButtonClass} onClick={() => setEdit({ ...edit, structured: true })}>Enter name parts</button>
        </>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>Email<input type="email" required className={workspaceInputClass} value={edit.email} onChange={event => setEdit({ ...edit, email: event.target.value })} /></label>
          <label className={labelClass}>Phone<input type="tel" className={workspaceInputClass} value={edit.phone} onChange={event => setEdit({ ...edit, phone: event.target.value })} /></label>
        </div>
        <RelationshipField value={edit.relationship} onChange={relationship => setEdit({ ...edit, relationship })} />
        <label className={labelClass}>Contact address<select className={workspaceInputClass} value={edit.addressMode} onChange={event => setEdit({ ...edit, addressMode: event.target.value === "different" ? "different" : event.target.value === "residential" ? "residential" : "legacy" })}><option value="residential">Same residential address</option><option value="different">Different address</option><option value="legacy">Retain recorded address</option></select></label>
        {edit.addressMode === "different" && <label className={labelClass}>Different address<input required className={workspaceInputClass} value={edit.addressOverride} onChange={event => setEdit({ ...edit, addressOverride: event.target.value })} /></label>}
        <label className={checkClass}><input type="checkbox" checked={edit.isPrimaryContact} onChange={event => setEdit({ ...edit, isPrimaryContact: event.target.checked, confirmPrimaryChange: false })} />Primary household contact</label>
        {edit.isPrimaryContact && !edit.parent.isPrimaryContact && profile.parents.some(item => item.isPrimaryContact) && <div className="rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-status-warning-fg">
          <p className="text-xs font-extrabold">This changes the primary contact for every student linked to this household.</p>
          <label className={checkClass}><input type="checkbox" required checked={edit.confirmPrimaryChange} onChange={event => setEdit({ ...edit, confirmPrimaryChange: event.target.checked })} />I confirm changing the primary contact for all linked students.</label>
        </div>}
        <DialogActions><button type="button" className={workspaceControlClass} onClick={() => setEdit(null)}>Cancel</button><button disabled={busy} type="submit" className={workspacePrimaryClass}>Save contact</button></DialogActions>
      </form>
    </WorkspaceDialog>}

    {linking && review !== "link" && !deleteTarget && <WorkspaceDialog title="Link a contact" description="Choose an existing contact or add a new parent. Linking does not send an invitation." onClose={closeLinking}>
      <form onSubmit={event => { event.preventDefault(); void submitLink(); }} className="space-y-3">
        <AdmissionContactFields schoolId={schoolId} value={contact} onChange={setContact} showHeading={false} />
        <DialogActions>
          {deletableSelection && <button type="button" className={workspaceDangerTextClass} onClick={() => setDeleteTarget({ id: deletableSelection.userId, name: deletableSelection.name || contact.parentEmail })}>Delete selected parent if unused</button>}
          <button type="button" className={workspaceControlClass} onClick={closeLinking}>Cancel</button>
          <button type="submit" className={workspacePrimaryClass} disabled={busy || contact.contactChoice === "none"}>Link contact</button>
        </DialogActions>
      </form>
    </WorkspaceDialog>}

    {portalFor && <WorkspaceDialog title="Manage portal access" description={portalFor.name} onClose={() => setPortalFor(null)}>
      <PortalCredentialPanel schoolId={schoolId} key={portalFor.parentUserId} title={`Portal access for ${portalFor.name}`} userId={portalFor.parentUserId} userName={portalFor.name} email={portalFor.email} onNotice={onNotice} />
    </WorkspaceDialog>}

    <ConfirmationModal isOpen={review !== null} onClose={() => setReview(null)} onConfirm={() => {
      if (review === "link") void submitLink(true);
      else if (review === "edit") void saveEdit(true);
      else if (review === "household") void saveHousehold();
      else if (review === "unlinkStudent") confirmUnlinkStudent();
    }} title={review === "household" ? "Confirm household change" : review === "unlinkStudent" ? `Unlink ${firstName} from the household?` : "Review the matching contact"}
      description={review === "household" ? "The label and residential address change for this household. All inheriting students and contacts use the new address. Different-address overrides and identities remain unchanged."
        : review === "unlinkStudent" ? `${studentName} will no longer be linked to ${family?.name ?? "this household"}. Other students stay linked. No parent account or sign-in details are deleted.`
          : "This email already belongs to a contact. Confirm the person and household before continuing. Linking keeps their stored details. An email edit may link to another account, so confirm only if this is the intended contact."}
      confirmLabel={review === "household" ? "Save household" : review === "unlinkStudent" ? "Unlink from household" : review === "edit" ? "Confirm email change" : "Confirm link"}
      confirmVariant={review === "unlinkStudent" ? "danger" : "primary"} isLoading={busy} />
    <ConfirmationModal isOpen={remove !== null} onClose={() => setRemove(null)} onConfirm={() => void confirmRemove()} title={`Unlink ${remove?.name ?? "this contact"}?`}
      description={`This removes the contact from ${family?.name ?? "the household"}, not just from ${firstName}’s record. It does not delete their account or reset portal access.`} confirmLabel="Unlink contact" confirmVariant="danger" isLoading={busy} />
    <ConfirmationModal isOpen={deleteTarget !== null} onClose={() => setDeleteTarget(null)} onConfirm={() => void confirmDelete()} title="Delete unused parent record?" description={`Permanently delete the school’s record for ${deleteTarget?.name ?? "this parent"} only if no records still use it. Student links, archived records, retained references, or review limits can block deletion. Shared sign-in and other-school identities are not deleted.`} confirmLabel="Delete unused parent" confirmVariant="danger" isLoading={busy} />
  </div>;
}

function ContactCard({ parent, onEdit, onUnlink, onManagePortal }: { parent: Parent; onEdit: () => void; onUnlink: () => void; onManagePortal: () => void }) {
  const staff = parent.role !== "parent";
  const address = parent.addressSource === "residential" ? null : parent.effectiveAddress;
  return <article aria-label={parent.name} className={studentCardClass}>
    <header className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-[color:var(--melo-nav-selected)] text-xs font-extrabold text-ui-fg">{personInitials(parent.name)}</span>
        <div className="min-w-0">
          <h4 className="break-words text-[15px] font-extrabold leading-tight tracking-[-.02em] text-ui-fg">{parent.name}</h4>
          {(parent.relationship || parent.isPrimaryContact || staff) && <div className="mt-1 flex flex-wrap gap-1.5">
            {parent.relationship && <span className={studentPillClass}>{parent.relationship}</span>}
            {parent.isPrimaryContact && <span className={`${studentPillClass} border-ui-accent-fg text-ui-accent-fg`}>Primary contact</span>}
            {staff && <span className={studentPillClass}>Staff-linked</span>}
          </div>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!staff && <button type="button" className={workspaceControlClass} onClick={onEdit}>Edit contact</button>}
        <button type="button" className={workspaceDangerTextClass} onClick={onUnlink}>Unlink contact</button>
      </div>
    </header>
    <div className="grid gap-3 border-t border-ui-border px-4 py-3 sm:grid-cols-2">
      <Detail label="Email">{parent.email}</Detail>
      <Detail label="Phone" empty={!parent.phone}>{parent.phone || "No phone added"}</Detail>
      <Detail label="Contact address" empty={!address}>{parent.addressSource === "residential" ? "Uses the household address" : address || "No address added"}</Detail>
      {staff && <p className="self-end border-l-2 border-ui-border pl-2.5 text-xs text-ui-fg">This contact uses a staff account. Edit their identity in Staff management.</p>}
    </div>
    {!staff && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ui-border bg-ui-surface-subtle px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2"><strong className="text-sm font-extrabold text-ui-fg">Portal access</strong><PortalStateBadge state={parent.portalState} /></div>
      <button type="button" className={workspaceControlClass} onClick={onManagePortal}>Manage portal access</button>
    </div>}
  </article>;
}

function Detail({ label, empty = false, children }: { label: string; empty?: boolean; children: ReactNode }) {
  return <div className="min-w-0">
    <p className={studentFieldLabelClass}>{label}</p>
    <p className={`mt-0.5 break-words text-sm ${empty ? "text-ui-fg-muted" : "text-ui-fg"}`}>{children}</p>
  </div>;
}

function DialogActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-end gap-2 border-t border-ui-border pt-3">{children}</div>;
}
