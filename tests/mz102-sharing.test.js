// MZ-102 sharing tests: vm + mocked DOM/providers. No network, no external actions.
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var assert = require("assert");

var ROOT = path.join(__dirname, "..");
var read = function (f) { return fs.readFileSync(path.join(ROOT, f), "utf8"); };
var passed = 0, failed = 0;
var pending = [];
function test(name, fn) { pending.push({ name: name, fn: fn }); }

function makeEl(id) {
  var handlers = {};
  var el = {
    id: id, hidden: false, textContent: "", value: "", innerHTML: "", disabled: false, style: {}, children: [],
    classList: { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } },
    addEventListener: function (n, f) { (handlers[n] = handlers[n] || []).push(f); },
    click: function () { (handlers.click || []).forEach(function (f) { f({ target: el }); }); },
    setAttribute: function () {}, getAttribute: function () { return null; }, removeAttribute: function () {},
    appendChild: function (c) { el.children.push(c); return c; }, removeChild: function () {},
    querySelector: function () { return null; }, querySelectorAll: function () { return []; },
    focus: function () {}, select: function () { el.selected = true; }, getBoundingClientRect: function () { return { width: 100, height: 20 }; },
    getContext: function () {
      return new Proxy({}, {
        get: function () { return function () { return { addColorStop: function () {} }; }; },
        set: function () { return true; }
      });
    },
    toBlob: function (cb) { cb({ size: 1 }); },
    offsetWidth: 0, scrollWidth: 0, clientWidth: 0
  };
  return el;
}

// opts: search, navLang, share, canShare, clipboard, storageDenied, files
function boot(opts) {
  opts = opts || {};
  var els = {};
  var events = [];
  var opened = [];
  var doc = {
    readyState: "complete", title: "", head: makeEl("head"), body: makeEl("body"), documentElement: makeEl("html"),
    getElementById: function (id) { return els[id] || (els[id] = makeEl(id)); },
    querySelector: function () { return null; }, querySelectorAll: function () { return []; },
    createElement: function (t) { return makeEl(t); }, addEventListener: function () {}
  };
  var storage = {};
  var win = {
    location: { search: opts.search || "", href: "https://localhost/" + (opts.search || ""), origin: "https://localhost" },
    document: doc, console: console,
    addEventListener: function () {}, setTimeout: function () { return 1; }, clearTimeout: function () {},
    open: function (u) { opened.push(u); },
    confirm: function () { return true; },
    getComputedStyle: function () { return { fontSize: "16px" }; },
    MuzikaAnalytics: { track: function (n, p) { events.push({ name: n, params: p || {} }); }, songAdvanced: function () {} }
  };
  win.window = win;
  var nav = { languages: [opts.navLang || "en"], language: opts.navLang || "en" };
  if (opts.share) nav.share = opts.share;
  if (opts.canShare) nav.canShare = opts.canShare;
  if (opts.clipboard) nav.clipboard = opts.clipboard;
  var ctx = vm.createContext({
    window: win, document: doc, navigator: nav, URL: URL, URLSearchParams: URLSearchParams, Promise: Promise,
    console: console, Math: Math, Date: Date, JSON: JSON, Intl: Intl, Set: Set, Array: Array, Object: Object,
    File: function File(parts, name, o) { this.name = name; this.type = o && o.type; },
    setTimeout: win.setTimeout, clearTimeout: win.clearTimeout,
    localStorage: opts.storageDenied ? {
      getItem: function () { throw new Error("denied"); },
      setItem: function () { throw new Error("denied"); },
      removeItem: function () { throw new Error("denied"); }
    } : {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
      setItem: function (k, v) { storage[k] = String(v); },
      removeItem: function (k) { delete storage[k]; }
    },
    Event: function () {}
  });
  ["i18n.js", "markets.js", "challenge.js"].concat(opts.files || ["qr.js", "shareCard.js", "score.js", "share.js"]).forEach(function (f) {
    vm.runInContext(read(f), ctx, { filename: f });
  });
  return { win: win, els: els, events: events, opened: opened, ctx: ctx, nav: nav, doc: doc };
}

function names(env) { return env.events.map(function (e) { return e.name; }); }
function count(env, n) { return names(env).filter(function (x) { return x === n; }).length; }
function tick() { return new Promise(function (r) { setImmediate(r); }); }
// Minimal language controller stand-in using the real dictionary (lang.js is syntax-checked separately).
function langMod(env) {
  env.win.MuzikaLang = {
    current: "en",
    t: function (k) { var d = env.win.I18N[this.current] || {}; return d[k] || env.win.I18N.he[k] || k; },
    get: function () { return this.current; }
  };
  return env;
}
function abort() { var x = new Error("cancelled"); x.name = "AbortError"; return Promise.reject(x); }
var WEB = "https://muzika.sofrimyamim.com/";

// ---- challenge parsing ----
test("valid seed parsed, random installed", function () {
  var e = boot({ search: "?seed=12345&lang=fr&v=1" });
  assert.strictEqual(e.win.MuzikaChallenge.seed, 12345);
  assert.strictEqual(e.win.MuzikaChallenge.lang, "fr");
  assert.strictEqual(typeof e.win.MuzikaRandom, "function");
  assert.strictEqual(e.win.MuzikaChallenge.versionDiffers, false);
});
test("normal launch: no seed, Math.random untouched", function () {
  var e = boot({ search: "" });
  assert.strictEqual(e.win.MuzikaChallenge.isChallenge, false);
  assert.strictEqual(e.win.MuzikaRandom, undefined);
});
test("invalid/oversized/garbage seeds are rejected", function () {
  ["0", "00012", "4294967296", "99999999999", "-5", "1e5", "12ab", "%00", "1.5", "", "0x10", "%2012"].forEach(function (s) {
    var e = boot({ search: "?seed=" + s });
    assert.strictEqual(e.win.MuzikaChallenge.isChallenge, false, "seed=" + s);
    assert.strictEqual(e.win.MuzikaRandom, undefined);
  });
  assert.strictEqual(boot({ search: "?seed=" + "9".repeat(5000) }).win.MuzikaChallenge.isChallenge, false);
  assert.strictEqual(boot({ search: "?seed=4294967295" }).win.MuzikaChallenge.seed, 4294967295);
});
test("unsupported/malformed challenge language ignored, seed kept", function () {
  ["xx", "english", "EN", "<script>", "../..", "e", "zh-TW"].forEach(function (l) {
    var e = boot({ search: "?seed=7&lang=" + encodeURIComponent(l) });
    assert.strictEqual(e.win.MuzikaChallenge.lang, null, l);
    assert.strictEqual(e.win.MuzikaChallenge.seed, 7);
  });
  assert.strictEqual(boot({ search: "?lang=fr" }).win.MuzikaChallenge.lang, null, "lang without seed ignored");
});
test("same seed -> identical sequence; different seed differs", function () {
  var seq = function (q) { var e = boot({ search: q }); var a = []; for (var i = 0; i < 8; i++) a.push(e.win.MuzikaRandom()); return a.join(","); };
  assert.strictEqual(seq("?seed=555"), seq("?seed=555&lang=he&v=1"));
  assert.notStrictEqual(seq("?seed=555"), seq("?seed=556"));
});
test("engine: same pool+seed reproducible on fresh profiles; different history respects exclusions", function () {
  var songs = []; for (var i = 0; i < 40; i++) songs.push({ title: "t" + i, artist: "a" + (i % 9), year: 1980 + i });
  function run(seed, exclude) {
    var e = boot({ search: "?seed=" + seed, files: ["shuffleEngine.js"] });
    var eng = e.win.MuzikaShuffleEngine.create();
    var pool = songs.filter(function (s) { return exclude.indexOf(s.title) === -1; });
    var out = [];
    for (var j = 0; j < 6; j++) { var s = eng.pick(pool); eng.commit(s); out.push(s.title); }
    return out;
  }
  var a = run(42, []), b = run(42, []);
  assert.deepStrictEqual(a, b);
  var c = run(42, [a[0], a[2]]);
  c.forEach(function (t) { assert.ok(t !== a[0] && t !== a[2], "excluded song must not appear"); });
  assert.strictEqual(c.length, 6);
});
test("makeLink: canonical url, only seed/lang/v, no names/scores/location leak", function () {
  var e = langMod(boot({ search: "?seed=9&name=Bob&score=7&utm=x" }));
  e.win.MuzikaLang.current = "ja";
  var link = e.win.MuzikaChallenge.makeLink();
  var u = new URL(link);
  assert.strictEqual(u.origin + u.pathname, WEB);
  assert.deepStrictEqual(Array.from(u.searchParams.keys()).sort(), ["lang", "seed", "v"]);
  assert.strictEqual(u.searchParams.get("lang"), "ja");
  assert.ok(!/name|score|utm|Bob|localhost/.test(link));
  assert.ok(e.win.MuzikaChallenge.parseSeed(u.searchParams.get("seed")) !== null);
});
test("old link (no/other v) flagged as possibly different catalog; current v not", function () {
  assert.strictEqual(boot({ search: "?seed=5&lang=he" }).win.MuzikaChallenge.versionDiffers, true);
  assert.strictEqual(boot({ search: "?seed=5&v=99" }).win.MuzikaChallenge.versionDiffers, true);
  assert.strictEqual(boot({ search: "?seed=5&v=1" }).win.MuzikaChallenge.versionDiffers, false);
  assert.strictEqual(boot({ search: "?seed=5&v=abc" }).win.MuzikaChallenge.versionDiffers, true);
});
test("banner mentions catalog difference only when versions differ", function () {
  var e = langMod(boot({ search: "?seed=5" }));
  e.win.MuzikaChallenge.showBanner();
  assert.ok(e.els.challengeBanner.textContent.indexOf(e.win.I18N.en.challengeVersionNote) !== -1);
  var e2 = langMod(boot({ search: "?seed=5&v=1" }));
  e2.win.MuzikaChallenge.showBanner();
  assert.ok(e2.els.challengeBanner.textContent.indexOf(e2.win.I18N.en.challengeVersionNote) === -1);
});

// ---- invite flow ----
test("native share resolves -> only share_native_resolved; no copy, no WhatsApp, no 'delivered'", async function () {
  var sent = [];
  var e = langMod(boot({ share: function (p) { sent.push(p); return Promise.resolve(); }, clipboard: { writeText: function () { throw new Error("no"); } } }));
  e.els.shareBtn.click(); await tick();
  assert.deepStrictEqual(names(e), ["share_clicked", "share_native_resolved"]);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(e.opened.length, 0);
  assert.ok(sent[0].text.indexOf(WEB) !== -1);
  assert.ok(sent[0].text.indexOf("play.google.com") !== -1, "Android store option kept");
  assert.ok(!/share_completed|delivered/.test(names(e).join()));
});
test("native cancelled (AbortError) -> cancelled, no fallback, no WhatsApp", async function () {
  var e = langMod(boot({ share: abort, clipboard: { writeText: function () { throw new Error("no"); } } }));
  e.els.shareBtn.click(); await tick();
  assert.deepStrictEqual(names(e), ["share_clicked", "share_cancelled"]);
  assert.strictEqual(e.opened.length, 0);
  assert.notStrictEqual(e.els.shareFallback && e.els.shareFallback.hidden, false);
});
test("no native + clipboard ok -> copied", async function () {
  var copied = [];
  var e = langMod(boot({ clipboard: { writeText: function (t) { copied.push(t); return Promise.resolve(); } } }));
  e.els.shareBtn.click(); await tick();
  assert.deepStrictEqual(names(e), ["share_clicked", "share_copied"]);
  assert.strictEqual(copied.length, 1);
  assert.strictEqual(e.opened.length, 0);
});
test("clipboard rejected -> manual panel; WhatsApp opens only on explicit click", async function () {
  var e = langMod(boot({ clipboard: { writeText: function () { return Promise.reject(new Error("denied")); } } }));
  e.els.shareBtn.click(); await tick();
  assert.deepStrictEqual(names(e), ["share_clicked", "share_copy_failed", "share_fallback_shown"]);
  assert.strictEqual(e.els.shareFallback.hidden, false);
  assert.ok(e.els.shareFallbackText.value.indexOf(WEB) !== -1);
  assert.strictEqual(e.opened.length, 0);
  e.els.shareFallbackWa.click();
  assert.strictEqual(e.opened.length, 1);
  assert.ok(e.opened[0].indexOf("https://wa.me/?text=") === 0);
  assert.strictEqual(count(e, "share_fallback_opened"), 1);
  assert.ok(e.opened[0].indexOf(encodeURIComponent(WEB)) !== -1, "URL encoded");
});
test("no clipboard API at all -> manual panel", async function () {
  var e = langMod(boot({}));
  e.els.shareBtn.click(); await tick();
  assert.deepStrictEqual(names(e), ["share_clicked", "share_fallback_shown"]);
  assert.strictEqual(e.els.shareFallback.hidden, false);
});
test("clipboard.writeText throwing synchronously handled", async function () {
  var e = langMod(boot({ clipboard: { writeText: function () { throw new Error("sync"); } } }));
  e.els.shareBtn.click(); await tick();
  assert.strictEqual(count(e, "share_fallback_shown"), 1);
});
test("native fails with non-abort error -> clipboard, single count", async function () {
  var e = langMod(boot({ share: function () { return Promise.reject(new Error("boom")); }, clipboard: { writeText: function () { return Promise.resolve(); } } }));
  e.els.shareBtn.click(); await tick();
  assert.deepStrictEqual(names(e), ["share_clicked", "share_native_failed", "share_copied"]);
});
test("repeated taps while sheet open count once; later tap works", async function () {
  var resolve; var calls = 0;
  var e = langMod(boot({ share: function () { calls++; return new Promise(function (r) { resolve = r; }); } }));
  e.els.shareBtn.click(); e.els.shareBtn.click(); e.els.shareBtn.click(); await tick();
  assert.strictEqual(calls, 1); assert.strictEqual(count(e, "share_clicked"), 1);
  resolve(); await tick();
  e.els.shareBtn.click(); await tick();
  assert.strictEqual(calls, 2);
});
test("repeat after cancel allowed and tracked separately", async function () {
  var n = 0;
  var e = langMod(boot({ share: function () { n++; return n === 1 ? abort() : Promise.resolve(); } }));
  e.els.shareBtn.click(); await tick(); e.els.shareBtn.click(); await tick();
  assert.deepStrictEqual(names(e), ["share_clicked", "share_cancelled", "share_clicked", "share_native_resolved"]);
});
test("localStorage denied: sharing still works", async function () {
  var e = langMod(boot({ storageDenied: true, clipboard: { writeText: function () { return Promise.resolve(); } } }));
  e.els.shareBtn.click(); await tick();
  assert.strictEqual(count(e, "share_copied"), 1);
});
test("analytics missing: sharing does not throw", async function () {
  var e = langMod(boot({ clipboard: { writeText: function () { return Promise.resolve(); } } }));
  delete e.win.MuzikaAnalytics;
  e.els.shareBtn.click(); await tick();
});
test("iOS Safari sim: native share without file support -> text-only, canonical web URL", async function () {
  var p;
  var e = langMod(boot({ share: function (x) { p = x; return Promise.resolve(); }, canShare: function () { return false; } }));
  e.els.shareBtn.click(); await tick();
  assert.ok(p.text.indexOf(WEB) !== -1 && !p.files);
});
test("desktop sim: no native share, clipboard ok -> 1 action to a valid invitation", async function () {
  var e = langMod(boot({ clipboard: { writeText: function () { return Promise.resolve(); } } }));
  e.els.shareBtn.click(); await tick();
  assert.strictEqual(count(e, "share_copied"), 1);
});

// ---- score result sharing ----
test("score share native: active challenge link has only seed/lang/v (+bounded public setup), card attached", async function () {
  var p;
  var e = langMod(boot({ search: "?seed=4242&lang=en&v=1", share: function (x) { p = x; return Promise.resolve(); }, canShare: function () { return true; } }));
  await e.win.MuzikaScore.share();
  assert.deepStrictEqual(names(e), ["share_clicked", "share_native_resolved"]);
  assert.strictEqual(e.events[0].params.source, "score");
  var m = p.text.match(/https:\/\/\S+/g); var url = new URL(m[m.length - 1]);
  // SPEC-funnel-attribution: the message link also says it came from a score share (source only, no ids)
  // SPEC-growth-sharing decision 2 (b = score to beat, display only) and SPEC-growth-markets CAP-7 (m = market).
  assert.deepStrictEqual(Array.from(url.searchParams.keys()).sort(), ["b", "lang", "m", "seed", "utm_medium", "utm_source", "v"]);
  assert.strictEqual(url.searchParams.get("m"), "en-US");
  assert.strictEqual(url.searchParams.get("utm_source"), "share");
  assert.strictEqual(url.searchParams.get("utm_medium"), "score");
  assert.ok(p.files && p.files.length === 1);
});
test("score share cancelled / copied / fallback / repeated", async function () {
  var e = langMod(boot({ share: abort }));
  await e.win.MuzikaScore.share();
  assert.deepStrictEqual(names(e), ["share_clicked", "share_cancelled"]);
  assert.strictEqual(e.opened.length, 0);
  var e2 = langMod(boot({ clipboard: { writeText: function () { return Promise.resolve(); } } }));
  await e2.win.MuzikaScore.share();
  assert.deepStrictEqual(names(e2), ["share_clicked", "share_copied"]);
  var e3 = langMod(boot({ clipboard: { writeText: function () { return Promise.reject(new Error("x")); } } }));
  await e3.win.MuzikaScore.share();
  assert.strictEqual(e3.els.scoreShareFallback.hidden, false);
  assert.strictEqual(e3.opened.length, 0);
  e3.els.scoreShareFallbackWa.click();
  assert.strictEqual(e3.opened.length, 1);
  assert.strictEqual(count(e3, "share_fallback_opened"), 1);
  var e4 = langMod(boot({ share: function () { return new Promise(function () {}); } }));
  e4.win.MuzikaScore.share(); e4.win.MuzikaScore.share(); await tick();
  assert.strictEqual(count(e4, "share_clicked"), 1);
});

// ---- localization ----
var KEYS = ["shareInviteText", "shareChallengeText", "shareManual", "shareCopyBtn", "challengeVersionNote", "shareCopied", "shareText"];
test("all 15 locales have every sharing key (incl. en/he/ar/fr/es/ru/hi/ja/zh)", function () {
  var e = boot({});
  var codes = Object.keys(e.win.I18N);
  assert.strictEqual(codes.length, 15);
  codes.forEach(function (c) { KEYS.forEach(function (k) { assert.ok(typeof e.win.I18N[c][k] === "string" && e.win.I18N[c][k].length > 1, c + "." + k); }); });
  ["en", "he", "ar", "fr", "es", "ru", "hi", "ja", "zh"].forEach(function (c) { assert.ok(codes.indexOf(c) !== -1); });
});
test("per-locale link/invite/WhatsApp URL encoding round-trips; he/ar are RTL", function () {
  var base = boot({});
  ["he", "ar"].forEach(function (c) { assert.strictEqual(base.win.LANGS.filter(function (l) { return l.code === c; })[0].dir, "rtl"); });
  ["en", "he", "ar", "fr", "es", "ru", "hi", "ja", "zh"].forEach(function (c) {
    var env = langMod(boot({}));
    env.win.MuzikaLang.current = c;
    var link = env.win.MuzikaChallenge.makeLink({ seed: 123 });
    assert.ok(link.indexOf("?seed=123&lang=" + c + "&v=1") !== -1, c);
    var inv = env.win.MuzikaShareCore.inviteText();
    assert.ok(!/\{|undefined|shareInviteText/.test(inv), c);
    var wa = env.win.MuzikaShareCore.whatsappUrl(inv + "\n" + link);
    assert.ok(/^https:\/\/wa\.me\/\?text=[A-Za-z0-9%._~!*'()-]+$/.test(wa), "encoded " + c);
    assert.strictEqual(decodeURIComponent(wa.split("text=")[1]), inv + "\n" + link, c);
  });
});
test("markup/static: fallback panels, no premature completion events, no location.href leak, SW bump", function () {
  var html = read("index.html");
  ["shareFallback", "shareFallbackText", "shareFallbackCopy", "shareFallbackWa", "scoreShareFallback", "scoreShareStatus"].forEach(function (id) {
    assert.ok(html.indexOf('id="' + id + '"') !== -1, id);
  });
  assert.ok(!/share_completed/.test(read("share.js") + read("score.js")));
  assert.ok(!/window\.location\.href/.test(read("challenge.js") + read("share.js")));
  assert.ok((Number((/muzika-app-v(\d+)/.exec(read("service-worker.js")) || [0, 0])[1]) >= 37), "SW cache version must be >= v37 (bumped at least once since MZ-102)");
});

(async function () {
  for (var i = 0; i < pending.length; i++) {
    try { await pending[i].fn(); passed++; console.log("ok: " + pending[i].name); }
    catch (err) { failed++; console.log("FAIL: " + pending[i].name + "\n  " + (err && err.stack || err)); }
  }
  console.log((failed ? "FAILED " : "ALL PASSED ") + passed + "/" + (passed + failed));
  process.exit(failed ? 1 : 0);
})();
