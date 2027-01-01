import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const scriptPath = resolve(scriptDir, 'inspect-schema-coverage.mjs');
const registryPath = resolve(repoRoot, 'packages/convex/schemaCoverageRegistry.json');

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function runInspector(...args) {
  return execFileSync(process.execPath, [scriptPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 30000,
  });
}

test('summary mode reports zero drift and does not mutate schemaCoverageRegistry.json', () => {
  const beforeHash = sha256(registryPath);
  const output = JSON.parse(runInspector());
  assert.equal(output.mode, 'summary');
  assert.equal(output.readOnly, true);
  assert.ok(output.totalTables >= 200, `expected >=200 tables, got ${output.totalTables}`);
  assert.equal(output.driftCount, 0);
  assert.deepEqual(output.errors, []);
  assert.equal(sha256(registryPath), beforeHash);
});

test('table mode prints exact live shape and references matching the registry', () => {
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  const output = JSON.parse(runInspector('students'));
  assert.equal(output.mode, 'tables');
  assert.equal(output.readOnly, true);
  assert.equal(output.tables.students.live.shape, registry.students.shape);
  assert.equal(output.tables.students.live.bySchool, registry.students.bySchool);
  assert.deepEqual(output.tables.students.errors, []);
});

test('drift mode returns empty drift map on a clean schema', () => {
  const output = JSON.parse(runInspector('--drift'));
  assert.equal(output.mode, 'drift');
  assert.equal(output.driftCount, 0);
  assert.deepEqual(output.drift, {});
});

test('unknown table name fails cleanly with non-zero exit code', () => {
  assert.throws(
    () => runInspector('nonexistent_table_xyz'),
    (error) => error.status === 1 && /Unknown schema table/.test(error.stderr?.toString() ?? ''),
  );
});
