import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../../../schema";
import { internal } from "../../../_generated/api";
import { api } from "../../../_generated/api";
import {
  resolveTokenFirstTrustedLegacyRow,
  type LegacyIdentityRow,
} from "../identityResolver";

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"])).map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));

const TRUSTED_ISSUER = "https://legacy-auth.test";

type Row = LegacyIdentityRow & { school?: string };

function lookup(rows: Row[]) {
  return {
    byTokenIdentifier: async (token: string) => rows.filter((r) => r.authTokenIdentifier === token),
    bySubject: async (subject: string) => rows.filter((r) => r.authId === subject),
  };
}

describe("resolveTokenFirstTrustedLegacyRow matrix (consolidation P6)", () => {

  it("rejects subject fallback from an untrusted issuer", async () => {
    await expect(
      resolveTokenFirstTrustedLegacyRow(
        { tokenIdentifier: "tok|missing", subject: "legacy-a", issuer: "https://evil.test" },
        lookup([{ authId: "legacy-a" }]),
      ),
    ).rejects.toThrow("untrusted legacy identity issuer");
  });

});

describe("platform token path (consolidation P6)", () => {
  async function platformFixture() {
    const t = convexTest(schema, modules);
    const schoolId = await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("platformAdmins", {
        authId: "platform-subject",
        authTokenIdentifier: "test|platform-token",
        email: "platform@p6.test",
        name: "Platform",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      return ctx.db.insert("schools", { name: "Tenant", slug: "p6-tenant", status: "active", createdAt: now, updatedAt: now });
    });
    return { t, schoolId };
  }

  it("authorizes the token holder", async () => {
    const { t } = await platformFixture();
    const authed = t.withIdentity({
      tokenIdentifier: "test|platform-token",
      subject: "platform-subject",
      issuer: TRUSTED_ISSUER,
      authenticatedAt: Date.now(),
    });
    await expect(
      authed.query(internal.functions.platform.auth.requirePlatformAdminInternal, {}),
    ).resolves.toMatchObject({ email: "platform@p6.test" });
  });

  it("rejects platform callers on tenant operations", async () => {
    const { t, schoolId } = await platformFixture();
    const platform = t.withIdentity({
      tokenIdentifier: "test|platform-token",
      subject: "platform-subject",
      issuer: TRUSTED_ISSUER,
      authenticatedAt: Date.now(),
    });
    await expect(
      platform.query(api.functions.academic.teacherSelectors.hasTeacherAssignments, { schoolId }),
    ).rejects.toThrow(/platform governance/i);
  });
});
