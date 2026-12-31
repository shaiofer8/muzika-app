// MZ-320 SPEC-viral-loop-phase1 (spec v4.0, phase 1): the short challenge link printed inside the result card, its
// expansion in index.html before any other script, and the share measurement params. vm + mocked DOM. No network.
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var assert = require("assert");

var ROOT = path.join(__dirname, "..");
var read = function (f) { return fs.readFileSync(path.join(ROOT, f), "utf8"); };
var passed = 0, failed = 0, pending = [];
function test(name, fn) { pending.push({ name: name, fn: fn }); }

var HOST = "https://muzika.sofrimyamim.com/";

// challenge.js in a small window (I18N stub so parseLang accepts real codes).
function loadChallenge(search) {
  var win = {
    location: { search: search || "", pathname: "/" }, history: { replaceState: function () {} },
    I18N: { he: {}, en: {}, fr: {}, es: {}, ar: {} }, addEventListener: function () {},
    MuzikaMarket: { isKnown: function (m) { return ["he-IL", "es-MX", "es-ES", "ar-EG"].indexOf(m) >= 0; }, get: function () { return "he-IL"; } }
  };
  win.window = win;
  var doc = { readyState: "complete", getElementById: function () { return null; }, addEventListener: function () {} };
  var ctx = vm.createContext({ window: win, document: doc, URL: URL, URLSearchParams: URLSearchParams, Math: Math, Number: Number, String: String });
  vm.runInContext(read("challenge.js"), ctx, { filename: "challenge.js" });
  return win.MuzikaChallenge;
}

// The head script of index.html, run against a given address. Returns { url, expand }.
function headScript() {
  var html = read("index.html");
  var m = /<script id="mz-short-link">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, "head script present");
  return m[1];
}
function runHead(search, hash) {
  var win = { location: { search: search, pathname: "/", hash: hash || "" }, history: {} };
  var replaced = null;
  win.history.replaceState = function (s, t, u) { replaced = u; };
  var ctx = vm.createContext({ window: win, URLSearchParams: URLSearchParams, Number: Number, String: String, parseInt: parseInt });
  vm.runInContext(headScript(), ctx, { filename: "index.html#mz-short-link" });
  return { url: replaced, expand: win.MuzikaShortLink.expand };
}
function q(url) { return new URL(url, HOST).searchParams; }

// ---------------------------------------------------------------- CAP-1 short link
test("short link: round trip of every challenge field through challenge.js and the index.html head script", function () {
  var ch = loadChallenge("");
  var cases = [
    { seed: 123456789, lang: "he" },
    { seed: 4294967295, lang: "he", pool: 480, decade: 1990, newMode: true, beat: 12, market: "he-IL" },
    { seed: 1, lang: "es", pool: 99999, beat: 0, market: "es-MX" },
    { seed: 77, lang: "fr", decade: 2020 },
    { seed: 98765, lang: "ar", beat: 9999, market: "ar-EG" }
  ];
  cases.forEach(function (c) {
    var full = ch.makeLink(c);
    var short = ch.shortFromLink(full);
    assert.ok(short && short.indexOf(HOST + "?c=") === 0, short);
    assert.ok(short.length <= HOST.length + 3 + 40, "short enough to print: " + short);
    var out = runHead(new URL(short).search);
    var a = q(full), b = q(out.url);
    ["seed", "lang", "v", "n", "d", "k", "b", "m"].forEach(function (k) { assert.strictEqual(b.get(k), a.get(k), k + " in " + short); });
    assert.strictEqual(b.get("utm_source"), "share");
    assert.strictEqual(b.get("utm_medium"), "card");
    assert.strictEqual(b.get("c"), null, "c is removed once expanded");
  });
});
test("short link: only a real challenge link on the site gets a short form", function () {
  var ch = loadChallenge("");
  assert.strictEqual(ch.shortFromLink(HOST), null);
  assert.strictEqual(ch.shortFromLink("https://evil.example/?seed=1&lang=he&v=1"), null);
  assert.strictEqual(ch.shortFromLink(HOST + "privacy-policy.html?seed=1&lang=he&v=1"), null);
  assert.strictEqual(ch.shortFromLink(HOST + "?seed=0&lang=he&v=1"), null);
  assert.strictEqual(ch.shortFromLink(HOST + "?seed=5&lang=HE&v=1"), null);
  assert.strictEqual(ch.shortFromLink("not a url"), null);
  // tracking and unknown keys never go into the printed link
  assert.strictEqual(ch.shortFromLink(HOST + "?seed=36&lang=he&v=1&utm_medium=score&x=1"), HOST + "?c=10.he.1");
});
test("head script: garbage is dropped, the page opens as a normal game, and other parameters stay", function () {
  var bad = ["", "x", "0.he.1", "abc.HE.1", "abc.he.0", "abc.he.1.zz", "abc.he.1.n0", "abc.he.1.d999", "abc.he.1.k.k",
    "abc.he.1.bzzzz", "abc.he.1.mil", "1z141z4.he.1", "abc.he.1." + "k.".repeat(20) + "k", "abc.he.1.n1%3Cs%3E"];
  bad.forEach(function (c) {
    var out = runHead("?source=pwa&c=" + encodeURIComponent(c) + "&ir=1");
    var p = q(out.url);
    assert.strictEqual(p.get("seed"), null, "rejected: " + c);
    assert.strictEqual(p.get("c"), null);
    assert.strictEqual(p.get("source"), "pwa");
    assert.strictEqual(p.get("ir"), "1");
  });
});
test("head script: keeps source=pwa / ir from the Android app, a full link wins, an existing medium is kept", function () {
  var app = q(runHead("?source=pwa&c=10.he.1.bc&ir=1").url);
  assert.strictEqual(app.get("source"), "pwa");
  assert.strictEqual(app.get("ir"), "1");
  assert.strictEqual(app.get("seed"), "36");
  assert.strictEqual(app.get("b"), "12");
  var both = q(runHead("?seed=5&lang=he&v=1&c=10.fr.1").url);
  assert.strictEqual(both.get("seed"), "5");
  assert.strictEqual(both.get("lang"), "he");
  assert.strictEqual(both.get("utm_medium"), null);
  var qr = q(runHead("?c=10.he.1&utm_source=share&utm_medium=qr").url);
  assert.strictEqual(qr.get("utm_medium"), "qr");
  assert.strictEqual(runHead("?c=10.he.1", "#x").url.slice(-2), "#x");
  assert.strictEqual(runHead("?lang=fr").url, null, "no c: the address is not touched");
});
test("head script runs first: before analytics, markets, challenge and lang read the address", function () {
  var html = read("index.html");
  var head = html.indexOf('<script id="mz-short-link">');
  ["i18n.js", "analytics.js", "markets.js", "challenge.js", "lang.js"].forEach(function (f) {
    assert.ok(head > 0 && head < html.indexOf('<script src="' + f + '"></script>'), f);
  });
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|import\(|eval\(/.test(headScript()));
});
test("a challenge opened from the short link reads like the full one (seed, lang, beat, market, medium card)", function () {
  var ch = loadChallenge(new URL(runHead("?c=21i3v9.he.1.nds.bc.mIL").url, HOST).search);
  assert.strictEqual(ch.isChallenge, true);
  assert.strictEqual(ch.role, "recipient");
  assert.strictEqual(ch.seed, 123456789);
  assert.strictEqual(ch.lang, "he");
  assert.strictEqual(ch.linkPool, 496);
  assert.strictEqual(ch.beat, 12);
  assert.strictEqual(ch.market, "he-IL");
  assert.strictEqual(ch.medium, "card");
});

// ---------------------------------------------------------------- CAP-1 card
var C = require("../shareCard.js");
var tEn = function (k) { return ({ title: "Who knows the song?", teamNamePrefix: "Team", cardWon: "{winner} won with {score} points", cardSongs: "{songs} songs", challengeBeat: "Beat {b}.", qrCaption: "Scan or type the link", shareScoreChallenge: "{appName} {score}" })[k] || k; };
function fakeCtx(log) {
  var noop = function () {};
  var c = {
    font: "", fillRect: noop, beginPath: noop, moveTo: noop, lineTo: noop, quadraticCurveTo: noop, closePath: noop, fill: noop, stroke: noop,
    measureText: function (s) { var px = Number((/(\d+)px/.exec(c.font) || [0, 40])[1]); return { width: String(s).length * px * 0.55 }; },
    fillText: function (s, x, y) { log.push({ s: String(s), x: x, y: y, font: c.font, w: c.measureText(s).width }); }
  };
  return c;
}
test("card: a challenge card prints the short deep link, on two lines, inside the picture and within the text area", function () {
  var full = HOST + "?seed=4294967295&lang=he&v=1&n=99999&d=1990&k=1&b=9999&m=he-IL";
  var short = HOST + "?c=1z141z3.he.1.n255r.d199.k.b7pr.mIL";
  ["en", "he", "ar"].forEach(function (lang) {
    var m = C.model({ t: tEn, lang: lang, groups: [{ score: 9999 }, { score: 3 }, { score: 2 }, { score: 1 }], songs: 40, link: full, shortLink: short, kind: "challenge" });
    assert.strictEqual(m.linkText, "muzika.sofrimyamim.com/?c=1z141z3.he.1.n255r.d199.k.b7pr.mIL");
    assert.strictEqual(m.message.slice(-full.length), full, "the message keeps the full link");
    var log = [];
    C.draw(fakeCtx(log), m, null);
    var host = log.filter(function (e) { return e.s === "muzika.sofrimyamim.com"; })[0];
    var path = log.filter(function (e) { return e.s === "/?c=1z141z3.he.1.n255r.d199.k.b7pr.mIL"; })[0];
    assert.ok(host && path, "both link lines drawn (" + lang + ")");
    assert.ok(host.y < path.y && path.y <= C.H - 150, "site above the code, above the caption");
    assert.strictEqual(host.font, path.font, "same size on both lines");
    var size = Number(/(\d+)px/.exec(path.font)[1]);
    assert.ok(size >= 30, "readable size, got " + size);
    assert.ok(path.w <= C.W - 176, "fits the card width");
    assert.ok(log.every(function (e) { return !/youtube|artist/i.test(e.s); }));
  });
});
test("card: a plain game keeps the site address (no false same-songs promise); bad short links are ignored", function () {
  var plain = C.model({ t: tEn, groups: [{ score: 3 }, { score: 1 }], link: HOST, kind: "plain" });
  assert.strictEqual(plain.linkText, "muzika.sofrimyamim.com");
  var bad = C.model({ t: tEn, groups: [{ score: 3 }], link: HOST + "?seed=1", shortLink: "javascript:alert(1)", kind: "challenge" });
  assert.strictEqual(bad.linkText, "muzika.sofrimyamim.com");
  var noLink = C.model({ t: tEn, groups: [{ score: 3 }], link: "", shortLink: HOST + "?c=1.he.1" });
  assert.strictEqual(noLink.linkText, "");
});
test("score.js hands the short link to the card and the click facts to the share", function () {
  var src = read("score.js");
  assert.ok(/shortFromLink\(activeLink\)/.test(src));
  assert.ok(/shortLink: shortLink/.test(src));
  assert.strictEqual((src.match(/clickParams: clickParams/g) || []).length, 2, "bridge and web share both carry them");
  assert.ok(/kind: m\.kind, score: m\.top, card_variant: CARD_VARIANT/.test(src));
  assert.ok(/challenge_match_completed", \{ role: ch\.role, medium: ch\.medium \|\| "none", score: maxScore\(\) \}/.test(src));
});

// ---------------------------------------------------------------- CAP-2 measurement
function loadAnalytics() {
  var sent = [];
  var store = {};
  var win = {
    location: { search: "" }, addEventListener: function () {}, navigator: {},
    localStorage: { getItem: function (k) { return store[k] || null; }, setItem: function (k, v) { store[k] = v; }, removeItem: function () {} },
    MuzikaMarket: { get: function () { return "he-IL"; } }, MuzikaLang: { get: function () { return "he"; } }
  };
  win.window = win;
  var doc = { head: { appendChild: function () {} }, createElement: function () { return {}; }, addEventListener: function () {}, visibilityState: "visible" };
  var ctx = vm.createContext({ window: win, document: doc, Date: Date, Math: Math, JSON: JSON, Promise: Promise, setTimeout: function () {}, clearTimeout: function () {}, console: console });
  vm.runInContext(read("analytics.js"), ctx, { filename: "analytics.js" });
  win.gtag = function (kind, name, params) { if (kind === "event") sent.push({ name: name, params: params }); };
  return { A: win.MuzikaAnalytics, sent: sent };
}
test("analytics: share_clicked keeps kind, winning score, card design and ms since the result; drops anything else", function () {
  var E = loadAnalytics();
  assert.ok(E.A.track("share_clicked", { source: "score", kind: "challenge", score: 12, card_variant: "plum_v4", ms_since_finish: 4200, url: "https://x", seed: "5", title: "song" }));
  var p = E.sent.filter(function (e) { return e.name === "share_clicked"; })[0].params;
  assert.strictEqual(p.origin, "score"); // SPEC-ga4-param-names: GA4 gets origin, never source
  assert.ok(!("source" in p));
  assert.strictEqual(p.kind, "challenge");
  assert.strictEqual(p.score, 12);
  assert.strictEqual(p.card_variant, "plum_v4");
  assert.strictEqual(p.ms_since_finish, 4200);
  assert.strictEqual(p.market, "he-IL");
  ["url", "seed", "title"].forEach(function (k) { assert.ok(!(k in p), k); });
  var S = E.A.sanitize;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S("share_clicked", { source: "score", kind: "evil", score: "12", card_variant: "other" }))), { source: "score" });
});
test("analytics: link opened (has_app, medium incl. card), install and challenge result (score) params", function () {
  var S = loadAnalytics().A.sanitize;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S("challenge_link_opened", { same_setup: "yes", has_app: true, medium: "card", seed: 1 }))), { same_setup: "yes", has_app: true, medium: "card" });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S("challenge_link_opened", { same_setup: "no", has_app: "yes", medium: "x" }))), { same_setup: "no" });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S("install_attributed", { medium: "card", has_challenge: true }))), { medium: "card", has_challenge: true });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S("challenge_match_completed", { role: "recipient", medium: "card", score: 9 }))), { role: "recipient", medium: "card", score: 9 });
  assert.strictEqual(loadAnalytics().A.taxonomyVersion, 3, "v3: source/medium renamed on the wire (SPEC-ga4-param-names)");
  // the MZ-102 rule holds: no share event claims completion or delivery
  assert.strictEqual(loadAnalytics().A.eventNames().filter(function (n) { return /^share_.*(completed|delivered|sent)/.test(n); }).length, 0);
});
test("share.js passes the click facts on share_clicked only, and never overrides the source", async function () {
  var events = [];
  var win = { MuzikaAnalytics: { track: function (n, p) { events.push({ name: n, params: p }); } }, location: { search: "" } };
  win.window = win;
  var nav = { share: function () { return Promise.resolve(); }, userAgent: "x" };
  var doc = { getElementById: function () { return null; } };
  var ctx = vm.createContext({ window: win, navigator: nav, document: doc, URL: URL, URLSearchParams: URLSearchParams, Promise: Promise, encodeURIComponent: encodeURIComponent });
  vm.runInContext(read("share.js"), ctx, { filename: "share.js" });
  var out = await win.MuzikaShareCore.run({ source: "score", text: "x", clickParams: { source: "invite", kind: "daily", score: 4, card_variant: "plum_v4" } });
  assert.strictEqual(out, "native_resolved");
  assert.deepStrictEqual(events.map(function (e) { return e.name; }), ["share_clicked", "share_native_resolved"]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(events[0].params)), { source: "score", kind: "daily", score: 4, card_variant: "plum_v4" });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(events[1].params)), { source: "score" });
  // a store link from a page opened by the printed card keeps medium=card for the Install Referrer
  var pl = win.MuzikaShareCore.playLink("card", HOST + "?seed=5&lang=he&v=1");
  assert.ok(decodeURIComponent(pl).indexOf("utm_medium=card") > 0, pl);
});
test("app.js reports has_app and the medium on challenge_link_opened; service worker shell bumped", function () {
  var src = read("app.js");
  assert.ok(/has_app: inAndroidApp\(\), medium: ch0\.medium \|\| "none"/.test(src));
  var ver = /const CACHE_NAME = "muzika-app-v(\d+)";/.exec(read("service-worker.js"));
  assert.ok(ver && Number(ver[1]) >= 59, "index.html changed: new shell version");
});

(async function () {
  for (var i = 0; i < pending.length; i++) {
    try { await pending[i].fn(); passed++; console.log("ok   - " + pending[i].name); }
    catch (e) { failed++; console.log("FAIL - " + pending[i].name + "\n       " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join("\n       ") : e)); }
  }
  console.log("\nMZ-320: " + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();
