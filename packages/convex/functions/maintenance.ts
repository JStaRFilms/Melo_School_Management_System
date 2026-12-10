import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { admissionsOpsScope as scope } from "../schema/v2AdmissionsOps";
import { workOrderStatus } from "../schema/v2MondayOps";
import { finishOperation, requireAdmissionsOpsModule, requiredText, startOperation, type BranchScope, type ReadCtx } from "./admissionsOpsSupport";
import type { PermissionCapability } from "./academic/rbac";

const requireMaintenanceAccess = (ctx: ReadCtx, scope: BranchScope, ...capabilities: PermissionCapability[]) =>
  requireAdmissionsOpsModule(ctx, scope, ["mondayOps"], ...capabilities);

const capability = "ops.maintenance.manage";
const key = { idempotencyKey: v.string() };
const vendorInput = { ...scope, vendorId: v.optional(v.id("maintenanceVendors")), expectedVersion: v.number(),
  name: v.string(), service: v.string(), contact: v.optional(v.string()), archived: v.boolean() };
const orderInput = { ...scope, vendorId: v.id("maintenanceVendors"), description: v.string() };
const statusInput = { ...scope, workOrderId: v.id("maintenanceWorkOrders"), expectedVersion: v.number(),
  status: workOrderStatus, reason: v.string() };

async function getVendor(ctx: ReadCtx, schoolId: Id<"schools">, vendorId: Id<"maintenanceVendors">) {
  const vendor = await ctx.db.get(vendorId);
  if (!vendor || vendor.schoolId !== schoolId) throw new ConvexError("Vendor not found in this school.");
  return vendor;
}

async function getWorkOrder(ctx: ReadCtx, schoolId: Id<"schools">, workOrderId: Id<"maintenanceWorkOrders">) {
  const order = await ctx.db.get(workOrderId);
  if (!order || order.schoolId !== schoolId) throw new ConvexError("Work order not found in this school.");
  return order;
}

async function vendorImpact(ctx: ReadCtx, args: Pick<Doc<"maintenanceVendors">, "schoolId" | "name" | "service" | "contact" | "archived"> & {
  vendorId?: Id<"maintenanceVendors">; expectedVersion: number;
}) {
  const current = args.vendorId ? await getVendor(ctx, args.schoolId, args.vendorId) : null;
  if ((current?.version ?? 0) !== args.expectedVersion) throw new ConvexError("The vendor changed. Review it again before saving.");
  if (!current && args.archived) throw new ConvexError("A new vendor cannot start archived.");
  return { current, next: { name: requiredText(args.name, "Vendor name", 160), service: requiredText(args.service, "Service", 120),
    contact: args.contact === undefined ? undefined : requiredText(args.contact, "Contact", 240),
    archived: args.archived, version: args.expectedVersion + 1 } };
}

export const previewSaveVendor = query({
  args: vendorInput,
  handler: async (ctx, args) => {
    await requireMaintenanceAccess(ctx, args, capability);
    return vendorImpact(ctx, args);
  },
});

export const saveVendor = mutation({
  args: { ...vendorInput, ...key },
  handler: async (ctx, args) => {
    const actor = await requireMaintenanceAccess(ctx, args, capability);
    const op = await startOperation(ctx, actor, "maintenanceVendors", "maintenance.vendor.save", args);
    if (op.resultId) return { vendorId: op.resultId, replayed: true };
    const { current, next } = await vendorImpact(ctx, args);
    const vendorId = current?._id ?? await ctx.db.insert("maintenanceVendors", { schoolId: args.schoolId, ...next });
    if (current) await ctx.db.patch(vendorId, next);
    await finishOperation(ctx, actor, op, "maintenanceVendors", vendorId, "operations", "maintenance.vendor.save",
      next.archived ? "Archived a maintenance vendor." : "Saved a maintenance vendor.");
    return { vendorId, replayed: false };
  },
});

export const listVendors = query({
  args: { ...scope, archived: v.boolean(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireMaintenanceAccess(ctx, args, capability);
    return ctx.db.query("maintenanceVendors").withIndex("by_school_and_archived_and_name", (q) =>
      q.eq("schoolId", args.schoolId).eq("archived", args.archived)).paginate(args.paginationOpts);
  },
});

async function workOrderImpact(ctx: ReadCtx, args: Pick<Doc<"maintenanceWorkOrders">, "schoolId" | "vendorId" | "description">) {
  const vendor = await getVendor(ctx, args.schoolId, args.vendorId);
  if (vendor.archived) throw new ConvexError("Restore this vendor before opening a work order.");
  return { description: requiredText(args.description, "Work order description", 1000), status: "open" as const };
}

export const previewOpenWorkOrder = query({
  args: orderInput,
  handler: async (ctx, args) => {
    await requireMaintenanceAccess(ctx, args, capability);
    return { vendorId: args.vendorId, ...await workOrderImpact(ctx, args) };
  },
});

export const openWorkOrder = mutation({
  args: { ...orderInput, ...key },
  handler: async (ctx, args) => {
    const actor = await requireMaintenanceAccess(ctx, args, capability);
    const op = await startOperation(ctx, actor, "maintenanceWorkOrders", "maintenance.work_order.open", args);
    if (op.resultId) return { workOrderId: op.resultId, replayed: true };
    const next = await workOrderImpact(ctx, args);
    const workOrderId = await ctx.db.insert("maintenanceWorkOrders", {
      schoolId: args.schoolId, vendorId: args.vendorId, ...next, version: 1,
    });
    await ctx.db.insert("maintenanceWorkOrderEvents", {
      schoolId: args.schoolId, workOrderId, status: next.status, actorPersonId: actor.personId,
    });
    await finishOperation(ctx, actor, op, "maintenanceWorkOrders", workOrderId, "operations", "maintenance.work_order.open", "Opened a maintenance work order.");
    return { workOrderId, replayed: false };
  },
});

async function statusImpact(ctx: ReadCtx, args: { schoolId: Id<"schools">; workOrderId: Id<"maintenanceWorkOrders">;
  expectedVersion: number; status: Doc<"maintenanceWorkOrders">["status"]; reason: string }) {
  const current = await getWorkOrder(ctx, args.schoolId, args.workOrderId);
  if (current.version !== args.expectedVersion) throw new ConvexError("The work order changed. Review it again before saving.");
  if ((current.status === "open") === (args.status === "open")) throw new ConvexError("Open or close the work order before changing its status again.");
  if (args.status === "open" && (await getVendor(ctx, args.schoolId, current.vendorId)).archived) {
    throw new ConvexError("Restore this vendor before reopening a work order.");
  }
  return { current, reason: requiredText(args.reason, "Status reason", 500), nextStatus: args.status };
}

export const previewChangeWorkOrderStatus = query({
  args: statusInput,
  handler: async (ctx, args) => {
    await requireMaintenanceAccess(ctx, args, capability);
    return statusImpact(ctx, args);
  },
});

export const changeWorkOrderStatus = mutation({
  args: { ...statusInput, ...key },
  handler: async (ctx, args) => {
    const actor = await requireMaintenanceAccess(ctx, args, capability);
    const op = await startOperation(ctx, actor, "maintenanceWorkOrders", "maintenance.work_order.status", args);
    if (op.resultId) return { workOrderId: op.resultId, replayed: true };
    const { current, reason, nextStatus } = await statusImpact(ctx, args);
    await ctx.db.patch(current._id, { status: nextStatus, version: current.version + 1 });
    await ctx.db.insert("maintenanceWorkOrderEvents", {
      schoolId: args.schoolId, workOrderId: current._id, status: nextStatus, reason, actorPersonId: actor.personId,
    });
    await finishOperation(ctx, actor, op, "maintenanceWorkOrders", current._id, "operations", "maintenance.work_order.status", `Work order ${nextStatus}.`);
    return { workOrderId: current._id, replayed: false };
  },
});

export const listVendorWorkOrders = query({
  args: { ...scope, vendorId: v.id("maintenanceVendors"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireMaintenanceAccess(ctx, args, capability);
    await getVendor(ctx, args.schoolId, args.vendorId);
    return ctx.db.query("maintenanceWorkOrders").withIndex("by_school_and_vendor_id", (q) =>
      q.eq("schoolId", args.schoolId).eq("vendorId", args.vendorId)).order("desc").paginate(args.paginationOpts);
  },
});

export const listWorkOrderHistory = query({
  args: { ...scope, workOrderId: v.id("maintenanceWorkOrders"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireMaintenanceAccess(ctx, args, capability);
    await getWorkOrder(ctx, args.schoolId, args.workOrderId);
    return ctx.db.query("maintenanceWorkOrderEvents").withIndex("by_school_and_work_order_id", (q) =>
      q.eq("schoolId", args.schoolId).eq("workOrderId", args.workOrderId)).order("desc").paginate(args.paginationOpts);
  },
});
