"use client";

import { PageHeader, WorkspacePanel, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import type { SelectorOption, StudentOption } from "./types";
import { WorkbenchSelectorField } from "./WorkbenchSelectorField";

interface WorkbenchHeaderProps {
  sessionName: string;
  termName: string;
  sessionOptions: SelectorOption[];
  termOptions: SelectorOption[];
  classOptions: SelectorOption[];
  studentOptions: StudentOption[];
  selectedSessionId: string | null;
  selectedTermId: string | null;
  selectedClassId: string | null;
  selectedStudentId: string | null;
  isLoadingSessions: boolean;
  isLoadingTerms: boolean;
  isLoadingClasses: boolean;
  isLoadingStudents: boolean;
  onSessionChange: (sessionId: string | null) => void;
  onTermChange: (termId: string | null) => void;
  onClassChange: (classId: string | null) => void;
  onStudentChange: (studentId: string | null) => void;
  onNextStudent: () => void;
  printHref?: string;
}

export function WorkbenchHeader({
  sessionName,
  termName,
  sessionOptions,
  termOptions,
  classOptions,
  studentOptions,
  selectedSessionId,
  selectedTermId,
  selectedClassId,
  selectedStudentId,
  isLoadingSessions,
  isLoadingTerms,
  isLoadingClasses,
  isLoadingStudents,
  onSessionChange,
  onTermChange,
  onClassChange,
  onStudentChange,
  onNextStudent,
  printHref,
}: WorkbenchHeaderProps) {
  const currentIndex = studentOptions.findIndex(
    (student) => student.id === selectedStudentId
  );
  const studentPosition =
    selectedStudentId && currentIndex >= 0
      ? `${currentIndex + 1} of ${studentOptions.length}`
      : null;

  return (
    <div className="space-y-4">
      <PageHeader tone="first-bell" eyebrow="Report card workbench"
        title={classOptions.find(option => option.id === selectedClassId)?.name ?? "Learner reports"}
        description={`${sessionName} · ${termName}`}
        actions={<>
          {printHref && <a href={printHref} className={workspaceControlClass}>Print view</a>}
          <button type="button" onClick={onNextStudent} disabled={studentOptions.length < 2} className={workspacePrimaryClass}>
            Next {studentPosition && <span className="tabular-nums">· {studentPosition}</span>}
          </button>
        </>} />

      <WorkspacePanel title="Choose a learner" compact>
      <div className="grid grid-cols-1 gap-3 px-3 pb-3 sm:grid-cols-2 xl:grid-cols-4">
        <WorkbenchSelectorField
          label="Session"
          value={selectedSessionId}
          options={sessionOptions}
          placeholder={isLoadingSessions ? "Loading..." : "Select session"}
          disabled={isLoadingSessions}
          onChange={onSessionChange}
        />
        <WorkbenchSelectorField
          label="Term"
          value={selectedTermId}
          options={termOptions}
          placeholder={
            !selectedSessionId
              ? "Pick a session"
              : isLoadingTerms
                ? "Loading..."
                : "Select term"
          }
          disabled={!selectedSessionId || isLoadingTerms}
          onChange={onTermChange}
        />
        <WorkbenchSelectorField
          label="Class"
          value={selectedClassId}
          options={classOptions}
          placeholder={isLoadingClasses ? "Loading..." : "Select class"}
          disabled={!selectedTermId || isLoadingClasses}
          onChange={onClassChange}
        />
        <WorkbenchSelectorField
          label="Student"
          value={selectedStudentId}
          options={studentOptions.map((student) => ({
            id: student.id,
            name: `${student.name} (${student.admissionNumber})`,
          }))}
          placeholder={
            !selectedClassId
              ? "Pick a class"
              : isLoadingStudents
                ? "Loading..."
                : "Select student"
          }
          disabled={!selectedClassId || isLoadingStudents}
          onChange={onStudentChange}
        />
      </div>
      </WorkspacePanel>
    </div>
  );
}
