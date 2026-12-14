import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../../_generated/api";
import schema from "../../../schema";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob("../../../**/*.ts"))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const branding = api.functions.academic.schoolBranding;
const identity = (subject: string) => ({ subject, tokenIdentifier: `https://school.test|${subject}` });

afterEach(() => { vi.unstubAllEnvs(); });

async function fixture() {
  const t = convexTest(schema, modules);
  const stamp = { createdAt: 1, updatedAt: 1 };
  const schoolId = await t.run(async ctx => {
    const schoolId = await ctx.db.insert("schools", { ...stamp, name: "Example School", slug: "comms-settings", status: "active" });
    const addUser = (subject: string, role: "admin" | "staff" | "parent") => ctx.db.insert("users", {
      ...stamp, schoolId, authId: subject, authTokenIdentifier: identity(subject).tokenIdentifier,
      email: `${subject}@school.test`, role, name: subject,
    });
    await addUser("settings-admin", "admin");
    await addUser("settings-parent", "parent");
    const staffId = await addUser("settings-reader", "staff");
    const personId = await ctx.db.insert("persons", { ...stamp, authTokenIdentifier: identity("settings-reader").tokenIdentifier,
      email: "settings-reader@school.test", name: "Staff Reader", status: "active", primarySchoolId: schoolId });
    const membershipId = await ctx.db.insert("branchMemberships", { personId, schoolId, status: "active",
      isDefaultBranch: true, legacyUserId: staffId, joinedAt: 1, updatedAt: 1 });
    await ctx.db.insert("membershipDirectGrants", { membershipId, capability: "comms.outbox.view", grantedAt: 1 });
    return schoolId;
  });
  return { t, schoolId, admin: t.withIdentity(identity("settings-admin")),
    staff: t.withIdentity(identity("settings-reader")), parent: t.withIdentity(identity("settings-parent")) };
}

it("exposes comms defaults only to authorized staff and previews the configured From and Reply-To", async () => {
  vi.stubEnv("RESEND_API_KEY", "mock-only-key");
  vi.stubEnv("MELO_EMAIL_FROM", "Legacy Name <Notices@Melo.example>");
  vi.stubEnv("PORTAL_BASE_URL", "https://families.melo.example");
  const { admin, staff, parent, schoolId } = await fixture();
  const args = { schoolId };
  const get = () => staff.query(branding.getSchoolCommsSettings, args);
  const defaults = { timezone: "Africa/Lagos", defaultReleaseTime: "08:00" };
  expect(await get()).toEqual({ ...args, ...defaults, schoolName: "Example School", configuredFromEmail: "notices@melo.example",
    configuredFromDomain: "melo.example", emailConfigured: true, effectiveFromPreview: "Example School <notices@melo.example>", effectiveReplyTo: null });
  expect(await admin.query(branding.getCurrentSchoolBranding, args)).toMatchObject(defaults);
  await expect(parent.query(branding.getSchoolCommsSettings, args)).rejects.toThrow("Forbidden");
  await expect(staff.mutation(branding.updateSchoolCommsSettings, { ...args, ...defaults })).rejects.toThrow("settings.general.edit");
  await admin.mutation(branding.updateSchoolCommsSettings, { ...args, timezone: " Europe/London ", defaultReleaseTime: "17:45",
    commsSenderDisplayName: "Family <Office>\r\n Team", contactEmail: " INFO@school.test " });
  const updated = { timezone: "Europe/London", defaultReleaseTime: "17:45", commsSenderDisplayName: "Family Office Team", contactEmail: "info@school.test" };
  expect(await get()).toMatchObject({ ...updated, effectiveFromPreview: "Family Office Team <notices@melo.example>", effectiveReplyTo: "info@school.test" });
  expect(await admin.query(branding.getCurrentSchoolBranding, args)).toMatchObject(updated);
  await admin.mutation(branding.updateSchoolCommsSettings, { ...args, ...defaults });
  expect(await get()).toMatchObject({ ...defaults, effectiveReplyTo: "info@school.test", commsSenderDisplayName: "Family Office Team" });
  // Omitting contactEmail in updateSchoolProfile preserves the newer Reply-To address; empty string clears it.
  await admin.mutation(branding.updateSchoolProfile, { ...args, name: "Example School", motto: "Knowledge" });
  expect(await get()).toMatchObject({ effectiveReplyTo: "info@school.test" });
  await admin.mutation(branding.updateSchoolProfile, { ...args, name: "Example School", motto: "Knowledge", contactEmail: "" });
  expect(await get()).toMatchObject({ effectiveReplyTo: null });
  await admin.mutation(branding.updateSchoolCommsSettings, { ...args, ...defaults, contactEmail: "", commsSenderDisplayName: " " });
  expect(await get()).toMatchObject({ ...defaults, effectiveFromPreview: "Example School <notices@melo.example>", effectiveReplyTo: null });
  vi.stubEnv("MELO_EMAIL_FROM", "invalid sender");
  expect(await get()).toMatchObject({ configuredFromEmail: null, configuredFromDomain: null, emailConfigured: false, effectiveFromPreview: null });
});

it("validates, saves, audits and clears the report authority title", async () => {
  const { t, admin, staff, schoolId } = await fixture();
  const args = { schoolId, name: "Example School" };
  const get = () => admin.query(branding.getCurrentSchoolBranding, { schoolId });
  const save = (reportAuthorityTitle: string) => admin.mutation(branding.updateSchoolProfile, { ...args, reportAuthorityTitle });
  expect(await get()).toMatchObject({ reportAuthorityTitle: "Head Teacher" });
  await expect(staff.mutation(branding.updateSchoolProfile, { ...args, reportAuthorityTitle: "Principal" })).rejects.toThrow("Forbidden");
  for (const invalid of [" X ", "x".repeat(61), "Two\nLines"]) {
    await expect(save(invalid)).rejects.toThrow("2 to 60");
  }
  await save("VP");
  await save("x".repeat(60));
  await save("  Head of School  ");
  await admin.mutation(branding.updateSchoolProfile, args);
  expect(await get()).toMatchObject({ reportAuthorityTitle: "Head of School" });
  await save("  ");
  expect(await get()).toMatchObject({ reportAuthorityTitle: "Head Teacher" });
  const events = await t.run(ctx => ctx.db.query("auditEvents").take(10));
  expect(events.map(event => event.action)).toEqual(Array(4).fill("report_authority_title.update"));
});

it("does not persist invalid timezone, time, or contact email updates", async () => {
  const { admin, schoolId } = await fixture();
  const defaults = { schoolId, timezone: "Africa/Lagos", defaultReleaseTime: "08:00" };
  for (const timezone of ["", "Africa/NotACity", "+01:00"]) {
    await expect(admin.mutation(branding.updateSchoolCommsSettings, { ...defaults, timezone })).rejects.toThrow("valid IANA timezone");
  }
  for (const defaultReleaseTime of ["8:00", "24:00", "13:60"]) {
    await expect(admin.mutation(branding.updateSchoolCommsSettings, { ...defaults, defaultReleaseTime })).rejects.toThrow("HH:MM");
  }
  for (const contactEmail of ["invalid", "test@school.local", "test@school.test\r\nBcc: other@school.test"]) {
    await expect(admin.mutation(branding.updateSchoolCommsSettings, { ...defaults, contactEmail })).rejects.toThrow("valid contact email");
  }
  expect(await admin.query(branding.getSchoolCommsSettings, { schoolId })).toMatchObject({ ...defaults, effectiveReplyTo: null });
});

it("returns school branding and module features for canonical-only standalone staff without a legacy users row", async () => {
  const t = convexTest(schema, modules);
  const stamp = { createdAt: 1, updatedAt: 1 };
  const { schoolId, membershipId } = await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", {
      ...stamp,
      name: "Gate Pilot School",
      slug: "gate-pilot-school",
      status: "active",
      features: {
        familyPortal: false,
        billing: false,
        curriculum: false,
        knowledgeLibrary: false,
        admissions: false,
        gateAttendance: true,
      },
    });
    const personId = await ctx.db.insert("persons", {
      ...stamp,
      authTokenIdentifier: identity("gate-guard").tokenIdentifier,
      email: "gate-guard@school.test",
      name: "Gate Officer",
      status: "active",
      primarySchoolId: schoolId,
    });
    const membershipId = await ctx.db.insert("branchMemberships", {
      personId,
      schoolId,
      status: "active",
      isDefaultBranch: true,
      joinedAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("membershipDirectGrants", {
      membershipId,
      capability: "gate.scan",
      grantedAt: 1,
    });
    return { schoolId, membershipId };
  });

  const guard = t.withIdentity(identity("gate-guard"));
  expect(await guard.query(branding.getCurrentSchoolBranding, { schoolId })).toMatchObject({
    schoolId,
    status: "active",
    features: { gateAttendance: true, opsFinance: false, collectionsV2: false },
  });

  await t.run((ctx) => ctx.db.patch(membershipId, { status: "suspended" }));
  expect(await guard.query(branding.getCurrentSchoolBranding, { schoolId })).toBeNull();
});
