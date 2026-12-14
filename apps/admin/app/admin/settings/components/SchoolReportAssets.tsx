"use client";

import { useState } from "react";
import Image from "next/image";
import { useAction, useMutation } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";

export const SCHOOL_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_SCHOOL_IMAGE_BYTES = 768 * 1024;

const assets = [
  { kind: "head_teacher_signature", label: "Head teacher signature", urlKey: "headTeacherSignatureUrl" },
  { kind: "school_stamp", label: "School stamp", urlKey: "schoolStampUrl" },
] as const;
type Asset = (typeof assets)[number];

export function SchoolReportAssets({ schoolId, images, canManageBranding }: {
  schoolId: Id<"schools">;
  images: Record<Asset["urlKey"], string | null>;
  canManageBranding: boolean;
}) {
  const save = useAction(api.functions.academic.schoolBranding.saveSchoolReportAsset);
  const remove = useMutation(api.functions.academic.schoolBranding.removeSchoolReportAsset);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<Asset | null>(null);

  const upload = async (asset: Asset, file: File) => {
    if (!canManageBranding || pending) return;
    if (!SCHOOL_IMAGE_TYPES.includes(file.type) || file.size === 0 || file.size > MAX_SCHOOL_IMAGE_BYTES) {
      appToast.warning("Choose a PNG, JPEG, or WebP image up to 768 KB.");
      return;
    }
    setPending(true);
    try {
      await save({ schoolId, assetKind: asset.kind, bytes: await file.arrayBuffer(), fileName: file.name, contentType: file.type });
      appToast.success(`${asset.label} uploaded`);
    } catch (error) {
      appToast.error("Could not upload image", { description: getErrorMessage(error) });
    } finally {
      setPending(false);
    }
  };

  const removeCurrent = async () => {
    if (!confirm || !canManageBranding || pending) return;
    setPending(true);
    try {
      await remove({ schoolId, assetKind: confirm.kind });
      appToast.success(`${confirm.label} removed`);
      setConfirm(null);
    } catch (error) {
      appToast.error("Could not remove image", { description: getErrorMessage(error) });
    } finally {
      setPending(false);
    }
  };

  return <>
    <p className="text-sm text-ui-fg-muted">PNG, JPEG, or WebP up to 768 KB. A transparent PNG works best for the signature.</p>
    <div className="grid gap-4 sm:grid-cols-2">
      {assets.map((asset) => {
        const url = images[asset.urlKey];
        return <div key={asset.kind} className="space-y-2 rounded-xl border border-ui-border p-3">
          <h3 className="text-sm font-semibold text-ui-fg">{asset.label}</h3>
          <div className="relative grid h-20 place-items-center rounded-lg bg-ui-surface-subtle text-sm text-ui-fg-muted">
            {url ? <Image src={url} alt={asset.label} fill unoptimized className="object-contain p-2" /> : "No image uploaded"}
          </div>
          {canManageBranding && <div className="flex flex-wrap items-center gap-2">
            <label className="cursor-pointer rounded-lg border border-ui-border px-3 py-1.5 text-sm font-medium text-ui-fg focus-within:ring-2 focus-within:ring-ui-accent-fg has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
              Upload <span className="sr-only">{asset.label.toLowerCase()}</span>
              <input type="file" accept={SCHOOL_IMAGE_TYPES.join(",")} disabled={pending} className="sr-only" onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void upload(asset, file);
              }} />
            </label>
            {url && <button type="button" disabled={pending} onClick={() => setConfirm(asset)} className="rounded-lg border border-ui-border px-3 py-1.5 text-sm font-medium text-ui-fg disabled:opacity-50">
              Remove <span className="sr-only">{asset.label.toLowerCase()}</span>
            </button>}
          </div>}
        </div>;
      })}
    </div>
    <ConfirmationModal isOpen={confirm !== null} onClose={() => setConfirm(null)} onConfirm={removeCurrent}
      title={`Remove ${confirm?.label.toLowerCase() ?? "image"}?`}
      description="This removes the image from future reports. Certified reports keep their original image."
      confirmLabel="Remove image" confirmVariant="danger" isLoading={pending} confirmDisabled={!canManageBranding} />
  </>;
}
