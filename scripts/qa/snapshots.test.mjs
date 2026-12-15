import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { errors } from '@playwright/test';
import { BrowserHarness, expect } from './browser-harness.mjs';
import { browserRun, finalizePendingGifs, options, validateOptions } from './cli.mjs';
import { readJson, ROOT, TARGET } from './core.mjs';
import { workflowRequirements } from './exploration.mjs';
import { reportHtml } from './report.mjs';
import { parseSnapshotPaths, runSnapshotJourney } from './snapshots.mjs';

const flags = options(['--role', 'portal', '--paths', '/home,/learning', '--dark', '--mobile']);
const request = { id: 'qa-snapshots-test', mode: 'snapshots', ...workflowRequirements('snapshots', flags) };

test('snapshots CLI selects exactly one app and maps portal to the parent fixture', () => {
  validateOptions('snapshots', flags);
  assert.deepEqual(request, { id: 'qa-snapshots-test', mode: 'snapshots', role: 'parent', apps: ['portal'], paths: ['/home', '/learning'], dark: true, mobile: true, record: false });
  const recording = options(['--record']);
  validateOptions('snapshots', recording);
  assert.equal(workflowRequirements('snapshots', { ...flags, ...recording }).record, true);
  assert.throws(() => options(['--record', '--record']), /unsupported/i);
  assert.throws(() => validateOptions('check', recording), /Unsupported/);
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

function fakeJourney(t, { failVariant, stuckLoader } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'melo-snapshots-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const harness = new BrowserHarness(directory, { ...request, deployment: TARGET.deployment }, { apps: request.apps }, '');
  const origin = 'http://localhost:3103';
  const calls = [];
  let width, route, dark, redirected, themeOpen;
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
    url: () => `${origin}${redirected ? '/sign-in' : route}`,
    getByRole(role, { name }) {
      if (role === 'button' && name === 'Color theme') {
        return { count: async () => Number(route === '/home'), click: async () => { themeOpen = true; } };
      }
      assert.equal(role, 'group');
      assert.equal(name, 'Color theme options');
      assert.equal(themeOpen, true);
      return { getByRole(optionRole, { name: option }) {
        assert.equal(optionRole, 'button');
        assert.ok(option === 'Light' || option === 'Dark');
        return { click: async () => { dark = option === 'Dark'; themeOpen = false; } };
      } };
    },
    locator(selector) {
      if (selector === 'html.dark') return selector;
      assert.match(selector, /\[data-melo-loader="true"\]:visible/);
      assert.match(selector, /Checking workspace access\|Preparing your/);
      return { first: () => ({ async waitFor(options) {
        assert.deepEqual(options, { state: 'hidden', timeout: 15_000 });
        const variant = dark ? 'dark' : width === 390 ? 'mobile' : 'desktop';
        calls.push(`wait ${route} ${variant}`);
        if (variant === stuckLoader) throw new errors.TimeoutError('Test loader stuck');
        if (failVariant === 'redirect') redirected = true;
      } }) };
    },
    async evaluate(fn) {
      if (String(fn).includes('innerText')) assert.match(calls.at(-1), /^wait /);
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
        calls.push(`capture ${name}`);
        harness.result.screenshots.push(`${name}.png`);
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
  assert.deepEqual(calls, ['launch', 'sign in', 'visit /home',
    'wait /home desktop', 'capture home-desktop', 'wait /home dark', 'capture home-dark', 'wait /home mobile', 'capture home-mobile',
    'visit /learning', 'wait /learning desktop', 'capture learning-desktop', 'wait /learning dark', 'capture learning-dark',
    'wait /learning mobile', 'capture learning-mobile', 'close']);
  assert.equal(harness.result.status, 'passed');
  assert.deepEqual(harness.result.gifs, []);
  const html = reportHtml(harness.result);
  assert.match(html, /Dark mode selected using the Color theme control/);
  assert.match(html, /applied the \.dark class to the page only/);
  assert.match(html, /src="learning-mobile.png"/);
});

test('a stuck loader fails the affected view without saving its PNG or a failure PNG', async t => {
  const previousExit = process.exitCode;
  t.after(() => { process.exitCode = previousExit; });
  for (const [index, stuckLoader] of ['desktop', 'dark', 'mobile'].entries()) {
    const { harness } = fakeJourney(t, { stuckLoader });
    await runSnapshotJourney(harness, request, {});
    await harness.finish();
    const step = harness.result.checks.find(check => check.name.includes(`home-${stuckLoader}.png`));
    assert.equal(step.status, 'failed');
    assert.equal(step.note, 'Timed out waiting for workspace loader to clear on /home');
    assert.deepEqual(harness.result.screenshots, ['home-desktop.png', 'home-dark.png'].slice(0, index));
    assert.match(reportHtml(harness.result), /Timed out waiting for workspace loader to clear on \/home/);
  }
});

test('snapshot recording is opt-in and starts only after the sign-in context closes', async t => {
  const previousExit = process.exitCode;
  t.after(() => { process.exitCode = previousExit; });
  for (const record of [false, true]) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'melo-snapshot-recording-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const harness = new BrowserHarness(directory, { ...request, record }, { apps: request.apps }, 'Test snapshots');
    const events = [];
    const session = { cookies: [], origins: [] };
    const privateDir = path.join(directory, 'private-video-parent');
    const webmPath = path.join(privateDir, 'walkthrough.webm');
    let contextCount = 0;
    class Locator {
      constructor(selector) { this.selector = selector; }
      async _expect() { return { matches: true }; }
      async fill() { events.push(`fill ${this.selector}`); }
    }
    harness.browser = { async close() {}, async newContext(opts) {
      const authenticated = ++contextCount === 2;
      events.push(authenticated ? 'open walkthrough' : 'open sign-in');
      assert.deepEqual(opts.recordVideo, authenticated && record ? { dir: privateDir } : undefined);
      assert.equal(opts.storageState, authenticated ? session : undefined);
      return {
        route() {}, routeWebSocket() {},
        async addInitScript(fn) { assert.equal(typeof fn, 'function'); events.push('overlay'); },
        async storageState() { events.push('save session'); return session; },
        async close() {
          events.push(authenticated ? 'close walkthrough' : 'close sign-in');
          if (authenticated && record) {
            fs.mkdirSync(privateDir);
            fs.writeFileSync(webmPath, 'mock video');
          }
        },
        async newPage() {
          return {
            setDefaultTimeout() {}, on() {},
            async waitForResponse() {},
            async goto(route) { assert.equal(route, '/sign-in'); assert.equal(authenticated, false); },
            async waitForURL() { events.push('signed in'); },
            locator: selector => new Locator(selector),
            getByRole: () => ({ click: async () => { events.push('submit sign-in'); } }),
            async screenshot(opts) {
              assert.equal(authenticated, true);
              assert.deepEqual(opts.mask.map(locator => locator.selector), ['input[type="password"]']);
              fs.writeFileSync(opts.path, 'mock screenshot');
            },
            video() {
              assert.ok(authenticated && record);
              return { path: async () => webmPath };
            },
          };
        },
      };
    } };
    assert.equal(await harness.runSteps('parent', [{ name: 'capture', run: actor => actor.capture('home-desktop') }]), true);
    await harness.finish();
    assert.deepEqual(events, ['open sign-in', 'fill #email', 'fill #password', 'submit sign-in', 'signed in', 'save session', 'close sign-in',
      'open walkthrough', ...(record ? ['overlay'] : []), 'close walkthrough']);
    const gifs = await finalizePendingGifs(directory, {
      probeFfmpeg: () => { assert.equal(record, true); return true; },
      async convert(input, output) { assert.equal(input, webmPath); fs.writeFileSync(output, 'GIF89a'); },
    });
    assert.deepEqual(gifs, record ? ['parent.gif'] : []);
    const result = readJson(path.join(directory, 'result.json'));
    assert.deepEqual(result.screenshots, ['home-desktop.png']);
    assert.deepEqual(result.gifs, gifs);
    const html = reportHtml(result);
    assert.equal(html.includes('src="parent.gif"'), record);
    assert.doesNotMatch(html, /\.webm/);
    assert.equal(fs.existsSync(webmPath), record);
  }
});

test('snapshots distinguish duplicate slugs and reject redirects, mobile overflow, and 5xx responses', async t => {
  const duplicate = fakeJourney(t);
  await runSnapshotJourney(duplicate.harness, { ...request, paths: ['/home', '/home?tab=other'], mobile: false, dark: false }, {});
  assert.deepEqual(duplicate.harness.result.screenshots, ['home-desktop.png', 'home-2-desktop.png']);
  for (const [failVariant, screenshot] of [['redirect', 'home-desktop'], ['mobile', 'home-mobile'], ['5xx', 'home-dark']]) {
    const { harness } = fakeJourney(t, { failVariant });
    await runSnapshotJourney(harness, request, {});
    assert.equal(harness.result.checks.find(check => check.name.includes(screenshot)).status, 'failed');
    assert.equal(harness.result.checks.find(check => check.name.startsWith('parent: /learning desktop')).status, 'blocked');
  }
});
