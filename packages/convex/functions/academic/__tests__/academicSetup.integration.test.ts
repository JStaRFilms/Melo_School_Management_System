import { registerBetterAuth } from "./betterAuth.fixture";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import schema from "../../../schema";

declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}

const convexRoot = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(
  Object.entries(import.meta.glob("../../../**/*.ts")).map(([path, module]) => [
    `./${new URL(path, import.meta.url).pathname.slice(convexRoot.length)}`,
    module,
  ]),
);

const adminIdentity = {
  subject: "setup-regression-admin",
  tokenIdentifier: "https://auth.school.test|setup-regression-admin",
};

function teacherRecord(args: {
  schoolId: Id<"schools">;
  authId: string;
  name: string;
  email: string;
  now: number;
}) {
  return {
    schoolId: args.schoolId,
    authId: args.authId,
    authTokenIdentifier: `https://auth.school.test|${args.authId}`,
    name: args.name,
    email: args.email,
    role: "teacher" as const,
    createdAt: args.now,
    updatedAt: args.now,
  };
}

describe("academic setup registered functions", () => {
  it("keeps form teachers scoped to the selected session when listing classes", { timeout: 15_000 }, async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", { name: "Setup School", slug: "setup-session-switch", status: "active", createdAt: now, updatedAt: now });
      const adminId = await ctx.db.insert("users", { schoolId, authId: adminIdentity.subject, authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Admin User", email: "admin@setup.test", role: "admin", createdAt: now, updatedAt: now });
      const currentTeacherId = await ctx.db.insert("users", teacherRecord({ schoolId, authId: "current-teacher-auth", name: "Current Teacher", email: "current@setup.test", now }));
      const historicalTeacherId = await ctx.db.insert("users", teacherRecord({ schoolId, authId: "historical-teacher-auth", name: "Historical Teacher", email: "historical@setup.test", now }));
      const currentSessionId = await ctx.db.insert("academicSessions", { schoolId, name: "Current", startDate: 200, endDate: 300, isActive: true, createdAt: now, updatedAt: now });
      const historicalSessionId = await ctx.db.insert("academicSessions", { schoolId, name: "Historical", startDate: 100, endDate: 199, isActive: false, createdAt: now, updatedAt: now });
      const classId = await ctx.db.insert("classes", { schoolId, name: "Primary 3", gradeName: "Primary 3", level: "Primary", formTeacherId: currentTeacherId, createdAt: now, updatedAt: now });
      await ctx.db.insert("classSessionFormTeachers", { schoolId, classId, sessionId: currentSessionId, formTeacherId: currentTeacherId, createdAt: now, updatedAt: now, updatedBy: adminId });
      await ctx.db.insert("classSessionFormTeachers", { schoolId, classId, sessionId: historicalSessionId, formTeacherId: historicalTeacherId, createdAt: now, updatedAt: now, updatedBy: adminId });
      return { schoolId, classId, currentSessionId, historicalSessionId, currentTeacherId, historicalTeacherId };
    });

    const setup = api.functions.academic.academicSetup;
    const actor = t.withIdentity(adminIdentity);
    const [current, historical] = await Promise.all([
      actor.query(setup.listClasses, { schoolId: ids.schoolId, sessionId: ids.currentSessionId }),
      actor.query(setup.listClasses, { schoolId: ids.schoolId, sessionId: ids.historicalSessionId }),
    ]);

    expect(current).toContainEqual(expect.objectContaining({ _id: ids.classId, formTeacherId: ids.currentTeacherId, formTeacherName: "Current Teacher" }));
    expect(historical).toContainEqual(expect.objectContaining({ _id: ids.classId, formTeacherId: ids.historicalTeacherId, formTeacherName: "Historical Teacher" }));

    const historicalScope = { schoolId: ids.schoolId, sessionId: ids.historicalSessionId };
    await actor.mutation(setup.updateClass, { ...historicalScope, classId: ids.classId, formTeacherId: null });
    expect(await actor.query(setup.listClasses, historicalScope)).toContainEqual(expect.objectContaining({
      _id: ids.classId, formTeacherId: ids.currentTeacherId, formTeacherName: "Current Teacher",
    }));
  });

  it("updates session dates through the mutation, clamps affected terms, and rejects an empty term range", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = 1;
      const schoolId = await ctx.db.insert("schools", { name: "Date School", slug: "setup-session-dates", status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("users", { schoolId, authId: adminIdentity.subject, authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Admin User", email: "admin@dates.test", role: "admin", createdAt: now, updatedAt: now });
      const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2026/2027", startDate: 100, endDate: 400, isActive: true, createdAt: now, updatedAt: now });
      const termId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "First Term", startDate: 100, endDate: 200, isActive: true, createdAt: now, updatedAt: now });
      return { sessionId, termId };
    });

    await t.withIdentity(adminIdentity).mutation(api.functions.academic.academicSetup.updateSessionDates, {
      sessionId: ids.sessionId,
      startDate: 150,
      endDate: 350,
    });
    const updated = await t.run(async (ctx) => ({ session: await ctx.db.get(ids.sessionId), term: await ctx.db.get(ids.termId) }));
    expect(updated.session).toMatchObject({ startDate: 150, endDate: 350 });
    expect(updated.term).toMatchObject({ startDate: 150, endDate: 200 });

    await expect(t.withIdentity(adminIdentity).mutation(api.functions.academic.academicSetup.updateSessionDates, {
      sessionId: ids.sessionId,
      startDate: 200,
      endDate: 350,
    })).rejects.toThrow(/Session start date cannot be set after First Term end date/);
  });

  it("lists the next term start and rejects creation on any calendar day of an existing term", async () => {
    const t = convexTest(schema, modules);
    const date = (month: number, day: number, hour = 0) => new Date(2026, month - 1, day, hour).getTime();
    const nextTermBegins = date(5, 1);
    const { sessionId, firstTermId } = await t.run(async (ctx) => {
      const schoolId = await ctx.db.insert("schools", { name: "Term Dates School", slug: "setup-term-dates", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("users", { schoolId, authId: adminIdentity.subject, authTokenIdentifier: adminIdentity.tokenIdentifier, name: "Admin User", email: "admin@term-dates.test", role: "admin", createdAt: 1, updatedAt: 1 });
      const sessionId = await ctx.db.insert("academicSessions", { schoolId, name: "2026", startDate: date(1, 1), endDate: date(12, 31), isActive: true, createdAt: 1, updatedAt: 1 });
      const firstTermId = await ctx.db.insert("academicTerms", { schoolId, sessionId, name: "First Term", startDate: date(2, 1), endDate: date(4, 30), nextTermBegins, isActive: false, createdAt: 1, updatedAt: 1 });
      return { sessionId, firstTermId };
    });
    const actor = t.withIdentity(adminIdentity);
    const setup = api.functions.academic.academicSetup;
    const args = { sessionId, name: "Second Term", isActive: false };

    // Reusing the previous range, intersecting it, and starting later on its end date all overlap.
    for (const [startDate, endDate] of [
      [date(2, 1), date(4, 30)],
      [date(4, 1), date(7, 31)],
      [date(4, 30, 12), date(7, 31)],
    ]) {
      await expect(actor.mutation(setup.createTerm, { ...args, startDate, endDate })).rejects.toThrow("Term dates overlap an existing term in this session");
    }
    const secondTermId = await actor.mutation(setup.createTerm, { ...args, startDate: nextTermBegins, endDate: date(7, 31) });
    const terms = await actor.query(setup.listTermsBySession, { sessionId });
    expect(terms.map(term => ({ id: term._id, nextTermBegins: term.nextTermBegins }))).toEqual([
      { id: firstTermId, nextTermBegins },
      { id: secondTermId, nextTermBegins: undefined },
    ]);
  });


});
