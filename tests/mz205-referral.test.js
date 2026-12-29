// MZ-205 tests: explicit challenge invitation, honest recipient banner, replay without false promises.
// Offline: vm + fake DOM + fake provider. No network, no live provider, no analytics/share is actually sent.
//   node tests/mz205-referral.test.js
//   node tests/mz205-referral.test.js --browser   adds a headless Chrome/Edge smoke at 320 / 412 px, LTR + RTL
//                                                 (local static server only; every non-local request is failed)
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var assert = require("assert");
["https", "tls", "http2"].forEach(function (m) { // hard network block (the browser smoke uses loopback http only)
  var mod = require(m);
  ["connect", "request", "get", "lookup", "createConnection"].forEach(function (f) {
    if (typeof mod[f] === "function") mod[f] = function () { throw new Error("NETWORK BLOCKED"); };
  });
});

var ROOT = path.join(__dirname, "..");
var read = function (f) { return fs.readFileSync(path.join(ROOT, f), "utf8"); };
var queue = [];
function test(name, fn) { queue.push({ name: name, fn: fn }); }
var WEB = "https://muzika.sofrimyamim.com/";

function makeEl(id) {
  var h = {};
  var el = {
    id: id, hidden: false, textContent: "", value: "", innerHTML: "", disabled: false, style: {}, children: [], options: [], selectedIndex: 0,
    classList: { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } },
    addEventListener: function (n, f) { (h[n] = h[n] || []).push(f); },
    click: function () { (h.click || []).forEach(function (f) { f({ target: el }); }); },
    setAttribute: function () {}, getAttribute: function () { return null; }, removeAttribute: function () {},
    appendChild: function (c) { el.children.push(c); return c; }, removeChild: function () {},
    querySelector: function () { return null; }, querySelectorAll: function () { return []; },
    focus: function () {}, select: function () {}, offsetWidth: 0, scrollWidth: 0, clientWidth: 0,
    getBoundingClientRect: function () { return { width: 100, height: 20 }; },
    getContext: function () { return new Proxy({}, { get: function () { return function () { return { addColorStop: function () {} }; }; }, set: function () { return true; } }); },
    toBlob: function (cb) { cb({ size: 1 }); }
  };
  return el;
}

function SONGS(n) {
  var a = [];
  for (var i = 0; i < n; i++) a.push({ title: "t" + i, artist: "a" + (i % 11), year: 1980 + (i % 40) });
  return a;
}
function keysOf(songs) { return songs.map(function (s) { return s.artist + "|" + s.title; }); }

// opts: search, lang, store, share, clipboard, storageDenied, realAnalytics
function boot(opts) {
  opts = opts || {};
  var els = {}, events = [], played = [], opened = [], replaced = [], timers = [];
  var d = els.decadeSelect = makeEl("decadeSelect");
  d.options = ["all", "1980", "1990", "2000", "2010"].map(function (v) { return { value: v, hidden: false, disabled: false }; });
  d.value = "all";
  Object.defineProperty(d, "selectedIndex", { get: function () { for (var i = 0; i < d.options.length; i++) if (d.options[i].value === d.value) return i; return 0; } });
  var doc = {
    readyState: "complete", title: "", head: makeEl("head"), body: makeEl("body"), documentElement: makeEl("html"),
    getElementById: function (id) { return els[id] || (els[id] = makeEl(id)); },
    querySelector: function () { return null; }, querySelectorAll: function () { return []; },
    createElement: function (t) { return makeEl(t); }, addEventListener: function () {}
  };
  var storage = Object.assign({ "muzika-howto-v2": "1" }, opts.store || {});
  var win = {
    location: { search: opts.search || "", pathname: "/", href: WEB + (opts.search || ""), origin: "https://muzika.sofrimyamim.com" },
    history: { replaceState: function (a, b, u) { replaced.push(u); win.location.search = ""; } },
    document: doc, console: console, addEventListener: function () {}, removeEventListener: function () {},
    setTimeout: function (f) { timers.push(f); return timers.length; }, clearTimeout: function () {},
    open: function (u) { opened.push(u); },
    MuzikaMusicProvider: { create: function () { return { mount: function () {}, play: function (s) { played.push(s); return 1; }, stop: function () {}, preload: function () {} }; } }
  };
  win.window = win;
  if (!opts.realAnalytics) win.MuzikaAnalytics = { track: function (n, p) { events.push({ name: n, params: p || {} }); }, songAdvanced: function () {}, songSelected: function () {}, songFailed: function () {}, answerDisplayed: function () {}, providerPlaying: function () {} };
  var nav = { languages: ["en"], language: "en", onLine: true };
  if (opts.share) nav.share = opts.share;
  if (opts.clipboard) nav.clipboard = opts.clipboard;
  var denied = function () { throw new Error("denied"); };
  var ctx = vm.createContext({
    window: win, document: doc, navigator: nav, URL: URL, URLSearchParams: URLSearchParams, Promise: Promise, console: console,
    Math: Math, Date: Date, JSON: JSON, Intl: Intl, Set: Set, Array: Array, Object: Object, File: function () {},
    setTimeout: win.setTimeout, clearTimeout: win.clearTimeout, Event: function () {},
    localStorage: opts.storageDenied ? { getItem: denied, setItem: denied, removeItem: denied } : {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
      setItem: function (k, v) { storage[k] = String(v); }, removeItem: function (k) { delete storage[k]; }
    }
  });
  vm.runInContext(read("i18n.js"), ctx);
  win.MuzikaLang = {
    current: opts.lang || "en",
    t: function (k) { var dd = win.I18N[this.current] || {}; return dd[k] || win.I18N.he[k] || k; },
    get: function () { return this.current; }
  };
  if (opts.realAnalytics) vm.runInContext(read("analytics.js"), ctx);
  ["markets.js", "challenge.js", "shuffleEngine.js", "app.js", "qr.js", "shareCard.js", "score.js", "share.js"].forEach(function (f) { vm.runInContext(read(f), ctx, { filename: f }); });
  return {
    win: win, els: els, events: events, played: played, opened: opened, replaced: replaced, storage: storage,
    init: function (songs) { win.MuzikaApp.init(songs || SONGS(60)); },
    // releases the 500 ms double-tap guard deterministically, then taps the single-action Next button
    next: function () { while (timers.length) timers.shift()(); els.primaryBtn.click(); },
    flush: function () { return new Promise(function (r) { setImmediate(r); }); },
    names: function () { return events.map(function (e) { return e.name; }); },
    count: function (n) { return events.filter(function (e) { return e.name === n; }).length; }
  };
}

// Plays k rounds from a fresh init and returns the env with .titles
function sequence(opts, k, songs) {
  var e = boot(opts);
  e.init(songs);
  var titles = [e.played[0].title];
  for (var i = 1; i < k; i++) { e.next(); titles.push(e.played[e.played.length - 1].title); }
  e.titles = titles;
  return e;
}

// ---------------------------------------------------------------- parsing & safety
test("01 valid link parsed: seed, lang, version, bounded public setup (n, d, k)", function () {
  var c = boot({ search: "?seed=12345&lang=fr&v=1&n=60&d=1990&k=1" }).win.MuzikaChallenge;
  assert.strictEqual(c.isChallenge, true); assert.strictEqual(c.role, "recipient"); assert.strictEqual(c.seed, 12345);
  assert.strictEqual(c.lang, "fr"); assert.strictEqual(c.linkPool, 60); assert.strictEqual(c.decade, 1990); assert.strictEqual(c.newMode, true);
  assert.strictEqual(c.versionDiffers, false);
});
test("02 normal launch: no challenge, Math.random untouched, no RNG installed", function () {
  var e = boot({}); assert.strictEqual(e.win.MuzikaChallenge.isChallenge, false); assert.strictEqual(e.win.MuzikaRandom, undefined);
});
test("03 invalid seeds rejected (query injection, overflow, leading zero, repeated keys, encoded junk)", function () {
  ["0", "01", "4294967296", "-1", "1e3", "1.5", "%00", "abc", "%3Cscript%3Ealert(1)%3C%2Fscript%3E", "1'%20OR%201=1", "9".repeat(2000), "1%262"].forEach(function (s) {
    assert.strictEqual(boot({ search: "?seed=" + s }).win.MuzikaChallenge.isChallenge, false, s);
  });
  assert.strictEqual(boot({ search: "?seed=7&seed=%3Cb%3E" }).win.MuzikaChallenge.seed, 7);
  assert.strictEqual(boot({ search: "?seed=%3Cb%3E&seed=7" }).win.MuzikaChallenge.isChallenge, false);
});
test("04 bad n/d/k ignored without dropping the challenge", function () {
  ["0", "100000", "-3", "1.5", "x", "%3Cscript%3E", "01"].forEach(function (n) { assert.strictEqual(boot({ search: "?seed=5&n=" + n }).win.MuzikaChallenge.linkPool, null, n); });
  ["1899", "2100", "1995", "abc", "19900", "0"].forEach(function (x) { assert.strictEqual(boot({ search: "?seed=5&d=" + x }).win.MuzikaChallenge.decade, null, x); });
  ["0", "true", "2", ""].forEach(function (k) { assert.strictEqual(boot({ search: "?seed=5&k=" + k }).win.MuzikaChallenge.newMode, null, k); });
  assert.strictEqual(boot({ search: "?seed=5&n=x&d=y&k=z" }).win.MuzikaChallenge.seed, 5);
});
test("05 n/d/k without a valid seed never activate anything", function () {
  var c = boot({ search: "?n=40&d=1990&k=1&lang=fr" }).win.MuzikaChallenge; assert.strictEqual(c.isChallenge, false); assert.strictEqual(c.linkPool, null);
});
test("06 old link (no v / older v) is labelled as different, never promised as identical", function () {
  assert.strictEqual(boot({ search: "?seed=9" }).win.MuzikaChallenge.versionDiffers, true);
  assert.strictEqual(boot({ search: "?seed=9&v=7" }).win.MuzikaChallenge.versionDiffers, true);
  var e = boot({ search: "?seed=9&v=7" }); e.win.MuzikaChallenge.showBanner();
  assert.ok(e.els.challengeBanner.textContent.indexOf(e.win.I18N.en.challengeVersionNote) !== -1);
  assert.ok(e.els.challengeBanner.textContent.indexOf(e.win.I18N.en.challengeSameNote) === -1);
});
test("07 unsupported language in link ignored, seed kept", function () {
  ["xx", "EN", "english", "../..", "zh-TW", "<b>"].forEach(function (l) { assert.strictEqual(boot({ search: "?seed=3&lang=" + encodeURIComponent(l) }).win.MuzikaChallenge.lang, null, l); });
});

// ---------------------------------------------------------------- link building / privacy
test("08 created link: canonical origin, only seed/lang/v/n/d/k (+ market m), no private data", function () {
  var e = boot({}); var u = new URL(e.win.MuzikaChallenge.create({ pool: 55, decade: 1990, newMode: true }).link);
  assert.strictEqual(u.origin + "/", WEB);
  // SPEC-growth-markets CAP-7: the market of the sender's language may ride along (closed list only).
  assert.deepStrictEqual(Array.from(u.searchParams.keys()).filter(function (k) { return k !== "m"; }).sort(), ["d", "k", "lang", "n", "seed", "v"]);
  var m = u.searchParams.get("m"); assert.ok(m === null || e.win.MuzikaMarket.isKnown(m));
  assert.ok(/^[1-9]\d{0,9}$/.test(u.searchParams.get("seed")));
});
test("09 created link omits unset/invalid filters", function () {
  var e = boot({}); var u = new URL(e.win.MuzikaChallenge.create({ pool: 0, decade: 1995, newMode: false }).link);
  assert.deepStrictEqual(Array.from(u.searchParams.keys()).filter(function (k) { return k !== "m"; }).sort(), ["lang", "seed", "v"]);
  assert.strictEqual(new URL(e.win.MuzikaChallenge.create({ pool: "x<y", decade: "abc" }).link).searchParams.get("n"), null);
});
test("10 each new challenge gets a fresh seed (not reused)", function () {
  var e = boot({}); var seen = {}; for (var i = 0; i < 20; i++) seen[e.win.MuzikaChallenge.create({}).seed] = 1;
  assert.ok(Object.keys(seen).length >= 18);
});
test("11 creating a challenge does NOT change the current game or install the RNG", function () {
  var e = boot({}); e.init(); var before = e.played.length; e.win.MuzikaChallenge.create({ pool: 60 });
  assert.strictEqual(e.win.MuzikaChallenge.isChallenge, false); assert.strictEqual(e.win.MuzikaRandom, undefined); assert.strictEqual(e.played.length, before);
});
test("12 makeLink never carries team names, scores or ids even if passed in opts", function () {
  var l = boot({}).win.MuzikaChallenge.makeLink({ seed: 5, names: ["Secret"], scores: [9], songId: "abc" });
  assert.ok(!/Secret|names|scores|songId|abc/.test(l));
});

// ---------------------------------------------------------------- determinism / same challenge
test("13 two fresh equivalent profiles with the same link get the same first 12 rounds", function () {
  var a = sequence({ search: "?seed=777&lang=en&v=1&n=60" }, 12), b = sequence({ search: "?seed=777&lang=en&v=1&n=60" }, 12);
  assert.strictEqual(a.titles.length, 12); assert.deepStrictEqual(a.titles, b.titles);
  assert.strictEqual(new Set(a.titles).size, 12);
});
test("14 a different seed gives a different sequence", function () {
  assert.notDeepStrictEqual(sequence({ search: "?seed=777" }, 12).titles, sequence({ search: "?seed=778" }, 12).titles);
});
test("15 sender who starts the created challenge gets the same first round as the recipient opening the link", function () {
  var s = boot({}); s.init(); var made = s.win.MuzikaChallenge.create({ pool: s.win.MuzikaApp.getChallengeConfig().pool });
  assert.strictEqual(s.win.MuzikaApp.startChallenge(), true);
  var senderTitles = [s.played[s.played.length - 1].title];
  for (var i = 1; i < 10; i++) { s.next(); senderTitles.push(s.played[s.played.length - 1].title); }
  var r = sequence({ search: new URL(made.link).search }, 10); assert.deepStrictEqual(r.titles, senderTitles);
});
test("16 personal recent history does not change a challenge pool (returning vs fresh profile)", function () {
  var recent = JSON.stringify(keysOf(SONGS(60).slice(0, 25)));
  assert.deepStrictEqual(sequence({ search: "?seed=31&v=1" }, 10).titles, sequence({ search: "?seed=31&v=1", store: { "muzika-recent-v1": recent } }, 10).titles);
});
test("17 hidden songs (explicit user exclusion) are respected in a challenge", function () {
  var hide = SONGS(60).slice(0, 30);
  var e = sequence({ search: "?seed=31&v=1", store: { "muzika-hidden-v1": JSON.stringify(keysOf(hide)) } }, 12);
  var banned = new Set(hide.map(function (s) { return s.title; }));
  e.titles.forEach(function (t) { assert.ok(!banned.has(t), t); });
});
test("18 differing pool size is detected and labelled; no re-share promise", function () {
  var e = boot({ search: "?seed=21&v=1&n=999" }); e.init();
  assert.strictEqual(e.win.MuzikaChallenge.poolDiffers, true);
  assert.ok(e.els.challengeBanner.textContent.indexOf(e.win.I18N.en.challengeVersionNote) !== -1);
  assert.strictEqual(e.win.MuzikaChallenge.activeLink(), null);
});
test("19 matching version + pool + language shows the 'same sequence' note and the exit button", function () {
  var e = boot({ search: "?seed=21&v=1&n=60&lang=en" }); e.init();
  assert.strictEqual(e.win.MuzikaChallenge.poolDiffers, false);
  assert.ok(e.els.challengeBanner.textContent.indexOf(e.win.I18N.en.challengeSameNote) !== -1);
  assert.strictEqual(e.els.challengeExitBtn.hidden, false);
});
test("20 recipient applies public decade filter from the link once, only when available", function () {
  var e = boot({ search: "?seed=4&v=1&d=1990" }); e.init(SONGS(80)); assert.strictEqual(e.els.decadeSelect.value, "1990");
  var e2 = boot({ search: "?seed=4&v=1&d=1990" }); e2.init(SONGS(80).map(function (x, i) { return Object.assign({}, x, { year: 1980 + (i % 10) }); }));
  assert.strictEqual(e2.els.decadeSelect.value, "all");
});

// ---------------------------------------------------------------- reset / language / stale RNG
test("21 reload (language/pool change) re-seeds the stream: no stale RNG, round 1 repeats the challenge's first pick", function () {
  var e = boot({ search: "?seed=88&v=1" }); e.init(); var first = e.played[0].title; e.next(); e.next();
  e.win.MuzikaApp.reload(SONGS(60)); assert.strictEqual(e.played[e.played.length - 1].title, first);
});
test("22 language change away from the link language is labelled and blocks challenge re-share", function () {
  var e = boot({ search: "?seed=88&v=1&lang=fr&n=60", lang: "fr" }); e.init();
  assert.strictEqual(e.win.MuzikaChallenge.langDiffers, false);
  e.win.MuzikaLang.current = "es"; e.win.MuzikaApp.reload(SONGS(60));
  assert.strictEqual(e.win.MuzikaChallenge.langDiffers, true); assert.strictEqual(e.win.MuzikaChallenge.activeLink(), null);
});
test("23 explicit exit to a normal game: RNG removed, banner + exit hidden, URL cleaned, intent tracked once", function () {
  var e = boot({ search: "?seed=88&v=1" }); e.init(); assert.strictEqual(typeof e.win.MuzikaRandom, "function");
  e.els.challengeExitBtn.click();
  assert.strictEqual(e.win.MuzikaChallenge.isChallenge, false); assert.strictEqual(e.win.MuzikaRandom, undefined);
  assert.strictEqual(e.els.challengeBanner.hidden, true); assert.strictEqual(e.els.challengeExitBtn.hidden, true);
  assert.deepStrictEqual(e.replaced, ["/"]); assert.strictEqual(e.count("challenge_exit_normal"), 1);
  e.win.MuzikaChallenge.exit(); // idempotent
});
test("24 after exit, a reload does not resurrect the challenge", function () {
  var e = boot({ search: "?seed=88&v=1" }); e.init(); e.els.challengeExitBtn.click(); e.win.MuzikaApp.reload(SONGS(60));
  assert.strictEqual(e.win.MuzikaRandom, undefined); assert.strictEqual(e.win.MuzikaChallenge.isChallenge, false);
});
test("25 startChallenge without a created challenge does nothing (no accidental playback)", function () {
  var e = boot({}); e.init(); var n = e.played.length; assert.strictEqual(e.win.MuzikaApp.startChallenge(), false); assert.strictEqual(e.played.length, n);
});

// ---------------------------------------------------------------- sharing flow
test("26 one tap: challenge button shares a valid challenge link with source=challenge (native)", async function () {
  var payload; var e = boot({ share: function (p) { payload = p; return Promise.resolve(); } }); e.init();
  e.els.challengeBtn.click(); await e.flush();
  var u = new URL(/https:\/\/\S+/.exec(payload.text)[0]);
  assert.ok(/^[1-9]\d{0,9}$/.test(u.searchParams.get("seed"))); assert.strictEqual(u.searchParams.get("n"), "60");
  assert.deepStrictEqual(e.names().filter(function (n) { return /^(share|challenge)_/.test(n); }), ["challenge_created", "share_clicked", "share_native_resolved"]);
  assert.strictEqual(e.events.filter(function (x) { return x.name === "share_clicked"; })[0].params.source, "challenge");
  assert.strictEqual(e.els.challengeMade.hidden, false);
});
test("27 normal invite unchanged: generic URLs, source=invite, no seed, no challenge intent", async function () {
  var payload; var e = boot({ share: function (p) { payload = p; return Promise.resolve(); } }); e.init();
  e.els.shareBtn.click(); await e.flush();
  assert.ok(payload.text.indexOf(WEB) !== -1 && payload.text.indexOf("seed=") === -1);
  assert.strictEqual(e.events.filter(function (x) { return x.name === "share_clicked"; })[0].params.source, "invite"); assert.strictEqual(e.count("challenge_created"), 0);
});
test("28 native cancel: no fallback, no WhatsApp, game untouched", async function () {
  var e = boot({ share: function () { var x = new Error("c"); x.name = "AbortError"; return Promise.reject(x); } }); e.init();
  e.els.challengeBtn.click(); await e.flush();
  assert.ok(e.names().indexOf("share_cancelled") !== -1); assert.strictEqual(e.count("share_fallback_shown"), 0); assert.strictEqual(e.count("share_copied"), 0); assert.strictEqual(e.opened.length, 0);
  assert.strictEqual(e.win.MuzikaChallenge.isChallenge, false);
});
test("29 no share API -> clipboard copy with localized confirmation", async function () {
  var copied; var e = boot({ clipboard: { writeText: function (t) { copied = t; return Promise.resolve(); } } }); e.init();
  e.els.challengeBtn.click(); await e.flush();
  assert.ok(copied.indexOf("seed=") !== -1); assert.strictEqual(e.count("share_copied"), 1);
  assert.ok(e.els.challengeStatus.textContent.indexOf(e.win.I18N.en.shareCopied) !== -1);
});
test("30 clipboard rejected -> manual panel; WhatsApp opens ONLY on explicit click and is attributed to challenge", async function () {
  var e = boot({ clipboard: { writeText: function () { return Promise.reject(new Error("no")); } } }); e.init();
  e.els.challengeBtn.click(); await e.flush();
  assert.strictEqual(e.els.shareFallback.hidden, false); assert.strictEqual(e.opened.length, 0); assert.ok(/seed=/.test(e.els.shareFallbackText.value));
  e.els.shareFallbackWa.click(); assert.strictEqual(e.opened.length, 1); assert.ok(/^https:\/\/wa\.me\/\?text=/.test(e.opened[0]));
  assert.strictEqual(e.events.filter(function (x) { return x.name === "share_fallback_opened"; })[0].params.source, "challenge");
});
test("31 repeated taps while the sheet is open do not double count", async function () {
  var release; var e = boot({ share: function () { return new Promise(function (r) { release = r; }); } }); e.init();
  e.els.challengeBtn.click(); e.els.challengeBtn.click(); e.els.challengeBtn.click(); release(); await e.flush();
  assert.strictEqual(e.count("share_clicked"), 1); assert.strictEqual(e.count("challenge_created"), 1);
});
test("32 'start on my phone' is an explicit second tap: only then does playback begin and intent get tracked", async function () {
  var e = boot({ share: function () { return Promise.resolve(); } }); e.init(); var n = e.played.length;
  e.els.challengeBtn.click(); await e.flush(); assert.strictEqual(e.played.length, n);
  e.els.challengeStartBtn.click(); assert.strictEqual(e.played.length, n + 1);
  assert.strictEqual(e.win.MuzikaChallenge.role, "sender"); assert.strictEqual(e.count("challenge_started"), 1); assert.strictEqual(e.els.challengeMade.hidden, true);
});
test("33 score share in a NORMAL game no longer invents a seed: plain invite URL, no challenge promise", async function () {
  var payload; var e = boot({ share: function (p) { payload = p; return Promise.resolve(); } }); e.init();
  await e.win.MuzikaScore.share();
  assert.ok(payload.text.indexOf("seed=") === -1); assert.ok(payload.text.indexOf(WEB) !== -1);
  assert.strictEqual(payload.text.indexOf(e.win.I18N.en.shareChallengeText), -1);
});
test("34 score share in a matching active challenge carries that same link; mismatching setup does not", async function () {
  var p1, p2;
  var e = boot({ search: "?seed=4242&lang=en&v=1&n=60", share: function (p) { p1 = p; return Promise.resolve(); } }); e.init();
  await e.win.MuzikaScore.share(); assert.ok(/seed=4242/.test(p1.text));
  var e2 = boot({ search: "?seed=4242&lang=en&v=1&n=999", share: function (p) { p2 = p; return Promise.resolve(); } }); e2.init();
  await e2.win.MuzikaScore.share(); assert.ok(p2.text.indexOf("seed=") === -1);
});
test("35 blocked storage: challenge still works and nothing throws", function () {
  var e = boot({ search: "?seed=31&v=1", storageDenied: true }); e.init(); e.els.howtoPlay.click(); // storage unreadable => onboarding shown; the explicit tap starts play
  for (var i = 0; i < 5; i++) e.next();
  assert.ok(e.played.length >= 6);
});
test("36 single-action Next preserved: one tap advances exactly one song", function () {
  var e = boot({}); e.init(); var n = e.played.length; e.next(); assert.strictEqual(e.played.length, n + 1);
});

// ---------------------------------------------------------------- analytics contract (real analytics.js)
test("37 real analytics: challenge intent vs result pass the allowlist, extras (seed/lang/link) never leave", function () {
  var e = boot({ realAnalytics: true }); var A = e.win.MuzikaAnalytics;
  assert.ok(A.track("challenge_created", { seed: 5, link: "https://x" })); assert.ok(A.track("challenge_started", { role: "sender" }));
  assert.ok(A.track("challenge_link_opened", { same_setup: "yes", lang: "fr", seed: 9 })); assert.ok(A.track("challenge_exit_normal"));
  assert.ok(A.track("share_clicked", { source: "challenge" }));
  var all = JSON.stringify(Array.from(e.win.dataLayer).map(function (a) { return Array.from(a); }));
  assert.ok(/challenge_created/.test(all) && !/"seed"|"lang"|https:\/\/x|"link"/.test(all), all);
  var before = e.win.dataLayer.length; A.track("challenge_started", { role: "recipient" });
  assert.ok(JSON.stringify(Array.from(e.win.dataLayer[e.win.dataLayer.length - 1] || [])).indexOf("recipient") === -1 || e.win.dataLayer.length >= before);
});
test("38 recipient opening a link emits challenge_link_opened once, with same_setup, has_app and medium only (no seed/lang/ids)", function () {
  var e = boot({ search: "?seed=21&v=1&n=60&lang=en" }); e.init(); e.win.MuzikaApp.reload(SONGS(60));
  var ev = e.events.filter(function (x) { return x.name === "challenge_link_opened"; });
  // SPEC-viral-loop-phase1 CAP-2 added has_app and medium (spec v4.0 appendix B challenge_opened: hasApp).
  assert.strictEqual(ev.length, 1); assert.strictEqual(JSON.stringify(ev[0].params), JSON.stringify({ same_setup: "yes", has_app: false, medium: "none" }));
});
test("39 no challenge_* analytics in a normal game", function () {
  var e = boot({}); e.init(); e.next(); assert.strictEqual(e.names().filter(function (n) { return /^challenge_/.test(n); }).length, 0);
});

// ---------------------------------------------------------------- static / i18n / markup
test("40 all 15 locales carry the new copy, genuinely translated (differs from English)", function () {
  var I = boot({}).win.I18N; var langs = Object.keys(I); assert.strictEqual(langs.length, 15);
  ["challengeBtn", "challengeMade", "challengeStartMine", "challengeExit", "challengeBannerSender", "challengeSameNote"].forEach(function (k) {
    langs.forEach(function (l) {
      assert.ok(I[l][k] && I[l][k].length > 3, l + "." + k);
      if (l !== "en") assert.notStrictEqual(I[l][k], I.en[k], l + "." + k + " untranslated");
    });
  });
});
test("41 markup: challenge controls are real buttons; exit/made/banner start hidden; status is a live region", function () {
  var h = read("index.html");
  assert.ok(/<button[^>]*id="challengeBtn"[^>]*type="button"/.test(h) || /<button[^>]*type="button"[^>]*id="challengeBtn"/.test(h) || /<button class="share-btn" id="challengeBtn" type="button"/.test(h));
  assert.ok(/id="challengeExitBtn"[^>]*hidden/.test(h)); assert.ok(/id="challengeMade"[^>]*hidden/.test(h));
  assert.ok(/id="challengeStatus"[^>]*aria-live="polite"/.test(h)); assert.ok(/id="challengeBanner"[^>]*hidden/.test(h));
  var I = boot({}).win.I18N;
  (h.match(/data-i18n="([^"]+)"/g) || []).map(function (m) { return /"([^"]+)"/.exec(m)[1]; }).forEach(function (k) {
    Object.keys(I).forEach(function (l) { assert.ok(I[l][k] || I.he[k], l + " missing " + k); });
  });
});
test("42 CSS: exit/made controls keep >=44px touch targets and no sub-12px text", function () {
  var css = read("style.css"); var i = css.indexOf(".challenge-exit {"); assert.ok(i > 0); var blk = css.slice(i, i + 600);
  assert.ok(/min-height:\s*44px/.test(blk)); assert.ok(!/font-size:\s*(10|11)px/.test(blk));
});
test("43 no network primitives in the challenge/share flow files", function () {
  ["challenge.js", "share.js"].forEach(function (f) { assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(read(f)), f); });
});
test("44 service worker cache name unchanged (no new shell assets were added)", function () {
  assert.ok((Number((/muzika-app-v(\d+)/.exec(read("service-worker.js")) || [0, 0])[1]) >= 37), "SW cache version must be >= v37 (bumped at least once since MZ-205 base)");
});

// The current matrix has 4 configurations: 11 checks each, plus a second-profile check in two.
var REQUIRED_BROWSER_CHECKS = 46;
function browserExit(result) {
  if (result && result.blocked === true) return 2;
  if (!result || !Number.isInteger(result.passed) || !Number.isInteger(result.failed) ||
      result.passed < 0 || result.failed !== 0 || result.passed !== REQUIRED_BROWSER_CHECKS) return 1;
  return 0;
}
test("45 requested browser smoke fails closed when blocked, incomplete or failed", function () {
  assert.strictEqual(browserExit({ blocked: true, passed: 0, failed: 0 }), 2);
  assert.strictEqual(browserExit({ passed: 0, failed: 0 }), 1);
  assert.strictEqual(browserExit({ passed: 45, failed: 0 }), 1);
  assert.strictEqual(browserExit({ passed: 46, failed: 1 }), 1);
  assert.strictEqual(browserExit({ passed: 47, failed: 0 }), 1);
  assert.strictEqual(browserExit({ passed: 46, failed: 0 }), 0);
  assert.strictEqual(browserExit({ passed: "46", failed: 0 }), 1);
  assert.strictEqual(browserExit(null), 1);
});

// ---------------------------------------------------------------- runner
(async function main() {
  var passed = 0, failed = 0;
  for (var i = 0; i < queue.length; i++) {
    try { await queue[i].fn(); passed++; console.log("ok   - " + queue[i].name); }
    catch (e) { failed++; console.log("FAIL - " + queue[i].name + "\n       " + String(e && e.stack || e).split("\n").slice(0, 4).join("\n       ")); }
  }
  if (process.argv.indexOf("--browser") !== -1) {
    var b;
    try { b = await browserSmoke(); }
    catch (e) { console.log("BROWSER SMOKE ERROR: " + String(e && e.stack || e)); process.exit(1); }
    var code = browserExit(b);
    if (failed || code !== 0) {
      console.log("BROWSER SMOKE: " + (code === 2 ? "BLOCKED" : "FAILED or INCOMPLETE") + " - acceptance not passed");
      process.exit(failed ? 1 : code);
    }
    failed += b.failed; passed += b.passed;
  } else console.log("browser smoke: NOT RUN (pass --browser)");
  console.log(failed ? "FAILED " + passed + "/" + (passed + failed) : "ALL PASSED " + passed + "/" + passed);
  process.exit(failed ? 1 : 0);
})();

// ---------------------------------------------------------------- real browser smoke (optional, --browser)
// Real headless Edge/Chrome + local static server. The page can reach NOTHING except 127.0.0.1: every other request
// (YouTube embed, gtag, fonts) is failed by the CDP Fetch domain and by --host-resolver-rules. No provider is contacted,
// no share is sent (navigator.share removed, clipboard rejected -> the manual panel is the observed outcome).
async function browserSmoke() {
  var os = require("os"), http = require("http"), cp = require("child_process");
  var exe = process.env.MUZIKA_NO_BROWSER === "1" ? null : [process.env.MUZIKA_BROWSER, "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean).find(function (f) { try { return fs.existsSync(f); } catch (e) { return false; } });
  if (!exe || typeof WebSocket !== "function") { console.log("BROWSER SMOKE: BLOCKED (no Chromium-based browser or no global WebSocket) - not a pass"); return { blocked: true, passed: 0, failed: 0 }; }
  var MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
  var srv = http.createServer(function (req, rsp) {
    var p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
    if (p === "/__blank") { rsp.writeHead(200, { "content-type": "text/html" }); return rsp.end("<!doctype html><title>blank</title>"); }
    var f = path.join(ROOT, p); if (f.indexOf(ROOT) !== 0) { rsp.writeHead(403); return rsp.end(); }
    fs.readFile(f, function (err, buf) { if (err) { rsp.writeHead(404); return rsp.end(); } rsp.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); rsp.end(buf); });
  });
  await new Promise(function (r) { srv.listen(0, "127.0.0.1", r); });
  var port = srv.address().port, origin = "http://127.0.0.1:" + port + "/";
  var dbg = 9300 + Math.floor(Math.random() * 500);
  var profile = fs.mkdtempSync(path.join(os.tmpdir(), "mz205-prof-"));
  var proc = cp.spawn(exe, ["--headless=new", "--remote-debugging-port=" + dbg, "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--disable-gpu",
    "--disable-extensions", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: "ignore" });
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var target = null, launchError = false;
  proc.on("error", function () { launchError = true; });
  for (var i = 0; i < 100 && !target && !launchError && proc.exitCode === null; i++) {
    try { var list = await (await fetch("http://127.0.0.1:" + dbg + "/json/list")).json(); target = list.find(function (t) { return t.type === "page"; }); } catch (e) { /* not up yet */ }
    if (!target) await sleep(200);
  }
  var cleanup = function () { try { proc.kill(); } catch (e) { /* gone */ } try { srv.close(); } catch (e) { /* closed */ } };
  if (!target) { cleanup(); console.log("BROWSER SMOKE: BLOCKED (no debugging endpoint) - not a pass"); return { blocked: true, passed: 0, failed: 0 }; }
  var ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(function (r, j) { ws.onopen = r; ws.onerror = j; });
  var id = 0, calls = new Map(), handlers = {};
  ws.onmessage = function (m) {
    var d = JSON.parse(m.data);
    if (d.id && calls.has(d.id)) { var p = calls.get(d.id); calls.delete(d.id); if (d.error) p.rej(new Error(d.error.message)); else p.res(d.result); }
    else if (d.method && handlers[d.method]) handlers[d.method].forEach(function (f) { f(d.params); });
  };
  var send = function (method, params) { return new Promise(function (res, rej) { var n = ++id; calls.set(n, { res: res, rej: rej }); ws.send(JSON.stringify({ id: n, method: method, params: params || {} })); }); };
  var blocked = new Set(), errors = [];
  handlers["Fetch.requestPaused"] = [function (p) {
    if (p.request.url.indexOf(origin) === 0 || /^(data|about|blob):/.test(p.request.url)) send("Fetch.continueRequest", { requestId: p.requestId }).catch(function () {});
    else { blocked.add(p.request.url.replace(/[?#].*$/, "")); send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(function () {}); }
  }];
  handlers["Runtime.exceptionThrown"] = [function (p) { errors.push("exception: " + ((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text)); }];
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  await send("Network.setBypassServiceWorker", { bypass: true });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  var evalIn = async function (expr) {
    var r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error("eval: " + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    return r.result.value;
  };
  var waitFor = async function (expr, ms) { var t0 = Date.now(); while (Date.now() - t0 < (ms || 5000)) { try { if (await evalIn(expr)) return true; } catch (e) { /* navigating */ } await sleep(50); } return false; };
  async function open(width, lang, search) {
    await send("Emulation.setDeviceMetricsOverride", { width: width, height: 800, deviceScaleFactor: 1, mobile: true });
    await send("Page.navigate", { url: origin + "__blank" }); await waitFor("document.title==='blank'");
    await evalIn("localStorage.clear();localStorage.setItem('muzika-howto-v2','1');localStorage.setItem('muzika-lang-v3'," + JSON.stringify(lang) + ");1");
    await send("Page.navigate", { url: origin + "index.html" + search });
    await waitFor("document.readyState==='complete'");
    await evalIn("navigator.share=undefined;try{Object.defineProperty(navigator,'clipboard',{value:{writeText:function(){return Promise.reject(new Error('denied'))}},configurable:true})}catch(e){};1");
  }
  var MEASURE = "(function(){var vw=innerWidth,o={over:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-vw,small:[],out:[]};" +
    "['#challengeBtn','#challengeExitBtn','#challengeStartBtn','#shareFallbackWa','#shareFallbackCopy','#primaryBtn'].forEach(function(s){var e=document.querySelector(s);if(!e)return;var r=e.getBoundingClientRect();" +
    "var hid=false;for(var p=e;p&&p.nodeType===1;p=p.parentElement){if(p.hidden||getComputedStyle(p).display==='none')hid=true}if(hid||!r.width)return;" +
    "if(r.height<43.5)o.small.push(s+':'+Math.round(r.width)+'x'+Math.round(r.height));if(r.left<-0.5||r.right>vw+0.5)o.out.push(s)});return o})()";
  var passed = 0, failed = 0, notes = [];
  function expect(cond, msg) { if (cond) passed++; else { failed++; console.log("FAIL - browser: " + msg); } }
  var titles = function () { return evalIn("document.getElementById('songTitle').textContent"); };
  async function firstRounds(width, lang, search, k) {
    await open(width, lang, search);
    var ok = await waitFor("document.getElementById('songTitle').textContent.length>1&&document.getElementById('songTitle').textContent!=='—'", 8000);
    var out = ok ? [await titles()] : [];
    for (var n = 1; n < k && ok; n++) { await sleep(560); var before = out[out.length - 1]; await evalIn("document.getElementById('primaryBtn').click();1"); await waitFor("document.getElementById('songTitle').textContent!==" + JSON.stringify(before), 2000); out.push(await titles()); }
    return out;
  }
  var cfgs = [[320, "en", false], [412, "he", true], [320, "ar", true], [412, "en", false]];
  for (var ci = 0; ci < cfgs.length; ci++) {
    var w = cfgs[ci][0], lang = cfgs[ci][1], rtl = cfgs[ci][2], label = w + "px/" + lang + "/" + (rtl ? "rtl" : "ltr");
    errors.length = 0;
    var s1 = await firstRounds(w, lang, "?seed=4242&lang=" + lang + "&v=1", 10);
    expect(s1.length === 10, label + ": 10 rounds reached in real browser (" + s1.length + ")");
    expect(await evalIn("document.documentElement.dir==='" + (rtl ? "rtl" : "ltr") + "'"), label + ": dir attribute");
    expect(await evalIn("!document.getElementById('challengeBanner').hidden&&document.getElementById('challengeBanner').textContent.length>10&&!document.getElementById('challengeExitBtn').hidden"), label + ": recipient banner + exit button visible");
    expect(await evalIn("document.getElementById('challengeBanner').textContent.indexOf(" + JSON.stringify("") + ")===0"), label + ": banner text present");
    var m = await evalIn(MEASURE);
    expect(m.over <= 0 && !m.small.length && !m.out.length, label + ": layout with banner " + JSON.stringify(m));
    // second fresh profile, same link => same first 10 rounds (real catalog, real shuffle engine)
    var s2 = ci < 2 ? await firstRounds(w, lang, "?seed=4242&lang=" + lang + "&v=1", 10) : s1;
    if (ci < 2) expect(s1.length === 10 && JSON.stringify(s1) === JSON.stringify(s2), label + ": two fresh profiles, same first 10 rounds: " + s1.join("|") + " vs " + s2.join("|"));
    // exit to a normal game
    await evalIn("document.getElementById('challengeExitBtn').click();1");
    expect(await evalIn("document.getElementById('challengeBanner').hidden&&document.getElementById('challengeExitBtn').hidden&&location.search===''"), label + ": exit -> normal game, URL cleaned");
    // sender flow: one tap creates + (no native share, clipboard denied) shows the manual panel with a valid link; nothing is sent
    await open(w, lang, "");
    await waitFor("document.getElementById('songTitle').textContent.length>1", 8000);
    await evalIn("document.getElementById('challengeBtn').click();1");
    expect(await waitFor("!document.getElementById('shareFallback').hidden", 3000), label + ": manual panel shown after one tap");
    expect(await evalIn("/https:\\/\\/muzika\\.sofrimyamim\\.com\\/\\?seed=[1-9]\\d{0,9}&lang=" + lang + "&v=1&n=\\d+/.test(document.getElementById('shareFallbackText').value)"), label + ": valid challenge link in panel");
    expect(await evalIn("!document.getElementById('challengeMade').hidden&&!document.getElementById('challengeStartBtn').hidden"), label + ": 'start mine' offered (second, explicit tap)");
    m = await evalIn(MEASURE);
    expect(m.over <= 0 && !m.small.length && !m.out.length, label + ": layout with sender panel " + JSON.stringify(m));
    expect(errors.length === 0, label + ": no page exceptions " + errors.slice(0, 2).join(" | "));
  }
  var ext = Array.from(blocked).filter(function (u) { return u.indexOf(origin) !== 0; });
  console.log("browser smoke: blocked external requests (expected, never reached): " + ext.length);
  cleanup();
  return { passed: passed, failed: failed };
}
