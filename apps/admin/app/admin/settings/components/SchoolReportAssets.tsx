"use client";

import { useId, useState } from "react";
import Image from "next/image";
import { useAction, useMutation } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { workspaceControlClass } from "@school/ui";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";

export const SCHOOL_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_SCHOOL_IMAGE_BYTES = 768 * 1024;

const assets = [
  { kind: "school_stamp", label: "School stamp", name: "stamp", urlKey: "schoolStampUrl" },
  { kind: "head_teacher_signature", label: "School head’s signature", name: "signature", urlKey: "headTeacherSignatureUrl" },
] as const;
type Asset = (typeof assets)[number];

export function SchoolReportAssets({ schoolId, images, canManageBranding }: {
  schoolId: Id<"schools">;
  images: Record<Asset["urlKey"], string | null>;
  canManageBranding: boolean;
}) {
  const save = useAction(api.functions.academic.schoolBranding.saveSchoolReportAsset);
  const remove = useMutation(api.functions.academic.schoolBranding.removeSchoolReportAsset);
  const timingHint = useId();
  const [pending, setPending] = useState<{ kind: Asset["kind"]; operation: "upload" | "remove" } | null>(null);
  const [feedback, setFeedback] = useState<{ kind: Asset["kind"]; message: string; error?: boolean } | null>(null);
  const [confirm, setConfirm] = useState<Asset | null>(null);

  const upload = async (asset: Asset, file: File) => {
    if (!canManageBranding || pending) return;
    if (!SCHOOL_IMAGE_TYPES.includes(file.type) || file.size === 0 || file.size > MAX_SCHOOL_IMAGE_BYTES) {
      setFeedback({ kind: asset.kind, message: "Choose a PNG, JPEG or WebP image up to 768 KB.", error: true });
      return;
    }
    setFeedback(null);
    setPending({ kind: asset.kind, operation: "upload" });
    try {
      await save({ schoolId, assetKind: asset.kind, bytes: await file.arrayBuffer(), fileName: file.name, contentType: file.type });
      setFeedback({ kind: asset.kind, message: `${asset.label} uploaded.` });
    } catch {
      setFeedback({ kind: asset.kind, message: `Could not upload the ${asset.name}. Choose the file again to retry.`, error: true });
    } finally {
      setPending(null);
    }
  };

  const removeCurrent = async () => {
    if (!confirm || !canManageBranding || pending) return;
    setFeedback(null);
    setPending({ kind: confirm.kind, operation: "remove" });
    try {
      await remove({ schoolId, assetKind: confirm.kind });
      setFeedback({ kind: confirm.kind, message: `${confirm.label} removed.` });
      setConfirm(null);
    } catch {
      setFeedback({ kind: confirm.kind, message: `Could not remove the ${confirm.name}. Try again.`, error: true });
      setConfirm(null);
    } finally {
      setPending(null);
    }
  };

  return <>
    {canManageBranding && <>
      <p id={timingHint} className="text-sm text-ui-fg-muted">Stamp and signature uploads start as soon as you choose a file. You don’t need to click Save settings.</p>
      <p className="text-xs text-ui-fg-muted">PNG, JPEG or WebP up to 768 KB. A transparent PNG works best for the signature.</p>
    </>}
    <div className="grid gap-4 sm:grid-cols-2">
      {assets.map((asset) => {
        const url = images[asset.urlKey];
        return <div key={asset.kind} className="space-y-2 rounded-xl border border-ui-border p-3">
          <h3 className="text-sm font-semibold text-ui-fg">{asset.label}</h3>
          <div className="relative grid h-20 place-items-center rounded-lg bg-ui-surface-subtle text-sm text-ui-fg-muted">
            {url ? <Image src={url} alt={asset.label} fill unoptimized className="object-contain p-2" /> : "No image uploaded"}
          </div>
          {canManageBranding && <div className="flex flex-wrap items-center gap-2">
            <label className={`${workspaceControlClass} cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-ui-accent-fg has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50`}>
              {url ? "Replace" : "Upload"} {asset.name}
              <input type="file" accept={SCHOOL_IMAGE_TYPES.join(",")} aria-describedby={timingHint} disabled={Boolean(pending)} className="sr-only" onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void upload(asset, file);
              }} />
            </label>
            {url && <button type="button" disabled={Boolean(pending)} onClick={() => setConfirm(asset)} className={workspaceControlClass}>
              Remove {asset.name}
            </button>}
          </div>}
          <p role="status" className="text-xs text-ui-fg-muted empty:sr-only">
            {pending?.kind === asset.kind ? `${pending.operation === "upload" ? "Uploading" : "Removing"} ${asset.name}…`
              : feedback?.kind === asset.kind && !feedback.error ? feedback.message : null}
          </p>
          {feedback?.kind === asset.kind && feedback.error && <p role="alert" className="text-sm text-status-error-fg">{feedback.message}</p>}
        </div>;
      })}
    </div>
    <ConfirmationModal isOpen={confirm !== null} onClose={() => setConfirm(null)} onConfirm={removeCurrent}
      title={`Remove ${confirm?.name ?? "image"}?`}
      description="This removes the image from future reports. Certified reports keep their original image."
      confirmLabel="Remove image" confirmVariant="danger" isLoading={pending?.operation === "remove"} confirmDisabled={!canManageBranding} />
  </>;
}
