import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, extname} from 'node:path';
import assert from 'node:assert/strict';

const root = resolve('dist/app');
const server = createServer(async (req, res) => {
  try {
    const file = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/\/$/, '/index.html'));
    if (!file.startsWith(root + '/')) throw Error();
    res.setHeader('Content-Type', ({'.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.geojson': 'application/json', '.html': 'text/html', '.svg': 'image/svg+xml'})[extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({headless: true});

try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  await page.goto(base + '/?view=protection');
  await page.locator('[data-testid=protection-gap]').waitFor();

  // 1. HUD out-of-pocket callout visible on Manhattan rent lens
  assert.match(await page.locator('[data-testid=hud-callout]').innerText(), /\$563\/mo/);
  assert.match(await page.locator('[data-testid=hud-callout]').innerText(), /\$1,905\/mo/);

  // 2. Arrival-year escalator updates Manhattan rent-stabilized median
  await page.click('[data-era="pre2000"]');
  assert.equal(await page.locator('[data-group=rent_stabilized]').innerText(), '$1,316');
  await page.click('[data-era="2021_2023"]');
  assert.equal(await page.locator('[data-group=rent_stabilized]').innerText(), '$2,728');
  assert.match(await page.locator('[data-testid=era-insight]').innerText(), /71\.4%/);
  await page.click('[data-era=all]');

  // 3. Income, Maintenance, and Phase-2 Historical/Housing Connect lenses
  await page.click('[data-lens=income]');
  assert.match(await page.locator('[data-testid=lens-income]').innerText(), /43\.1% at \$100k\+/);
  await page.click('[data-lens=maint]');
  assert.match(await page.locator('[data-testid=lens-maint]').innerText(), /3\+ issues/);
  await page.click('[data-lens=history]');
  const histText = await page.locator('[data-testid=lens-history]').innerText();
  assert.match(histText, /2017/);
  assert.match(histText, /2023/);
  assert.match(histText, /Housing Connect/);
  await page.click('[data-lens=rent]');

  // 4. 100-Apartment "Stock vs The Door" grid
  await page.click('[data-waffle-mode=door]');
  assert.match(await page.locator('[data-testid=waffle-caption]').innerText(), /71\.4%/);
  assert.equal(await page.locator('.waffle-grid .apt').count(), 100);

  // 5. Household Space Diagonal Lens + quick switch
  await page.click('[data-analysis=space]');
  await page.locator('[data-testid=space-diagonal-bar]').waitFor();
  assert.match(await page.locator('[data-testid=space-diagonal-bar]').innerText(), /27\.3% spare/);
  await page.click('[data-space-quick=rent_stabilized]');
  assert.match(await page.locator('.space-tri-legend').innerText(), /7\.6%/);

  // 6. Mobile zero-overflow check
  await page.setViewportSize({width: 390, height: 844});
  await page.click('[data-analysis=rents]');
  await page.locator('.waffle-grid').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  console.log('Intuition pumps: arrival-year, HUD split, lenses, 2017-2023 trend, Housing Connect, building grid, diagonal space and mobile passed');
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
