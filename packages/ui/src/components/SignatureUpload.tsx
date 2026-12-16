"use client";

import { useId, useRef, useState } from "react";
import { WorkspacePanel } from "./WorkspacePanel";
import { workspaceControlClass } from "./WorkspaceRecords";

const imageTypes = ["image/png", "image/jpeg", "image/webp"];

export function SignatureUpload({ title, signature, onUpload, onRemove, getErrorMessage }: {
  title: string;
  signature: { url: string; fileName?: string } | null | undefined;
  onUpload: (file: File) => Promise<void>;
  onRemove: () => Promise<void>;
  getErrorMessage?: (error: unknown, fallback: string) => string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [previewFailed, setPreviewFailed] = useState<string | null>(null);

  async function change(operation: "upload" | "remove", perform: () => Promise<void>) {
    setBusy(operation);
    setError(null);
    try {
      await perform();
      setConfirmRemoval(false);
    } catch (failure) {
      const fallback = operation === "upload" ? "Could not save the signature. Try again." : "Could not remove the signature. Try again.";
      setError(getErrorMessage?.(failure, fallback) ?? fallback);
    } finally {
      setBusy(null);
    }
  }

  return (
    <WorkspacePanel title={title}>
      <div className="space-y-3 px-4 py-3 text-sm text-ui-fg sm:px-5">
        <p>Used when this teacher is the class teacher on a report card. Already certified reports keep their original signature.</p>
        <p id={hintId} className="text-xs text-ui-fg-muted">PNG, JPG or WebP, up to 768 KB. A transparent or white background works best.</p>
        {signature === undefined ? <p role="status">Loading signature…</p> : <>
          {signature && (previewFailed === signature.url ? <p>Signature preview unavailable.</p> : (
            <img src={signature.url} alt="Saved signature" onError={() => setPreviewFailed(signature.url)}
              className="h-16 w-40 rounded-md border border-ui-border bg-ui-surface-subtle object-contain p-1 dark:bg-[var(--melo-cream)]" />
          ))}
          {signature?.fileName && <p className="break-all text-xs text-ui-fg-muted">{signature.fileName}</p>}
          <input ref={input} type="file" hidden accept={imageTypes.join(",")} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            if (!imageTypes.includes(file.type) || !file.size || file.size > 768 * 1024) {
              setError("Choose a PNG, JPG or WebP image up to 768 KB.");
              return;
            }
            void change("upload", () => onUpload(file));
          }} />
          {confirmRemoval && signature ? <div className="space-y-2">
            <p>Remove the signature from future reports?</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={workspaceControlClass} disabled={Boolean(busy)} onClick={() => void change("remove", onRemove)}>Remove signature</button>
              <button type="button" className={workspaceControlClass} disabled={Boolean(busy)} onClick={() => { setConfirmRemoval(false); setError(null); }}>Cancel</button>
            </div>
          </div> : <div className="flex flex-wrap gap-2">
            <button type="button" className={workspaceControlClass} aria-describedby={hintId} disabled={Boolean(busy)} onClick={() => input.current?.click()}>{signature ? "Replace signature" : "Upload signature"}</button>
            {signature && <button type="button" className={workspaceControlClass} disabled={Boolean(busy)} onClick={() => { setConfirmRemoval(true); setError(null); }}>Remove signature</button>}
          </div>}
        </>}
        {busy && <p role="status">{busy === "upload" ? "Saving signature…" : "Removing signature…"}</p>}
        {error && <p role="alert" className="text-status-error-fg">{error}</p>}
      </div>
    </WorkspacePanel>
  );
}
