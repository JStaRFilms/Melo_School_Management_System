import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { isActiveStaff } from "../staffAttendanceSupport";

const MAX_MEMBERSHIPS = 1_500;
const MAX_ASSIGNMENTS = 1_000;
const MAX_STAFF_MEMBERSHIP_CHECKS = 500;

export async function reviewUnlinkedBranchGovernance(
  ctx: QueryCtx,
  schoolId: Id<"schools">,
  proprietorPersonId: Id<"persons">,
  otherSchools: ReadonlySet<Id<"schools">>,
  blockers: string[],
) {
  const members = await ctx.db.query("branchMemberships").withIndex("by_school", q =>
    q.eq("schoolId", schoolId)).take(MAX_MEMBERSHIPS + 1);
  const empty = { multiBranchStaffCount: 0, owner: null, ownerAssignments: [], membershipState: [] };
  if (members.length > MAX_MEMBERSHIPS) {
    blockers.push("Branch membership and ownership exceed the automatic review limit.");
    return empty;
  }

  const templates = new Map<Id<"roleTemplates">, Doc<"roleTemplates"> | null>();
  const owners: { member: Doc<"branchMemberships">; assignments: Doc<"membershipRoleAssignments">[] }[] = [];
  let assignmentsRead = 0;
  let hasOutOfScopeRole = false;
  for (const member of members) {
    const assignments = await ctx.db.query("membershipRoleAssignments").withIndex("by_membership", q =>
      q.eq("membershipId", member._id)).take(101);
    assignmentsRead += assignments.length;
    if (assignments.length > 100 || assignmentsRead > MAX_ASSIGNMENTS) {
      blockers.push("Branch role assignments exceed the automatic review limit.");
      return empty;
    }
    const proprietorship = [];
    for (const assignment of assignments) {
      const id = assignment.roleTemplateId;
      if (!templates.has(id)) templates.set(id, await ctx.db.get(id));
      const template = templates.get(id);
      if (template?.scope === "group" || (template?.scope === "branch" && template.schoolId !== schoolId)) {
        hasOutOfScopeRole = true;
      }
      if ((template?.code ?? assignment.roleTemplateKey) === "proprietor") proprietorship.push(assignment);
    }
    if (proprietorship.length) owners.push({ member, assignments: proprietorship });
  }
  if (hasOutOfScopeRole) blockers.push("Replace group-scoped or out-of-branch staff role assignments before unlinking.");

  // Group authority is implicit in RBAC. Preserve a recorded local owner, or
  // make the same group proprietor explicit if they already have a valid local membership.
  const candidate = owners[0]?.member ?? members.find(member => member.personId === proprietorPersonId);
  const [person, user] = await Promise.all([
    candidate ? ctx.db.get(candidate.personId) : null,
    candidate?.legacyUserId ? ctx.db.get(candidate.legacyUserId) : null,
  ]);
  let owner = null;
  if (owners.length > 1) {
    blockers.push("More than one local proprietor would retain ownership. Review branch ownership before unlinking.");
  } else if (candidate?.status === "active" && person?.status === "active" && person.authTokenIdentifier &&
      person.identityReconciliationState !== "reconciliation_required" &&
      members.filter(member => member.personId === person._id).length === 1 &&
      (!candidate.legacyUserId || (user && user.schoolId === schoolId && isActiveStaff(user) &&
        (!user.personId || user.personId === person._id) &&
        (!user.authTokenIdentifier || user.authTokenIdentifier === person.authTokenIdentifier)))) {
    const token = person.authTokenIdentifier;
    const [identities, platformToken, platformSubject] = await Promise.all([
      ctx.db.query("persons").withIndex("by_token_identifier", q => q.eq("authTokenIdentifier", token)).take(2),
      ctx.db.query("platformAdmins").withIndex("by_auth_token_identifier", q => q.eq("authTokenIdentifier", token)).first(),
      user && ctx.db.query("platformAdmins").withIndex("by_auth", q => q.eq("authId", user.authId)).first(),
    ]);
    if (identities.length === 1 && !platformToken && !platformSubject) owner = candidate;
  }
  if (!owner && owners.length <= 1) {
    blockers.push("No reviewed active branch proprietor can retain standalone ownership. Review branch ownership before unlinking.");
  }

  const multiBranchStaff = new Map<Id<"persons">, unknown>();
  if (otherSchools.size) {
    const users = await ctx.db.query("users").withIndex("by_school", q => q.eq("schoolId", schoolId))
      .take(MAX_MEMBERSHIPS + 1);
    if (users.length > MAX_MEMBERSHIPS) {
      blockers.push("Branch staff directory exceeds the automatic review limit.");
    }
    const staffById = new Map(users.filter(isActiveStaff).map(staff => [staff._id, staff]));
    let checks = 0;
    let membershipsRead = 0;
    for (const member of members) {
      if (member.status !== "active" || multiBranchStaff.has(member.personId)) continue;
      const staff = member.legacyUserId ? staffById.get(member.legacyUserId) : null;
      if (!(member.legacyUserId ? staff : member.personId === proprietorPersonId)) continue;
      if (++checks > MAX_STAFF_MEMBERSHIP_CHECKS || membershipsRead > 2_500) {
        blockers.push("Cross-branch staff memberships exceed the automatic review limit.");
        break;
      }
      const active = await ctx.db.query("branchMemberships").withIndex("by_person_and_status", q =>
        q.eq("personId", member.personId).eq("status", "active")).take(101);
      if (active.length > 100) {
        blockers.push("Cross-branch staff memberships exceed the automatic review limit.");
        break;
      }
      membershipsRead += active.length;
      const other = active.filter(row => otherSchools.has(row.schoolId));
      if (other.length) multiBranchStaff.set(member.personId, [member._id, member.updatedAt,
        staff?.updatedAt, other.map(row => [row._id, row.updatedAt])]);
    }
  }
  const ownerAssignments = owners[0]?.assignments ?? [];
  return {
    multiBranchStaffCount: multiBranchStaff.size,
    owner,
    ownerAssignments,
    membershipState: [owner, person?.updatedAt, user?.updatedAt, owners,
      ownerAssignments.map(row => templates.get(row.roleTemplateId)), [...multiBranchStaff.values()]],
  };
}
