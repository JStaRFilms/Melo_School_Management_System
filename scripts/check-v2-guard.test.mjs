import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newRestrictedImports, prohibitedFile } from './check-v2-guard.mjs';

test('dotenv examples are allowed but actual dotenv and private key filenames are blocked', () => {
  for (const path of ['.env', 'apps/admin/.env.local', 'packages/convex/signer.pem', 'private.P12']) {
    assert.equal(prohibitedFile(path), true, path);
  }
  for (const path of ['.env.example', 'apps/admin/.env.qa.example', 'apps/admin/config.ts']) {
    assert.equal(prohibitedFile(path), false, path);
  }
});

test('new direct PostHog imports in apps and Convex UI imports are blocked, not comments', () => {
  const path = 'packages/convex/functions/mutation.ts';
  const old = 'import analytics from "posthog-js";';
  const current = old + '\n// import "posthog-node"\nconst load = () => import("@school/ui/tokens.css");';
  assert.deepEqual(newRestrictedImports(path, old, current), ['@school/ui/tokens.css']);
  assert.deepEqual(newRestrictedImports('apps/admin/client.ts', '', 'const posthog = require("posthog-js")'), ['posthog-js']);
  assert.deepEqual(newRestrictedImports('packages/observability/src/client.ts', '', old), []);
});
