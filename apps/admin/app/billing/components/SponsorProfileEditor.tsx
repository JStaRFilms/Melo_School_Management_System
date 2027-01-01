import { useMemo, useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage, useDebouncedValue } from "@school/shared";
import { MAX_SPONSOR_LINKED_STUDENTS, SPONSOR_TYPES, type SponsorProfileStatus } from "@school/shared/sponsor-profiles";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { InvoiceRow } from "./BillingRecordDetails";

const profiles = api.functions.billingSponsorProfiles;
const label = "grid gap-1 text-xs font-extrabold";
type SponsorProfileDetailData = NonNullable<FunctionReturnType<typeof profiles.getSponsorProfileDetail>>;
type SaveArgs = FunctionArgs<typeof profiles.previewSaveSponsorProfile>;
type Preview = FunctionReturnType<typeof profiles.previewSaveSponsorProfile>;
type Student = { id: Id<"students">; name: string; detail?: string };
const studentLabel = ({ name, detail }: Student) => detail ? `${name} · ${detail}` : name;

export function SponsorProfileEditor({ schoolId, initial, canSearchRoster, invoices, onSaved, onClose }: {
  schoolId: Id<"schools">; initial?: SponsorProfileDetailData; canSearchRoster: boolean; invoices: InvoiceRow[];
  onSaved: (id: Id<"sponsorProfiles">) => void; onClose: () => void;
}) {
  const client = useConvex();
  const save = useMutation(profiles.saveSponsorProfile);
  const profile = initial?.profile;
  const [values, setValues] = useState({ name: profile?.name ?? "", sponsorType: profile?.sponsorType ?? SPONSOR_TYPES[0],
    contactName: profile?.contactName ?? "", contactEmail: profile?.contactEmail ?? "", contactPhone: profile?.contactPhone ?? "", notes: profile?.notes ?? "" });
  const [startingStudents] = useState(() => {
    const details = new Map(initial?.linkedStudents.map(student => [student.studentId, student]));
    return (profile?.linkedStudentIds ?? []).map(id => {
      const student = details.get(id);
      return { id, name: student?.name ?? "Unavailable student", detail: [student?.admissionNumber, student?.className].filter(Boolean).join(" · ") };
    });
  });
  const [selected, setSelected] = useState<Student[]>(startingStudents);
  const [review, setReview] = useState<{ args: SaveArgs; preview: Preview; key: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    if (!values.name.trim()) { setError("Enter a sponsor name."); return; }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      if (review) {
        onSaved(await save({ ...review.args, idempotencyKey: review.key }));
      } else {
        const linksChanged = selected.length !== startingStudents.length || selected.some(student => !startingStudents.some(original => original.id === student.id));
        const args: SaveArgs = { ...values, schoolId, sponsorProfileId: profile?._id,
          ...(linksChanged ? { linkedStudentIds: selected.map(student => student.id) } : {}) };
        const preview = await client.query(profiles.previewSaveSponsorProfile, args);
        setReview({ args, preview, key: crypto.randomUUID() });
      }
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, review ? "The save wasn’t confirmed. Retry this save before starting another profile." : "Couldn’t review the sponsor profile. Try again."));
    } finally { submitting.current = false; setBusy(false); }
  }

  const description = review ? `${review.preview.linkedStudentCount} ${review.preview.linkedStudentCount === 1 ? "student" : "students"} linked after saving.` : undefined;
  const nameById = useMemo(
    () => new Map([...startingStudents, ...selected].map(student => [student.id, studentLabel(student)])),
    [selected, startingStudents],
  );
  return <WorkspaceDialog title={profile ? "Edit sponsor profile" : "New sponsor profile"} placement="right" wide onClose={onClose} closeDisabled={busy}>
    <form className="grid gap-3" onSubmit={submit}>
      {review ? <WorkspaceDetail title="Review sponsor profile" description={description} rows={[
        ["Sponsor name", review.preview.name], ["Add to profile", review.preview.addedStudentIds.map(id => nameById.get(id) ?? "Student").join(", ") || "None"],
        ["Remove from profile", review.preview.removedStudentIds.map(id => nameById.get(id) ?? "Student").join(", ") || "None"],
      ]} /> : <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <label className={label}>Sponsor name<input className={workspaceInputClass} required maxLength={120} value={values.name} onChange={event => setValues({ ...values, name: event.target.value })} /></label>
        <label className={label}>Sponsor type<select className={workspaceInputClass} value={values.sponsorType} onChange={event => {
          const type = SPONSOR_TYPES.find(option => option === event.target.value);
          if (type) setValues({ ...values, sponsorType: type });
        }}>
          {SPONSOR_TYPES.map(option => <option key={option} value={option}>{option.charAt(0).toUpperCase() + option.slice(1)}</option>)}
        </select></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>Contact name<input className={workspaceInputClass} maxLength={120} value={values.contactName} onChange={event => setValues({ ...values, contactName: event.target.value })} /></label>
          <label className={label}>Contact phone<input className={workspaceInputClass} type="tel" maxLength={40} value={values.contactPhone} onChange={event => setValues({ ...values, contactPhone: event.target.value })} /></label>
        </div>
        <label className={label}>Contact email<input className={workspaceInputClass} type="email" value={values.contactEmail} onChange={event => setValues({ ...values, contactEmail: event.target.value })} /></label>
        <label className={label}>Notes<textarea className={`${workspaceInputClass} min-h-20 py-2`} maxLength={2000} value={values.notes} onChange={event => setValues({ ...values, notes: event.target.value })} /></label>
        <StudentPicker schoolId={schoolId} canSearchRoster={canSearchRoster} invoices={invoices} selected={selected} onChange={setSelected} />
      </fieldset>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={workspacePrimaryClass}>{review ? busy ? "Saving…" : "Save profile" : busy ? "Checking…" : "Review changes"}</button>
        {review && <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => { setReview(undefined); setError(""); }}>Back to edit</button>}
      </div>
    </form>
  </WorkspaceDialog>;
}

function StudentPicker({ schoolId, canSearchRoster, invoices, selected, onChange }: {
  schoolId: Id<"schools">; canSearchRoster: boolean; invoices: InvoiceRow[]; selected: Student[]; onChange: (students: Student[]) => void;
}) {
  const [search, setSearch] = useState("");
  const needle = search.trim();
  const debouncedNeedle = useDebouncedValue(needle, 250);
  const terms = debouncedNeedle.match(/[\p{L}\p{N}]+/gu);
  const searchRoster = canSearchRoster && debouncedNeedle.length >= 2 && Boolean(terms && terms.length <= 16);
  const roster = useQuery(api.functions.adminSearch.searchAdminRecords, searchRoster ? { schoolId, search: debouncedNeedle } : "skip");
  const billedStudents = useMemo(() => {
    const students = new Map<Id<"students">, Student>();
    for (const { invoice, studentName, className } of invoices) {
      if (invoice.schoolId !== schoolId) continue;
      const id = invoice.studentId as Id<"students">;
      if (!students.has(id)) students.set(id, { id, name: studentName, detail: `${className} · ${invoice.invoiceNumber}` });
    }
    return [...students.values()];
  }, [invoices, schoolId]);
  const selectedIds = useMemo(() => new Set(selected.map(student => student.id)), [selected]);
  const matches = useMemo(() => {
    if (needle.length < 2) return [];
    const byId = new Map<Id<"students">, Student>();
    for (const student of roster?.students ?? []) byId.set(student.id, { id: student.id, name: student.label, detail: student.subtitle });
    const lowerNeedle = needle.toLowerCase();
    for (const student of billedStudents) {
      if (!byId.has(student.id) && studentLabel(student).toLowerCase().includes(lowerNeedle)) byId.set(student.id, student);
    }
    return [...byId.values()].filter(student => !selectedIds.has(student.id));
  }, [billedStudents, needle, roster?.students, selectedIds]);
  const atLimit = selected.length >= MAX_SPONSOR_LINKED_STUDENTS;
  return <WorkspaceDetail title={`Linked students (${selected.length} of ${MAX_SPONSOR_LINKED_STUDENTS})`}>
    <div className="grid gap-2">
      <label className={label}>Find a student<input type="search" className={workspaceInputClass} maxLength={100} value={search} onChange={event => setSearch(event.target.value)} aria-describedby="sponsor-student-search-help" /></label>
      <p id="sponsor-student-search-help" className="text-xs text-ui-fg-muted">{canSearchRoster ? "Enter at least 2 characters of a student’s name." : "Search students with invoices at this school by name or invoice number. Enter at least 2 characters."}</p>
      {atLimit && <p role="status" className="text-xs text-ui-fg-muted">Remove a student before adding another.</p>}
      {needle.length >= 2 && !matches.length && <p role="status" className="text-xs text-ui-fg-muted">{searchRoster && roster === undefined ? "Finding students…" : "No matching students to add."}</p>}
      {matches.length > 10 && <p className="text-xs text-ui-fg-muted">Showing the first 10 matches. Narrow your search to see others.</p>}
      {matches.length > 0 && <ul aria-label="Matching students" className="flex flex-col items-start gap-1">
        {matches.slice(0, 10).map(student => <li key={student.id} className="max-w-full"><button type="button" className={`${workspaceControlClass} max-w-full text-left [overflow-wrap:anywhere]`}
          disabled={atLimit} onClick={() => { onChange([...selected, student]); setSearch(""); }}>Add {studentLabel(student)}</button></li>)}
      </ul>}
      {selected.length > 0 && <ul aria-label="Selected students" className="divide-y divide-ui-border">
        {selected.map(student => <li key={student.id} className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm">
          <span className="[overflow-wrap:anywhere]">{studentLabel(student)}</span><button type="button" className={workspaceControlClass} aria-label={`Remove ${studentLabel(student)}`} onClick={() => onChange(selected.filter(row => row.id !== student.id))}>Remove</button>
        </li>)}
      </ul>}
    </div>
  </WorkspaceDetail>;
}

export function SponsorProfileStatusReview({ schoolId, profile, onSaved, onClose }: {
  schoolId: Id<"schools">; profile: SponsorProfileDetailData["profile"];
  onSaved: (id: Id<"sponsorProfiles">, status: SponsorProfileStatus) => void; onClose: () => void;
}) {
  const [status] = useState<SponsorProfileStatus>(() => profile.status === "active" ? "archived" : "active");
  const args = { schoolId, sponsorProfileId: profile._id, status };
  const preview = useQuery(profiles.previewSetSponsorProfileStatus, args);
  const save = useMutation(profiles.setSponsorProfileStatus);
  const key = useRef<string>();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const archive = status === "archived";
  async function confirm() {
    if (!preview || running.current) return;
    key.current ??= crypto.randomUUID();
    running.current = true;
    setBusy(true);
    setError("");
    try {
      onSaved(await save({ ...args, idempotencyKey: key.current }), status);
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The change wasn’t confirmed. Try again."));
    } finally { running.current = false; setBusy(false); }
  }
  return <WorkspaceDialog title={archive ? "Archive sponsor profile" : "Restore sponsor profile"} description={profile.name} placement="right" wide onClose={onClose} closeDisabled={busy}>
    <div className="grid gap-3">
      {preview ? <WorkspaceDetail title="Review status change" rows={[["Linked students", String(preview.linkedStudentCount)]]}
        description={archive ? "This sponsor won’t appear when recording a new deposit. Linked students and financial history stay on file." : "This sponsor can be selected for new deposits again. Financial history stays on file."} />
        : <p role="status">Checking sponsor profile…</p>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={workspacePrimaryClass} disabled={!preview || busy} onClick={() => void confirm()}>{busy ? "Saving…" : archive ? "Archive sponsor" : "Restore sponsor"}</button>
        <button type="button" className={workspaceControlClass} disabled={busy} onClick={onClose}>Back to profile</button>
      </div>
    </div>
  </WorkspaceDialog>;
}
