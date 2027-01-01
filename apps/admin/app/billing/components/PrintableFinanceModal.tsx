import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { PrintPreview, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { BillingDashboardData } from "../types";
import { CollectionsReadBoundary } from "../collections/collections-data";
import type { InvoiceRow } from "./BillingRecordDetails";
import { FinanceDocument } from "./FinanceDocument";

type DocumentProps = { row: InvoiceRow; school: BillingDashboardData["school"]; asOf: number; onClose: () => void };

export function PrintableStatement(props: DocumentProps & { schoolId: Id<"schools"> }) {
  return <CollectionsReadBoundary fallback={retry => <PrintPreview title="Statement of account" onClose={props.onClose}>
    <p role="alert" className="text-sm">Couldn’t load the statement.</p>
    <button className={`${workspaceControlClass} mt-2`} type="button" onClick={retry}>Try again</button>
  </PrintPreview>}><StatementPreview {...props} /></CollectionsReadBoundary>;
}

function StatementPreview({ schoolId, ...props }: DocumentProps & { schoolId: Id<"schools"> }) {
  const statement = useQuery(api.functions.billing.getPrintableStudentStatement, {
    schoolId, invoiceId: props.row.invoice._id as Id<"studentInvoices">,
  });
  return <PrintPreview title="Statement of account" onClose={props.onClose}
    document={statement && <FinanceDocument {...props} statement={statement} />}>
    {!statement && <p role="status" className="text-sm">Loading the statement…</p>}
  </PrintPreview>;
}

export function safePaystackUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function PrintableInvoice({ payment, ...props }: DocumentProps & {
  payment?: { url: string | null; checkoutTotal?: string; loading: boolean; email: string; busy: boolean;
    onEmailChange: (email: string) => void; onGenerate: (event: FormEvent<HTMLFormElement>) => void };
}) {
  return <PrintPreview title="Student billing invoice" onClose={props.onClose} document={<FinanceDocument {...props} />}>
    {payment && <OnlinePayment {...payment} />}
  </PrintPreview>;
}

function OnlinePayment({ url, checkoutTotal, loading, email, busy, onEmailChange, onGenerate }: NonNullable<Parameters<typeof PrintableInvoice>[0]["payment"]>) {
  const [copy, setCopy] = useState<{ url: string; message: string }>();
  const qr = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!url || !qr.current) return;
    let cancelled = false;
    const canvas = qr.current;
    void import("qrcode")
      .then((mod) => {
        if (cancelled) return;
        const qrcode = mod.default ?? mod;
        return qrcode.toCanvas(canvas, url, { width: 120, margin: 2 });
      })
      .catch(() => {
        if (!cancelled) canvas.hidden = true;
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return <section className="rounded-lg border border-ui-border bg-ui-surface p-3 text-xs">
    <h3 className="text-[13px] font-extrabold">Online payment link</h3>
    <p className="mt-1 text-ui-fg-muted">Creating a Paystack link does not record a payment.</p>
    {loading ? <p role="status" className="mt-2">Checking for a payment link…</p> : url ? <div className="mt-2 flex flex-wrap items-center gap-3">
      <canvas key={url} ref={qr} width={120} height={120} role="img" aria-label="Payment QR code" />
      <div className="min-w-0 flex-1 space-y-2">
        {checkoutTotal && <p className="font-bold">Checkout total: {checkoutTotal}</p>}
        <p className="break-all">{url}</p>
        <div className="flex flex-wrap gap-2">
          <a href={url} target="_blank" rel="noreferrer" className={workspacePrimaryClass}>Pay online</a>
          <button type="button" className={workspaceControlClass} onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopy({ url, message: "Link copied" });
            } catch {
              setCopy({ url, message: "Couldn’t copy the link. You can select and copy it above." });
            }
          }}>Copy payment link</button>
        </div>
        {copy?.url === url && <p role="status">{copy.message}</p>}
      </div>
    </div> : <details>
      <summary className="w-fit cursor-pointer py-3 font-extrabold text-ui-accent-fg">Create Paystack link</summary>
      <form className="flex flex-wrap items-end gap-2" onSubmit={onGenerate}>
        <label className="grid min-w-0 flex-1 gap-1 font-bold">Payer’s email<input type="email" autoComplete="email" required value={email}
          className={workspaceInputClass} onChange={event => onEmailChange(event.target.value)} /></label>
        <button type="submit" disabled={busy} className={workspacePrimaryClass}>{busy ? "Creating link…" : "Create link"}</button>
      </form>
    </details>}
  </section>;
}
