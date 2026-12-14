"use client";

import { useConvex, useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Doc, Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDetail, workspaceInputClass } from "@school/ui";
import { appToast } from "@school/shared/toast";
import { useOpsConfirmation } from "@/opsFinanceUi";
import { fieldClass, fieldText, OperationReview, ReasonField } from "../OperationReview";

const apiMaintenance = api.functions.maintenance;
type Vendor = Doc<"maintenanceVendors">;
type Order = Doc<"maintenanceWorkOrders">;

export const orderStatus = {
  open: { label: "Open", tone: "info", borderStyle: "dashed" },
  completed: { label: "Closed", tone: "success", borderStyle: "solid" },
  cancelled: { label: "Cancelled", tone: "neutral", borderStyle: "dotted" },
} as const;

export function VendorEditor({ schoolId, vendor, onClose }: { schoolId: Id<"schools">; vendor?: Vendor; onClose: () => void }) {
  const convex = useConvex();
  const flow = useOpsConfirmation({
    preview: (args: FunctionArgs<typeof apiMaintenance.previewSaveVendor>) => convex.query(apiMaintenance.previewSaveVendor, args),
    commit: useMutation(apiMaintenance.saveVendor),
    onConfirm: () => { onClose(); appToast.success("Vendor saved"); },
  });
  const next = flow.review?.impact.next;
  return <OperationReview title={vendor ? "Save vendor" : "Add vendor"} onClose={onClose} flow={flow} onPrepare={fields => {
    const name = fieldText(fields, "name"), service = fieldText(fields, "service"), contact = fieldText(fields, "contact");
    if (!name || !service) { flow.setError("Enter the vendor name and service."); return; }
    void flow.prepare({ schoolId, ...(vendor ? { vendorId: vendor._id } : {}), expectedVersion: vendor?.version ?? 0,
      name, service, ...(contact ? { contact } : {}), archived: fields.has("archived") });
  }} review={next && <WorkspaceDetail title={next.name} rows={[["Service", next.service], ["Contact", next.contact ?? "Not recorded"],
    ["Status", next.archived ? "Archived. Existing orders stay in the directory." : "Active"]]} />}>
    <label className={fieldClass}>Vendor name<input name="name" className={workspaceInputClass} maxLength={160} defaultValue={vendor?.name} required /></label>
    <label className={fieldClass}>Service<input name="service" className={workspaceInputClass} maxLength={120} defaultValue={vendor?.service} required /></label>
    <label className={fieldClass}>Contact (optional)<input name="contact" className={workspaceInputClass} maxLength={240} defaultValue={vendor?.contact} /></label>
    {vendor && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="archived" defaultChecked={vendor.archived} /> Archive vendor</label>}
  </OperationReview>;
}

export function OrderEditor({ vendor, order, onClose }: { vendor: Vendor; order?: Order; onClose: () => void }) {
  return order ? <ChangeOrder vendor={vendor} order={order} onClose={onClose} /> : <OpenOrder vendor={vendor} onClose={onClose} />;
}

function OpenOrder({ vendor, onClose }: { vendor: Vendor; onClose: () => void }) {
  const convex = useConvex();
  const flow = useOpsConfirmation({
    preview: (args: FunctionArgs<typeof apiMaintenance.previewOpenWorkOrder>) => convex.query(apiMaintenance.previewOpenWorkOrder, args),
    commit: useMutation(apiMaintenance.openWorkOrder),
    onConfirm: () => { onClose(); appToast.success("Work order opened"); },
  });
  return <OperationReview title="Open work order" description={vendor.name} onClose={onClose} flow={flow} onPrepare={fields => {
    const description = fieldText(fields, "description");
    if (!description) { flow.setError("Describe the work needed."); return; }
    void flow.prepare({ schoolId: vendor.schoolId, vendorId: vendor._id, description });
  }} review={flow.review && <WorkspaceDetail title={flow.review.impact.description} rows={[["Vendor", vendor.name], ["Status", "Open"]]} />}>
    <label className={fieldClass}>Work needed<textarea name="description" className={`${workspaceInputClass} py-2`} rows={4} maxLength={1000} required /></label>
  </OperationReview>;
}

function ChangeOrder({ vendor, order, onClose }: { vendor: Vendor; order: Order; onClose: () => void }) {
  const convex = useConvex();
  const close = order.status === "open";
  const flow = useOpsConfirmation({
    preview: (args: FunctionArgs<typeof apiMaintenance.previewChangeWorkOrderStatus>) => convex.query(apiMaintenance.previewChangeWorkOrderStatus, args),
    commit: useMutation(apiMaintenance.changeWorkOrderStatus),
    onConfirm: () => { onClose(); appToast.success(close ? "Work order closed" : "Work order reopened"); },
  });
  const next = flow.review?.impact;
  return <OperationReview title={close ? "Close work order" : "Reopen work order"} description={order.description} onClose={onClose}
    flow={flow} onPrepare={fields => {
      const reason = fieldText(fields, "reason");
      if (!reason) { flow.setError("Enter a reason for changing this work order."); return; }
      void flow.prepare({ schoolId: vendor.schoolId, workOrderId: order._id, expectedVersion: order.version, status: close ? "completed" : "open", reason });
    }} review={next && <WorkspaceDetail title={next.current.description} rows={[["Vendor", vendor.name],
      ["New status", orderStatus[next.nextStatus].label], ["Reason", next.reason]]} />}>
    <ReasonField />
  </OperationReview>;
}
