import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseEnv, ROOT, TARGET } from './qa/core.mjs';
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

test('setup installs the private machine profile atomically and leaves checkout files alone', async t => {
  const { root, env, source, filename, dest } = fixture(t);
  fs.writeFileSync(filename, contents);
  fs.writeFileSync(path.join(root, '.env.local'), 'normal dev');
  fs.writeFileSync(path.join(root, '.env.infisical.local'), 'untouched');
  const offline = { root, env: { ...env, ...bootstrap }, client: noNetwork };
  assert.equal(await setupQa(['--from', source], offline), `${dest}\nOK`);
  assert.equal(await setupQa(['--check'], offline), `${fs.realpathSync(dest)}\nOK`);
  assert.equal(await setupQa(['--print-path'], offline), dest);
  assert.equal(await setupQa(['--print-path'], { env: {}, homedir: root }), path.join(root, '.config/melo/qa.env.local'));
  assert.ok(fs.readFileSync(dest).equals(Buffer.from(contents)));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(dest).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(dest)).mode & 0o777, 0o700);
  }
  assert.deepEqual(fs.readdirSync(path.dirname(dest)), ['qa.env.local']);
  assert.equal(fs.readFileSync(path.join(root, '.env.local'), 'utf8'), 'normal dev');
  assert.equal(fs.readFileSync(path.join(root, '.env.infisical.local'), 'utf8'), 'untouched');
  await assert.rejects(() => setupQa(['--check'], { root, env: { ...env, CONVEX_DEPLOYMENT: 'dev:wrong' } }), /Shell: CONVEX_DEPLOYMENT.*pnpm setup:qa/);
});

test('setup refuses normal dev, Preview and Production without writing or exposing values', async t => {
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
  await assert.rejects(() => setupQa(['--from', filename], { root, env }), /does not match/);
  assert.ok(fs.readFileSync(dest).equals(Buffer.from(contents)));
});

test('setup check honors the remembered profile and explains missing or invalid selections', async t => {
  const { root, env, filename } = fixture(t);
  await assert.rejects(() => setupQa(['--check'], { root, env }), /pnpm setup:qa.*--env-file/);
  fs.mkdirSync(path.join(root, '.qa'));
  fs.writeFileSync(path.join(root, '.qa/config.json'), JSON.stringify({ profile: filename }));
  fs.writeFileSync(filename, contents);
  assert.equal(await setupQa(['--check'], { root, env }), `${fs.realpathSync(filename)}\nOK`);
  await assert.rejects(() => setupQa(['--check'], { root, env: { ...env, QA_ENV_FILE: 'missing' } }), /QA_ENV_FILE.*pnpm setup:qa/);
});

const bootstrap = {
  QA_INFISICAL_CLIENT_ID: 'test-client',
  QA_INFISICAL_CLIENT_SECRET: 'test-bootstrap-not-for-output',
  QA_INFISICAL_PROJECT_ID: 'test-project',
};
const remoteProfile = {
  ...parseEnv(contents),
  CONVEX_URL: TARGET.cloudUrl, NEXT_PUBLIC_CONVEX_URL: TARGET.cloudUrl,
  CONVEX_SITE_URL: TARGET.siteUrl, NEXT_PUBLIC_CONVEX_SITE_URL: TARGET.siteUrl,
  E2E_ADMIN_PASSWORD: 'fixture # with a "quote',
};
delete remoteProfile.QA_INFISICAL_CLIENT_SECRET;
const envText = values => Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n';
const noNetwork = { auth() { assert.fail('Unexpected Infisical login'); } };

function mockInfisical(values = remoteProfile, failure) {
  const calls = [];
  const client = {
    auth: () => ({ universalAuth: { async login(opts) { calls.push(opts); } } }),
    secrets: () => ({ async listSecrets(opts) {
      calls.push(opts);
      if (failure) throw failure;
      return { secrets: Object.entries(values).map(([secretKey, secretValue]) => ({ secretKey, secretValue })) };
    } }),
  };
  return { client, calls };
}

test('setup refreshes dev /qa ahead of a cached profile and saves only the requested keys privately', async t => {
  const { root, env, filename, dest } = fixture(t);
  fs.writeFileSync(filename, contents);
  await setupQa(['--from', filename], { root, env, client: noNetwork });
  const { client, calls } = mockInfisical({ ...remoteProfile, R2_SECRET_ACCESS_KEY: 'unrelated', QA_INFISICAL_CLIENT_SECRET: 'untrusted' });
  assert.equal(await setupQa(['--save-bootstrap'], { root, env: { ...env, ...bootstrap }, client }), `${dest}\nOK (Infisical dev /qa)`);
  const bootstrapFile = path.join(path.dirname(dest), 'qa-infisical.env');
  assert.deepEqual(parseEnv(fs.readFileSync(dest, 'utf8')), remoteProfile);
  assert.deepEqual(parseEnv(fs.readFileSync(bootstrapFile, 'utf8')), bootstrap);
  assert.equal(await setupQa([], { root, env, client }), `${dest}\nOK (Infisical dev /qa)`);
  assert.deepEqual(calls, Array(2).fill([
    { clientId: bootstrap.QA_INFISICAL_CLIENT_ID, clientSecret: bootstrap.QA_INFISICAL_CLIENT_SECRET },
    { projectId: bootstrap.QA_INFISICAL_PROJECT_ID, environment: 'dev', secretPath: '/qa', includeImports: false, expandSecretReferences: false, viewSecretValue: true },
  ]).flat());
  if (process.platform !== 'win32') for (const file of [dest, bootstrapFile]) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(dest)).sort(), ['qa-infisical.env', 'qa.env.local']);
});

test('legacy cache and an explicit bootstrap file can provide the QA identity', async t => {
  const { root, env, filename, dest } = fixture(t);
  const { client, calls } = mockInfisical();
  fs.writeFileSync(filename, contents + envText(bootstrap));
  await setupQa(['--from', filename], { root, env, client: noNetwork });
  await setupQa([], { root, env, client });
  const cached = parseEnv(fs.readFileSync(dest, 'utf8'));
  assert.deepEqual(cached, { ...remoteProfile, ...bootstrap });
  fs.writeFileSync(filename, envText({ ...bootstrap, QA_INFISICAL_PROJECT_ID: 'import-project' }));
  await setupQa(['--infisical', '--from', filename], { root, env, client });
  assert.equal(calls.at(-1).projectId, 'import-project');
});

test('wrong or incomplete Infisical profiles fail closed even with a valid cache', async t => {
  const { root, env, filename, dest } = fixture(t);
  fs.writeFileSync(filename, contents);
  await setupQa(['--from', filename], { root, env, client: noNetwork });
  for (const [key, value, reason] of [
    ...['dev:scrupulous-chinchilla-25', 'preview:expert-giraffe-253', 'prod:outgoing-warbler-782'].map(deployment => ['CONVEX_DEPLOYMENT', deployment, 'does not match']),
    ['NEXT_PUBLIC_CONVEX_SITE_URL', 'https://outgoing-warbler-782.convex.site', 'does not match'],
    ['DEMO_SEED_OPERATOR_TOKEN', undefined, 'required'],
    ['DEMO_SEED_DEPLOYMENT_IDENTITY', undefined, 'required'],
    ['CONVEX_URL', undefined, 'required'],
    ['E2E_ADMIN_PASSWORD', 'not-for-output\nCONVEX_DEPLOYMENT=wrong', 'without changing'],
  ]) {
    const { client } = mockInfisical({ ...remoteProfile, [key]: value });
    await assert.rejects(setupQa([], { root, env: { ...env, ...bootstrap }, client }), error => {
      assert.match(error.message, new RegExp(`${key}.*${reason}`));
      assert.doesNotMatch(error.message, /not-for-output|warbler|chinchilla|giraffe/);
      return true;
    });
    assert.ok(fs.readFileSync(dest).equals(Buffer.from(contents)));
  }
});

test('default setup uses a validated offline cache, but explicit refresh will not fall back', async t => {
  const { root, env, filename, dest } = fixture(t);
  fs.writeFileSync(filename, contents);
  await setupQa(['--from', filename], { root, env, client: noNetwork });
  assert.match(await setupQa([], { root, env, client: noNetwork }), /Using the cached QA profile/);
  const { client } = mockInfisical({}, new Error('SDK details not-for-output'));
  const opts = { root, env: { ...env, ...bootstrap }, client };
  const status = await setupQa([], opts);
  assert.match(status, /Could not read Infisical dev \/qa.*Using the cached QA profile/);
  assert.doesNotMatch(status, /not-for-output/);
  await assert.rejects(setupQa(['--infisical'], opts), error => {
    assert.match(error.message, /Could not read Infisical/);
    assert.doesNotMatch(error.message, /not-for-output/);
    return true;
  });
  fs.writeFileSync(dest, contents.replace(TARGET.deployment, 'dev:wrong'));
  await assert.rejects(setupQa([], opts), /Cached QA profile: CONVEX_DEPLOYMENT does not match/);
});
