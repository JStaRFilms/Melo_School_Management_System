const teacherSelections = [
  ['Session', '2025/2026'], ['Term', 'First Term'], ['Class', 'JSS 1 - A'], ['Subject', 'Mathematics'],
];

export function templateJourney(mode, runId) {
  const title = `QA ${runId}`;
  const selectSaved = async (page, expect) => {
    await page.getByRole('textbox', { name: 'Search saved templates' }).fill(title);
    await page.getByRole('button').filter({ has: page.getByRole('heading', { name: title, exact: true }) }).click();
    await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(title);
  };
  const beforeAuth = [
    { name: 'protected route redirects an unsigned visitor', run: async ({ page, expect }) => {
      await page.goto('/academic/knowledge/templates');
      await page.waitForURL('**/sign-in*');
      await expect(page.locator('#email')).toBeVisible();
    } },
  ];
  const steps = [
    { name: 'template workspace loads from the test backend', run: async ({ page, expect, capture }) => {
      await page.goto('/academic/knowledge/templates');
      await expect(page.getByRole('button', { name: 'New Template', exact: true })).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Search saved templates' })).toBeVisible();
      await capture('workspace-desktop');
    } },
  ];
  if (mode === 'layout' || mode === 'feature') {
    steps.push(
      { name: 'starter gallery previews without saving', run: async ({ page, expect, capture }) => {
        await page.getByRole('button', { name: 'Choose Starter / Template Gallery', exact: true }).click();
        const gallery = page.getByRole('region', { name: 'Template Gallery' });
        await expect(gallery).toBeVisible();
        await gallery.getByRole('button', { name: 'Preview', exact: true }).first().click();
        await expect(gallery.getByRole('button', { name: 'Use Template', exact: true })).toBeVisible();
        await capture('starter-preview');
        await gallery.getByRole('button', { name: 'Use Template', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Inactive', exact: true })).toBeVisible();
        // No active or school-default fixture is ever saved by this workflow.
        await page.getByRole('combobox', { name: /^Scope Mode/i }).selectOption('subject_only');
        await expect(page.getByRole('button', { name: 'Inactive', exact: true })).toBeVisible();
        await expect(page.getByRole('combobox', { name: /^Subject/i })).not.toHaveValue('');
      } },
      { name: 'desktop editor controls fit the available viewport', run: async ({ page, expect, capture }) => {
        const bounds = await page.getByRole('combobox', { name: /^Scope Mode/i }).boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(1441);
        await capture('editor-desktop');
      } },
      { name: 'invalid title prevents save', run: async ({ page, expect, capture }) => {
        await page.getByRole('textbox', { name: 'Title', exact: true }).fill('');
        await expect(page.getByRole('button', { name: 'Commit Changes', exact: true }).first()).toBeDisabled();
        await capture('title-validation');
      } },
    );
  }
  if (mode === 'layout') {
    steps.push({ name: 'mobile draft editor has usable controls and no horizontal page overflow', run: async ({ page, expect, capture }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Commit Changes', exact: true })).toBeDisabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
      await capture('draft-mobile');
    } });
  }
  if (mode === 'feature') {
    steps.push(
      { name: 'create a run-marked inactive non-default template', run: async ({ page, expect, capture, result }) => {
        await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
        await page.getByRole('textbox', { name: /^Guidance for AI, Previous Knowledge/i }).fill('Use a concrete everyday example appropriate to the class.');
        await page.getByRole('combobox', { name: /^Format, Previous Knowledge/i }).selectOption('bullets');
        await expect(page.getByRole('button', { name: 'Inactive', exact: true })).toBeVisible();
        await expect(page.getByRole('combobox', { name: /^Scope Mode/i })).toHaveValue('subject_only');
        await page.getByRole('button', { name: 'Commit Changes', exact: true }).first().click();
        await expect(page.getByText('Template saved', { exact: true }).first()).toBeVisible();
        result.fixtureTitle = title;
        await capture('saved-desktop');
      } },
      { name: 'reload preserves title, guidance, format, and inactive status', run: async ({ page, expect }) => {
        await page.reload();
        await selectSaved(page, expect);
        await expect(page.getByRole('textbox', { name: /^Guidance for AI, Previous Knowledge/i })).toHaveValue('Use a concrete everyday example appropriate to the class.');
        await expect(page.getByRole('combobox', { name: /^Format, Previous Knowledge/i })).toHaveValue('bullets');
        await expect(page.getByRole('button', { name: 'Inactive', exact: true })).toBeVisible();
      } },
      { name: 'edit then cancel discard keeps the draft; confirmed discard restores it', run: async ({ page, expect, capture }) => {
        await page.getByRole('textbox', { name: 'Title', exact: true }).fill(`${title} unsaved`);
        await page.getByRole('button', { name: 'Discard', exact: true }).click();
        await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
        await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(`${title} unsaved`);
        await page.getByRole('button', { name: 'Discard', exact: true }).click();
        await page.getByRole('button', { name: 'Discard and continue', exact: true }).click();
        await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(title);
        await capture('discard-restored');
      } },
      { name: 'edit and save persists after reload', run: async ({ page, expect }) => {
        await page.getByRole('textbox', { name: /^Internal Description/i }).fill('Synthetic QA fixture. Inactive; not a school default.');
        await page.getByRole('button', { name: 'Commit Changes', exact: true }).first().click();
        await expect(page.getByText('Template saved', { exact: true }).first()).toBeVisible();
        await page.reload();
        await selectSaved(page, expect);
        await expect(page.getByRole('textbox', { name: /^Internal Description/i })).toHaveValue('Synthetic QA fixture. Inactive; not a school default.');
      } },
      { name: 'mobile editor has usable controls and no horizontal page overflow', run: async ({ page, expect, capture }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.reload();
        await selectSaved(page, expect);
        await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
        await capture('saved-mobile');
      } },
    );
  }
  const scope = mode === 'feature'
    ? 'Admin inactive instruction-template editor lifecycle. This run does not test activation, teacher resolution, live generation, or provider calls.'
    : mode === 'layout'
      ? 'Admin template gallery, validation, and desktop/mobile draft layout. No template writes are performed.'
      : 'Unauthenticated Admin protection and authenticated template workspace availability.';
  return { scope, beforeAuth, steps };
}

export async function openCheckedPage(actor, route) {
  const { page, expect } = actor;
  const response = await page.goto(route, { waitUntil: 'networkidle' });
  expect(response).not.toBeNull();
  expect(response.status()).toBeLessThan(400);
  assertCheckedPageLocation(actor, route);
}

export function assertCheckedPageLocation({ page, origin, expect }, route) {
  const normalizePath = pathname => pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const expected = new URL(route, origin);
  const actual = new URL(page.url());
  expect(actual.origin).toBe(expected.origin);
  expect(normalizePath(actual.pathname)).toBe(normalizePath(expected.pathname));
  expect(actual.search).toBe(expected.search);
}

export async function assertPageFits({ page, expect }) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
}

export function quickCheckSteps({ checkPath, mobile = false, expectText }) {
  const steps = [
    { name: `open ${checkPath} and verify clean desktop render`, run: async actor => {
      const { page, expect, capture } = actor;
      await openCheckedPage(actor, checkPath);
      if (expectText) await expect(page.getByText(expectText).first()).toBeVisible();
      expect(await page.evaluate(() => document.body.innerText.trim().length)).toBeGreaterThan(0);
      await assertPageFits(actor);
      await capture('desktop');
    } },
  ];
  if (mobile) {
    steps.push({ name: `verify ${checkPath} fits mobile 390px viewport`, run: async actor => {
      await actor.page.setViewportSize({ width: 390, height: 844 });
      await assertPageFits(actor);
      await actor.capture('mobile');
    } });
  }
  return steps;
}

export const roleJourneys = {
  admin: [
    { name: 'protected workspace shows the synthetic school', run: async ({ page, expect, capture }) => {
      await page.goto('/admin/dashboard');
      await expect(page.getByRole('heading', { name: 'Admin Dashboard', level: 1 })).toBeVisible();
      await expect(page.getByText('Demo Academy', { exact: true }).first()).toBeVisible();
      await capture('dashboard');
    } },
    { name: 'grading remark edit/discard leaves persisted policy unchanged', run: async ({ page, expect, capture }) => {
      await page.goto('/assessments/setup/grading-bands');
      const remark = page.getByRole('textbox', { name: 'Remark for tier 1' });
      await expect(remark).toBeVisible();
      const original = await remark.inputValue();
      await remark.fill(`${original} QA draft`);
      await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Discard', exact: true }).click();
      await expect(remark).toHaveValue(original);
      await page.reload();
      await expect(remark).toHaveValue(original);
      await capture('grading-discard');
    } },
  ],
  teacher: [
    { name: 'dependent selectors load the assigned live roster', run: async ({ page, expect, capture }) => {
      await page.goto('/assessments/exams/entry');
      await expect(page.getByText('No Students Selected')).toBeVisible();
      for (const [name, label] of teacherSelections) {
        const select = page.getByRole('combobox', { name, exact: true });
        await expect(select).toBeEnabled();
        await select.selectOption({ label });
      }
      await expect(page.getByRole('row', { name: /Alice Johnson/ }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Finalize Sheet' }).first()).toBeVisible();
      await capture('roster');
    } },
    { name: 'reload preserves selected context and roster without saving scores', run: async ({ page, expect, capture }) => {
      await page.reload();
      for (const [name, label] of teacherSelections) await expect(page.getByRole('combobox', { name, exact: true }).locator('option:checked')).toHaveText(label);
      await expect(page.getByRole('row', { name: /Alice Johnson/ }).first()).toBeVisible();
      await capture('roster-reloaded');
    } },
    { name: 'mobile roster stays within the page viewport', run: async ({ page, expect, capture }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByRole('combobox', { name: 'Session', exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
      await capture('roster-mobile');
    } },
    { name: 'teacher cannot open Admin template editing', run: async ({ page, expect, capture }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto('http://localhost:3102/academic/knowledge/templates');
      await expect(page.getByRole('heading', { name: /403 Forbidden.*Access Denied/i })).toBeVisible();
      await expect(page.getByRole('button', { name: 'New Template', exact: true })).toHaveCount(0);
      await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveCount(0);
      await capture('admin-denied');
    } },
  ],
  parent: [
    { name: 'parent workspace shows the linked synthetic pupil', run: async ({ page, expect, capture }) => {
      await page.goto('/');
      await expect(page.getByText('Term snapshot')).toBeVisible();
      await expect(page.getByText('Alice Johnson').first()).toBeVisible();
      await capture('workspace');
    } },
    { name: 'learning search handles matching, empty, and clear states', run: async ({ page, expect, capture }) => {
      await page.goto('/learning/topics');
      await expect(page.getByRole('heading', { name: 'Learning topics', exact: true })).toBeVisible();
      const search = page.getByRole('textbox', { name: 'Search topics', exact: true });
      await search.fill('Fractions');
      await expect(page.getByRole('heading', { name: 'Fractions in Everyday Life', exact: true })).toBeVisible();
      await capture('topic-match');
      await search.fill('qa-topic-that-does-not-exist');
      await expect(page.getByText(/No topics match/)).toBeVisible();
      await page.getByRole('button', { name: 'Clear search', exact: true }).click();
      await expect(search).toHaveValue('');
      await expect(page.getByRole('heading', { name: 'Fractions in Everyday Life', exact: true })).toBeVisible();
    } },
    { name: 'topic detail is reachable through its user-facing card', run: async ({ page, expect, capture, origin }) => {
      const link = page.getByRole('link').filter({ has: page.getByRole('heading', { name: 'Fractions in Everyday Life', exact: true }) });
      const target = new URL(await link.getAttribute('href'), origin);
      expect(target.origin).toBe(origin);
      expect(target.pathname).toMatch(/^\/learning\/topics\/[^/]+$/);
      await link.click();
      await page.waitForURL(url => url.pathname === target.pathname);
      // The list card contains the same title: require navigation and the detail H1.
      await expect(page.getByRole('heading', { name: 'Fractions in Everyday Life', exact: true, level: 1 })).toBeVisible();
      await capture('topic-detail');
      await page.reload();
      await expect(page).toHaveURL(url => url.pathname === target.pathname);
      await expect(page.getByRole('heading', { name: 'Fractions in Everyday Life', exact: true, level: 1 })).toBeVisible();
    } },
    { name: 'parent learning list remains readable on mobile', run: async ({ page, expect, capture }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/learning/topics');
      await expect(page.getByRole('heading', { name: 'Learning topics', exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
      await capture('topics-mobile');
    } },
  ],
};
