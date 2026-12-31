// MZ-330 SPEC-viral-loop-phase2 v1.1: remote config and kill switches, the interstitial gate, the rewarded daily cap,
// the native channel (late challenge after install, interstitial show/close), the desktop landing rule, and the
// wiring in index.html, score.js, analytics.js, i18n.js and the service worker. Node + vm, mocked DOM, no network.
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var assert = require("assert");

var ROOT = path.join(__dirname, "..");
var read = function (f) { return fs.readFileSync(path.join(ROOT, f), "utf8"); };
var passed = 0, failed = 0, pending = [];
function test(name, fn) { pending.push({ name: name, fn: fn }); }

var Ads = require(path.join(ROOT, "ads.js"));
var UNIT = "ca-app-pub-4066391446449273/1234567890";

test("sanitize: defaults, valid values pass, wrong types and ranges are dropped", function () {
  var d = Ads.sanitize(null);
  assert.strictEqual(d.ads_enabled, true);
  assert.strictEqual(d.rewarded_enabled, false, "no rewarded placement until the owner picks one");
  assert.strictEqual(d.interstitial_every_n_games, 3);
  assert.strictEqual(d.interstitial_unit, "");
  var c = Ads.sanitize({ ads_enabled: false, interstitial_every_n_games: 4, interstitial_unit: UNIT, rewarded_units: { hint: UNIT } });
  assert.strictEqual(c.ads_enabled, false);
  assert.strictEqual(c.interstitial_every_n_games, 4);
  assert.strictEqual(c.interstitial_unit, UNIT);
  assert.strictEqual(c.rewarded_units.hint, UNIT);
  var bad = Ads.sanitize({ ads_enabled: "false", interstitial_every_n_games: 0, interstitial_min_seconds_between: 1.5,
    interstitial_unit: "javascript:alert(1)", rewarded_units: { hint: "x", evil: UNIT }, extra: 1 });
  assert.strictEqual(bad.ads_enabled, true);
  assert.strictEqual(bad.interstitial_every_n_games, 3);
  assert.strictEqual(bad.interstitial_min_seconds_between, 120);
  assert.strictEqual(bad.interstitial_unit, "");
  assert.strictEqual(bad.rewarded_units.hint, "");
  assert.ok(!("evil" in bad.rewarded_units) && !("extra" in bad));
});

test("remote-config.json parses and equals the defaults baked into ads.js", function () {
  var raw = JSON.parse(read("remote-config.json"));
  assert.deepStrictEqual(Ads.sanitize(raw), Ads.sanitize(null));
});

function cfg(o) { return Ads.sanitize(Object.assign({ interstitial_unit: UNIT }, o || {})); }
var NAT = { native: true, adsRemoved: false };

test("gate: never after the first game, at most one per 3 finished games", function () {
  var g = Ads.createGate(), c = cfg(), t = 1e6, shown = [];
  for (var game = 1; game <= 9; game++) {
    g.gameFinished();
    var d = g.decide(c, t, NAT);
    if (d.show) { shown.push(game); g.markShown(t); }
    t += 10 * 60 * 1000;
  }
  assert.deepStrictEqual(shown, [3, 6, 9]);
});

test("gate: session cap, minimum gap, same boundary", function () {
  var g = Ads.createGate(), c = cfg({ interstitial_every_n_games: 1, interstitial_max_per_session: 2, interstitial_min_seconds_between: 120 });
  g.gameFinished();
  assert.strictEqual(g.decide(c, 0, NAT).reason, "first_game");
  g.gameFinished();
  assert.ok(g.decide(c, 0, NAT).show);
  g.markShown(0);
  assert.strictEqual(g.decide(c, 1000, NAT).reason, "same_boundary");
  g.gameFinished();
  assert.strictEqual(g.decide(c, 60 * 1000, NAT).reason, "too_soon");
  assert.ok(g.decide(c, 121 * 1000, NAT).show);
  g.markShown(121 * 1000);
  g.gameFinished();
  assert.strictEqual(g.decide(c, 999999, NAT).reason, "session_cap");
});

test("gate: kill switches, ads removed, no native channel, no unit", function () {
  var g = Ads.createGate();
  for (var i = 0; i < 3; i++) g.gameFinished();
  assert.ok(g.decide(cfg(), 0, NAT).show);
  assert.strictEqual(g.decide(cfg({ ads_enabled: false }), 0, NAT).reason, "ads_off");
  assert.strictEqual(g.decide(cfg({ interstitial_enabled: false }), 0, NAT).reason, "interstitial_off");
  assert.strictEqual(g.decide(cfg(), 0, { native: true, adsRemoved: true }).reason, "ads_removed");
  assert.strictEqual(g.decide(cfg(), 0, { native: false }).reason, "no_native", "iPhone and browsers never get one");
  assert.strictEqual(g.decide(Ads.sanitize({}), 0, NAT).reason, "no_unit");
});

test("rewarded daily cap counts per local day", function () {
  var store = {}, s = { getItem: function (k) { return store[k] || null; }, setItem: function (k, v) { store[k] = String(v); } };
  assert.strictEqual(Ads.rewardedCount(s, "2026-12-29"), 0);
  Ads.rewardedAdd(s, "2026-12-29"); Ads.rewardedAdd(s, "2026-12-29");
  assert.strictEqual(Ads.rewardedCount(s, "2026-12-29"), 2);
  assert.strictEqual(Ads.rewardedCount(s, "2026-12-30"), 0, "a new day starts again");
});

test("parseLate: own origin and path only, ir removed, challenge detected", function () {
  var o = "https://muzika.sofrimyamim.com";
  var l = Ads.parseLate(o + "/?source=pwa&seed=9&lang=it&v=1&utm_source=share&utm_medium=card&ir=1", o);
  assert.ok(l && l.hasChallenge && l.medium === "card");
  assert.ok(l.url.indexOf("ir=") === -1);
  var a = Ads.parseLate(o + "/?source=pwa&utm_source=share&utm_medium=invite&ir=1", o);
  assert.ok(a && !a.hasChallenge);
  assert.strictEqual(Ads.parseLate("https://evil.example/?seed=1", o), null);
  assert.strictEqual(Ads.parseLate(o + "/privacy-policy.html?seed=1", o), null);
  assert.strictEqual(Ads.parseLate("javascript:alert(1)", o), null);
});

// ---- the page side of the native channel, in a small window ----
function makeWindow(opts) {
  opts = opts || {};
  var posted = [], tracked = [], els = {}, timers = [];
  function el(id) {
    if (!els[id]) els[id] = { id: id, hidden: true, textContent: "", attrs: {}, setAttribute: function (k, v) { this.attrs[k] = v; }, onclick: null };
    return els[id];
  }
  var store = {};
  var win = {
    location: { origin: "https://muzika.sofrimyamim.com", assign: function (u) { win.assigned = u; } },
    document: { readyState: "complete", getElementById: el, addEventListener: function () {} },
    localStorage: { getItem: function (k) { return store[k] || null; }, setItem: function (k, v) { store[k] = String(v); } },
    MuzikaAnalytics: { track: function (n, p) { tracked.push([n, p]); } },
    MuzikaLang: { t: function (k) { return "T:" + k; } },
    fetch: function () {
      return opts.config ? Promise.resolve({ ok: true, json: function () { return Promise.resolve(opts.config); } }) : Promise.reject(new Error("offline"));
    }
  };
  if (opts.native !== false) win.MuzikaAdsNative = { postMessage: function (m) { posted.push(JSON.parse(m)); }, onmessage: null };
  global.setTimeout = function (fn) { timers.push(fn); return timers.length; };
  global.clearTimeout = function () {};
  Ads.boot(win);
  return { win: win, posted: posted, tracked: tracked, els: els, timers: timers, send: function (m) { win.MuzikaAdsNative.onmessage({ data: JSON.stringify(m) }); } };
}
var realSetTimeout = setTimeout, realClearTimeout = clearTimeout;
function restoreTimers() { global.setTimeout = realSetTimeout; global.clearTimeout = realClearTimeout; }
function flush() { return new Promise(function (r) { realSetTimeout(r, 5); }); }

test("boot: says hello to the app; a late challenge shows the offer once and attributes the install", function () {
  var w = makeWindow();
  try {
    assert.deepStrictEqual(w.posted[0], { type: "hello" });
    w.send({ type: "late_referrer", url: "https://muzika.sofrimyamim.com/?source=pwa&seed=9&lang=it&v=1&utm_source=share&utm_medium=card&ir=1" });
    assert.deepStrictEqual(w.tracked[0], ["install_attributed", { medium: "card", has_challenge: true }]);
    assert.strictEqual(w.els.lateChallenge.hidden, false);
    w.els.lateChallengePlay.onclick();
    assert.ok(w.win.assigned.indexOf("seed=9") > 0 && w.win.assigned.indexOf("ir=") === -1);
    w.send({ type: "late_referrer", url: "https://evil.example/?seed=1" });
    assert.strictEqual(w.tracked.length, 1, "foreign address ignored");
  } finally { restoreTimers(); }
});

test("boot: interstitial flow with the remote unit id: preload after game 3, show on play again, next once", async function () {
  var w = makeWindow({ config: { interstitial_unit: UNIT } });
  try {
    await flush();
    var flow = w.win.MuzikaAdsFlow, nexts = 0;
    flow.gameFinished(); flow.gameFinished();
    flow.beforeNextGame(function () { nexts++; });
    assert.strictEqual(nexts, 1, "no ad after games 1-2");
    flow.gameFinished();
    assert.deepStrictEqual(w.posted[w.posted.length - 1], { type: "interstitial_load", unit: UNIT });
    w.send({ type: "interstitial_loaded" });
    flow.beforeNextGame(function () { nexts++; });
    assert.deepStrictEqual(w.posted[w.posted.length - 1], { type: "interstitial_show" });
    assert.strictEqual(nexts, 1, "the next game waits for the ad");
    w.send({ type: "interstitial_showing" });
    w.send({ type: "interstitial_closed" });
    assert.strictEqual(nexts, 2);
    assert.ok(w.tracked.some(function (e) { return e[0] === "ad_interstitial_shown" && e[1].placement === "between_rounds"; }));
    w.send({ type: "interstitial_closed" });
    assert.strictEqual(nexts, 2, "a second close never starts a second game");
  } finally { restoreTimers(); }
});

test("boot: kill switch from the fetched config stops interstitials; no fill continues at once", async function () {
  var w = makeWindow({ config: { ads_enabled: false, interstitial_unit: UNIT } });
  try {
    await flush();
    var flow = w.win.MuzikaAdsFlow, nexts = 0;
    for (var i = 0; i < 3; i++) flow.gameFinished();
    flow.beforeNextGame(function () { nexts++; });
    assert.strictEqual(nexts, 1);
    assert.ok(!w.posted.some(function (m) { return m.type === "interstitial_load" || m.type === "interstitial_show"; }));
  } finally { restoreTimers(); }
  var w2 = makeWindow({ config: { interstitial_unit: UNIT } });
  try {
    await flush();
    var f2 = w2.win.MuzikaAdsFlow, n2 = 0;
    for (var j = 0; j < 3; j++) f2.gameFinished();
    w2.send({ type: "interstitial_loaded" });
    f2.beforeNextGame(function () { n2++; });
    w2.send({ type: "interstitial_failed" });
    assert.strictEqual(n2, 1, "failed to show: the game goes on");
  } finally { restoreTimers(); }
});

test("boot: without the app's channel (iPhone, browser) nothing is posted and play again is immediate", function () {
  var w = makeWindow({ native: false });
  try {
    var flow = w.win.MuzikaAdsFlow, nexts = 0;
    for (var i = 0; i < 6; i++) flow.gameFinished();
    flow.beforeNextGame(function () { nexts++; });
    assert.strictEqual(nexts, 1);
    assert.strictEqual(flow.rewarded.available("hint"), false);
  } finally { restoreTimers(); }
});

test("rewarded API: off by default; when on, the reward only on earned=true and the cap counts it", async function () {
  var w = makeWindow({ config: { rewarded_enabled: true, rewarded_units: { hint: UNIT } } });
  try {
    await flush();
    var r = w.win.MuzikaAdsFlow.rewarded, got = [];
    assert.strictEqual(r.available("hint"), false, "not loaded yet");
    r.load("hint");
    assert.deepStrictEqual(w.posted[w.posted.length - 1], { type: "rewarded_load", placement: "hint", unit: UNIT });
    w.send({ type: "rewarded_loaded", placement: "hint" });
    assert.ok(r.available("hint"));
    r.show("hint", function (earned) { got.push(earned); });
    w.send({ type: "rewarded_closed", placement: "hint", earned: false });
    assert.deepStrictEqual(got, [false]);
    w.send({ type: "rewarded_loaded", placement: "hint" });
    r.show("hint", function (earned) { got.push(earned); });
    w.send({ type: "rewarded_closed", placement: "hint", earned: true });
    assert.deepStrictEqual(got, [false, true]);
    assert.ok(w.tracked.some(function (e) { return e[0] === "ad_rewarded_shown" && e[1].completed === true; }));
    assert.strictEqual(r.available("skip"), false, "no unit for skip");
  } finally { restoreTimers(); }
  assert.strictEqual(Ads.sanitize({}).rewarded_enabled, false);
});

// ---- desktop landing rule (share.js) ----
test("isDesktop: phones and tablets keep today's behaviour, iPhone included", function () {
  var win = { document: { getElementById: function () { return null; }, readyState: "complete" }, location: { search: "" } };
  win.window = win;
  var ctx = vm.createContext(Object.assign(win, { URL: URL, navigator: { userAgent: "" } }));
  vm.runInContext(read("share.js"), ctx);
  var isDesktop = ctx.MuzikaShareCore.isDesktop;
  assert.strictEqual(isDesktop("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148", 5), false);
  assert.strictEqual(isDesktop("Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36", 5), false);
  assert.strictEqual(isDesktop("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 5), false, "iPadOS");
  assert.strictEqual(isDesktop("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 0), true);
  assert.strictEqual(isDesktop("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36", 0), true);
  assert.strictEqual(isDesktop("", 0), false);
});

// ---- static wiring ----
test("wiring: index.html, service worker v61 or later, analytics allowlist, score.js, i18n in 15 languages", function () {
  var html = read("index.html"), sw = read("service-worker.js");
  assert.ok(html.indexOf('<script src="ads.js"></script>') > html.indexOf('<script src="analytics.js"></script>'));
  ["lateChallenge", "lateChallengePlay", "challengeLanding", "landingQr", "landingStore", "landingPlayHere"].forEach(function (id) {
    assert.ok(html.indexOf('id="' + id + '"') !== -1, id);
  });
  var swv = /const CACHE_NAME = "muzika-app-v(\d+)";/.exec(sw); assert.ok(swv && Number(swv[1]) >= 61, "service worker v61 or later");
  assert.ok(sw.indexOf('"/ads.js"') !== -1, "ads.js precached");
  assert.ok(sw.indexOf("remote-config") === -1, "remote config is never cached by the worker");
  var an = read("analytics.js");
  ["landing_shown", "landing_action", "ad_interstitial_shown", "ad_rewarded_shown"].forEach(function (e) { assert.ok(an.indexOf(e + ":") !== -1, e); });
  var sc = read("score.js");
  assert.ok(sc.indexOf("MuzikaAdsFlow.gameFinished()") !== -1 && sc.indexOf("flow.beforeNextGame(replay)") !== -1);
  var w = {}; w.window = w; vm.createContext(w); vm.runInContext(read("i18n.js"), w);
  var langs = Object.keys(w.I18N);
  assert.strictEqual(langs.length, 15);
  ["landingTitle", "landingBeat", "landingScan", "landingPlayHere", "landingStore", "lateChallengeText", "lateChallengePlay", "lateChallengeClose"].forEach(function (k) {
    langs.forEach(function (l) { assert.ok(typeof w.I18N[l][k] === "string" && w.I18N[l][k].length > 0, l + "." + k); });
    langs.forEach(function (l) { assert.ok(!/1 (in|מ|מתוך) 10/.test(w.I18N[l][k]), "no invented statistic"); });
  });
  langs.forEach(function (l) { assert.ok(w.I18N[l].landingBeat.indexOf("{b}") !== -1, l + " landingBeat keeps {b}"); });
});

test("android: versionCode 16, referrer wait 2 s with 30-day expiry, ads channel limited to own origin and main frame", function () {
  var g = read("app/build.gradle"), a = read("app/src/main/java/com/muzikaparty/app/MainActivity.java");
  assert.ok(/versionCode 16\b/.test(g));
  assert.ok(a.indexOf("REFERRER_WAIT_MS = 2000") !== -1 && a.indexOf("getReferrerClickTimestampSeconds()") !== -1);
  assert.ok(a.indexOf("deliverLate(found)") !== -1, "a late referrer is passed on, not dropped");
  assert.ok(a.indexOf('addWebMessageListener(webView, "MuzikaAdsNative"') !== -1);
  assert.ok(/MuzikaAdsNative"[\s\S]{0,200}Collections\.singleton\("https:\/\/" \+ ownHost\)/.test(a));
  assert.ok(/if \(!isMainFrame \|\| sourceOrigin == null/.test(a.slice(a.indexOf("installAdsBridge() {"))));
  assert.ok((a.match(/adsAllowed\(\)/g) || []).length >= 5, "consent checked before every new ad request and show");
});

(async function run() {
  for (var i = 0; i < pending.length; i++) {
    try { await pending[i].fn(); passed++; console.log("ok:", pending[i].name); }
    catch (e) { failed++; console.log("FAIL:", pending[i].name, "\n  ", e && e.stack ? e.stack.split("\n").slice(0, 3).join("\n   ") : e); }
  }
  console.log("\nMZ-330: " + passed + " passed, " + failed + " failed");
  if (failed) process.exitCode = 1;
})();
