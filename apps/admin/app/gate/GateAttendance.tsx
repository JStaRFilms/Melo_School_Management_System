"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Search } from "lucide-react";
import { StatusBadge, StudentStatusAvatar, WorkspacePanel } from "@school/ui";
import type { GateEvent, GateStudent } from "@/gate-store";
import { GateContactControls } from "./GateContactControls";
import { useGateAttendance } from "./useGateAttendance";

const modeLabels = { in: "Arrival", out: "Departure" } as const;

function StudentPhoto({ student, large = false }: { student: GateStudent; large?: boolean }) {
  const [unavailablePhoto, setUnavailablePhoto] = useState<string>();
  return <div onErrorCapture={() => setUnavailablePhoto(student.photoUrl ?? undefined)}>
    <StudentStatusAvatar name={student.firstName} status="neutral"
      photoUrl={student.photoUrl === unavailablePhoto ? null : student.photoUrl} className={large ? "size-28 text-xl md:size-24" : "size-11"} />
  </div>;
}

function Clearance({ student, expired }: { student: GateStudent; expired: boolean }) {
  if (expired) return <StatusBadge label="Clearance unavailable" tone="neutral" borderStyle="dotted" />;
  return student.entryStatus === "cleared"
    ? <StatusBadge label="Cleared" tone="success" borderStyle="solid" />
    : <StatusBadge label="Hold" tone="warning" borderStyle="dashed" />;
}

export function GateAttendance({ scope, online, canReveal }: {
  scope: Parameters<typeof useGateAttendance>[0]; online: boolean; canReveal: boolean;
}) {
  const gate = useGateAttendance(scope, online);
  const [direction, setDirection] = useState<GateEvent["direction"]>("in");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<{ id: GateStudent["studentId"]; direction: GateEvent["direction"]; open: boolean }>();
  const [limit, setLimit] = useState(30);
  const [wide, setWide] = useState(true);
  const rosterPane = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const revokedAlert = useRef<HTMLParagraphElement>(null);
  const focusTarget = useRef<"confirmation" | "roster">(undefined);
  const rosterPosition = useRef<{ list: number; page: number }>(undefined);
  const expired = gate.lease === "expired";
  const students = gate.roster?.students ?? [];
  const matches = students.filter(student => student.firstName.toLowerCase().includes(search.trim().toLowerCase()));
  const student = selection?.open ? students.find(row => row.studentId === selection.id) : undefined;
  const phoneConfirmation = !wide && !!student;
  const mode = modeLabels[direction].toLowerCase();
  const lastMode = gate.lastCapture && modeLabels[gate.lastCapture.direction];

  // The standalone workspace scrolls its main element, not the document.
  const rememberRosterPosition = useCallback(() => {
    rosterPosition.current = { list: list.current?.scrollTop ?? 0, page: rosterPane.current?.closest("main")?.scrollTop ?? 0 };
  }, []);

  useLayoutEffect(() => {
    const media = window.matchMedia?.("(min-width: 768px)"); // Match the layout's md breakpoint.
    if (!media) return;
    function update(event: MediaQueryList | MediaQueryListEvent) {
      if (!event.matches && confirmation.current) {
        rememberRosterPosition();
        if (rosterPane.current?.contains(document.activeElement)) focusTarget.current = "confirmation";
      } else if (event.matches && document.activeElement === back.current) {
        focusTarget.current = "confirmation";
      }
      setWide(event.matches);
    }
    update(media);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [rememberRosterPosition]);

  useLayoutEffect(() => {
    if (gate.revoked) {
      revokedAlert.current?.focus();
      return;
    }
    if (!student && selection?.open) setSelection(undefined);

    const position = rosterPosition.current;
    if (!phoneConfirmation && position) {
      rosterPosition.current = undefined;
      if (list.current) list.current.scrollTop = position.list;
      if (!wide) {
        const page = rosterPane.current?.closest("main");
        if (page) page.scrollTop = position.page;
        if (document.activeElement === document.body) focusTarget.current = "roster";
      }
    }
    if (focusTarget.current === "confirmation") confirmation.current?.focus();
    if (focusTarget.current === "roster") (selectedRow.current ?? searchInput.current)?.focus({ preventScroll: true });
    focusTarget.current = undefined;
  }, [gate.revoked, phoneConfirmation, selection, student, wide]);

  if (gate.revoked) return <p ref={revokedAlert} tabIndex={-1} role="alert">You no longer have access to Gate attendance.</p>;
  return <div className="space-y-4 sm:space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Gate attendance</h1>
        <p className="text-sm text-ui-fg-muted">Arrival and departure</p>
      </div>
    </div>

    {gate.roster && gate.lease !== "current" && <p role="status" className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">
      {expired ? "The saved clearance has expired. Record attendance only." : "Saved clearance expires soon. Refresh when connected."}
      {online && !gate.syncing && <button type="button" className="ml-2 min-h-11 underline underline-offset-4" onClick={gate.retry}>Refresh now</button>}
    </p>}
    {(gate.error || gate.captureFailed) && <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-sm text-status-error-fg">
      {gate.captureFailed && <p>Attendance wasn’t saved on this device. Try recording it again.</p>}
      {gate.error && <p>{gate.error}
        {online && gate.ready && <button type="button" className="ml-2 min-h-11 underline underline-offset-4" onClick={gate.retry}>Try again</button>}
      </p>}
    </div>}
    {gate.conflicts > 0 && <p role="alert" className="text-sm text-status-error-fg">
      {gate.conflicts === 1 ? "1 attendance entry was rejected." : `${gate.conflicts} attendance entries were rejected.`} Tell your school administrator.
    </p>}
    {gate.receipt && !gate.captureFailed && !gate.saving && <p role="status" className="rounded-lg border border-ui-border bg-ui-surface p-3 text-sm">
      {gate.receipt === "queued" ? `${lastMode} saved on this device. Waiting to sync.`
        : gate.receipt === "recorded" ? `${lastMode} recorded.` : `${lastMode} wasn’t recorded.`}
    </p>}

    <div role="group" aria-label="Attendance direction" className="grid max-w-md grid-cols-2 gap-1 rounded-xl border border-ui-border bg-ui-surface-subtle p-1">
      {(["in", "out"] as const).map(value => {
        const Icon = value === "in" ? ArrowDownLeft : ArrowUpRight;
        return <button key={value} type="button" aria-pressed={direction === value} onClick={() => {
          if (direction !== value) setSelection(undefined);
          setDirection(value);
        }} className={`flex min-h-11 items-center justify-center gap-2 rounded-lg text-sm font-bold ${direction === value ? "bg-[color:var(--melo-nav-selected)] text-ui-accent-fg" : "text-ui-fg-muted"}`}>
          <Icon aria-hidden="true" size={17} /> {modeLabels[value]}
        </button>;
      })}
    </div>

    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div ref={rosterPane} hidden={phoneConfirmation}>
        <WorkspacePanel title="Student roster" description="Check the student’s face before recording attendance.">
          <div className="p-3 sm:p-4">
            <label className="relative block">
              <span className="sr-only">Find a student by first name</span>
              <Search size={17} aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 text-ui-fg-muted" />
              <input ref={searchInput} type="search" value={search} onChange={event => {
                setSearch(event.currentTarget.value); setSelection(undefined); setLimit(30);
              }} autoComplete="off" placeholder="Find a student by first name" className="min-h-11 w-full rounded-lg border border-ui-border bg-ui-surface pl-9 pr-3 text-base" />
            </label>
            {!gate.roster ? <p role="status" className="mt-3 text-sm text-ui-fg-muted">{gate.error ? "The roster is unavailable." : !gate.ready || online ? "Loading the student roster…" : "No roster is saved on this device. Reconnect to load it."}</p>
              : matches.length === 0 ? <p className="mt-3 text-sm text-ui-fg-muted">{search.trim() ? "No students match that first name." : "No students are on this roster."}</p>
              : <ul ref={list} className="mt-3 max-h-[28rem] divide-y divide-ui-border overflow-y-auto">
                {matches.slice(0, limit).map(row => {
                  const selected = selection?.id === row.studentId;
                  return <li key={row.studentId}>
                    <button ref={selected ? selectedRow : undefined} type="button" aria-pressed={selected} onClick={() => {
                      if (!wide) rememberRosterPosition();
                      focusTarget.current = "confirmation";
                      setSelection({ id: row.studentId, direction, open: true });
                    }} className={`flex min-h-14 w-full flex-wrap items-center justify-between gap-2 rounded-lg p-2 text-left hover:bg-ui-surface-subtle ${selected ? "bg-ui-surface-subtle outline outline-1 outline-ui-accent-fg" : ""}`}>
                      <span className="flex min-w-0 items-center gap-2"><StudentPhoto student={row} /><span className="min-w-0 break-words"><strong className="block text-sm">{row.firstName}</strong><span className="block text-xs text-ui-fg-muted">{row.className}</span></span></span>
                      <Clearance student={row} expired={expired} />
                    </button>
                  </li>;
                })}
              </ul>}
            {matches.length > limit && <button type="button" className="min-h-11 px-2 text-sm text-ui-accent-fg underline" onClick={() => setLimit(value => value + 30)}>Show more students</button>}
          </div>
        </WorkspacePanel>
      </div>

      {(wide || student) && <div className={student ? undefined : "hidden md:block"}>
        {phoneConfirmation && <button ref={back} type="button" className="mb-2 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-bold text-ui-accent-fg hover:bg-ui-surface-subtle"
          onClick={() => {
            focusTarget.current = "roster";
            setSelection(current => current && { ...current, open: false });
          }}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to search
        </button>}
        <WorkspacePanel title={student ? `Confirm ${mode}` : "Confirm the face"}>
          <div ref={student ? confirmation : undefined} tabIndex={student ? -1 : undefined} role={student ? "group" : undefined} aria-label={student ? `Confirm ${mode}` : undefined} className="space-y-3 p-4">
            {student ? <>
              <div className="flex flex-wrap items-center gap-3">
                <StudentPhoto student={student} large />
                <div className="min-w-0 break-words"><h3 className="text-lg font-extrabold">{student.firstName}</h3><p className="mb-1 text-sm text-ui-fg-muted">{student.className}</p>
                  <Clearance student={student} expired={expired} /></div>
              </div>
              <p className="text-sm text-ui-fg-muted">Check the student’s face. If there’s no photo, verify their identity before recording.</p>
              {!expired && student.entryStatus === "hold" && <p className="text-sm font-semibold text-status-warning-fg">Refer to Accounts for review. Still record the {mode}.</p>}
              {expired && <p className="text-sm text-status-warning-fg">Attendance only. There’s no current clearance decision.</p>}
              <button type="button" disabled={gate.saving} className="min-h-11 w-full rounded-lg bg-[color:var(--school-primary)] px-4 font-bold text-[color:var(--school-primary-contrast)] disabled:opacity-60"
                onClick={async () => {
                  if (await gate.capture(student, direction)) {
                    setSelection(current => current?.id === student.studentId && current.direction === direction && current.open
                      ? { ...current, open: false } : current);
                  }
                }}>
                {gate.saving ? "Saving…" : `Record ${mode}`}
              </button>
              {online && canReveal && <GateContactControls key={student.studentId} schoolId={scope.schoolId} student={student} />}
            </> : <p className="text-sm text-ui-fg-muted">Choose a student, then check their face before recording attendance.</p>}
          </div>
        </WorkspacePanel>
      </div>}
    </div>
    {(!online || gate.pending > 0 || gate.syncing) && <WorkspacePanel title={online ? "Attendance sync" : "Offline queue"}>
      <div className="space-y-1 p-4 text-sm text-ui-fg-muted">
        <p role="status">{gate.syncing ? "Syncing with the school…" : gate.pending === 0 ? "No attendance waiting to sync."
          : `${gate.pending} ${gate.pending === 1 ? "entry" : "entries"} waiting to sync. ${online ? "Not yet confirmed by the school." : "Reconnect to sync."}`}</p>
        {gate.pending > 0 && <p>Signing out before syncing will remove these entries from this device.</p>}
      </div>
    </WorkspacePanel>}
  </div>;
}
