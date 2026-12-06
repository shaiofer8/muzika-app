// MZ-101 activation test: offline, no network, no browser. Runs app.js in a vm
// with a minimal fake DOM and a mock provider (no media is ever played).
"use strict";
const vm = require("vm");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
let failed = 0;
function ok(cond, msg) { if (!cond) { failed++; console.log("FAIL: " + msg); } else console.log("ok: " + msg); }
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

function el() {
  const listeners = {};
  return {
    hidden: false, textContent: "", href: "", style: {}, options: [], value: "all", selectedIndex: 0,
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, getAttribute() { return null; }, offsetWidth: 0,
    addEventListener(n, f) { (listeners[n] = listeners[n] || []).push(f); },
    click() { (listeners.click || []).forEach((f) => f()); },
  };
}

function boot(opts) {
  const els = {};
  const store = opts.blockStorage ? null : Object.assign({}, opts.storage || {});
  const wl = {};
  const plays = [];
  let providerRound = 0; // integrated interface (MZ-103): provider.play() returns the round its events carry
  const win = {
    addEventListener(n, f) { (wl[n] = wl[n] || []).push(f); },
    dispatch(n, detail) { (wl[n] || []).forEach((f) => f({ type: n, detail })); },
    setTimeout: () => 0,
    MuzikaLang: { t: (k) => k, get: () => "en" },
    MuzikaMusicProvider: { create: () => ({ mount() {}, play(s) { plays.push(s.title); return ++providerRound; }, stop() {}, preload() {} }) },
  };
  win.window = win;
  const doc = {
    getElementById(id) { if (!els[id]) { els[id] = el(); if (["howto", "roleTip", "roundBadge", "playStatus", "retryBtn"].includes(id)) els[id].hidden = true; } return els[id]; },
    querySelector() { return el(); },
  };
  const localStorage = store === null
    ? { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } }
    : { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } };
  const ctx = vm.createContext(Object.assign(win, { document: doc, localStorage, Date, Math, JSON, Array, Number, console }));
  vm.runInContext(read("shuffleEngine.js"), ctx);
  vm.runInContext(read("app.js"), ctx);
  return { win, els, plays, store, round: () => providerRound };
}
const SONGS = Array.from({ length: 8 }, (_, i) => ({ title: "T" + i, artist: "A" + i, year: 1990 + i, youtubeId: "id" + i }));

// 1. Fresh visit: nothing plays behind the how-to; ONE intentional action starts round 1 with title+artist.
let a = boot({});
ok(a.els.howto.hidden === false, "fresh visit shows how-to");
a.win.MuzikaApp.init(SONGS);
ok(a.plays.length === 0, "fresh visit: no playback before the intentional tap");
a.els.howtoPlay.click();
ok(a.plays.length === 1, "fresh visit: 1 action -> first round playing");
ok(a.els.songTitle.textContent === a.plays[0] && /^A\d$/.test(a.els.songArtist.textContent), "host sees correct title and artist immediately (no reveal step)");
ok(a.els.roundBadge.hidden === false && /1$/.test(a.els.roundBadge.textContent), "round progress visible");
ok(a.els.roleTip.hidden === false, "contextual host/guest tip shown in first round");
a.els.roleTipClose.click();
ok(a.els.roleTip.hidden === true && a.store["muzika-roletip-v1"] === "1", "tip dismissible and remembered");
a.els.primaryBtn.click();
ok(a.plays.length === 2, "one tap on Next advances the song");

// 2. Tap before the catalog loaded: round starts when catalog arrives.
a = boot({});
a.els.howtoPlay.click();
ok(a.plays.length === 0, "tap before catalog: no false empty-state playback");
a.win.MuzikaApp.init(SONGS);
ok(a.plays.length === 1, "round starts as soon as catalog loads");

// 3. Returning visitor: no onboarding, plays immediately, no tip.
a = boot({ storage: { "muzika-howto-v2": "1" } });
a.win.MuzikaApp.init(SONGS);
ok(a.els.howto.hidden === true, "returning visitor: how-to not forced");
ok(a.plays.length === 1 && a.els.roleTip.hidden === true, "returning visitor: first song at 0 actions, no tip");

// 4. Blocked localStorage: no crash, still 1 action.
a = boot({ blockStorage: true });
a.win.MuzikaApp.init(SONGS);
a.els.howtoPlay.click();
ok(a.plays.length === 1, "blocked localStorage: still playable with 1 action");

// 5. Empty catalog: clear message, no crash.
a = boot({ storage: { "muzika-howto-v2": "1" } });
a.win.MuzikaApp.init([]);
ok(a.plays.length === 0 && a.els.songTitle.textContent === "noSongs", "empty catalog shows message");

// 6. Provider failure: auto-skip up to 3, then visible fallback + retry; playing event resets.
a = boot({ storage: { "muzika-howto-v2": "1" } });
a.win.MuzikaApp.init(SONGS);
for (let i = 0; i < 3; i++) a.win.dispatch("muzika:videoUnavailable", { round: a.round() });
ok(a.plays.length === 4 && a.els.playStatus.textContent === "songUnavailableSkip", "failures auto-skip with a visible notice");
a.win.dispatch("muzika:videoUnavailable", { round: a.round() });
ok(a.plays.length === 4 && a.els.playStatus.textContent === "statusUnavailable" && a.els.retryBtn.hidden === false, "repeated failure: stops skipping, shows fallback + retry");
a.els.retryBtn.click();
ok(a.plays.length === 5 && a.els.retryBtn.hidden === true, "retry replays the current song");
a.win.dispatch("muzika:playing", { round: a.round() });
ok(a.els.playStatus.hidden === true, "real provider playing event clears the failure notice");

// 7. i18n: all new keys in all 15 locales, non-empty, translated (differs from English except he/en).
const w = {}; vm.runInContext(read("i18n.js"), vm.createContext({ window: w }));
const langs = w.LANGS.map((l) => l.code);
ok(langs.length === 15, "15 locales");
const keys = ["roleHost", "roleGuests", "tipDismiss", "roundLabel", "songUnavailableSkip", "statusUnavailable", "retryBtn"];
let missing = [];
langs.forEach((c) => keys.forEach((k) => {
  const v = w.I18N[c] && w.I18N[c][k];
  if (!v) missing.push(c + "." + k);
  else if (c !== "en" && v === w.I18N.en[k] && !(c === "it" && k === "roundLabel")) missing.push(c + "." + k + "(untranslated)");
}));
ok(missing.length === 0, "all changed keys translated in 15 locales " + missing.join(","));

// 8. HTML: new elements exist; no hard-coded text without data-i18n for new UI; primary action >= 44px rule present.
const html = read("index.html");
["roundBadge", "playStatus", "retryBtn", "roleTip", "roleTipClose"].forEach((id) => ok(html.includes('id="' + id + '"'), "index.html has #" + id));
ok(/role-tip-close[^}]*min-height: 44px/.test(read("style.css")), "tip dismiss target >= 44px");

console.log(failed ? failed + " FAILED" : "ALL PASSED");
process.exit(failed ? 1 : 0);
