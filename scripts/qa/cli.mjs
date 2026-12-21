import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  ROOT, QA_DIR, TARGET, APPS, LOCK_DIR, readJson, readQaConfig, writeJson, parseApps, loadProfile, resolveQaProfilePath, isEntryModule,
  doctor, acquireLease, releaseLease, ownsSupervisor, processCommand, requestSupervisorStop, workspaceRevision, appEnvironment, withLease, evidenceStatus, preservationExpectation, isCleanStoppedState, backendRecoveryFile,
} from './core.mjs';
import { workflowRequirements } from './exploration.mjs';
import { convertWebmToGif, hasFfmpeg } from './media.mjs';
import { generateReport, publishReviewed } from './report.mjs';

const stateFile = path.join(QA_DIR, 'state.json');
const configFile = path.join(QA_DIR, 'config.json');

export function options(args) {
  const values = {};
  for (let index = 0; index < args.length; index++) {
    const key = args[index];
    if (key === '--publish-reviewed') { values.publish = true; continue; }
    if (key === '--allow-synthetic-writes') { values.allowWrites = true; continue; }
    if (key === '--recovery') { values.recovery = true; continue; }
    if (key === '--mobile') { values.mobile = true; continue; }
    if (key === '--dark') { values.dark = true; continue; }
    if (key === '--record' && !values.record) { values.record = true; continue; }
    if (!['--env-file', '--apps', '--run', '--roles', '--role', '--script', '--path', '--paths', '--expect-text'].includes(key) || !args[index + 1] || args[index + 1].startsWith('--') || values[key]) {
      throw new Error('Use the documented QA flags; unsupported, duplicate, or missing values are refused.');
    }
    values[key] = args[++index];
  }
  return values;
}

export function validateOptions(command, opts) {
  const allowedByCommand = {
    doctor: ['--env-file', '--apps'],
    start: ['--env-file', '--apps'],
    stop: [],
    smoke: ['--env-file'],
    layout: ['--env-file'],
    feature: ['--env-file'],
    roles: ['--env-file', '--roles'],
    explore: ['--env-file', '--role', '--script', 'allowWrites'],
    workflow: ['--env-file', '--apps', '--script', 'allowWrites', 'recovery'],
    check: ['--env-file', '--role', '--path', 'mobile', '--expect-text'],
    snapshots: ['--env-file', '--role', '--paths', 'mobile', 'dark', 'record'],
    report: ['--run', 'publish'],
  };
  const allowed = allowedByCommand[command] ?? [];
  if (Object.keys(opts).some(key => !allowed.includes(key))) throw new Error(`Unsupported option for qa:${command}. No option is silently ignored.`);
}

function config(opts) {
  const previous = readQaConfig(configFile);
  const profile = loadProfile(resolveQaProfilePath({ explicitPath: opts['--env-file'], previousProfile: previous.profile }));
  const apps = parseApps(opts['--apps'] ?? previous.apps?.join(',') ?? 'admin');
  return { profile, apps };
}

export function waitForChild(child, signals = process) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signals.off('SIGINT', onInterrupt);
      signals.off('SIGTERM', onTerminate);
      child.off('error', onError);
      child.off('exit', onExit);
    };
    const forward = signal => {
      if (settled || child.exitCode !== null || child.signalCode !== null) return;
      try { child.kill(signal); } catch { /* Exit/teardown callback settles the run. */ }
    };
    const onInterrupt = () => forward('SIGINT');
    const onTerminate = () => forward('SIGTERM');
    const onError = error => { if (!settled) { settled = true; cleanup(); reject(error); } };
    const onExit = code => { if (!settled) { settled = true; cleanup(); resolve(code ?? 1); } };
    signals.on('SIGINT', onInterrupt);
    signals.on('SIGTERM', onTerminate);
    child.once('error', onError);
    child.once('exit', onExit);
  });
}

function ownedState(expectedId = null) {
  if (!fs.existsSync(stateFile)) throw new Error('Run qa:start first.');
  const state = readJson(stateFile);
  if (expectedId && state.id !== expectedId) {
    throw new Error('QA state owner changed; refusing to signal another supervisor.');
  }
  if (state.root !== ROOT || !ownsSupervisor(state, processCommand(state.pid))) {
    throw new Error('Recorded server owner is not running. No unrelated PID will be signalled or server borrowed. Inspect .qa/state.json and its port leases privately.');
  }
  return state;
}

export function hasWorktreeBackendLease(root = ROOT, lockDir = LOCK_DIR) {
  const filename = path.join(lockDir, 'backend-content-poodle-172.json');
  if (!fs.existsSync(filename)) return false;
  try { return readJson(filename).root === root; } catch { return true; }
}

export function resolveServerReuse({ state, root = ROOT, supervisorAlive = false, requiredApps, requestedProfile }) {
  if (!state || isCleanStoppedState(state, root)) return { action: 'auto-start' };
  if (state.root !== root || !supervisorAlive) {
    throw new Error('Recorded server owner is not running. No unrelated PID will be signalled or server borrowed. Inspect .qa/state.json and its port leases privately.');
  }
  if (state.ephemeral) {
    throw new Error('Another QA command auto-started these servers for its own run. Wait for it to finish, or use qa:start for a shared server session.');
  }
  if (state.status !== 'ready') throw new Error('QA servers are not ready.');
  if (requestedProfile && state.profile !== requestedProfile) {
    throw new Error('Running QA servers use a different profile. Run qa:stop before switching --env-file.');
  }
  const missing = requiredApps.filter(app => !state.apps.includes(app));
  if (missing.length) {
    throw new Error(`Running QA servers do not include ${missing.join(', ')}. Run qa:stop and rerun (servers auto-start for needed apps), or start with qa:start --apps ${requiredApps.join(',')}.`);
  }
  return { action: 'reuse' };
}

export async function waitForSupervisorReady({
  id,
  readState = () => readJson(stateFile),
  hasSpawnFailure = () => false,
  isAlive = state => ownsSupervisor(state, processCommand(state.pid)),
  requestStop = state => requestSupervisorStop(state),
  signals = process,
  timeoutMs = 190_000,
  pollMs = 500,
  stopWaitMs = 20_000,
} = {}) {
  let interrupted = false;
  const onSignal = () => { interrupted = true; };
  signals.on('SIGINT', onSignal);
  signals.on('SIGTERM', onSignal);
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (interrupted) break;
      if (hasSpawnFailure()) throw new Error('QA supervisor could not start.');
      const state = readState();
      if (state.id !== id) throw new Error('QA state owner changed.');
      if (state.status === 'ready') return state;
      if (['failed', 'stopped'].includes(state.status)) throw new Error('QA startup failed. Logs are private under .qa/.');
      await new Promise(resolve => setTimeout(resolve, pollMs));
    }
    // Wait briefly if supervisor.mjs just spawned and has not recorded its PID yet.
    const pidWaitDeadline = Date.now() + 2_000;
    let state = readState();
    while (state.id === id && !isAlive(state) && !['failed', 'stopped'].includes(state.status) && Date.now() < pidWaitDeadline) {
      await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, 100)));
      state = readState();
    }
    if (state.id === id && isAlive(state)) {
      requestStop(state);
      const stopDeadline = Date.now() + stopWaitMs;
      while (Date.now() < stopDeadline) {
        const current = readState();
        if (current.id !== id || ['stopped', 'failed'].includes(current.status)) break;
        await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, 200)));
      }
    }
    throw new Error(interrupted
      ? 'QA startup interrupted; owned supervisor was asked to stop.'
      : 'QA startup timed out; owned supervisor was asked to stop.');
  } finally {
    signals.off('SIGINT', onSignal);
    signals.off('SIGTERM', onSignal);
  }
}

async function stopSupervisor({ expectedId = null, checkBackendLease = true } = {}) {
  if (fs.existsSync(stateFile)) {
    const recorded = readJson(stateFile);
    if ((!expectedId || recorded.id === expectedId) && isCleanStoppedState(recorded)) {
      if (!expectedId) console.log('QA servers are already stopped; no ports or leases remain.');
      return;
    }
  }
  const state = ownedState(expectedId);
  if (checkBackendLease && hasWorktreeBackendLease()) {
    throw new Error('A browser run in this worktree holds the backend lease. Let it finish before stopping servers.');
  }
  requestSupervisorStop(state);
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const current = readJson(stateFile);
    if (current.status === 'stopped') { console.log('Owned QA servers stopped; port leases released.'); return; }
    if (current.status === 'failed') throw new Error('Owned QA shutdown failed; inspect .qa/state.json and port leases privately.');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Supervisor did not acknowledge shutdown. No other process was killed.');
}

async function start(opts, { allowRecovery = false, ephemeral = false } = {}) {
  if (fs.existsSync(stateFile)) {
    const state = readJson(stateFile);
    if (['starting', 'ready'].includes(state.status)) throw new Error('This worktree already has an active QA state. Run qa:stop first.');
  }
  const { profile, apps } = config(opts);
  const inspection = await doctor(profile, apps, { allowRecovery });
  const id = `qa-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const leases = [];
  try {
    for (const name of apps) leases.push(acquireLease(`port-${APPS[name].port}`, { id, root: ROOT }));
    writeJson(configFile, { profile: profile.filename, apps });
    writeJson(stateFile, { id, root: ROOT, profile: profile.filename, apps, leases, status: 'starting', ephemeral: Boolean(ephemeral), inspection });
    const log = fs.openSync(path.join(QA_DIR, 'supervisor.log'), 'a', 0o600);
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts/qa/supervisor.mjs'), '--id', id], {
      cwd: ROOT, stdio: ['ignore', log, log], detached: true, windowsHide: true,
    });
    fs.closeSync(log);
    child.unref();
    let spawnFailure;
    child.on('error', error => { spawnFailure = error; });
    const ready = await waitForSupervisorReady({ id, hasSpawnFailure: () => Boolean(spawnFailure) });
    console.log(`QA ready in ${ROOT}`);
    for (const name of apps) console.log(`${name}: http://localhost:${APPS[name].port}`);
    return ready;
  } catch (error) {
    const state = fs.existsSync(stateFile) ? readJson(stateFile) : {};
    // A live supervisor owns cleanup. Never release reservations beneath it.
    if (!ownsSupervisor(state, processCommand(state.pid))) {
      for (const lease of leases) releaseLease(lease, id);
      if (state.id === id) writeJson(stateFile, { ...state, status: 'failed' });
    }
    throw error;
  }
}

export async function finalizePendingGifs(directory, {
  probeFfmpeg = hasFfmpeg,
  convert = convertWebmToGif,
  signals = process,
} = {}) {
  const pendingFile = path.join(directory, 'private-pending-gifs.json');
  if (!fs.existsSync(pendingFile)) return [];
  const pending = readJson(pendingFile);
  const resultPath = path.join(directory, 'result.json');
  const result = fs.existsSync(resultPath) ? readJson(resultPath) : null;
  const controller = new AbortController();
  const onSignal = () => controller.abort();
  signals.on('SIGINT', onSignal);
  signals.on('SIGTERM', onSignal);
  const generated = [];
  try {
    if (Array.isArray(pending) && probeFfmpeg()) {
      for (const { gifName, webmPath } of pending) {
        if (controller.signal.aborted) break;
        if (!/^[a-z0-9-]+\.gif$/.test(gifName ?? '') || !webmPath || !fs.existsSync(webmPath)) continue;
        try {
          await convert(webmPath, path.join(directory, gifName), { signal: controller.signal });
          generated.push(gifName);
        } catch { /* GIF conversion is best-effort; raw private video remains available locally. */ }
      }
    }
    if (result && generated.length) {
      result.gifs = [...new Set([...(result.gifs ?? []), ...generated])];
      writeJson(resultPath, result);
    }
    return generated;
  } finally {
    signals.off('SIGINT', onSignal);
    signals.off('SIGTERM', onSignal);
    fs.rmSync(pendingFile, { force: true });
  }
}

export async function browserRun(mode, opts, {
  signals = process,
  runDoctor = doctor,
  acquireBackend = withLease,
  readConfig = config,
  getExistingState = () => (fs.existsSync(stateFile) ? readJson(stateFile) : null),
  isSupervisorAlive = existing => ownsSupervisor(existing, processCommand(existing.pid)),
  startServers = start,
  stopServers = stopSupervisor,
} = {}) {
  const requirements = workflowRequirements(mode, opts);
  const allowRecovery = mode === 'workflow' && opts.recovery === true;
  const existing = getExistingState();
  const supervisorAlive = existing ? isSupervisorAlive(existing) : false;
  const appSelection = requirements.apps.join(',');
  const { profile } = readConfig({ ...opts, '--apps': appSelection });
  const { action } = resolveServerReuse({ state: existing, supervisorAlive, requiredApps: requirements.apps, requestedProfile: profile.filename });

  let autoStarted = false;
  let state;
  if (action === 'auto-start') {
    console.log(`Auto-starting required QA app(s): ${requirements.apps.join(', ')}`);
    state = await startServers({ '--env-file': profile.filename, '--apps': appSelection }, { allowRecovery, ephemeral: true });
    autoStarted = true;
  } else {
    state = existing;
  }

  let runDirectory = null;
  let interrupted = false;
  const markInterrupted = () => { interrupted = true; };
  signals.on('SIGINT', markInterrupted);
  signals.on('SIGTERM', markInterrupted);
  try {
    const inspection = await runDoctor(profile, state.apps, { requireFreePorts: false, allowRecovery });
    if (interrupted) throw new Error('QA run interrupted before browser launch.');
    const recoveryFile = backendRecoveryFile(TARGET.deployment);
    let recovery;
    const id = `qa-${Date.now()}-${randomUUID().slice(0, 8)}`;
    await acquireBackend('backend-content-poodle-172', { id, root: ROOT, pid: process.pid }, async () => {
      if (interrupted) throw new Error('QA run interrupted before browser launch.');
      // Marker handling is inside the exclusive lease: a concurrent reader must
      // not clear an in-flight workflow's journal before its first activation.
      if (fs.existsSync(recoveryFile)) {
        recovery = readJson(recoveryFile);
        if (recovery.deployment !== TARGET.deployment) throw new Error('Recovery marker belongs to another environment.');
        const verified = JSON.stringify(inspection.backend.activePeriod) === JSON.stringify(recovery.activePeriod) && inspection.backend.baseline.digest === recovery.baselineDigest;
        if (verified) { fs.unlinkSync(recoveryFile); recovery = null; }
        else if (!opts.recovery || mode !== 'workflow') throw new Error('A prior interrupted workflow needs calendar recovery. Restore it through UI, then doctor verifies it, or use an explicit recovery workflow.');
      }
      if (mode === 'workflow') writeJson(recoveryFile, recovery ?? { root: ROOT, deployment: TARGET.deployment, activePeriod: inspection.backend.activePeriod, baselineDigest: inspection.backend.baseline.digest, runId: id });
      const directory = path.join(QA_DIR, 'runs', id);
      runDirectory = directory;
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeJson(path.join(directory, 'request.json'), { id, mode, argv: isEntryModule(process.argv[1], import.meta.url) ? process.argv.slice(2) : undefined, apps: state.apps, deployment: TARGET.deployment, ...requirements, workspace: workspaceRevision(), inspection: inspection.backend, recovery });
      writeJson(path.join(QA_DIR, 'latest-run.json'), { id });
      const child = spawn(process.execPath, [path.join(ROOT, 'scripts/qa/browser-runner.mjs'), directory], {
        cwd: ROOT, stdio: 'inherit', env: { ...appEnvironment(profile),
          QA_ADMIN_PASSWORD: profile.values.E2E_ADMIN_PASSWORD ?? 'Admin123!Pass',
          QA_TEACHER_PASSWORD: profile.values.E2E_TEACHER_PASSWORD ?? 'Teacher123!Pass',
          QA_PARENT_PASSWORD: profile.values.E2E_PORTAL_PASSWORD ?? 'Portal123!Pass',
        },
      });
      let force;
      const limit = setTimeout(() => {
        try { child.kill('SIGTERM'); } catch { /* Exit callback releases the lease. */ }
        force = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* Already exited. */ } }, 10_000);
      }, (mode === 'workflow' ? 30 : 15) * 60_000);
      let code;
      try { code = await waitForChild(child); }
      finally { clearTimeout(limit); clearTimeout(force); }
      if (!fs.existsSync(path.join(directory, 'result.json'))) writeJson(path.join(directory, 'result.json'), {
        ...readJson(path.join(directory, 'request.json')), status: 'blocked', scope: 'Runner did not finish; feature criteria were not verified.',
        checks: [{ name: 'Browser runner completion', status: 'blocked', note: 'Process exit or time limit prevented completion. Inspect any ambiguous writes before retrying.' }], screenshots: [], gifs: [],
      });
      if (mode === 'workflow') {
        const result = readJson(path.join(directory, 'result.json'));
        try {
          const after = await doctor(profile, state.apps, { requireFreePorts: false, allowRecovery: true });
          const preserved = after.backend.baseline.digest === inspection.backend.baseline.digest;
          const expected = preservationExpectation(inspection.backend, recovery);
          const restored = JSON.stringify(after.backend.activePeriod) === JSON.stringify(expected.activePeriod) && after.backend.baseline.digest === expected.baselineDigest;
          result.checks.push({ name: 'original cohort scores, reports, pupils and classes preserved', status: preserved ? 'passed' : 'failed' });
          result.checks.push({ name: 'original active session and term restored', status: restored ? 'passed' : 'failed' });
          result.inspectionAfter = after.backend;
          if (!preserved || !restored) writeJson(recoveryFile, recovery ?? { root: ROOT, deployment: TARGET.deployment, activePeriod: expected.activePeriod, baselineDigest: expected.baselineDigest, runId: id });
          else if (fs.existsSync(recoveryFile)) fs.unlinkSync(recoveryFile);
        } catch {
          writeJson(recoveryFile, recovery ?? { root: ROOT, deployment: TARGET.deployment, activePeriod: inspection.backend.activePeriod, baselineDigest: inspection.backend.baseline.digest, runId: id });
          result.checks.push({ name: 'post-workflow preservation inspection', status: 'blocked', note: 'Readonly inspection did not complete; no preservation or restoration claim.' });
        }
        result.status = evidenceStatus(result.checks);
        if (result.status !== 'passed') process.exitCode = 1;
        writeJson(path.join(directory, 'result.json'), result);
      }
      process.exitCode = process.exitCode || code;
    });
    // Convert post-auth recordings outside the backend lease and after preservation checks.
    if (runDirectory && !interrupted) await finalizePendingGifs(runDirectory);
    if (runDirectory) {
      generateReport(runDirectory);
      console.log(`Private report: ${path.join(runDirectory, 'index.html')}`);
      console.log(`Run: ${path.basename(runDirectory)}. Review the captures, then pnpm qa:evidence --publish posts them to this branch's PR.`);
    }
  } finally {
    signals.off('SIGINT', markInterrupted);
    signals.off('SIGTERM', markInterrupted);
    if (autoStarted) {
      try { await stopServers({ expectedId: state.id, checkBackendLease: false }); } catch (stopError) {
        console.error(`Auto-stop failed: ${stopError.message}`);
        process.exitCode = process.exitCode || 1;
      }
    }
  }
}

export async function main(command, opts) {
  validateOptions(command, opts);
  if (command === 'doctor') {
    const { profile, apps } = config(opts);
    let requireFreePorts = true;
    if (fs.existsSync(stateFile) && ['starting', 'ready', 'stopping'].includes(readJson(stateFile).status)) {
      const state = ownedState();
      if (state.status !== 'ready' || state.profile !== profile.filename || apps.some(app => !state.apps.includes(app))) throw new Error('Doctor selection does not match this ready, owned QA environment.');
      requireFreePorts = false;
      for (const app of apps) {
        const response = await fetch(`http://localhost:${APPS[app].port}${APPS[app].readiness}`, { redirect: 'manual', signal: AbortSignal.timeout(5_000) });
        if (response.status !== 200) throw new Error(`${app} owned server is not ready.`);
      }
    }
    const result = await doctor(profile, apps, { requireFreePorts });
    writeJson(configFile, { profile: profile.filename, apps });
    writeJson(path.join(QA_DIR, 'doctor.json'), result);
    console.log(JSON.stringify(result, null, 2));
  } else if (command === 'start') {
    await start(opts);
    console.log('Use qa:stop to stop only these owned servers.');
  } else if (command === 'stop') await stopSupervisor();
  else if (['smoke', 'feature', 'layout', 'roles', 'explore', 'workflow', 'check', 'snapshots'].includes(command)) await browserRun(command, opts);
  else if (command === 'report') {
    const id = opts['--run'] ?? readJson(path.join(QA_DIR, 'latest-run.json')).id;
    if (!/^qa-[a-z0-9-]+$/.test(id)) throw new Error('Invalid run ID.');
    const directory = path.join(QA_DIR, 'runs', id);
    const result = generateReport(directory);
    console.log(`Status: ${result.status}; local report: ${path.join(directory, 'index.html')}`);
    if (opts.publish) console.log(publishReviewed(directory));
  } else throw new Error('Use doctor, start, stop, smoke, layout, feature, roles, check, snapshots, explore, workflow, or report.');
}

if (isEntryModule(process.argv[1], import.meta.url)) {
  Promise.resolve().then(() => main(process.argv[2], options(process.argv.slice(3)))).catch(error => {
    // Only local safety errors are emitted; remote service errors are sanitized in core.
    console.error(error.message);
    process.exitCode = 1;
  });
}
