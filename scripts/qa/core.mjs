import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const QA_DIR = path.join(ROOT, '.qa');
export const TARGET = Object.freeze({
  deployment: 'dev:content-poodle-172',
  cloudUrl: 'https://content-poodle-172.eu-west-1.convex.cloud',
  siteUrl: 'https://content-poodle-172.eu-west-1.convex.site',
});
export const APPS = Object.freeze({
  admin: { port: 3102, readiness: '/sign-in' },
  teacher: { port: 3101, readiness: '/sign-in' },
  portal: { port: 3103, readiness: '/sign-in' },
});
export const LOCK_DIR = path.join(os.tmpdir(), `melo-agent-qa-${process.getuid?.() ?? 'user'}`);
export function backendRecoveryFile(deployment = TARGET.deployment, directory = LOCK_DIR) {
  const safeDeployment = String(deployment).replace(/[^a-z0-9_-]/gi, '_');
  return path.join(directory, `recovery-${safeDeployment}.json`);
}
const targetKeys = {
  CONVEX_DEPLOYMENT: TARGET.deployment,
  CONVEX_URL: TARGET.cloudUrl,
  NEXT_PUBLIC_CONVEX_URL: TARGET.cloudUrl,
  DEMO_SEED_EXPECTED_CLOUD_URL: TARGET.cloudUrl,
  CONVEX_SITE_URL: TARGET.siteUrl,
  NEXT_PUBLIC_CONVEX_SITE_URL: TARGET.siteUrl,
};

export function parseEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    let value = match[2];
    if (/^["']/.test(value)) {
      const end = value.indexOf(value[0], 1);
      if (end < 0 || !/^\s*(?:#.*)?$/.test(value.slice(end + 1))) throw new Error(`Invalid quoted value for ${match[1]}`);
      value = value.slice(1, end);
    } else value = value.replace(/\s+#.*$/, '').trim();
    values[match[1]] = value;
  }
  return values;
}

export function assertTarget(values, source, required = false) {
  for (const [key, expected] of Object.entries(targetKeys)) {
    if (values[key] !== undefined && values[key] !== expected) throw new Error(`${source}: ${key} does not match the approved test deployment.`);
  }
  if (required) {
    for (const key of ['CONVEX_DEPLOYMENT', 'DEMO_SEED_EXPECTED_CLOUD_URL']) {
      if (values[key] !== targetKeys[key]) throw new Error(`${source}: ${key} is required.`);
    }
    for (const key of ['DEMO_SEED_OPERATOR_TOKEN', 'DEMO_SEED_DEPLOYMENT_IDENTITY']) {
      if (!values[key]?.trim()) throw new Error(`${source}: ${key} is required for inspection.`);
    }
    if (values.DEMO_SEED_DEPLOYMENT_ENV !== 'development') throw new Error(`${source}: development operator gate is required.`);
  }
}

export function parseApps(value = 'admin') {
  const names = value.split(',');
  if (!names.length || names.some(name => !Object.hasOwn(APPS, name)) || new Set(names).size !== names.length) {
    throw new Error('Choose distinct apps from admin,teacher,portal. Other app origins have not been attested yet.');
  }
  return names;
}

export function readJson(filename) { return JSON.parse(fs.readFileSync(filename, 'utf8')); }
export function readQaConfig(filename = path.join(QA_DIR, 'config.json')) {
  try { return fs.existsSync(filename) ? readJson(filename) : {}; }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error('Invalid .qa/config.json.');
    throw error;
  }
}
// A supervisor records `failed` after it has already released its leases and exited, so both
// terminal states mean the same thing to `qa:stop`: nothing of ours is still running.
const CLEAN_STOP_STATUSES = new Set(['stopped', 'failed']);
export function isCleanStoppedState(state, root = ROOT) {
  return state?.root === root && CLEAN_STOP_STATUSES.has(state.status) && Array.isArray(state.leases) && state.leases.every(filename => !fs.existsSync(filename));
}
export function writeJson(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const temporary = `${filename}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, filename);
}

export function machineQaProfilePath(env = process.env, homedir = os.homedir()) {
  return path.join(env.XDG_CONFIG_HOME || path.join(homedir, '.config'), 'melo', 'qa.env.local');
}

export const QA_PROFILE_SETUP = 'Run pnpm setup:qa (default cache: ~/.config/melo/qa.env.local), use pnpm setup:qa --from <checkout-or-env-file> offline, or pass --env-file <path>.';

export function resolveQaProfilePath({ explicitPath, env = process.env, previousProfile, root = ROOT, homedir, gitCommonDir } = {}) {
  const file = value => {
    if (typeof value !== 'string' || !value) return null;
    const filename = path.resolve(root, value);
    try {
      return fs.statSync(filename).isFile() ? fs.realpathSync(filename) : null;
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
      throw error;
    }
  };
  for (const [source, value] of [['--env-file', explicitPath], ['QA_ENV_FILE', env.QA_ENV_FILE]]) {
    if (value === undefined) continue;
    const filename = file(value);
    if (!filename) throw new Error(`${source} does not name an existing QA profile file. ${QA_PROFILE_SETUP}`);
    return filename;
  }
  const local = file(previousProfile) ?? file('.env.qa.local');
  if (local) return local;

  if (gitCommonDir === undefined) {
    try {
      gitCommonDir = execFileSync('git', ['rev-parse', '--git-common-dir'], {
        cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
      }).trim();
    } catch { /* A checkout without Git metadata can still use the machine profile. */ }
  }
  if (gitCommonDir) {
    const primary = path.dirname(path.resolve(root, gitCommonDir));
    const shared = primary === path.resolve(root) ? null : file(path.join(primary, '.env.qa.local'));
    if (shared) return shared;
  }
  const machine = file(machineQaProfilePath(env, homedir));
  if (machine) return machine;
  throw new Error(`No QA profile found. ${QA_PROFILE_SETUP}`);
}

export function loadProfile(filename) {
  const absolute = fs.realpathSync(path.resolve(ROOT, filename));
  const values = parseEnv(fs.readFileSync(absolute, 'utf8'));
  assertTarget(values, 'QA profile', true);
  assertTarget(process.env, 'Shell');
  return { filename: absolute, values };
}

export function assertAppTargets(apps, root = ROOT) {
  for (const directory of [root, ...apps.map(app => path.join(root, 'apps', app))]) {
    for (const name of ['.env', '.env.development', '.env.local', '.env.development.local']) {
      const filename = path.join(directory, name);
      if (fs.existsSync(filename)) assertTarget(parseEnv(fs.readFileSync(filename, 'utf8')), `${path.relative(root, filename)}`);
    }
  }
}

export function isEntryModule(argv1, moduleUrl, {
  platform = process.platform,
  realpathSync = fs.realpathSync,
} = {}) {
  if (!argv1) return false;
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const modulePath = fileURLToPath(moduleUrl, { windows: platform === 'win32' });
  const normalize = value => {
    const resolved = pathApi.resolve(value);
    let canonical = resolved;
    try { canonical = realpathSync(resolved); } catch { /* Non-existent or synthetic test path. */ }
    return platform === 'win32' ? canonical.toLowerCase() : canonical;
  };
  return normalize(argv1) === normalize(modulePath);
}

function unwrapWindowsCmdJsTarget(shimPath, directory, { existsSync = fs.existsSync, readFileSync = fs.readFileSync } = {}) {
  let text;
  try { text = readFileSync(shimPath, 'utf8'); }
  catch { return null; }
  const matches = [...text.matchAll(/["']?%(?:~dp0|dp0%)\\?([^"'\r\n]+?\.(?:c?js|mjs))["']?/gi)];
  for (const match of matches) {
    const resolved = path.win32.resolve(directory, match[1]);
    if (!existsSync(resolved)) continue;
    const base = path.win32.basename(resolved).toLowerCase();
    if (base === 'corepack.js' || base === 'corepack.cjs') {
      return { script: resolved, prefixArgs: ['pnpm'] };
    }
    if (base === 'pnpm.cjs' || base === 'pnpm.mjs' || base === 'pnpm.js') {
      return { script: resolved, prefixArgs: [] };
    }
  }
  return null;
}

export function resolvePnpmCommand(args = [], {
  platform = process.platform,
  env = process.env,
  execPath = process.execPath,
  existsSync = fs.existsSync,
  readFileSync = fs.readFileSync,
} = {}) {
  if (platform !== 'win32') return { command: 'pnpm', args: [...args] };
  const npmExecPath = env.npm_execpath;
  if (npmExecPath && existsSync(npmExecPath)) {
    const lower = path.win32.basename(npmExecPath).toLowerCase();
    if (lower === 'pnpm.cjs' || lower === 'pnpm.mjs' || lower === 'pnpm.js') {
      return { command: execPath, args: [npmExecPath, ...args] };
    }
    if (lower === 'pnpm.exe') return { command: npmExecPath, args: [...args] };
  }
  const rawPath = env.PATH ?? env.Path ?? '';
  const directories = rawPath.split(';').map(entry => entry.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  for (const directory of directories) {
    const exe = path.win32.join(directory, 'pnpm.exe');
    if (existsSync(exe)) return { command: exe, args: [...args] };
    for (const name of ['pnpm.cmd', 'pnpm.CMD']) {
      const shim = path.win32.join(directory, name);
      if (!existsSync(shim)) continue;
      const unwrapped = unwrapWindowsCmdJsTarget(shim, directory, { existsSync, readFileSync });
      if (unwrapped) return { command: execPath, args: [unwrapped.script, ...unwrapped.prefixArgs, ...args] };
    }
  }
  return null;
}

function canBindHost(port, host) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', error => {
      if (host === '::' && ['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(error.code)) resolve(true);
      else resolve(false);
    });
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

export async function portAvailable(port) {
  // Check both IPv6 and IPv4 loopback: Windows enables IPV6_V6ONLY by default,
  // so an IPv6 wildcard bind alone misses a Next.js server bound to 127.0.0.1.
  return await canBindHost(port, '::') && await canBindHost(port, '127.0.0.1');
}

export function acquireLease(name, owner, directory = LOCK_DIR) {
  if (!/^[a-z0-9-]+$/.test(name) || !/^[a-z0-9-]+$/.test(owner.id)) throw new Error('Invalid lease identifier.');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const filename = path.join(directory, `${name}.json`);
  try { fs.writeFileSync(filename, JSON.stringify(owner), { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error(`QA lease ${name} is already reserved. Run qa:stop in its owning worktree; leases are never stolen automatically.`);
    throw error;
  }
  return filename;
}

export async function withLease(name, owner, action, directory = LOCK_DIR) {
  const filename = acquireLease(name, owner, directory);
  try { return await action(); }
  finally { releaseLease(filename, owner.id); }
}

export function releaseLease(filename, id) {
  if (!fs.existsSync(filename)) return;
  if (readJson(filename).id !== id) throw new Error('Lease belongs to another run; refusing removal.');
  fs.unlinkSync(filename);
}

export function ownsSupervisor(state, command, { platform = process.platform, root = ROOT } = {}) {
  const normalizedCommand = command.replaceAll('\\', '/').trim();
  const normalizedScript = path.join(root, 'scripts/qa/supervisor.mjs').replaceAll('\\', '/');
  const haystack = platform === 'win32' ? normalizedCommand.toLowerCase() : normalizedCommand;
  const needle = platform === 'win32' ? normalizedScript.toLowerCase() : normalizedScript;
  return Number.isInteger(state.pid) && state.pid > 1 && /^[a-z0-9-]+$/.test(state.id) &&
    haystack.includes(needle) &&
    (normalizedCommand.endsWith(` --id ${state.id}`) || normalizedCommand.endsWith(` --id "${state.id}"`));
}
export function processCommand(pid, { platform = process.platform } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return '';
  try {
    if (platform === 'win32') {
      return execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; (Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}").CommandLine`],
        { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim();
    }
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim();
  } catch { return ''; }
}

export function supervisorStopFile(id, qaDir = QA_DIR) {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid supervisor run ID.');
  return path.join(qaDir, `stop-${id}.signal`);
}

export function requestSupervisorStop(state, { platform = process.platform, qaDir = QA_DIR } = {}) {
  if (platform === 'win32') {
    const filename = supervisorStopFile(state.id, qaDir);
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    fs.writeFileSync(filename, `${state.id}\n`, { mode: 0o600 });
    return;
  }
  process.kill(state.pid, 'SIGTERM');
}

export function appEnvironment(profile) {
  const runtimeKeys = [
    'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TMP', 'TEMP',
    'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'CI', 'NO_COLOR', 'PNPM_HOME',
    'SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'WINDIR', 'USERPROFILE',
    'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH',
    'NUMBER_OF_PROCESSORS', 'OS', 'PROCESSOR_ARCHITECTURE',
  ];
  const env = Object.fromEntries(runtimeKeys.filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
  const frontendTargets = Object.fromEntries(Object.entries(targetKeys).filter(([key]) => !key.startsWith('DEMO_SEED_')));
  Object.assign(env, frontendTargets, {
    TRUSTED_ORIGINS: Object.values(APPS).map(app => `http://localhost:${app.port}`).join(','),
    NODE_OPTIONS: '--max-old-space-size=1536 --no-network-family-autoselection --dns-result-order=ipv4first',
  });
  // Secrets from the operator profile are deliberately not passed to Next.js.
  void profile;
  return env;
}

export async function inspectBackend(values) {
  const { ConvexHttpClient } = await import('convex/browser');
  const { makeFunctionReference } = await import('convex/server');
  const client = new ConvexHttpClient(TARGET.cloudUrl, { logger: false });
  let result;
  try {
    result = await Promise.race([
      client.action(makeFunctionReference('functions/academic/qaInspection:inspectQaEnvironment'), {
        operatorToken: values.DEMO_SEED_OPERATOR_TOKEN,
        targetIdentity: values.DEMO_SEED_DEPLOYMENT_IDENTITY,
      }),
      new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('Inspection timeout')), 60_000); timer.unref(); }),
    ]);
  } catch { throw new Error('Read-only backend inspection failed. No seed/reset was invoked. Check the operator profile and server configuration privately.'); }
  return validateQaInspection(result);
}

export function validateQaInspection(result) {
  if (result.cloudUrl !== TARGET.cloudUrl || result.schoolName !== 'Demo Academy' || result.qaReady !== true ||
      result.originsTrusted !== true || result.baselineStudents !== 36 || result.baselineClasses !== 3 || !/^[a-f0-9]{64}$/.test(result.baselineDigest ?? '')) {
    throw new Error('QA identity, original cohort, or trusted origins failed inspection. This is not reset readiness; no seed/reset was invoked.');
  }
  const counts = result.counts;
  if (!counts || ['students', 'classes', 'studentInvoices', 'assessmentRecords'].some(name => !Number.isInteger(counts[name]) || counts[name] < 1) || counts.students < 36 || counts.classes < 3) throw new Error('Required QA fixtures are missing; no automatic repair.');
  return { deployment: TARGET.deployment, school: 'Demo Academy', originsTrusted: true, counts,
    baseline: { students: 36, classes: 3, digest: result.baselineDigest },
    activePeriod: { session: result.activeSession, term: result.activeTerm }, retainedQaClaims: result.retainedQaClaims };
}

export async function doctor(profile, apps, { requireFreePorts = true, allowRecovery = false } = {}) {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('QA requires Node 22 or newer.');
  // Match Melo app DNS behavior only after reporting unsupported Node versions.
  if (typeof net.setDefaultAutoSelectFamily === 'function') net.setDefaultAutoSelectFamily(false);
  if (typeof dns.setDefaultResultOrder === 'function') dns.setDefaultResultOrder('ipv4first');
  assertAppTargets(apps);
  try {
    const pnpm = resolvePnpmCommand(['--version']);
    if (!pnpm) throw new Error('pnpm not found');
    execFileSync(pnpm.command, pnpm.args, { stdio: 'ignore', windowsHide: true });
  }
  catch { throw new Error('Install pnpm before running QA.'); }
  let chromium;
  try { ({ chromium } = await import('@playwright/test')); }
  catch { throw new Error('Run pnpm install --frozen-lockfile in this worktree.'); }
  if (!fs.existsSync(chromium.executablePath())) throw new Error('Run pnpm test:e2e:install in this worktree.');
  for (const app of apps) {
    if (requireFreePorts && !await portAvailable(APPS[app].port)) throw new Error(`${app}: trusted port ${APPS[app].port} is occupied. No existing server will be borrowed or killed.`);
  }
  const backend = await inspectBackend(profile.values);
  const recoveryFile = backendRecoveryFile(profile.values.CONVEX_DEPLOYMENT ?? TARGET.deployment);
  if (fs.existsSync(recoveryFile)) {
    validateRecoveryState(readJson(recoveryFile), backend, { allowRecovery });
  }
  return { checkedAt: new Date().toISOString(), backend, apps: apps.map(name => ({ name, origin: `http://localhost:${APPS[name].port}` })) };
}

export function preservationExpectation(inspection, recovery) {
  if (!inspection?.baseline?.digest || !inspection?.activePeriod?.session || !inspection?.activePeriod?.term) throw new Error('Independent pre-write baseline and active period are required.');
  if (!recovery) return { activePeriod: inspection.activePeriod, baselineDigest: inspection.baseline.digest };
  if (recovery.deployment !== TARGET.deployment ||
      !recovery.activePeriod?.session || !recovery.activePeriod?.term || recovery.baselineDigest !== inspection.baseline.digest) {
    throw new Error('Recovery marker does not match the independently inspected original school baseline.');
  }
  return { activePeriod: recovery.activePeriod, baselineDigest: recovery.baselineDigest };
}

export function validateRecoveryState(marker, backend, { allowRecovery = false } = {}) {
  if (marker.deployment !== TARGET.deployment || !backend?.baseline?.digest || marker.baselineDigest !== backend.baseline.digest) throw new Error('Recovery marker does not match the deployment and original cohort. Pause and inspect locally.');
  const restored = Boolean(marker.activePeriod?.session && marker.activePeriod?.term && JSON.stringify(marker.activePeriod) === JSON.stringify(backend.activePeriod));
  if (!restored && !allowRecovery) throw new Error('Interrupted QA changed the active school calendar. Use the explicitly recorded recovery workflow before starting more tests.');
  return { restored, target: marker.activePeriod };
}

export function evidenceStatus(checks) {
  if (!checks.length) return 'blocked';
  if (checks.some(check => check.status === 'failed')) return 'failed';
  if (checks.some(check => check.status === 'blocked' || check.status === 'skipped')) return 'blocked';
  if (checks.every(check => check.status === 'passed')) return 'passed';
  throw new Error('Unknown check status.');
}

export function isBackendContractBlocker(messages) {
  return messages.some(message => /Could not find public function for/.test(message) ||
    /ArgumentValidationError/.test(message) && /extra field `(?:formatHint|guidance|sourcePresetId|sourcePresetVersion)`/.test(message));
}

export function workspaceRevision(root = ROOT) {
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let upstreamRevision = null;
  try { upstreamRevision = git(['rev-parse', 'origin/master']); } catch { /* A fresh clone may have no upstream ref. */ }
  return { checkoutRevision: git(['rev-parse', 'HEAD']), upstreamRevision, sourceDirty: git(['status', '--porcelain=v1']) !== '',
    backendCodeRevision: null, backendCodeNote: 'Preflight attests deployment and fixtures, not a deployed source revision. Passing a journey does not verify other upstream features.' };
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
