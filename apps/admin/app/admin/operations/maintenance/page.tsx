"use client";

import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Doc, Id } from "@school/convex/_generated/dataModel";
import { formatDateGBDay, formatDateTimeNG } from "@school/shared/format";
import { PageHeader, StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspacePanel, WorkspaceQueueRow,
  workspaceContentClass, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { ListState } from "../OperationReview";
import { VendorEditor, OrderEditor, orderStatus } from "./MaintenanceDialogs";

const maintenance = api.functions.maintenance;
type Vendor = Doc<"maintenanceVendors">;
type Order = Doc<"maintenanceWorkOrders">;

export default function MaintenancePage() {
  const { workspaceAccess } = useAuth();
  const access = workspaceAccess?.state === "ready" ? workspaceAccess : undefined;
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="Operations" title="Maintenance & vendors"
      description="Keep vendor contacts, log repairs and follow each work order through to completion." />
    {access && <Directory key={`${access.authSessionId}:${access.branch.schoolId}`} schoolId={access.branch.schoolId as Id<"schools">} />}
  </div>;
}

function Directory({ schoolId }: { schoolId: Id<"schools"> }) {
  const [archived, setArchived] = useState(false);
  const [selectedId, setSelectedId] = useState<Id<"maintenanceVendors"> | null>(null);
  const [editing, setEditing] = useState<Vendor | "new" | null>(null);
  const list = usePaginatedQuery(maintenance.listVendors, { schoolId, archived }, { initialNumItems: 20 });
  const selected = list.results.find(vendor => vendor._id === selectedId);
  return <>
    <div className="grid min-w-0 items-start gap-3 md:grid-cols-[2fr_3fr]">
      <WorkspacePanel compact title="Vendor directory" action={<button type="button" className={workspacePrimaryClass}
        onClick={() => setEditing("new")}>Add vendor</button>}>
        <div className="flex gap-2 p-3" role="group" aria-label="Vendor status">
          {[false, true].map(value => <button key={String(value)} type="button" aria-pressed={archived === value}
            className={archived === value ? workspacePrimaryClass : workspaceControlClass}
            onClick={() => { setArchived(value); setSelectedId(null); }}>{value ? "Archived" : "Active"}</button>)}
        </div>
        <ul>{list.results.map(vendor => <WorkspaceQueueRow key={vendor._id} title={vendor.name} detail={vendor.service}
          status={null} action={<button type="button" className={workspaceControlClass} aria-pressed={selectedId === vendor._id}
            aria-label={`View ${vendor.name}`} onClick={() => setSelectedId(vendor._id)}>View</button>} />)}</ul>
        <ListState {...list} empty={!list.results.length} label={archived ? "archived vendors" : "active vendors"} />
      </WorkspacePanel>
      {selected && <VendorOrders key={selected._id} vendor={selected} onEdit={() => setEditing(selected)} />}
    </div>
    {editing && <VendorEditor schoolId={schoolId} vendor={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
  </>;
}

function VendorOrders({ vendor, onEdit }: { vendor: Vendor; onEdit: () => void }) {
  const list = usePaginatedQuery(maintenance.listVendorWorkOrders, { schoolId: vendor.schoolId, vendorId: vendor._id }, { initialNumItems: 20 });
  const [open, setOpen] = useState(false);
  const [orderId, setOrderId] = useState<Id<"maintenanceWorkOrders"> | null>(null);
  const order = list.results.find(row => row._id === orderId);
  return <div className="grid gap-3">
    <WorkspaceDetail title={vendor.name} rows={[["Service", vendor.service], ["Contact", vendor.contact ?? "Not recorded"],
      ["Status", vendor.archived ? "Archived. No new or reopened orders." : "Active"]]}>
      <button type="button" className={workspaceControlClass} onClick={onEdit}>Edit vendor</button>
    </WorkspaceDetail>
    <WorkspacePanel compact title="Work orders" action={!vendor.archived && <button type="button" className={workspacePrimaryClass}
      onClick={() => setOpen(true)}>Open work order</button>}>
      <ul>{list.results.map(row => <WorkspaceQueueRow key={row._id} title={row.description} detail={`Opened ${formatDateGBDay(row._creationTime)}`}
        status={<StatusBadge {...orderStatus[row.status]} />} action={<button type="button" className={workspaceControlClass}
          aria-label={`View history for ${row.description}`} onClick={() => setOrderId(row._id)}>History</button>} />)}</ul>
      <ListState {...list} empty={!list.results.length} label="work orders" />
    </WorkspacePanel>
    {open && <OrderEditor vendor={vendor} onClose={() => setOpen(false)} />}
    {order && <OrderHistory order={order} vendor={vendor} onClose={() => setOrderId(null)} />}
  </div>;
}

function OrderHistory({ order, vendor, onClose }: { order: Order; vendor: Vendor; onClose: () => void }) {
  const list = usePaginatedQuery(maintenance.listWorkOrderHistory, { schoolId: order.schoolId, workOrderId: order._id }, { initialNumItems: 20 });
  const [change, setChange] = useState<Order | null>(null);
  if (change) return <OrderEditor vendor={vendor} order={change} onClose={() => setChange(null)} />;
  return <WorkspaceDialog title="Work order history" description={vendor.name} onClose={onClose} placement="right">
    <div className="space-y-3">
      <WorkspaceDetail title={order.description} rows={[["Status", <StatusBadge key="status" {...orderStatus[order.status]} />]]}>
        {(order.status === "open" || !vendor.archived) && <button type="button" className={workspaceControlClass}
          onClick={() => setChange(order)}>{order.status === "open" ? "Close work order" : "Reopen work order"}</button>}
      </WorkspaceDetail>
      <WorkspacePanel compact title="Status history">
        <ul>{list.results.map(event => <WorkspaceQueueRow key={event._id} title={orderStatus[event.status].label}
          detail={[formatDateTimeNG(event._creationTime), event.reason].filter(Boolean).join(" · ")} status={null} action={null} />)}</ul>
        <ListState {...list} empty={!list.results.length} label="status changes" />
      </WorkspacePanel>
    </div>
  </WorkspaceDialog>;
}
