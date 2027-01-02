import assert from "node:assert/strict";
import test from "node:test";

import { resolveCurriculumAiRuntime } from "./runtime.ts";

test("blocks the mock runtime in production", () => {
  assert.throws(
    () => resolveCurriculumAiRuntime({ mode: "mock", environment: "production" }),
    /cannot be used in production/i
  );
});
