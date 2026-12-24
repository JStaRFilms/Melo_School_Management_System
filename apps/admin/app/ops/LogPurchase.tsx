"use client";

import { useState } from "react";
import { useConvex, useMutation } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatNaira, OpsReviewActions, parseNaira, useOpsConfirmation } from "@/opsFinanceUi";

const finance = api.functions.opsFinance;

export function LogPurchase({ schoolId, onClose }: { schoolId: Id<"schools">; onClose: () => void }) {
  const convex = useConvex();
  const log = useMutation(finance.logOpsProcurement);
  const flow = useOpsConfirmation({
    preview: (args: Omit<Parameters<typeof log>[0], "idempotencyKey">) => convex.query(finance.previewLogOpsProcurement, args),
    commit: log,
    onConfirm: () => { onClose(); appToast.success("Purchase submitted for review"); },
  });
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  const priceMinor = parseNaira(price.trim());
  const units = Number(quantity);
  const total = priceMinor !== null && Number.isSafeInteger(units) && units > 0 ? priceMinor * units : null;
  const result = flow.review;

  return <WorkspaceDialog title={result ? "Review purchase" : "Log a purchase"} placement="right" onClose={onClose} closeDisabled={flow.busy}>
    <form hidden={Boolean(result)} onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const itemName = String(fields.get("item")).trim();
      const supplier = String(fields.get("supplier")).trim();
      const category = String(fields.get("category"));
      const notes = String(fields.get("notes")).trim();
      if (!itemName || !supplier || priceMinor === null || total === null || !Number.isSafeInteger(total)) {
        flow.setError("Enter an item, a supplier, a whole quantity and a unit price with up to two decimal places.");
        return;
      }
      void flow.prepare({ schoolId, itemName, category, supplier, quantity: units, unitPriceMinor: priceMinor, ...(notes ? { notes } : {}) });
    }}>
      <fieldset disabled={flow.busy} className="space-y-3">
        <label className="grid gap-1 text-sm font-bold">Supplier
          <input name="supplier" className={workspaceInputClass} maxLength={160} required />
        </label>
        <label className="grid gap-1 text-sm font-bold">Item
          <input name="item" className={workspaceInputClass} maxLength={160} required />
        </label>
        <label className="grid gap-1 text-sm font-bold">Category
          <select name="category" className={workspaceInputClass}>
            <option>Office supplies</option><option>Cleaning supplies</option><option>Other</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 text-sm font-bold">Quantity
            <input type="number" inputMode="numeric" min={1} step={1} className={workspaceInputClass} required value={quantity}
              onChange={event => setQuantity(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm font-bold">Unit price (₦)
            <input inputMode="decimal" className={workspaceInputClass} required value={price} onChange={event => setPrice(event.target.value)} />
          </label>
        </div>
        <label className="grid gap-1 text-sm font-bold">Receipt note or reference (optional)
          <textarea name="notes" className={`${workspaceInputClass} py-2`} rows={2} maxLength={500} />
        </label>
        <p className="text-sm font-bold tabular-nums">Total: {total !== null && Number.isSafeInteger(total) ? formatNaira(total) : "—"}</p>
        <div className="flex flex-wrap justify-between gap-2">
          <button type="button" className={workspaceControlClass} onClick={onClose}>Cancel</button>
          <button type="submit" className={workspacePrimaryClass} disabled={flow.disabled}>{flow.busy ? "Checking purchase…" : "Review purchase"}</button>
        </div>
      </fieldset>
    </form>
    {result && <div className="space-y-3">
      <WorkspaceDetail title={result.args.itemName}
        description={`${result.args.supplier} · ${result.args.quantity} × ${formatNaira(result.args.unitPriceMinor)}`} rows={[
        ["Supplier", result.args.supplier], ["Category", result.args.category], ["Quantity", result.args.quantity],
        ["Unit price", formatNaira(result.args.unitPriceMinor)], ["Total", formatNaira(result.impact.totalMinor)],
        ["Receipt note or reference", result.args.notes ?? "Not entered"],
      ]} />
      <p role="status" className="text-sm text-ui-fg-muted">This purchase will be sent for review. It does not record an expense payment.</p>
      <OpsReviewActions label="Submit for review" {...flow} onEdit={flow.edit} onConfirm={() => void flow.confirm()} />
    </div>}
    {flow.message && <p role="alert" className="mt-3 text-sm text-ui-fg-muted">{flow.message}</p>}
  </WorkspaceDialog>;
}
