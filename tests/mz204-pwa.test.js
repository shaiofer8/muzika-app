// MZ-204 - PWA reliability tests. External network is blocked for the whole process.
//   node tests/mz204-pwa.test.js                    mocked ServiceWorker + language-recovery cases (no browser)
//   node tests/mz204-pwa.test.js --browser          also drives installed headless Chrome/Edge against local servers (loopback only);
//                                                   offline/online, 320/412px, >=3 locales, bytes, startup times. No browser => BLOCKED, never "pass".
//   node tests/mz204-pwa.test.js --browser --runs=10
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const REAL_FETCH = globalThis.fetch;
globalThis.fetch = function () { throw new Error("NETWORK BLOCKED"); };
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const SW_SRC = read("service-worker.js");
const ORIGIN = "https://muzika.test";
const SHELL = (/APP_SHELL = \[([\s\S]*?)\]/.exec(SW_SRC)[1].match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1));
const CUR = (/CACHE_NAME = "([^"]+)"/.exec(SW_SRC) || [])[1];

const queue = []; let passed = 0, failed = 0;
function test(name, fn) { queue.push({ name, fn }); }

// ---------------------------------------------------------------- mocked ServiceWorker global scope
function makeWorld(opts) {
  opts = opts || {};
  const stores = opts.stores || new Map(); // cacheName -> Map(url -> Response)
  (opts.caches || []).forEach((n) => stores.set(n, new Map()));
  const absolute = (u) => new URL(typeof u === "string" ? u : u.url, ORIGIN).href;
  const netLog = [];
  const world = { stores, netLog, listeners: {}, online: true, routes: {}, calls: { skipWaiting: 0, claim: 0 } };
  function cacheObj(map) {
    return {
      put: async (req, res) => { if (world.beforePut) await world.beforePut(absolute(req)); map.set(absolute(req), res); },
      match: async (req, o) => {
        const key = absolute(req);
        if (map.has(key)) return map.get(key).clone();
        if (o && o.ignoreSearch) { const u = new URL(key); u.search = ""; if (map.has(u.href)) return map.get(u.href).clone(); }
        return undefined;
      },
      keys: async () => Array.from(map.keys()),
    };
  }
  const cachesApi = {
    open: async (n) => { if (!stores.has(n)) stores.set(n, new Map()); return cacheObj(stores.get(n)); },
    keys: async () => Array.from(stores.keys()),
    delete: async (n) => stores.delete(n),
    match: async () => { throw new Error("global caches.match would mix cache versions"); },
  };
  class Req extends Request { constructor(u, o) { super(absolute(u), o); } }
  const fetchMock = async (req) => {
    const u = absolute(req);
    netLog.push(u);
    if (!world.online) throw new TypeError("Failed to fetch (offline)");
    if (world.fetchHook) { const hooked = world.fetchHook(u); if (hooked) return hooked; }
    const url = new URL(u); const key = url.origin === ORIGIN ? url.pathname : u;
    const r = world.routes[key];
    if (r === "throw") throw new TypeError("network error");
    if (typeof r === "number") return new Response("err", { status: r });
    return new Response(r !== undefined ? r : "body:" + key, { status: 200 });
  };
  const self = {
    location: { origin: ORIGIN }, caches: cachesApi,
    addEventListener: (t, f) => { world.listeners[t] = f; },
    skipWaiting: () => { world.calls.skipWaiting++; return Promise.resolve(); },
    clients: { claim: () => { world.calls.claim++; return Promise.resolve(); } },
  };
  const ctx = vm.createContext({ self, caches: cachesApi, fetch: fetchMock, Request: Req, Response, URL, Promise, console });
  vm.runInContext(opts.source || SW_SRC, ctx);
  world.install = () => { let p; world.listeners.install({ waitUntil: (x) => { p = x; } }); return p; };
  world.activate = () => { let p; world.listeners.activate({ waitUntil: (x) => { p = x; } }); return p; };
  // returns {handled, response}
  world.fetch = async (url, o) => {
    o = o || {};
    const headers = new Headers(o.headers || {});
    const request = new Request(absolute(url), { method: o.method || "GET", headers });
    Object.defineProperty(request, "mode", { value: o.mode || "no-cors" });
    let p = null;
    world.listeners.fetch({ request, respondWith: (x) => { p = x; } });
    return { handled: !!p, response: p ? await p : undefined };
  };
  world.populate = async (name, withSuffix) => {
    const c = await cachesApi.open(name);
    for (const f of SHELL) await c.put(f, new Response("v:" + name + f + (withSuffix || "")));
  };
  return world;
}
const rejects = async (p) => { try { await p; } catch (e) { return e; } assert.fail("expected rejection"); };

// ---- service worker cases
test("01 install precaches every shell file into the single versioned Muzika cache", async () => {
  const w = makeWorld(); await w.install();
  assert.deepStrictEqual(Array.from(w.stores.keys()), [CUR]);
  assert.strictEqual(w.stores.get(CUR).size, SHELL.length);
  SHELL.forEach((f) => assert.ok(w.stores.get(CUR).has(ORIGIN + f), f));
});
test("02 cache name has exactly one version reference and the Muzika prefix", () => {
  assert.deepStrictEqual(SW_SRC.match(/muzika-app-v\d+/g), [CUR]); assert.ok(/^muzika-app-v\d+$/.test(CUR));
  assert.ok(/CACHE_PREFIX = "muzika-app-"/.test(SW_SRC));
});
test("03 install fetches each shell file once, bypassing the HTTP cache (fresh, coherent files)", async () => {
  const w = makeWorld(); await w.install();
  assert.ok(/cache: "reload"/.test(SW_SRC)); assert.strictEqual(w.netLog.length, SHELL.length);
});
test("04 partial failed install (one 404) rejects and deletes the half-filled cache", async () => {
  const w = makeWorld(); w.routes["/app.js"] = 404;
  await rejects(w.install()); assert.ok(!w.stores.has(CUR));
});
test("05 partial failed install (network throw on one file) rejects, no cache left", async () => {
  const w = makeWorld(); w.routes["/songs/he.js"] = "throw";
  await rejects(w.install()); assert.ok(!w.stores.has(CUR));
});
test("06 failed upgrade install leaves the previous version's cache fully intact", async () => {
  const w = makeWorld(); await w.populate("muzika-app-v37"); w.routes["/style.css"] = 500;
  await rejects(w.install()); assert.strictEqual(w.stores.get("muzika-app-v37").size, SHELL.length); assert.ok(!w.stores.has(CUR));
});
test("07 install does not skipWaiting; activate does not clients.claim (no mid-session JS version mixing)", async () => {
  const w = makeWorld(); await w.install(); await w.activate();
  assert.strictEqual(w.calls.skipWaiting, 0); assert.strictEqual(w.calls.claim, 0);
  assert.ok(!/skipWaiting\(|clients\.claim\(/.test(SW_SRC.replace(/\/\/.*$/gm, "")));
});
test("08 version upgrade: activate removes older Muzika shell caches, keeps the current one", async () => {
  const w = makeWorld(); await w.populate("muzika-app-v36"); await w.populate("muzika-app-v37"); await w.install(); await w.activate();
  assert.deepStrictEqual(Array.from(w.stores.keys()), [CUR]);
});
test("09 activate preserves unrelated caches (other apps on the origin, other prefixes)", async () => {
  const w = makeWorld({ caches: ["sofrim-yamim-v3", "workbox-precache-v2", "muzika", "my-muzika-app-v1", "other"] }); await w.install(); await w.activate();
  ["sofrim-yamim-v3", "workbox-precache-v2", "muzika", "my-muzika-app-v1", "other", CUR].forEach((n) => assert.ok(w.stores.has(n), n));
});
test("10 activation keeps the current cache (does not delete itself)", async () => {
  const w = makeWorld(); await w.install(); await w.activate(); assert.ok(w.stores.has(CUR)); assert.strictEqual(w.stores.get(CUR).size, SHELL.length);
});
test("11 old client (still loaded from v37): shell asset is served from the CURRENT cache only, never from an old cache", async () => {
  const w = makeWorld(); await w.populate("muzika-app-v37", "-OLD"); await w.install();
  const r = await w.fetch("/app.js"); assert.ok(r.handled);
  assert.ok(!/OLD/.test(await r.response.text()));
});
test("12 cache hit: served from cache, zero network", async () => {
  const w = makeWorld(); await w.install(); w.netLog.length = 0;
  const r = await w.fetch("/style.css"); assert.strictEqual(await r.response.text(), "body:/style.css"); assert.strictEqual(w.netLog.length, 0);
});
test("13 controlled shell miss fails closed, not mixed with newer network bytes", async () => {
  // Repair may only ask the live worker for its generation; it never fetches shell bytes it cannot verify.
  const w = makeWorld(); w.stores.set(CUR, new Map()); const r = await w.fetch("/app.js");
  assert.strictEqual(r.response.status, 503); assert.deepStrictEqual(w.netLog, [ORIGIN + "/service-worker.js"]);
});
test("14 offline + no cache + handled asset: explicit 503 response, never undefined", async () => {
  const w = makeWorld(); w.stores.set(CUR, new Map()); w.online = false;
  const r = await w.fetch("/app.js"); assert.ok(r.handled && r.response instanceof Response); assert.strictEqual(r.response.status, 503);
});
test("15 offline navigation with cache: app shell (index.html) from the current cache", async () => {
  const w = makeWorld(); await w.install(); w.online = false; w.netLog.length = 0;
  const r = await w.fetch("/", { mode: "navigate" }); assert.strictEqual(r.response.status, 200); assert.strictEqual(w.netLog.length, 0);
});
test("16 offline navigation with a challenge/query URL still opens the shell", async () => {
  const w = makeWorld(); await w.install(); w.online = false;
  const r = await w.fetch("/index.html?c=abc&lang=en", { mode: "navigate" }); assert.strictEqual(await r.response.text(), "body:/index.html");
});
test("17 unrelated navigation is not intercepted by the app shell", async () => {
  const w = makeWorld(); await w.install(); w.online = false;
  const r = await w.fetch("/some/deep/link", { mode: "navigate" }); assert.strictEqual(r.handled, false);
});
test("18 offline navigation with NO cache: explicit offline 503 page, not undefined", async () => {
  const w = makeWorld(); w.online = false;
  const r = await w.fetch("/", { mode: "navigate" }); assert.strictEqual(r.response.status, 503); assert.ok(/Offline/.test(await r.response.text()));
});
test("19 cross-origin GET (YouTube embed / thumbnails / fonts) is not intercepted", async () => {
  const w = makeWorld(); await w.install();
  for (const u of ["https://www.youtube.com/embed/abc", "https://i.ytimg.com/vi/x/0.jpg", "https://fonts.googleapis.com/css"]) assert.strictEqual((await w.fetch(u)).handled, false, u);
});
test("20 analytics (gtag / collect) is not intercepted or cached", async () => {
  const w = makeWorld(); await w.install(); const before = w.stores.get(CUR).size;
  for (const u of ["https://www.googletagmanager.com/gtag/js?id=G-X", "https://www.google-analytics.com/g/collect?v=2"]) assert.strictEqual((await w.fetch(u)).handled, false, u);
  assert.strictEqual(w.stores.get(CUR).size, before);
});
test("21 non-GET (POST/PUT/DELETE) is not intercepted", async () => {
  const w = makeWorld(); await w.install();
  for (const m of ["POST", "PUT", "DELETE"]) assert.strictEqual((await w.fetch("/app.js", { method: m })).handled, false, m);
});
test("22 Range requests (media/partial) are not intercepted", async () => {
  const w = makeWorld(); await w.install(); assert.strictEqual((await w.fetch("/songs/he.js", { headers: { Range: "bytes=0-9" } })).handled, false);
});
test("23 same-origin media / unknown assets are not intercepted or cached", async () => {
  const w = makeWorld(); await w.install(); const before = w.stores.get(CUR).size;
  for (const u of ["/audio/x.mp3", "/video/y.mp4", "/privacy-policy.html", "/store_icon.png"]) assert.strictEqual((await w.fetch(u)).handled, false, u);
  assert.strictEqual(w.stores.get(CUR).size, before);
});
test("24 language pack miss online: fetched once then cached (one file per language)", async () => {
  const w = makeWorld(); await w.install(); const r = await w.fetch("/songs/ja.js"); assert.strictEqual(r.response.status, 200);
  assert.ok(w.stores.get(CUR).has(ORIGIN + "/songs/ja.js")); w.netLog.length = 0; w.online = false;
  const again = await w.fetch("/songs/ja.js"); assert.strictEqual(again.response.status, 200); assert.strictEqual(w.netLog.length, 0);
});
test("25 language pack offline and never opened: explicit 503 (script onerror), nothing cached", async () => {
  const w = makeWorld(); await w.install(); w.online = false; const n = w.stores.get(CUR).size;
  const r = await w.fetch("/songs/ja.js"); assert.strictEqual(r.response.status, 503); assert.strictEqual(w.stores.get(CUR).size, n);
});
test("26 a failing language pack response (404/500) is never cached", async () => {
  const w = makeWorld(); await w.install(); w.routes["/songs/ko.js"] = 500; const n = w.stores.get(CUR).size;
  const r = await w.fetch("/songs/ko.js"); assert.strictEqual(r.response.status, 500); assert.strictEqual(w.stores.get(CUR).size, n);
});
test("27 cache growth is bounded: only /songs/<2 letters>.js can be added at runtime", async () => {
  const w = makeWorld(); await w.install(); const n = w.stores.get(CUR).size;
  for (const u of ["/songs/he.json", "/songs/../x.js", "/songs/abc.js", "/songs/x/y.js"]) await w.fetch(u);
  assert.strictEqual(w.stores.get(CUR).size, n);
  const langs = ["ar", "de", "en", "es", "fr", "hi", "it", "ja", "ko", "pt", "ru", "tr", "vi", "zh"];
  for (let i = 0; i < 40; i++) await w.fetch("/songs/" + langs[i % 14] + ".js");
  assert.ok(w.stores.get(CUR).size <= SHELL.length + 14);
});
test("28 the service worker never touches localStorage / player state; IndexedDB only for its own telemetry DB", () => {
  assert.ok(!/localStorage|muzika-score|muzika-lang|muzika-recent/.test(SW_SRC));
  // SPEC-sw-health-telemetry: the only IndexedDB use is indexedDB.open(TELE_DB) on "muzika-sw-telemetry".
  const opens = SW_SRC.match(/indexedDB\.[a-zA-Z]+\(/g) || [];
  assert.deepStrictEqual(opens, ["indexedDB.open("]);
  assert.ok(/indexedDB\.open\(TELE_DB, 1\)/.test(SW_SRC) && /const TELE_DB = "muzika-sw-telemetry";/.test(SW_SRC));
});
test("29 shell is coherent: every script/style in index.html is precached and exists", () => {
  const html = read("index.html");
  (html.match(/<script src="([^"]+)"/g) || []).map((s) => /"([^"]+)"/.exec(s)[1]).forEach((s) => assert.ok(SHELL.indexOf("/" + s) !== -1, s));
  assert.ok(SHELL.indexOf("/style.css") !== -1); SHELL.filter((f) => f !== "/").forEach((f) => assert.ok(fs.existsSync(path.join(ROOT, f)), f));
});
test("30 reconnect: after offline failures a later online fetch of an uncached pack succeeds and is then available offline", async () => {
  const w = makeWorld(); await w.install(); w.online = false;
  assert.strictEqual((await w.fetch("/songs/de.js")).response.status, 503);
  w.online = true; assert.strictEqual((await w.fetch("/songs/de.js")).response.status, 200);
  w.online = false; assert.strictEqual((await w.fetch("/songs/de.js")).response.status, 200);
});

// ---------------------------------------------------------------- language recovery (real lang.js + real i18n.js, fake DOM)
function makeLangWorld(opts) {
  opts = opts || {};
  const store = Object.assign({}, opts.store || {});
  const els = {}; const winL = {}; const docL = {};
  const mk = (id) => els[id] || (els[id] = { id, hidden: id === "langRetryBtn", attrs: {}, classList: { toggle() {}, add() {}, remove() {} }, style: {}, children: [], textContent: "",
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] || null; }, addEventListener(t, f) { (this.l = this.l || {})[t] = f; }, appendChild(c) { this.children.push(c); }, querySelectorAll() { return []; }, click() { this.l && this.l.click && this.l.click({ target: this }); } });
  const log = { init: 0, reload: 0, showError: [], scripts: [] };
  const w = { net: !!opts.online };
  const window = { addEventListener: (t, f) => { winL[t] = f; } };
  const doc = {
    getElementById: mk, querySelectorAll: () => [], title: "",
    head: { appendChild(s) {
      log.scripts.push(s.src); const code = /songs\/(\w+)\.js/.exec(s.src)[1];
      setTimeout(() => {
        if (w.net || (w.cached && w.cached[code])) { window.SONGS_BY_LANG = window.SONGS_BY_LANG || {}; window.SONGS_BY_LANG[code] = [{ title: "t", artist: "a", youtubeId: "x" }]; s.onload(); } else s.onerror();
      }, 0);
    } },
    documentElement: { setAttribute() {} }, createElement: () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, appendChild() {}, addEventListener() {} }), addEventListener: (t, f) => { docL[t] = f; },
  };
  window.window = window; window.document = doc;
  window.MuzikaApp = { init() { log.init++; }, reload() { log.reload++; }, showError(o) { log.showError.push(o || null); } };
  window.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const sandbox = { window, document: doc, localStorage: window.localStorage, navigator: { languages: ["en"], language: "en" }, Intl, setTimeout, console };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(read("i18n.js"), ctx);
  return { ctx, window, store, els, log, w, winL, run: () => vm.runInContext(read("lang.js"), ctx), tick: () => new Promise((r) => setTimeout(r, 15)) };
}
test("31 language failure offline: honest recoverable state (langFailed error + retry control), no init/reload with a fake pool", async () => {
  const L = makeLangWorld({ store: { "muzika-lang-v3": "ja" } }); L.run(); await L.tick();
  assert.strictEqual(L.log.init + L.log.reload, 0); assert.strictEqual(JSON.stringify(L.log.showError[0]), "{\"langFailed\":true}"); assert.strictEqual(L.els.langRetryBtn.hidden, false);
});
test("32 the player's language choice is kept (still saved, still current) after a failed load", async () => {
  const L = makeLangWorld({ store: { "muzika-lang-v3": "ko" } }); L.run(); await L.tick();
  assert.strictEqual(L.store["muzika-lang-v3"], "ko"); assert.strictEqual(L.window.MuzikaLang.get(), "ko");
});
test("33 menu choice made while offline is saved even though the pack failed", async () => {
  const L = makeLangWorld({ store: { "muzika-lang-v3": "he" }, online: true }); L.run(); await L.tick();
  L.w.net = false; L.window.MuzikaLang.set("vi"); await L.tick();
  assert.strictEqual(L.store["muzika-lang-v3"], "vi"); assert.strictEqual(JSON.stringify(L.log.showError.pop()), "{\"langFailed\":true}"); assert.strictEqual(L.els.langRetryBtn.hidden, false);
});
test("34 reconnect ('online' event) retries automatically, plays nothing before success, then loads the pack once", async () => {
  const L = makeLangWorld({ store: { "muzika-lang-v3": "ja" } }); L.run(); await L.tick(); assert.strictEqual(L.log.init, 0);
  L.w.net = true; L.winL.online(); await L.tick();
  assert.strictEqual(L.log.init + L.log.reload, 1); assert.strictEqual(L.els.langRetryBtn.hidden, true); assert.strictEqual(L.store["muzika-lang-v3"], "ja");
});
test("35 retry button retries while offline (stays failed, still honest) and succeeds after reconnect", async () => {
  const L = makeLangWorld({ store: { "muzika-lang-v3": "ja" } }); L.run(); await L.tick();
  L.els.langRetryBtn.click(); await L.tick(); assert.strictEqual(L.log.showError.length, 2); assert.strictEqual(L.els.langRetryBtn.hidden, false);
  L.w.net = true; L.els.langRetryBtn.click(); await L.tick(); assert.strictEqual(L.log.init + L.log.reload, 1);
});
test("36 'online' with nothing pending does nothing (no spurious loads)", async () => {
  const L = makeLangWorld({ store: { "muzika-lang-v3": "he" }, online: true }); L.run(); await L.tick();
  const scripts = L.log.scripts.length, calls = L.log.init + L.log.reload; L.winL.online(); await L.tick();
  assert.strictEqual(L.log.scripts.length, scripts); assert.strictEqual(L.log.init + L.log.reload, calls);
});
test("37 first-launch failure then reconnect uses the init path exactly once (no duplicate session start)", async () => {
  const L = makeLangWorld({ store: { "muzika-lang-v3": "tr" } }); L.run(); await L.tick(); L.w.net = true; L.winL.online(); await L.tick(); L.winL.online(); await L.tick();
  assert.strictEqual(L.log.init, 1); assert.strictEqual(L.log.reload, 0);
});
test("38 a failed pack does not block switching back to a loadable language (pending retry cleared)", async () => {
  const L = makeLangWorld({ store: { "muzika-lang-v3": "he" }, online: true }); L.run(); await L.tick();
  L.w.net = false; L.window.MuzikaLang.set("ja"); await L.tick(); L.w.cached = { he: true }; L.window.MuzikaLang.set("he"); await L.tick();
  const calls = L.log.init + L.log.reload; L.w.net = true; L.winL.online(); await L.tick();
  assert.strictEqual(L.log.init + L.log.reload, calls); assert.strictEqual(L.els.langRetryBtn.hidden, true);
});
test("39 an empty (but loaded) pack still reports the old 'no songs' state, not the offline state", async () => {
  const L = makeLangWorld({ store: { "muzika-lang-v3": "he" }, online: true }); L.run(); await L.tick();
  L.window.SONGS_BY_LANG.zz = []; L.window.LANGS.push({ code: "zz", name: "zz", flag: "", dir: "ltr" }); L.window.I18N.zz = {}; L.window.MuzikaLang.set("zz"); await L.tick();
  assert.strictEqual(L.log.showError.pop(), null);
});
test("40 new copy exists in all 15 locales and the retry control is in index.html", () => {
  const sb = { window: {} }; vm.runInNewContext(read("i18n.js"), sb); const I = sb.window.I18N;
  assert.strictEqual(Object.keys(I).length, 15);
  Object.keys(I).forEach((c) => ["langOffline", "langOfflineHint", "langRetry"].forEach((k) => assert.ok(I[c][k] && I[c][k].length > 1, c + "." + k)));
  const html = read("index.html");
  assert.ok(/id="langRetryBtn"[^>]*hidden/.test(html) && /data-i18n="langRetry"/.test(html) && /retry-btn/.test(html));
});

// ---- MZ-222: stable cache-key policy cases
const LANGS222 = ["he", "en", "ar", "de", "es", "fr", "hi", "it", "ja", "ko", "pt", "ru", "tr", "vi", "zh"];
test("41 harmless cache-busting query on a shell file serves the canonical cached entry, zero network", async () => {
  const w = makeWorld(); await w.install(); w.netLog.length = 0;
  const a = await w.fetch("/app.js"), b = await w.fetch("/app.js?v=39");
  assert.ok(b.handled); assert.strictEqual(await b.response.text(), await a.response.text()); assert.strictEqual(w.netLog.length, 0);
});
test("42 every harmless key (v, ver, version, cb, t, ts, _) maps to the same canonical entry", async () => {
  const w = makeWorld(); await w.install(); w.netLog.length = 0;
  for (const q of ["v=1", "ver=2.0", "version=abc-3", "cb=123", "t=1700000000", "ts=9", "_=x", "v=1&t=2"]) {
    const r = await w.fetch("/style.css?" + q); assert.strictEqual(await r.response.text(), "body:/style.css", q);
  }
  assert.strictEqual(w.netLog.length, 0);
});
test("43 unknown query on a shell file is rejected (400) and never fetched from the network", async () => {
  const w = makeWorld(); await w.install(); w.netLog.length = 0;
  for (const q of ["x=1", "v=1&x=2", "v=" + "a".repeat(40), "v=a%20b", "redirect=//evil"]) {
    const r = await w.fetch("/app.js?" + q); assert.ok(r.handled, q); assert.strictEqual(r.response.status, 400, q);
  }
  assert.strictEqual(w.netLog.length, 0);
});
test("44 old controlled client (v37 cache present) with a versioned shell URL never fetches the network or reads the old cache", async () => {
  const w = makeWorld(); await w.populate("muzika-app-v37", "-OLD"); await w.install(); w.netLog.length = 0;
  const r = await w.fetch("/app.js?v=99"); assert.ok(!/OLD/.test(await r.response.text())); assert.strictEqual(w.netLog.length, 0);
});
test("45 evicted shell file + versioned query: honest 503, no network fetch of a possibly mismatched shell", async () => {
  const w = makeWorld(); await w.install(); w.stores.get(CUR).delete(ORIGIN + "/app.js"); w.netLog.length = 0;
  const r = await w.fetch("/app.js?v=40"); assert.strictEqual(r.response.status, 503); assert.deepStrictEqual(w.netLog, [ORIGIN + "/service-worker.js"]);
});
test("46 repeated query variants of one language pack create exactly one cache entry", async () => {
  const w = makeWorld(); await w.install(); const n = w.stores.get(CUR).size;
  for (const q of ["", "?v=1", "?v=2", "?cb=3", "?t=4", "?_=5"]) await w.fetch("/songs/ja.js" + q);
  assert.strictEqual(w.stores.get(CUR).size, n + 1); assert.ok(w.stores.get(CUR).has(ORIGIN + "/songs/ja.js"));
  assert.ok(Array.from(w.stores.get(CUR).keys()).every((k) => k.indexOf("?") === -1));
});
test("47 arbitrary query variants of a language pack are passed to the network and never cached", async () => {
  const w = makeWorld(); await w.install(); const n = w.stores.get(CUR).size;
  for (let i = 0; i < 25; i++) { const r = await w.fetch("/songs/ko.js?junk=" + i); assert.strictEqual(r.response.status, 200); }
  assert.strictEqual(w.stores.get(CUR).size, n);
});
test("48 language cache is bounded: all 15 supported packs with many variants add at most 14 entries (he is precached)", async () => {
  const w = makeWorld(); await w.install(); const n = w.stores.get(CUR).size;
  for (const l of LANGS222) for (const q of ["", "?v=1", "?v=2", "?z=" + l]) await w.fetch("/songs/" + l + ".js" + q);
  assert.strictEqual(w.stores.get(CUR).size, n + LANGS222.length - 1);
});
test("49 unsupported two-letter pack path is not intercepted", async () => {
  const w = makeWorld(); await w.install(); assert.strictEqual((await w.fetch("/songs/xx.js")).handled, false);
});
test("50 user-selected missing pack: offline -> 503 and nothing cached; retry online succeeds and caches once", async () => {
  const w = makeWorld(); await w.install(); const n = w.stores.get(CUR).size; w.online = false;
  const off = await w.fetch("/songs/de.js?v=1"); assert.strictEqual(off.response.status, 503); assert.strictEqual(w.stores.get(CUR).size, n);
  w.online = true; const on = await w.fetch("/songs/de.js?v=1"); assert.strictEqual(on.response.status, 200);
  assert.strictEqual(w.stores.get(CUR).size, n + 1); w.online = false;
  assert.strictEqual((await w.fetch("/songs/de.js")).response.status, 200);
});
test("51 a failed (500) pack fetch is not cached and a later retry recovers", async () => {
  const w = makeWorld(); await w.install(); w.routes["/songs/fr.js"] = 500; const n = w.stores.get(CUR).size;
  assert.strictEqual((await w.fetch("/songs/fr.js")).response.status, 500); assert.strictEqual(w.stores.get(CUR).size, n);
  delete w.routes["/songs/fr.js"]; assert.strictEqual((await w.fetch("/songs/fr.js")).response.status, 200); assert.strictEqual(w.stores.get(CUR).size, n + 1);
});
test("52 navigation with a query is served from the cached index and the request URL is not rewritten", async () => {
  const w = makeWorld(); await w.install(); w.netLog.length = 0; w.online = false;
  const r = await w.fetch("/?utm_source=x&lang=ja", { mode: "navigate" }); assert.ok(r.handled); assert.strictEqual(r.response.status, 200); assert.strictEqual(w.netLog.length, 0);
  assert.ok(/ignoreSearch: true/.test(SW_SRC) && !/handleNavigation[\s\S]{0,200}canonicalKey/.test(SW_SRC));
});
test("53 navigation with the shell evicted fails closed when the network version is unknown", async () => {
  const w = makeWorld(); await w.install(); w.stores.get(CUR).clear(); w.netLog.length = 0;
  const r = await w.fetch("/?a=1&b=2", { mode: "navigate" }); assert.strictEqual(r.response.status, 503); assert.deepStrictEqual(w.netLog, [ORIGIN + "/service-worker.js"]);
});
test("54 unrelated caches are untouched by shell and language-pack requests", async () => {
  const w = makeWorld({ caches: ["sofrim-yamim-v3", "other"] }); await w.install(); await w.activate();
  const before = ["sofrim-yamim-v3", "other"].map((n) => w.stores.get(n).size);
  await w.fetch("/songs/it.js?v=1"); await w.fetch("/app.js?v=2"); await w.fetch("/app.js?x=1");
  assert.deepStrictEqual(["sofrim-yamim-v3", "other"].map((n) => w.stores.get(n).size), before);
});
test("55 Range requests on a shell file or pack with a query are not intercepted", async () => {
  const w = makeWorld(); await w.install();
  assert.strictEqual((await w.fetch("/app.js?v=1", { headers: { Range: "bytes=0-9" } })).handled, false);
  assert.strictEqual((await w.fetch("/songs/ja.js?v=1", { headers: { Range: "bytes=0-9" } })).handled, false);
});
test("56 non-GET requests with a canonical query are not intercepted", async () => {
  const w = makeWorld(); await w.install();
  for (const m of ["POST", "PUT", "DELETE"]) assert.strictEqual((await w.fetch("/app.js?v=1", { method: m })).handled, false, m);
});
test("57 cross-origin requests (provider, analytics) with shell-like paths are not intercepted", async () => {
  const w = makeWorld(); await w.install();
  for (const u of ["https://www.youtube.com/app.js?v=1", "https://cdn.example.com/songs/ja.js", "https://www.google-analytics.com/index.html"])
    assert.strictEqual((await w.fetch(u)).handled, false, u);
});
test("58 unknown paths with harmless queries are not intercepted (music/provider requests untouched)", async () => {
  const w = makeWorld(); await w.install();
  for (const u of ["/audio/x.mp3?v=1", "/api/search?q=a", "/songs/he.json?v=1", "/app.js.map"]) assert.strictEqual((await w.fetch(u)).handled, false, u);
});
test("59 stable-key policy is documented in code comments", () => { assert.ok(/STABLE-KEY POLICY \(MZ-222\)/.test(SW_SRC)); });


test("60 two worker versions share storage without rewriting the active shell", async () => {
  const oldName = "muzika-app-v38";
  const old = makeWorld({ source: SW_SRC.replace(CUR, oldName) });
  old.routes["/app.js"] = "old-app"; await old.install();
  const next = makeWorld({ stores: old.stores });
  next.routes["/app.js"] = "new-app"; await next.install();
  assert.strictEqual(await (await old.fetch("/app.js")).response.text(), "old-app");
  assert.strictEqual(await (await next.fetch("/app.js")).response.text(), "new-app");
  await next.activate(); assert.ok(!next.stores.has(oldName));
});
test("61 failed install waits for delayed writes and preserves active cache", async () => {
  const oldName = "muzika-app-v38";
  const w = makeWorld(); await w.populate(oldName, "-OLD");
  let finish, started; const latch = new Promise((r) => { finish = r; }); const began = new Promise((r) => { started = r; });
  w.beforePut = async (u) => { if (u.endsWith("/style.css")) { started(); await latch; } };
  w.routes["/app.js"] = 500;
  let settled = false; const result = rejects(w.install()).then((r) => { settled = true; return r; });
  await began; for (let i=0;i<8;i++) await Promise.resolve();
  assert.strictEqual(settled, false); finish(); await result;
  assert.ok(!w.stores.has(CUR)); assert.strictEqual(w.stores.get(oldName).size, SHELL.length);
});
test("62 malformed pack suffix and unrelated legal navigation are not intercepted", async () => {
  const w = makeWorld(); await w.install();
  for (const p of ["/songs/heXjs", "/songs/ja-js", "/songs/he.js.bak"]) assert.strictEqual((await w.fetch(p)).handled,false);
  for (const p of ["/privacy-policy.html", "/terms.html", "/missing"]) assert.strictEqual((await w.fetch(p,{mode:"navigate"})).handled,false);
});
test("63 pack response waits for cache write; rejected write still returns online response", async () => {
  const w = makeWorld(); await w.install();
  let finish, started; const latch = new Promise((r) => { finish = r; }); const began = new Promise((r) => { started = r; });
  w.beforePut = async (u) => { if (u.endsWith("/songs/ja.js")) { started(); await latch; } };
  let settled = false; const p = w.fetch("/songs/ja.js").then((r)=>{settled=true;return r;});
  await began; await Promise.resolve(); assert.strictEqual(settled,false); finish(); await p;
  w.online=false; assert.strictEqual((await w.fetch("/songs/ja.js")).response.status,200);
  w.online=true; w.beforePut=async (u)=>{if(u.endsWith("/songs/ko.js"))throw new Error("quota");};
  assert.strictEqual((await w.fetch("/songs/ko.js")).response.status,200);
  w.online=false; assert.strictEqual((await w.fetch("/songs/ko.js")).response.status,503);
});
test("64 precached default-language pack miss also fails closed", async () => {
  const w = makeWorld(); await w.install(); w.stores.get(CUR).delete(ORIGIN+"/songs/he.js"); w.netLog.length=0;
  assert.strictEqual((await w.fetch("/songs/he.js")).response.status,503);
  assert.strictEqual((await w.fetch("/songs/he.js?untrusted=1")).response.status,400);
  assert.ok(w.netLog.every((u) => u === ORIGIN + "/service-worker.js"), "only the generation check may reach the network");
});

test("R1 missing shell repairs before returning HTML, preserves language packs", async () => {
  const w = makeWorld(); await w.install(); await w.fetch("/songs/ja.js");
  w.routes["/service-worker.js"] = SW_SRC;
  w.stores.get(CUR).delete(ORIGIN + "/app.js");
  w.stores.get(CUR).delete(ORIGIN + "/gameFinale.js");
  assert.strictEqual((await w.fetch("/", { mode: "navigate" })).response.status, 200);
  assert.ok(w.stores.get(CUR).has(ORIGIN + "/app.js"));
  assert.ok(w.stores.get(CUR).has(ORIGIN + "/gameFinale.js"));
  assert.ok(w.stores.get(CUR).has(ORIGIN + "/songs/ja.js"));
  w.online = false;
  assert.strictEqual((await w.fetch("/", { mode: "navigate" })).response.status, 200);
});
test("R2 entire missing cache repairs only for the same generation", async () => {
  const w = makeWorld(); w.routes["/service-worker.js"] = SW_SRC;
  assert.strictEqual((await w.fetch("/", { mode: "navigate" })).response.status, 200);
  assert.strictEqual(w.stores.get(CUR).size, SHELL.length);
});
test("R3 concurrent navigations share a single repair", async () => {
  const w = makeWorld(); await w.install(); w.routes["/service-worker.js"] = SW_SRC;
  w.stores.get(CUR).delete(ORIGIN + "/app.js"); w.netLog.length = 0;
  const r = await Promise.all([w.fetch("/", { mode: "navigate" }), w.fetch("/index.html", { mode: "navigate" })]);
  assert.deepStrictEqual(r.map(x => x.response.status), [200, 200]);
  assert.strictEqual(w.netLog.filter(x => x === ORIGIN + "/app.js").length, 1);
});
test("R4 different deployment rejects repair without fetching shell bytes and retires the damaged generation", async () => {
  const w = makeWorld(); await w.install(); w.routes["/service-worker.js"] = SW_SRC.replace(CUR, "muzika-app-v999");
  w.stores.get(CUR).delete(ORIGIN + "/app.js"); w.netLog.length = 0;
  const r = await w.fetch("/", { mode: "navigate" });
  assert.strictEqual(r.response.status, 503); assert.ok(/Updating/.test(await r.response.text()));
  assert.deepStrictEqual(w.netLog, [ORIGIN + "/service-worker.js"]);
  assert.ok(!w.stores.has(CUR), "damaged generation cache removed, nothing from the newer deploy written");
});
test("R5 failed fetch writes none of the missing entries and later retries", async () => {
  const w = makeWorld(); await w.install(); w.routes["/service-worker.js"] = SW_SRC;
  for (const p of ["/app.js", "/gameFinale.js"]) w.stores.get(CUR).delete(ORIGIN + p);
  w.routes["/gameFinale.js"] = 503;
  assert.strictEqual((await w.fetch("/", { mode: "navigate" })).response.status, 503);
  for (const p of ["/app.js", "/gameFinale.js"]) assert.ok(!w.stores.get(CUR).has(ORIGIN + p));
  delete w.routes["/gameFinale.js"];
  assert.strictEqual((await w.fetch("/", { mode: "navigate" })).response.status, 200);
});
test("R6 damaged cache offline fails explicitly, reconnect repairs", async () => {
  const w = makeWorld(); await w.install(); w.routes["/service-worker.js"] = SW_SRC;
  w.stores.get(CUR).delete(ORIGIN + "/app.js"); w.online = false;
  assert.strictEqual((await w.fetch("/", { mode: "navigate" })).response.status, 503);
  w.online = true;
  assert.strictEqual((await w.fetch("/", { mode: "navigate" })).response.status, 200);
});
test("R7 cache write failure fails closed and releases the repair for retry", async () => {
  const w = makeWorld(); await w.install(); w.routes["/service-worker.js"] = SW_SRC;
  w.stores.get(CUR).delete(ORIGIN + "/app.js");
  w.beforePut = async (url) => { if (url === ORIGIN + "/app.js") throw new Error("quota"); };
  assert.strictEqual((await w.fetch("/", { mode: "navigate" })).response.status, 503);
  delete w.beforePut;
  assert.strictEqual((await w.fetch("/", { mode: "navigate" })).response.status, 200);
});

// ---- review findings on PR #28 (Codex, 2026-12-18)
test("R8 only optional files missing + offline: cached app still opens", async () => {
  const w = makeWorld(); await w.install();
  for (const p of ["/icons/icon-512.png", "/manifest.json", "/"]) w.stores.get(CUR).delete(ORIGIN + p);
  w.online = false;
  const r = await w.fetch("/", { mode: "navigate" }); assert.strictEqual(r.response.status, 200);
});
test("R9 shell file evicted after load is repaired on its own request from the same generation", async () => {
  const w = makeWorld(); await w.install(); w.routes["/service-worker.js"] = SW_SRC;
  w.stores.get(CUR).delete(ORIGIN + "/share.js"); w.netLog.length = 0;
  const r = await w.fetch("/share.js"); assert.strictEqual(r.response.status, 200);
  assert.ok(w.stores.get(CUR).has(ORIGIN + "/share.js"));
});
test("R10 offline navigation page is readable HTML in Hebrew and English with a retry control", async () => {
  const w = makeWorld(); await w.install(); w.stores.get(CUR).delete(ORIGIN + "/app.js"); w.online = false;
  const r = await w.fetch("/", { mode: "navigate" }); const t = await r.response.text();
  assert.strictEqual(r.response.status, 503); assert.ok(/text\/html/.test(r.response.headers.get("content-type")));
  assert.ok(/Offline/.test(t) && /<button/.test(t) && /[\u0590-\u05FF]/.test(t));
});
test("R11 a body that fails mid-download is never written to the cache", async () => {
  const w = makeWorld(); await w.install(); w.routes["/service-worker.js"] = SW_SRC;
  w.stores.get(CUR).delete(ORIGIN + "/app.js");
  const broken = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("partial")); c.error(new Error("connection reset")); } }));
  const real = w.routes["/app.js"]; w.routes["/app.js"] = undefined;
  const ctxFetch = w.fetchHook; w.fetchHook = (u) => (u.endsWith("/app.js") ? broken : null);
  const r = await w.fetch("/", { mode: "navigate" });
  w.fetchHook = ctxFetch; w.routes["/app.js"] = real;
  assert.strictEqual(r.response.status, 503); assert.ok(!w.stores.get(CUR).has(ORIGIN + "/app.js"));
});

async function runMocked() {
  for (const t of queue) { try { await t.fn(); passed++; console.log("ok   - " + t.name); } catch (e) { failed++; console.log("FAIL - " + t.name + "\n       " + (e && e.stack || e).toString().split("\n").slice(0, 4).join("\n       ")); } }
  console.log("\nMOCKED CASES: " + (failed ? "FAILED " + failed + "/" + queue.length : "ALL PASSED " + passed + "/" + queue.length));
}

// ================================================================ real browser (optional, --browser)
function findBrowser() {
  const c = [process.env.MUZIKA_BROWSER, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean);
  return c.find((f) => { try { return fs.existsSync(f); } catch (e) { return false; } }) || null;
}

async function runBrowser() {
  const os = require("os"), http = require("http"), cp = require("child_process");
  globalThis.fetch = REAL_FETCH; // loopback CDP driver only
  const runs = Number((process.argv.find((a) => a.startsWith("--runs=")) || "--runs=10").split("=")[1]);
  const exe = findBrowser();
  if (!exe || typeof WebSocket !== "function") { console.log("BROWSER ACCEPTANCE: BLOCKED (no installed Chromium-based browser) - not a pass"); return { failed: 0, blocked: true }; }
  const BASE_SHA = "7ca57331858be58958f4f7cab8d9e05c97c1277a"; // MZ-201: the exact base of this task
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "mz204-base-"));
  cp.execFileSync("git", ["ls-tree", "-r", "--name-only", BASE_SHA], { cwd: ROOT }).toString().split("\n").filter((f) => f && /^(index\.html|style\.css|i18n\.js|lang\.js|app\.js|musicProvider\.js|challenge\.js|shuffleEngine\.js|analytics\.js|score\.js|share\.js|manifest\.json|service-worker\.js|icons\/)/.test(f))
    .forEach((f) => { fs.mkdirSync(path.dirname(path.join(baseDir, f)), { recursive: true }); fs.writeFileSync(path.join(baseDir, f), cp.execFileSync("git", ["show", BASE_SHA + ":" + f], { cwd: ROOT, maxBuffer: 1 << 26 })); });
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
  function serve(dir) {
    const state = { hits: [], down: false }; // down: connection reset (CDP offline emulation does not cover the service worker's own fetches)
    return new Promise((res) => {
      const srv = http.createServer((req, rsp) => {
        let p = decodeURIComponent(req.url.split("?")[0]); if (state.down) return req.socket.destroy(); state.hits.push(p); if (p === "/") p = "/index.html";
        if (p === "/__blank") { rsp.writeHead(200, { "content-type": "text/html" }); return rsp.end("<!doctype html><title>blank</title>"); }
        const f = path.join(/^\/songs\//.test(p) ? ROOT : dir, p); // songs: read-only from the repo
        fs.readFile(f, (err, buf) => { if (err) { rsp.writeHead(404); return rsp.end(); } rsp.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); rsp.end(buf); });
      }).listen(0, "127.0.0.1", () => res({ srv, port: srv.address().port, state }));
    });
  }
  const cand = await serve(ROOT), base = await serve(baseDir);
  const dbg = 9800 + Math.floor(Math.random() * 150); const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mz204-prof-"));
  const proc = cp.spawn(exe, ["--headless=new", "--remote-debugging-port=" + dbg, "--user-data-dir=" + profile, "--no-first-run", "--disable-gpu", "--disable-extensions", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: "ignore" });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let target = null;
  for (let i = 0; i < 100 && !target; i++) { try { target = (await (await fetch("http://127.0.0.1:" + dbg + "/json/list")).json()).find((t) => t.type === "page"); } catch (e) { /* starting */ } if (!target) await sleep(200); }
  if (!target) { proc.kill(); console.log("BROWSER ACCEPTANCE: BLOCKED (no debugging endpoint) - not a pass"); return { failed: 0, blocked: true }; }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(); const handlers = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } else if (d.method && handlers[d.method]) handlers[d.method].forEach((f) => f(d.params)); };
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const on = (n, f) => { (handlers[n] = handlers[n] || []).push(f); };
  const errors = []; const external = new Set(); let allowed = [];
  on("Runtime.exceptionThrown", (p) => errors.push("exception: " + ((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text)));
  on("Fetch.requestPaused", (p) => { if (allowed.some((o) => p.request.url.startsWith(o))) send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {}); else { external.add(p.request.url.replace(/[?#].*$/, "")); send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(() => {}); } });
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  allowed = ["http://127.0.0.1:" + cand.port + "/", "http://127.0.0.1:" + base.port + "/", "data:", "about:", "blob:"];
  const evalIn = async (e) => { const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); return r.result.value; };
  const waitFor = async (e, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 4000)) { try { if (await evalIn(e)) return true; } catch (x) { /* navigating */ } await sleep(40); } return false; };
  const offline = (o) => { cand.state.down = o; base.state.down = o; return send("Network.emulateNetworkConditions", { offline: o, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); };
  let bad = 0, checks = 0; const failures = [];
  const expect = (c, m) => { checks++; if (!c) { bad++; failures.push(m); } };
  const url = (port, q) => "http://127.0.0.1:" + port + "/index.html" + (q || "");
  const SCORE = JSON.stringify({ teamCount: 2, scores: [3, 4], names: ["A", "B"], customNames: [false, false], configured: true, target: 0, rounds: 0, undo: null });
  const bytesIn = "(async function(){var t=0,n=0,names=await caches.keys();for(var i=0;i<names.length;i++){var c=await caches.open(names[i]);var ks=await c.keys();for(var j=0;j<ks.length;j++){var r=await c.match(ks[j]);t+=(await r.clone().arrayBuffer()).byteLength;n++}}return JSON.stringify({names:names,files:n,bytes:t})})()";
  async function fresh(port, width, store) { // reset origin state, load online, wait until the page is controlled by an active worker
    await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: true }); await offline(false);
    await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/__blank" }); await waitFor("document.title==='blank'");
    await evalIn("(async function(){var r=await navigator.serviceWorker.getRegistrations();for(var i=0;i<r.length;i++)await r[i].unregister();var k=await caches.keys();for(var j=0;j<k.length;j++)await caches.delete(k[j]);localStorage.clear();" + Object.keys(store).map((k) => "localStorage.setItem(" + JSON.stringify(k) + "," + JSON.stringify(store[k]) + ");").join("") + "return 1})()");
    await send("Page.navigate", { url: url(port) }); await waitFor("document.readyState==='complete'");
    await waitFor("navigator.serviceWorker.getRegistration().then(function(r){return !!(r&&r.active)})", 8000);
    await sleep(300);
    await send("Page.navigate", { url: url(port) }); await waitFor("document.readyState==='complete'");
    await sleep(200);
  }
  const ready = "(function(){var t=document.getElementById('songTitle').textContent,h=document.getElementById('howto');return !!((t&&t!=='\u2014'&&t.length>1)||(h&&!h.hidden))})()";
  const MEAS = "(function(){var vw=innerWidth;return JSON.stringify({o:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-vw})})()";

  const LOCALES = [["he", "rtl"], ["en", "ltr"], ["ar", "rtl"], ["de", "ltr"]];
  for (const w of [320, 412]) for (const [l, dir] of LOCALES) {
    const lab = w + "px/" + l; errors.length = 0;
    await fresh(cand.port, w, { "muzika-howto-v2": "1", "muzika-lang-v3": l, "muzika-score-state-v1": SCORE, "muzika-recent-v1": "[\"keep\"]" });
    const caches1 = JSON.parse(await evalIn(bytesIn));
    expect(caches1.names.length === 1 && caches1.names[0] === CUR, lab + ": exactly one Muzika cache " + JSON.stringify(caches1.names));
    await offline(true); const hits0 = cand.state.hits.length;
    await send("Page.navigate", { url: url(cand.port, "?c=offline") }); await waitFor("document.readyState==='complete'");
    expect(await waitFor(ready, 5000), lab + ": offline cold start reaches UI-ready");
    expect(await evalIn("!!navigator.serviceWorker.controller"), lab + ": page controlled by the service worker");
    expect(await evalIn("document.documentElement.dir==='" + dir + "'&&document.documentElement.lang==='" + l + "'"), lab + ": dir/lang offline");
    expect(JSON.parse(await evalIn(MEAS)).o <= 0, lab + ": no horizontal overflow offline");
    expect(await evalIn("(function(){var s=JSON.parse(localStorage.getItem('muzika-score-state-v1'));return s.scores[0]===3&&s.scores[1]===4&&localStorage.getItem('muzika-recent-v1').indexOf('keep')>=0})()"), lab + ": score + recent preserved " + await evalIn("localStorage.getItem('muzika-score-state-v1')+localStorage.getItem('muzika-recent-v1')"));
    expect(cand.state.hits.length === hits0, lab + ": offline start made no server request");
    const other = l === "ja" ? "ko" : "ja"; // never visited => not in cache
    await evalIn("MuzikaLang.set('" + other + "');1");
    expect(await waitFor("!document.getElementById('langRetryBtn').hidden", 4000), lab + ": offline uncached language shows the retry control " + await evalIn("JSON.stringify({h:document.getElementById('langRetryBtn').hidden,l:MuzikaLang.get(),t:document.getElementById('songTitle').textContent,n:navigator.onLine})"));
    expect(await evalIn("localStorage.getItem('muzika-lang-v3')==='" + other + "'&&!document.querySelector('#videoFrame iframe')"), lab + ": choice kept, nothing playable claimed");
    const btn = JSON.parse(await evalIn("(function(){var r=document.getElementById('langRetryBtn').getBoundingClientRect();return JSON.stringify({w:r.width,h:r.height})})()"));
    expect(btn.h >= 43.5 && btn.w >= 43.5, lab + ": retry target >=44px " + btn.w + "x" + btn.h);
    expect(JSON.parse(await evalIn(MEAS)).o <= 0, lab + ": no overflow in the recoverable state");
    await offline(false); await evalIn("window.dispatchEvent(new Event('online'));1");
    expect(await waitFor("document.getElementById('langRetryBtn').hidden&&!!document.querySelector('#videoFrame iframe')||(document.getElementById('langRetryBtn').hidden&&" + ready + ")", 6000), lab + ": reconnect retried and loaded the pack");
    expect(await evalIn("localStorage.getItem('muzika-lang-v3')==='" + other + "'&&JSON.parse(localStorage.getItem('muzika-score-state-v1')).scores[1]===4"), lab + ": choice + score intact after reconnect");
    expect(errors.length === 0, lab + ": JS exceptions " + errors.slice(0, 2).join(" | "));
  }

  // upgrade on the same origin: an older Muzika cache and an unrelated cache exist before the (new) worker installs
  await fresh(cand.port, 360, { "muzika-lang-v3": "en", "muzika-score-state-v1": SCORE });
  await evalIn("(async function(){await caches.open('muzika-app-v37');await caches.open('unrelated-keep');var r=await navigator.serviceWorker.getRegistration();await r.unregister();return 1})()");
  await send("Page.navigate", { url: url(cand.port) }); await waitFor("document.readyState==='complete'");
  await waitFor("navigator.serviceWorker.getRegistration().then(function(r){return !!(r&&r.active)})", 8000); await sleep(500);
  const names = JSON.parse(await evalIn("caches.keys().then(function(k){return JSON.stringify(k)})"));
  expect(names.indexOf("muzika-app-v37") === -1 && names.indexOf(CUR) !== -1 && names.indexOf("unrelated-keep") !== -1, "upgrade: old Muzika cache removed, unrelated cache kept: " + JSON.stringify(names));
  expect(await evalIn("JSON.parse(localStorage.getItem('muzika-score-state-v1')).scores[1]===4"), "upgrade: score kept");

  const sizes = {};
  for (const [who, dir, port] of [["base", baseDir, base.port], ["cand", ROOT, cand.port]]) {
    const sw = fs.readFileSync(path.join(dir, "service-worker.js"));
    const shell = (/APP_SHELL = \[([\s\S]*?)\]/.exec(sw.toString())[1].match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1)).filter((f) => f !== "/");
    let total = 0; shell.forEach((f) => { total += fs.statSync(path.join(/^\/songs\//.test(f) ? ROOT : dir, f)).size; });
    await fresh(port, 360, { "muzika-howto-v2": "1", "muzika-lang-v3": "he" });
    sizes[who] = { shellFiles: shell.length, shellBytesOnDisk: total, swBytes: sw.length, cache: JSON.parse(await evalIn(bytesIn)) };
  }
  async function ttr(port) {
    await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/__blank" }); await waitFor("document.title==='blank'");
    await evalIn("localStorage.setItem('muzika-howto-v2','1');localStorage.setItem('muzika-lang-v3','he');1");
    await send("Page.navigate", { url: url(port, "?r=" + Math.random()) }); await waitFor("document.readyState==='complete'");
    return evalIn("new Promise(function(res){var s=performance.now();(function p(){if(" + ready + "||performance.now()-s>6000)res({ms:Math.round(performance.now()),ok:" + ready + "});else setTimeout(p,5)})()})");
  }
  const t = { base: [], cand: [] };
  await fresh(base.port, 360, { "muzika-howto-v2": "1", "muzika-lang-v3": "he" }); await fresh(cand.port, 360, { "muzika-howto-v2": "1", "muzika-lang-v3": "he" });
  for (let i = 0; i < runs; i++) for (const [who, port] of [["base", base.port], ["cand", cand.port]]) { const r = await ttr(port); t[who].push(r.ms); expect(r.ok, who + " startup run " + i + " reached UI-ready"); }
  const med = (a) => { const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
  const stat = (a) => "n=" + a.length + " median=" + med(a) + "ms min=" + Math.min.apply(null, a) + " max=" + Math.max.apply(null, a);
  console.log("\nSHELL/CACHE BYTES (OBSERVED, base " + BASE_SHA.slice(0, 7) + " vs candidate):");
  ["base", "cand"].forEach((k) => console.log("  " + k + ": shell files=" + sizes[k].shellFiles + " shell bytes on disk=" + sizes[k].shellBytesOnDisk + " service-worker.js bytes=" + sizes[k].swBytes + " Cache Storage files=" + sizes[k].cache.files + " bytes=" + sizes[k].cache.bytes + " caches=" + JSON.stringify(sizes[k].cache.names)));
  console.log("STARTUP READY (ms from navigation start, local server, active SW, headless, 360px): baseline " + stat(t.base) + " | candidate " + stat(t.cand));
  console.log("BROWSER: " + checks + " checks, " + bad + " failed; non-local requests blocked by harness: " + (Array.from(external).slice(0, 6).join(", ") || "none"));
  failures.slice(0, 60).forEach((f) => console.log("  BROWSER FAIL: " + f));
  console.log("BROWSER ACCEPTANCE: " + (bad ? "FAILED " + bad : "PASSED") + " (" + checks + " checks)");
  try { ws.close(); } catch (e) { /* ignore */ }
  proc.kill(); cand.srv.close(); base.srv.close();
  try { fs.rmSync(baseDir, { recursive: true, force: true }); fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* best effort */ }
  return { failed: bad };
}

(async () => {
  await runMocked(); let code = failed ? 1 : 0;
  if (process.argv.includes("--browser")) { try { const r = await runBrowser(); if (r && r.failed) code = 1; else if (r && r.blocked && code === 0) code = 2; } catch (e) { console.log("BROWSER ACCEPTANCE ERROR: " + (e && e.stack || e)); code = 1; } }
  else console.log("browser acceptance: NOT RUN (pass --browser)");
  process.exit(code);
})();
