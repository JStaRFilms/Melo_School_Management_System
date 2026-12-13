import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, TARGET } from './qa/core.mjs';
import { setupQa } from './setup-qa.mjs';

const contents = `CONVEX_DEPLOYMENT=${TARGET.deployment}
DEMO_SEED_EXPECTED_CLOUD_URL=${TARGET.cloudUrl}
DEMO_SEED_OPERATOR_TOKEN=fixture-token-not-for-output
DEMO_SEED_DEPLOYMENT_IDENTITY=fixture-identity-not-for-output
DEMO_SEED_DEPLOYMENT_ENV=development
E2E_ADMIN_PASSWORD=fixture-password-not-for-output
QA_INFISICAL_CLIENT_SECRET=fixture-secret-not-for-output
`;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'melo-setup-qa-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const env = { XDG_CONFIG_HOME: path.join(root, 'config') };
  const source = path.join(root, 'source');
  fs.mkdirSync(source);
  return { root, env, source, filename: path.join(source, '.env.qa.local'), dest: path.join(env.XDG_CONFIG_HOME, 'melo', 'qa.env.local') };
}

test('setup installs the private machine profile atomically and leaves checkout files alone', t => {
  const { root, env, source, filename, dest } = fixture(t);
  fs.writeFileSync(filename, contents);
  fs.writeFileSync(path.join(root, '.env.local'), 'normal dev');
  fs.writeFileSync(path.join(root, '.env.infisical.local'), 'untouched');
  assert.equal(setupQa(['--from', source], { root, env }), `${dest}\nOK`);
  assert.equal(setupQa(['--check'], { root, env }), `${fs.realpathSync(dest)}\nOK`);
  assert.equal(setupQa(['--print-path'], { root, env }), dest);
  assert.equal(setupQa(['--print-path'], { env: {}, homedir: root }), path.join(root, '.config/melo/qa.env.local'));
  assert.ok(fs.readFileSync(dest).equals(Buffer.from(contents)));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(dest).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(dest)).mode & 0o777, 0o700);
  }
  assert.deepEqual(fs.readdirSync(path.dirname(dest)), ['qa.env.local']);
  assert.equal(fs.readFileSync(path.join(root, '.env.local'), 'utf8'), 'normal dev');
  assert.equal(fs.readFileSync(path.join(root, '.env.infisical.local'), 'utf8'), 'untouched');
  assert.throws(() => setupQa(['--check'], { root, env: { ...env, CONVEX_DEPLOYMENT: 'dev:wrong' } }), /Shell: CONVEX_DEPLOYMENT.*pnpm setup:qa/);
});

test('setup refuses normal dev, Preview and Production without writing or exposing values', t => {
  const { root, env, filename, dest } = fixture(t);
  for (const deployment of ['dev:scrupulous-chinchilla-25', 'preview:expert-giraffe-253', 'prod:outgoing-warbler-782']) {
    fs.writeFileSync(filename, contents.replace(TARGET.deployment, deployment));
    const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts/setup-qa.mjs'), '--from', filename], { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /QA profile: CONVEX_DEPLOYMENT does not match/);
    assert.doesNotMatch(result.stderr, /not-for-output/);
    assert.equal(fs.existsSync(dest), false);
  }
  fs.writeFileSync(filename, contents);
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts/setup-qa.mjs'), '--from', filename], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, `${dest}\nOK\n`);
  assert.equal(result.stderr, '');
  fs.writeFileSync(filename, contents.replace(TARGET.deployment, 'dev:wrong'));
  assert.throws(() => setupQa(['--from', filename], { root, env }), /does not match/);
  assert.ok(fs.readFileSync(dest).equals(Buffer.from(contents)));
});

test('setup check honors the remembered profile and explains missing or invalid selections', t => {
  const { root, env, filename } = fixture(t);
  assert.throws(() => setupQa(['--check'], { root, env }), /pnpm setup:qa.*--env-file/);
  fs.mkdirSync(path.join(root, '.qa'));
  fs.writeFileSync(path.join(root, '.qa/config.json'), JSON.stringify({ profile: filename }));
  fs.writeFileSync(filename, contents);
  assert.equal(setupQa(['--check'], { root, env }), `${fs.realpathSync(filename)}\nOK`);
  assert.throws(() => setupQa(['--check'], { root, env: { ...env, QA_ENV_FILE: 'missing' } }), /QA_ENV_FILE.*pnpm setup:qa/);
});
