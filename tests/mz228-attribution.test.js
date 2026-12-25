// MZ-228 (SPEC-funnel-attribution) tests: share links carry utm source, match_started once per match.
// vm + mocked DOM (harness copied from mz102-sharing). No network, no external actions.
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
  var storage = opts.storage || {};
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

function qs(link) {
  var u = new URL(link), o = {};
  u.searchParams.forEach(function (v, k) { o[k] = v; });
  return o;
}
function linksIn(text) { return text.match(/https:\/\/\S+/g) || []; }
function started(env) { return env.events.filter(function (e) { return e.name === "match_started"; }); }

// ---- CAP-1: links carry where they came from ----
test("invite: web link tagged share/invite, Play link carries the same in referrer, nothing else added", function () {
  var e = langMod(boot({}));
  var links = linksIn(e.win.MuzikaShareCore.inviteText());
  assert.strictEqual(links.length, 2);
  var web = new URL(links[0]);
  assert.strictEqual(web.origin + web.pathname, WEB);
  assert.deepStrictEqual(qs(links[0]), { utm_source: "share", utm_medium: "invite" });
  var play = qs(links[1]);
  assert.strictEqual(play.id, "com.muzikaparty.app");
  assert.strictEqual(play.referrer, "utm_source=share&utm_medium=invite");
});
test("challenge: tagged share/challenge, challenge params untouched, and the tagged link still opens the challenge", function () {
  var e = langMod(boot({}));
  e.win.MuzikaLang.current = "fr";
  var raw = e.win.MuzikaChallenge.makeLink({ seed: 4242 });
  var link = linksIn(e.win.MuzikaShareCore.challengeText(raw))[0];
  var p = qs(link);
  assert.strictEqual(p.utm_source, "share");
  assert.strictEqual(p.utm_medium, "challenge");
  assert.strictEqual(p.seed, "4242");
  assert.strictEqual(p.lang, "fr");
  var opened = boot({ search: new URL(link).search });
  assert.strictEqual(opened.win.MuzikaChallenge.isChallenge, true);
  assert.strictEqual(opened.win.MuzikaChallenge.seed, 4242);
  assert.strictEqual(opened.win.MuzikaChallenge.lang, "fr");
});
test("CAP-2: an invite link with utm only opens a normal game, not a challenge", function () {
  var e = langMod(boot({}));
  var link = linksIn(e.win.MuzikaShareCore.inviteText())[0];
  var opened = boot({ search: new URL(link).search });
  assert.strictEqual(opened.win.MuzikaChallenge.isChallenge, false);
  assert.strictEqual(opened.win.MuzikaRandom, undefined);
});
test("makeLink itself stays clean: tagging happens only in the message", function () {
  var link = langMod(boot({})).win.MuzikaChallenge.makeLink({ seed: 9 });
  assert.ok(link.indexOf("utm_") === -1);
});
test("tagLink: unknown medium or broken url returns the input unchanged", function () {
  var core = langMod(boot({})).win.MuzikaShareCore;
  assert.strictEqual(core.tagLink(WEB, "email"), WEB);
  assert.strictEqual(core.tagLink("not a url", "invite"), "not a url");
  assert.strictEqual(core.playLink("email"), core.PLAY_URL);
});
test("invite button: the message the OS share sheet gets carries share/invite", async function () {
  var sent = [];
  var e = langMod(boot({ share: function (p) { sent.push(p); return Promise.resolve(); } }));
  e.els.shareBtn.click(); await tick();
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(qs(linksIn(sent[0].text)[0]).utm_medium, "invite");
});
test("challenge button: the shared message carries share/challenge and a valid seed", async function () {
  var sent = [];
  var e = langMod(boot({ share: function (p) { sent.push(p); return Promise.resolve(); } }));
  e.els.challengeBtn.click(); await tick();
  assert.strictEqual(sent.length, 1);
  var p = qs(linksIn(sent[0].text)[0]);
  assert.strictEqual(p.utm_medium, "challenge");
  assert.ok(/^[1-9]\d*$/.test(p.seed));
});
test("score share: message link is share/score; names never in the url, and off the text by default", async function () {
  var sent = [];
  var e = langMod(boot({ share: function (p) { sent.push(p); return Promise.resolve(); } }));
  e.win.MuzikaMatchCore.getState().names = ["Secret Team", "B"];
  e.els.shareScoreBtn.click(); await tick(); await tick();
  assert.strictEqual(sent.length, 1);
  var links = linksIn(sent[0].text);
  assert.strictEqual(links.length, 1);
  assert.deepStrictEqual(qs(links[0]), { utm_source: "share", utm_medium: "score" });
  // SPEC-growth-sharing decision 4: typed names are off by default (the host can switch them on for the card).
  assert.ok(sent[0].text.indexOf("Secret Team") === -1);
  assert.ok(links[0].indexOf("Secret") === -1);
});

// ---- CAP-3/4: match_started ----
test("start: one match_started with teams and mode; a classic re-setup of the same match sends nothing more", function () {
  var e = langMod(boot({}));
  e.els.startScoringBtn.click();
  assert.strictEqual(started(e).length, 1);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(started(e)[0].params)), { teams: 2, mode: "classic" });
  e.els.startScoringBtn.click();
  assert.strictEqual(started(e).length, 1, "same 0-0 match, no second start");
  e.win.MuzikaMatchCore.changeScore(0, 1);
  e.els.startScoringBtn.click();
  assert.strictEqual(started(e).length, 1, "running match continued, no new start");
});
test("reset and rematch each open a new match: exactly one match_started each", function () {
  var e = langMod(boot({}));
  e.els.startScoringBtn.click();
  e.win.MuzikaMatchCore.changeScore(0, 1);
  e.win.MuzikaMatchCore.requestReset(function () { return true; });
  assert.strictEqual(started(e).length, 2);
  e.win.MuzikaMatchCore.changeScore(1, 1);
  e.win.MuzikaMatchCore.requestRematch(function () { return true; });
  assert.strictEqual(started(e).length, 3);
  e.win.MuzikaMatchCore.requestRematch(function () { return false; });
  assert.strictEqual(started(e).length, 3, "cancelled rematch is not a new match");
});
test("reload that continues a saved match sends no match_started", function () {
  var shared = {};
  var e = langMod(boot({ storage: shared }));
  e.els.startScoringBtn.click();
  e.win.MuzikaMatchCore.changeScore(0, 1);
  assert.ok(shared["muzika-score-state-v1"], "match saved");
  var e2 = langMod(boot({ storage: shared }));
  assert.strictEqual(e2.win.MuzikaMatchCore.getState().scores[0], 1, "same match restored");
  assert.strictEqual(started(e2).length, 0);
});

// ---- analytics contract ----
function analyticsEnv() {
  var win = { dataLayer: [], console: { log: function () {} }, addEventListener: function () {},
    localStorage: { getItem: function () { return null; }, setItem: function () {} } };
  win.window = win;
  var doc = { visibilityState: "visible", addEventListener: function () {}, createElement: function () { return {}; }, head: { appendChild: function () {} } };
  var ctx = vm.createContext({ window: win, document: doc, console: win.console });
  vm.runInContext(read("analytics.js"), ctx, { filename: "analytics.js" });
  return win.MuzikaAnalytics;
}
test("allowlist: match_started keeps only teams (number) and a known mode; taxonomy v2", function () {
  var A = analyticsEnv();
  assert.strictEqual(A.taxonomyVersion, 2);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(A.sanitize("match_started", { teams: 3, mode: "timed", names: ["x"], seed: 5 }))), { teams: 3, mode: "timed" });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(A.sanitize("match_started", { teams: "3", mode: "karaoke" }))), {});
  ["classic", "artist", "year", "decade", "timed", "tournament"].forEach(function (m) {
    assert.strictEqual(A.sanitize("match_started", { mode: m }).mode, m);
  });
  assert.strictEqual(A.sanitize("round_started", {}), null, "adapter-only events stay out");
  assert.strictEqual(A.sanitize("match_reopened", {}), null);
});

test("funnel report reads v2 events and gives started -> completed per session", function () {
  var R = require(path.join(ROOT, "tests", "mz106-funnel-report.js"));
  function ev(sid, name, params) { var p = { session_id: sid, tv: 2 }; for (var k in params) p[k] = params[k]; return { name: name, params: p }; }
  var r = R.build([
    ev("a", "session_start", { return_session: "no" }), ev("a", "match_started", { teams: 2, mode: "classic" }), ev("a", "match_completed", { teams: 2, trigger: "target" }),
    ev("b", "session_start", { return_session: "no" }), ev("b", "match_started", { teams: 3, mode: "timed" }),
    ev("c", "session_start", { return_session: "yes" }), ev("c", "match_completed", { teams: 2, trigger: "target" }), // resumed after reload: no start
    { name: "session_start", params: { session_id: "d", tv: 3 } }
  ]);
  assert.strictEqual(r.invalid_events, 1, "unknown taxonomy version rejected");
  assert.strictEqual(r.matches_started, 2);
  assert.strictEqual(r.match_completion_of_started.num, 1);
  assert.strictEqual(r.match_completion_of_started.den, 2);
  assert.strictEqual(r.matches_completed, 2);
});

(async function () {
  for (var i = 0; i < pending.length; i++) {
    try { await pending[i].fn(); passed++; console.log("ok   - " + pending[i].name); }
    catch (e) { failed++; console.log("FAIL - " + pending[i].name + "\n       " + (e && e.message)); }
  }
  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();
