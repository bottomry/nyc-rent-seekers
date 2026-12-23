/**
 * Visible uncertainty & small-sample gate for the broadsheet housing audit.
 * Verifies 80-replicate 95% SDR confidence intervals render across geographies
 * and small-sample strata (e.g. Staten Island NYCHA) carry explicit warning markers.
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const appDir = join(root, "dist", "app");
const PORT = 18800;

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
  if (!cond) throw new Error(`UNCERTAINTY FAIL: ${msg}`);
}

async function main() {
  const server = startServer();
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle" });

    // Open Receipts drawer and verify 95% CI ranges appear
    await page.click("details.receipts > summary");
    await page.locator("#receipt-tbody tr").first().waitFor({ state: "visible" });
    const mnText = await page.locator("#receipt-tbody").innerText();
    assert(mnText.includes("[") && mnText.includes("–"), `expected 95% CI intervals in Manhattan table: ${mnText}`);
    assert(mnText.includes("NYCHA Public Housing"), "missing NYCHA row");

    // Switch to Staten Island and verify small-sample warning marker appears
    await page.click('[data-geo="staten_island"]');
    const siText = await page.locator("#receipt-tbody").innerText();
    assert(siText.includes("⚠"), `expected small-sample warning marker for Staten Island: ${siText}`);

    await browser.close();
  } finally {
    await new Promise((r) => server.close(r));
  }
  console.log(JSON.stringify({ ok: true, suite: "visible-uncertainty" }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
