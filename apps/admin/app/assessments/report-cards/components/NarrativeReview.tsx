"use client";
import { useMutation, useQuery } from "convex/react";
import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { getUserFacingErrorMessage } from "@school/shared";
import { PageHeader, workspaceContentClass, workspaceControlClass, workspaceIdentityLinkClass, workspacePrimaryClass } from "@school/ui";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import { deriveSchoolTheme } from "@school/shared/theme";
import { ClassWorkspaceContext } from "@/ClassWorkspaceContext";

type Preview = { status: "draft" | "issued"; issuedAt: number | null; reviewedKey: string | null; snapshot: { schoolName: string; reportAuthorityTitle?: string; primaryColor?: string; accentColor?: string; studentName: string; admissionNumber: string; className: string; sessionName: string; termName: string; subjects: { subjectId: string; name: string; comment: string }[] } };
export function NarrativeReview({ schoolId, studentId, classId, sessionId, termId }: { schoolId: string; studentId: string; classId: string; sessionId: string; termId: string }) {
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [reviewKey, setReviewKey] = useState<string | null>(null);
  const args = { schoolId, studentId, classId, sessionId, termId };
  const preview = useQuery("functions/academic/narrativeReports:getStaffPreview" as never, args as never) as Preview | undefined;
  const publish = useMutation("functions/academic/narrativeReports:publish" as never);
  const snapshot = preview?.snapshot;
  const missing = snapshot?.subjects.filter((subject) => !subject.comment.trim()) ?? [];
  const canReview = preview?.status === "draft" && !!preview.reviewedKey && !!snapshot?.subjects.length && !missing.length;
  const reviewed = !!reviewKey && reviewKey === preview?.reviewedKey;
  const periodQuery = new URLSearchParams({ ...(schoolId ? { schoolId } : {}), sessionId, termId, classId });

  async function handlePublish() {
    if (!snapshot || !canReview || !reviewed || publishing) return;
    if (!window.confirm(`Publish ${snapshot.studentName}'s report for ${snapshot.termName}? Families can then view the published copy.`)) return;
    setPublishing(true);
    setMessage(null);
    try {
      await publish({ ...args, reviewedKey: reviewKey } as never);
      setMessage({ text: "Report published." });
    } catch (error) {
      setMessage({ text: `${getUserFacingErrorMessage(error, "Unable to publish the report.")} Review the preview again before retrying.`, error: true });
    } finally {
      setReviewKey(null);
      setPublishing(false);
    }
  }

  return (
    <div className={`narrative-review ${workspaceContentClass} print:block print:p-0`}>
      <style>{`@media print { @page { size: A4; margin: 14mm; } body { background: white !important; } .rc-no-print { display: none !important; } .workspace-print-root:has(.narrative-review) > aside { display: none !important; } .workspace-print-root:has(.narrative-review), .workspace-print-root:has(.narrative-review) > .workspace-print-pane, .workspace-print-root:has(.narrative-review) .workspace-print-scroll, .workspace-print-root:has(.narrative-review) .workspace-print-content { display: block !important; position: static !important; height: auto !important; max-height: none !important; min-height: 0 !important; overflow: visible !important; width: auto !important; max-width: none !important; margin: 0 !important; padding: 0 !important; } .narrative-review-paper, .narrative-review-paper * { color: #111827 !important; background: white !important; } .narrative-review-paper section { break-inside: auto; } .narrative-review-paper h3 { break-after: avoid; border-color: #111827 !important; } .narrative-review-paper section p { orphans: 3; widows: 3; } }`}</style>
      <PageHeader tone="first-bell" eyebrow="Academics / Report cards" title="Narrative report review" className="rc-no-print"
        description={snapshot ? [snapshot.studentName, snapshot.className, snapshot.termName, snapshot.sessionName].join(" · ") : undefined}
        actions={<>
          <Link className={workspaceControlClass} href={`/assessments/report-cards?${periodQuery}`}>Back to student selection</Link>
          {preview?.status === "issued" && <button type="button" className={workspacePrimaryClass} onClick={() => window.print()}>Print issued report</button>}
        </>} />
      {!preview ? <p role="status" className="rc-no-print text-sm text-ui-fg-muted">Loading report review…</p> : <>
        {schoolId && <ClassWorkspaceContext tabsOnly selection={{ schoolId, classId, sessionId, termId }}
          className={preview.snapshot.className} termName={preview.snapshot.termName} sessionName={preview.snapshot.sessionName} />}
        <div className="space-y-3 rounded-xl border border-ui-border bg-ui-surface p-3.5 sm:p-5 print:border-0 print:p-0">
          {preview.status === "draft" && <p className="rc-no-print text-sm text-ui-fg-muted">Review the report below. Opening the preview does not publish it.</p>}
          <article className="narrative-review-paper mx-auto max-w-3xl rounded border border-[color:var(--melo-document-rule)] bg-[color:var(--melo-document-paper)] p-3.5 text-[color:var(--melo-document-ink)] sm:p-6 print:max-w-none print:rounded-none print:border-0 print:p-0"
            style={deriveSchoolTheme(preview.snapshot.primaryColor, preview.snapshot.accentColor) as CSSProperties}>
            <header className="border-b border-[color:var(--melo-document-rule)] pb-4">
              <p className="mb-2 inline-block rounded bg-[color:var(--school-primary)] px-2.5 py-1 text-xs font-bold text-[color:var(--school-primary-contrast)]">Progress report</p>
              <p className="break-words text-sm font-bold">{preview.snapshot.schoolName}</p>
              <h2 className="break-words text-xl font-extrabold">{preview.snapshot.studentName}</h2>
              <p className="break-words text-sm">{preview.snapshot.admissionNumber} · {preview.snapshot.className} · {preview.snapshot.sessionName} · {preview.snapshot.termName}</p>
              <p className="mt-2 text-sm font-semibold">
                {preview.status === "draft" ? "Draft, not published - not visible to families" :
                  preview.issuedAt !== null ? `Published ${new Date(preview.issuedAt).toLocaleString()}` : "Published"}
              </p>
            </header>
            <div className="space-y-4 pt-4">{preview.snapshot.subjects.map((subject) => (
              <section key={subject.subjectId}>
                <h3 className="break-words border-l-4 border-[color:var(--school-accent)] pl-3 font-bold">{subject.name}</h3>
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{subject.comment.trim() || "No comment yet"}</p>
              </section>
            ))}</div>
            <footer className="mt-5 break-words border-t border-[color:var(--melo-document-rule)] pt-3 text-sm">School head title: {preview.snapshot.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE}</footer>
          </article>
          {preview.status === "draft" && <div className="rc-no-print space-y-3 border-t border-ui-border pt-3">
            {!preview.snapshot.subjects.length ? <p role="alert" className="text-sm text-status-warning-fg">Assign subjects to this class before publishing.</p> :
              missing.length > 0 ? <p role="alert" className="break-words text-sm text-status-warning-fg">Add comments before publishing: {missing.map((subject) => subject.name).join(", ")}.</p> :
              reviewKey && !reviewed ? <p role="status" className="text-sm text-ui-fg-muted">This report has changed. Review the current preview before publishing.</p> : null}
            <Link className={`${workspaceIdentityLinkClass} inline-block text-sm`} href={`/assessments/results/entry?${periodQuery}`}>Open subject comments entry</Link>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <label className="flex min-h-11 items-center gap-2 text-sm font-semibold has-[:disabled]:opacity-60">
                <input type="checkbox" className="size-4 accent-ui-accent-fg" checked={reviewed}
                  disabled={publishing || !canReview} onChange={(event) => {
                    setReviewKey(event.target.checked ? preview.reviewedKey : null);
                    setMessage(null);
                  }} />
                I reviewed this preview
              </label>
              <button type="button" className={workspacePrimaryClass} disabled={publishing || !canReview || !reviewed}
                onClick={() => void handlePublish()}>{publishing ? "Publishing…" : "Publish report"}</button>
            </div>
          </div>}
          {message && <p role={message.error ? "alert" : "status"} className={`rc-no-print text-sm ${message.error ? "text-status-error-fg" : "text-status-success-fg"}`}>{message.text}</p>}
        </div>
      </>}
    </div>
  );
}
