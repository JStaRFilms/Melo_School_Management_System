"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { PageHeader, StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { buildPortalHref } from "../../../components/portal-workspace/format";

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const portalLearning = api.functions.academic.lessonKnowledgePortal;

type PortalTopicMaterial = FunctionReturnType<typeof portalLearning.getPortalTopicPageData>["approvedMaterials"][number];

function isSupportedPortalUpload(file: File) {
  const normalizedType = file.type.trim().toLowerCase();
  return (
    normalizedType === "application/pdf" ||
    normalizedType === "application/x-pdf" ||
    normalizedType.endsWith("+pdf") ||
    normalizedType.startsWith("text/")
  );
}

function TopicMaterial({ material }: { material: PortalTopicMaterial }) {
  const proof = material.sourceProof;
  const originalFileUrl = proof.originalFileState === "available" ? proof.originalFileUrl : null;

  return (
    <li className="space-y-3 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <h3 className="font-bold text-ui-fg">{material.title}</h3>
          {material.description && <p className="mt-1 text-sm text-ui-fg-muted">{material.description}</p>}
        </div>
        <StatusBadge label="Approved" tone="success" />
      </div>
      {((material.sourceType === "youtube_link" && material.externalUrl) || originalFileUrl) && (
        <div className="flex flex-wrap gap-2">
          {material.sourceType === "youtube_link" && material.externalUrl && (
            <a href={material.externalUrl} target="_blank" rel="noreferrer" className={workspaceControlClass}>
              Open YouTube resource
            </a>
          )}
          {originalFileUrl && (
            <a href={originalFileUrl} target="_blank" rel="noreferrer" className={workspaceControlClass}>
              Open original file
            </a>
          )}
        </div>
      )}
      {proof.extractedTextPreview && (
        <details className="rounded-lg border border-ui-border bg-ui-surface-subtle">
          <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold text-ui-fg">
            Read text preview
          </summary>
          <div className="space-y-2 px-3 pb-3 text-sm text-ui-fg-muted [overflow-wrap:anywhere]">
            <p className="leading-6">{proof.extractedTextPreview}</p>
            <p className="text-xs">
              {proof.originalFileContentType ? `${proof.originalFileContentType} · ` : ""}
              {proof.originalFileSize ? `${Math.max(1, Math.round(proof.originalFileSize / 1024))} KB` : "No file size recorded"}
            </p>
          </div>
        </details>
      )}
      {!originalFileUrl && material.sourceType === "file_upload" && (
        <p className="text-sm text-status-warning-fg">The original file is currently unavailable.</p>
      )}
    </li>
  );
}

function SupplementalUpload({ canUpload, topicId, studentId }: {
  canUpload: boolean;
  topicId: Id<"knowledgeTopics">;
  studentId: Id<"students"> | null;
}) {
  const requestUpload = useMutation(portalLearning.requestPortalSupplementalUploadUrl);
  const finalizeUpload = useMutation(portalLearning.finalizePortalSupplementalUpload);
  const [file, setFile] = useState<File | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "pending" | "success" | "error"; message: string } | null>(null);
  const busy = feedback?.tone === "pending";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canUpload || busy) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const title = String(fields.get("title") ?? "").trim();
    const description = String(fields.get("description") ?? "");
    if (!file) {
      setFeedback({ tone: "error", message: "Choose a file first." });
      return;
    }
    const validationError = !title ? "Add a title before submitting."
      : file.size > MAX_UPLOAD_BYTES ? "Choose a file that is 12 MB or smaller."
        : !isSupportedPortalUpload(file) ? "Choose a PDF or text file." : null;
    if (validationError) {
      setFeedback({ tone: "error", message: validationError });
      return;
    }

    setFeedback({ tone: "pending", message: "Submitting your resource…" });
    const unconfirmed = "We couldn’t confirm your submission. Your details and file are still here.";
    try {
      const { materialId, uploadUrl } = await requestUpload({
        topicId, title, description: description || null, fileContentType: file.type, fileSize: file.size, studentId,
      });
      const response = await fetch(uploadUrl, { method: "POST", body: file });
      if (!response.ok) {
        setFeedback({ tone: "error", message: "The file didn’t upload. You can try again." });
        return;
      }
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" || !("storageId" in payload) || typeof payload.storageId !== "string") {
        setFeedback({ tone: "error", message: unconfirmed });
        return;
      }
      await finalizeUpload({ materialId, storageId: payload.storageId as Id<"_storage">, studentId });
      form.reset();
      setFile(null);
      setFeedback({ tone: "success", message: "Resource submitted for review." });
    } catch (error) {
      setFeedback({ tone: "error", message: error instanceof ConvexError ? getUserFacingErrorMessage(error, unconfirmed) : unconfirmed });
    }
  }

  return (
    <WorkspacePanel title="Upload a supplemental resource" compact>
      <form onSubmit={handleSubmit} className="space-y-3 border-t border-ui-border px-4 py-4 sm:px-5">
        <p className="text-sm text-ui-fg-muted">
          Approved resources remain available. Your upload must be reviewed before it appears for your class.
        </p>
        {!canUpload && (
          <p role="status" className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-fg">
            Uploads are currently unavailable.
          </p>
        )}
        <fieldset hidden={!canUpload} disabled={!canUpload || busy} className="min-w-0 space-y-3">
          <label className="block space-y-1 text-sm font-semibold text-ui-fg">
            <span>Resource title</span>
            <input name="title" className={workspaceInputClass} />
          </label>
          <label className="block space-y-1 text-sm font-semibold text-ui-fg">
            <span>Short description (optional)</span>
            <textarea name="description" className={`${workspaceInputClass} block py-2`} rows={3} />
          </label>
          <label className="block space-y-1 text-sm font-semibold text-ui-fg">
            <span>PDF or text file (up to 12 MB)</span>
            <input type="file" className={`${workspaceInputClass} block py-1.5 file:mr-2 file:rounded-md file:border-0 file:bg-ui-surface-subtle file:px-2 file:py-1 file:text-sm file:font-semibold file:text-ui-fg`}
              accept="application/pdf,application/x-pdf,.pdf,text/plain,text/markdown,text/csv,text/tab-separated-values,.txt,.md,.csv,.tsv"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          </label>
        </fieldset>
        <button type="submit" disabled={!canUpload || busy} className={workspacePrimaryClass}>
          {busy ? "Submitting…" : "Submit for review"}
        </button>
        {feedback && (
          <p role={feedback.tone === "error" ? "alert" : "status"} className={`text-sm ${
            feedback.tone === "error" ? "text-status-error-fg" : feedback.tone === "success" ? "text-status-success-fg" : "text-ui-fg-muted"
          }`}>{feedback.message}</p>
        )}
      </form>
    </WorkspacePanel>
  );
}

export function TopicPage({ topicId }: { topicId: string }) {
  const searchParams = useSearchParams();
  const studentId = searchParams.get("studentId") as Id<"students"> | null;
  const topicData = useQuery(portalLearning.getPortalTopicPageData, {
    topicId: topicId as Id<"knowledgeTopics">, studentId,
  });

  if (topicData === undefined) {
    return <p role="status" className="mx-auto max-w-4xl px-4 py-10 text-ui-fg-muted sm:px-6">Loading topic…</p>;
  }

  const { topic, className, approvedMaterials, canUploadSupplemental } = topicData;
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 lg:py-10">
      <div className="space-y-2">
        <PageHeader tone="first-bell" eyebrow="Family portal / Learning" title={topic.title} description={`${topic.level} · ${className}`}
          className="[overflow-wrap:anywhere]" actions={
            <Link href={buildPortalHref("/learning/topics", { studentId })} className={workspaceControlClass}>
              <ArrowLeft aria-hidden="true" className="size-4" /> Back to topics
            </Link>
          } />
        {topic.summary && <p className="max-w-2xl text-sm text-ui-fg-muted [overflow-wrap:anywhere]">{topic.summary}</p>}
      </div>
      <WorkspacePanel title="Approved resources" compact action={approvedMaterials.length > 0 && (
        <p className="shrink-0 text-xs tabular-nums text-ui-fg-muted">
          {approvedMaterials.length} {approvedMaterials.length === 1 ? "resource" : "resources"}
        </p>
      )}>
        {approvedMaterials.length ? (
          <ul className="divide-y divide-ui-border border-t border-ui-border">
            {approvedMaterials.map((material) => <TopicMaterial key={material._id} material={material} />)}
          </ul>
        ) : (
          <p className="border-t border-ui-border px-4 py-5 text-sm text-ui-fg-muted sm:px-5">No approved resources are available for this topic yet.</p>
        )}
      </WorkspacePanel>
      <SupplementalUpload key={`${topic._id}:${studentId}:${topicData.classId}`} topicId={topic._id} studentId={studentId} canUpload={canUploadSupplemental} />
    </div>
  );
}
