import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TARGET } from './core.mjs';
import { evidenceOptions, loadEvidenceCredentials, prepareEvidence, publishEvidence } from './evidence.mjs';

const run = 'qa-123-abcd';
const head = 'a'.repeat(40);
const image = 'admin-after.png';
const args = ['--run', run, '--pr', '183', '--head', head, '--image', image];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-evidence-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, '.qa', 'runs', run);
  const approved = path.join(directory, 'approved');
  fs.mkdirSync(approved, { recursive: true });
  fs.writeFileSync(path.join(approved, image), png);
  const result = {
    id: run, deployment: TARGET.deployment, status: 'passed',
    inspection: { deployment: TARGET.deployment, school: 'Demo Academy', originsTrusted: true },
    workspace: { checkoutRevision: head, sourceDirty: false }, checks: [{ status: 'passed' }], screenshots: [image],
  };
  const writeResult = (overrides = {}) => fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify({ ...result, ...overrides }));
  writeResult();
  return { root, directory, approved, result, writeResult, plan: () => prepareEvidence(evidenceOptions(args), root) };
}

test('requires an exact run, PR head and individual PNG names; defaults to a local plan', () => {
  assert.deepEqual(evidenceOptions(args), { run, pr: '183', head, names: [image], publish: false });
  assert.equal(evidenceOptions([...args, '--image', 'other.png', '--publish-reviewed']).publish, true);
  for (const invalid of [args.slice(0, -2), [...args, '--image', image], [...args, '--image', '../secrets.png'],
    [...args, '--image', 'trace.zip'], [...args, '--image', 'recording.webm'], [...args, '--pr=0'],
    [...args, '--head=abc'], [...args, '--run=../qa-123'], [...args, '--bucket=other']]) {
    assert.throws(() => evidenceOptions(invalid), /^Error: Usage:/);
  }
});

test('rejects run metadata for dirty, stale, untrusted or non-passing evidence', t => {
  const { root, result, writeResult, plan } = fixture(t);
  assert.throws(() => prepareEvidence(evidenceOptions([...args, `--head=${'b'.repeat(40)}`]), root), /supplied PR head/);
  writeResult({ workspace: { ...result.workspace, sourceDirty: true } });
  assert.throws(plan, /clean checkout/);
  writeResult({ inspection: { ...result.inspection, originsTrusted: false } });
  assert.throws(plan, /isolated synthetic/);
  writeResult({ checks: [{ status: 'blocked' }] });
  assert.throws(plan, /passing QA runs/);
});

test('rejects unlisted, missing, non-PNG and symlinked files before publication', t => {
  const { directory, approved, writeResult, plan } = fixture(t);
  writeResult({ screenshots: [] });
  assert.throws(plan, /not listed/);
  writeResult();
  const filename = path.join(approved, image);
  fs.writeFileSync(filename, 'not a PNG');
  assert.throws(plan, /must be a PNG/);
  fs.unlinkSync(filename);
  fs.writeFileSync(path.join(directory, image), png);
  assert.throws(plan, /regular file in approved/);
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(directory, image), filename);
    assert.throws(plan, /regular file in approved/);
  }
});

test('uses the local QA profile to read only the two R2 credentials from Infisical', async t => {
  const { root } = fixture(t);
  const env = { QA_INFISICAL_CLIENT_SECRET: 'private-bootstrap' };
  const profile = path.join(root, '.env.qa.local');
  fs.writeFileSync(profile, 'QA_INFISICAL_CLIENT_ID=publisher\nQA_INFISICAL_PROJECT_ID=melo\nDEMO_SEED_OPERATOR_TOKEN=unrelated\n');
  const calls = [];
  const login = async input => assert.deepEqual(input, { clientId: 'publisher', clientSecret: 'private-bootstrap' });
  const client = { auth: () => ({ universalAuth: { login } }), secrets: () => ({ getSecret: async options => {
    calls.push(options);
    return { secretValue: options.secretName === 'R2_ACCESS_KEY_ID' ? '1'.repeat(32) : '2'.repeat(64) };
  } }) };
  assert.deepEqual(await loadEvidenceCredentials({ root, env, client }), { accessKey: '1'.repeat(32), secretKey: '2'.repeat(64) });
  assert.deepEqual(calls, ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].map(secretName => ({
    projectId: 'melo', environment: 'dev', secretPath: '/qa', includeImports: false, expandSecretReferences: false, secretName,
  })));
  await assert.rejects(loadEvidenceCredentials({ root, env: { INFISICAL_CLIENT_SECRET: 'app-only' }, client }), /QA Infisical identity/);
  const denied = { ...client, secrets: () => ({ getSecret: async () => { throw new Error('private service response'); } }) };
  await assert.rejects(loadEvidenceCredentials({ root, env, client: denied }), { message: 'Could not read the two Infisical secrets in dev /qa. Check the identity and folder permissions.' });
});

test('publishes the selected file and returns Markdown only after exact public PNG verification', async t => {
  const plan = fixture(t).plan();
  const key = `melo/pr-183/${head}/${run}/${image}`;
  const url = `https://files.jstarstudios.com/${key}`;
  const requests = [];
  const pngResponse = bytes => new Response(bytes, { headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) } });
  const dependencies = (status, bytes) => ({
    loadCredentials: async () => ({ accessKey: 'unused', secretKey: 'unused' }),
    put: async item => { assert.equal(item.key, key); return status; },
    request: async (target, options) => { requests.push(target); assert.equal(options.redirect, 'error'); return pngResponse(bytes); },
  });
  for (const status of [200, 412]) {
    const markdown = await publishEvidence(plan, dependencies(status, png));
    assert.ok(markdown.includes('**1/1 checks passed**'));
    assert.ok(markdown.includes(`![admin after](${url})`));
  }
  await assert.rejects(publishEvidence(plan, dependencies(412, Buffer.alloc(png.length))), /Existing objects were not overwritten/);
  await assert.rejects(publishEvidence(plan, dependencies(403, png)), /HTTP 403/);
  assert.deepEqual(requests, [url, url, url]);
});
