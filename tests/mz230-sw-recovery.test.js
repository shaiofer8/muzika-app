// MZ-230 - real-browser service-worker recovery acceptance (SPEC-offline-shell-recovery).
// Drives a real Chromium (Playwright) with real service workers against a loopback server.
//   node tests/mz230-sw-recovery.test.js            all scenarios (needs Playwright + a Chromium build)
// No browser available => prints BLOCKED and exits 2 (never reported as a pass).
"use strict";
const fs = require("fs"), path = require("path"), http = require("http"), assert = require("assert");

const ROOT = path.join(__dirname, "..");
const SW_SRC = fs.readFileSync(path.join(ROOT, "service-worker.js"), "utf8");
const CUR = /const CACHE_NAME = "([^"]+)"/.exec(SW_SRC)[1];
const SHELL = (/APP_SHELL = \[([\s\S]*?)\]/.exec(SW_SRC)[1].match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".xml": "application/xml", ".txt": "text/plain" };

const { execFileSync } = require("child_process");
let SW_V46 = null;
try { SW_V46 = execFileSync("git", ["show", "845777a:service-worker.js"], { cwd: ROOT, encoding: "utf8" }); } catch (e) { /* fall back below */ }
if (!SW_V46 || SW_V46.indexOf('const CACHE_NAME = "muzika-app-v46"') < 0) {
  try { SW_V46 = execFileSync("git", ["show", "origin/main:service-worker.js"], { cwd: ROOT, encoding: "utf8" }); } catch (e) { SW_V46 = null; }
}
if (SW_V46 && SW_V46.indexOf('const CACHE_NAME = "muzika-app-v46"') < 0) SW_V46 = null;

let pw = null;
try { pw = require("playwright"); } catch (e) { /* reported as BLOCKED below */ }

// Loopback server. srv.swOverride replaces service-worker.js; srv.fail is a Set of paths answered with a dropped connection.
function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
      if (srv.fail.has(p)) { req.socket.destroy(); return; }
      if (srv.hang.has(p)) { rsp.clientClosed = false; rsp.on("close", () => { if (!rsp.writableEnded) rsp.clientClosed = true; }); srv.hung.push(rsp); return; } // never answers (stalled connection)
      if (p === "/service-worker.js" && srv.swOverride) {
        rsp.writeHead(200, { "Content-Type": TYPES[".js"], "Cache-Control": "no-store" }); return rsp.end(srv.swOverride);
      }
      const f = path.join(ROOT, path.normalize(p));
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
      rsp.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-store" });
      fs.createReadStream(f).pipe(rsp);
    }).listen(0, "127.0.0.1", () => res(srv));
    srv.fail = new Set(); srv.hang = new Set(); srv.hung = []; srv.swOverride = null;
  });
}

const results = []; let failed = 0;
function check(ok, name) { results.push((ok ? "ok   - " : "FAIL - ") + name); if (!ok) failed++; }

async function newContext(browser, opts) {
  opts = opts || {};
  const ctx = await browser.newContext({ locale: opts.locale || "en-US", viewport: { width: opts.width || 360, height: 760 } });
  // Only the loopback server is reachable: YouTube, fonts and analytics are cut off (no real network).
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  // GA4 stand-in. ctx.ga: "ok" = gtag.js loads and the collect endpoint accepts hits, "fail" = gtag.js loads but every
  // hit fails, "none" = gtag.js never loads (window.gtag only queues into dataLayer). ctx.hits = hits GA4 accepted.
  ctx.ga = opts.ga || "ok"; ctx.hits = [];
  await ctx.route(/googletagmanager\.com\/gtag\/js/, (r) => (ctx.ga === "none" ? r.abort() : r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE_GTAG })));
  await ctx.route(/google-analytics\.com\/g\/collect/, (r) => {
    if (ctx.ga !== "ok") return r.abort();
    const q = new URL(r.request().url()).searchParams; ctx.hits.push({ name: q.get("en"), sw: q.get("sw"), delivery: q.get("delivery"), count: q.get("count") });
    return r.fulfill({ status: 204, body: "" });
  });
  return ctx;
}
// Behaves like gtag.js for event_callback: called after the hit was sent, or anyway once event_timeout expires.
const FAKE_GTAG = `(function () {
  var dl = window.dataLayer = window.dataLayer || [];
  function handle(a) {
    a = Array.prototype.slice.call(a); if (a[0] !== "event") return;
    var name = a[1], p = a[2] || {}, cb = p.event_callback, fired = false;
    function fire() { if (!fired && typeof cb === "function") { fired = true; cb(); } }
    var q = "en=" + encodeURIComponent(name) + "&sw=" + encodeURIComponent(p.sw || "") + "&delivery=" + encodeURIComponent(p.delivery || "") + "&count=" + encodeURIComponent(p.count || "");
    fetch("https://www.google-analytics.com/g/collect?" + q, { method: "POST", keepalive: true }).then(function (r) { if (r.ok) fire(); }).catch(function () {});
    setTimeout(fire, p.event_timeout || 2000);
  }
  for (var i = 0; i < dl.length; i++) handle(dl[i]);
  var push = dl.push; dl.push = function () { for (var j = 0; j < arguments.length; j++) handle(arguments[j]); return push.apply(dl, arguments); };
})();`;
const SWV = CUR.replace("muzika-app-", "");
const booted = "document.readyState==='complete' && typeof window.MuzikaScore==='object' && typeof window.MuzikaApp==='object' && !!document.querySelector('.team-chip-plus')";
async function waitBoot(page, ms) {
  try { await page.waitForFunction(booted, null, { timeout: ms || 8000 }); return true; } catch (e) { return false; }
}
async function controlled(page, base, q) {
  await page.goto(base + "/" + (q || ""), { waitUntil: "load" });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload({ waitUntil: "load" }); // second load is controlled by the worker
  return page.evaluate(() => !!navigator.serviceWorker.controller);
}
const missingNow = (page) => page.evaluate(([name, shell]) => caches.open(name).then((c) =>
  Promise.all(shell.map((u) => c.match(u).then((r) => (r ? null : u))))).then((a) => a.filter(Boolean)), [CUR, SHELL]);
const drop = (page, files) => page.evaluate(([name, list]) => caches.open(name).then((c) => Promise.all(list.map((u) => c.delete(u)))), [CUR, files]);

// GA4 calls seen by the page (gtag pushes its arguments to dataLayer; the real gtag.js is cut off by the route).
const gaEvents = (page) => page.evaluate(() => (window.dataLayer || []).map((a) => Array.prototype.slice.call(a))
  .filter((a) => a[0] === "event").map((a) => ({ name: a[1], p: a[2] || {} }))).catch(() => []);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const exe = process.env.MUZIKA_BROWSER;
  let browser;
  try { browser = await pw.chromium.launch(exe ? { executablePath: exe } : {}); }
  catch (e) { try { browser = await pw.chromium.launch({ channel: "msedge" }); } catch (e2) { browser = null; } }
  if (!browser) { console.log("BROWSER ACCEPTANCE: BLOCKED (no Chromium build for Playwright) - not a pass"); process.exit(2); }
  const srv = await serve(); const base = "http://127.0.0.1:" + srv.address().port;
  try {
    // S1 normal open: installs, complete cache, offline reload from cache
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      check(await controlled(page, base), "S1 worker controls the page after first install");
      check(await waitBoot(page), "S1 app boots normally");
      check((await missingNow(page)).length === 0, "S1 every shell file precached in " + CUR);
      await ctx.setOffline(true); await page.reload({ waitUntil: "load" });
      check(await waitBoot(page), "S1 offline reload boots from the cache");
      await ctx.close();
    }
    // S2/S3 partial and full deletion, online: self-repair, no blank screen, cache complete again
    for (const [label, files] of [["S2 partial (app.js, share.js)", ["/app.js", "/share.js"]], ["S3 full (every shell entry)", SHELL]]) {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await drop(page, files);
      await page.reload({ waitUntil: "load" });
      check(await waitBoot(page), label + ": app boots after damage");
      check((await missingNow(page)).length === 0, label + ": cache repaired to complete");
      await ctx.setOffline(true); await page.reload({ waitUntil: "load" });
      check(await waitBoot(page), label + ": repaired cache works offline");
      await ctx.close();
    }
    // S4 damaged + offline: visible recovery page (not blank), then reconnect + retry recovers
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await drop(page, ["/style.css"]); await ctx.setOffline(true);
      await page.reload({ waitUntil: "load" });
      const text = await page.evaluate(() => document.body ? document.body.innerText : "");
      check(/Offline/i.test(text) && text.trim().length > 20, "S4 offline + damaged: a readable offline page, not a blank screen");
      const hasRetry = await page.evaluate(() => !!document.querySelector("button, a[href]"));
      check(hasRetry, "S4 offline page offers a retry control");
      await ctx.setOffline(false);
      // The offline page reloads itself on the "online" event; press its retry button if it has not yet.
      if (!(await waitBoot(page, 3000))) await page.evaluate(() => { const b = document.getElementById("retry"); if (b) b.click(); else location.reload(); }).catch(() => {});
      check(await waitBoot(page, 10000), "S4 reconnect + retry boots the app");
      check((await missingNow(page)).length === 0, "S4 cache complete after reconnect");
      await ctx.close();
    }
    // S5 network drops during recovery: no half shell served, cache not polluted; later recovery succeeds
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await drop(page, ["/app.js", "/score.js"]); srv.fail.add("/score.js");
      await page.reload({ waitUntil: "load" });
      const text = await page.evaluate(() => document.body ? document.body.innerText : "");
      const appScripts = await page.evaluate(() => typeof window.MuzikaApp);
      check(appScripts === "undefined" && /Offline/i.test(text), "S5 repair interrupted: a readable offline page, never a half-booted app");
      const miss = await missingNow(page);
      check(miss.indexOf("/score.js") >= 0, "S5 failed file is not faked into the cache");
      srv.fail.clear(); await page.reload({ waitUntil: "load" });
      check(await waitBoot(page), "S5 next launch after the network returns boots");
      check((await missingNow(page)).length === 0, "S5 cache complete after retry");
      await ctx.close();
    }
    // S6 several windows open at once on a damaged cache: all boot, one repair
    {
      const ctx = await newContext(browser); const first = await ctx.newPage();
      await controlled(first, base); await waitBoot(first);
      await drop(first, ["/app.js", "/i18n.js", "/style.css"]);
      const pages = [first, await ctx.newPage(), await ctx.newPage()];
      await Promise.all(pages.map((p, i) => (i === 0 ? p.reload({ waitUntil: "load" }) : p.goto(base + "/", { waitUntil: "load" }))));
      const ok = await Promise.all(pages.map((p) => waitBoot(p, 10000)));
      check(ok.every(Boolean), "S6 three windows opened together all boot (" + ok.join(",") + ")");
      check((await missingNow(first)).length === 0, "S6 cache complete after concurrent opens");
      await ctx.close();
    }
    // S7 worker generation switch: a new CACHE_NAME installs, old generation removed after all windows close; user data kept (S8)
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await page.evaluate(() => { localStorage.setItem("mz230-probe", "keep-me"); });
      const before = await page.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; });
      const next = CUR.replace(/(\d+)$/, (n) => String(Number(n) + 1));
      srv.swOverride = SW_SRC.replace('const CACHE_NAME = "' + CUR + '"', 'const CACHE_NAME = "' + next + '"');
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
      await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !!(r.waiting || (r.active && r.active.scriptURL && !r.installing))), null, { timeout: 8000 });
      await page.close();
      const page2 = await ctx.newPage(); await page2.goto(base + "/", { waitUntil: "load" });
      await page2.reload({ waitUntil: "load" });
      check(await waitBoot(page2), "S7 app boots on the new worker generation");
      const names = await page2.evaluate(() => caches.keys());
      check(names.indexOf(next) >= 0 && names.indexOf(CUR) < 0, "S7 new generation cache present, old one removed: " + JSON.stringify(names));
      const after = await page2.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; });
      const lost = Object.keys(before).filter((k) => !(k in after));
      const changed = Object.keys(before).filter((k) => k in after && after[k] !== before[k]);
      check(after["mz230-probe"] === "keep-me" && lost.length === 0, "S8 no localStorage entry lost across the generation switch (lost: " + JSON.stringify(lost) + ", rewritten by the app: " + JSON.stringify(changed) + ")");
      srv.swOverride = null;
      await ctx.close();
    }
    // S8b user data survives a damage + repair cycle
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await page.evaluate(() => { document.querySelector(".team-chip-plus").click(); localStorage.setItem("mz230-probe", "keep-me"); });
      const before = await page.evaluate(() => Object.keys(localStorage).sort());
      const score = await page.evaluate(() => document.querySelector(".team-chip-score") && document.querySelector(".team-chip-score").textContent);
      await drop(page, ["/score.js", "/sessionStore.js"]); await page.reload({ waitUntil: "load" });
      await waitBoot(page);
      const after = await page.evaluate(() => Object.keys(localStorage).sort());
      const probe = await page.evaluate(() => localStorage.getItem("mz230-probe"));
      const score2 = await page.evaluate(() => document.querySelector(".team-chip-score") && document.querySelector(".team-chip-score").textContent);
      check(probe === "keep-me" && before.every((k) => after.indexOf(k) >= 0), "S8b no localStorage key lost by damage + repair");
      check(score === score2, "S8b team score kept across damage + repair (" + score + " -> " + score2 + ")");
      await ctx.close();
    }
    // S9/S10 Hebrew and English at 320/360/412: repair then a playable round from the real catalog
    for (const [locale, q] of [["he-IL", "?lang=he"], ["en-US", "?lang=en"]]) {
      for (const width of [320, 360, 412]) {
        const ctx = await newContext(browser, { locale, width }); const page = await ctx.newPage();
        await controlled(page, base, q); await waitBoot(page);
        await drop(page, ["/app.js", "/songs/he.js", "/lang.js"]);
        await page.goto(base + "/" + q, { waitUntil: "load" });
        const tag = locale + "@" + width;
        check(await waitBoot(page), "S9 " + tag + " boots after repair");
        const dir = await page.evaluate(() => document.documentElement.dir || "ltr");
        check(locale === "he-IL" ? dir === "rtl" : dir !== "rtl", "S9 " + tag + " direction " + dir);
        const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
        check(fits, "S9 " + tag + " no horizontal overflow");
        await page.evaluate(() => { const b = Array.from(document.querySelectorAll("button")).find((x) => x.offsetParent); if (b) b.click(); });
        const song = await page.waitForFunction(() => { const h = document.getElementById("songTitle"); const t = h ? h.textContent.trim() : ""; return t && t !== "—" ? t : null; }, null, { timeout: 6000 }).then((h) => h.jsonValue()).catch(() => null);
        check(!!song, "S10 " + tag + " a round starts with a catalog song (" + song + ")");
        await ctx.close();
      }
    }
    // S12 damaged cache while a NEWER generation is already live: no permanent offline screen, the app comes back
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await drop(page, ["/app.js"]);
      const next = CUR.replace(/(\d+)$/, (n) => String(Number(n) + 7));
      srv.swOverride = SW_SRC.replace('const CACHE_NAME = "' + CUR + '"', 'const CACHE_NAME = "' + next + '"');
      await page.reload({ waitUntil: "load" });
      check(await waitBoot(page, 15000), "S12 damaged old generation + newer deploy: app boots on its own (no stuck offline page)");
      const names = await page.evaluate(() => caches.keys());
      check(names.indexOf(CUR) < 0, "S12 damaged old generation cache retired: " + JSON.stringify(names));
      srv.swOverride = null;
      await ctx.close();
    }
    // S13 only an optional file (icon) is gone and the network is down: the app still opens from the cache
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await drop(page, ["/icons/icon-512.png", "/manifest.json"]); await ctx.setOffline(true);
      await page.reload({ waitUntil: "load" });
      check(await waitBoot(page), "S13 icon + manifest missing, offline: app still opens");
      await ctx.close();
    }
    // S14 a shell file evicted AFTER the page loaded is repaired on its next request (no 503 while online)
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await drop(page, ["/share.js"]);
      const status = await page.evaluate(() => fetch("/share.js").then((r) => r.status));
      check(status === 200, "S14 evicted-after-load shell file served after repair (status " + status + ")");
      check((await missingNow(page)).length === 0, "S14 cache complete again");
      await ctx.close();
    }
    // S15 a stalled download during repair does not freeze later launches forever
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await drop(page, ["/app.js"]); srv.hang.add("/app.js");
      const t0 = Date.now();
      await page.reload({ waitUntil: "load", timeout: 60000 }).catch(() => {});
      const waited = Date.now() - t0;
      const text = await page.evaluate(() => document.body ? document.body.innerText : "").catch(() => "");
      check(waited < 45000 && /Offline/i.test(text), "S15 stalled repair gives up with the offline page (" + waited + " ms)");
      srv.hang.clear(); srv.hung.splice(0).forEach((r) => { try { r.destroy(); } catch (e) {} });
      await page.reload({ waitUntil: "load" });
      check(await waitBoot(page, 15000), "S15 next launch after the stall boots");
      await ctx.close();
    }
    // S16 a timed-out repair is really cancelled: its request is aborted, a late server answer is never
    // written, and it cannot collide with the next repair
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      await drop(page, ["/app.js"]); srv.hang.add("/app.js");
      await page.reload({ waitUntil: "load", timeout: 60000 }).catch(() => {});
      const stale = srv.hung.splice(0);
      await new Promise((r) => setTimeout(r, 500));
      check(stale.length > 0 && stale.every((r) => r.clientClosed), "S16 timed-out repair download aborted by the worker (" + stale.length + " request(s), closed by client: " + stale.map((r) => r.clientClosed).join(",") + ")");
      // A new repair runs and completes while the stale requests are still open on the server.
      srv.hang.clear();
      await page.reload({ waitUntil: "load" });
      check(await waitBoot(page, 15000), "S16 new repair after the timeout boots the app");
      // The server now answers the stale requests late, with bytes that must never reach the cache.
      stale.forEach((r) => { try { r.writeHead(200, { "Content-Type": TYPES[".js"] }); r.end("/* STALE LATE WRITE */"); } catch (e) {} });
      await new Promise((r) => setTimeout(r, 1500));
      const body = await page.evaluate((name) => caches.open(name).then((c) => c.match("/app.js")).then((r) => (r ? r.text() : "")), CUR);
      check(body.length > 1000 && body.indexOf("STALE LATE WRITE") < 0, "S16 late answer to a timed-out repair never written to the cache (app.js " + body.length + " bytes)");
      await page.reload({ waitUntil: "load" });
      check(await waitBoot(page), "S16 app still boots after the late answer");
      await ctx.close();
    }
    // S17 real production worker v46 with a damaged cache and three windows open, then this version is deployed
    if (!SW_V46) check(false, "S17 production v46 worker source not found in git (845777a or origin/main)");
    else {
      const ctx = await newContext(browser); const first = await ctx.newPage();
      srv.swOverride = SW_V46;
      await controlled(first, base); await waitBoot(first);
      const v46ok = await first.evaluate(() => caches.keys());
      check(v46ok.indexOf("muzika-app-v46") >= 0, "S17 production v46 installed: " + JSON.stringify(v46ok));
      await first.evaluate(() => localStorage.setItem("mz230-v46-probe", "keep-me"));
      await first.evaluate(() => caches.open("muzika-app-v46").then((c) => Promise.all(["/app.js", "/i18n.js", "/style.css"].map((u) => c.delete(u)))));
      const pages = [first, await ctx.newPage(), await ctx.newPage()];
      await Promise.all(pages.map((p, i) => (i === 0 ? p.reload({ waitUntil: "load" }) : p.goto(base + "/", { waitUntil: "load" }))));
      const v46status = await Promise.all(pages.map((p) => p.evaluate(() => fetch("/app.js").then((r) => r.status))));
      const blank = await Promise.all(pages.map((p) => waitBoot(p, 3000)));
      check(v46status.every((x) => x === 503) && blank.every((x) => !x), "S17 baseline: damaged v46 fails closed in all 3 windows (app.js " + v46status.join(",") + ", booted " + blank.join(",") + ")");
      // Deploy this version. The open windows' next navigation fetches the new worker, which installs and waits.
      srv.swOverride = null;
      await Promise.all(pages.map((p) => p.reload({ waitUntil: "load" }).catch(() => {})));
      let waiting = false;
      for (let i = 0; i < 40 && !waiting; i++) {
        waiting = await first.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !!(r && r.waiting && r.waiting.state === "installed")));
        if (!waiting) await new Promise((r) => setTimeout(r, 500));
      }
      check(waiting, "S17 new worker installed next to the damaged v46 while 3 windows are open");
      // The player closes the app (every window), then opens it again.
      for (const p of pages) await p.close();
      const again = await ctx.newPage();
      await again.goto(base + "/", { waitUntil: "load" });
      let booted = await waitBoot(again, 15000);
      if (!booted) { await again.reload({ waitUntil: "load" }); booted = await waitBoot(again, 15000); }
      check(booted, "S17 after closing all windows and reopening, the app boots on the new version");
      const st = await again.evaluate(() => Promise.all([caches.keys(), navigator.serviceWorker.getRegistration().then((r) => r && r.active ? r.active.state : null), localStorage.getItem("mz230-v46-probe")]));
      check(st[0].indexOf("muzika-app-v46") < 0 && st[0].indexOf(CUR) >= 0, "S17 damaged v46 cache removed, " + CUR + " in place: " + JSON.stringify(st[0]));
      check(st[2] === "keep-me", "S17 user data kept across v46 -> " + CUR);
      check((await missingNow(again)).length === 0, "S17 new cache complete");
      // Three windows on the new version at once, one of them after fresh damage: all boot.
      await drop(again, ["/app.js", "/style.css"]);
      const more = [again, await ctx.newPage(), await ctx.newPage()];
      await Promise.all(more.map((p, i) => (i === 0 ? p.reload({ waitUntil: "load" }) : p.goto(base + "/", { waitUntil: "load" }))));
      const ok = await Promise.all(more.map((p) => waitBoot(p, 10000)));
      check(ok.every(Boolean), "S17 three windows on " + CUR + " with a damaged cache all boot (" + ok.join(",") + ")");
      await ctx.close();
    }
    // S18 telemetry: a repaired launch is reported once on the next good start, with the worker version
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page); await pause(2500);
      await drop(page, ["/app.js"]);
      await page.reload({ waitUntil: "load" }); await waitBoot(page); await pause(2500);
      let ev = await gaEvents(page);
      const rep = ev.filter((e) => e.name === "sw_repair");
      check(rep.length === 1 && rep[0].p.result === "ok" && rep[0].p.trigger === "navigation" && rep[0].p.missing === 1 && rep[0].p.count === 1,
        "S18 sw_repair ok/navigation/missing 1 reported: " + JSON.stringify(rep.map((e) => e.p)));
      check(rep.length === 1 && rep[0].p.sw === SWV, "S18 sw_repair carries the recording worker version " + SWV);
      check(ctx.hits.some((h) => h.name === "sw_repair" && h.sw === SWV && h.count === "1"), "S18 GA4 collect accepted the sw_repair hit before it was acknowledged");
      const st = ev.filter((e) => e.name === "sw_status")[0];
      check(!!st && st.p.sw === CUR.replace("muzika-app-", "") && st.p.controlled === true, "S18 sw_status carries the worker version: " + JSON.stringify(st && st.p));
      const leak = JSON.stringify(ev.filter((e) => /^sw_|^boot_/.test(e.name)));
      check(!/http|127\.0\.0\.1|\.js|muzika-app-/.test(leak), "S18 telemetry carries no URL, file name or cache name");
      await page.reload({ waitUntil: "load" }); await waitBoot(page); await pause(2500);
      ev = await gaEvents(page);
      check(ev.filter((e) => e.name === "sw_repair").length === 0, "S18 acknowledged records are not sent twice");
      await ctx.close();
    }
    // S19 telemetry: an offline page and the failed repair behind it are reported after reconnecting
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page); await pause(2500);
      await drop(page, ["/app.js"]); await ctx.setOffline(true);
      await page.reload({ waitUntil: "load" }).catch(() => {});
      await ctx.setOffline(false); await pause(500);
      await page.goto(base + "/", { waitUntil: "load" }); await waitBoot(page, 15000); await pause(2500);
      const ev = await gaEvents(page);
      const off = ev.filter((e) => e.name === "sw_offline_page");
      const rep = ev.filter((e) => e.name === "sw_repair").map((e) => e.p.result).sort();
      check(off.length === 1 && off[0].p.count >= 1, "S19 sw_offline_page reported after reconnect: " + JSON.stringify(off.map((e) => e.p)));
      check(rep.indexOf("ok") >= 0 && rep.some((r) => r === "offline" || r === "failed"), "S19 failed (offline) repair and later ok repair both reported: " + JSON.stringify(rep));
      await ctx.close();
    }
    // S20 boot watchdog, live: scripts load but app.js is broken (no worker can install): boot_stalled sent live, not twice
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      srv.fail.add("/app.js");
      await page.goto(base + "/", { waitUntil: "load" }).catch(() => {});
      await pause(16500);
      const ev = await gaEvents(page);
      const mark = await page.evaluate(() => localStorage.getItem("muzika-boot-stalled"));
      check(ev.some((e) => e.name === "boot_stalled" && e.p.delivery === "live" && e.p.sw === "none") && mark === "live|none", "S20 stalled boot (no worker) reported live with sw none after 15 s (marker " + mark + ")");
      srv.fail.clear();
      await page.reload({ waitUntil: "load" }); await waitBoot(page, 15000); await pause(2500);
      const ev2 = await gaEvents(page);
      const mark2 = await page.evaluate(() => localStorage.getItem("muzika-boot-stalled"));
      check(!ev2.some((e) => e.name === "boot_stalled") && mark2 === null, "S20 next good start does not resend a live report and clears the marker");
      await ctx.close();
    }
    // S21 boot watchdog, deferred: analytics itself is missing, so the next good start reports it
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      srv.fail.add("/app.js"); srv.fail.add("/analytics.js");
      await page.goto(base + "/", { waitUntil: "load" }).catch(() => {});
      await pause(16500);
      const mark = await page.evaluate(() => localStorage.getItem("muzika-boot-stalled"));
      check(mark === "1|none", "S21 stalled boot without analytics leaves the marker (" + mark + ")");
      srv.fail.clear();
      await page.reload({ waitUntil: "load" }); await waitBoot(page, 15000); await pause(2500);
      const ev = await gaEvents(page);
      check(ev.filter((e) => e.name === "boot_stalled" && e.p.delivery === "deferred" && e.p.sw === "none").length === 1 && ctx.hits.filter((h) => h.name === "boot_stalled").length === 1, "S21 next good start reports boot_stalled deferred once, accepted by GA4");
      check((await page.evaluate(() => localStorage.getItem("muzika-boot-stalled"))) === null, "S21 marker removed only after GA4 confirmed");
      await ctx.close();
    }
    // S23 two windows draining at the same time: one repair is counted exactly once in total
    {
      const ctx = await newContext(browser); const a = await ctx.newPage();
      await controlled(a, base); await waitBoot(a); await pause(2500);
      const b2 = await ctx.newPage(); await b2.goto(base + "/", { waitUntil: "load" }); await waitBoot(b2); await pause(2500);
      await drop(a, ["/app.js"]);
      await Promise.all([a.reload({ waitUntil: "load" }), b2.reload({ waitUntil: "load" })]);
      await Promise.all([waitBoot(a), waitBoot(b2)]); await pause(3000);
      const total = (await gaEvents(a)).concat(await gaEvents(b2)).filter((e) => e.name === "sw_repair").reduce((n, e) => n + (e.p.count || 0), 0);
      check(total === 1, "S23 concurrent drains count the repair once in total (" + total + ")");
      await ctx.close();
    }
    // S24 no provider (gtag missing): nothing is acknowledged, the record stays and is sent by a later page
    {
      const ctx = await newContext(browser); const a = await ctx.newPage();
      await controlled(a, base); await waitBoot(a); await pause(2500);
      await drop(a, ["/app.js"]);
      const noGa = await ctx.newPage();
      await noGa.addInitScript(() => { Object.defineProperty(window, "gtag", { get() { return undefined; }, set() {}, configurable: false }); });
      await noGa.goto(base + "/", { waitUntil: "load" }); await waitBoot(noGa); await pause(3000);
      await noGa.close();
      await a.reload({ waitUntil: "load" }); await waitBoot(a); await pause(3000);
      const rep = (await gaEvents(a)).filter((e) => e.name === "sw_repair");
      check(rep.length === 1 && rep[0].p.count === 1 && rep[0].p.result === "ok", "S24 record kept while GA4 was missing, sent by the next page: " + JSON.stringify(rep.map((e) => e.p)));
      await ctx.close();
    }
    // S25 delivery not confirmed (gtag.js loads but hits fail / gtag.js never loads): nothing is acknowledged,
    // even though the events reached the local dataLayer; the record is delivered once GA4 works again
    for (const mode of ["fail", "none"]) {
      const ctx = await newContext(browser, { ga: mode }); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page); await pause(2500);
      await drop(page, ["/app.js"]);
      await page.reload({ waitUntil: "load" }); await waitBoot(page); await pause(14000); // past CONFIRM_MS and gtag's own event_timeout
      const queued = (await gaEvents(page)).filter((e) => e.name === "sw_repair").length;
      check(queued === 1 && ctx.hits.length === 0, "S25/" + mode + " sw_repair reached the local queue only (dataLayer " + queued + ", GA4 hits " + ctx.hits.length + ")");
      ctx.ga = "ok";
      await page.reload({ waitUntil: "load" }); await waitBoot(page); await pause(3000);
      const got = ctx.hits.filter((h) => h.name === "sw_repair");
      check(got.length === 1 && got[0].count === "1" && got[0].sw === SWV, "S25/" + mode + " unconfirmed record kept and delivered once GA4 works: " + JSON.stringify(got));
      await page.reload({ waitUntil: "load" }); await waitBoot(page); await pause(3000);
      check(ctx.hits.filter((h) => h.name === "sw_repair").length === 1, "S25/" + mode + " confirmed record not sent again");
      await ctx.close();
    }
    // S26 a record made by the old worker keeps the old version after a newer worker takes over and drains it
    {
      const ctx = await newContext(browser, { ga: "none" }); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page); await pause(2500);
      await drop(page, ["/app.js"]);
      await page.reload({ waitUntil: "load" }); await waitBoot(page); await pause(14000); // repair recorded by SWV; drain ends unconfirmed, record back in the queue
      const nextName = CUR.replace(/(\d+)$/, (n) => String(Number(n) + 1));
      const nextV = nextName.replace("muzika-app-", "");
      srv.swOverride = SW_SRC.replace('const CACHE_NAME = "' + CUR + '"', 'const CACHE_NAME = "' + nextName + '"');
      await page.reload({ waitUntil: "load" });
      let waiting = false;
      for (let i = 0; i < 40 && !waiting; i++) {
        waiting = await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !!(r && r.waiting && r.waiting.state === "installed")));
        if (!waiting) await pause(500);
      }
      await pause(14000); // let this page's unconfirmed drain finish (a drain cut off mid-way re-queues after 60 s)
      await page.close(); await pause(1000);
      ctx.ga = "ok"; ctx.hits.length = 0;
      const again = await ctx.newPage();
      await again.goto(base + "/", { waitUntil: "load" }); await waitBoot(again, 15000); await pause(3000);
      const ev = await gaEvents(again);
      const st = ev.filter((e) => e.name === "sw_status")[0];
      const rep = ctx.hits.filter((h) => h.name === "sw_repair");
      check(waiting && st && st.p.sw === nextV, "S26 newer worker " + nextV + " controls the page: " + JSON.stringify(st && st.p));
      check(rep.length === 1 && rep[0].sw === SWV, "S26 old record delivered with its original version " + SWV + " (not " + nextV + "): " + JSON.stringify(rep));
      srv.swOverride = null;
      await ctx.close();
    }
    // S27 a stalled boot under a controlling worker is stamped with that worker's version
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page); await pause(2500);
      // app.js present in the cache but broken: no repair runs, the app never boots
      await page.evaluate((name) => caches.open(name).then((c) => c.put("/app.js", new Response("throw new Error('broken');", { headers: { "Content-Type": "text/javascript" } }))), CUR);
      await page.reload({ waitUntil: "load" }); await pause(17000);
      const mark = await page.evaluate(() => localStorage.getItem("muzika-boot-stalled"));
      const live = ctx.hits.filter((h) => h.name === "boot_stalled");
      check(mark === "live|" + SWV && live.length === 1 && live[0].sw === SWV && live[0].delivery === "live", "S27 stalled boot under " + SWV + " reported live with that version (marker " + mark + ", hits " + JSON.stringify(live) + ")");
      await ctx.close();
    }
    // S22 a normal start reports no stalled boot and no worker failure
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page); await pause(16500);
      const ev = await gaEvents(page);
      check(!ev.some((e) => e.name === "boot_stalled" || e.name === "sw_offline_page" || (e.name === "sw_repair" && e.p.result !== "ok")), "S22 normal start: no boot_stalled / offline / failed repair events");
      await ctx.close();
    }
    // S11 no repeated blank screen: five damage/relaunch cycles in a row
    {
      const ctx = await newContext(browser); const page = await ctx.newPage();
      await controlled(page, base); await waitBoot(page);
      let all = true;
      for (let i = 0; i < 5; i++) { await drop(page, [SHELL[(i * 3) % SHELL.length], SHELL[(i * 5 + 1) % SHELL.length]]); await page.reload({ waitUntil: "load" }); all = all && await waitBoot(page); }
      check(all, "S11 five damage + relaunch cycles, the app boots every time");
      await ctx.close();
    }
  } finally {
    await browser.close(); srv.close();
  }
  results.forEach((r) => console.log(r));
  console.log("\nSW RECOVERY BROWSER ACCEPTANCE: " + (failed ? "FAILED " + failed + "/" + results.length : "PASSED " + results.length + "/" + results.length));
  process.exit(failed ? 1 : 0);
}

if (!pw) { console.log("BROWSER ACCEPTANCE: BLOCKED (playwright not installed) - not a pass"); process.exit(2); }
run().catch((e) => { console.log("FAIL - harness error: " + (e && e.stack || e)); results.forEach((r) => console.log(r)); process.exit(1); });
