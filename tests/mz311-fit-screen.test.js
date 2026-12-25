"use strict";
// spec-player-controls CAP-4: the main screen fits without scrolling on common phone sizes.
// Usage: node tests/mz311-fit-screen.test.js [screenshot-dir]
const fs = require("fs"), path = require("path"), http = require("http");
const ROOT = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };
const SIZES = [[360, 640], [375, 667], [360, 740], [402, 700], [390, 763], [402, 812], [390, 844], [402, 874], [412, 915], [430, 932]];
const LANGS = ["he", "en", "de", "tr", "ja", "ru"];
const TITLE = { he: "\u05e9\u05dd \u05e9\u05d9\u05e8 \u05d0\u05e8\u05d5\u05da \u05de\u05d0\u05d5\u05d3 \u05e9\u05de\u05de\u05dc\u05d0 \u05e9\u05ea\u05d9 \u05e9\u05d5\u05e8\u05d5\u05ea", other: "A long song title that needs two lines on a phone" };
let pw;
try { pw = require("playwright"); } catch (e) { console.log("browser acceptance: NOT RUN (playwright is missing)"); process.exit(0); }

(async () => {
  const srv = http.createServer((q, r) => {
    const p = decodeURIComponent(q.url.split("?")[0]);
    const f = path.join(ROOT, p === "/" ? "index.html" : p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "Content-Type": (TYPES[path.extname(f)] || "application/octet-stream") + "; charset=utf-8" });
    fs.createReadStream(f).pipe(r);
  });
  await new Promise(ok => srv.listen(0, "127.0.0.1", ok));
  const base = "http://127.0.0.1:" + srv.address().port + "/";
  let browser;
  try { browser = await pw.chromium.launch(); } catch (e) { browser = await pw.chromium.launch({ channel: "msedge" }); }
  let failed = 0, checks = 0, fonts = 0;
  try {
    await Promise.all(LANGS.map(async lang => {
      const ctx = await browser.newContext({ serviceWorkers: "block", hasTouch: true, isMobile: true });
      await ctx.route("**/*", r => (r.request().url().startsWith(base) || /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(r.request().url())) ? r.continue() : r.abort());
      const page = await ctx.newPage();
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.goto(base + "?lang=" + lang, { waitUntil: "load" });
        for (const tip of [false, true]) {
          const m = await page.evaluate(async ({ tip, title }) => {
            await document.fonts.ready;
            const $ = id => document.getElementById(id);
            document.querySelectorAll(".modal-overlay, #howto").forEach(n => { n.hidden = true; });
            document.querySelectorAll("body > *").forEach(n => { if (getComputedStyle(n).position === "fixed") n.style.display = "none"; });
            $("songTitle").textContent = title; $("songArtist").textContent = "Artist name"; $("songYear").textContent = "2018";
            $("roundBadge").hidden = false; $("roundBadge").textContent = "1";
            $("playStatus").hidden = true; $("retryBtn").hidden = true;
            $("ytLink").hidden = false; $("hideSongBtn").hidden = false; $("roleTip").hidden = !tip;
            const d = document.documentElement;
            const shown = [...document.querySelectorAll(".controls button, .controls a, .team-bar, .video-frame, .role-tip")].filter(n => n.getClientRects().length);
            return {
              over: Math.max(d.scrollHeight, document.body.scrollHeight) - innerHeight, wide: d.scrollWidth - innerWidth,
              bottom: Math.round(Math.max(...shown.map(n => n.getBoundingClientRect().bottom)) - innerHeight),
              cut: shown.filter(n => n.matches(".share-btn, .yt-link") && n.scrollWidth > n.clientWidth + 1).map(n => n.id),
              small: shown.filter(n => n.matches("button, a") && n.getBoundingClientRect().height < 40).map(n => n.id),
              font: document.fonts.size ? [...document.fonts].filter(f => f.status === "loaded").length : 0,
              frame: Math.round($("videoFrame").getBoundingClientRect().height)
            };
          }, { tip, title: TITLE[lang] || TITLE.other });
          checks++; fonts = m.font;
          const ok = m.over <= 0 && m.wide <= 0 && m.bottom <= 0 && !m.cut.length && !m.small.length && m.frame >= 200;
          if (!ok) { failed++; console.log("FAIL - " + lang + " " + width + "x" + height + (tip ? " tip" : "") + " " + JSON.stringify(m)); }
          if (process.argv[2] && lang === "he" && width === 402) await page.screenshot({ path: path.join(process.argv[2], "fit-" + height + (tip ? "-tip" : "") + ".png") });
        }
      }
      await ctx.close();
    }));
  } finally { await browser.close(); srv.close(); }
  console.log("web font files loaded (last page): " + fonts);
  console.log((checks - failed) + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log("FAIL - harness error: " + e.message); process.exit(1); });
