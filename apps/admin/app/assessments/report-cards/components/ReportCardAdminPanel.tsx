"use client";

import { useEffect, useMemo, useState } from "react";
import { workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useMutation, useQuery } from "convex/react";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import type { ReportCardSheetData } from "@school/shared";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import type { ReportCardCertificationState } from "../../../../../../packages/convex/functions/academic/reportCardCertificationState";
import { 
  MessageSquare, 
  Calendar, 
  Users, 
  Save, 
  Trash2, 
  Plus,
  AlertTriangle,
  X,
} from "lucide-react";

function formatDateInputValue(value: number | null) {
  if (!value) return "";

  const date = new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function parseDateInputValue(value: string) {
  if (!value) return null;
  return new Date(`${value}T00:00:00`).getTime();
}

function formatDayAfterInputValue(value: number | null) {
  if (!value) return undefined;

  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + 1);
  return formatDateInputValue(date.getTime());
}

function formatDisplayDate(value: number) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(value)
  );
}

function parseIntegerInputValue(value: string) {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

type PanelProps = {
  studentId: string;
  sessionId: string;
  termId: string;
  reportCard: ReportCardSheetData;
  schoolId: Id<"schools">;
  canEditComments?: boolean;
  canManageGrading?: boolean;
  certificationState?: ReportCardCertificationState | null;
  previewMode?: "issued" | "live";
  onPreviewModeChange?: (mode: "issued" | "live") => void;
};

// Remount the form when the selected branch or report changes so edits and group selection cannot leak across previews.
export function ReportCardAdminPanel(props: PanelProps) {
  return <ReportCardAdminPanelContent key={`${props.schoolId}:${props.studentId}:${props.sessionId}:${props.termId}`} {...props} />;
}

function ReportCardAdminPanelContent({
  studentId,
  sessionId,
  termId,
  reportCard,
  schoolId,
  canEditComments = true,
  canManageGrading = true,
  certificationState,
}: PanelProps) {
  const termSettings = useQuery(
    "functions/academic/reportCardTermSettings:getTermReportCardSettings" as never,
    canManageGrading && termId ? ({ termId, schoolId } as never) : ("skip" as never)
  ) as
    | {
        termId: string;
        termEndDate: number;
        nextTermBegins: number | null;
        linkedNextTermName: string | null;
        defaultTimesSchoolOpened: number | null;
        resultCalculationMode: "standalone" | "cumulative_annual";
        groups: Array<{
          _id: string;
          name: string;
          classIds: string[];
          nextTermBegins: number | null;
          timesSchoolOpened: number | null;
        }>;
      }
    | undefined;
  const classes = useQuery(
    "functions/academic/adminSelectors:getAllClasses" as never,
    canManageGrading ? ({ schoolId } as never) : "skip"
  ) as Array<{ id: string; name: string }> | undefined;
  const saveComments = useMutation(
    "functions/academic/reportCards:saveStudentReportCardComments" as never
  );
  const saveTermDefaults = useMutation(
    "functions/academic/reportCardTermSettings:saveTermReportCardDefaults" as never
  );
  const saveTermGroup = useMutation(
    "functions/academic/reportCardTermSettings:saveTermReportCardSettingGroup" as never
  );
  const deleteTermGroup = useMutation(
    "functions/academic/reportCardTermSettings:deleteTermReportCardSettingGroup" as never
  );

  const hasLiveDraftPreview = Boolean(certificationState?.livePreview);
  const effectiveClassTeacherComment = reportCard.certifiedAt
    ? hasLiveDraftPreview
      ? certificationState?.livePreview?.classTeacherComment ?? ""
      : ""
    : reportCard.classTeacherComment ?? "";
  const effectiveHeadTeacherComment = reportCard.certifiedAt
    ? hasLiveDraftPreview
      ? certificationState?.livePreview?.headTeacherComment ?? ""
      : ""
    : reportCard.headTeacherComment ?? "";

  const [classTeacherComment, setClassTeacherComment] = useState(
    effectiveClassTeacherComment
  );
  const [headTeacherComment, setHeadTeacherComment] = useState(
    effectiveHeadTeacherComment
  );
  const [defaultNextTermBegins, setDefaultNextTermBegins] = useState(
    formatDateInputValue(reportCard.student.nextTermBegins)
  );
  const [defaultTimesOpened, setDefaultTimesOpened] = useState("");
  const [groupId, setGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState("");
  const [groupClassIds, setGroupClassIds] = useState<string[]>([]);
  const [groupNextTermBegins, setGroupNextTermBegins] = useState("");
  const [groupTimesOpened, setGroupTimesOpened] = useState("");
  const [groupError, setGroupError] = useState<string | null>(null);
  const [groupSuccess, setGroupSuccess] = useState<string | null>(null);
  const [isSavingGroup, setIsSavingGroup] = useState(false);
  const [isDeletingGroup, setIsDeletingGroup] = useState(false);
  const [termSettingsReady, setTermSettingsReady] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);
  const [isSavingTermDefaults, setIsSavingTermDefaults] = useState(false);
  const [termDefaultsError, setTermDefaultsError] = useState<string | null>(null);
  const [termDefaultsSuccess, setTermDefaultsSuccess] = useState<string | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentSuccess, setCommentSuccess] = useState<string | null>(null);
  const [isSavingComments, setIsSavingComments] = useState(false);

  useEffect(() => {
    setClassTeacherComment(effectiveClassTeacherComment);
  }, [effectiveClassTeacherComment, studentId, sessionId, termId]);

  useEffect(() => {
    setHeadTeacherComment(effectiveHeadTeacherComment);
  }, [effectiveHeadTeacherComment, studentId, sessionId, termId]);

  useEffect(() => {
    setDefaultNextTermBegins(formatDateInputValue(reportCard.student.nextTermBegins));
  }, [reportCard.student.nextTermBegins, termId]);

  useEffect(() => {
    if (!termSettings) return;
    setDefaultNextTermBegins(formatDateInputValue(termSettings.nextTermBegins));
    setDefaultTimesOpened(
      termSettings.defaultTimesSchoolOpened === null
        ? ""
        : String(termSettings.defaultTimesSchoolOpened)
    );
    setTermSettingsReady(true);
  }, [termSettings]);

  const selectedGroup = useMemo(
    () =>
      termSettings?.groups.find((group) => group._id === selectedGroupId) ?? null,
    [selectedGroupId, termSettings]
  );

  useEffect(() => {
    if (!selectedGroup) {
      if (!isCreatingGroup) {
        setGroupId(null);
        setGroupName("");
        setGroupClassIds([]);
        setGroupNextTermBegins("");
        setGroupTimesOpened("");
      }
      return;
    }
    setGroupId(selectedGroup._id);
    setGroupName(selectedGroup.name);
    setGroupClassIds(selectedGroup.classIds);
    setGroupNextTermBegins(formatDateInputValue(selectedGroup.nextTermBegins));
    setGroupTimesOpened(
      selectedGroup.timesSchoolOpened === null
        ? ""
        : String(selectedGroup.timesSchoolOpened)
    );
  }, [selectedGroup, isCreatingGroup]);

  const handleSaveComments = async () => {
    setIsSavingComments(true);
    setCommentError(null);
    setCommentSuccess(null);

    try {
      await saveComments({
        schoolId,
        studentId,
        sessionId,
        termId,
        classTeacherComment,
        headTeacherComment,
      } as never);
      setCommentSuccess("Comments saved.");
    } catch (error) {
      setCommentError(
        error instanceof Error
          ? error.message
          : "Unable to save comments."
      );
    } finally {
      setIsSavingComments(false);
    }
  };

  const handleSaveTermDefaults = async () => {
    setIsSavingTermDefaults(true);
    setTermDefaultsError(null);
    setTermDefaultsSuccess(null);

    try {
      const nextTermBegins = parseDateInputValue(defaultNextTermBegins);
      if (
        nextTermBegins !== null &&
        termSettings &&
        nextTermBegins <= termSettings.termEndDate
      ) {
        throw new Error(
          `Resumption must be after this term ends on ${formatDisplayDate(termSettings.termEndDate)}.`
        );
      }

      await saveTermDefaults({
        schoolId,
        termId,
        nextTermBegins,
        defaultTimesSchoolOpened: parseIntegerInputValue(defaultTimesOpened),
        resultCalculationMode:
          termSettings?.resultCalculationMode ??
          reportCard.resultCalculationMode ??
          "standalone",
      } as never);
      setTermDefaultsSuccess("Term defaults saved.");
    } catch (error) {
      setTermDefaultsError(
        error instanceof Error
          ? error.message
          : "Unable to save defaults."
      );
    } finally {
      setIsSavingTermDefaults(false);
    }
  };

  const handleSaveGroup = async () => {
    setIsSavingGroup(true);
    setGroupError(null);
    setGroupSuccess(null);

    try {
      const nextTermBegins = parseDateInputValue(groupNextTermBegins);
      if (
        nextTermBegins !== null &&
        termSettings &&
        nextTermBegins <= termSettings.termEndDate
      ) {
        throw new Error(
          `Resumption must be after this term ends on ${formatDisplayDate(termSettings.termEndDate)}.`
        );
      }

      const nextGroupId = (await saveTermGroup({
        schoolId,
        groupId,
        termId,
        name: groupName,
        classIds: groupClassIds,
        nextTermBegins,
        timesSchoolOpened: parseIntegerInputValue(groupTimesOpened),
      } as never)) as string;
      setSelectedGroupId(nextGroupId);
      setIsCreatingGroup(false);
      setGroupSuccess("Class group saved.");
    } catch (error) {
      setGroupError(
        error instanceof Error
          ? error.message
          : "Unable to save group."
      );
    } finally {
      setIsSavingGroup(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (!groupId) return;
    setIsDeletingGroup(true);
    setGroupError(null);
    setGroupSuccess(null);
    try {
      await deleteTermGroup({ schoolId, groupId } as never);
      setSelectedGroupId(null);
      setIsCreatingGroup(false);
      setGroupSuccess("Group removed.");
    } catch (error) {
      setGroupError(
        error instanceof Error
          ? error.message
          : "Unable to delete group."
      );
    } finally {
      setIsDeletingGroup(false);
    }
  };

  const handleStartCreateGroup = () => {
    setSelectedGroupId(null);
    setGroupId(null);
    setGroupName("");
    setGroupClassIds([]);
    setGroupNextTermBegins("");
    setGroupTimesOpened("");
    setGroupError(null);
    setGroupSuccess(null);
    setIsCreatingGroup(true);
  };

  const handleCancelGroupEditor = () => {
    setSelectedGroupId(null);
    setIsCreatingGroup(false);
    setGroupId(null);
    setGroupName("");
    setGroupClassIds([]);
    setGroupNextTermBegins("");
    setGroupTimesOpened("");
    setGroupError(null);
    setGroupSuccess(null);
  };

  const showCommentEditor =
    canEditComments &&
    (!reportCard.certifiedAt ||
      Boolean(certificationState?.canSaveDraftComments && certificationState.livePreview));

  return (
    <div className="rc-no-print space-y-4">
      {/* Student Specific Section */}
      {showCommentEditor && <section className="space-y-4">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-ui-fg-muted" />
            <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg-muted">
              Student Performance
            </h3>
          </div>
          {reportCard.certifiedAt && (
            <span className="rounded-full border border-status-warning-border bg-status-warning-bg px-2 py-0.5 text-[10px] font-bold text-status-warning-fg">
              Draft edits
            </span>
          )}
        </div>
        {reportCard.certifiedAt && (
          <p className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-amber-950">
            Saving comments updates the live draft only. Re-certify the report card above to update the certified copy.
          </p>
        )}

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="class-teacher-comment" className="text-xs font-bold">Class teacher comment</label>
            <textarea id="class-teacher-comment"
              value={classTeacherComment}
              onChange={(event) => {
                setClassTeacherComment(event.target.value);
                setCommentError(null);
                setCommentSuccess(null);
              }}
              rows={3}
              className={`${workspaceInputClass} py-2`}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="head-teacher-comment" className="text-xs font-bold">{(reportCard.certifiedAt ? certificationState?.livePreview?.reportAuthorityTitle : reportCard.reportAuthorityTitle) ?? DEFAULT_REPORT_AUTHORITY_TITLE} comment</label>
            <textarea id="head-teacher-comment"
              value={headTeacherComment}
              onChange={(event) => {
                setHeadTeacherComment(event.target.value);
                setCommentError(null);
                setCommentSuccess(null);
              }}
              rows={3}
              className={`${workspaceInputClass} py-2`}
            />
          </div>

          {(commentError || commentSuccess) && (
            <div className={`text-[11px] font-bold px-1 ${commentError ? "text-status-error-fg" : "text-status-success-fg"}`}>
              {commentError || commentSuccess}
            </div>
          )}

          <button
            type="button"
            onClick={handleSaveComments}
            disabled={isSavingComments}
            className={workspacePrimaryClass}
          >
            <Save aria-hidden="true" className="h-3.5 w-3.5" />
            <span>{isSavingComments ? "Saving…" : "Save comments"}</span>
          </button>
        </div>
      </section>}

      {canManageGrading && <>
      {/* Global Term Settings */}
      <section className="space-y-4 pt-6 border-t border-ui-border">
        <div className="flex items-center gap-2 px-1">
          <Calendar className="h-4 w-4 text-ui-fg-muted" />
          <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg-muted">
            Term Defaults & Resumption
          </h3>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-ui-fg ml-1">Resumption</span>
              {termSettings?.linkedNextTermName && (
                <span className="text-[9px] font-bold text-ui-accent-fg bg-ui-surface-subtle border border-ui-border px-1.5 py-0.5 rounded">
                  {termSettings.linkedNextTermName}
                </span>
              )}
            </div>
            <input
              type="date"
              value={defaultNextTermBegins}
              min={formatDayAfterInputValue(termSettings?.termEndDate ?? null)}
              onChange={(event) => {
                setDefaultNextTermBegins(event.target.value);
                setTermDefaultsError(null);
                setTermDefaultsSuccess(null);
              }}
              className={workspaceInputClass}
            />
          </div>
          <div className="space-y-1.5">
            <span className="text-[11px] font-bold text-ui-fg ml-1">Times Opened</span>
            <input
              type="number"
              value={defaultTimesOpened}
              onChange={(event) => setDefaultTimesOpened(event.target.value)}
              className={workspaceInputClass}
              placeholder="Total days"
            />
          </div>
        </div>

        {termSettings?.linkedNextTermName &&
          defaultNextTermBegins &&
          defaultNextTermBegins !==
            formatDateInputValue(termSettings.nextTermBegins) && (
            <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-2.5 text-[11px] font-medium text-status-warning-fg flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-status-warning-fg shrink-0 mt-0.5" />
              <span>
                <strong>Calendar Sync:</strong> Saving this date will update the start date of{" "}
                <strong>{termSettings.linkedNextTermName}</strong> across your school calendar.
              </span>
            </div>
          )}

        {(termDefaultsError || termDefaultsSuccess) && (
          <div className={`text-[11px] font-bold px-1 ${termDefaultsError ? "text-status-error-fg" : "text-status-success-fg"}`}>
            {termDefaultsError || termDefaultsSuccess}
          </div>
        )}

        <button
          type="button"
          onClick={handleSaveTermDefaults}
          disabled={isSavingTermDefaults || !termSettingsReady}
          className="w-full min-h-11 flex items-center justify-center gap-2 rounded-xl border border-ui-border bg-ui-surface text-xs font-black uppercase tracking-widest text-ui-fg-muted transition hover:bg-ui-surface-subtle disabled:opacity-30 shadow-sm active:scale-[0.98]"
        >
          <Save className="h-3.5 w-3.5 opacity-40" />
          <span>Save Defaults</span>
        </button>
      </section>

      {/* Class Overrides / Groups */}
      <section className="space-y-4 pt-6 border-t border-ui-border">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-ui-fg-muted" />
            <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg-muted">
              Class Groups
            </h3>
          </div>
          <button
            type="button"
            onClick={
              isCreatingGroup || selectedGroupId
                ? handleCancelGroupEditor
                : handleStartCreateGroup
            }
            className="min-h-11 px-2 py-1 hover:bg-ui-surface-subtle rounded-lg transition-colors group flex items-center gap-1 text-[11px] font-bold text-ui-fg-muted"
            title={
              isCreatingGroup || selectedGroupId
                ? "Close form"
                : "Create new class group override"
            }
          >
            {isCreatingGroup || selectedGroupId ? (
              <>
                <X className="h-3.5 w-3.5 text-ui-fg-muted group-hover:text-ui-fg" />
                <span className="text-[10px] font-semibold">Close</span>
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5 text-ui-fg-muted group-hover:text-ui-fg" />
                <span className="text-[10px] font-semibold">Add Group</span>
              </>
            )}
          </button>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
          {(termSettings?.groups ?? []).map((group) => (
            <button
              key={group._id}
              type="button"
              onClick={() => {
                if (selectedGroupId === group._id) {
                  handleCancelGroupEditor();
                } else {
                  setIsCreatingGroup(false);
                  setSelectedGroupId(group._id);
                }
              }}
              className={`flex-none px-4 py-2 rounded-xl text-[11px] font-bold border transition-all ${
                selectedGroupId === group._id
                  ? "bg-ui-accent border-slate-950 text-ui-accent-contrast shadow-lg shadow-slate-950/20"
                  : "bg-ui-surface border-ui-border text-ui-fg-muted hover:border-ui-border hover:bg-ui-surface-subtle"
              }`}
            >
              {group.name}
            </button>
          ))}
          {(termSettings?.groups ?? []).length === 0 && !isCreatingGroup && (
            <div className="flex items-center justify-between w-full p-2.5 rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle">
              <span className="text-[11px] font-medium text-ui-fg-muted italic">No overrides set</span>
              <button
                type="button"
                onClick={handleStartCreateGroup}
                className="inline-flex min-h-11 items-center text-xs font-bold text-ui-accent-fg underline underline-offset-2"
              >
                + Create Override
              </button>
            </div>
          )}
        </div>

        {(isCreatingGroup || selectedGroupId !== null) && (
          <div className="space-y-4 rounded-2xl border border-ui-border bg-ui-surface-subtle p-3.5">
            <div className="flex items-center justify-between">
              <h4 className="text-[11px] font-black uppercase tracking-wider text-ui-fg-muted">
                {selectedGroupId
                  ? `Edit "${groupName || "Group"}"`
                  : "New Class Group Override"}
              </h4>
              <button
                type="button"
                onClick={handleCancelGroupEditor}
                className="grid min-h-11 min-w-11 place-items-center rounded-lg text-ui-fg-muted hover:bg-ui-surface-subtle"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
             <div className="space-y-1.5">
              <span className="text-[11px] font-bold text-ui-fg ml-1">Group Name</span>
              <input
                value={groupName}
                onChange={(event) => setGroupName(event.target.value)}
                className={workspaceInputClass}
                placeholder="e.g. Preschool"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] font-bold text-ui-fg ml-1">Included Classes</span>
              <div className="max-h-28 overflow-y-auto rounded-xl border border-ui-border bg-ui-surface p-2">
                {(classes ?? []).map((classOption) => (
                  <label key={classOption.id} className="flex min-h-11 items-center gap-2 p-1.5 hover:bg-ui-surface-subtle rounded-lg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={groupClassIds.includes(classOption.id)}
                      onChange={(event) => {
                        setGroupClassIds(cur => 
                          event.target.checked ? [...cur, classOption.id] : cur.filter(id => id !== classOption.id)
                        );
                      }}
                      className="rounded border-ui-border text-ui-fg focus:ring-ui-accent-fg"
                    />
                    <span className="text-[12px] font-medium text-ui-fg-muted">{classOption.name}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-ui-fg ml-1">Resumption</span>
                <input
                  type="date"
                  value={groupNextTermBegins}
                  min={formatDayAfterInputValue(termSettings?.termEndDate ?? null)}
                  onChange={(event) => {
                    setGroupNextTermBegins(event.target.value);
                    setGroupError(null);
                    setGroupSuccess(null);
                  }}
                  className={workspaceInputClass}
                />
              </div>
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-ui-fg ml-1">Opened</span>
                <input
                  type="number"
                  value={groupTimesOpened}
                  onChange={(event) => setGroupTimesOpened(event.target.value)}
                  className={workspaceInputClass}
                  placeholder="Days"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={handleSaveGroup}
                disabled={isSavingGroup}
                className="flex-1 min-h-11 flex items-center justify-center rounded-lg bg-ui-accent text-[10px] font-black uppercase tracking-widest text-ui-accent-contrast shadow-sm"
              >
                {isSavingGroup ? "Saving..." : "Save Group"}
              </button>
              {groupId && (
                <button
                  type="button"
                  onClick={handleDeleteGroup}
                  aria-label="Delete group"
                  disabled={isDeletingGroup}
                  className="w-11 min-h-11 flex items-center justify-center rounded-lg border border-status-error-border bg-status-error-bg text-status-error-fg hover:bg-status-error-bg transition-colors"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
            
            {(groupError || groupSuccess) && (
              <p className={`text-[10px] font-bold text-center ${groupError ? "text-status-error-fg" : "text-status-success-fg"}`}>
                {groupError || groupSuccess}
              </p>
            )}
          </div>
        )}
      </section>

      </>}
    </div>
  );
}
