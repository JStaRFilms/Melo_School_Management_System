import { convexTest } from "convex-test";
import type { FunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";
import schema from "../../../schema";
import * as migrationWorkspace from "../migrationWorkspace";
import * as migrationIngest from "../migrationIngest";
import * as migrationAutosave from "../migrationAutosave";
import * as migrationMerge from "../migrationMerge";
import * as branchSplitV2Action from "../branchSplitV2Action";

declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}

const modules = import.meta.glob("../../../**/*.ts");

type MutationRef = FunctionReference<"mutation", "public", any, any>;
type QueryRef = FunctionReference<"query", "public", any, any>;

const createWorkspace = migrationWorkspace.createWorkspace as unknown as MutationRef;
const listWorkspaces = migrationWorkspace.listWorkspaces as unknown as QueryRef;
const getWorkspaceRecords = migrationWorkspace.getWorkspaceRecords as unknown as QueryRef;
const getWorkspaceFeatureSignals = migrationWorkspace.getWorkspaceFeatureSignals as unknown as QueryRef;
const getMigrationPromptContext = migrationWorkspace.getMigrationPromptContext as unknown as QueryRef;
const stageRecordsBatch = migrationIngest.stageRecordsBatch as unknown as MutationRef;
const bulkResolveAdmissionNumbers = migrationAutosave.bulkResolveAdmissionNumbers as unknown as MutationRef;
const resolveRecordClash = migrationAutosave.resolveRecordClash as unknown as MutationRef;
const patchStagedRecord = migrationAutosave.patchStagedRecord as unknown as MutationRef;
const assignStudentClassBatch = migrationAutosave.assignStudentClassBatch as unknown as MutationRef;
const reviewStagedRecord = migrationAutosave.reviewStagedRecord as unknown as MutationRef;
const cancelWorkspace = migrationWorkspace.cancelWorkspace as unknown as MutationRef;
const deleteWorkspace = migrationWorkspace.deleteWorkspace as unknown as MutationRef;
const approveImportWorkspace = migrationMerge.approveImportWorkspace as unknown as MutationRef;
const commitImportWorkspace = migrationMerge.commitImportWorkspace as unknown as MutationRef;

async function setupTestFixture() {
  const t = convexTest(schema, modules);
  const data = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolA = await ctx.db.insert("schools", {
      name: "Greenwood Academy",
      slug: "greenwood",
      createdAt: now,
      updatedAt: now,
    });

    const schoolB = await ctx.db.insert("schools", {
      name: "Starlight High",
      slug: "starlight",
      createdAt: now,
      updatedAt: now,
    });

    const adminA = await ctx.db.insert("users", {
      schoolId: schoolA,
      authId: "auth-admin-a",
      name: "Admin Alice",
      email: "alice@greenwood.test",
      role: "admin",
      createdAt: now,
      updatedAt: now,
    });

    const adminB = await ctx.db.insert("users", {
      schoolId: schoolB,
      authId: "auth-admin-b",
      name: "Admin Ben",
      email: "ben@starlight.test",
      role: "admin",
      createdAt: now,
      updatedAt: now,
    });

    const teacherA = await ctx.db.insert("users", {
      schoolId: schoolA,
      authId: "auth-teacher-a",
      name: "Teacher Tom",
      email: "tom@greenwood.test",
      role: "teacher",
      createdAt: now,
      updatedAt: now,
    });

    const superAdmin = await ctx.db.insert("platformAdmins", {
      authId: "auth-super-admin",
      name: "Super Sarah",
      email: "sarah@platform.test",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    const jss1Class = await ctx.db.insert("classes", {
      schoolId: schoolA,
      name: "JSS 1A",
      level: "JSS 1",
      createdAt: now,
      updatedAt: now,
    });

    return { schoolA, schoolB, adminA, adminB, teacherA, superAdmin, jss1Class };
  });

  return { t, ...data };
}

describe("Migration Lifecycle Engine", () => {
  it("keeps staging private from peer and platform admins and freezes committing rows", async () => {
    const { t, schoolA, jss1Class } = await setupTestFixture();
    await t.run(async (ctx) => {
      await ctx.db.insert("users", {
        schoolId: schoolA,
        authId: "peer-admin",
        role: "admin",
        name: "Peer",
        email: "peer@example.test",
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const owner = t.withIdentity({ subject: "auth-admin-a", issuer: "https://legacy-auth.test" });
    const workspaceId = await owner.mutation(createWorkspace, {
      schoolId: schoolA,
      name: "Private",
      mode: "school_admin",
    });
    const row = {
      rowNumber: 1,
      entityType: "student" as const,
      rawPayload: { password: "must-not-persist" },
      parsedData: { firstName: "Ada", lastName: "Example", gender: "Female", className: "JSS 1-A" },
      unrecognizedHeaders: [{ header: "Extra", sampleValue: "private-source-value", detectedType: "string" }],
    };
    await owner.mutation(stageRecordsBatch, { schoolId: schoolA, workspaceId, records: [row] });
    const records = await t.run((ctx) => ctx.db.query("stagedImportRecords").collect());
    expect(records[0].rawPayload).toEqual({});
    expect(records[0].parsedData.matchedClassId).toBe(jss1Class);
    const signals = await owner.query(getWorkspaceFeatureSignals, { schoolId: schoolA, workspaceId });
    expect(signals[0]).not.toHaveProperty("sampleValue");
    expect(await owner.query(getMigrationPromptContext, { schoolId: schoolA })).toMatchObject({
      schoolName: "Greenwood Academy",
      classes: [{ name: "JSS 1A", level: "JSS 1" }],
    });
    await owner.mutation(assignStudentClassBatch, {
      schoolId: schoolA,
      workspaceId,
      recordIds: [records[0]._id],
      classId: jss1Class,
    });
    expect(await t.run((ctx) => ctx.db.get(records[0]._id))).toMatchObject({
      parsedData: { className: "JSS 1A", matchedClassId: jss1Class },
    });

    const peer = t.withIdentity({ subject: "peer-admin", issuer: "https://legacy-auth.test" });
    expect(await peer.query(migrationWorkspace.listWorkspaces as unknown as QueryRef, { schoolId: schoolA })).toEqual([]);
    await expect(peer.query(migrationWorkspace.getWorkspaceSummary as unknown as QueryRef, { schoolId: schoolA, workspaceId })).rejects.toThrow("Workspace not found");
    await expect(peer.mutation(migrationAutosave.patchStagedRecord as unknown as MutationRef, { schoolId: schoolA, recordId: records[0]._id, parsedDataPatch: { firstName: "Changed" } })).rejects.toThrow("Workspace not found");
    await expect(peer.mutation(assignStudentClassBatch, { schoolId: schoolA, workspaceId, recordIds: [records[0]._id], classId: jss1Class })).rejects.toThrow("Workspace not found");
    await expect(peer.mutation(commitImportWorkspace, { schoolId: schoolA, workspaceId })).rejects.toThrow("Workspace not found");

    const platform = t.withIdentity({ subject: "auth-super-admin", issuer: "https://legacy-auth.test" });
    await expect(platform.query(migrationWorkspace.listWorkspaces as unknown as QueryRef, { schoolId: schoolA })).rejects.toThrow();
    await expect(platform.query(migrationWorkspace.getWorkspaceSummary as unknown as QueryRef, { schoolId: schoolA, workspaceId })).rejects.toThrow();
    await expect(owner.mutation(commitImportWorkspace, { schoolId: schoolA, workspaceId, batchSize: 0 })).rejects.toThrow("Batch size");
    await t.run((ctx) => ctx.db.patch(workspaceId, { status: "committing" }));
    await expect(owner.mutation(stageRecordsBatch, { schoolId: schoolA, workspaceId, records: [row] })).rejects.toThrow("committing");
    await owner.mutation(migrationAutosave.patchStagedRecord as unknown as MutationRef, { schoolId: schoolA, recordId: records[0]._id, parsedDataPatch: { firstName: "Recovered" } });
    expect(await t.run((ctx) => ctx.db.get(records[0]._id))).toMatchObject({ parsedData: { firstName: "Recovered" } });
    const recoveredWorkspace = await t.run((ctx) =>
      ctx.db
        .query("importWorkspaces")
        .filter((q) => q.eq(q.field("_id"), workspaceId))
        .unique(),
    );
    expect(recoveredWorkspace?.status).toBe("reviewing");
    expect(recoveredWorkspace).not.toHaveProperty("reviewedAt");
    await t.run((ctx) => ctx.db.patch(records[0]._id, { isCommitted: true }));
    await expect(owner.mutation(migrationAutosave.patchStagedRecord as unknown as MutationRef, { schoolId: schoolA, recordId: records[0]._id, parsedDataPatch: { firstName: "Changed" } })).rejects.toThrow("already committed");
    await expect(owner.mutation(bulkResolveAdmissionNumbers, { schoolId: schoolA, workspaceId })).rejects.toThrow("Import-local numbering is disabled");
  });

  it("deletes abandoned workspaces in bounded batches but preserves commit evidence", async () => {
    const { t, schoolA } = await setupTestFixture();
    const adminSession = t.withIdentity({ subject: "auth-admin-a", issuer: "https://legacy-auth.test" });
    const workspaceId = await adminSession.mutation(createWorkspace, {
      schoolId: schoolA,
      name: "Disposable Intake",
      mode: "school_admin",
    });
    await adminSession.mutation(stageRecordsBatch, {
      schoolId: schoolA,
      workspaceId,
      records: [{
        rowNumber: 1,
        rawPayload: {},
        parsedData: {
          firstName: "Temporary",
          lastName: "Student",
          className: "JSS 1A",
          gender: "Unspecified",
        },
        entityType: "student",
        unrecognizedHeaders: [{ header: "Temporary Column", detectedType: "string" }],
      }],
    });

    let done = false;
    while (!done) {
      const result = await adminSession.mutation(deleteWorkspace, {
        schoolId: schoolA,
        workspaceId,
        confirmation: "DELETE",
      });
      done = result.done;
    }

    expect(await t.run((ctx) => ctx.db.get(workspaceId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("stagedImportRecords").take(1))).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("migrationFeatureSignals").take(1))).toEqual([]);

    const protectedWorkspaceId = await adminSession.mutation(createWorkspace, {
      schoolId: schoolA,
      name: "Approved Intake",
      mode: "school_admin",
    });
    await t.run((ctx) => ctx.db.patch(protectedWorkspaceId, {
      status: "ready",
      reviewApprovalReceiptId: "receipt-1",
    }));
    await expect(adminSession.mutation(deleteWorkspace, {
      schoolId: schoolA,
      workspaceId: protectedWorkspaceId,
      confirmation: "DELETE",
    })).rejects.toThrow("cannot be deleted");
  });

  it("Authentication Guard: rejects non-admins and Platform while allowing each school's admin", async () => {
    const { t, schoolA, schoolB } = await setupTestFixture();

    // 1. Unauthenticated -> fails
    await expect(
      t.mutation(createWorkspace, {
        schoolId: schoolA,
        name: "Test Import",
        mode: "school_admin",
      })
    ).rejects.toThrow("Unauthorized");

    // 2. A legacy subject from an untrusted issuer cannot enter migration flows.
    const untrustedSession = t.withIdentity({ subject: "auth-admin-a", issuer: "https://untrusted-auth.test" });
    await expect(
      untrustedSession.mutation(createWorkspace, {
        schoolId: schoolA,
        name: "Untrusted Import",
        mode: "school_admin",
      })
    ).rejects.toThrow("untrusted legacy identity issuer");

    // 3. Teacher (non-admin) -> fails
    const teacherSession = t.withIdentity({ subject: "auth-teacher-a", issuer: "https://legacy-auth.test" });
    await expect(
      teacherSession.mutation(createWorkspace, {
        schoolId: schoolA,
        name: "Test Import",
        mode: "school_admin",
      })
    ).rejects.toThrow("Admin access required");

    // 4. Cross-school access -> fails
    const adminSession = t.withIdentity({ subject: "auth-admin-a", issuer: "https://legacy-auth.test" });
    await expect(
      adminSession.mutation(createWorkspace, {
        schoolId: schoolB,
        name: "Cross School Import",
        mode: "school_admin",
      })
    ).rejects.toThrow(/active membership|Forbidden/);

    // 5. School Admin on own school -> succeeds
    const workspaceId = await adminSession.mutation(createWorkspace, {
      schoolId: schoolA,
      name: "2026 Intake",
      mode: "school_admin",
    });
    expect(workspaceId).toBeDefined();

    // 6. Platform governance cannot execute tenant migration operations.
    const superSession = t.withIdentity({ subject: "auth-super-admin", issuer: "https://legacy-auth.test" });
    await expect(superSession.mutation(createWorkspace, {
      schoolId: schoolB,
      name: "Super Admin Import",
      mode: "super_admin",
    })).rejects.toThrow("Platform governance");

    const schoolBAdmin = t.withIdentity({ subject: "auth-admin-b", issuer: "https://legacy-auth.test" });
    await expect(schoolBAdmin.mutation(createWorkspace, {
      schoolId: schoolB,
      name: "School B Import",
      mode: "school_admin",
    })).resolves.toBeDefined();
  });

  it("Atomic Transaction Rejection: blocks merge if unresolved error records exist in workspace", async () => {
    const { t, schoolA } = await setupTestFixture();
    const adminSession = t.withIdentity({ subject: "auth-admin-a", issuer: "https://legacy-auth.test" });

    const workspaceId = await adminSession.mutation(createWorkspace, {
      schoolId: schoolA,
      name: "Error Rejection Intake",
      mode: "school_admin",
    });

    // Stage record missing first name (blocking error)
    await adminSession.mutation(stageRecordsBatch, {
      schoolId: schoolA,
      workspaceId,
      records: [
        {
          rowNumber: 1,
          rawPayload: { Name: "" },
          parsedData: {
            firstName: "",
            lastName: "",
            className: "JSS 1A",
            gender: "Unspecified",
          },
          entityType: "student",
        },
      ],
    });

    await expect(
      adminSession.mutation(commitImportWorkspace, {
        schoolId: schoolA,
        workspaceId,
      })
    ).rejects.toThrow("disabled until every row");

    // Live student table remains completely empty
    await t.run(async (ctx) => {
      const liveStudents = await ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", schoolA))
        .collect();
      expect(liveStudents.length).toBe(0);
    });
  });

  it("Workspace Tenant Ownership: blocks reading, signaling, or cancelling another school's workspace", async () => {
    const { t, schoolA, schoolB } = await setupTestFixture();
    const adminA = t.withIdentity({ subject: "auth-admin-a", issuer: "https://legacy-auth.test" });
    const adminB = t.withIdentity({ subject: "auth-admin-b", issuer: "https://legacy-auth.test" });

    const workspaceB = await adminB.mutation(createWorkspace, {
      schoolId: schoolB,
      name: "School B Intake",
      mode: "school_admin",
    });

    // Admin A attempts to read School B's workspace records using School A as schoolId -> fails
    await expect(
      adminA.query(getWorkspaceRecords, {
        schoolId: schoolA,
        workspaceId: workspaceB,
      })
    ).rejects.toThrow("Workspace not found");

    // Admin A attempts to get signals for School B's workspace using School A -> fails
    await expect(
      adminA.query(getWorkspaceFeatureSignals, {
        schoolId: schoolA,
        workspaceId: workspaceB,
      })
    ).rejects.toThrow("Workspace not found");

    // Admin A attempts to cancel School B's workspace -> fails
    await expect(
      adminA.mutation(cancelWorkspace, {
        schoolId: schoolA,
        workspaceId: workspaceB,
      })
    ).rejects.toThrow("Workspace not found");
  });

  it("Clash Resolution Tenant Isolation: prevents merging with a student belonging to a different school", async () => {
    const { t, schoolA, schoolB } = await setupTestFixture();
    const adminA = t.withIdentity({ subject: "auth-admin-a", issuer: "https://legacy-auth.test" });
    // Create a student in School B
    const foreignStudentId = await t.run(async (ctx) => {
      const u = await ctx.db.insert("users", {
        schoolId: schoolB,
        authId: "foreign-student-auth",
        name: "Foreign Student",
        email: "foreign@starlight.test",
        role: "student",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      const c = await ctx.db.insert("classes", {
        schoolId: schoolB,
        name: "SS 1",
        level: "SS 1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return await ctx.db.insert("students", {
        schoolId: schoolB,
        classId: c,
        userId: u,
        admissionNumber: "STAR/001",
        gender: "Male",
        enrollmentStatus: "active",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const workspaceA = await adminA.mutation(createWorkspace, {
      schoolId: schoolA,
      name: "School A Intake",
      mode: "school_admin",
    });

    await adminA.mutation(stageRecordsBatch, {
      schoolId: schoolA,
      workspaceId: workspaceA,
      records: [
        {
          rowNumber: 1,
          rawPayload: { Name: "Local Candidate" },
          parsedData: {
            firstName: "Local",
            lastName: "Candidate",
            className: "JSS 1A",
            gender: "Male",
          },
          entityType: "student",
        },
      ],
    });

    const staged = await adminA.query(getWorkspaceRecords, {
      schoolId: schoolA,
      workspaceId: workspaceA,
    });
    const stagedId = staged[0]._id;

    // Attempting to resolve clash by merging with foreignStudentId from School B -> fails
    await expect(
      adminA.mutation(resolveRecordClash, {
        schoolId: schoolA,
        recordId: stagedId,
        resolutionAction: "merge_existing",
        targetStudentId: foreignStudentId,
      })
    ).rejects.toThrow("merge target is outside this school");
  });


  it("Platform cannot manufacture or impersonate a tenant migration actor", async () => {
    const { t, schoolA } = await setupTestFixture();
    const platform = t.withIdentity({ subject: "auth-super-admin", issuer: "https://legacy-auth.test" });
    const before = await t.run((ctx) => ctx.db.query("users").take(20));
    await expect(platform.mutation(createWorkspace, { schoolId: schoolA, name: "Unauthorized", mode: "super_admin" })).rejects.toThrow();
    expect(await t.run((ctx) => ctx.db.query("users").take(20))).toEqual(before);
    expect(await t.run((ctx) => ctx.db.query("importWorkspaces").take(1))).toEqual([]);
  });
});
