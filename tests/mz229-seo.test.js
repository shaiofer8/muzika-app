// MZ-229 (SPEC-seo-share-preview): share preview tags, per-language URLs, robots/sitemap, JSON-LD.
// Static checks always run. The browser part runs when Playwright is available (local static server, no network).
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), http = require("http"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const W = "https://muzika.sofrimyamim.com/";
let passed = 0, failed = 0;
const pending = [];
function test(name, fn) { pending.push({ name, fn }); }

const html = read("index.html");
const meta = (attr, key) => { const m = html.match(new RegExp("<meta " + attr + '="' + key.replace(/[:.]/g, "\\$&") + '" content="([^"]*)"')); return m && m[1]; };
const win = {}; vm.runInNewContext(read("i18n.js"), { window: win });
const CODES = Array.from(win.LANGS, (l) => l.code); // plain array: the vm realm has its own Array

test("title and description say what the game is, in the words people search", () => {
  const title = html.match(/<title>([^<]*)<\/title>/)[1];
  assert.ok(title.indexOf("מי מזהה את השיר") !== -1 && title.indexOf("משחק ניחוש שירים") !== -1, title);
  const d = meta("name", "description");
  assert.ok(d && d.length <= 160, "description <= 160 chars");
  assert.strictEqual(win.I18N.he.docTitle, title, "Hebrew docTitle matches the static title (lang.js rewrites it)");
  assert.ok(/song guessing/i.test(win.I18N.en.docTitle));
});
test("share preview: large 1200x630 image, absolute URLs, summary_large_image", () => {
  const img = meta("property", "og:image");
  assert.strictEqual(img, W + "og-image.png");
  assert.strictEqual(meta("name", "twitter:image"), img);
  assert.strictEqual(meta("property", "og:image:width"), "1200");
  assert.strictEqual(meta("property", "og:image:height"), "630");
  assert.ok(meta("property", "og:image:alt"));
  assert.strictEqual(meta("name", "twitter:card"), "summary_large_image");
  assert.strictEqual(meta("property", "og:url"), W);
  const png = fs.readFileSync(path.join(ROOT, "og-image.png"));
  assert.strictEqual(png.toString("ascii", 1, 4), "PNG");
  assert.strictEqual(png.readUInt32BE(16), 1200);
  assert.strictEqual(png.readUInt32BE(20), 630);
  assert.ok(png.length < 300 * 1024, "og-image.png under 300KB (" + png.length + ")");
});
test("hreflang: one per supported language + x-default, all absolute", () => {
  assert.strictEqual(CODES.length, 15);
  CODES.forEach((c) => assert.ok(html.indexOf('<link rel="alternate" hreflang="' + c + '" href="' + W + "?lang=" + c + '" />') !== -1, c));
  assert.ok(html.indexOf('<link rel="alternate" hreflang="x-default" href="' + W + '" />') !== -1);
  assert.ok(!/rel="canonical"/.test(html), "no static canonical: it would fold the language URLs into /");
});
test("robots.txt allows crawling and points to the sitemap; sitemap lists / and every language", () => {
  const robots = read("robots.txt");
  assert.ok(/^User-agent: \*$/m.test(robots) && /^Allow: \/$/m.test(robots) && !/^Disallow: \/\s*$/m.test(robots));
  assert.ok(robots.indexOf("Sitemap: " + W + "sitemap.xml") !== -1);
  const sm = read("sitemap.xml");
  assert.ok(sm.indexOf("<loc>" + W + "</loc>") !== -1);
  CODES.forEach((c) => assert.ok(sm.indexOf("<loc>" + W + "?lang=" + c + "</loc>") !== -1, c));
  assert.strictEqual((sm.match(/<url>/g) || []).length, CODES.length + 1);
});
test("JSON-LD is valid: free WebApplication game in the supported languages", () => {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(m);
  const ld = JSON.parse(m[1]);
  assert.strictEqual(ld["@type"], "WebApplication");
  assert.strictEqual(ld.applicationCategory, "GameApplication");
  assert.strictEqual(ld.offers.price, "0");
  assert.deepStrictEqual(ld.inLanguage, CODES);
  assert.strictEqual(ld.url, W);
});
test("service worker: shell version bumped; preview image, robots and sitemap stay out of the shell", () => {
  const sw = read("service-worker.js");
  assert.ok(Number(sw.match(/muzika-app-v(\d+)/)[1]) >= 46);
  const shell = sw.slice(sw.indexOf("const APP_SHELL"), sw.indexOf("];", sw.indexOf("const APP_SHELL")));
  ["og-image.png", "robots.txt", "sitemap.xml"].forEach((f) => assert.ok(shell.indexOf(f) === -1, f));
});

// ---- browser: ?lang= precedence (challenge > saved menu choice > URL > legacy > device) ----
let pw = null;
try { pw = require("playwright"); } catch (e) { /* browser part not run */ }
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".xml": "application/xml", ".txt": "text/plain" };
function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
      const f = path.join(ROOT, path.normalize(p));
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
      rsp.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(rsp);
    }).listen(0, "127.0.0.1", () => res(srv));
  });
}
async function open(browser, base, q, opts) {
  opts = opts || {};
  const ctx = await browser.newContext({ locale: opts.locale || "en-US", serviceWorkers: "block" });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  if (opts.saved) await ctx.addInitScript((v) => { try { localStorage.setItem("muzika-lang-v3", v); } catch (e) {} }, opts.saved);
  const p = await ctx.newPage();
  await p.goto(base + q, { waitUntil: "load" });
  await p.waitForFunction(() => document.title && document.documentElement.lang, null, { timeout: 5000 });
  const r = await p.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir, title: document.title,
    stored: localStorage.getItem("muzika-lang-v3"), challenge: !!(window.MuzikaChallenge && window.MuzikaChallenge.isChallenge) }));
  await ctx.close();
  return r;
}
if (pw) {
  let browser, srv, base;
  test("browser setup", async () => { srv = await serve(); base = "http://127.0.0.1:" + srv.address().port + "/"; browser = await pw.chromium.launch(); });
  test("English browser + /?lang=he: Hebrew page, rtl, Hebrew title, nothing saved, not a challenge", async () => {
    const r = await open(browser, base, "?lang=he");
    assert.strictEqual(r.lang, "he"); assert.strictEqual(r.dir, "rtl");
    assert.strictEqual(r.title, win.I18N.he.docTitle);
    assert.strictEqual(r.stored, null, "URL language is not saved as the player's choice");
    assert.strictEqual(r.challenge, false);
  });
  test("every supported language opens from its URL", async () => {
    for (const c of CODES) { const r = await open(browser, base, "?lang=" + c); assert.strictEqual(r.lang, c, c); }
  });
  test("a saved menu choice beats the URL", async () => {
    const r = await open(browser, base, "?lang=he", { saved: "en" });
    assert.strictEqual(r.lang, "en");
  });
  test("unsupported or garbage lang is ignored: device language", async () => {
    for (const q of ["?lang=xx", "?lang=%3Cscript%3E", "?lang="]) { const r = await open(browser, base, q); assert.strictEqual(r.lang, "en", q); }
  });
  test("/ in an English browser: English with the new English title (what a crawler sees on x-default)", async () => {
    const r = await open(browser, base, "");
    assert.strictEqual(r.lang, "en"); assert.strictEqual(r.title, win.I18N.en.docTitle);
  });
  test("challenge link language still wins over a saved choice", async () => {
    const r = await open(browser, base, "?seed=5&lang=fr&v=1", { saved: "en" });
    assert.strictEqual(r.lang, "fr"); assert.strictEqual(r.challenge, true);
  });
  test("browser teardown", async () => { await browser.close(); srv.close(); });
}

(async () => {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log("ok   - " + t.name); }
    catch (e) { failed++; console.log("FAIL - " + t.name + "\n       " + (e && e.message)); }
  }
  if (!pw) console.log("browser part: NOT RUN (playwright not available)");
  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();
