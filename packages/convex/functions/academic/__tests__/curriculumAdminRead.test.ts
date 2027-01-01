import { convexTest } from "convex-test";
import type { FunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";
import schema from "../../../schema";
import * as curriculumAdminRead from "../curriculumAdminRead";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("../../../**/*.ts");
const listContext = curriculumAdminRead.listCurriculumImportContext as unknown as FunctionReference<"query", "public", { sourceQuery?: string; sourceOrder?: "newest" | "oldest" }, unknown>;
const admin = { subject: "admin-auth", issuer: "https://legacy-auth.test" };

describe("curriculum admin read", () => {

  it("limits search-index matches and sorts the returned set", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const schoolId = await ctx.db.insert("schools", { name: "Alpha", slug: "alpha", createdAt: 1, updatedAt: 1 });
      const userId = await ctx.db.insert("users", { schoolId, authId: "admin-auth", name: "Admin", email: "admin@test", role: "admin", createdAt: 1, updatedAt: 1 });
      for (let index = 0; index < 65; index += 1) {
        const title = `Geometry reference ${index}`;
        await ctx.db.insert("knowledgeMaterials", { schoolId, ownerUserId: userId, ownerRole: "admin", sourceType: "imported_curriculum", visibility: "staff_shared", reviewStatus: "approved", title, level: "JSS 1", topicLabel: "Scheme", searchStatus: "indexed", searchText: title, processingStatus: "ready", ingestionErrorMessage: null, ingestionAttemptCount: 0, labelSuggestions: [], chunkCount: 1, indexedAt: index, createdAt: index, updatedAt: index, createdBy: userId, updatedBy: userId });
      }
    });
    const newest = await t.withIdentity(admin).query(listContext, { sourceQuery: "Geometry reference", sourceOrder: "newest" }) as { sources: Array<{ _id: string; createdAt: number }> };
    const oldest = await t.withIdentity(admin).query(listContext, { sourceQuery: "Geometry reference", sourceOrder: "oldest" }) as typeof newest;
    const noMatch = await t.withIdentity(admin).query(listContext, { sourceQuery: "zzzznonexistentcurriculum" }) as typeof newest;
    expect(newest.sources).toHaveLength(60);
    expect(oldest.sources.map((source) => source._id)).toEqual(newest.sources.map((source) => source._id).reverse());
    expect(newest.sources[0].createdAt).toBeGreaterThan(newest.sources[59].createdAt);
    expect(noMatch.sources).toEqual([]);
  });
});
