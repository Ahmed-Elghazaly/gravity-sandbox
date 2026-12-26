// Takes the README screenshots from a running `vite preview` (port 4173).
// Usage: node scripts/screenshots.mjs [chromium path]
import { chromium } from '@playwright/test';

const executablePath = process.argv[2] || process.env.CHROMIUM_PATH || undefined;
const base = 'http://localhost:4173/';
const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });

async function shot(name, scene, { wait = 4000, viewport = { width: 1280, height: 800 }, before, after } = {}) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.goto(`${base}#${scene}`);
  await page.waitForSelector('#scene-title');
  if (before) await before(page);
  await page.waitForTimeout(wait);
  if (after) await after(page);
  await page.screenshot({ path: `docs/images/${name}.jpg`, type: 'jpeg', quality: 86 });
  await page.close();
}

async function selectBody(page, name) {
  await page.click('#tab-btn-body');
  await page.click(`.body-item[data-name="${name}"]`);
}

await shot('hero', 'solar-system', {
  wait: 9000,
  after: async (page) => {
    await selectBody(page, 'Earth');
    await page.waitForTimeout(300);
  },
});
await shot('figure-eight', 'figure-eight', { wait: 6000 });
await shot('gravity-assist', 'gravity-assist', {
  before: async (page) => {
    await page.selectOption('#speed', '11');
  },
  wait: 1750,
  after: async (page) => {
    await page.keyboard.press(' ');
    await selectBody(page, 'Probe');
    await page.waitForTimeout(300);
  },
});
await shot('pythagorean', 'pythagorean', { wait: 9000 });
await shot('trojans', 'trojans', { wait: 7000 });
await shot('accretion', 'accretion', {
  before: async (page) => {
    await page.selectOption('#speed', '13');
  },
  wait: 9000,
});
await shot('kepler', 'kepler', {
  wait: 5000,
  after: async (page) => {
    await selectBody(page, 'Eccentric');
    await page.waitForTimeout(300);
  },
});
// Drawing: a planet being aimed, with its predicted path.
await shot('drawing', 'empty', {
  wait: 400,
  after: async (page) => {
    const box = await page.locator('#scene').boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.click('[data-tool="planet"]');
    await page.mouse.move(cx + 190, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 196, cy, { steps: 3 });
    await page.mouse.up();
    await page.mouse.move(cx + 120, cy - 150, { steps: 8 });
    await page.waitForTimeout(900);
  },
});
await shot('physics', 'figure-eight', {
  before: async (page) => {
    await page.click('#tab-btn-physics');
    await page.selectOption('#integrator', 'rk4');
    await page.fill('#dt', '1');
    await page.dispatchEvent('#dt', 'change');
  },
  wait: 7000,
});
await shot('phone', 'solar-system', { viewport: { width: 390, height: 844 }, wait: 4000 });
await browser.close();
