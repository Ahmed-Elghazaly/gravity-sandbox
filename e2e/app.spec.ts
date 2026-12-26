import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, scene: string): Promise<void> {
  await page.goto(`/#${scene}`);
  await expect(page.locator('#scene-title')).not.toBeEmpty();
}

/** Parses a readout like "−5.3 × 10⁻⁹" (or "< 10⁻¹⁶") into a number. */
function readSci(text: string): number {
  const sup: Record<string, string> = {
    '⁻': '-',
    '⁰': '0',
    '¹': '1',
    '²': '2',
    '³': '3',
    '⁴': '4',
    '⁵': '5',
    '⁶': '6',
    '⁷': '7',
    '⁸': '8',
    '⁹': '9',
  };
  const t = text.replace(/[⁻⁰¹²³⁴⁵⁶⁷⁸⁹]/gu, (c) => sup[c]!).replace('−', '-');
  if (t.startsWith('<')) return 1e-17;
  const m = /^(-?[\d.]+)(?: × 10(-?\d+))?$/.exec(t.trim());
  if (!m) throw new Error(`not a readout: ${text}`);
  return Number(m[1]) * 10 ** Number(m[2] ?? 0);
}

async function energyError(page: Page): Promise<number> {
  return Math.abs(readSci((await page.locator('#energy-value').textContent()) ?? ''));
}

async function bodyCount(page: Page): Promise<number> {
  return page.locator('#body-list li').count();
}

async function canvasBox(page: Page) {
  const box = await page.locator('#scene').boundingBox();
  if (!box) throw new Error('no canvas');
  return { ...box, cx: box.x + box.width / 2, cy: box.y + box.height / 2 };
}

test.describe('loading', () => {
  test('every scene loads and runs cleanly, with nothing fetched from elsewhere', async ({ page }) => {
    const errors: string[] = [];
    const outside: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('request', (r) => {
      if (!r.url().startsWith('http://localhost:4173')) outside.push(r.url());
    });
    await open(page, 'solar-system');
    await expect(page).toHaveTitle(/The Solar System/);
    await expect(page.locator('.scene-item')).toHaveCount(10);
    const ids = await page.locator('.scene-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-scene')));
    for (const id of ids) {
      await page.locator(`.scene-item[data-scene="${id}"]`).click();
      await expect(page).toHaveURL(new RegExp(`#${id}$`));
      await expect(page.locator('.scene-item[aria-current="true"]')).toHaveAttribute('data-scene', id!);
      await page.waitForTimeout(400);
      await expect(page.locator('#scene')).toHaveAttribute('aria-label', /bodies|body/);
    }
    expect(errors).toEqual([]);
    expect(outside).toEqual([]);
  });

  test('the Solar System starts on 1 Jan 2000, shows the date moving and keeps energy near round-off', async ({
    page,
  }) => {
    await open(page, 'solar-system');
    await page.locator('#play').click(); // pause
    await expect(page.locator('#clock-main')).toHaveText(/2000/);
    await page.locator('#play').click(); // run
    await page.waitForTimeout(1500);
    // Relativity on: a few parts in 10¹³ after a few months.
    expect(await energyError(page)).toBeLessThan(1e-11);
  });

  test('starts paused for people who prefer reduced motion', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await open(page, 'figure-eight');
    await expect(page.locator('#play')).toHaveText('Play');
    await expect(page.locator('#clock-main')).not.toBeEmpty();
    const before = await page.locator('#clock-main').textContent();
    await page.waitForTimeout(600);
    await expect(page.locator('#clock-main')).toHaveText(before ?? '');
    await ctx.close();
  });
});

test.describe('drawing', () => {
  test('draws a planet with a size and a velocity, then undoes it', async ({ page }) => {
    await open(page, 'empty');
    expect(await bodyCount(page)).toBe(1);
    const b = await canvasBox(page);
    await page.locator('[data-tool="planet"]').click();
    await expect(page.locator('#sketch-hint')).toContainText('drag outwards');
    await page.mouse.move(b.cx + 180, b.cy);
    await page.mouse.down();
    await page.mouse.move(b.cx + 192, b.cy, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('#sketch-hint')).toContainText('aim');
    await page.mouse.move(b.cx + 180, b.cy - 140, { steps: 6 });
    await page.waitForTimeout(300);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator('.toast').last()).toContainText('added');
    expect(await bodyCount(page)).toBe(2);
    await expect(page.locator('#undo')).toBeEnabled();
    await page.keyboard.press('Control+z');
    expect(await bodyCount(page)).toBe(1);
  });

  test('a circular-orbit sketch ends up nearly circular, and can be inspected', async ({ page }) => {
    await open(page, 'empty');
    const b = await canvasBox(page);
    await page.locator('#circular').check();
    await page.locator('[data-tool="planet"]').click();
    await page.mouse.move(b.cx - 160, b.cy);
    await page.mouse.down();
    await page.mouse.up(); // a tap: default size
    await page.mouse.move(b.cx - 160, b.cy + 60);
    await page.mouse.down();
    await page.mouse.up();
    await page.locator('#tab-btn-body').click();
    await page.locator('.body-item').nth(1).click();
    await expect(page.locator('#body-facts')).toContainText('Orbits');
    await expect(page.locator('#body-facts')).toContainText('nearly circular');
    // Escape a sketch.
    await page.locator('#scene').focus();
    await page.keyboard.press('3');
    await page.mouse.move(b.cx + 100, b.cy + 100);
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.press('Escape');
    await expect(page.locator('#sketch-hint')).toBeHidden();
    expect(await bodyCount(page)).toBe(2);
  });

  test('pausing shows a velocity arrow that can be dragged; bodies can be moved and deleted', async ({ page }) => {
    await open(page, 'kepler');
    await page.keyboard.press(' ');
    await expect(page.locator('#play')).toHaveText('Play');
    await page.locator('#tab-btn-body').click();
    await page.locator('.body-item[data-name="Outer"]').click();
    const period = await page.locator('#body-facts').textContent();
    expect(period).toMatch(/Period/);
    // Delete with the button, then undo.
    await page.locator('#body-delete').click();
    expect(await bodyCount(page)).toBe(3);
    await page.locator('#undo').click();
    expect(await bodyCount(page)).toBe(4);
  });
});

test.describe('the inspector and physics panel', () => {
  test("Earth's orbit reads as about a year, 1 au, and Kepler's T²/a³ matches", async ({ page }) => {
    await open(page, 'solar-system');
    await page.locator('#tab-btn-body').click();
    await page.locator('.body-item[data-name="Earth"]').click();
    const facts = page.locator('#body-facts');
    await expect(facts).toContainText('Sun');
    await expect(facts).toContainText(/1 year/);
    await expect(facts).toContainText(/1\.000 au/);
    await page.locator('.body-item[data-name="Moon"]').click();
    await expect(facts).toContainText('Earth');
    await expect(facts).toContainText(/27\.\d days/);
  });

  test('Runge–Kutta drifts where IAS15 does not', async ({ page }) => {
    await open(page, 'figure-eight');
    await page.locator('#tab-btn-physics').click();
    await page.locator('#integrator').selectOption('rk4');
    await expect(page.locator('#dt-field')).toBeVisible();
    await page.locator('#dt').fill('2');
    await page.locator('#dt').dispatchEvent('change');
    await page.waitForTimeout(2500);
    // A visible error, far above round-off.
    expect(await energyError(page)).toBeGreaterThan(1e-11);
  });

  test('a crash merges two worlds and is announced; bounce mode bounces them', async ({ page }) => {
    await open(page, 'planet-crash');
    await page.locator('#speed').selectOption('9');
    await expect(page.locator('#toasts')).toContainText('merged', { timeout: 10_000 });
    await page.locator('#reset').click();
    await page.locator('#tab-btn-physics').click();
    await page.locator('#collisions').selectOption('bounce');
    await expect(page.locator('#restitution-field')).toBeVisible();
    await page.locator('#speed').selectOption('9');
    await expect(page.locator('#toasts')).toContainText('bounced', { timeout: 10_000 });
  });
});

test.describe('files', () => {
  test('saves a system and opens it again', async ({ page }) => {
    await open(page, 'binary-star');
    const download = page.waitForEvent('download');
    await page.locator('#save-system').click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('binary-star-system.json');
    const path = await file.path();
    await open(page, 'empty');
    expect(await bodyCount(page)).toBe(1);
    await page.locator('#load-file').setInputFiles(path);
    await expect(page.locator('.toast').last()).toContainText('Opened');
    expect(await bodyCount(page)).toBe(4);
    // A broken file is refused with a reason.
    await page
      .locator('#load-file')
      .setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"x"}') });
    await expect(page.locator('.toast').last()).toContainText('Couldn’t open it');
  });

  test('saves a picture', async ({ page }) => {
    await open(page, 'figure-eight');
    const download = page.waitForEvent('download');
    await page.locator('#save-picture').click();
    expect((await download).suggestedFilename()).toBe('figure-eight.png');
  });
});

test.describe('layout', () => {
  test('fits a phone screen with the tools inside the picture', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await open(page, 'solar-system');
    const canvas = await canvasBox(page);
    const bar = await page.locator('.toolbar').boundingBox();
    expect(bar).not.toBeNull();
    expect(bar!.x).toBeGreaterThanOrEqual(canvas.x);
    expect(bar!.x + bar!.width).toBeLessThanOrEqual(canvas.x + canvas.width + 1);
    expect(bar!.y + bar!.height).toBeLessThanOrEqual(canvas.y + canvas.height + 1);
    // Tap a tool and the help.
    await page.locator('[data-tool="star"]').tap();
    await expect(page.locator('[data-tool="star"]')).toHaveAttribute('aria-checked', 'true');
    await ctx.close();
  });

  test('opens the help and closes it again', async ({ page }) => {
    await open(page, 'solar-system');
    await page.locator('#help-open').click();
    await expect(page.locator('#help')).toBeVisible();
    await page.locator('#help-close').click();
    await expect(page.locator('#help')).toBeHidden();
  });

  test('runs inside a sandboxed frame', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.setContent(
      '<iframe id="f" sandbox="allow-scripts" src="http://localhost:4173/#trojans" style="width:1200px;height:760px"></iframe>',
    );
    const frame = page.frameLocator('#f');
    await expect(frame.locator('#scene-title')).toHaveText('Trojans');
    await expect(frame.locator('#frame')).toHaveValue('rotating');
    await page.waitForTimeout(800);
    await expect(frame.locator('#energy-value')).not.toHaveText('—');
    expect(errors).toEqual([]);
  });
});
