import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { BrowserHarness, parseRoles, validateExploration, allowedBrowserUrl, validateWorkflow, registerOriginGuards, recordServerResponse } from './browser-harness.mjs';
import { workflowRequirements, explorationScript, validateModuleEffects, parseCheckPath } from './exploration.mjs';
import { TARGET, evidenceStatus, workspaceRevision } from './core.mjs';
import { validateOptions } from './cli.mjs';
import { reportHtml } from './report.mjs';
import { quickCheckSteps, roleJourneys, templateJourney } from './role-journeys.mjs';
import { execFileSync } from 'node:child_process';
import { convertWebmToGif, hasFfmpeg, installRecordingOverlay } from './media.mjs';

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'melo-qa-browser-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}
test('roles and targeted check map to minimal required apps', () => {
  assert.deepEqual(parseRoles('teacher,parent'), ['teacher', 'parent']);
  for (const value of ['', 'admin,admin', 'platform', '__proto__']) assert.throws(() => parseRoles(value));
  assert.deepEqual(workflowRequirements('roles', { '--roles': 'teacher' }).apps, ['teacher', 'admin']);
  assert.deepEqual(workflowRequirements('roles', { '--roles': 'parent' }).apps, ['portal']);
  assert.deepEqual(workflowRequirements('check', { '--role': 'parent', '--path': '/learning/topics', mobile: true }), {
    role: 'parent', apps: ['portal'], checkPath: '/learning/topics', mobile: true,
  });
  assert.throws(() => validateOptions('roles', { '--script': 'script.mjs' }));
  assert.doesNotThrow(() => validateOptions('explore', { '--role': 'parent', '--script': 'script.mjs', '--env-file': '.env.qa.local' }));
  assert.doesNotThrow(() => validateOptions('check', { '--role': 'admin', '--path': '/admin/dashboard', mobile: true, '--expect-text': 'Demo Academy' }));
});
test('parseCheckPath accepts root-relative paths and rejects protocol or whitespace escapes', () => {
  assert.equal(parseCheckPath('/admin/dashboard?tab=overview'), '/admin/dashboard?tab=overview');
  for (const bad of ['', 'admin/dashboard', '//evil.example/x', 'https://evil.example', '/a b']) {
    assert.throws(() => parseCheckPath(bad), /requires --path/);
  }
});
test('module effect guard permits read-only and requires explicit flag for synthetic writes', () => {
  assert.equal(validateModuleEffects('read-only', {}), true);
  assert.throws(() => validateModuleEffects('synthetic-writes', {}), /--allow-synthetic-writes/);
  assert.equal(validateModuleEffects('synthetic-writes', { allowSyntheticWrites: true }), true);
  assert.throws(() => validateModuleEffects('external-provider', { allowSyntheticWrites: true }), /read-only/);
});
test('exploratory module has a concrete scope and nonempty, unique acceptance steps', () => {
  const module = { scope: 'Test an observed user workflow', effects: 'read-only', steps: [{ name: 'Persist after reload', run: async () => {} }] };
  assert.doesNotThrow(() => validateExploration(module));
  for (const invalid of [{ ...module, scope: '' }, { ...module, effects: 'external-provider' }, { ...module, steps: [] }, { ...module, steps: [{ name: 'No executable check' }] }, { ...module, steps: [...module.steps, ...module.steps] }]) assert.throws(() => validateExploration(invalid));
});
test('exploration paths cannot escape through a sibling or symlink', t => {
  const parent = temporary(t);
  const root = path.join(parent, 'project');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'check.mjs'), 'export const scope="test";');
  fs.writeFileSync(path.join(parent, 'outside.mjs'), 'export const scope="outside";');
  fs.symlinkSync(path.join(parent, 'outside.mjs'), path.join(root, 'link.mjs'));
  const script = explorationScript('check.mjs', root);
  assert.equal(script.filename, fs.realpathSync(path.join(root, 'check.mjs')));
  assert.throws(() => explorationScript('../outside.mjs', root), /inside this worktree/);
  assert.throws(() => explorationScript('link.mjs', root), /inside this worktree/);
});
test('browser requests are confined to owned app origins and the isolated Convex host', () => {
  for (const url of [TARGET.cloudUrl, TARGET.siteUrl, 'http://localhost:3102/sign-in', 'ws://localhost:3102/_next/webpack-hmr', TARGET.cloudUrl.replace('https:', 'wss:') + '/api/sync', 'about:blank']) assert.equal(allowedBrowserUrl(url, ['admin']), true);
  for (const url of ['https://scrupulous-chinchilla-25.eu-west-1.convex.cloud', 'http://localhost:3101', 'http://localhost:3002', 'https://third-party.example.test', 'http://secret@localhost:3102']) assert.equal(allowedBrowserUrl(url, ['admin']), false);
});
test('request guards allow owned app/backend origins, block unknown HTTP/WebSocket hosts, and catch context-level 5xx responses', async () => {
  const handlers = {};
  const context = {
    route: (pattern, fn) => { handlers.http = fn; },
    routeWebSocket: (pattern, fn) => { handlers.ws = fn; },
    on: (event, fn) => { handlers[event] = fn; },
  };
  const diagnostics = { blockedRequests: 0, blockedOrigins: [], serverErrors: [] };
  registerOriginGuards(context, ['admin'], diagnostics);
  let continued = 0, aborted = 0, connected = 0, closed = 0;
  const route = url => ({ request: () => ({ url: () => url, method: () => 'GET', resourceType: () => 'document' }), continue: () => { continued++; }, abort: () => { aborted++; } });
  await handlers.http(route('http://localhost:3102/sign-in'));
  await handlers.http(route(`${TARGET.cloudUrl}/api/query`));
  await handlers.http(route('https://unapproved.example.test/'));
  handlers.ws({ url: () => 'ws://localhost:3102/_next/webpack-hmr', connectToServer: () => { connected++; }, close: () => { closed++; } });
  handlers.ws({ url: () => 'wss://unapproved.example.test/socket', connectToServer: () => { connected++; }, close: () => { closed++; } });
  handlers.response({ status: () => 500, url: () => 'http://localhost:3102/popup-api' });
  assert.equal(continued, 2); assert.equal(aborted, 1); assert.equal(connected, 1); assert.equal(closed, 1);
  assert.equal(diagnostics.blockedRequests, 2);
  assert.deepEqual(diagnostics.blockedOrigins, ['https://unapproved.example.test', 'wss://unapproved.example.test']);
  assert.deepEqual(diagnostics.serverErrors, ['500 http://localhost:3102/popup-api']);
});
test('5xx responses on owned origins are recorded and fail the run', async t => {
  const diagnostics = { serverErrors: [] };
  recordServerResponse({ status: () => 500, url: () => 'http://localhost:3102/api/auth/get-session' }, ['admin'], diagnostics);
  recordServerResponse({ status: () => 502, url: () => `${TARGET.cloudUrl}/api/query` }, ['admin'], diagnostics);
  recordServerResponse({ status: () => 404, url: () => 'http://localhost:3102/missing' }, ['admin'], diagnostics);
  recordServerResponse({ status: () => 500, url: () => 'https://unapproved.example.test/err' }, ['admin'], diagnostics);
  assert.deepEqual(diagnostics.serverErrors, [
    '500 http://localhost:3102/api/auth/get-session',
    `502 ${TARGET.cloudUrl}/api/query`,
  ]);

  const harness = new BrowserHarness(temporary(t), { id: 'qa-5xx', mode: 'check', deployment: TARGET.deployment }, {}, '5xx check');
  const runDiagnostics = { role: 'admin', errors: [], consoleErrors: [], serverErrors: ['500 http://localhost:3102/api/fail'], blockedRequests: 0 };
  harness.diagnostics.push(runDiagnostics);
  harness.actor = async () => ({ diagnostics: runDiagnostics, capture: async () => {}, context: { tracing: { stop: async () => {} }, close: async () => {} } });
  const passed = await harness.runSteps('admin', [{ name: 'open page', run: async () => {} }]);
  assert.equal(passed, false);
  assert.equal(evidenceStatus(harness.result.checks), 'failed');
  assert.equal(harness.result.checks.at(-1).status, 'failed');

  // Owned-origin 5xx emitted during trace shutdown / context close must also fail diagnostics.
  const teardownHarness = new BrowserHarness(temporary(t), { id: 'qa-5xx-teardown', mode: 'check', deployment: TARGET.deployment }, {}, 'teardown 5xx check');
  const teardownDiagnostics = { role: 'admin', errors: [], consoleErrors: [], serverErrors: [], blockedRequests: 0 };
  teardownHarness.diagnostics.push(teardownDiagnostics);
  teardownHarness.actor = async () => ({
    diagnostics: teardownDiagnostics,
    capture: async () => {},
    context: {
      tracing: { stop: async () => { teardownDiagnostics.serverErrors.push('502 http://localhost:3102/api/late'); } },
      close: async () => {},
    },
  });
  const teardownPassed = await teardownHarness.runSteps('admin', [{ name: 'open page', run: async () => {} }]);
  assert.equal(teardownPassed, false);
  assert.equal(evidenceStatus(teardownHarness.result.checks), 'failed');
  assert.equal(teardownHarness.result.checks.at(-1).status, 'failed');
});
test('public font allowance cannot be used for scripts, XHR, or provider writes', () => {
  assert.equal(allowedBrowserUrl('https://fonts.googleapis.com/css2?family=Inter', ['admin'], { resourceType: 'stylesheet' }), true);
  assert.equal(allowedBrowserUrl('https://fonts.gstatic.com/s/inter/v18/font.woff2', ['admin'], { resourceType: 'font' }), true);
  assert.equal(allowedBrowserUrl('https://fonts.gstatic.com/l/font?kit=public-font-subset', ['admin'], { resourceType: 'font' }), true);
  assert.equal(allowedBrowserUrl('https://fonts.gstatic.com/l/font', ['admin'], { resourceType: 'fetch' }), false);
  assert.equal(allowedBrowserUrl('https://fonts.googleapis.com/css2', ['admin'], { resourceType: 'fetch' }), false);
  assert.equal(allowedBrowserUrl('https://fonts.googleapis.com/css2', ['admin'], { resourceType: 'stylesheet', method: 'POST' }), false);
  assert.equal(allowedBrowserUrl('https://fonts.gstatic.com/s/inter/code.js', ['admin'], { resourceType: 'script' }), false);
});
test('failed exploratory criteria block following checks rather than silently passing', async t => {
  const directory = temporary(t);
  const harness = new BrowserHarness(directory, { id: 'qa-test', mode: 'explore', deployment: TARGET.deployment }, {}, 'Test scope');
  const diagnostics = { role: 'parent', errors: [], consoleErrors: [], serverErrors: [], blockedRequests: 0 };
  harness.diagnostics.push(diagnostics);
  harness.actor = async () => ({ diagnostics, capture: async () => {}, context: { tracing: { stop: async () => {} }, close: async () => {} } });
  let laterRan = false;
  await harness.runSteps('parent', [
    { name: 'first observable criterion', run: async () => { throw new Error('Expected deliberate assertion failure'); } },
    { name: 'later criterion', run: async () => { laterRan = true; } },
  ]);
  assert.equal(laterRan, false);
  assert.equal(evidenceStatus(harness.result.checks), 'failed');
  assert.equal(harness.result.checks.find(row => row.name.includes('later criterion')).status, 'blocked');
});
test('interruption records every pending criterion including roles not yet started', t => {
  const harness = new BrowserHarness(temporary(t), { id: 'qa-interrupted', mode: 'roles' }, {}, 'Partial run');
  harness.declareSteps('admin', [{ name: 'admin criterion' }]);
  harness.declareSteps('parent', [{ name: 'parent criterion' }]);
  harness.record('admin: real fixture sign-in', 'passed');
  harness.blockPending('Interrupted before this criterion.');
  assert.equal(harness.result.checks.length, 6);
  assert.equal(harness.result.checks.find(check => check.name === 'parent: parent criterion').status, 'blocked');
  assert.equal(evidenceStatus(harness.result.checks), 'blocked');
  harness.blockPending();
  assert.equal(harness.result.checks.length, 6);
});
test('template journeys and quick check declare criteria and reject silent route redirects', async () => {
  const smoke = templateJourney('smoke', 'qa-1');
  const layout = templateJourney('layout', 'qa-1');
  const feature = templateJourney('feature', 'qa-1');
  assert.equal(smoke.beforeAuth.length, 1);
  assert.equal(smoke.steps.length, 1);
  assert.equal(layout.steps.length, 5);
  assert.equal(feature.steps.length, 9);
  assert.equal(quickCheckSteps({ checkPath: '/admin/dashboard', mobile: false }).length, 1);
  assert.equal(quickCheckSteps({ checkPath: '/admin/dashboard', mobile: true }).length, 2);

  const checkStep = quickCheckSteps({ checkPath: '/requested?tab=1' })[0];
  const makeExpect = value => ({
    not: { toBeNull: () => assert.notEqual(value, null) },
    toBeLessThan: max => assert.ok(value < max, `${value} >= ${max}`),
    toBeGreaterThan: min => assert.ok(value > min, `${value} <= ${min}`),
    toBe: expected => assert.equal(value, expected),
  });
  const redirectedPage = {
    goto: async () => ({ status: () => 200 }),
    url: () => 'http://localhost:3102/admin/dashboard',
    evaluate: async () => 10,
  };
  await assert.rejects(
    checkStep.run({ page: redirectedPage, origin: 'http://localhost:3102', expect: makeExpect, capture: async () => {} }),
    /\/admin\/dashboard/,
  );
  const errorPage = {
    goto: async () => ({ status: () => 404 }),
    url: () => 'http://localhost:3102/requested?tab=1',
    evaluate: async () => 10,
  };
  await assert.rejects(
    checkStep.run({ page: errorPage, origin: 'http://localhost:3102', expect: makeExpect, capture: async () => {} }),
    /404/,
  );
  let captured = false;
  const matchingPage = {
    goto: async () => ({ status: () => 200 }),
    url: () => 'http://localhost:3102/requested/?tab=1',
    evaluate: async fn => (fn.toString().includes('scrollWidth') ? false : 42),
  };
  await checkStep.run({ page: matchingPage, origin: 'http://localhost:3102', expect: makeExpect, capture: async () => { captured = true; } });
  assert.equal(captured, true);
});
test('media helpers install click-ripple overlay, support cancellation, and convert real WebM to GIF when ffmpeg is installed', async t => {
  let installed = false;
  await installRecordingOverlay({ addInitScript: fn => { installed = typeof fn === 'function'; } });
  assert.equal(installed, true);
  await assert.rejects(() => convertWebmToGif('/nonexistent/video.webm', '/tmp/out.gif'), /Recorded video not found/);
  if (hasFfmpeg()) {
    const dir = temporary(t);
    const webm = path.join(dir, 'sample.webm');
    const gif = path.join(dir, 'sample.gif');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:d=0.3:r=10', '-c:v', 'libvpx', webm]);
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(() => convertWebmToGif(webm, gif, { signal: aborted.signal }), /cancelled/);
    const encoded = await convertWebmToGif(webm, gif, { fps: 5, width: 64 });
    assert.equal(encoded.gifPath, gif);
    assert.ok(encoded.bytes > 0);
    assert.equal(fs.readFileSync(gif).subarray(0, 6).toString('ascii'), 'GIF89a');
  }
});
test('exploratory reports disclose declared effects without guaranteeing code side effects', () => {
  const html = reportHtml({ id: 'qa-effect', mode: 'explore', effects: 'read-only', deployment: TARGET.deployment, status: 'passed', scope: 'Observed criteria only', checks: [{ name: 'One criterion', status: 'passed' }], screenshots: [], gifs: ['admin.gif'] });
  assert.ok(html.includes('Exploratory declared effects'));
  assert.ok(html.includes('not a security sandbox'));
  assert.ok(html.includes('Flow recordings (GIFs)'));
  assert.ok(html.includes('admin.gif'));
  assert.ok(!html.includes('No seed, reset, purge, or production operation was invoked by this runner'));
});
test('topic detail proof waits for navigation and requires a detail H1 before capture', async () => {
  const origin = 'http://localhost:3103';
  let current = new URL('/learning/topics', origin);
  const events = [];
  const link = { filter: () => link, getAttribute: async () => '/learning/topics/test-topic', click: async () => { events.push('click'); } };
  const page = {
    getByRole: (role, opts) => role === 'link' ? link : { level: opts.level },
    waitForURL: async predicate => { events.push('wait-navigation'); current = new URL('/learning/topics/test-topic', origin); assert.ok(predicate(current)); },
    reload: async () => { events.push('reload'); },
  };
  const assertion = value => ({
    toBe: expected => assert.equal(value, expected),
    toMatch: pattern => assert.match(value, pattern),
    toBeVisible: async () => { assert.equal(value.level, 1); assert.equal(current.pathname, '/learning/topics/test-topic'); },
    toHaveURL: async predicate => assert.ok(predicate(current)),
  });
  await roleJourneys.parent.find(step => step.name.startsWith('topic detail')).run({ page, origin, expect: assertion, capture: async () => { events.push('capture'); assert.equal(current.pathname, '/learning/topics/test-topic'); } });
  assert.deepEqual(events, ['click', 'wait-navigation', 'capture', 'reload']);
});
test('workflow phases have ordered dependencies and unique role-phase criteria', async t => {
  const step = { name: 'observed state', run: async () => {} };
  const module = { scope: 'Real cross-role case', effects: 'synthetic-writes', phases: [{ id: 'setup', role: 'admin', steps: [step] }, { id: 'publish', role: 'admin', dependsOn: ['setup'], steps: [step] }, { id: 'cleanup', role: 'admin', alwaysRun: true, steps: [step] }] };
  assert.doesNotThrow(() => validateWorkflow(module));
  assert.throws(() => validateWorkflow({ ...module, phases: [{ ...module.phases[0], dependsOn: ['future'] }] }));
  const harness = new BrowserHarness(temporary(t), { id: 'qa-phases', mode: 'workflow' }, {}, 'Scope');
  harness.actor = async (role, phase) => ({ diagnostics: { role, phase, errors: [], consoleErrors: [], serverErrors: [], blockedRequests: 0 }, capture: async () => {}, context: { storageState: async () => ({}), tracing: { stop: async () => {} }, close: async () => {} } });
  assert.equal(await harness.runSteps('admin', [step], { phase: 'setup' }), true);
  assert.equal(await harness.runSteps('admin', [{ name: 'observed state', run: async () => { throw new Error('Deliberate later phase failure'); } }], { phase: 'publish' }), false);
  assert.equal(harness.result.checks.find(check => check.name === 'admin/setup: observed state').status, 'passed');
  assert.equal(harness.result.checks.find(check => check.name === 'admin/publish: observed state').status, 'failed');
});
test('reports identify the checkout and never infer a deployed backend revision', () => {
  const workspace = workspaceRevision();
  assert.match(workspace.checkoutRevision, /^[a-f0-9]{40}$/);
  assert.equal(workspace.backendCodeRevision, null);
  const html = reportHtml({ id: 'qa-version', mode: 'roles', deployment: TARGET.deployment, status: 'passed', scope: 'Recorded scope', checks: [{ name: 'Observed workflow', status: 'passed' }], screenshots: [], workspace });
  assert.ok(html.includes(workspace.checkoutRevision));
  assert.ok(html.includes('not a deployed source revision'));
});
