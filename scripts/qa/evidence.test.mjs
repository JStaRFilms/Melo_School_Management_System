import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TARGET } from './core.mjs';
import { COMMENT_MARKER, ensureCurrentRun, evidenceOptions, resolveTarget, loadEvidenceCredentials, prepareEvidence, publishAndComment, publishEvidence, renderEvidenceMarkdown, resolveRepoSlug, upsertPrComment, verifyPullRequestTarget } from './evidence.mjs';

const run = 'qa-123-abcd';
const head = 'a'.repeat(40);
const image = 'admin-after.png';
const gif = 'admin.gif';
const args = ['--run', run, '--pr', '183', '--head', head, '--image', image];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64');
const gifBytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-evidence-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, '.qa', 'runs', run);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, image), png);
  fs.writeFileSync(path.join(directory, gif), gifBytes);
  const result = {
    id: run, deployment: TARGET.deployment, status: 'passed',
    inspection: { deployment: TARGET.deployment, school: 'Demo Academy', originsTrusted: true },
    workspace: { checkoutRevision: head, sourceDirty: false }, checks: [{ status: 'passed' }],
    screenshots: [image], gifs: [gif],
  };
  const writeResult = (overrides = {}) => fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify({ ...result, ...overrides }));
  writeResult();
  return { root, directory, result, writeResult, plan: (overrideArgs = args) => prepareEvidence(evidenceOptions(overrideArgs), root) };
}

test('validates optional run, PR, head and media flags; defaults to a local plan', () => {
  assert.deepEqual(evidenceOptions([]), { run: undefined, pr: undefined, head: undefined, names: [], gifs: [], publish: false });
  assert.deepEqual(evidenceOptions(args), { run, pr: '183', head, names: [image], gifs: [], publish: false });
  assert.deepEqual(evidenceOptions(['--run', run, '--pr', '183', '--head', head, '--gif', gif, '--publish', '--repo', 'JStaRFilms/Melo']), {
    run, pr: '183', head, names: [], gifs: [gif], publish: true, repo: 'JStaRFilms/Melo',
  });
  for (const invalid of [
    [...args, '--image', image], [...args, '--image', '../secrets.png'],
    [...args, '--image', 'trace.zip'], [...args, '--image', 'recording.webm'], [...args, '--gif', 'bad.png'],
    [...args, '--comment'], [...args, '--publish', '--repo', 'bad repo'],
    [...args, '--pr=0'], [...args, '--head=abc'], [...args, '--run=../qa-123'], [...args, '--bucket=other'],
  ]) {
    assert.throws(() => evidenceOptions(invalid), /^Error: Usage:/);
  }
});

test('rejects run metadata for dirty, stale, untrusted or non-passing evidence', t => {
  const { root, result, writeResult, plan } = fixture(t);
  assert.throws(() => prepareEvidence(evidenceOptions([...args, `--head=${'b'.repeat(40)}`]), root), /PR head/);
  writeResult({ workspace: { ...result.workspace, sourceDirty: true } });
  assert.throws(plan, /clean checkout/);
  writeResult({ inspection: { ...result.inspection, originsTrusted: false } });
  assert.throws(plan, /isolated synthetic/);
  writeResult({ checks: [{ status: 'blocked' }] });
  assert.throws(plan, /status disagrees/);
  writeResult();
  const all = plan(args.slice(0, -2));
  assert.deepEqual(all.media.map(item => item.name), [gif, image]);
  writeResult({ screenshots: [], gifs: [] });
  assert.throws(() => plan(args.slice(0, -2)), /passing run needs at least one/);
});

test('defaults to the latest run and the current branch PR head', t => {
  const { root } = fixture(t);
  fs.writeFileSync(path.join(root, '.qa', 'latest-run.json'), JSON.stringify({ id: run }));
  const calls = [];
  const exec = (cmd, cliArgs) => { calls.push([cmd, ...cliArgs].join(' ')); return JSON.stringify({ number: 183, headRefOid: head }); };
  assert.deepEqual(resolveTarget({}, { root, exec }), { run, pr: '183', head });
  assert.deepEqual(calls, ['gh pr view --json number,headRefOid']);
  assert.deepEqual(resolveTarget({ run, pr: '9' }, { root, exec }), { run, pr: '9', head });
  assert.equal(calls.at(-1), 'gh pr view 9 --json number,headRefOid');
  assert.throws(() => resolveTarget({}, { root, exec: () => { throw new Error('no pull requests found'); } }), /Push and open one/);
  fs.rmSync(path.join(root, '.qa', 'latest-run.json'));
  assert.throws(() => resolveTarget({}, { root, exec }), /No QA run found/);
});

test('reports a failed run without images, lists unpassed checks, and marks the melo-qa check as failing', async t => {
  const { writeResult, plan } = fixture(t);
  writeResult({ status: 'failed', screenshots: [], gifs: [], checks: [{ name: 'admin signs in', status: 'passed' }, { name: 'billing\nsaves', status: 'failed' }, { name: 'reload', status: 'blocked' }] });
  const failed = plan(args.slice(0, -2));
  assert.equal(failed.status, 'failed');
  const markdown = await publishEvidence(failed, { loadCredentials: async () => { throw new Error('no upload expected'); } });
  assert.ok(markdown.includes('### Evidence: QA FAILED'));
  assert.ok(markdown.includes('**1 of 3 checks failed**'));
  assert.ok(markdown.includes('- **failed** billing saves'));
  assert.ok(markdown.includes('- **blocked** reload'));
  assert.ok(!markdown.includes('admin signs in'));

  const statuses = [];
  await publishAndComment(failed, {
    repo: 'JStaRFilms/Melo',
    publish: async () => markdown,
    exec: (cmd, cliArgs) => {
      if (cliArgs[1] === 'repos/JStaRFilms/Melo/pulls/183') return JSON.stringify({ number: 183, head: { sha: head } });
      if (cliArgs.includes('--slurp')) return '[[]]';
      if (cliArgs.includes(`repos/JStaRFilms/Melo/statuses/${head}`)) { statuses.push(cliArgs); return '{}'; }
      return JSON.stringify({ html_url: 'https://github.com/JStaRFilms/Melo/pull/183#issuecomment-5' });
    },
  });
  assert.equal(statuses.length, 1);
  for (const field of ['state=failure', 'context=melo-qa', 'description=Browser QA: 1 of 3 checks failed', 'target_url=https://github.com/JStaRFilms/Melo/pull/183#issuecomment-5']) {
    assert.ok(statuses[0].includes(field), field);
  }
});

test('reruns a run made before the last commit, but only on a clean checkout of the PR head', t => {
  const { root, writeResult } = fixture(t);
  const target = { run, pr: '183', head };
  const git = ({ at = head, dirty = '' } = {}) => (cmd, cliArgs) => (cliArgs[0] === 'rev-parse' ? `${at}\n` : dirty);
  const noRerun = () => assert.fail('a current run must not be rerun');
  assert.deepEqual(ensureCurrentRun(target, { root, exec: git(), rerun: noRerun }), target);

  writeResult({ argv: ['snapshots', '--role', 'admin', '--paths', '/admin'], workspace: { checkoutRevision: 'b'.repeat(40), sourceDirty: true } });
  assert.throws(() => ensureCurrentRun(target, { root, exec: git({ dirty: ' M a.ts' }), rerun: noRerun }), /Commit and push/);
  assert.throws(() => ensureCurrentRun(target, { root, exec: git({ at: 'c'.repeat(40) }), rerun: noRerun }), /Commit and push/);
  let rerunArgs;
  const rerun = argv => { rerunArgs = argv; fs.writeFileSync(path.join(root, '.qa', 'latest-run.json'), JSON.stringify({ id: 'qa-456-new' })); };
  assert.deepEqual(ensureCurrentRun(target, { root, exec: git(), rerun }), { ...target, run: 'qa-456-new' });
  assert.deepEqual(rerunArgs, ['snapshots', '--role', 'admin', '--paths', '/admin']);
  writeResult({ workspace: { checkoutRevision: 'b'.repeat(40), sourceDirty: false } });
  assert.throws(() => ensureCurrentRun(target, { root, exec: git(), rerun: noRerun }), /no recorded command/);
});

test('rejects unlisted, missing, invalid magic-header, and symlinked PNG/GIF files before publication', t => {
  const { root, directory, writeResult, plan } = fixture(t);
  writeResult({ screenshots: [], gifs: [] });
  assert.throws(plan, /not listed/);
  assert.throws(() => plan(['--run', run, '--pr', '183', '--head', head, '--gif', gif]), /not listed/);
  writeResult();
  const filename = path.join(directory, image);
  fs.writeFileSync(filename, 'not a PNG');
  assert.throws(plan, /must be a PNG/);
  fs.writeFileSync(path.join(directory, gif), 'not a GIF');
  assert.throws(() => plan(['--run', run, '--pr', '183', '--head', head, '--gif', gif]), /must be a GIF/);
  fs.unlinkSync(filename);
  assert.throws(plan, /regular file in the run folder/);
  if (process.platform !== 'win32') {
    fs.writeFileSync(path.join(root, image), png);
    fs.symlinkSync(path.join(root, image), filename);
    assert.throws(plan, /regular file in the run folder/);
  }
});

test('uses the local QA profile to read only the two R2 credentials from Infisical', async t => {
  const { root } = fixture(t);
  const configHome = path.join(root, 'config');
  const env = { XDG_CONFIG_HOME: configHome, QA_INFISICAL_CLIENT_SECRET: 'private-bootstrap' };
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
  const isolated = { XDG_CONFIG_HOME: configHome, INFISICAL_CLIENT_SECRET: 'app-only' };
  await assert.rejects(loadEvidenceCredentials({ root, env: isolated, client }), /QA Infisical identity/);
  fs.unlinkSync(profile);
  const config = path.join(configHome, 'melo');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'qa-infisical.env'), 'QA_INFISICAL_CLIENT_ID=publisher\nQA_INFISICAL_PROJECT_ID=melo\nQA_INFISICAL_CLIENT_SECRET=private-bootstrap\n');
  assert.deepEqual(await loadEvidenceCredentials({ root, env: isolated, client }), { accessKey: '1'.repeat(32), secretKey: '2'.repeat(64) });
  const denied = { ...client, secrets: () => ({ getSecret: async () => { throw new Error('private service response'); } }) };
  await assert.rejects(loadEvidenceCredentials({ root, env, client: denied }), { message: 'Could not read the two Infisical secrets in dev /qa. Check the identity and folder permissions.' });
});

test('publishes reviewed PNGs and GIFs and returns Markdown only after exact public verification', async t => {
  const plan = fixture(t).plan([...args, '--gif', gif]);
  const gifUrl = `https://files.jstarstudios.com/melo/pr-183/${head}/${run}/${gif}`;
  const pngUrl = `https://files.jstarstudios.com/melo/pr-183/${head}/${run}/${image}`;
  const requests = [];
  const responseFor = (bytes, type) => new Response(bytes, { headers: { 'Content-Type': type, 'Content-Length': String(bytes.length) } });
  const dependencies = (status, mismatch = false) => ({
    loadCredentials: async () => ({ accessKey: 'unused', secretKey: 'unused' }),
    put: async item => { assert.ok(item.key.startsWith(`melo/pr-183/${head}/${run}/`)); return status; },
    request: async (target, options) => {
      requests.push(target);
      assert.equal(options.redirect, 'error');
      const isGif = target.endsWith('.gif');
      const bytes = isGif ? gifBytes : png;
      return responseFor(mismatch ? Buffer.alloc(bytes.length) : bytes, isGif ? 'image/gif' : 'image/png');
    },
  });
  for (const status of [200, 412]) {
    const markdown = await publishEvidence(plan, dependencies(status));
    assert.ok(markdown.includes(COMMENT_MARKER));
    assert.ok(markdown.includes('**1/1 checks passed**'));
    assert.ok(markdown.includes('#### Flow recordings (GIFs)'));
    assert.ok(markdown.includes(`![admin](${gifUrl})`));
    assert.ok(markdown.includes(`![admin after](${pngUrl})`));
  }
  await assert.rejects(publishEvidence(plan, dependencies(412, true)), /Existing objects were not overwritten/);
  await assert.rejects(publishEvidence(plan, dependencies(403)), /HTTP 403/);
  assert.deepEqual(requests, [gifUrl, pngUrl, gifUrl, pngUrl, gifUrl]);
});

test('renders collapsible screenshot gallery above 3 images, handles multi-page slurped comments, and verifies PR head before uploading', async t => {
  const markdown = renderEvidenceMarkdown({
    head, run, checks: 4, gifs: [{ name: 'admin.gif', url: 'https://files.jstarstudios.com/a.gif' }],
    images: ['a.png', 'b.png', 'c.png', 'd.png'].map(name => ({ name, url: `https://files.jstarstudios.com/${name}` })),
  });
  assert.ok(markdown.includes('<details>'));
  assert.ok(markdown.includes('Screenshots</strong> (4)'));

  assert.equal(resolveRepoSlug({ exec: () => 'git@github.com:JStaRFilms/Melo_School_Management_System.git\n' }), 'JStaRFilms/Melo_School_Management_System');

  const calls = [];
  const created = upsertPrComment({
    repoSlug: 'JStaRFilms/Melo', pr: '183', body: markdown,
    exec: (cmd, cliArgs) => {
      calls.push([cmd, cliArgs]);
      if (cliArgs.includes('--slurp')) return '[[], []]';
      return JSON.stringify({ html_url: 'https://github.com/JStaRFilms/Melo/pull/183#issuecomment-1' });
    },
  });
  assert.equal(created.action, 'created');
  assert.ok(calls[0][1].includes('--paginate') && calls[0][1].includes('--slurp'));
  assert.ok(calls[1][1].includes('POST'));

  const updatedCalls = [];
  const updated = upsertPrComment({
    repoSlug: 'JStaRFilms/Melo', pr: '183', body: markdown,
    exec: (cmd, cliArgs) => {
      updatedCalls.push([cmd, cliArgs]);
      if (cliArgs.includes('--slurp')) {
        return JSON.stringify([[{ id: 1, body: 'unrelated page 1' }], [{ id: 77, body: `${COMMENT_MARKER}\nold page 2` }]]);
      }
      return JSON.stringify({ html_url: 'https://github.com/JStaRFilms/Melo/pull/183#issuecomment-77' });
    },
  });
  assert.equal(updated.action, 'updated');
  assert.ok(updatedCalls[1][1].includes('PATCH'));
  assert.ok(updatedCalls[1][1].includes('repos/JStaRFilms/Melo/issues/comments/77'));

  assert.throws(
    () => verifyPullRequestTarget({ repoSlug: 'JStaRFilms/Melo', pr: '183', head, exec: () => { throw new Error('HTTP 404'); } }),
    /not an issue/,
  );
  assert.throws(
    () => verifyPullRequestTarget({ repoSlug: 'JStaRFilms/Melo', pr: '183', head, exec: () => JSON.stringify({ number: 183, head: { sha: 'b'.repeat(40) } }) }),
    /No files were uploaded/,
  );

  const plan = fixture(t).plan();
  let uploadCalled = false;
  await assert.rejects(
    publishAndComment(plan, {
      repo: 'JStaRFilms/Melo',
      exec: () => JSON.stringify({ number: 183, head: { sha: 'c'.repeat(40) } }),
      publish: async () => { uploadCalled = true; return markdown; },
    }),
    /No files were uploaded/,
  );
  assert.equal(uploadCalled, false);

  const order = [];
  const commentResult = await publishAndComment(plan, {
    repo: 'JStaRFilms/Melo',
    exec: (cmd, cliArgs) => {
      if (cliArgs[1] === 'repos/JStaRFilms/Melo/pulls/183') {
        order.push('verify-pr');
        return JSON.stringify({ number: 183, head: { sha: head } });
      }
      if (cliArgs.includes('--slurp')) { order.push('list-comments'); return '[[]]'; }
      if (cliArgs.includes(`repos/JStaRFilms/Melo/statuses/${head}`)) { order.push(cliArgs.includes('state=success') ? 'status-success' : 'status-other'); return '{}'; }
      order.push('post-comment');
      return JSON.stringify({ html_url: 'https://github.com/JStaRFilms/Melo/pull/183#issuecomment-99' });
    },
    publish: async () => { order.push('upload'); return markdown; },
  });
  assert.equal(commentResult.action, 'created');
  assert.deepEqual(order, ['verify-pr', 'upload', 'list-comments', 'post-comment', 'status-success']);
});
