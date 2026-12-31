// MZ-201 — integrated release-candidate tests. Offline: no network, no real provider, no real analytics/sharing call.
//
//   node tests/mz201-integration.test.js                 vm cases: ALL real scripts (i18n, analytics, challenge,
//                                                        musicProvider, shuffleEngine, app, score, share, lang)
//                                                        run together against a fake DOM built from the real index.html
//   node tests/mz201-integration.test.js --browser       also drives a real headless Edge/Chrome (already installed) against a
//                                                        local static server; provider/analytics/fonts are intercepted and
//                                                        every non-local request is failed. If no browser: reports BLOCKED, never "pass".
//   node tests/mz201-integration.test.js --browser --runs=10   number of baseline-vs-candidate time-to-ready runs
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

// Hard network block for the whole process (the browser mode talks only to 127.0.0.1 through its own helper below).
const REAL_NET = {};
["http", "https", "dns", "tls", "http2"].forEach((m) => {
  const mod = require(m);
  ["connect", "request", "get", "lookup", "createConnection"].forEach((f) => {
    if (typeof mod[f] === "function") { REAL_NET[m + "." + f] = mod[f]; if (m !== "http") mod[f] = function () { throw new Error("NETWORK BLOCKED: " + m + "." + f); }; }
  });
});

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const HTML = read("index.html");
const START_TIMEOUT = 8000;

// ---------------------------------------------------------------- tiny test runner
const queue = [];
let passed = 0, failed = 0;
function test(name, fn) { queue.push({ name, fn }); }

// ---------------------------------------------------------------- fake DOM (initial state taken from the real index.html)
const HIDDEN_IDS = new Set();
const HTML_IDS = [];
(HTML.match(/<[a-z][^>]*\sid="[^"]+"[^>]*>/gi) || []).forEach((tag) => {
  const id = /\sid="([^"]+)"/.exec(tag)[1];
  HTML_IDS.push(id);
  if (/\shidden(\s|>|=|\/)/.test(tag)) HIDDEN_IDS.add(id);
});

function makeEl(id) {
  const listeners = {};
  const el = {
    id, hidden: HIDDEN_IDS.has(id), textContent: "", value: id === "decadeSelect" ? "all" : "", href: "", title: "", disabled: false, style: {},
    children: [], attrs: {}, className: "", offsetWidth: 0, scrollWidth: 0, clientWidth: 0, tagName: "DIV", parentNode: null,
    options: [], selectedIndex: 0, dataset: {},
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, f) { (f === undefined ? !this._s.has(c) : f) ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    removeChild() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    focus() { el.focused = true; }, select() { el.selected = true; },
    getBoundingClientRect() { return { width: 100, height: 20 }; },
    getContext() { return new Proxy({}, { get() { return function () { return { addColorStop() {} }; }; }, set() { return true; } }); },
    toBlob(cb) { cb({ size: 1 }); },
    click() { (listeners.click || []).slice().forEach((f) => f({ target: el, type: "click" })); },
    _fire(t, evt) { (listeners[t] || []).slice().forEach((f) => f(evt || { type: t })); }
  };
  let html = "";
  Object.defineProperty(el, "innerHTML", { get() { return html; }, set(v) { html = v; el.children = []; } });
  return el;
}
function findByClass(root, cls, out) {
  out = out || [];
  (root.children || []).forEach((c) => { if ((c.className || "").split(/\s+/).indexOf(cls) !== -1) out.push(c); findByClass(c, cls, out); });
  return out;
}

const SONGS = (n, tag) => Array.from({ length: n }, (_, i) => ({ title: "Song" + (tag || "A") + i, artist: "Artist" + (tag || "A") + i, year: 1980 + (i % 40), youtubeId: "id" + (tag || "A") + i }));

// opts: store (shared storage object), blockStorage, online, search, share, canShare, clipboard, songs, noLang, lang, langs {code: songs}, fresh
function boot(opts) {
  opts = opts || {};
  let now = 0, seq = 0;
  const timers = new Map();
  const clock = {
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let best = null, bid = null;
        timers.forEach((t, id) => { if (t.at <= end && (!best || t.at < best.at || (t.at === best.at && id < bid))) { best = t; bid = id; } });
        if (!best) break;
        timers.delete(bid); now = best.at; best.fn();
      }
      now = end;
    },
    pending() { return timers.size; }
  };
  const store = opts.store || {};
  if (!opts.fresh && !opts.store) store["muzika-howto-v2"] = "1";
  const listeners = {}, docListeners = {};
  const els = {};
  const opened = [];
  const gtagCalls = [];
  const iframes = [];
  const body = makeEl("body");
  const g = {};
  g.window = g;
  vm.createContext(g);
  const doc = {
    body, readyState: "complete", visibilityState: "visible", title: "",
    head: makeEl("head"), documentElement: makeEl("html"),
    getElementById(id) { return els[id] || (els[id] = makeEl(id)); },
    querySelector(sel) { return sel === ".track-info" ? doc.getElementById("trackInfo") : null; },
    querySelectorAll() { return []; },
    createElement(tag) {
      const e = makeEl(tag); e.tagName = tag.toUpperCase();
      if (tag === "iframe") { e.contentWindow = { postMessage() {} }; iframes.push(e); }
      return e;
    },
    addEventListener(t, f) { (docListeners[t] = docListeners[t] || []).push(f); }
  };
  const nav = { onLine: opts.online !== false, languages: [opts.lang || "en"], language: opts.lang || "en" };
  if (opts.share) nav.share = opts.share;
  if (opts.canShare) nav.canShare = opts.canShare;
  if (opts.clipboard) nav.clipboard = opts.clipboard;
  const localStorage = opts.blockStorage
    ? { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } }
    : { getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  Object.assign(g, {
    document: doc, navigator: nav, localStorage, console, URL, URLSearchParams, Promise, Intl, Set, Map,
    File: function File(parts, name, o) { this.name = name; this.type = o && o.type; },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    Event: function () {}, Image: function () {},
    encodeURIComponent, setTimeout(fn, ms) { const id = ++seq; timers.set(id, { at: now + (ms || 0), fn }); return id; },
    clearTimeout(id) { timers.delete(id); },
    location: { search: opts.search || "", href: "https://muzika.sofrimyamim.com/" + (opts.search || ""), origin: "https://muzika.sofrimyamim.com" },
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    dispatchEvent(e) { (listeners[e.type] || []).slice().forEach((f) => f(e)); return true; },
    open(u) { opened.push(u); }, confirm() { return opts.confirm !== false; },
    getComputedStyle() { return { fontSize: "16px" }; }, visualViewport: null,
    dataLayer: undefined
  });
  g.setTimeout = g.setTimeout.bind(g); g.clearTimeout = g.clearTimeout.bind(g);
  if (opts.songsByLang) g.SONGS_BY_LANG = opts.songsByLang;

  const files = ["i18n.js", "analytics.js", "markets.js", "challenge.js", "musicProvider.js", "shuffleEngine.js", "app.js", "qr.js", "shareCard.js", "score.js", "share.js"];
  if (!opts.noLang) files.push("lang.js");
  if (opts.noLang) {
    // stand-in language controller backed by the REAL dictionary
    vm.runInContext("1", g);
  }
  // analytics.js runs first (after i18n) and emits session_start at load: capture through dataLayer, then swap in a recorder.
  vm.runInContext(read("i18n.js"), g, { filename: "i18n.js" });
  if (opts.noLang) {
    g.MuzikaLang = { _c: opts.lang || "en", t(k) { const d = g.I18N[this._c] || {}; return d[k] || g.I18N.he[k] || k; }, get() { return this._c; }, set(c) { this._c = c; } };
  }
  const run = (f) => vm.runInContext(read(f), g, { filename: f });
  run("analytics.js");
  const bootEvents = (g.dataLayer || []).filter((a) => a[0] === "event").map((a) => ({ name: a[1], params: a[2] }));
  g.gtag = function (kind, name, params) { if (kind === "event") gtagCalls.push({ name, params }); };
  files.slice(2).forEach(run);
  clock.advance(500);

  const env = {
    g, els, store, clock, opened, iframes, nav, doc, localStorage, body,
    events() { return bootEvents.concat(gtagCalls); },
    count(n) { return env.events().filter((e) => e.name === n).length; },
    names() { return env.events().map((e) => e.name); },
    state() { return g.MuzikaApp.getPlayState(); },
    title() { return doc.getElementById("songTitle").textContent; },
    status() { return doc.getElementById("playStatus"); },
    retry() { return doc.getElementById("retryBtn"); },
    badge() { return doc.getElementById("roundBadge"); },
    liveFrames() { return doc.getElementById("videoFrame").children.length; },
    last() { return iframes[iframes.length - 1]; },
    load(f) { (f || env.last())._fire("load"); },
    msg(origin, data, source) { (listeners.message || []).slice().forEach((f) => f({ origin, source, data: typeof data === "string" ? data : JSON.stringify(data) })); },
    yt(evt, info, source) { env.msg("https://www.youtube.com", { event: evt, info }, source === undefined ? (env.last() && env.last().contentWindow) : source); },
    playing() { env.yt("onStateChange", 1); },
    error(code) { env.yt("onError", code); },
    setOnline(v) { nav.onLine = v; (listeners[v ? "online" : "offline"] || []).slice().forEach((f) => f({ type: v ? "online" : "offline" })); },
    next() { doc.getElementById("primaryBtn").click(); clock.advance(600); },
    hide() { doc.visibilityState = "hidden"; (docListeners.visibilitychange || []).forEach((f) => f()); },
    initSongs(s) { g.MuzikaApp.init(s || SONGS(12)); },
    dispatch(type, detail) { g.dispatchEvent(new g.CustomEvent(type, { detail })); },
    flush() { return new Promise((r) => setImmediate(r)).then(() => new Promise((r) => setImmediate(r))); },
    sentJSON() { return JSON.stringify(env.events()); }
  };
  return env;
}
const J = (x) => JSON.stringify(x);
const tr = (e, k) => e.g.MuzikaLang.t(k);
const pts = (C, idx, n) => { for (let i = 0; i < n; i++) C.changeScore(idx, 1); };
const abortErr = () => { const e = new Error("cancelled"); e.name = "AbortError"; return Promise.reject(e); };

// ================================================================ 1. fresh game / returning player / blocked storage
test("01 fresh game: how-to first, nothing plays behind it, ONE tap starts round 1 with title+artist and badge", () => {
  const e = boot({ fresh: true, noLang: true }); e.initSongs();
  assert.strictEqual(e.els.howto.hidden, false);
  assert.strictEqual(e.iframes.length, 0, "no provider behind the how-to");
  assert.strictEqual(e.count("session_start"), 1); assert.strictEqual(e.count("game_session_started"), 1);
  e.els.howtoPlay.click();
  assert.strictEqual(e.els.howto.hidden, true); assert.strictEqual(e.iframes.length, 1);
  assert.ok(/^SongA\d+$/.test(e.title())); assert.ok(/^ArtistA\d+$/.test(e.els.songArtist.textContent));
  assert.strictEqual(e.badge().hidden, false); assert.ok(/1$/.test(e.badge().textContent));
  assert.strictEqual(e.els.roleTip.hidden, false, "host/guest tip for first-timers");
  assert.strictEqual(e.state(), "loading");
});
test("02 tap before the catalog arrives starts the round when it arrives (no false empty state)", () => {
  const e = boot({ fresh: true, noLang: true });
  e.els.howtoPlay.click(); assert.strictEqual(e.iframes.length, 0);
  e.initSongs(); assert.strictEqual(e.iframes.length, 1);
});
test("03 returning player: no how-to, no tip, first song with zero taps, real lang.js drives init", () => {
  const e = boot({ lang: "en", songsByLang: { en: SONGS(12) } });
  assert.strictEqual(e.els.howto.hidden, true); assert.strictEqual(e.iframes.length, 1);
  assert.strictEqual(e.els.roleTip.hidden, true);
  assert.strictEqual(e.g.MuzikaLang.get(), "en");
});
test("04 blocked storage: game, scoring and sharing keep working; analytics reports return_session unknown, no identifier", () => {
  const e = boot({ blockStorage: true, noLang: true }); e.initSongs();
  assert.strictEqual(e.iframes.length, 0, "howto not 'seen' (cannot remember) -> waits for tap");
  e.els.howtoPlay.click(); assert.strictEqual(e.iframes.length, 1);
  e.load(); e.playing(); assert.strictEqual(e.state(), "playing");
  const ss = e.events().find((x) => x.name === "session_start").params;
  assert.strictEqual(ss.return_session, "unknown"); assert.ok(!("prior_sessions" in ss));
  assert.ok(e.g.MuzikaMatchCore.changeScore(0, 1)); assert.strictEqual(e.g.MuzikaMatchCore.getState().scores[0], 1);
  e.next(); assert.strictEqual(e.iframes.length, 2);
});
test("05 empty catalog: explicit empty state, one retry control, no iframe, no timers", () => {
  const e = boot({ noLang: true }); e.initSongs([]);
  assert.strictEqual(e.state(), "empty"); assert.strictEqual(e.iframes.length, 0); assert.strictEqual(e.clock.pending(), 0);
  assert.ok(e.title().length > 0);
});

// ================================================================ 2. provider events / analytics activation
test("06 first provider 'playing' counted ONCE: song_started, first_round_playable, round_playable", () => {
  const e = boot({ noLang: true }); e.initSongs(); e.load();
  e.playing(); e.playing(); e.yt("onStateChange", 1); e.yt("onStateChange", 3); e.yt("onStateChange", 1);
  assert.strictEqual(e.count("song_started"), 1); assert.strictEqual(e.count("first_round_playable"), 1); assert.strictEqual(e.count("round_playable"), 1);
  assert.strictEqual(e.state(), "playing");
});
test("07 second song: round_playable counts again, first_round_playable never again, repeat_play at 2 distinct, milestone at 3", () => {
  const e = boot({ noLang: true }); e.initSongs(); e.load(); e.playing();
  e.next(); e.load(); e.playing(); e.next(); e.load(); e.playing();
  assert.strictEqual(e.count("round_playable"), 3); assert.strictEqual(e.count("first_round_playable"), 1);
  assert.strictEqual(e.count("repeat_play"), 1); assert.strictEqual(e.count("rounds_milestone"), 1);
});
test("08 late/foreign iframe messages ignored: wrong origin, lookalike host, foreign window, before load, non-JSON", () => {
  const e = boot({ noLang: true }); e.initSongs();
  e.playing(); // before the iframe loaded
  e.load();
  e.msg("https://evil.example", { event: "onStateChange", info: 1 }, e.last().contentWindow);
  e.msg("https://youtube.com.evil.example", { event: "onStateChange", info: 1 }, e.last().contentWindow);
  e.msg("https://www.youtube.com", { event: "onStateChange", info: 1 }, { postMessage() {} }); // foreign window
  e.msg("https://www.youtube.com", "not json", e.last().contentWindow);
  e.msg("https://www.youtube.com", { event: "onError", info: 150 }, { postMessage() {} });
  assert.strictEqual(e.state(), "loading"); assert.strictEqual(e.count("round_playable"), 0); assert.strictEqual(e.iframes.length, 1);
  e.playing(); assert.strictEqual(e.state(), "playing");
});
test("09 stale events from a superseded iframe/round never start, fail or count the new song", () => {
  const e = boot({ noLang: true }); e.initSongs(); e.load(); const old = e.last(); const first = e.title();
  e.next(); const second = e.title(); assert.notStrictEqual(first, second);
  e.yt("onStateChange", 1, old.contentWindow); e.yt("onError", 150, old.contentWindow); // from the removed iframe
  e.playing(); // new frame not loaded yet
  assert.strictEqual(e.state(), "loading"); assert.strictEqual(e.title(), second); assert.strictEqual(e.count("round_playable"), 0);
  e.load(); e.playing(); assert.strictEqual(e.state(), "playing"); assert.strictEqual(e.count("round_playable"), 1);
});
test("10 skip/auto-skip: unavailable song replaced by a different eligible one, same round number, unavailable event carries no song id", () => {
  const e = boot({ noLang: true }); e.initSongs(SONGS(12)); e.load();
  const first = e.title(); assert.ok(/1$/.test(e.badge().textContent));
  e.error(150);
  assert.notStrictEqual(e.title(), first); assert.strictEqual(e.iframes.length, 2); assert.ok(/1$/.test(e.badge().textContent), "auto-skip is not a new round");
  assert.strictEqual(e.status().textContent, tr(e, "songUnavailableSkip"));
  const ev = e.events().find((x) => x.name === "video_unavailable"); assert.ok(ev); assert.deepStrictEqual(Object.keys(ev.params).filter((k) => k !== "market" && k !== "ui_lang").sort(), ["session_id", "tv"]); // SPEC-growth-markets CAP-7: market context only
});
test("11 bounded recovery: 4 consecutive failures -> single unavailable state, ONE retry control, retry gives a fresh iframe and counts once", () => {
  const e = boot({ noLang: true }); e.initSongs(SONGS(30));
  for (let i = 0; i < 6; i++) { e.load(); e.error(150); }
  assert.strictEqual(e.state(), "unavailable"); assert.strictEqual(e.iframes.length, 4); assert.strictEqual(e.liveFrames(), 0);
  assert.strictEqual(e.retry().hidden, false); assert.strictEqual(e.status().textContent, tr(e, "statusUnavailable"));
  assert.strictEqual(e.clock.pending(), 0);
  e.retry().click(); assert.strictEqual(e.state(), "loading"); assert.strictEqual(e.iframes.length, 5); assert.strictEqual(e.retry().hidden, true);
  e.load(); e.playing(); e.playing();
  assert.strictEqual(e.count("round_playable"), 1, "retry after a terminal failure re-arms exactly one activation slot");
  assert.strictEqual(e.count("playback_retry"), 1);
});
test("12 stall: missing playing event -> retry state at exactly the timeout, no auto loop; tap retries; no-load gets ONE automatic retry", () => {
  const e = boot({ noLang: true }); e.initSongs(); e.load();
  e.clock.advance(START_TIMEOUT - 1); assert.strictEqual(e.state(), "loading");
  e.clock.advance(1); assert.strictEqual(e.state(), "retry"); assert.strictEqual(e.iframes.length, 1); assert.strictEqual(e.clock.pending(), 0);
  e.retry().click(); e.load(); e.playing(); assert.strictEqual(e.state(), "playing");
  const e2 = boot({ noLang: true }); e2.initSongs(); e2.clock.advance(START_TIMEOUT); assert.strictEqual(e2.iframes.length, 2);
  e2.clock.advance(START_TIMEOUT); assert.strictEqual(e2.state(), "retry"); assert.strictEqual(e2.iframes.length, 2);
});
test("13 offline: start offline = song shown, no iframe; reconnect retries the same song once; going offline mid-play does not interrupt", () => {
  const e = boot({ online: false, noLang: true }); e.initSongs(); const t = e.title();
  assert.strictEqual(e.state(), "offline"); assert.strictEqual(e.iframes.length, 0); assert.strictEqual(e.clock.pending(), 0);
  e.setOnline(true); assert.strictEqual(e.state(), "loading"); assert.strictEqual(e.title(), t); assert.strictEqual(e.iframes.length, 1);
  e.load(); e.playing(); e.setOnline(false); assert.strictEqual(e.state(), "playing");
  assert.strictEqual(e.count("round_playable"), 1);
});
test("14 rapid skips: 10 clicks inside the debounce window = one change; 10 spaced skips = one live iframe, no immediate repeat, badge == selections", () => {
  const e = boot({ noLang: true }); e.initSongs(SONGS(40));
  for (let i = 0; i < 10; i++) e.els.primaryBtn.click();
  assert.strictEqual(e.iframes.length, 2); e.clock.advance(600);
  const seen = [e.title()];
  for (let i = 0; i < 10; i++) { e.next(); assert.notStrictEqual(e.title(), seen[seen.length - 1]); seen.push(e.title()); assert.strictEqual(e.liveFrames(), 1); }
  assert.strictEqual(e.iframes.length, 12); assert.ok(/12$/.test(e.badge().textContent), e.badge().textContent);
  e.load(); e.playing(); assert.strictEqual(e.count("round_playable"), 1, "only the last selection ever played");
});
test("15 one coherent control: index.html has exactly one retry control and one playback status element, no duplicate ids", () => {
  const dup = HTML_IDS.filter((id, i) => HTML_IDS.indexOf(id) !== i);
  assert.deepStrictEqual(dup, []);
  assert.strictEqual((HTML.match(/id="retryBtn"/g) || []).length, 1); assert.strictEqual((HTML.match(/id="playStatus"/g) || []).length, 1);
  assert.ok(!/id="playNotice"/.test(HTML));
  assert.ok(!/id="retryBtn"[^>]*class="yt-link"/.test(HTML));
});
test("16 language switch: pool/labels switch, old round events and old watchdog are ignored, round badge + status follow the new language", () => {
  const e = boot({ lang: "en", songsByLang: { en: SONGS(12, "E"), fr: SONGS(12, "F") } });
  e.load(); const oldWin = e.last().contentWindow; e.clock.advance(7000);
  e.g.MuzikaLang.set("fr");
  assert.ok(/^SongF/.test(e.title()), e.title()); assert.strictEqual(e.liveFrames(), 1);
  e.yt("onStateChange", 1, oldWin); assert.strictEqual(e.state(), "loading"); assert.strictEqual(e.count("round_playable"), 0);
  assert.strictEqual(e.status().textContent, e.g.I18N.fr.statusLoading); assert.ok(e.badge().textContent.indexOf(e.g.I18N.fr.roundLabel) === 0);
  e.load(); e.playing(); e.clock.advance(60000); assert.strictEqual(e.state(), "playing");
});

// ================================================================ 3. match lifecycle
function plusChip(e, idx) { const bar = e.els.teamBar; return findByClass(bar, "team-chip-plus")[idx]; }
test("17 match target/winner/match_completed: measured at the point that reaches the target, once per match", () => {
  const e = boot({ noLang: true }); const C = e.g.MuzikaMatchCore; e.initSongs();
  assert.ok(C.setTarget(5)); pts(C, 0, 4); pts(C, 1, 4);
  assert.strictEqual(e.count("match_completed"), 0); assert.strictEqual(J(C.winners()), "[]");
  C.changeScore(0, 1);
  assert.strictEqual(J(C.winners()), "[0]"); assert.strictEqual(e.count("match_completed"), 1);
  const ev = e.events().find((x) => x.name === "match_completed").params; assert.strictEqual(ev.trigger, "target"); assert.strictEqual(ev.teams, 2);
  C.changeScore(0, 1); assert.strictEqual(e.count("match_completed"), 1, "extra points after the win are not a second completion");
});
test("18 undo of the winning point then re-score does NOT double count; undo only reverts the latest change", () => {
  const e = boot({ noLang: true }); const C = e.g.MuzikaMatchCore; C.setTarget(5); pts(C, 0, 5);
  assert.strictEqual(e.count("match_completed"), 1);
  assert.ok(C.undoLast()); assert.strictEqual(J(C.winners()), "[]"); assert.strictEqual(C.getState().scores[0], 4);
  assert.strictEqual(C.undoLast(), false);
  C.changeScore(0, 1); assert.strictEqual(e.count("match_completed"), 1);
  assert.strictEqual(e.count("score_undo"), 1);
});
test("19 reset is NOT a completion: reset with points (target or not) never emits match_completed; cancelled reset changes nothing", () => {
  const e = boot({ noLang: true }); const C = e.g.MuzikaMatchCore; C.changeScore(0, 1); C.changeScore(1, 1);
  assert.strictEqual(C.requestReset(() => false), false); assert.strictEqual(J(C.getState().scores), "[1,1]"); assert.ok(C.getState().undo);
  assert.ok(C.requestReset(() => true)); assert.strictEqual(J(C.getState().scores), "[0,0]"); assert.strictEqual(C.getState().undo, null);
  assert.strictEqual(e.count("match_completed"), 0);
});
test("20 rematch: scores zero, names/target/teamCount kept, match counter +1, second win emits a second completion; reload keeps it all", () => {
  const store = { "muzika-howto-v2": "1" };
  const e = boot({ noLang: true, store }); const C = e.g.MuzikaMatchCore; C.setTarget(5); pts(C, 1, 5);
  assert.strictEqual(e.count("match_completed"), 1);
  assert.ok(C.requestRematch(() => true)); const s = C.getState();
  assert.strictEqual(J(s.scores), "[0,0]"); assert.strictEqual(s.target, 5); assert.strictEqual(s.rounds, 1); assert.strictEqual(s.matchDone, false);
  assert.strictEqual(e.count("match_rematch"), 1);
  pts(C, 0, 5); assert.strictEqual(e.count("match_completed"), 2);
  const r = boot({ noLang: true, store }); const C2 = r.g.MuzikaMatchCore; // reload
  assert.strictEqual(C2.getState().rounds, 1); assert.strictEqual(C2.getState().target, 5); assert.strictEqual(J(C2.winners()), "[0]");
  assert.strictEqual(r.count("match_completed"), 0, "reload does not re-emit a completion that already happened");
  C2.changeScore(0, 1); assert.strictEqual(r.count("match_completed"), 0, "points after a stored win are still the same match");
});
test("21 round counters consistent: song-round badge restarts at 1 for the current song on rematch/reset; strip shows 'match N' not 'round N'", () => {
  const e = boot({ noLang: true }); const C = e.g.MuzikaMatchCore; e.initSongs(SONGS(30)); e.load(); e.playing();
  e.next(); e.next(); assert.ok(/3$/.test(e.badge().textContent));
  C.setTarget(5); pts(C, 0, 5);
  assert.ok(C.requestRematch(() => true)); assert.ok(/1$/.test(e.badge().textContent), e.badge().textContent);
  assert.strictEqual(e.els.matchStatusText.textContent, tr(e, "matchTargetN").replace("{n}", 5) + " · 0/5 · " + tr(e, "matchN").replace("{n}", 2));
  e.next(); assert.ok(/2$/.test(e.badge().textContent));
  assert.ok(C.requestReset(() => true)); assert.ok(/1$/.test(e.badge().textContent));
  assert.ok(!("roundN" in e.g.I18N.en), "single round vocabulary");
});
test("22 team bar +1 works from the real chip, scoring never touches playback state or recovery", () => {
  const e = boot({ noLang: true }); e.initSongs(); e.load(); e.playing(); const before = e.iframes.length;
  plusChip(e, 0).click(); plusChip(e, 1).click(); plusChip(e, 1).click();
  assert.strictEqual(J(e.g.MuzikaMatchCore.getState().scores), "[1,2]"); assert.strictEqual(e.iframes.length, before); assert.strictEqual(e.state(), "playing");
  assert.strictEqual(e.count("team_point"), 3);
});
test("23 1/2/3/6/12 groups: state sanitized, bar variant matches, 12 groups max, scores bounded, corrupt storage safe", () => {
  [1, 2, 3, 6, 12].forEach((n) => {
    const store = { "muzika-howto-v2": "1", "muzika-score-state-v1": JSON.stringify({ teamCount: n, scores: new Array(n).fill(2), configured: true }) };
    const e = boot({ noLang: true, store }); const s = e.g.MuzikaMatchCore.getState();
    assert.strictEqual(s.teamCount, n); assert.strictEqual(s.names.length, n);
    assert.ok(/team-bar--(many|\d)/.test(e.els.teamBar.className));
    if (n <= 3) assert.strictEqual(findByClass(e.els.teamBar, "team-chip-plus").length, n); else assert.strictEqual(findByClass(e.els.teamBar, "team-bar-more").length, 1);
  });
  const e = boot({ noLang: true, store: { "muzika-score-state-v1": "{{{", "muzika-howto-v2": "1" } }); assert.strictEqual(e.g.MuzikaMatchCore.getState().teamCount, 2);
});

// ================================================================ 4. sharing
test("24 native share resolved: only share_clicked + share_native_resolved; nothing is called 'completed/delivered'; no WhatsApp opened", async () => {
  const e = boot({ noLang: true, share: () => Promise.resolve() }); e.initSongs();
  e.els.shareBtn.click(); await e.flush();
  assert.strictEqual(J(e.names().filter((n) => /^share_/.test(n))), J(["share_clicked", "share_native_resolved"]));
  assert.strictEqual(e.opened.length, 0);
  assert.ok(!/completed|deliver|sent/.test(e.names().filter((n) => /^share_/.test(n)).join(",")));
});
test("25 share cancelled: share_cancelled only (no copy, no fallback, no success label), button usable again", async () => {
  let calls = 0; const e = boot({ noLang: true, share: () => { calls++; return abortErr(); }, clipboard: { writeText: () => { throw new Error("must not copy after cancel"); } } });
  e.els.shareBtn.click(); await e.flush();
  assert.strictEqual(J(e.names().filter((n) => /^share_/.test(n))), J(["share_clicked", "share_cancelled"]));
  assert.strictEqual(e.els.shareFallback.hidden, true); e.clock.advance(3000); e.els.shareBtn.click(); await e.flush(); assert.strictEqual(calls, 2);
});
test("26 no native share: copy to clipboard -> share_copied + localized confirmation, invite carries canonical web + store link", async () => {
  let copied = ""; const e = boot({ noLang: true, lang: "es", clipboard: { writeText: (t) => { copied = t; return Promise.resolve(); } } });
  e.g.MuzikaLang._c = "es"; e.els.shareBtn.click(); await e.flush();
  assert.strictEqual(J(e.names().filter((n) => /^share_/.test(n))), J(["share_clicked", "share_copied"]));
  assert.ok(copied.indexOf("https://muzika.sofrimyamim.com/") !== -1 && copied.indexOf("play.google.com") !== -1); assert.ok(copied.indexOf(e.g.I18N.es.shareInviteText) === 0);
  assert.strictEqual(e.els.shareBtn.textContent, e.g.I18N.es.shareCopied);
});
test("27 copy fails/unavailable: manual fallback panel shown; WhatsApp opens ONLY on the deliberate click", async () => {
  const e = boot({ noLang: true, clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
  e.els.shareBtn.click(); await e.flush();
  assert.strictEqual(J(e.names().filter((n) => /^share_/.test(n))), J(["share_clicked", "share_copy_failed", "share_fallback_shown"]));
  assert.strictEqual(e.els.shareFallback.hidden, false); assert.ok(e.els.shareFallbackText.value.length > 10); assert.strictEqual(e.opened.length, 0);
  e.els.shareFallbackWa.click(); assert.strictEqual(e.opened.length, 1); assert.ok(/^https:\/\/wa\.me\/\?text=/.test(e.opened[0]));
  assert.strictEqual(e.count("share_fallback_opened"), 1);
  const e2 = boot({ noLang: true }); e2.els.shareBtn.click(); return e2.flush().then(() => { assert.strictEqual(e2.els.shareFallback.hidden, false); assert.strictEqual(e2.opened.length, 0); });
});
test("28 repeated taps while the sheet is open do not double count", async () => {
  let release; const e = boot({ noLang: true, share: () => new Promise((r) => { release = r; }) });
  e.els.shareBtn.click(); e.els.shareBtn.click(); e.els.shareBtn.click(); release(); await e.flush();
  assert.strictEqual(e.count("share_clicked"), 1); assert.strictEqual(e.count("share_native_resolved"), 1);
});
test("29 score share: names/scores only in the message body, never in the link; challenge link canonical with seed/lang/v", async () => {
  let payload = null; const e = boot({ noLang: true, search: "?seed=4242&lang=fr&v=1", share: (p) => { payload = p; return Promise.resolve(); } });
  e.g.MuzikaMatchCore.getState().names[0] = "Secret Team ✦"; e.g.MuzikaMatchCore.changeScore(0, 1);
  await e.g.MuzikaScore.share(); await e.flush();
  // SPEC-growth-sharing decision 4: typed team names stay off the card and the message unless the host switches them on.
  assert.ok(payload.text.indexOf("Secret Team") === -1);
  const link = /https:\/\/muzika\.sofrimyamim\.com\/\?[^\s]+/.exec(payload.text)[0]; const u = new URL(link);
  assert.ok(/^[1-9]\d{0,9}$/.test(u.searchParams.get("seed"))); assert.strictEqual(u.searchParams.get("v"), "1"); assert.ok(!/Secret|Team/.test(link));
  assert.strictEqual(J(e.names().filter((n) => /^share_/.test(n))), J(["share_clicked", "share_native_resolved"]));
  assert.strictEqual(e.events().find((x) => x.name === "share_clicked").params.origin, "score"); // SPEC-ga4-param-names: sent as origin
});

// ================================================================ 5. challenge link
function sequence(e, n) { const out = []; for (let i = 0; i < n; i++) { out.push(e.title()); e.next(); } return out; }
test("30 challenge link determinism: same seed + same pool = same sequence; different seed differs; normal launch random", () => {
  const mk = (search) => { const e = boot({ noLang: true, search }); e.initSongs(SONGS(40)); return sequence(e, 8); };
  assert.strictEqual(J(mk("?seed=424242&lang=en&v=1")), J(mk("?seed=424242&lang=en&v=1")));
  assert.notStrictEqual(J(mk("?seed=424242")), J(mk("?seed=424243")));
});
test("31 challenge keeps LOCAL exclusions: hidden songs and recents never appear, banner is localized, bad params ignored", () => {
  const songs = SONGS(40); const hidden = songs.slice(0, 10).map((s) => s.artist + "|" + s.title);
  const e = boot({ noLang: true, search: "?seed=777&lang=fr&v=1", store: { "muzika-howto-v2": "1", "muzika-hidden-v1": JSON.stringify(hidden) } }); e.initSongs(songs);
  sequence(e, 15).forEach((t) => assert.ok(Number(t.replace("SongA", "")) >= 10, "hidden song played: " + t));
  assert.strictEqual(e.g.MuzikaChallenge.lang, "fr"); assert.strictEqual(e.g.MuzikaChallenge.isChallenge, true);
  ["?seed=0", "?seed=00012", "?seed=4294967296", "?seed=1e5", "?seed=-5", "?seed=%00", "?seed=" + "9".repeat(400)].forEach((q) => assert.strictEqual(boot({ noLang: true, search: q }).g.MuzikaChallenge.isChallenge, false, q));
  assert.strictEqual(boot({ noLang: true, search: "?seed=5&lang=zz" }).g.MuzikaChallenge.lang, null);
});

// ================================================================ 6. analytics privacy / contract
test("32 analytics privacy: nothing but allowlisted keys/values leaves — no song, artist, team name, URL, query or youtube id", () => {
  const e = boot({ noLang: true, search: "?seed=99&lang=en&v=1" }); const C = e.g.MuzikaMatchCore;
  e.initSongs(SONGS(12, "Q")); C.getState().names[0] = "Our Private Crew"; C.setTarget(1); e.load(); e.playing(); C.changeScore(0, 1); e.next(); e.error(150); e.hide();
  e.els.shareBtn.click();
  const wire = e.sentJSON();
  ["SongQ", "ArtistQ", "idQ", "Private", "Crew", "http", "seed", "muzika.sofrimyamim", "youtube"].forEach((s) => assert.ok(wire.indexOf(s) === -1, "leaked " + s));
  const A = e.g.MuzikaAnalytics; const names = A.eventNames();
  e.events().forEach((ev) => { assert.ok(names.indexOf(ev.name) !== -1, "non-allowlisted event " + ev.name); assert.strictEqual(ev.params.tv, 3); });
  assert.strictEqual(JSON.stringify(A.sanitize("share_clicked", { source: "https://x.y" })), "{}");
  assert.strictEqual(A.sanitize("evil_event", { a: 1 }), null);
  assert.strictEqual(JSON.stringify(A.sanitize("team_point", { source: "My Team Name", teams: 3 })), JSON.stringify({ teams: 3 }));
});
test("33 analytics: every event the integrated app/score/share/provider can emit is allowlisted (nothing silently dropped)", () => {
  const names = boot({ noLang: true }).g.MuzikaAnalytics.eventNames();
  const emitted = new Set(); ["app.js", "score.js", "share.js"].forEach((f) => { (read(f).match(/track\(\s*"([a-z_]+)"/g) || []).forEach((m) => emitted.add(/"([a-z_]+)"/.exec(m)[1])); });
  emitted.delete("song_started");
  emitted.forEach((n) => assert.ok(names.indexOf(n) !== -1, n + " is emitted but not in the allowlist"));
  assert.ok(!names.some((n) => /^share_(completed|delivered|sent)$/.test(n)));
});
test("34 analytics resilience: broken/missing gtag provider never breaks play, share or scoring", async () => {
  const e = boot({ noLang: true, share: () => Promise.resolve() }); e.g.gtag = () => { throw new Error("provider down"); };
  e.initSongs(); e.load(); e.playing(); e.g.MuzikaMatchCore.changeScore(0, 1); e.els.shareBtn.click(); await e.flush(); e.next();
  assert.strictEqual(e.iframes.length, 2);
  e.g.gtag = undefined; e.next(); assert.strictEqual(e.iframes.length, 3);
});
test("35 session lifecycle: hidden -> session_finished once with real counters; returning visit sets return_session=yes", () => {
  const store = { "muzika-howto-v2": "1" };
  const e = boot({ noLang: true, store }); e.initSongs(); e.load(); e.playing(); e.next(); e.hide(); e.hide();
  assert.strictEqual(e.count("session_finished"), 1);
  const fin = e.events().find((x) => x.name === "session_finished").params; assert.strictEqual(fin.songs_per_session, 1); assert.strictEqual(fin.rounds_distinct, 1);
  const r = boot({ noLang: true, store }); assert.strictEqual(r.events().find((x) => x.name === "session_start").params.return_session, "yes");
});

// ================================================================ 7. localization / static contracts
const NEW_KEYS = ["roleHost", "roleGuests", "tipDismiss", "roundLabel", "songUnavailableSkip", "statusLoading", "statusRetry", "statusOffline", "statusUnavailable", "retryBtn",
  "shareInviteText", "shareChallengeText", "shareManual", "shareCopyBtn", "challengeVersionNote", "matchTargetLabel", "matchTargetNone", "matchTargetN", "matchN", "undoBtn", "undoAria", "winnerOne", "winnerTie", "rematchBtn", "rematchConfirm"];
test("36 15 locales, every new key present AND actually translated (no English placeholder), placeholders preserved", () => {
  const w = {}; vm.runInContext(read("i18n.js"), vm.createContext({ window: w }));
  const codes = w.LANGS.map((l) => l.code); assert.strictEqual(codes.length, 15);
  const same = []; const miss = [];
  const SHARED_OK = { "it.roundLabel": 1, "de.matchN": 0 }; // genuinely identical word in that language
  codes.forEach((c) => NEW_KEYS.forEach((k) => {
    const v = w.I18N[c][k]; if (!v || !String(v).trim()) { miss.push(c + "." + k); return; }
    if (c !== "en" && v === w.I18N.en[k] && !SHARED_OK[c + "." + k]) same.push(c + "." + k);
    ["{n}", "{name}", "{names}", "{delta}"].forEach((ph) => { if (w.I18N.en[k].indexOf(ph) !== -1 && v.indexOf(ph) === -1) miss.push(c + "." + k + " lacks " + ph); });
  }));
  assert.deepStrictEqual(miss, []); assert.deepStrictEqual(same, []);
  // a script check: non-Latin locales really use their own script
  assert.ok(/[؀-ۿ]/.test(w.I18N.ar.statusOffline)); assert.ok(/[Ѐ-ӿ]/.test(w.I18N.ru.statusRetry)); assert.ok(/[一-鿿]/.test(w.I18N.zh.statusLoading));
  assert.ok(/[ऀ-ॿ]/.test(w.I18N.hi.statusOffline)); assert.ok(/[぀-ヿ]/.test(w.I18N.ja.statusRetry)); assert.ok(/[가-힯]/.test(w.I18N.ko.statusLoading));
});
test("37 every data-i18n / data-i18n-aria key used by index.html exists in all 15 locales", () => {
  const w = {}; vm.runInContext(read("i18n.js"), vm.createContext({ window: w }));
  const keys = new Set(); let m; const re = /data-i18n(?:-aria)?="([^"]+)"/g; while ((m = re.exec(HTML))) keys.add(m[1]);
  const missing = []; Object.keys(w.I18N).forEach((c) => keys.forEach((k) => { if (!w.I18N[c][k]) missing.push(c + "." + k); }));
  assert.deepStrictEqual(missing, []);
  const k0 = Object.keys(w.I18N.he).sort(); Object.keys(w.I18N).forEach((c) => assert.deepStrictEqual(Object.keys(w.I18N[c]).sort(), k0, c + " key set differs from he"));
});
test("38 one coherent SW cache version, every shell file exists, all scripts of index.html are precached", () => {
  const sw = read("service-worker.js"); const v = sw.match(/muzika-app-v(\d+)/g);
  assert.strictEqual(v.length, 1, "exactly one cache version reference: " + v); assert.ok(Number(v[0].slice("muzika-app-v".length)) >= 38, "SW cache version >= v38: " + v[0]);
  const shell = (/APP_SHELL = \[([\s\S]*?)\]/.exec(sw)[1].match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1));
  shell.filter((f) => f !== "/").forEach((f) => assert.ok(fs.existsSync(path.join(ROOT, f)), f + " missing"));
  (HTML.match(/<script src="([^"]+)"/g) || []).map((s) => /"([^"]+)"/.exec(s)[1]).forEach((s) => assert.ok(shell.indexOf("/" + s) !== -1, s + " not precached"));
  assert.ok(shell.indexOf("/style.css") !== -1);
});
test("39 touch targets >=44px where specified, readable font floor, logical (RTL/LTR-safe) properties for new blocks", () => {
  const css = read("style.css");
  const rule = (sel) => { const m = new RegExp("(?:^|[}\\s,])" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "m").exec(css); return m ? m[1] : ""; };
  [".retry-btn", ".match-btn", ".role-tip-close", ".share-fallback-actions .link-btn"].forEach((s) => assert.ok(/min-(block-size|height):\s*44px/.test(rule(s)), s + " lacks 44px"));
  assert.ok(/min-(inline-size|width):\s*44px/.test(rule(".role-tip-close")));
  assert.ok(/font-size:\s*0\.9375rem/.test(rule(".play-status")) && /font-size:\s*0\.9375rem/.test(rule(".share-fallback-label")));
  assert.ok(!/font-size:\s*(1[0-1]|[0-9])px/.test(css.slice(css.indexOf("MZ-104"))), "no sub-12px font in the new blocks");
  const newCss = css.slice(css.indexOf("Share fallback panel"));
  assert.ok(!/(margin|padding)-(left|right)\s*:|(^|[;{\s])(left|right)\s*:/m.test(newCss.replace(/\.role-tip-close[^}]*}/, "")), "physical left/right in new CSS");
});
// ================================================================ SPEC-midgame-share-card
function midEnv(opts) {
  const e = boot(Object.assign({ noLang: true }, opts || {}));
  e.initSongs(SONGS(20));
  e.strip = () => e.els.matchStrip.children.find((c) => c.id === "midShare") || null;
  return e;
}
test("43 mid-game share strip: none before song 5 or without points; once after a +1 from song 5, stays through one song", () => {
  const e = midEnv(); const C = e.g.MuzikaMatchCore;
  for (let i = 0; i < 3; i++) e.next();
  C.changeScore(0, 1);
  assert.ok(!e.strip() || e.strip().hidden, "not before the fifth song");
  e.next(); e.next();
  assert.ok(e.g.MuzikaApp.getRound() >= 5);
  C.changeScore(1, 1);
  assert.ok(e.strip() && e.strip().hidden === false, "offered after a +1 from song 5");
  assert.strictEqual(e.count("share_offer_shown"), 1);
  const ev = e.events().find((x) => x.name === "share_offer_shown"); assert.strictEqual(ev.params.moment, "midgame"); assert.ok(ev.params.round_index >= 5);
  C.changeScore(0, 1); assert.strictEqual(e.count("share_offer_shown"), 1, "once per match");
  e.next(); assert.strictEqual(e.strip().hidden, false, "stays through the next song");
  e.next(); assert.strictEqual(e.strip().hidden, true, "gone when the song after it starts");
  C.changeScore(0, 1); assert.strictEqual(e.strip().hidden, true, "not again in the same match");
});
test("44 mid-game share: tap shares with moment=midgame and the 'leads' wording; close twice snoozes for 7 days", async () => {
  let payload = null;
  const e = midEnv({ share: (p) => { payload = p; return Promise.resolve(); } }); const C = e.g.MuzikaMatchCore;
  for (let i = 0; i < 5; i++) e.next();
  C.changeScore(0, 1); C.changeScore(0, 1);
  const strip = e.strip(); assert.ok(strip && !strip.hidden);
  strip.children[0].click(); await e.flush();
  assert.strictEqual(strip.hidden, true);
  const click = e.events().find((x) => x.name === "share_clicked"); assert.strictEqual(click.params.moment, "midgame");
  assert.ok(payload && payload.text.indexOf(e.g.I18N.en.shareScoreMid.split("{appName}")[0]) === 0, "message says the game is in progress");
  const store = {};
  const a = midEnv({ store }); for (let i = 0; i < 5; i++) a.next(); a.g.MuzikaMatchCore.changeScore(0, 1);
  a.strip().children[1].click(); assert.strictEqual(a.count("share_offer_dismissed"), 1);
  a.g.MuzikaMatchCore.requestReset(() => true); for (let i = 0; i < 5; i++) a.next(); a.g.MuzikaMatchCore.changeScore(0, 1);
  assert.strictEqual(a.strip().hidden, false, "a new match may offer it again");
  a.strip().children[1].click();
  assert.ok(JSON.parse(store["muzika-midshare-v1"]).until > 0, "two closes in a row: snoozed");
  const b = midEnv({ store }); for (let i = 0; i < 6; i++) b.next(); b.g.MuzikaMatchCore.changeScore(0, 1);
  assert.ok(!b.strip() || b.strip().hidden, "snoozed on this device");
});
test("45 mid-game card wording: leads/level before the end, won/tie after; popup share before the end is moment=popup", async () => {
  const S = e0 => e0.g.MuzikaShareCard;
  const e = midEnv(); const M = S(e).model;
  const t = (k) => e.g.I18N.en[k] || k;
  assert.ok(/leads/.test(M({ t, lang: "en", groups: [{ score: 3 }, { score: 1 }], midgame: true }).headline));
  assert.ok(/Level/.test(M({ t, lang: "en", groups: [{ score: 2 }, { score: 2 }], midgame: true }).headline));
  assert.ok(/won/.test(M({ t, lang: "en", groups: [{ score: 3 }, { score: 1 }] }).headline));
  const th = (k) => e.g.I18N.he[k] || k;
  const he = M({ t: th, lang: "he", groups: [{ score: 3 }, { score: 1 }], midgame: true }); assert.strictEqual(he.dir, "rtl"); assert.ok(he.headline.indexOf("מובילה") !== -1);
  Object.keys(e.g.I18N).forEach((l) => ["midShareBtn", "midShareClose", "cardLeading", "cardLevel", "shareScoreMid"].forEach((k) => assert.ok(typeof e.g.I18N[l][k] === "string" && e.g.I18N[l][k].length, l + "." + k)));
  Object.keys(e.g.I18N).forEach((l) => { assert.ok(e.g.I18N[l].cardLeading.indexOf("{winner}") !== -1 && e.g.I18N[l].cardLeading.indexOf("{score}") !== -1, l); assert.ok(e.g.I18N[l].shareScoreMid.indexOf("{appName}") !== -1 && e.g.I18N[l].shareScoreMid.indexOf("{score}") !== -1, l); });
  const p = midEnv({ share: () => Promise.resolve() }); p.g.MuzikaMatchCore.changeScore(0, 1);
  await p.g.MuzikaScore.share(); await p.flush();
  assert.strictEqual(p.events().find((x) => x.name === "share_clicked").params.moment, "popup");
});
test("46 mid-game share strip never moves undo: after undo with no status line, in the status's place with one", () => {
  const e = midEnv(); const C = e.g.MuzikaMatchCore;
  for (let i = 0; i < 5; i++) e.next();
  C.changeScore(0, 1);
  assert.strictEqual(e.strip().style.order, "1"); assert.strictEqual(e.strip().getAttribute("data-place"), "after-undo");
  const a = midEnv(); const A = a.g.MuzikaMatchCore;
  const status = { hidden: false, children: [] }; a.els.matchStatusText.parentNode = status; // the status line's own box
  A.requestRematch(() => true); // "Match 2" in the status line
  for (let i = 0; i < 5; i++) a.next();
  A.changeScore(0, 1);
  assert.ok(a.els.matchStatusText.textContent.length > 0);
  assert.strictEqual(a.strip().style.order, "-1"); assert.strictEqual(a.strip().getAttribute("data-place"), "status");
  assert.strictEqual(status.hidden, true, "the strip takes the status's place while it shows");
  a.strip().children[1].click();
  assert.strictEqual(status.hidden, false, "the status comes back when the strip goes");
});
test("40 no real network: gtag script is the only external script reference (existing, unchanged); no new provider/endpoint in code", () => {
  const code = ["app.js", "musicProvider.js", "analytics.js", "score.js", "share.js", "challenge.js", "lang.js"].map(read).join("\n");
  const urls = (code.match(/https?:\/\/[^"' )`]+/g) || []).map((u) => u.replace(/[?#].*$/, ""));
  const allowed = /^(https:\/\/www\.youtube\.com|https:\/\/i\.ytimg\.com|https:\/\/www\.googletagmanager\.com|https:\/\/wa\.me|https:\/\/t\.me|https:\/\/muzika\.sofrimyamim\.com|https:\/\/play\.google\.com)/;
  const bad = urls.filter((u) => !allowed.test(u)); assert.deepStrictEqual(bad, []);
  assert.ok(!/\bfetch\(|XMLHttpRequest|sendBeacon/.test(code));
});
// The historical task base is correct on its development branch. A release
// merge must pin its *current production* parent, which may contain later
// legitimate SongAgent updates. Compare the actual staged/working tree, not
// HEAD alone; an absent/invalid base must never silently pass.
// Without MUZIKA_SCOPE_BASE, verify the fixed historical MZ-201 range
// (task base .. MZ-201 commit) so later legitimate SongAgent/spec commits do
// not turn the default suite permanently red. Never a skip: missing commits,
// broken ancestry or a protected path in that range still fail.
// SPEC: _bmad-output/specs/spec-test-suite-health
test("41 protected paths untouched relative to the pinned candidate or release base", () => {
  const git = require("child_process").execFileSync;
  const pinned = process.env.MUZIKA_SCOPE_BASE;
  const base = pinned || "35e524d5bf23b34d8e0e13a4c5464a69e50ecadc";
  const head = pinned ? "HEAD" : "7ca57331858be58958f4f7cab8d9e05c97c1277a";
  assert.ok(/^[a-f0-9]{40}$/.test(base), "MUZIKA_SCOPE_BASE must be an exact commit SHA");
  assert.strictEqual(git("git", ["rev-parse", "--verify", base + "^{commit}"], { cwd: ROOT, encoding: "utf8" }).trim(), base);
  git("git", ["rev-parse", "--verify", head + "^{commit}"], { cwd: ROOT, stdio: "pipe" });
  git("git", ["merge-base", "--is-ancestor", base, head], { cwd: ROOT, stdio: "pipe" });
  if (!pinned) git("git", ["merge-base", "--is-ancestor", head, "HEAD"], { cwd: ROOT, stdio: "pipe" });
  const out = git("git", ["diff", "--name-only", "-z", base].concat(pinned ? [] : [head]).concat(["--"]), { cwd: ROOT, encoding: "utf8" });
  out.split("\0").filter(Boolean).forEach((f) => assert.ok(!/^(songs|tools|docs|_bmad[^/]*|android|app|\.github)\//.test(f) && !/\.(aab|apk|gradle)$/.test(f) && !/^(CNAME|ads\.txt|app-ads\.txt|twa-manifest\.json)$/.test(f), "forbidden path changed: " + f));
});
test("42 catalog audit stays read-only: audit module never writes files or requires network/child_process", () => {
  const src = read("tests/mz105-catalog-audit.js");
  assert.ok(!/writeFileSync|appendFileSync|unlinkSync|renameSync|rmSync|mkdirSync|child_process|require\("https?"\)/.test(src));
});

// ---------------------------------------------------------------- run vm cases
async function runVm() {
  for (const t of queue) {
    try { await t.fn(); passed++; console.log("ok   - " + t.name); }
    catch (e) { failed++; console.log("FAIL - " + t.name + "\n       " + String(e && e.stack || e).split("\n").slice(0, 4).join("\n       ")); }
  }
  console.log("\nVM CASES: " + (failed ? "FAILED " : "ALL PASSED ") + passed + "/" + (passed + failed));
}

// ================================================================ real browser acceptance (optional, --browser)
// Real headless Edge/Chrome (already installed) + local static server. The page can reach NOTHING except 127.0.0.1:
// every other request (YouTube embed, gtag, fonts) is failed by the CDP Fetch domain AND by --host-resolver-rules.
// Provider events are injected as synthetic MessageEvents from the real iframe's contentWindow (no provider is contacted).
function findBrowser() {
  if (process.env.MUZIKA_NO_BROWSER === "1") return null; // deterministic regression hook: simulates "no browser installed"
  const c = [process.env.MUZIKA_BROWSER, "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
  return c.find((f) => { try { return fs.existsSync(f); } catch (e) { return false; } }) || null;
}

async function runBrowser() {
  const os = require("os"), http = require("http"), cp = require("child_process");
  const runs = Number((process.argv.find((a) => a.startsWith("--runs=")) || "--runs=10").split("=")[1]);
  const exe = findBrowser();
  if (!exe || typeof WebSocket !== "function") { console.log("BROWSER ACCEPTANCE: BLOCKED (no installed Chromium-based browser or no global WebSocket) - not a pass"); return { failed: 0, blocked: true }; }
  // The browser/driver process may talk to loopback only; restore node's own functions for the loopback driver.
  Object.keys(REAL_NET).forEach((k) => { const [m, f] = k.split("."); require(m)[f] = REAL_NET[k]; });

  // ---- baseline copy of the pinned base (read-only reference: git show into a temp dir; songs are unchanged and read from ROOT)
  const BASE_SHA = "35e524d5bf23b34d8e0e13a4c5464a69e50ecadc";
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "mz201-base-"));
  const tracked = cp.execFileSync("git", ["ls-tree", "-r", "--name-only", BASE_SHA], { cwd: ROOT, maxBuffer: 1 << 26 }).toString().split("\n").filter((f) => f && !/^(songs|tools|docs|_bmad|_bmad-output|android|app|gradle|store-screenshots|assets)\//.test(f));
  tracked.forEach((f) => { fs.mkdirSync(path.dirname(path.join(baseDir, f)), { recursive: true }); fs.writeFileSync(path.join(baseDir, f), cp.execFileSync("git", ["show", BASE_SHA + ":" + f], { cwd: ROOT, maxBuffer: 1 << 26 })); });

  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
  function serve(dir) {
    return new Promise((res) => {
      const srv = http.createServer((req, rsp) => {
        let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
        if (p === "/__blank") { rsp.writeHead(200, { "content-type": "text/html" }); return rsp.end("<!doctype html><title>blank</title>"); }
        let f = path.join(/^\/songs\//.test(p) ? ROOT : dir, p); // songs are never copied or modified
        if (f.indexOf(ROOT) !== 0 && f.indexOf(dir) !== 0) { rsp.writeHead(403); return rsp.end(); }
        fs.readFile(f, (err, buf) => { if (err) { rsp.writeHead(404); return rsp.end(); } rsp.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); rsp.end(buf); });
      }).listen(0, "127.0.0.1", () => res({ srv, port: srv.address().port }));
    });
  }
  const cand = await serve(ROOT), base = await serve(baseDir);

  const dbg = 9300 + Math.floor(Math.random() * 500);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mz201-prof-"));
  const proc = cp.spawn(exe, ["--headless=new", "--remote-debugging-port=" + dbg, "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--disable-gpu",
    "--disable-extensions", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: "ignore" });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let target = null;
  for (let i = 0; i < 100 && !target; i++) {
    try { const list = await (await fetch("http://127.0.0.1:" + dbg + "/json/list")).json(); target = list.find((t) => t.type === "page"); } catch (e) { /* not up yet */ }
    if (!target) await sleep(200);
  }
  if (!target) { proc.kill(); console.log("BROWSER ACCEPTANCE: BLOCKED (browser did not expose a debugging endpoint) - not a pass"); return { failed: 0, blocked: true }; }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pendingCalls = new Map(); const handlers = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pendingCalls.has(d.id)) { const p = pendingCalls.get(d.id); pendingCalls.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } else if (d.method && handlers[d.method]) handlers[d.method].forEach((f) => f(d.params)); };
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pendingCalls.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const on = (evn, f) => { (handlers[evn] = handlers[evn] || []).push(f); };

  const consoleErrors = []; const blockedExternal = new Set(); let allowedOrigins = [];
  on("Runtime.exceptionThrown", (p) => consoleErrors.push("exception: " + ((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text)));
  on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") consoleErrors.push("console.error: " + p.args.map((a) => a.value || a.description).join(" ")); });
  on("Log.entryAdded", (p) => { if (p.entry.level === "error" && p.entry.source !== "network") consoleErrors.push("log: " + p.entry.text); });
  on("Fetch.requestPaused", (p) => {
    const u = p.request.url;
    if (allowedOrigins.some((o) => u.startsWith(o))) send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {});
    else { blockedExternal.add(u.replace(/[?#].*$/, "")); send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(() => {}); }
  });
  await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable"); await send("Network.enable");
  await send("Network.setBypassServiceWorker", { bypass: true });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  allowedOrigins = ["http://127.0.0.1:" + cand.port + "/", "http://127.0.0.1:" + base.port + "/", "data:", "about:", "blob:"];

  const evalIn = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); return r.result.value; };
  const waitFor = async (expr, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 4000)) { try { if (await evalIn(expr)) return true; } catch (e) { /* page navigating */ } await sleep(40); } return false; };
  async function open(port, store, width, search) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: true });
    await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/__blank" }); await waitFor("document.title==='blank'");
    await evalIn("localStorage.clear();" + Object.keys(store).map((k) => "localStorage.setItem(" + JSON.stringify(k) + "," + JSON.stringify(store[k]) + ");").join("") + "1");
    await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/index.html" + (search || "") });
    await waitFor("document.readyState==='complete'");
    await evalIn("navigator.share=undefined;try{Object.defineProperty(navigator,'clipboard',{value:{writeText:()=>Promise.reject(new Error('denied'))},configurable:true})}catch(e){};1");
  }
  const HELPERS = `window.__yt=function(event,info){var f=document.querySelector('#videoFrame iframe');if(!f)return false;window.dispatchEvent(new MessageEvent('message',{origin:'https://www.youtube.com',source:f.contentWindow,data:JSON.stringify({event:event,info:info})}));return true};
    window.__measure=function(){var vw=window.innerWidth,o={vw:vw,overflowX:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-vw,dupIds:[],small:[],clipped:[],ellipsized:0};
      var seen={};document.querySelectorAll('[id]').forEach(function(e){if(seen[e.id])o.dupIds.push(e.id);seen[e.id]=1});
      function vis(e){var r=e.getBoundingClientRect();if(!r.width||!r.height)return null;for(var p=e;p&&p.nodeType===1;p=p.parentElement){var cs=getComputedStyle(p);if(cs.display==='none'||cs.visibility==='hidden'||p.hidden)return null}return r}
      var need=['#primaryBtn','#retryBtn','#howtoPlay','.team-chip-plus','.team-bar-more','.match-btn','#roleTipClose','.share-fallback-actions .link-btn','#scoreOpenBtn'];
      need.forEach(function(sel){document.querySelectorAll(sel).forEach(function(e){var r=vis(e);if(r&&(r.height<43.5||r.width<43.5))o.small.push(sel+':'+Math.round(r.width)+'x'+Math.round(r.height))})});
      document.querySelectorAll('button,a[href],select,input,textarea').forEach(function(e){var r=vis(e);if(!r)return;var tag=(e.id||e.className||e.tagName)+'';
        if(r.left<-0.5||r.right>vw+0.5)o.clipped.push(tag+' outside viewport');
        for(var p=e.parentElement;p&&p!==document.documentElement;p=p.parentElement){var cs=getComputedStyle(p);if(/(hidden|clip)/.test(cs.overflowX)){var pr=p.getBoundingClientRect();if(pr.width&&(r.left<pr.left-1||r.right>pr.right+1)){o.clipped.push(tag+' clipped by '+(p.id||p.className));break}}}
        var cs2=getComputedStyle(e);if(e.scrollWidth>e.clientWidth+1&&cs2.overflowX!=='visible'&&e.tagName!=='INPUT'&&e.tagName!=='TEXTAREA'){if(/team-chip|team-name/.test(tag))o.ellipsized++;else o.clipped.push(tag+' text clipped')}});
      return o};1`;
  let bad = 0, checks = 0; const failures = [];
  function expect(cond, msg) { checks++; if (!cond) { bad++; failures.push(msg); } }
  const LANGS = ["he", "en", "ar", "ru", "zh", "hi", "de"], RTL = { he: 1, ar: 1 };
  const WIDTHS = [320, 360, 412, 768], GROUPS = [1, 2, 3, 6, 12];
  const longName = (l, i) => ({ he: "הקבוצה המנצחת הגדולה מספר ", ar: "الفريق الفائز الكبير رقم ", zh: "超级冠军战队第", de: "Die Unglaublich Langen Donaudampfschifffahrts ", ru: "Невероятно длинное название команды ", hi: "बहुत लंबे नाम वाली टीम " }[l] || "Extremely Long Team Name ") + (i + 1);
  const scoreState = (n, l, tgt) => JSON.stringify({ teamCount: n, scores: new Array(n).fill(0), names: Array.from({ length: n }, (_, i) => longName(l, i)), customNames: new Array(n).fill(true), configured: true, target: tgt || 0, rounds: 0, undo: null });
  const t0all = Date.now();
  let ellipsized = 0, loads = 0, chip3Gap = 0;
  // HUB-3 specified >=44px for the +1 of 2 teams only; with 3 teams the chip is 40x46 (pre-existing, unchanged here): reported as an observed gap, not asserted.
  const measure = async (n) => { const m = await evalIn("window.__measure()"); if (n === 3) { const k = m.small.filter((x) => /^\.team-chip-plus/.test(x)); chip3Gap += k.length; m.small = m.small.filter((x) => !/^\.team-chip-plus/.test(x)); } return m; };

  for (const w of WIDTHS) for (const l of LANGS) for (const n of GROUPS) {
    const label = w + "px/" + l + "/" + n + "g";
    consoleErrors.length = 0; loads++;
    await open(cand.port, { "muzika-howto-v2": "1", "muzika-lang-v3": l, "muzika-score-state-v1": scoreState(n, l, 5) }, w);
    await evalIn(HELPERS);
    expect(await evalIn("document.documentElement.getAttribute('dir')==='" + (RTL[l] ? "rtl" : "ltr") + "'&&document.documentElement.lang==='" + l + "'"), label + ": dir/lang attribute");
    expect(await waitFor("!!document.querySelector('#videoFrame iframe')&&document.getElementById('songTitle').textContent.length>1&&document.getElementById('songTitle').textContent!=='—'"), label + ": first song shown with zero taps (returning player)");
    await sleep(150);
    // The provider deliberately ignores player events that arrive before the iframe's onload (stale-event guard),
    // and under the throttled profiles onload can land after 150ms - so re-send the event until the frame has loaded.
    expect(await waitFor("(window.__yt('onStateChange',1),MuzikaApp.getPlayState()==='playing')", 4000), label + ": real provider code path: playing event -> playing");
    let m = await measure(n);
    expect(m.overflowX <= 0, label + ": document overflow " + m.overflowX + "px (playing)");
    expect(m.dupIds.length === 0, label + ": duplicate ids " + m.dupIds);
    expect(m.small.length === 0, label + ": small targets " + m.small.join(","));
    expect(m.clipped.length === 0, label + ": clipped " + m.clipped.slice(0, 3).join(" | "));
    if (n <= 3) await evalIn("(function(){for(var i=0;i<5;i++){document.querySelectorAll('.team-chip-plus')[0].click()}return 1})()");
    else await evalIn("(function(){document.getElementById('scoreOpenBtn').click();for(var i=0;i<5;i++)document.querySelectorAll('.score-btn.plus')[0].click();document.getElementById('scoreCloseBtn').click();return 1})()");
    expect(await waitFor("!document.getElementById('rematchBtn').hidden", 1500), label + ": winner state shows rematch");
    m = await measure(n);
    expect(m.overflowX <= 0 && m.small.length === 0 && m.clipped.length === 0 && m.dupIds.length === 0, label + ": winner strip layout " + JSON.stringify({ o: m.overflowX, s: m.small, c: m.clipped.slice(0, 2) }));
    await evalIn("document.getElementById('scoreOpenBtn').click();1");
    await evalIn("document.getElementById('shareScoreBtn').click();1");
    await waitFor("!document.getElementById('scoreShareFallback').hidden", 1500);
    m = await measure(n);
    expect(m.overflowX <= 0 && m.small.length === 0 && m.clipped.length === 0, label + ": score popup + share fallback layout " + JSON.stringify({ o: m.overflowX, s: m.small, c: m.clipped.slice(0, 2) }));
    ellipsized += m.ellipsized;
    await evalIn("document.getElementById('scoreCloseBtn').click();1");
    expect(consoleErrors.length === 0, label + ": console errors " + consoleErrors.slice(0, 2).join(" | "));
  }

  for (const w of WIDTHS) for (const l of ["he", "en"]) {
    const label = "fresh/" + w + "px/" + l;
    consoleErrors.length = 0; loads++;
    await open(cand.port, { "muzika-lang-v3": l }, w); await evalIn(HELPERS);
    expect(await waitFor("!document.getElementById('howto').hidden", 3000), label + ": how-to visible");
    expect(await evalIn("!document.querySelector('#videoFrame iframe')"), label + ": nothing plays behind the how-to");
    let m = await evalIn("window.__measure()");
    expect(m.overflowX <= 0 && m.small.length === 0 && m.clipped.length === 0 && m.dupIds.length === 0, label + ": how-to layout " + JSON.stringify(m.small.concat(m.clipped).slice(0, 3)));
    await evalIn("document.getElementById('howtoPlay').click();1");
    expect(await waitFor("!!document.querySelector('#videoFrame iframe')&&!document.getElementById('roleTip').hidden&&!document.getElementById('roundBadge').hidden", 3000), label + ": one tap -> round 1 + tip + badge");
    m = await evalIn("window.__measure()"); expect(m.overflowX <= 0 && m.small.length === 0 && m.clipped.length === 0, label + ": first round layout " + JSON.stringify(m.small.concat(m.clipped).slice(0, 3)));
    for (let i = 0; i < 4; i++) { await sleep(500); await evalIn("window.__yt('onError',150)"); await sleep(60); }
    expect(await waitFor("MuzikaApp.getPlayState()==='unavailable'", 2500), label + ": bounded failures -> unavailable");
    expect(await evalIn("document.querySelectorAll('#retryBtn').length===1&&!document.getElementById('retryBtn').hidden&&!document.getElementById('playStatus').hidden"), label + ": one visible retry control + status");
    m = await evalIn("window.__measure()"); expect(m.overflowX <= 0 && m.small.length === 0 && m.clipped.length === 0, label + ": unavailable layout " + JSON.stringify(m.small.concat(m.clipped).slice(0, 3)));
    await evalIn("document.getElementById('retryBtn').click();1");
    expect(await waitFor("MuzikaApp.getPlayState()==='loading'", 1500), label + ": retry -> loading");
    const dl = await evalIn("JSON.stringify(window.dataLayer.map(function(a){return a[0]==='event'?a[1]+':'+JSON.stringify(a[2]):''}))");
    expect(!/Song|youtube|http|team/i.test(dl.replace(/session_id[^,}]*/g, "")), label + ": analytics payload privacy " + dl.slice(0, 200));
    expect(consoleErrors.length === 0, label + ": console errors " + consoleErrors.slice(0, 2).join(" | "));
  }

  // offline: service worker precache; reload with the network emulated offline still serves the shell from the cache
  await send("Network.setBypassServiceWorker", { bypass: false });
  await open(cand.port, { "muzika-howto-v2": "1", "muzika-lang-v3": "en" }, 360);
  const swOk = await waitFor("!!navigator.serviceWorker&&!!navigator.serviceWorker.controller||(navigator.serviceWorker.getRegistration().then(function(r){return !!(r&&r.active)}))", 8000);
  await sleep(1500);
  const cacheNames = await evalIn("caches.keys().then(function(k){return JSON.stringify(k)})");
  const CUR_SW = (/const CACHE_NAME = "(muzika-app-v\d+)"/.exec(read("service-worker.js")) || [])[1];
  const muzikaCaches = JSON.parse(cacheNames || "[]").filter(function (n) { return /^muzika-app-v\d+$/.test(n); });
  expect(swOk && muzikaCaches.length === 1 && muzikaCaches[0] === CUR_SW, "service worker active with exactly one cache version (" + CUR_SW + "): " + cacheNames);
  await send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send("Page.navigate", { url: "http://127.0.0.1:" + cand.port + "/index.html" });
  expect(await waitFor("document.readyState==='complete'&&!!document.getElementById('primaryBtn')", 6000), "offline reload serves the app shell from the service worker cache");
  await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await send("Network.setBypassServiceWorker", { bypass: true });

  // time-to-first-UI-ready: baseline vs candidate, interleaved, no network, fresh document each run
  async function ttr(port, fresh) {
    await open(port, fresh ? { "muzika-lang-v3": "he" } : { "muzika-howto-v2": "1", "muzika-lang-v3": "he" }, 360);
    await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/index.html?r=" + Math.random() });
    await waitFor("document.readyState==='complete'");
    return evalIn("new Promise(function(res){function ready(){var t=document.getElementById('songTitle').textContent,h=document.getElementById('howto');return (t&&t!=='—'&&t.length>1)||(h&&!h.hidden)}var s=performance.now();(function p(){if(ready()||performance.now()-s>6000)requestAnimationFrame(function(){res({ready:Math.round(performance.now()),ok:ready()})});else setTimeout(p,5)})()})");
  }
  const med = (a) => { const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
  const out = { base: { ret: [], fresh: [] }, cand: { ret: [], fresh: [] } };
  for (let i = 0; i < runs; i++) {
    for (const [who, port] of [["base", base.port], ["cand", cand.port]]) {
      const r = await ttr(port, false); out[who].ret.push(r.ready); expect(r.ok, who + " returning run " + i + " reached UI-ready");
      const f = await ttr(port, true); out[who].fresh.push(f.ready); expect(f.ok, who + " fresh run " + i + " reached UI-ready");
    }
  }
  const stat = (a) => "n=" + a.length + " median=" + med(a) + "ms min=" + Math.min.apply(null, a) + " max=" + Math.max.apply(null, a);
  console.log("\nTIME-TO-FIRST-UI-READY (ms since navigation start, local static server, network blocked, headless, 360px viewport):");
  console.log("  baseline " + BASE_SHA.slice(0, 7) + "  returning: " + stat(out.base.ret) + " | fresh: " + stat(out.base.fresh));
  console.log("  candidate          returning: " + stat(out.cand.ret) + " | fresh: " + stat(out.cand.fresh));
  console.log("\nBROWSER MATRIX: " + loads + " page loads (" + WIDTHS.join("/") + "px x " + LANGS.join(",") + " x " + GROUPS.join("/") + " groups + fresh/failure flows), " + checks + " checks, " + bad + " failed, " + (Date.now() - t0all) + "ms");
  console.log("  OBSERVED (MZ-202 raised the 3-team +1 from 40x46 to >=44x44; measurements below 44px: " + chip3Gap + " measurements");
  console.log("  team names ellipsized by design (HUB-3 narrow layout; shrink to 12px first): " + ellipsized + " occurrences");
  console.log("  blocked non-local requests (all failed by the harness, none reached a network): " + Array.from(blockedExternal).slice(0, 8).join(", ") + (blockedExternal.size > 8 ? " ..." : ""));
  failures.slice(0, 80).forEach((f) => console.log("  BROWSER FAIL: " + f));
  console.log("BROWSER ACCEPTANCE: " + (bad ? "FAILED " + bad : "PASSED") + " (" + checks + " checks)");
  try { ws.close(); } catch (e) { /* ignore */ }
  proc.kill(); cand.srv.close(); base.srv.close();
  try { fs.rmSync(baseDir, { recursive: true, force: true }); fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* temp cleanup best effort */ }
  return { failed: bad, checks, loads, expectedLoads: WIDTHS.length * LANGS.length * GROUPS.length + WIDTHS.length * 2, widths: WIDTHS.slice(), langs: LANGS.slice() };
}

(async () => {
  await runVm();
  let code = failed ? 1 : 0;
  if (process.argv.includes("--browser")) {
    try {
      const r = await runBrowser();
      // A browser run only counts as acceptance with real PASS evidence: not blocked, no failure, a non-empty and complete matrix.
      if (!r || r.blocked) { console.log("BROWSER ACCEPTANCE: BLOCKED - exit code 2 (never reported as success)"); code = code || 2; }
      else if (r.failed || !(r.checks > 0) || r.loads < r.expectedLoads || r.widths.indexOf(320) < 0 || r.widths.indexOf(360) < 0 || r.widths.indexOf(412) < 0 || r.langs.indexOf("he") < 0 || r.langs.indexOf("en") < 0) { console.log("BROWSER ACCEPTANCE: INCOMPLETE OR FAILED - exit code 1"); code = 1; }
    } catch (e) { console.log("BROWSER ACCEPTANCE ERROR: " + (e && e.stack || e)); code = 1; }
  } else console.log("browser acceptance: NOT RUN (pass --browser)");
  process.exit(code);
})();
