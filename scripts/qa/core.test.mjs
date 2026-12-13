import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import {
  TARGET, ROOT, parseEnv, assertTarget, parseApps, assertAppTargets, resolveQaProfilePath, portAvailable, isEntryModule, resolvePnpmCommand, supervisorStopFile, requestSupervisorStop,
  acquireLease, releaseLease, withLease, ownsSupervisor, appEnvironment, escapeHtml, evidenceStatus, isBackendContractBlocker, preservationExpectation, validateQaInspection, validateRecoveryState, isCleanStoppedState, backendRecoveryFile,
} from './core.mjs';
import { options, validateOptions, waitForChild, resolveServerReuse, waitForSupervisorReady, hasWorktreeBackendLease, finalizePendingGifs, browserRun } from './cli.mjs';
import { reportHtml, publishReviewed } from './report.mjs';
import { createRunnerLifecycle } from './browser-runner.mjs';

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'melo-qa-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}
function profile() {
  return {
    CONVEX_DEPLOYMENT: TARGET.deployment, DEMO_SEED_EXPECTED_CLOUD_URL: TARGET.cloudUrl,
    DEMO_SEED_OPERATOR_TOKEN: 'private-test-token', DEMO_SEED_DEPLOYMENT_IDENTITY: 'private-test-identity',
    DEMO_SEED_DEPLOYMENT_ENV: 'development',
  };
}

test('profile parsing preserves quoted hashes and strips CLI target comments', () => {
  assert.deepEqual(parseEnv('CONVEX_DEPLOYMENT=dev:content-poodle-172 # team details\nTOKEN="a#b=c" # private\nexport URL=hello\nIGNORED\n'), {
    CONVEX_DEPLOYMENT: TARGET.deployment, TOKEN: 'a#b=c', URL: 'hello',
  });
  assert.throws(() => parseEnv('TOKEN="unterminated'), /Invalid quoted/);
  assert.throws(() => parseEnv('TOKEN="value" garbage'), /Invalid quoted/);
});
test('profile discovery respects all six priorities and refuses missing explicit selectors', t => {
  const base = temporary(t);
  const root = path.join(base, 'worktree');
  const homedir = path.join(base, 'home');
  const main = path.join(base, 'main');
  const gitCommonDir = path.relative(root, path.join(main, '.git'));
  const paths = [path.join(root, 'flag.env'), path.join(root, 'shell.env'), path.join(root, 'remembered.env'),
    path.join(root, '.env.qa.local'), path.join(main, '.env.qa.local'), path.join(homedir, '.config/melo/qa.env.local')];
  for (const filename of paths) {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, '');
  }
  const opts = { explicitPath: 'flag.env', env: { QA_ENV_FILE: 'shell.env' }, previousProfile: 'remembered.env', root, homedir, gitCommonDir };
  for (const [index, filename] of paths.entries()) {
    assert.equal(resolveQaProfilePath(opts), fs.realpathSync(filename));
    fs.unlinkSync(filename);
    if (index === 0) {
      assert.throws(() => resolveQaProfilePath(opts), /--env-file does not name an existing QA profile/);
      delete opts.explicitPath;
    } else if (index === 1) {
      assert.throws(() => resolveQaProfilePath(opts), /QA_ENV_FILE does not name an existing QA profile/);
      delete opts.env.QA_ENV_FILE;
    }
  }
  assert.throws(() => resolveQaProfilePath(opts), /pnpm setup:qa.*~\/\.config\/melo\/qa\.env\.local.*--env-file/);
  const xdg = path.join(base, 'xdg');
  const machine = path.join(xdg, 'melo/qa.env.local');
  fs.mkdirSync(path.dirname(machine), { recursive: true });
  fs.writeFileSync(machine, '');
  assert.equal(resolveQaProfilePath({ ...opts, env: { XDG_CONFIG_HOME: xdg } }), fs.realpathSync(machine));
  assert.throws(() => resolveQaProfilePath({ ...opts, env: { XDG_CONFIG_HOME: xdg, QA_ENV_FILE: '' } }), /QA_ENV_FILE/);
});
test('profile discovery reads Git common directory from a linked worktree', t => {
  const base = temporary(t);
  const main = path.join(base, 'main');
  const root = path.join(base, 'linked');
  const git = (...args) => execFileSync('git', args, { cwd: base, stdio: 'pipe' });
  git('init', main);
  git('-C', main, '-c', 'user.name=QA Test', '-c', 'user.email=qa@example.test', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'fixture');
  git('-C', main, 'worktree', 'add', '--detach', root);
  const filename = path.join(main, '.env.qa.local');
  fs.writeFileSync(filename, '');
  assert.equal(resolveQaProfilePath({ root, env: {}, homedir: base }), fs.realpathSync(filename));
});
test('only the approved development target is accepted, never production or normal dev', () => {
  assert.doesNotThrow(() => assertTarget(profile(), 'profile', true));
  for (const deployment of ['prod:content-poodle-172', 'dev:scrupulous-chinchilla-25', 'preview:branch', '']) {
    assert.throws(() => assertTarget({ ...profile(), CONVEX_DEPLOYMENT: deployment }, 'profile', true), /does not match/);
  }
  for (const key of ['CONVEX_URL', 'NEXT_PUBLIC_CONVEX_URL', 'NEXT_PUBLIC_CONVEX_SITE_URL']) {
    assert.throws(() => assertTarget({ ...profile(), [key]: 'https://unapproved.convex.cloud' }, 'profile', true), /does not match/);
  }
});
test('operator gate is necessary for inspection but errors never reveal its value', () => {
  const values = { ...profile(), DEMO_SEED_DEPLOYMENT_ENV: 'production' };
  assert.throws(() => assertTarget(values, 'profile', true), error => !error.message.includes(values.DEMO_SEED_OPERATOR_TOKEN));
  assert.throws(() => assertTarget({}, 'profile', true), /required/);
});
test('app selection refuses unattested apps, duplicates, and extra arguments', () => {
  assert.deepEqual(parseApps('admin,teacher,portal'), ['admin', 'teacher', 'portal']);
  for (const value of ['admin,admin', 'platform', '', 'admin,', '__proto__']) assert.throws(() => parseApps(value));
  assert.deepEqual(options(['--apps', 'admin', '--publish-reviewed']), { '--apps': 'admin', publish: true });
  assert.deepEqual(options(['--role', 'admin', '--path', '/admin/dashboard', '--mobile']), { '--role': 'admin', '--path': '/admin/dashboard', mobile: true });
  for (const value of [['--reset'], ['--run-trusted-module'], ['--apps'], ['--apps', '--run'], ['--apps', 'admin', '--apps', 'teacher']]) assert.throws(() => options(value));
  assert.throws(() => validateOptions('smoke', { '--apps': 'admin' }), /Unsupported/);
  assert.doesNotThrow(() => validateOptions('smoke', { '--env-file': '.env.qa.local' }));
  assert.throws(() => validateOptions('start', { publish: true }), /Unsupported/);
  assert.doesNotThrow(() => validateOptions('report', { publish: true }));
});
test('server reuse auto-starts when stopped, reuses matching ready servers, and refuses mismatches', () => {
  assert.deepEqual(resolveServerReuse({ state: null, requiredApps: ['admin'] }), { action: 'auto-start' });
  assert.deepEqual(resolveServerReuse({ state: { root: ROOT, status: 'stopped', leases: [] }, requiredApps: ['admin'] }), { action: 'auto-start' });
  assert.deepEqual(resolveServerReuse({
    state: { root: ROOT, status: 'ready', apps: ['admin', 'teacher'], profile: '/p/.env.qa.local' },
    supervisorAlive: true, requiredApps: ['admin'], requestedProfile: '/p/.env.qa.local',
  }), { action: 'reuse' });
  assert.throws(() => resolveServerReuse({
    state: { root: ROOT, status: 'ready', apps: ['admin'], profile: '/p/.env.qa.local' },
    supervisorAlive: true, requiredApps: ['portal'],
  }), /do not include portal/);
  assert.throws(() => resolveServerReuse({
    state: { root: ROOT, status: 'ready', apps: ['admin'], profile: '/p/.env.qa.local' },
    supervisorAlive: true, requiredApps: ['admin'], requestedProfile: '/p/other.env',
  }), /different profile/);
  assert.throws(() => resolveServerReuse({
    state: { root: ROOT, status: 'ready', apps: ['admin'] },
    supervisorAlive: false, requiredApps: ['admin'],
  }), /not running/);
  assert.throws(() => resolveServerReuse({
    state: { root: ROOT, status: 'ready', apps: ['admin'], profile: '/p/.env.qa.local', ephemeral: true },
    supervisorAlive: true, requiredApps: ['admin'], requestedProfile: '/p/.env.qa.local',
  }), /auto-started these servers/);
  assert.deepEqual(resolveServerReuse({
    state: { root: ROOT, status: 'stopped', leases: [], ephemeral: true },
    requiredApps: ['admin'],
  }), { action: 'auto-start' });
});
test('interrupting browserRun during preflight stops before acquiring the backend lease and stops auto-started servers', async () => {
  const signals = new EventEmitter();
  let leaseAcquired = false;
  const stopped = [];
  await assert.rejects(
    browserRun('check', { '--role': 'admin', '--path': '/admin/dashboard' }, {
      signals,
      getExistingState: () => null,
      startServers: async (_opts, startOpts) => {
        assert.equal(startOpts.ephemeral, true);
        return { id: 'qa-auto-1', root: ROOT, profile: '.env.qa.local', apps: ['admin'], status: 'ready', ephemeral: true };
      },
      readConfig: () => ({ profile: { filename: '/tmp/.env.qa.local', values: profile() } }),
      runDoctor: async () => {
        signals.emit('SIGINT');
        return { backend: { activePeriod: { session: 'S', term: 'T' }, baseline: { digest: 'a'.repeat(64) } } };
      },
      acquireBackend: async () => { leaseAcquired = true; },
      stopServers: async args => { stopped.push(args); },
    }),
    /interrupted before browser launch/,
  );
  assert.equal(leaseAcquired, false);
  assert.deepEqual(stopped, [{ expectedId: 'qa-auto-1', checkBackendLease: false }]);
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});
test('interrupting supervisor startup stops the exact spawned supervisor and releases signal listeners', async () => {
  const signals = new EventEmitter();
  let status = 'starting';
  const stoppedIds = [];
  const pending = waitForSupervisorReady({
    id: 'qa-start-1',
    readState: () => ({ id: 'qa-start-1', pid: 9999, status }),
    isAlive: () => status === 'starting',
    requestStop: state => { stoppedIds.push(state.id); status = 'stopped'; },
    signals,
    pollMs: 10,
    timeoutMs: 5_000,
    stopWaitMs: 1_000,
  });
  setTimeout(() => signals.emit('SIGINT'), 15);
  await assert.rejects(pending, /startup interrupted/);
  assert.deepEqual(stoppedIds, ['qa-start-1']);
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});
test('backend lease check only blocks the owning worktree, and pending GIFs finalize outside the browser run', async t => {
  const lockDir = temporary(t);
  assert.equal(hasWorktreeBackendLease('/worktree-a', lockDir), false);
  fs.writeFileSync(path.join(lockDir, 'backend-content-poodle-172.json'), JSON.stringify({ id: 'qa-1', root: '/worktree-b' }));
  assert.equal(hasWorktreeBackendLease('/worktree-a', lockDir), false);
  assert.equal(hasWorktreeBackendLease('/worktree-b', lockDir), true);

  const runDir = temporary(t);
  assert.deepEqual(await finalizePendingGifs(runDir, {
    probeFfmpeg: () => assert.fail('No recording should skip the ffmpeg probe'),
    convert: () => assert.fail('No recording should skip GIF conversion'),
  }), []);
  const webm = path.join(runDir, 'video.webm');
  fs.writeFileSync(webm, 'fake-webm');
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({ id: 'qa-gif', gifs: [] }));
  fs.writeFileSync(path.join(runDir, 'private-pending-gifs.json'), JSON.stringify([{ gifName: 'admin.gif', webmPath: webm }]));
  const converted = [];
  const generated = await finalizePendingGifs(runDir, {
    probeFfmpeg: () => true,
    convert: async (src, dst) => { converted.push([src, dst]); fs.writeFileSync(dst, 'GIF89a'); return { gifPath: dst, bytes: 6 }; },
  });
  assert.deepEqual(generated, ['admin.gif']);
  assert.equal(converted.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(runDir, 'result.json'), 'utf8')).gifs, ['admin.gif']);
  assert.equal(fs.existsSync(path.join(runDir, 'private-pending-gifs.json')), false);
});
test('root and app target mismatches are refused instead of overwritten', t => {
  const root = temporary(t);
  fs.mkdirSync(path.join(root, 'apps/admin'), { recursive: true });
  assert.doesNotThrow(() => assertAppTargets(['admin'], root));
  fs.writeFileSync(path.join(root, 'apps/admin/.env.local'), 'NEXT_PUBLIC_CONVEX_URL=https://scrupulous-chinchilla-25.eu-west-1.convex.cloud');
  assert.throws(() => assertAppTargets(['admin'], root), /does not match/);
});
test('occupied ports are detected without killing a process', async t => {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '::', resolve));
  t.after(() => server.close());
  assert.equal(await portAvailable(server.address().port), false);
});
test('interrupting the QA parent forwards a signal and waits for the child exit', async () => {
  const signals = new EventEmitter();
  const child = new EventEmitter();
  child.exitCode = null; child.signalCode = null;
  const seen = [];
  child.kill = signal => { seen.push(signal); child.signalCode = signal; queueMicrotask(() => child.emit('exit', null, signal)); return true; };
  const pending = waitForChild(child, signals);
  assert.equal(signals.listenerCount('SIGINT'), 1);
  signals.emit('SIGINT');
  assert.equal(await pending, 1);
  assert.deepEqual(seen, ['SIGINT']);
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});
test('leases are exclusive and can only be released by their owner', t => {
  const directory = temporary(t);
  const filename = acquireLease('port-3102', { id: 'qa-first' }, directory);
  assert.throws(() => acquireLease('port-3102', { id: 'qa-second' }, directory), /already reserved/);
  assert.throws(() => releaseLease(filename, 'qa-second'), /another run/);
  assert.equal(fs.existsSync(filename), true);
  releaseLease(filename, 'qa-first');
  assert.equal(fs.existsSync(filename), false);
  assert.throws(() => acquireLease('../escape', { id: 'qa-first' }, directory), /Invalid/);
});
test('setup or metadata failures release the backend lease', async t => {
  const directory = temporary(t);
  await assert.rejects(withLease('backend-test', { id: 'qa-setup' }, async () => { throw new Error('Directory or revision setup failed'); }, directory), /setup failed/);
  assert.deepEqual(fs.readdirSync(directory), []);
  assert.equal(await withLease('backend-test', { id: 'qa-success' }, async () => 42, directory), 42);
  assert.deepEqual(fs.readdirSync(directory), []);
});
test('only a terminal same-worktree owner with no recorded leases is idempotently stopped', t => {
  const directory = temporary(t);
  const lease = path.join(directory, 'port.json');
  const stopped = { root: ROOT, status: 'stopped', leases: [lease] };
  assert.equal(isCleanStoppedState(stopped), true);
  assert.equal(isCleanStoppedState({ ...stopped, status: 'failed' }), true);
  assert.equal(isCleanStoppedState({ ...stopped, root: '/different-worktree' }), false);
  fs.writeFileSync(lease, '{}');
  assert.equal(isCleanStoppedState(stopped), false);
  assert.equal(isCleanStoppedState({ ...stopped, status: 'failed' }), false);
  assert.equal(isCleanStoppedState({ ...stopped, leases: undefined }), false);
  assert.equal(isCleanStoppedState({ ...stopped, status: 'ready' }), false);
});
test('supervisor ownership requires exact script and run token', () => {
  const state = { id: 'qa-first', pid: 1234 };
  const command = `node ${path.join(ROOT, 'scripts/qa/supervisor.mjs')} --id qa-first`;
  assert.equal(ownsSupervisor(state, command), true);
  assert.equal(ownsSupervisor(state, `${command}-other`), false);
  assert.equal(ownsSupervisor(state, 'node unrelated-app.mjs'), false);
  assert.equal(ownsSupervisor({ ...state, pid: 1 }, command), false);
});
test('operator profile secrets are not inherited by frontend apps', () => {
  const env = appEnvironment({ values: profile() });
  assert.equal(env.NEXT_PUBLIC_CONVEX_URL, TARGET.cloudUrl);
  assert.equal(env.NEXT_PUBLIC_CONVEX_SITE_URL, TARGET.siteUrl);
  assert.equal(env.DEMO_SEED_OPERATOR_TOKEN, undefined);
  assert.equal(env.DEMO_SEED_DEPLOYMENT_IDENTITY, undefined);
  assert.equal(env.CONVEX_DEPLOY_KEY, undefined);
  assert.equal(env.CONVEX_SELF_HOSTED_ADMIN_KEY, undefined);
  assert.match(env.NODE_OPTIONS, /--max-old-space-size=1536/);
});
test('preservation target comes only from fresh inspection or a matching recovery record', () => {
  const inspection = { baseline: { digest: 'a'.repeat(64) }, activePeriod: { session: 'Original session', term: 'Original term' } };
  assert.deepEqual(preservationExpectation(inspection, null).activePeriod, inspection.activePeriod);
  const recovery = { root: ROOT, deployment: TARGET.deployment, baselineDigest: inspection.baseline.digest, activePeriod: { session: 'Recorded before interruption', term: 'Recorded active term' } };
  assert.deepEqual(preservationExpectation(inspection, recovery).activePeriod, recovery.activePeriod);
  assert.throws(() => preservationExpectation(inspection, { ...recovery, baselineDigest: 'b'.repeat(64) }), /does not match/);
  assert.throws(() => preservationExpectation(inspection, { ...recovery, deployment: 'dev:scrupulous-chinchilla-25' }), /does not match/);
  assert.throws(() => preservationExpectation({ ...inspection, activePeriod: { session: null, term: null } }, null), /pre-write/);
});
test('recovery marker blocks a changed calendar and is bound to deployment and cohort across worktrees', () => {
  const backend = { baseline: { digest: 'a'.repeat(64) }, activePeriod: { session: 'QA fixture', term: 'Fixture term' } };
  const marker = { root: ROOT, deployment: TARGET.deployment, baselineDigest: backend.baseline.digest, activePeriod: { session: 'Original', term: 'Third Term' } };
  assert.throws(() => validateRecoveryState(marker, backend), /Interrupted QA changed/);
  assert.equal(validateRecoveryState(marker, backend, { allowRecovery: true }).target.session, 'Original');
  assert.equal(validateRecoveryState({ ...marker, root: '/wrong' }, backend, { allowRecovery: true }).target.session, 'Original');
  assert.throws(() => validateRecoveryState({ ...marker, baselineDigest: 'b'.repeat(64) }, backend, { allowRecovery: true }), /does not match/);
  assert.throws(() => validateRecoveryState({ ...marker, deployment: 'dev:scrupulous-chinchilla-25' }, backend, { allowRecovery: true }), /does not match/);
});
test('cross-worktree recovery: second worktree recognizes interrupted calendar on shared target lease directory', t => {
  const sharedLockDir = temporary(t);
  const worktreeA = path.join(temporary(t), 'worktree-a');
  const worktreeB = path.join(temporary(t), 'worktree-b');
  fs.mkdirSync(worktreeA, { recursive: true });
  fs.mkdirSync(worktreeB, { recursive: true });

  const targetDeployment = 'dev:content-poodle-172';
  const sharedRecoveryFile = backendRecoveryFile(targetDeployment, sharedLockDir);
  assert.equal(fs.existsSync(sharedRecoveryFile), false);

  const baselineDigest = 'c'.repeat(64);
  const originalActive = { session: 'Session 2025/2026', term: 'First Term' };
  const changedActive = { session: 'QA Shifted Session', term: 'QA Shifted Term' };

  const recoveryMarker = {
    root: worktreeA,
    deployment: targetDeployment,
    activePeriod: originalActive,
    baselineDigest,
    runId: 'qa-run-worktree-a',
  };
  fs.writeFileSync(sharedRecoveryFile, JSON.stringify(recoveryMarker), 'utf8');
  assert.equal(fs.existsSync(sharedRecoveryFile), true);

  const backendStateAtB = {
    baseline: { digest: baselineDigest },
    activePeriod: changedActive,
  };
  const markerReadByB = JSON.parse(fs.readFileSync(sharedRecoveryFile, 'utf8'));

  assert.throws(() => validateRecoveryState(markerReadByB, backendStateAtB), /Interrupted QA changed the active school calendar/);

  const recoveryResult = validateRecoveryState(markerReadByB, backendStateAtB, { allowRecovery: true });
  assert.equal(recoveryResult.restored, false);
  assert.deepEqual(recoveryResult.target, originalActive);

  const restoredBackendAtB = {
    baseline: { digest: baselineDigest },
    activePeriod: originalActive,
  };
  const verifiedResult = validateRecoveryState(markerReadByB, restoredBackendAtB, { allowRecovery: true });
  assert.equal(verifiedResult.restored, true);
});
test('duplicate signals and runner finalization share cleanup without removing listeners early', async () => {
  const signals = new EventEmitter();
  let finishCalls = 0;
  let exitCalledWith = null;
  let recoveryWritten;
  let releaseFinish;
  const cleanup = new Promise(resolve => { releaseFinish = resolve; });
  const lifecycle = createRunnerLifecycle({
    request: {
      mode: 'workflow', deployment: TARGET.deployment, id: 'qa-signal-test',
      inspection: { activePeriod: { session: 'S', term: 'T' }, baseline: { digest: 'd'.repeat(64) } },
    },
    harness: { record() {}, blockPending() {}, finish() { finishCalls++; return cleanup; } },
    signals,
    writeRecovery: (file, data) => { recoveryWritten = { file, data }; },
    exit: code => { exitCalledWith = code; },
  });

  signals.emit('SIGINT');
  assert.equal(lifecycle.interrupted, true);
  assert.equal(recoveryWritten.file, backendRecoveryFile(TARGET.deployment));
  assert.equal(recoveryWritten.data.activePeriod.session, 'S');
  // The runner's finally reaches finish while interruption cleanup is pending.
  const completion = lifecycle.finish();
  assert.equal(lifecycle.finish(), completion);
  await Promise.resolve();
  assert.equal(finishCalls, 1);
  assert.equal(signals.listenerCount('SIGINT'), 1);
  assert.equal(signals.emit('SIGINT'), true);
  assert.equal(exitCalledWith, null);
  releaseFinish();
  await completion;
  assert.equal(finishCalls, 1);
  assert.equal(exitCalledWith, 1);
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});
test('signals during normal asynchronous teardown use the same cleanup and stay handled', async () => {
  const signals = new EventEmitter();
  let finishCalls = 0;
  let exitCalledWith = null;
  let releaseFinish;
  const cleanup = new Promise(resolve => { releaseFinish = resolve; });
  const lifecycle = createRunnerLifecycle({
    request: { mode: 'roles' }, signals,
    harness: { record() {}, blockPending() {}, finish() { finishCalls++; return cleanup; } },
    exit: code => { exitCalledWith = code; },
  });
  const completion = lifecycle.finish();
  await Promise.resolve();
  assert.equal(signals.emit('SIGTERM'), true);
  assert.equal(signals.emit('SIGINT'), true);
  assert.equal(lifecycle.interrupted, true);
  assert.equal(lifecycle.finish(), completion);
  assert.equal(finishCalls, 1);
  assert.equal(exitCalledWith, null);
  releaseFinish();
  await completion;
  // The interruption waiter joined after this test's waiter.
  await Promise.resolve();
  assert.equal(exitCalledWith, 1);
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});
test('excessive signals trigger immediate exit emergency hatch', async () => {
  const signals = new EventEmitter();
  const exitCalls = [];
  let releaseFinish;
  const cleanup = new Promise(resolve => { releaseFinish = resolve; });
  const lifecycle = createRunnerLifecycle({
    request: { mode: 'workflow', deployment: TARGET.deployment, id: 'qa-signal-test' },
    harness: { record() {}, blockPending() {}, finish: () => cleanup },
    signals, writeRecovery() {}, exit: code => { exitCalls.push(code); },
  });
  signals.emit('SIGINT');
  signals.emit('SIGINT');
  assert.deepEqual(exitCalls, []);
  signals.emit('SIGINT');
  assert.deepEqual(exitCalls, [1]);
  releaseFinish();
  await lifecycle.finish();
});
test('skipped, blocked, and empty checks cannot become a passing report', () => {
  assert.equal(evidenceStatus([]), 'blocked');
  assert.equal(evidenceStatus([{ status: 'passed' }, { status: 'skipped' }]), 'blocked');
  assert.equal(evidenceStatus([{ status: 'failed' }, { status: 'blocked' }]), 'failed');
  assert.equal(evidenceStatus([{ status: 'passed' }]), 'passed');
  assert.throws(() => evidenceStatus([{ status: 'unknown' }]));
});
test('known deployed template validator drift is a blocker, not a hidden pass', () => {
  assert.equal(isBackendContractBlocker(['ArgumentValidationError: Object contains extra field `formatHint`']), true);
  assert.equal(isBackendContractBlocker(['User is unauthorized']), false);
  assert.equal(isBackendContractBlocker(['ArgumentValidationError: missing required field']), false);
});
test('ordinary QA accepts attested additions without accepting reset readiness as authority', () => {
  const result = { cloudUrl: TARGET.cloudUrl, schoolName: 'Demo Academy', qaReady: true, originsTrusted: true, baselineStudents: 36, baselineClasses: 3, baselineDigest: 'a'.repeat(64), counts: { students: 37, classes: 4, studentInvoices: 36, assessmentRecords: 757 }, activeSession: 'QA-RC-TEST', activeTerm: 'QA-RC-TEST', retainedQaClaims: 1 };
  assert.equal(validateQaInspection(result).counts.students, 37);
  assert.throws(() => validateQaInspection({ ...result, qaReady: undefined, ready: true }), /QA identity/);
  assert.throws(() => validateQaInspection({ ...result, baselineStudents: 35 }), /QA identity/);
  assert.throws(() => validateQaInspection({ ...result, cloudUrl: 'https://scrupulous-chinchilla-25.eu-west-1.convex.cloud' }), /QA identity/);
});
test('HTML report escapes content, refuses unsafe names, and publishReviewed avoids hardcoded hostnames', t => {
  const run = { id: 'qa-test', mode: 'feature', status: 'blocked', deployment: TARGET.deployment, scope: '<script>alert(1)</script>', checks: [{ name: '<img onerror=oops>', status: 'blocked' }], screenshots: ['desktop.png'], gifs: ['admin.gif'] };
  const html = reportHtml(run);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<img onerror=oops>'));
  assert.ok(html.includes('1 blocked'));
  assert.ok(html.includes('admin.gif'));
  assert.throws(() => reportHtml({ ...run, screenshots: ['../secret.png'] }), /Unsafe/);
  assert.throws(() => reportHtml({ ...run, gifs: ['../secret.gif'] }), /Unsafe/);
  assert.throws(() => reportHtml({ ...run, status: 'unknown' }), /Invalid/);
  assert.throws(() => reportHtml({ ...run, status: 'passed' }), /disagrees/);
  assert.equal(escapeHtml('"&<>'), '&quot;&amp;&lt;&gt;');

  const fakeHome = temporary(t);
  const runDir = path.join(ROOT, '.qa', 'runs', `qa-publish-test-${process.pid}-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });
  t.after(() => fs.rmSync(runDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(runDir, 'desktop.png'), 'png');
  fs.writeFileSync(path.join(runDir, 'admin.gif'), 'gif');
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({
    id: path.basename(runDir), mode: 'check', status: 'passed', deployment: TARGET.deployment,
    scope: 'Test', checks: [{ name: 'ok', status: 'passed' }], screenshots: ['desktop.png'], gifs: ['admin.gif'],
  }));
  const localOut = publishReviewed(runDir, { env: { HOME: fakeHome } });
  assert.ok(localOut.endsWith('index.html'));
  assert.ok(!localOut.includes('macbook-air-2'));
  assert.equal(fs.existsSync(path.join(path.dirname(localOut), 'admin.gif')), true);

  const runDir2 = path.join(ROOT, '.qa', 'runs', `qa-publish-url-${process.pid}-${Date.now()}`);
  fs.mkdirSync(runDir2, { recursive: true });
  t.after(() => fs.rmSync(runDir2, { recursive: true, force: true }));
  fs.writeFileSync(path.join(runDir2, 'result.json'), JSON.stringify({
    id: path.basename(runDir2), mode: 'check', status: 'passed', deployment: TARGET.deployment,
    scope: 'Test', checks: [{ name: 'ok', status: 'passed' }], screenshots: [], gifs: [],
  }));
  const badUrlHome = temporary(t);
  for (const badUrl of [
    'http://insecure.local',
    'https://workstation.tail.ts.net/melo-agent-qa?token=1',
    'https://workstation.tail.ts.net/melo-agent-qa?',
    'https://workstation.tail.ts.net/melo-agent-qa#section',
    'https://workstation.tail.ts.net/melo-agent-qa#',
    'https://user:pass@workstation.tail.ts.net/melo-agent-qa',
  ]) {
    assert.throws(
      () => publishReviewed(runDir2, { env: { HOME: badUrlHome, QA_TAILSCALE_BASE_URL: badUrl } }),
      /https:\/\//,
    );
  }
  // Invalid QA_TAILSCALE_BASE_URL must fail before copying files so a corrected retry succeeds.
  assert.equal(fs.existsSync(path.join(badUrlHome, 'tailscale-share', 'melo-agent-qa', path.basename(runDir2))), false);
  assert.equal(
    publishReviewed(runDir2, { env: { HOME: badUrlHome, QA_TAILSCALE_BASE_URL: 'https://workstation.tail.ts.net:3420/melo-agent-qa/' } }),
    `https://workstation.tail.ts.net:3420/melo-agent-qa/${path.basename(runDir2)}/index.html`,
  );
});
test('entry detection normalizes Windows and POSIX module paths', () => {
  assert.equal(
    isEntryModule('C:\\Worktree\\scripts\\qa\\cli.mjs', 'file:///C:/Worktree/scripts/qa/cli.mjs', { platform: 'win32', realpathSync: value => value }),
    true,
  );
  assert.equal(
    isEntryModule('c:\\worktree\\scripts\\qa\\cli.mjs', 'file:///C:/Worktree/scripts/qa/cli.mjs', { platform: 'win32', realpathSync: value => value }),
    true,
  );
  assert.equal(
    isEntryModule('C:\\Worktree\\scripts\\qa\\other.mjs', 'file:///C:/Worktree/scripts/qa/cli.mjs', { platform: 'win32', realpathSync: value => value }),
    false,
  );
  assert.equal(
    isEntryModule('/repo/scripts/qa/cli.mjs', 'file:///repo/scripts/qa/cli.mjs', { platform: 'darwin', realpathSync: value => value }),
    true,
  );
  assert.equal(isEntryModule(undefined, 'file:///repo/scripts/qa/cli.mjs', { platform: 'darwin' }), false);
});
test('pnpm resolution avoids shell interpolation across Unix and Windows installs', () => {
  assert.deepEqual(resolvePnpmCommand(['--version'], { platform: 'linux' }), { command: 'pnpm', args: ['--version'] });

  const files = new Map([
    ['C:\\pnpm\\pnpm.CMD', '@SETLOCAL\r\nnode "%~dp0\\.tools\\pnpm\\10.33.2\\node_modules\\pnpm\\bin\\pnpm.cjs" %*\r\n'],
    ['C:\\pnpm\\.tools\\pnpm\\10.33.2\\node_modules\\pnpm\\bin\\pnpm.cjs', '// pnpm'],
    ['C:\\corepack\\pnpm.cmd', '@node "%~dp0\\node_modules\\corepack\\dist\\corepack.js" pnpm %*\r\n'],
    ['C:\\corepack\\node_modules\\corepack\\dist\\corepack.js', '// corepack'],
    ['C:\\bin\\pnpm.exe', 'MZ'],
    ['C:\\raw\\pnpm.cmd', '@echo custom\r\n'],
  ]);
  const existsSync = candidate => files.has(candidate);
  const readFileSync = candidate => files.get(candidate);

  assert.deepEqual(
    resolvePnpmCommand(['--version'], {
      platform: 'win32',
      execPath: 'C:\\node\\node.exe',
      env: { npm_execpath: 'C:\\pnpm\\.tools\\pnpm\\10.33.2\\node_modules\\pnpm\\bin\\pnpm.cjs' },
      existsSync,
      readFileSync,
    }),
    { command: 'C:\\node\\node.exe', args: ['C:\\pnpm\\.tools\\pnpm\\10.33.2\\node_modules\\pnpm\\bin\\pnpm.cjs', '--version'] },
  );
  assert.deepEqual(
    resolvePnpmCommand(['--version'], {
      platform: 'win32',
      execPath: 'C:\\node\\node.exe',
      env: { PATH: 'C:\\pnpm' },
      existsSync,
      readFileSync,
    }),
    { command: 'C:\\node\\node.exe', args: ['C:\\pnpm\\.tools\\pnpm\\10.33.2\\node_modules\\pnpm\\bin\\pnpm.cjs', '--version'] },
  );
  assert.deepEqual(
    resolvePnpmCommand(['--version'], {
      platform: 'win32',
      execPath: 'C:\\node\\node.exe',
      env: { PATH: 'C:\\corepack' },
      existsSync,
      readFileSync,
    }),
    { command: 'C:\\node\\node.exe', args: ['C:\\corepack\\node_modules\\corepack\\dist\\corepack.js', 'pnpm', '--version'] },
  );
  assert.deepEqual(
    resolvePnpmCommand(['--version'], {
      platform: 'win32',
      execPath: 'C:\\node\\node.exe',
      env: { PATH: 'C:\\bin' },
      existsSync,
      readFileSync,
    }),
    { command: 'C:\\bin\\pnpm.exe', args: ['--version'] },
  );
  assert.equal(
    resolvePnpmCommand(['--version'], {
      platform: 'win32',
      execPath: 'C:\\node\\node.exe',
      env: { PATH: 'C:\\raw', ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
      existsSync,
      readFileSync,
    }),
    null,
  );
  assert.equal(
    resolvePnpmCommand(['--version'], {
      platform: 'win32',
      execPath: 'C:\\node\\node.exe',
      env: { PATH: 'C:\\missing' },
      existsSync,
      readFileSync,
    }),
    null,
  );
});
test('occupied IPv4 loopback ports are detected without killing a process', async t => {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  assert.equal(await portAvailable(server.address().port), false);
});
test('Windows supervisor ownership and stop signaling stay scoped to the exact run token', t => {
  const state = { id: 'qa-win-1', pid: 4321 };
  const root = 'C:\\Worktree\\Melo';
  assert.equal(
    ownsSupervisor(state, '"c:\\program files\\nodejs\\node.exe" "c:\\worktree\\melo\\scripts\\qa\\supervisor.mjs" --id "qa-win-1"', { platform: 'win32', root }),
    true,
  );
  assert.equal(
    ownsSupervisor(state, '"c:\\program files\\nodejs\\node.exe" "c:\\worktree\\melo\\scripts\\qa\\supervisor.mjs" --id qa-win-2', { platform: 'win32', root }),
    false,
  );
  const qaDir = temporary(t);
  requestSupervisorStop(state, { platform: 'win32', qaDir });
  assert.equal(fs.existsSync(supervisorStopFile(state.id, qaDir)), true);
});
test('invoking cli.mjs directly runs doctor and surfaces startup errors instead of exiting silently', t => {
  const missing = path.join(temporary(t), 'missing.env');
  assert.throws(
    () => execFileSync(process.execPath, ['--', path.join(ROOT, 'scripts/qa/cli.mjs'), 'doctor', '--env-file', missing, '--apps', 'admin'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'pipe',
    }),
    error => error.status === 1 && /--env-file does not name an existing QA profile/.test(String(error.stderr)),
  );
});
