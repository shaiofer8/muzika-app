// MZ-301 - static growth preview (landing pages + printable host kit). Offline: only 127.0.0.1 is reachable.
//   node tests/mz301-growth-preview.test.js            static checks + QR decode + headless Edge/Chrome layout/keyboard/touch matrix
//   node tests/mz301-growth-preview.test.js --static   static + QR only
//   --require-browser                                   exit 2 when the browser part is BLOCKED (default: reported as BLOCKED, exit 0)
"use strict";
const fs = require("fs"), path = require("path"), assert = require("assert");
const REAL_NET = {};
["http", "https", "dns", "tls", "http2", "net"].forEach((m) => {
  const mod = require(m);
  ["connect", "request", "get", "lookup", "createConnection"].forEach((f) => {
    if (typeof mod[f] === "function") { REAL_NET[m + "." + f] = mod[f]; if (m !== "http" && m !== "net") mod[f] = function () { throw new Error("NETWORK BLOCKED: " + m + "." + f); }; }
  });
});
const ROOT = path.join(__dirname, "..");
const GP = path.join(ROOT, "growth-preview");
const GAME = "https://muzika.sofrimyamim.com/", OWNED = "https://muzika.sofrimyamim.com";
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("ok:   " + name); } catch (e) { fail++; console.log("FAIL: " + name + " -> " + e.message); } }

const LANDING = ["he/music-party", "he/family-game-night", "he/team-activity", "en/music-party", "en/family-game-night", "en/team-activity"].map((p) => "growth-preview/" + p + ".html");
const KIT = ["kit/host-kit-he", "kit/host-kit-en", "kit/partner-pilot-he", "kit/partner-pilot-en"].map((p) => "growth-preview/" + p + ".html");
const ALL = LANDING.concat(KIT);
const html = (f) => read(f);
const strip = (s) => s.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");

// ------------------------------------------------------------------ pages
t("all ten pages and the index exist", () => { ALL.concat(["growth-preview/index.html"]).forEach((f) => assert(fs.existsSync(path.join(ROOT, f)), f)); });
t("six landing pages: correct lang/dir pairs (he=rtl, en=ltr), three per language", () => {
  const c = { he: 0, en: 0 };
  LANDING.forEach((f) => { const m = /<html lang="(he|en)" dir="(rtl|ltr)">/.exec(html(f)); assert(m, f); assert((m[1] === "he") === (m[2] === "rtl"), f + " lang/dir mismatch"); assert(f.indexOf("/" + m[1] + "/") !== -1, f + " in wrong locale folder"); c[m[1]]++; });
  assert(c.he === 3 && c.en === 3);
});
t("kit + partner pages also carry matching lang/dir", () => { KIT.forEach((f) => { const m = /<html lang="(he|en)" dir="(rtl|ltr)">/.exec(html(f)); assert(m && ((m[1] === "he") === (m[2] === "rtl")) && f.indexOf("-" + m[1] + ".html") !== -1, f); }); });
t("every page has exactly one main CTA (class cta-main) to the exact canonical game URL", () => {
  ALL.forEach((f) => { const h = html(f), n = (h.match(/class="cta-main[ "]/g) || []).length; assert(n === 1, f + " has " + n + " CTAs"); assert(new RegExp('<a class="cta-main[^"]*" href="' + esc(GAME) + '"').test(h), f + " CTA href"); });
});
t("metadata: title, description, og:*, robots noindex on every page; no live canonical/hreflang", () => {
  ALL.forEach((f) => { const h = html(f);
    assert(/<title>[^<]{10,}<\/title>/.test(h), f + " title"); const d = /<meta name="description" content="([^"]+)"/.exec(h); assert(d && d[1].length >= 50 && d[1].length <= 200, f + " description length");
    ["og:title", "og:description", "og:url", "og:image", "og:type"].forEach((p) => assert(h.indexOf('property="' + p + '"') !== -1, f + " " + p));
    assert(/<meta name="robots" content="noindex, nofollow">/.test(h), f + " must be noindex"); assert(!/rel="canonical"|rel="alternate" hreflang/.test(h), f + " must not emit live canonical/hreflang"); });
});
t("index page is noindex and links only to existing local pages", () => {
  const h = html("growth-preview/index.html"); assert(/noindex/.test(h)); const links = [...h.matchAll(/href="([^"]+)"/g)].map((m) => m[1]).filter((x) => !/\.css$/.test(x)); assert(links.length === 10);
  links.forEach((l) => assert(fs.existsSync(path.join(GP, l)), "missing " + l));
});
t("proposed SEO map: six landing pages, owned https canonicals, reciprocal he/en alternates, x-default, og:url matches", () => {
  const j = JSON.parse(fs.readFileSync(path.join(GP, "proposed-seo-map.json"), "utf8")), keys = Object.keys(j.pages); assert(keys.length === 6);
  keys.forEach((k) => { const p = j.pages[k]; assert(p.canonical.startsWith(OWNED + "/") && p.canonical.endsWith("/")); assert(p.alternates.he && p.alternates.en && p.alternates["x-default"]); assert(p.alternates[k.split("/")[0]] === p.canonical, k + " self alternate");
    const mate = k.startsWith("he/") ? "en/" + k.slice(3) : "he/" + k.slice(3); assert(j.pages[mate] && j.pages[mate].alternates.he === p.alternates.he && j.pages[mate].alternates.en === p.alternates.en, k + " reciprocal");
    assert(html("growth-preview/" + k).indexOf('property="og:url" content="' + p.canonical + '"') !== -1, k + " og:url matches proposal"); });
  assert(new Set(keys.map((k) => j.pages[k].canonical)).size === 6);
});
t("language switch links resolve to the sibling-locale page", () => {
  ALL.forEach((f) => { const m = /<a href="([^"]+)" hreflang="(he|en)" lang="\2">/.exec(html(f)); assert(m, f + " no switch"); const target = path.resolve(path.dirname(path.join(ROOT, f)), m[1]); assert(fs.existsSync(target), f + " -> " + m[1]); assert(target.indexOf(m[2]) !== -1, f + " wrong locale target"); });
});
t("all local href/src references resolve; no external resources besides CTA, privacy, terms", () => {
  const allowedExternal = new Set([GAME, OWNED + "/privacy-policy.html", OWNED + "/terms.html"]);
  ALL.concat(["growth-preview/index.html"]).forEach((f) => { const h = html(f);
    [...h.matchAll(/\b(?:href|src)="([^"]+)"/g)].forEach((m) => { const u = m[1];
      if (/^https?:/.test(u)) { assert(allowedExternal.has(u), f + " unexpected external " + u); return; }
      assert(!/^(\/\/|data:|javascript:)/.test(u), f + " " + u); assert(fs.existsSync(path.resolve(path.dirname(path.join(ROOT, f)), u)), f + " broken local ref " + u); });
    assert(!/@import|url\(\s*["']?https?:/.test(h)); });
  assert(!/https?:\/\//.test(fs.readFileSync(path.join(GP, "assets/growth.css"), "utf8")) && !/https?:\/\/|fetch\(|XMLHttpRequest|sendBeacon|localStorage|cookie/.test(fs.readFileSync(path.join(GP, "assets/kit.js"), "utf8")));
});
t("privacy and terms links are present on every page and the targets exist in the repo", () => {
  assert(fs.existsSync(path.join(ROOT, "privacy-policy.html")) && fs.existsSync(path.join(ROOT, "terms.html")));
  ALL.forEach((f) => { const h = html(f); assert(h.indexOf('href="' + OWNED + '/privacy-policy.html"') !== -1 && h.indexOf('href="' + OWNED + '/terms.html"') !== -1, f); });
});
t("no tracking: no analytics tags, UTM, pixels, iframes, forms; only the local kit.js script on kit pages", () => {
  ALL.forEach((f) => { const h = html(f); assert(!/utm_|gtag|google-analytics|googletagmanager|fbq\(|pixel|<iframe|<form|<img[^>]+src="https?:|<link[^>]+(preconnect|prefetch|dns-prefetch)/i.test(h), f);
    const scripts = [...h.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]); scripts.forEach((s) => assert(/^<script src="\.\.\/assets\/kit\.js">$/.test(s), f + " script " + s));
    if (LANDING.indexOf(f) !== -1) assert(scripts.length === 0, f + " landing pages need no script"); });
});
t("landing pages are distinct: unique titles/h1, low word overlap between topics within a language", () => {
  const info = LANDING.map((f) => { const h = html(f); return { f, title: /<title>([^<]+)/.exec(h)[1], h1: /<h1>([^<]+)/.exec(h)[1], text: strip(h) }; });
  ["title", "h1"].forEach((k) => assert(new Set(info.map((i) => i[k])).size === 6, k + " not unique"));
  const sh = (s) => new Set(s.split(" ").filter((w) => w.length > 2));
  ["he", "en"].forEach((l) => { const g = info.filter((i) => i.f.indexOf("/" + l + "/") !== -1); for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) { const A = sh(g[a].text), B = sh(g[b].text); let inter = 0; A.forEach((w) => { if (B.has(w)) inter++; }); const j = inter / (A.size + B.size - inter); assert(j < 0.55, g[a].f + " vs " + g[b].f + " jaccard " + j.toFixed(2)); } });
});
t("landing pages hold substantive content: >=4 rule steps, 3 examples, 3 tips, >=120 words each", () => {
  LANDING.forEach((f) => { const h = html(f); const lists = [...h.matchAll(/<(ol|ul) class="card">([\s\S]*?)<\/\1>/g)].map((m) => (m[2].match(/<li>/g) || []).length); assert(lists.length === 3 && lists[0] >= 4 && lists[1] === 3 && lists[2] === 3, f + " " + lists); assert(strip(h).split(" ").length >= 120, f + " too thin"); });
});
t("claims: no installs/platform/store/review/partner/song-count/audio/free promises", () => {
  const BAD = /(\d[\d,.]*\s*(\+|k)?\s*(songs|שירים))|(million|מיליון)|downloads?|הורדות|installs?|התקנות|google play|app store|play store|\bios\b|android|אנדרואיד|אייפון|rated|rating|\bstars?\b|★|breviews?b|ביקורות|דירוג|#1|\bbest\b|official|רשמי|partnership|בשיתוף|spotify|apple music|youtube|יוטיוב|\bfree\b|חינם|offline|אופליין|guarantee|מובטח|always available/i;
  ALL.forEach((f) => { const h = html(f); const body = strip(h.replace(/<head>[\s\S]*?<\/head>/, "")); const head = h.match(/<head>[\s\S]*?<\/head>/)[0].replace(/https?:\/\/[^"\s]+/g, "").replace(/<meta name="robots"[^>]*>/, ""); const m = BAD.exec(body) || BAD.exec(head); assert(!m, f + " unsupported claim: " + (m && m[0])); });
});
t("verified candidate facts shown on landing pages: one host device, no sign-up, up to 12 groups (candidate still has MAX_TEAMS = 12)", () => {
  LANDING.forEach((f) => { const tx = strip(html(f)); assert(f.indexOf("/he/") !== -1 ? /מכשיר מארח אחד/.test(tx) && /בלי הרשמה/.test(tx) && /עד 12 קבוצות/.test(tx) : /One host device/.test(tx) && /No sign-up/.test(tx) && /Up to 12 groups/.test(tx), f); });
  assert(/MAX_TEAMS = 12/.test(read("score.js")), "candidate max teams must still be 12");
});
t("QR is described as an invitation to a separate game and every landing page says it is not live multiplayer", () => {
  KIT.forEach((f) => { const tx = strip(html(f)); assert(/live multiplayer|משחק מקוון משותף/.test(tx), f + " must state not live multiplayer"); assert(!/real-?time|join the same (game|room)/i.test(tx), f); });
  LANDING.forEach((f) => assert(/not a live multiplayer|אין כאן משחק מקוון משותף/.test(strip(html(f))), f));
});
t("partner sheet is generic: no names, e-mail, phone, messaging/social handles, inputs", () => {
  ["kit/partner-pilot-he", "kit/partner-pilot-en"].forEach((p) => { const h = html("growth-preview/" + p + ".html"); assert(!/@|mailto:|tel:|whatsapp|wa\.me|instagram|facebook|<input/i.test(h), p); assert(/generic|כללית/i.test(strip(h)), p); });
});
t("host kit: >=5 rules, exactly three event ideas, canonical URL as visible text, QR image with alt, print stylesheet", () => {
  ["he", "en"].forEach((l) => { const h = html("growth-preview/kit/host-kit-" + l + ".html"), lists = [...h.matchAll(/<(ol|ul) class="card">([\s\S]*?)<\/\1>/g)].map((m) => (m[2].match(/<li>/g) || []).length); assert(lists[0] >= 5 && lists[1] === 3, l + " " + lists); assert(h.indexOf('<span class="url">' + GAME + "</span>") !== -1); assert(/<img src="\.\.\/assets\/game-qr\.svg"[^>]+alt="[^"]{10,}"/.test(h)); });
  assert(/@media print/.test(fs.readFileSync(path.join(GP, "assets/growth.css"), "utf8")));
});
t("accessibility basics: viewport meta without zoom lock, one h1, main landmark, css font sizes >= 12px", () => {
  ALL.forEach((f) => { const h = html(f); assert(/<meta name="viewport" content="width=device-width, initial-scale=1">/.test(h) && !/user-scalable=no|maximum-scale/.test(h), f); assert((h.match(/<h1>/g) || []).length === 1, f); assert(h.indexOf("<main>") !== -1, f); });
  const css = fs.readFileSync(path.join(GP, "assets/growth.css"), "utf8"); [...css.matchAll(/font-size:\s*([\d.]+)(px|rem|pt)/g)].forEach((m) => { const px = m[2] === "px" ? +m[1] : m[2] === "rem" ? m[1] * 16 : m[1] * 1.333; assert(px >= 12, "css font-size " + m[0]); });
});
t("scope: only growth-preview/** and this test changed versus the pinned base", () => {
  const cp = require("child_process"); let names;
  try { names = cp.execSync("git diff --name-only 50a28c775eba3d871892ef674563107128f75623 && git ls-files --others --exclude-standard", { cwd: ROOT, encoding: "utf8" }).split(/\r?\n/).filter(Boolean); } catch (e) { throw new Error("git diff unavailable (scope NOT verified)"); }
  names.forEach((n) => assert(/^growth-preview\//.test(n) || n === "tests/mz301-growth-preview.test.js", "out of scope: " + n));
});

// ------------------------------------------------------------------ QR: independent decode of the shipped SVG
function svgToMatrix(svg) {
  const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(svg); const n = +vb[1], quiet = 4, size = n - quiet * 2; const m = Array.from({ length: size }, () => new Array(size).fill(0));
  [...svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)].forEach((r) => { for (let i = 0; i < +r[3]; i++) m[+r[2] - quiet][+r[1] - quiet + i] = 1; });
  return { m, size };
}
function decodeQr(m, size) {
  assert(size === 29, "expected version 3 (29x29), got " + size);
  const fmt = []; for (let i = 0; i <= 5; i++) fmt.push(m[i][8]); fmt.push(m[7][8], m[8][8], m[8][7]); for (let i = 9; i < 15; i++) fmt.push(m[8][14 - i]);
  const fmt2 = []; for (let i = 0; i < 8; i++) fmt2.push(m[8][size - 1 - i]); for (let i = 8; i < 15; i++) fmt2.push(m[size - 15 + i][8]);
  const val = (a) => a.reduce((s, b, i) => s | (b << i), 0);
  assert(val(fmt) === val(fmt2), "two format copies disagree");
  let mask = -1; for (let cand = 0; cand < 32; cand++) { let r = cand; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537); const code = ((cand << 10) | r) ^ 0x5412; if (code === val(fmt)) { assert(cand >> 3 === 0, "not ECC level M"); mask = cand & 7; } }
  assert(mask >= 0, "format info invalid");
  const maskFn = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (((x / 3) | 0) + ((y / 2) | 0)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0][mask];
  const reserved = (x, y) => (x < 9 && y < 9) || (x >= size - 8 && y < 9) || (x < 9 && y >= size - 8) || x === 6 || y === 6 || (x >= 20 && x <= 24 && y >= 20 && y <= 24);
  const bits = []; let x = size - 1, dirUp = true;
  while (x > 0) { if (x === 6) x--; for (let k = 0; k < size; k++) { const y = dirUp ? size - 1 - k : k; for (const xx of [x, x - 1]) if (!reserved(xx, y)) bits.push(m[y][xx] ^ (maskFn(xx, y) ? 1 : 0)); } dirUp = !dirUp; x -= 2; }
  const cw = []; for (let i = 0; i + 8 <= 70 * 8; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  const exp = [], log = []; let v = 1; for (let i = 0; i < 255; i++) { exp[i] = v; log[v] = i; v <<= 1; if (v & 256) v ^= 285; }
  for (let s = 0; s < 26; s++) { let acc = 0; cw.forEach((c) => { acc = (acc ? exp[(log[acc] + s) % 255] : 0) ^ c; }); assert(acc === 0, "RS syndrome " + s + " non-zero"); }
  const stream = cw.slice(0, 44).map((b) => b.toString(2).padStart(8, "0")).join(""); assert(stream.slice(0, 4) === "0100", "not byte mode"); const len = parseInt(stream.slice(4, 12), 2);
  return Buffer.from(Array.from({ length: len }, (_, i) => parseInt(stream.substr(12 + i * 8, 8), 2))).toString("utf8");
}
const QR = require(path.join(GP, "qr-encode.js"));
const svg = fs.readFileSync(path.join(GP, "assets/game-qr.svg"), "utf8").replace(/\r\n/g, "\n");
t("QR svg: shipped file equals a fresh local encode of the exact canonical URL", () => { assert.strictEqual(svg, QR.toSvg(QR.encode(GAME), GAME)); });
t("QR decode (in-test decoder: both format copies, mask, RS syndromes, byte stream) yields exactly the canonical HTTPS URL", () => { const { m, size } = svgToMatrix(svg); assert.strictEqual(decodeQr(m, size), GAME); });
t("QR negative control: a flipped data module is detected, not decoded as the URL", () => { const { m, size } = svgToMatrix(svg); m[14][14] ^= 1; let ok = true; try { ok = decodeQr(m, size) === GAME; } catch (e) { ok = false; } assert(!ok); });
t("QR negative control: a different URL decodes to that URL, not the canonical one", () => { const u = "https://example.invalid/x"; const { m, size } = svgToMatrix(QR.toSvg(QR.encode(u), u)); assert.strictEqual(decodeQr(m, size), u); assert.notStrictEqual(u, GAME); });
t("QR encoder refuses non-HTTPS input", () => { assert.throws(() => QR.encode("http://muzika.sofrimyamim.com/")); });
t("QR quiet zone is 4 modules, black on white", () => { assert(/viewBox="0 0 37 37"/.test(svg) && /fill="#fff"/.test(svg) && /fill="#000"/.test(svg)); });

// ------------------------------------------------------------------ browser matrix (installed Chromium-based browser only)
function findBrowser() {
  const c = [process.env.MUZIKA_BROWSER, "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
  return c.find((f) => { try { return fs.existsSync(f); } catch (e) { return false; } }) || null;
}
async function runBrowser() {
  const os = require("os"), http = require("http"), cp = require("child_process"); const exe = findBrowser();
  if (!exe || typeof WebSocket !== "function") { console.log("BROWSER CHECKS: BLOCKED (no installed Chromium-based browser or no global WebSocket) - not a pass"); return { blocked: true, checks: 0, bad: 0 }; }
  Object.keys(REAL_NET).forEach((k) => { const [m, f] = k.split("."); require(m)[f] = REAL_NET[k]; });
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };
  const srv = await new Promise((res) => { const s = http.createServer((req, rsp) => { const p = decodeURIComponent(req.url.split("?")[0]); const f = path.join(GP, p); if (f.indexOf(GP) !== 0) { rsp.writeHead(403); return rsp.end(); } fs.readFile(f, (err, buf) => { if (err) { rsp.writeHead(404); return rsp.end(); } rsp.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); rsp.end(buf); }); }).listen(0, "127.0.0.1", () => res(s)); });
  const origin = "http://127.0.0.1:" + srv.address().port + "/", dbg = 9300 + Math.floor(Math.random() * 400), profile = fs.mkdtempSync(path.join(os.tmpdir(), "mz301-prof-"));
  const proc = cp.spawn(exe, ["--headless=new", "--remote-debugging-port=" + dbg, "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-extensions", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: "ignore" });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let target = null;
  for (let i = 0; i < 100 && !target; i++) { try { target = (await (await fetch("http://127.0.0.1:" + dbg + "/json/list")).json()).find((x) => x.type === "page"); } catch (e) { /* not up */ } if (!target) await sleep(200); }
  if (!target) { proc.kill(); srv.close(); console.log("BROWSER CHECKS: BLOCKED (no debugging endpoint) - not a pass"); return { blocked: true, checks: 0, bad: 0 }; }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(), handlers = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } else if (d.method && handlers[d.method]) handlers[d.method].forEach((f) => f(d.params)); };
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const on = (e, f) => { (handlers[e] = handlers[e] || []).push(f); };
  const errors = [], external = new Set(); let requests = 0;
  on("Runtime.exceptionThrown", (p) => errors.push("exception: " + ((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text)));
  on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push("console.error: " + p.args.map((a) => a.value || a.description).join(" ")); });
  on("Fetch.requestPaused", (p) => { const u = p.request.url; if (u.startsWith(origin) || /^(data|about|blob):/.test(u)) { requests++; send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {}); } else { external.add(u.replace(/[?#].*$/, "")); send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(() => {}); } });
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true }); await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  const evalIn = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); return r.result.value; };
  const waitFor = async (expr, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 4000)) { try { if (await evalIn(expr)) return true; } catch (e) { /* navigating */ } await sleep(30); } return false; };
  let checks = 0, bad = 0, loads = 0; const failures = []; const expect = (c, m) => { checks++; if (!c) { bad++; failures.push(m); } };
  const VPS = { "320": [320, 640, true], "360": [360, 740, true], "412": [412, 915, true], "desktop1280": [1280, 800, false] };
  const rels = ALL.map((f) => f.replace("growth-preview/", ""));
  const METRICS = "(function(){var vw=innerWidth,o={overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-vw,small:[],tiny:[],cta:null,dir:getComputedStyle(document.documentElement).direction,imgBroken:[],ctaCount:document.querySelectorAll('.cta-main').length};" +
    "document.querySelectorAll('a,button').forEach(function(e){if(e.closest('[hidden]')||e.hidden)return;var r=e.getBoundingClientRect();if(!r.width)return;if(r.height<43.5)o.small.push((e.textContent||'').trim().slice(0,20)+':'+Math.round(r.width)+'x'+Math.round(r.height))});" +
    "var w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);var n;while(n=w.nextNode()){if(!n.nodeValue.trim())continue;var p=n.parentElement;if(!p||p.closest('[hidden]'))continue;var fs=parseFloat(getComputedStyle(p).fontSize);if(fs<14)o.tiny.push(fs+':'+n.nodeValue.trim().slice(0,15))}" +
    "var c=document.querySelector('.cta-main');if(c){c.scrollIntoView({block:'center'});var r=c.getBoundingClientRect();var hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);o.cta={w:r.width,h:r.height,l:r.left,r:r.right,hit:!!hit&&(hit===c||c.contains(hit))};window.scrollTo(0,0)}" +
    "document.querySelectorAll('img').forEach(function(i){if(!i.complete||!i.naturalWidth)o.imgBroken.push(i.src)});var q=document.querySelector('.qr-box img');if(q){var qr=q.getBoundingClientRect();o.qr={w:qr.width,h:qr.height,l:qr.left,r:qr.right}}return o})()";
  let barcodeChecked = false;
  for (const [vpName, [w, h, mobile]] of Object.entries(VPS)) {
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
    for (const rel of rels) {
      await send("Page.navigate", { url: origin + rel }); loads++; if (!(await waitFor("document.readyState==='complete'"))) { expect(false, vpName + " " + rel + " did not load"); continue; }
      await sleep(40); const o = await evalIn(METRICS), tag = vpName + " " + rel;
      expect(o.overflow <= 0, tag + " horizontal overflow " + o.overflow); expect(o.ctaCount === 1, tag + " CTA count " + o.ctaCount);
      expect(o.cta && o.cta.h >= 44 && o.cta.l >= 0 && o.cta.r <= w + 0.5 && o.cta.hit, tag + " CTA size/position/hit " + JSON.stringify(o.cta));
      expect(o.small.length === 0, tag + " touch targets <44px: " + o.small.join(",")); expect(o.tiny.length === 0, tag + " text <14px: " + o.tiny.slice(0, 3).join(","));
      expect(o.imgBroken.length === 0, tag + " broken img"); expect(o.dir === (/(^he\/|-he\.html)/.test(rel) ? "rtl" : "ltr"), tag + " computed direction " + o.dir);
      if (o.qr) expect(o.qr.w >= 160 && o.qr.w <= w && o.qr.l >= 0 && o.qr.r <= w + 0.5, tag + " QR size " + JSON.stringify(o.qr));
      if (vpName === "360" || vpName === "desktop1280") { // keyboard: Tab must reach the CTA with a visible focus ring
        await evalIn("document.activeElement&&document.activeElement.blur();window.scrollTo(0,0);1"); let reached = false, ring = false;
        for (let i = 0; i < 12 && !reached; i++) { await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
          const a = await evalIn("(function(){var e=document.activeElement;if(!e)return null;var cs=getComputedStyle(e);return {cta:e.classList.contains('cta-main'),outline:cs.outlineStyle+' '+cs.outlineWidth,vis:e.matches(':focus-visible')}})()"); if (a && a.cta) { reached = true; ring = a.vis && !/^none/.test(a.outline); } }
        expect(reached, tag + " CTA not reachable by Tab within 12 presses"); expect(ring, tag + " CTA focus ring not visible"); }
    }
  }
  // touch: tap the language switch on a 360 page and verify local navigation to the sibling page
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 740, deviceScaleFactor: 1, mobile: true }); await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Page.navigate", { url: origin + "he/music-party.html" }); loads++; await waitFor("document.readyState==='complete'");
  const sw = await evalIn("(function(){var r=document.querySelector('.top a').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: sw.x, y: sw.y }] }); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  expect(await waitFor("location.pathname.endsWith('/en/music-party.html')&&document.readyState==='complete'"), "touch tap on language switch did not reach the English page"); loads++;
  // QR via the browser's own BarcodeDetector when available (independent of the in-test decoder)
  await send("Page.navigate", { url: origin + "kit/host-kit-en.html" }); loads++; await waitFor("document.readyState==='complete'");
  const bd = await evalIn("(async function(){if(typeof BarcodeDetector==='undefined')return {supported:false};try{var f=await BarcodeDetector.getSupportedFormats();if(f.indexOf('qr_code')<0)return {supported:false};var img=document.querySelector('.qr-box img');var c=document.createElement('canvas');c.width=c.height=400;var x=c.getContext('2d');x.imageSmoothingEnabled=false;x.drawImage(img,0,0,400,400);var r=await new BarcodeDetector({formats:['qr_code']}).detect(c);return {supported:true,values:r.map(function(b){return b.rawValue})}}catch(e){return {supported:false,err:String(e)}}})()");
  if (bd && bd.supported) { barcodeChecked = true; expect(bd.values.length === 1 && bd.values[0] === GAME, "browser BarcodeDetector decoded " + JSON.stringify(bd.values)); }
  expect(errors.length === 0, "console/runtime errors: " + errors.slice(0, 3).join(" | ")); expect(external.size === 0, "external requests attempted: " + [...external].join(","));
  proc.kill(); srv.close(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* best effort */ }
  console.log("browser: " + exe); console.log("browser: page loads=" + loads + ", local requests=" + requests + ", external requests attempted=" + external.size + ", viewports=" + Object.keys(VPS).join("/") + "+touch");
  console.log("browser QR decode via BarcodeDetector: " + (barcodeChecked ? "PASSED (decoded exact URL)" : "NOT AVAILABLE in this browser (BLOCKED for this sub-check; the in-test decoder result above is the only QR evidence)"));
  failures.forEach((m) => console.log("FAIL(browser): " + m));
  return { blocked: false, checks, bad, loads };
}

(async () => {
  console.log("static+QR: " + pass + " passed, " + fail + " failed (" + (pass + fail) + " assertions)");
  let br = { blocked: true, checks: 0, bad: 0, skipped: true };
  if (process.argv.indexOf("--static") === -1) { try { br = await runBrowser(); } catch (e) { console.log("FAIL: browser harness error -> " + e.message); fail++; } } else console.log("BROWSER CHECKS: NOT RUN (--static)");
  console.log("browser checks: " + (br.blocked ? (br.skipped ? "not run" : "BLOCKED") : br.checks + " run, " + br.bad + " failed"));
  console.log((fail || br.bad ? "FAILED " : "ALL PASSED ") + pass + "/" + (pass + fail) + " static+QR assertions; browser " + (br.blocked ? "not verified" : (br.checks - br.bad) + "/" + br.checks));
  if (fail || br.bad) process.exit(1);
  if (br.blocked && process.argv.indexOf("--require-browser") !== -1) process.exit(2);
})();
