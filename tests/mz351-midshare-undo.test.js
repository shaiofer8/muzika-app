// MZ-351 (SPEC-midgame-share-card): when the mid-game share strip appears, "undo" and "next" keep their exact place.
// The strip appears right after a +1, exactly when a host may want to undo a wrong point, so nothing may move under
// the finger. Browser check (optional, like MZ-311): needs playwright (or playwright-core with MUZIKA_BROWSER).
// Matrix: RTL and LTR, the longest strip texts, iPhone SE and iPhone sizes, with and without a status line.
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
let pw = null;
try { pw = require("playwright"); } catch (e) { try { pw = require("playwright-core"); } catch (e2) { /* below */ } }
if (!pw) { console.log("browser acceptance: NOT RUN (playwright is missing)"); process.exit(0); }
const ROOT = path.join(__dirname, "..");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const LANGS = process.env.MZ351_LANGS ? process.env.MZ351_LANGS.split(",") : ["he", "ar", "en", "de", "vi", "hi", "ru"];
const SIZES = [[375, 667], [390, 844]];
function serve() {
  return new Promise((res) => {
    const s = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
      const f = path.join(ROOT, p); if (f.indexOf(ROOT) !== 0) { rsp.writeHead(403); return rsp.end(); }
      fs.readFile(f, (e, b) => { if (e) { rsp.writeHead(404); return rsp.end(); } rsp.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); rsp.end(b); });
    }).listen(0, "127.0.0.1", () => res(s));
  });
}
const rect = (page, sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }; }, sel);
const same = (a, b) => !!a && !!b && ["x", "y", "w", "h"].every((k) => Math.abs(a[k] - b[k]) < 0.6);
const overlap = (a, b) => !!a && !!b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
(async () => {
  let browser;
  try {
    browser = process.env.MUZIKA_BROWSER ? await pw.chromium.launch({ executablePath: process.env.MUZIKA_BROWSER, args: (process.env.MUZIKA_BROWSER_ARGS || "").split(" ").filter(Boolean) }) : await pw.chromium.launch();
  } catch (e) {
    try { browser = await pw.chromium.launch({ channel: "msedge" }); } catch (e2) { console.log("browser acceptance: NOT RUN (no browser: " + (e2.message || e2).split("\n")[0] + ")"); process.exit(0); }
  }
  const srv = await serve(); const port = srv.address().port;
  let checks = 0, bad = 0;
  for (const [w, h] of SIZES) for (const lang of LANGS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    await ctx.route("**/*", (r) => r.request().url().startsWith("http://127.0.0.1:" + port) ? r.continue() : r.abort());
    await ctx.addInitScript(() => { try { if (location.protocol === "http:") localStorage.setItem("muzika-howto-v2", "1"); } catch (e) { /* frames */ } });
    const page = await ctx.newPage(); const errs = [];
    page.on("pageerror", (e) => { if (!/localStorage/.test(String(e))) errs.push(String(e)); });
    await page.goto("http://127.0.0.1:" + port + "/?lang=" + lang, { waitUntil: "load" }); await page.waitForTimeout(1000);
    const round = () => page.evaluate(() => window.MuzikaApp.getRound());
    const nextN = async (n) => { const goal = (await round()) + n; for (let i = 0; i < 40 && (await round()) < goal; i++) { await page.click("#primaryBtn"); await page.waitForTimeout(250); } };
    for (const scen of ["no-status", "status"]) {
      if (scen === "status") { await page.evaluate(() => window.MuzikaMatchCore.requestRematch(() => true)); await page.waitForTimeout(300); }
      await nextN(2); await page.click(".team-chip-plus"); await nextN(3); await page.waitForTimeout(300);
      const undoA = await rect(page, "#undoBtn"), nextA = await rect(page, "#primaryBtn");
      const statusText = await page.evaluate(() => document.getElementById("matchStatusText").textContent);
      await page.click(".team-chip-plus"); await page.waitForTimeout(400);
      const shown = await page.evaluate(() => { const s = document.getElementById("midShare"); return !!s && !s.hidden; });
      const undoB = await rect(page, "#undoBtn"), nextB = await rect(page, "#primaryBtn"), strip = await rect(page, "#midShare");
      checks++;
      const problems = [];
      if (!shown) problems.push("strip not shown");
      if (!same(undoA, undoB)) problems.push("undo moved");
      if (!same(nextA, nextB)) problems.push("next moved");
      if (overlap(strip, undoB)) problems.push("strip overlaps undo");
      if ((scen === "status") !== !!statusText) problems.push("scenario setup");
      if (errs.length) problems.push("page error " + errs[0]);
      if (problems.length) { bad++; console.log("FAIL " + w + "x" + h + " " + lang + " " + scen + ": " + problems.join(", ") + " " + JSON.stringify({ undoA, undoB })); }
      else console.log("ok: " + w + "x" + h + " " + lang + " " + scen);
    }
    await ctx.close();
  }
  console.log("MZ-351 UNDO STAYS: " + checks + " scenarios, " + bad + " failed");
  await browser.close(); srv.close();
  process.exitCode = bad ? 1 : 0;
})().catch((e) => { console.log("MZ-351 ERROR: " + (e && e.stack || e)); process.exit(1); });
