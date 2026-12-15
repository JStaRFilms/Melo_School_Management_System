import { errors } from '@playwright/test';
import { assertCleanDiagnostics, WorkspaceLoaderTimeoutError } from './browser-harness.mjs';
import { assertCheckedPageLocation, assertPageFits, openCheckedPage } from './role-journeys.mjs';

export function parseSnapshotPaths(value) {
  const paths = typeof value === 'string' ? value.split(',') : [];
  if (!paths.length || paths.length > 15 || paths.some(route => !route.startsWith('/') || route.startsWith('//') || /[\s\\]/.test(route) || [...route].some(char => char.charCodeAt(0) < 32))) {
    throw new Error('qa:snapshots requires --paths with 1–15 comma-separated app paths starting with / (no external URLs).');
  }
  return paths;
}

async function captureCheckedPage(actor, route, name) {
  const { page, expect, diagnostics, capture } = actor;
  const visibleLoader = page.locator(
    '[data-melo-loader="true"]:visible, :text-matches("^(Checking workspace access|Preparing your)", "i"):visible',
  );
  try {
    await visibleLoader.first().waitFor({ state: 'hidden', timeout: 15_000 });
  } catch (error) {
    if (error instanceof errors.TimeoutError) throw new WorkspaceLoaderTimeoutError(route);
    throw error;
  }
  assertCheckedPageLocation(actor, route);
  expect(await page.evaluate(() => document.body.innerText.trim().length)).toBeGreaterThan(0);
  await assertPageFits(actor);
  assertCleanDiagnostics(diagnostics);
  await capture(name);
  assertCleanDiagnostics(diagnostics);
}

export function snapshotSteps({ paths, mobile, dark }) {
  const slugs = new Set();
  return paths.flatMap(route => {
    const pathname = new URL(route, 'http://localhost').pathname;
    const base = pathname.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 100).replace(/^-+|-+$/g, '') || 'home';
    let slug = base;
    for (let suffix = 2; slugs.has(slug); suffix++) slug = `${base}-${suffix}`;
    slugs.add(slug);

    const steps = [{ name: `${route} desktop (${slug}-desktop.png)`, run: async actor => {
      await actor.page.setViewportSize({ width: 1440, height: 1000 });
      await openCheckedPage(actor, route);
      await captureCheckedPage(actor, route, `${slug}-desktop`);
    } }];
    if (dark) steps.push({ name: `${route} dark (${slug}-dark.png)`, run: async actor => {
      const { page, expect } = actor;
      const toggle = page.getByRole('button', { name: 'Color theme', exact: true });
      const usesToggle = await toggle.count() > 0;
      const chooseTheme = async name => {
        await toggle.click();
        await page.getByRole('group', { name: 'Color theme options' }).getByRole('button', { name, exact: true }).click();
      };
      if (usesToggle) await chooseTheme('Dark');
      else await page.evaluate(() => document.documentElement.classList.add('dark'));
      await expect(page.locator('html.dark')).toHaveCount(1);
      await captureCheckedPage(actor, route, `${slug}-dark`);
      // Do not carry the dark preference into later desktop or mobile captures.
      if (usesToggle) await chooseTheme('Light');
      else await page.evaluate(() => document.documentElement.classList.remove('dark'));
      await expect(page.locator('html.dark')).toHaveCount(0);
      return usesToggle ? 'Dark mode selected using the Color theme control.' : 'The Color theme control is absent; applied the .dark class to the page only.';
    } });
    if (mobile) steps.push({ name: `${route} mobile (${slug}-mobile.png)`, run: async actor => {
      await actor.page.setViewportSize({ width: 390, height: 844 });
      await captureCheckedPage(actor, route, `${slug}-mobile`);
    } });
    return steps;
  });
}

export async function runSnapshotJourney(harness, request, lifecycle) {
  harness.result.scope = `Page snapshots for ${request.role} across ${request.paths.length} route(s). No feature interactions or writes exercised beyond sign-in and local theme preference.`;
  const steps = snapshotSteps(request);
  harness.declareSteps(request.role, steps);
  await harness.begin();
  if (!lifecycle.interrupted) await harness.runSteps(request.role, steps);
}
