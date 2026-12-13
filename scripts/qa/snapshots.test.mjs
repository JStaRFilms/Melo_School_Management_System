import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { BrowserHarness, expect } from './browser-harness.mjs';
import { browserRun, options, validateOptions } from './cli.mjs';
import { ROOT, TARGET } from './core.mjs';
import { workflowRequirements } from './exploration.mjs';
import { reportHtml } from './report.mjs';
import { parseSnapshotPaths, runSnapshotJourney } from './snapshots.mjs';

const flags = options(['--role', 'portal', '--paths', '/home,/learning', '--dark', '--mobile']);
const request = { id: 'qa-snapshots-test', mode: 'snapshots', ...workflowRequirements('snapshots', flags) };

test('snapshots CLI selects exactly one app and maps portal to the parent fixture', () => {
  validateOptions('snapshots', flags);
  assert.deepEqual(request, { id: 'qa-snapshots-test', mode: 'snapshots', role: 'parent', apps: ['portal'], paths: ['/home', '/learning'], dark: true, mobile: true });
  for (const role of ['admin', 'teacher']) assert.deepEqual(workflowRequirements('snapshots', { ...flags, '--role': role }).apps, [role]);
  for (const role of [undefined, 'parent', 'teacher,admin', 'platform']) {
    assert.throws(() => workflowRequirements('snapshots', { ...flags, '--role': role }), /requires --role/);
  }
  assert.throws(() => validateOptions('snapshots', { '--apps': 'teacher' }), /Unsupported/);
  assert.throws(() => validateOptions('check', { '--paths': '/home' }), /Unsupported/);
  assert.throws(() => validateOptions('check', { dark: true }), /Unsupported/);
});

test('snapshots refuse external, malformed, missing and over-limit path lists', () => {
  for (const value of [undefined, '', 'home', 'https://other.invalid/', '//other.invalid/', '/\\other.invalid/', '/ok,', '/okay, /bad', '/bad\u0001', Array(16).fill('/home').join(',')]) {
    assert.throws(() => parseSnapshotPaths(value), /1–15/);
  }
  assert.deepEqual(parseSnapshotPaths('/,/learning?filter=recent#topics'), ['/', '/learning?filter=recent#topics']);
  assert.equal(parseSnapshotPaths(Array(15).fill('/home').join(',')).length, 15);
});

test('snapshot runs start one required app and stop it in finally, or leave owned servers running', async () => {
  for (const reuse of [false, true]) {
    const existing = { id: 'qa-owned', root: ROOT, apps: ['portal'], status: 'ready', profile: '/fixture/qa.env.local' };
    const calls = [];
    const runFailure = new Error('test ends before spawning a browser');
    await assert.rejects(browserRun('snapshots', flags, {
      getExistingState: () => reuse ? existing : null,
      isSupervisorAlive: () => true,
      async startServers(opts, settings) {
        calls.push('start');
        assert.deepEqual(opts, { '--apps': 'portal', '--env-file': existing.profile });
        assert.equal(settings.ephemeral, true);
        return existing;
      },
      readConfig: () => ({ profile: { filename: existing.profile } }),
      runDoctor: async () => ({}),
      async acquireBackend(name) {
        calls.push('lease');
        assert.equal(name, 'backend-content-poodle-172');
        throw runFailure;
      },
      async stopServers(opts) {
        calls.push('stop');
        assert.deepEqual(opts, { expectedId: existing.id, checkBackendLease: false });
      },
    }), runFailure);
    assert.deepEqual(calls, reuse ? ['lease'] : ['start', 'lease', 'stop']);
  }
});

function fakeJourney(t, { failVariant } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'melo-snapshots-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const harness = new BrowserHarness(directory, { ...request, deployment: TARGET.deployment }, { apps: request.apps }, '');
  const origin = 'http://localhost:3103';
  const calls = [];
  let width, route, dark;
  const diagnostics = { errors: [], consoleErrors: [], serverErrors: [], blockedRequests: 0 };
  const page = {
    async setViewportSize(size) { width = size.width; },
    async goto(next, options) {
      assert.deepEqual(options, { waitUntil: 'networkidle' });
      assert.equal(width, 1440);
      assert.notEqual(dark, true);
      route = next;
      calls.push(`visit ${route}`);
      return { status: () => 200 };
    },
    url: () => `${origin}${route}`,
    getByLabel(label) {
      assert.equal(label, 'Color theme');
      return { count: async () => Number(route === '/home'), selectOption: async mode => { dark = mode === 'dark'; } };
    },
    locator(selector) { assert.equal(selector, 'html.dark'); return selector; },
    async evaluate(fn) {
      return vm.runInNewContext(`(${fn})()`, {
        document: { body: { innerText: 'Demo Academy' }, documentElement: {
          scrollWidth: failVariant === 'mobile' && width === 390 ? width + 10 : width,
          classList: { add() { dark = true; }, remove() { dark = false; } },
        } },
        window: { innerWidth: width },
      });
    },
  };
  harness.begin = async () => { calls.push('launch'); };
  harness.actor = async role => {
    assert.equal(role, 'parent');
    calls.push('sign in');
    return { page, origin, diagnostics, context: { close: async () => { calls.push('close'); } },
      expect: value => value === 'html.dark' ? { toHaveCount: expected => assert.equal(Number(dark), expected) } : expect(value),
      capture: async name => {
        if (name !== 'failure') {
          calls.push(`capture ${name}`);
          harness.result.screenshots.push(`${name}.png`);
        }
        if (name === 'home-dark' && failVariant === '5xx') diagnostics.serverErrors.push('fixture 503');
      },
    };
  };
  return { harness, calls };
}

test('one sign-in captures multiple routes sequentially and reports how dark mode was applied', async t => {
  const { harness, calls } = fakeJourney(t);
  await runSnapshotJourney(harness, request, { interrupted: false });
  const previousExit = process.exitCode;
  t.after(() => { process.exitCode = previousExit; });
  await harness.finish();
  assert.deepEqual(calls, ['launch', 'sign in', 'visit /home', 'capture home-desktop', 'capture home-dark', 'capture home-mobile',
    'visit /learning', 'capture learning-desktop', 'capture learning-dark', 'capture learning-mobile', 'close']);
  assert.equal(harness.result.status, 'passed');
  assert.deepEqual(harness.result.gifs, []);
  const html = reportHtml(harness.result);
  assert.match(html, /Dark mode selected using the Color theme control/);
  assert.match(html, /applied the \.dark class to the page only/);
  assert.match(html, /src="learning-mobile.png"/);
});

test('snapshots distinguish duplicate slugs and fail on mobile overflow or a dark capture 5xx', async t => {
  const duplicate = fakeJourney(t);
  await runSnapshotJourney(duplicate.harness, { ...request, paths: ['/home', '/home?tab=other'], mobile: false, dark: false }, {});
  assert.deepEqual(duplicate.harness.result.screenshots, ['home-desktop.png', 'home-2-desktop.png']);
  for (const [failVariant, screenshot] of [['mobile', 'home-mobile'], ['5xx', 'home-dark']]) {
    const { harness } = fakeJourney(t, { failVariant });
    await runSnapshotJourney(harness, request, {});
    assert.equal(harness.result.checks.find(check => check.name.includes(screenshot)).status, 'failed');
    assert.equal(harness.result.checks.find(check => check.name.startsWith('parent: /learning desktop')).status, 'blocked');
  }
});
