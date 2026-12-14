import fs from 'node:fs';
import path from 'node:path';
import { ROOT, parseApps } from './core.mjs';
import { ROLES, parseRoles } from './browser-harness.mjs';
import { parseSnapshotPaths } from './snapshots.mjs';

export function explorationScript(filename, root = ROOT) {
  if (!filename) throw new Error('This command requires --script <worktree-contained .mjs module>.');
  const absolute = fs.realpathSync(path.resolve(root, filename));
  if (!absolute.startsWith(`${fs.realpathSync(root).replace(/[\\/]+$/, '')}${path.sep}`) || path.extname(absolute) !== '.mjs' || !fs.lstatSync(absolute).isFile()) {
    throw new Error('Exploration module must be a regular .mjs file inside this worktree; outside symlinks are refused.');
  }
  if (fs.statSync(absolute).size > 256_000) throw new Error('Keep exploratory modules under 256KB.');
  return { filename: absolute };
}

export function validateModuleEffects(effects, { allowSyntheticWrites = false } = {}) {
  if (!['read-only', 'synthetic-writes'].includes(effects)) {
    throw new Error('Module must export effects as "read-only" or "synthetic-writes".');
  }
  if (effects === 'synthetic-writes' && !allowSyntheticWrites) {
    throw new Error('Synthetic-write module refused. Pass --allow-synthetic-writes to confirm isolated QA writes.');
  }
  return true;
}

export function parseCheckPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\s\r\n]/.test(value)) {
    throw new Error('qa:check requires --path starting with "/" (for example --path /admin/dashboard).');
  }
  return value;
}

export function workflowRequirements(mode, opts) {
  if (mode === 'roles') {
    const roles = parseRoles(opts['--roles']);
    return { roles, apps: [...new Set(roles.flatMap(role => role === 'teacher' ? ['teacher', 'admin'] : [ROLES[role].app]))] };
  }
  if (mode === 'workflow') {
    const apps = opts['--apps'] ? parseApps(opts['--apps']) : ['admin', 'teacher', 'portal'];
    return { apps, script: explorationScript(opts['--script']), allowSyntheticWrites: opts.allowWrites === true };
  }
  if (mode === 'explore') {
    const roles = parseRoles(opts['--role'] ?? 'admin');
    if (roles.length !== 1) throw new Error('qa:explore uses exactly one --role.');
    return { role: roles[0], apps: [ROLES[roles[0]].app], script: explorationScript(opts['--script']), allowSyntheticWrites: opts.allowWrites === true };
  }
  if (mode === 'check') {
    const roles = parseRoles(opts['--role'] ?? 'admin');
    if (roles.length !== 1) throw new Error('qa:check uses exactly one --role.');
    const checkPath = parseCheckPath(opts['--path']);
    return {
      role: roles[0],
      apps: [ROLES[roles[0]].app],
      checkPath,
      mobile: opts.mobile === true,
      ...(opts['--expect-text'] ? { expectText: opts['--expect-text'] } : {}),
    };
  }
  if (mode === 'snapshots') {
    const app = opts['--role'];
    if (!['admin', 'teacher', 'portal'].includes(app)) throw new Error('qa:snapshots requires --role admin, teacher, or portal.');
    return {
      role: app === 'portal' ? 'parent' : app,
      apps: [app],
      paths: parseSnapshotPaths(opts['--paths']),
      mobile: opts.mobile === true,
      dark: opts.dark === true,
      record: opts.record === true,
    };
  }
  return { apps: ['admin'] };
}
