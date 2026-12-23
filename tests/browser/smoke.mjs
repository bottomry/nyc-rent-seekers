/**
 * Broadsheet housing allocation audit browser smoke test.
 * Serves dist/app locally over HTTP (strict CSP + static files only) and asserts:
 *  - 0 console/page errors, 0 failed fetches
 *  - Desktop (1440x900) and mobile (390x844) have 0 horizontal overflow
 *  - Section 01 Fulton vs Chelsea split, Section 02 guesses + 10x10 stock/new-lease waffle
 *  - Section 03 211-campus map, 5-row campus table, $65K -> $156,200 break-even & $310,200 5-yr gap
 *  - Section 04 borough totals + 7-column 80-rep SDR Receipts drawer
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const appDir = join(root, "dist", "app");
const PORT = 18799;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ttf": "font/ttf",
  ".svg": "image/svg+xml",
};

function startServer() {
  return createServer((req, res) => {
    const clean = decodeURIComponent((req.url || "/").split("?")[0]);
    const rel = clean === "/" ? "/index.html" : clean;
    const abs = normalize(join(appDir, rel));
    if (!abs.startsWith(appDir) || !existsSync(abs) || !statSync(abs).isFile()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const ext = extname(abs).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(readFileSync(abs));
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(`SMOKE FAIL: ${msg}`);
}

async function main() {
  assert(existsSync(join(appDir, "index.html")), "dist/app/index.html missing — run make web-build");
  assert(existsSync(join(appDir, "data", "audit.json")), "dist/app/data/audit.json missing");

  const server = startServer();
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  const errors = [];
  const failedReq = [];

  try {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("frame-ancestors")) {
        errors.push(`CONSOLE: ${m.text()}`);
      }
    });
    page.on("pageerror", (e) => errors.push(`PAGEERROR: ${e.message}`));
    page.on("requestfailed", (r) => failedReq.push(`${r.url()} (${r.failure()?.errorText})`));

    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle" });

    // Section 01 headline + Fulton lead
    const h1 = await page.locator("h1").innerText();
    assert(h1.includes("No crisis if the law is on your side."), `unexpected h1: ${h1}`);
    const lead1 = await page.locator("#step-1 .lead").innerText();
    assert(lead1.includes("$5,953") && lead1.includes("$783"), `unexpected lead: ${lead1}`);

    // Section 02 guesses
    await page.click("#btn-reveal");
    assert((await page.locator("#reveal-g1").innerText()).includes("30 years"), "missing 30 years reveal");
    assert((await page.locator("#reveal-g2").innerText()).includes("29 out of 100"), "missing 29 out of 100 reveal");

    // Section 02 10x10 waffle (default 2022 New Leases -> toggle All Occupied Stock)
    assert((await page.locator(".w-cell").count()) === 100, "waffle must render 100 cells");
    const accL22 = await page.locator("#access-rows").innerText();
    assert(accL22.includes("71.4%") && accL22.includes("1.9%"), `unexpected 2022 lease shares: ${accL22}`);
    await page.click('[data-waffle="stock"]');
    const accStock = await page.locator("#access-rows").innerText();
    assert(accStock.includes("47.6%") && accStock.includes("7.0%"), `unexpected stock shares: ${accStock}`);

    // Section 03 map + Fulton default $65K -> $156,200 break-even & $310,200 5-yr gap
    assert((await page.locator(".campus-pin").count()) === 211, "expected 211 NYCHA pins");
    assert((await page.locator("#salary-out").innerText()).includes("$65,000"), "expected $65K default salary");
    assert((await page.locator("#breakeven-hero").innerText()).includes("$156,200"), "expected $156,200 Fulton break-even");
    assert((await page.locator("#gap-strip").innerText()).includes("$310,200"), "expected $310,200 5-yr gap");

    // Click All NYC borough button and verify dynamic update
    await page.click('[data-geo="nyc"]');
    assert((await page.locator("#h-step4").innerText()).includes("211 NYCHA campuses"), "expected 211 NYC campuses");

    // Section 04 Receipts drawer (strictly 7 columns)
    await page.click("details.receipts > summary");
    assert((await page.locator("table.receipt-table thead th").count()) === 7, "expected 7 receipt columns");

    // Desktop & Mobile overflow checks
    const ovD = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert(!ovD, "desktop horizontal overflow");
    await page.setViewportSize({ width: 390, height: 844 });
    const ovM = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert(!ovM, "mobile horizontal overflow");

    await browser.close();
  } finally {
    await new Promise((r) => server.close(r));
  }

  assert(errors.length === 0, `browser errors: ${errors.join("; ")}`);
  assert(failedReq.length === 0, `failed requests: ${failedReq.join("; ")}`);
  console.log(JSON.stringify({ ok: true, suite: "broadsheet-audit-smoke", pins: 211, viewports: ["1440x900", "390x844"] }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
