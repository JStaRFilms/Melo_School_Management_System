import { ConvexError } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { makeReviewToken } from "../platform/auditMaintenance";
import { MAX_GROUP_BRANCHES } from "./groupBranchProvisioning";
import { reviewUnlinkedBranchGovernance } from "./groupBranchUnlinkGovernance";

async function openStudentTransfers(ctx: QueryCtx, schoolId: Id<"schools">) {
  const statuses = ["initiated", "source_released"] as const;
  return Promise.all(statuses.flatMap(status => [
    ctx.db.query("studentTransfers").withIndex("by_source_school_and_status", q =>
      q.eq("sourceSchoolId", schoolId).eq("status", status)).first(),
    ctx.db.query("studentTransfers").withIndex("by_destination_school_and_status", q =>
      q.eq("destinationSchoolId", schoolId).eq("status", status)).first(),
  ]));
}

async function emailDependencies(ctx: QueryCtx, school: Doc<"schools">, otherSchools: ReadonlySet<Id<"schools">>) {
  const [owned, policy] = await Promise.all([
    ctx.db.query("schoolEmailDomains").withIndex("by_school", q => q.eq("schoolId", school._id)).take(101),
    ctx.db.query("emailAddressPolicies").withIndex("by_school", q => q.eq("schoolId", school._id)).unique(),
  ]);
  const domains = await Promise.all([policy?.domainId, school.studentLoginDomainId].map(id =>
    id ? ctx.db.get(id) : null));
  const ownedIds = new Set(owned.map(domain => domain._id));
  // Disabling sharing does not reset policies already saved by other branches.
  const inbound = owned.length ? (await Promise.all([...otherSchools].map(async id => {
    const [branch, address] = await Promise.all([
      ctx.db.get(id),
      ctx.db.query("emailAddressPolicies").withIndex("by_school", q => q.eq("schoolId", id)).unique(),
    ]);
    if ((branch?.studentLoginDomainId && ownedIds.has(branch.studentLoginDomainId)) ||
        (address?.domainId && ownedIds.has(address.domainId))) {
      return [id, branch?.studentLoginPolicyVersion, branch?.updatedAt, address];
    }
    return null;
  }))).filter(Boolean) : [];
  return { exceedsLimit: owned.length > 100, sharedDomains: owned.filter(domain => domain.sharedGroupId),
    policy, domains, inbound };
}

async function commercialDependencies(ctx: QueryCtx, groupId: Id<"schoolGroups">, schoolId: Id<"schools">,
  archivesGroup: boolean, now: number, blockers: string[]) {
  // School contracts, invoices and entitlement cycles are school-owned. Only a
  // shared usage pool (including scheduled pools) can lose scope on unlink.
  const pools = await ctx.db.query("usageGroupPools").withIndex("by_group_and_endAt", q =>
    q.eq("groupId", groupId).gt("endAt", now)).take(101);
  if (pools.length > 100) blockers.push("Group usage pools exceed the automatic commercial review limit.");
  const linkedPools = [];
  let allocationsRead = 0;
  for (const pool of pools.slice(0, 100)) {
    if (archivesGroup || pool.journalSchoolId === schoolId) {
      linkedPools.push(pool);
      continue;
    }
    const allocations = await ctx.db.query("usageBranchPoolAllocations").withIndex("by_pool", q =>
      q.eq("poolId", pool._id)).take(101);
    allocationsRead += allocations.length;
    if (allocations.length > 100 || allocationsRead > 500) {
      blockers.push("Group pool allocations exceed the automatic commercial review limit.");
      break;
    }
    for (const allocation of allocations.filter(row => row.schoolId === schoolId)) {
      const cycle = await ctx.db.get(allocation.cycleId);
      if (!cycle || cycle.schoolId !== schoolId || (cycle.status === "active" && cycle.endAt > now)) {
        linkedPools.push([pool, allocation, cycle]);
      }
    }
  }
  if (linkedPools.length) blockers.push("Reconcile active or scheduled group usage pools and branch allocations before unlinking.");
  return linkedPools;
}

export async function reviewGroupBranchUnlink(ctx: QueryCtx, { groupId, schoolId }: {
  groupId: Id<"schoolGroups">;
  schoolId: Id<"schools">;
}, now: number) {
  const [group, school, link, branches] = await Promise.all([
    ctx.db.get(groupId),
    ctx.db.get(schoolId),
    ctx.db.query("schoolGroupBranches").withIndex("by_school", q => q.eq("schoolId", schoolId)).unique(),
    ctx.db.query("schoolGroupBranches").withIndex("by_group", q => q.eq("groupId", groupId)).take(MAX_GROUP_BRANCHES + 1),
  ]);
  if (group?.status !== "active") throw new ConvexError("School group is not active.");
  if (!school || link?.groupId !== groupId) throw new ConvexError("School is not linked to this group.");
  if (branches.length > MAX_GROUP_BRANCHES) throw new ConvexError("Group exceeds supported directory size.");

  const otherSchools = new Set(branches.filter(branch => branch.schoolId !== schoolId).map(branch => branch.schoolId));
  const remainingBranchCount = branches.length - 1;
  const willArchiveGroup = link.isHeadquarters && remainingBranchCount === 0;
  const blockers: string[] = [];
  if (link.isHeadquarters && remainingBranchCount > 0) {
    blockers.push("Unlink all other branches before unlinking the headquarters branch.");
  }
  if (branches.filter(branch => branch.isHeadquarters).length !== 1) {
    blockers.push("Group headquarters records require review before unlinking.");
  }
  if (!willArchiveGroup && group.gradingDefault?.schoolId === schoolId) {
    blockers.push("Publish the group's grading default from a remaining branch before unlinking its source school.");
  }
  const [studentTransfers, staffOut, staffIn, email, shareOut, shareIn] = await Promise.all([
    openStudentTransfers(ctx, schoolId),
    ctx.db.query("staffBranchTransfers").withIndex("by_source_school_and_status", q =>
      q.eq("sourceSchoolId", schoolId).eq("status", "pending_acceptance")).first(),
    ctx.db.query("staffBranchTransfers").withIndex("by_destination_school_and_status", q =>
      q.eq("destinationSchoolId", schoolId).eq("status", "pending_acceptance")).first(),
    emailDependencies(ctx, school, otherSchools),
    ctx.db.query("assetBranchShares").withIndex("by_owner", q => q.eq("ownerSchoolId", schoolId)).first(),
    ctx.db.query("assetBranchShares").withIndex("by_recipient", q => q.eq("recipientSchoolId", schoolId)).first(),
  ]);
  if (studentTransfers.some(Boolean)) blockers.push("Resolve pending student transfers before unlinking.");
  if (staffOut || staffIn) blockers.push("Resolve pending staff branch transfers before unlinking.");
  if (email.exceedsLimit) blockers.push("Branch email domains exceed the automatic review limit.");
  if (email.sharedDomains.length) blockers.push("Stop sharing this school's email domains with the group before unlinking.");
  if (email.inbound.length) blockers.push("Another branch still uses this school's email domains. Update its email or student login policy before unlinking.");
  const [addressDomain, loginDomain] = email.domains;
  if ((email.policy?.domainId && addressDomain?.schoolId !== schoolId) ||
      (school.studentLoginDomainId && loginDomain?.schoolId !== schoolId)) {
    blockers.push("The email address or student login policy uses an inherited or unavailable domain. Select a school-owned domain before unlinking.");
  }
  // A share is a live grant until revoked, even if its asset is in the trash.
  if (shareOut || shareIn) blockers.push("Revoke cross-branch asset share grants before unlinking.");
  const commercial = await commercialDependencies(ctx, groupId, schoolId, willArchiveGroup, now, blockers);
  const governance = await reviewUnlinkedBranchGovernance(ctx, schoolId, group.proprietorPersonId, otherSchools, blockers);
  const impact = {
    schoolName: school.name,
    schoolSlug: school.slug,
    groupName: group.name,
    groupSlug: group.slug,
    isHeadquarters: link.isHeadquarters,
    remainingBranchCount,
    willArchiveGroup,
    multiBranchStaffCount: governance.multiBranchStaffCount,
    clearsGroupInheritance: Boolean(link.gradingMode || link.admissionNumberFormat || link.brandingOverride),
  };
  const review = await makeReviewToken([
    "group-branch-unlink-v1", impact, group, school.updatedAt, school.studentLoginPolicyVersion,
    link, branches, blockers, studentTransfers, staffOut, staffIn, email, shareOut, shareIn, commercial,
    governance.membershipState,
  ]);
  return { link, impact, blockers, review, owner: governance.owner, ownerAssignments: governance.ownerAssignments };
}
