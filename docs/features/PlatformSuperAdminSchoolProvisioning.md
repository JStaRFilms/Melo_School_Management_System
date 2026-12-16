# Platform Super Admin and School Provisioning

**Status:** Implemented

## Goal

Enable a platform-level operator (product owner) to provision new schools and assign school admins, establishing the multi-tenant foundation for the School Management System.

## Why This Exists

- `T16` gives a school admin the tools to run a school.
- `SchoolAdminBootstrap` provides a one-time CLI path for the first real school.
- This feature establishes the proper multi-school provisioning flow for ongoing operations.
- Every subsequent school must enter through this flow, not through bootstrap.

## Position In The Timeline

This feature is a **later implementation slice**. It comes after the current school's academic setup work (T16) and verification (T10) are complete. The current one-school delivery path stays intact.

---

## Platform Super Admin

### Role Definition

The platform super admin is the system owner or product owner who manages the multi-school platform. This role is **distinct from school admin**.

| Attribute | Platform Super Admin | School Admin |
|-----------|---------------------|--------------|
| Scope | All schools | One school |
| Data Access | Cross-school aggregated | School-scoped only |
| Primary Job | Provision schools, assign admins | Run school operations |
| Auth Level | Platform-level identity | School-level membership |
| UI Surface | Dedicated platform dashboard | Admin app |

### Responsibilities

**Included:**
- Create new school tenants
- Assign school admins to schools
- View school status and health indicators
- Suspend or reactivate schools (future)
- Access cross-school platform metrics (future)

**Explicitly Out Of Scope:**
- Managing individual school data (classes, students, teachers)
- Entering grades or assessments
- Configuring academic calendars
- Handling billing or payments
- Teacher or student management

### Data Model Impact

The platform super admin is not stored in the school-scoped `users` table.

Decision:
- keep the existing `users` roles school-scoped:
  - `"student" | "parent" | "teacher" | "admin"`
- add a dedicated `platformAdmins` table for platform-level operators

Recommended `platformAdmins` shape:

```typescript
platformAdmins: {
  authId: string
  email: string
  name: string
  isActive: boolean
  createdAt: number
  updatedAt: number
}
```

Why this is the chosen direction:
- keeps tenant-scoped `users` rows clean
- avoids null or sentinel `schoolId` exceptions
- makes platform authorization a separate code path from school authorization
- reduces the chance of accidental cross-school access through reused school-admin helpers

---

## Create School Flow

### Trigger

Platform super admin initiates school creation from the platform dashboard.

### Required Information

| Field | Required | Notes |
|-------|----------|-------|
| School Name | Yes | Display name for the school |
| School Slug | Yes | Unique URL-safe identifier; auto-generated from name with manual override |
| Logo | Optional | Uploadable; same storage pattern as existing school branding |

### Minimum Tenant Bootstrap

When a new school is created, the system must provision:

1. **School Record** — Insert into `schools` table with name, slug, and timestamps.
2. **Branding Defaults** — Initialize with platform default branding (customizable later by school admin).
3. **Empty Academic Structure** — No sessions, terms, classes, or subjects yet. School admin creates these.
4. **No Users Yet** — The school has zero users until a school admin is assigned (next flow).

### Data Flow

```
1. Platform super admin fills school creation form
2. System validates slug uniqueness
3. System creates schools record
4. System initializes default branding config
5. System returns success with new school ID
6. Platform super admin proceeds to assign school admin
```

### Constraints

- School slug must be unique across all schools
- Slug is immutable after creation (URLs depend on it)
- School starts in a "pending" state until a school admin is assigned

---

## Assign School Admin Flow

### Trigger

A platform admin creates the first administrator account for a pending standalone school. For an active standalone school, use **Schools → Owner & Admin roles** to update an existing administrator.

### Required Information

| Field | Required | Notes |
|-------|----------|-------|
| School | Yes | Selected from school list |
| Admin Name | Yes | Full name |
| Admin Email | Yes | Login email; must be unique across Better Auth |
| Temporary Password | Yes | Auto-generated or manually set |
| Starting Role | Yes in Platform | Primary Admin by default; choose School Owner (Proprietor) only for the owner |
| Job Title | No | The title displayed in the staff permissions workspace, independent of authority |

### Standalone governance

The first account is provisioned with a canonical `persons` identity, an active `branchMemberships` row and built-in `membershipRoleAssignments` rows. Callers that omit the starting role receive Primary Admin access. On provisioning or promotion, Primary Admin gets Principal, Examination Officer, and Bursar, plus a direct grant for managing staff access and an operational delegation ceiling. The bundle covers report certification and publishing, fee plans, invoicing, payments, and Collections. It does not grant payout bank management, custom domain management, group asset sharing, group audits, system capabilities, or ownership transfer. The ceiling also excludes delegation of staff access management. Existing role assignments are preserved; previous Primary Admin assignments are not backfilled. Proprietor gets the built-in ownership template instead. The title alone never conveys ownership.

For an existing school, Platform lists active staff and lets an operator review a change for an administrator with a verified school sign-in. Teacher and staff accounts are listed but not eligible for governance roles; they use separate credential and employment flows. Group schools are managed in **Groups**. A standalone ownership assignment stops granting access when the school links to a group. This changes school access, not credentials or the separate lead-admin record.

The review shows the proposed role and names the previous owner when transferring ownership. Record the approved school request or ownership evidence in the reason. The server rechecks the reviewed access state and writes the role change, permanent audit event and idempotency receipt (`schoolGovernanceRequests`) in one transaction. A transfer removes the former owner's ownership assignment while preserving their other managed access; it does not restore legacy administrator access. To reverse a documented transfer, review a new transfer back to the former owner. This is not a substitute for emergency account recovery verification. Schools with more than 1,500 membership records or conflicting ownership records require a manual ownership review.

### Browser acceptance

Use a separately approved isolated Platform account and synthetic fixtures. On `/schools`, provision a pending standalone school with a Primary Admin and a custom title; confirm the role and title in Admin Permissions. Open **Owner & Admin roles** on an active standalone school, review and transfer ownership, then reopen Admin Permissions to confirm who holds owner access. Check cancellation, a blank reason, and the **Groups** redirect for a linked school. On a phone, check that the dialog, confirmation and close controls remain reachable. As Primary Admin, certify a synthetic report and issue a synthetic invoice. Confirm payout bank details and custom domains cannot be changed. Try assigning a legacy teacher a classroom role and verify that the owner and a peer legacy admin are protected. Do not run these writes on a shared or copied school.

### Provisioning Steps

1. **Better Auth Account** — Create a new user in Better Auth with email/password.
   Better Auth stores credentials only; school and platform authorization remains in Convex app tables.
2. **School Membership** — Insert a `users` row with:
   - `schoolId` = target school
   - `authId` = Better Auth user ID
   - `role` = `"admin"`
   - `name`, `email` from the form
3. **Confirmation** — Return success with the admin's login email.

### Post-Assignment State

After assignment:
- The school admin can sign in immediately
- They land in the admin app scoped to their school
- They can begin academic setup using the T16 flow
- The school transitions from "pending" to "active"

### Constraints

- A school must have at least one admin to become active
- An admin can only be assigned to one school at a time (for v1)
- If the email already exists and is already linked to a school or platform admin, the flow fails with a clear error
- If the email only exists as an orphaned Better Auth record from an earlier partial attempt, the system cleans up that orphan and retries automatically

### Change School Admin Email

A platform operator's email change acquires one durable `schoolAdminEmailUpdateReservations` row keyed by the target `userId` before Better Auth is mutated. The reservation stores the expected canonical email, target email, Better Auth ID, and operator snapshot. A concurrent or stale operation fails before making an external auth change.

The action updates Better Auth, sends verification, and revokes existing sessions before one Convex mutation updates `users` and `persons`, records the audit event, and deletes the reservation. A controlled failure restores the prior Better Auth email while the reservation is still held, then releases it so an identical retry starts from the same canonical state. Failed compensation retains the reservation in `manual_review` state and blocks automated retries.

---

## Boundaries: Platform Admin vs School Admin

### Platform Admin Cannot

| Action | Why |
|--------|-----|
| View student records | Data belongs to school |
| Enter grades | Academic operation, not platform operation |
| Manage teachers | School admin responsibility |
| Configure billing | School-level concern |
| Access the admin app | Platform has its own surface |
| Modify school academic structure | School admin ownership |

### School Admin Cannot

| Action | Why |
|--------|-----|
| Create other schools | Platform-level operation |
| Assign admins to other schools | Platform-level operation |
| View other schools' data | Tenant isolation |
| Suspend their own school | Platform-level decision |
| Delete the school | Platform-level decision |

### Shared Concerns

| Concern | Platform Admin | School Admin |
|---------|---------------|--------------|
| School branding | Can set defaults | Can customize |
| School slug | Sets at creation | Cannot change |
| School status | Can suspend/reactivate | Read-only |

---

## UI Surface: Platform Dashboard

### Conceptual Layout

A dedicated platform dashboard (separate from the admin app) for the super admin:

```
/dashboard
  /schools
    - List all schools with status, admin name, creation date
    - Create school button
    - Assign admin action per school
  /school/[id]
    - School details
    - Assigned admin info
    - Health indicators (future)
```

### Implementation Note

Decision:
- implement this as a new monorepo surface at `apps/platform`

Why this is the chosen direction:
- preserves a clean separation between platform operations and school operations
- prevents the existing school-admin app from accreting platform-only navigation and permissions
- keeps future platform reporting and school provisioning flows isolated from day-to-day academic work

---

## Minimum Viable Scope (v1)

### In Scope

| Feature | Description |
|---------|-------------|
| School CRUD | Create schools with name and slug |
| Admin Assignment | Assign one admin per school via form |
| Platform Dashboard | Minimal school list with status |
| Auth Gate | Only platform super admin can access |
| School Status | Pending (no admin) vs Active (has admin) |

### Explicitly Out Of Scope

| Feature | Reason |
|---------|--------|
| School suspension/reactivation | Later; needs status model |
| Cross-school metrics | Later; needs analytics |
| Bulk school import | Not needed for first schools |
| Custom domains | Future feature (FR-021 territory) |
| Billing configuration | School admin concern |
| School deletion | Destructive; needs safeguards |

---

## Dependencies

### What Must Exist Before Implementation

| Dependency | Status |
|------------|--------|
| `schools` table | ✅ Exists in schema |
| `users` table with schoolId | ✅ Exists in schema |
| Better Auth integration | ✅ Exists |
| `SchoolAdminBootstrap` | ✅ Provides first-school path |
| T16 academic setup flow | ✅ School admin can configure school after provisioning |

### What This Feature Enables

| Feature | Relationship |
|---------|-------------|
| Multi-school operations | Foundation for everything below |
| School-scoped billing | Each school has its own fee structure |
| White-label per school | Each school has independent branding |
| Custom domains (future) | School must exist first |

---

## First Platform Admin Bootstrap

The normal product flow assumes an existing signed-in platform super admin.

Because the very first platform admin cannot be created from inside a dashboard that does not yet have any platform admins, the system supports a one-time bootstrap path:

- protected by `PLATFORM_BOOTSTRAP_TOKEN`
- provisions a Better Auth account
- inserts or updates the matching `platformAdmins` row
- intended only for creating the first platform admin or emergency recovery

This is not the normal school-provisioning workflow and should not be used for day-to-day operations once the first platform admin exists.

For operator recovery and first-production bootstrap, see:

- `docs/features/PlatformSuperAdminBootstrapRecovery.md`

---

## Related Future Scope

For later platform-super-admin work that should come after provisioning, see:

- `docs/features/PlatformSuperAdminFutureBacklog.md`

This includes:

- school lifecycle controls
- platform billing and subscriptions
- plan entitlements
- support access
- audit trails
- domain management

---

## Security Model

### Platform Super Admin Auth

- Platform super admin uses Better Auth like every other signed-in user
- Platform authorization is resolved through the dedicated `platformAdmins` table
- Platform operations require an explicit platform-admin lookup at the Convex function level, not just frontend routing

### Convex Function Pattern

```typescript
// Platform-level function
mutation({
  args: { name: v.string(), slug: v.string() },
  handler: async (ctx, args) => {
    // Must be platform super admin
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) {
      throw new Error("Unauthorized")
    }

    const platformAdmin = await ctx.db.query("platformAdmins")
      .withIndex("by_auth", q => q.eq("authId", identity.subject))
      .unique()

    if (!platformAdmin || !platformAdmin.isActive) {
      throw new Error("Unauthorized: platform access required")
    }
    
    // Validate slug uniqueness
    const existing = await ctx.db.query("schools")
      .filter(q => q.eq(q.field("slug"), args.slug))
      .first()
    if (existing) throw new Error("Slug already in use")
    
    // Create school
    return await ctx.db.insert("schools", {
      name: args.name,
      slug: args.slug,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  }
})
```

### Tenant Isolation

- All existing school-scoped functions remain unchanged
- Platform super admin cannot access school data through school-scoped functions
- Platform functions are a separate code path from school functions

---

## Verification Checklist

Before this feature is marked complete:

- [x] Platform super admin role exists in the system
- [x] Platform super admin can create a school with name and slug
- [x] Slug uniqueness is enforced
- [x] Platform super admin can assign a school admin to a school
- [x] Assigned school admin receives a Better Auth account
- [x] Assigned school admin can sign in and lands in their school's admin app
- [x] School admin cannot access platform dashboard
- [x] Platform super admin cannot access school-scoped data
- [x] School transitions from pending to active upon admin assignment
- [x] Current one-school delivery path is unaffected

---

## Definition Of Done

- The later platform slice is captured clearly enough to delegate without reopening product questions
- The task keeps the current one-school delivery path intact
- Platform super admin is treated as distinct from school admin
- School admins handle teacher/class/student/result setup inside their own tenant
- The one-backend, multi-tenant direction is preserved
