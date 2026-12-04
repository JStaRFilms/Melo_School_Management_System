import type { TestConvex } from "convex-test";
import betterAuthSchema from "../../../node_modules/@convex-dev/better-auth/src/component/schema";
import type schema from "../../../schema";

const betterAuthModules = import.meta.glob(
  "../../../node_modules/@convex-dev/better-auth/src/component/**/*.ts",
);

export function registerBetterAuth(t: TestConvex<typeof schema>) {
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
}
