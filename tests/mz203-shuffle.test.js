// MZ-203 - deterministic tests: playable-catalog eligibility, stable shuffle identity, non-mutating peek.
// Real musicProvider.js + shuffleEngine.js + app.js run in a vm sandbox with a fake DOM, virtual clock and
// simulated YouTube messages (MOCK playback - not live provider, not a real browser). No network, no writes.
// Usage: node tests/mz203-shuffle.test.js [--audit]   (--audit prints the read-only 15-locale catalog audit)
"use strict";
const vm = require("vm");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let passed = 0, failed = 0;
const results = [];
function check(name, fn) {
  try { fn(); passed++; results.push("ok: " + name); console.log("ok: " + name); }
  catch (e) { failed++; console.log("FAIL: " + name + "\n   " + (e && e.stack || e)); }
}
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "eq") + ": expected " + JSON.stringify(b) + " got " + JSON.stringify(a)); }
function ok(c, msg) { if (!c) throw new Error(msg || "assertion failed"); }

const sid = (i, p) => (p || "v") + String(i).padStart(11 - (p || "v").length, "0"); // always 11 chars
function mk(n, p) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ title: "T" + (p || "v") + i, artist: "A" + (p || "v") + i, year: 1960 + (i % 60), youtubeId: sid(i, p) });
  return out;
}
const clone = (l) => JSON.parse(JSON.stringify(l));
function seeded(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// ---- unit loaders (pure modules) ----------------------------------------------
function loadMods(rand) {
  const win = { MuzikaRandom: rand };
  const ctx = { window: win, document: { head: { appendChild() {} }, createElement: () => ({}) }, Image: function () {}, console, Set, Math, JSON, encodeURIComponent, setTimeout, clearTimeout };
  win.window = win; vm.createContext(ctx);
  ["musicProvider.js", "shuffleEngine.js"].forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f }));
  return { P: win.MuzikaMusicProvider, E: win.MuzikaShuffleEngine };
}
function engine(seed) { const m = loadMods(seeded(seed || 1)); return m.E.create(); }

// ---- fake DOM -------------------------------------------------------------
function makeEl(id) {
  const listeners = {};
  const el = {
    id, hidden: false, textContent: "", title: "", href: "", value: "all",
    attrs: {}, children: [], offsetWidth: 0, style: {},
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, f) { f ? this._s.add(c) : this._s.delete(c); } },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    appendChild(c) { this.children.push(c); return c; },
    click() { (listeners.click || []).slice().forEach((f) => f({})); },
    _fire(t) { (listeners[t] || []).slice().forEach((f) => f({})); }
  };
  let html = "";
  Object.defineProperty(el, "innerHTML", { get() { return html; }, set(v) { html = v; el.children = []; } });
  return el;
}

function boot(opts) {
  opts = opts || {};
  const src = opts.srcDir || ROOT;
  // virtual clock
  let now = 0, seq = 0;
  const timers = new Map();
  const clock = {
    setTimeout(fn, ms) { const id = ++seq; timers.set(id, { at: now + (ms || 0), fn }); return id; },
    clearTimeout(id) { timers.delete(id); },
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
    pending() { return timers.size; },
    now() { return now; }
  };
  const handlers = {}; const preloads = [];
  const els = {};
  ["songTitle", "songArtist", "songYear", "videoFrame", "revealState", "primaryBtn", "primaryIcon", "primaryLabel",
    "ytLink", "hideSongBtn", "newBtn", "playStatus", "retryBtn", "decadeSelect", "appShell", "howto", "howtoPlay"].forEach((i) => { els[i] = makeEl(i); });
  els.decadeSelect.options = opts.decadeOptions || []; els.decadeSelect.selectedIndex = 0;
  els.playStatus.hidden = true; els.retryBtn.hidden = true;
  els.howto.hidden = true; // skip onboarding
  const trackInfo = makeEl("trackInfo");
  const body = makeEl("body");
  const tracked = [];
  let armed = false;
  const storage = Object.assign(opts.fresh ? {} : { "muzika-howto-v2": "1" }, opts.storage || {}); // returning player: onboarding (MZ-101) is not shown and does not hold playback
  const win = {
    navigator: { onLine: opts.online !== false },
    addEventListener(t, f) { (handlers[t] = handlers[t] || []).push(f); },
    dispatchEvent(e) { (handlers[e.type] || []).slice().forEach((f) => f(e)); return true; },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    // Integrated analytics interface (MZ-106): one "playing" per armed selection becomes song_started.
    MuzikaAnalytics: {
      track(n, p) { tracked.push({ n, p }); }, songAdvanced() {},
      songSelected() { armed = true; }, songFailed() { armed = false; }, answerDisplayed() {},
      providerPlaying() { if (armed) { armed = false; tracked.push({ n: "song_started" }); } }
    },
    MuzikaLang: { t: (k) => k, get: () => "he" },
    MuzikaRandom: opts.noRandom ? undefined : (function () { let s = opts.seed || 12345; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })(),
    visualViewport: null
  };
  const iframes = []; // every iframe ever created
  const document = {
    body,
    head: makeEl("head"),
    getElementById: (id) => els[id] || null,
    querySelector: (sel) => (sel === ".track-info" ? trackInfo : null),
    createElement(tag) {
      const e = makeEl(tag);
      if (tag === "iframe") {
        e.contentWindow = { postMessage() {} };
        iframes.push(e);
      }
      return e;
    }
  };
  const ctx = {
    window: win, document, navigator: win.navigator, console,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    Image: function () { const o = {}; Object.defineProperty(o, "src", { set(v) { preloads.push(v); } }); return o; }, localStorage: { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    Date, Math, JSON, Set, encodeURIComponent
  };
  win.window = win; win.document = document;
  ctx.window.localStorage = ctx.localStorage;
  vm.createContext(ctx);
  ["musicProvider.js", "shuffleEngine.js", "app.js"].forEach((f) => vm.runInContext(fs.readFileSync(path.join(src, f), "utf8"), ctx, { filename: f }));

  clock.advance(500); // flush app.js load-time fit timer so pending() counts only playback timers
  const env = {
    preloads,
    win, els, clock, tracked, iframes, body, app: win.MuzikaApp, storage,
    liveIframes() { return els.videoFrame.children.filter((c) => c.tagName !== "x").length; },
    state() { return win.MuzikaApp.getPlayState ? win.MuzikaApp.getPlayState() : null; },
    title() { return els.songTitle.textContent; },
    artist() { return els.songArtist.textContent; },
    last() { return iframes[iframes.length - 1]; },
    load(frame) { (frame || env.last())._fire("load"); },
    yt(evt, info) {
      const cur = iframes[iframes.length - 1]; // real browsers always set evt.source to the posting window
      (handlers.message || []).slice().forEach((f) => f({ origin: "https://www.youtube.com", source: cur && cur.contentWindow, data: JSON.stringify({ event: evt, info }) }));
    },
    playing() { env.yt("onStateChange", 1); },
    error(code) { env.yt("onError", code); },
    setOnline(v) { win.navigator.onLine = v; (handlers[v ? "online" : "offline"] || []).slice().forEach((f) => f({ type: v ? "online" : "offline" })); },
    next() { els.primaryBtn.click(); clock.advance(600); },
    startedCount() { return tracked.filter((t) => t.n === "song_started").length; },
    boot(songs) { win.MuzikaApp.init(songs); }
  };
  return env;
}


const M = loadMods(seeded(7));
const P = M.P, E = M.E;
const iframeId = (e) => { const m = /embed\/([^?]+)/.exec(e.last().src || ""); return m ? decodeURIComponent(m[1]) : null; };

// =============== A. eligibility contract (pure) ===============
check("A1 null/undefined/array/string/number entries are malformed and ignored", () => {
  [null, undefined, [], "x", 5, true].forEach((v) => { const r = P.eligibility(v); eq(r.ok, false); eq(r.reason, "malformed"); });
});
check("A2 missing or blank title/artist => missing-text", () => {
  [{ artist: "a", youtubeId: sid(1) }, { title: "t", youtubeId: sid(1) }, { title: " ", artist: "a", youtubeId: sid(1) }, { title: 3, artist: "a", youtubeId: sid(1) }]
    .forEach((s) => eq(P.eligibility(s).reason, "missing-text"));
});
check("A3 disabled by status or enabled:false => disabled", () => {
  eq(P.eligibility({ title: "t", artist: "a", youtubeId: sid(1), status: "disabled" }).reason, "disabled");
  eq(P.eligibility({ title: "t", artist: "a", youtubeId: sid(1), enabled: false }).reason, "disabled");
});
check("A4 no id / empty id / no_match status without id => no-id", () => {
  eq(P.eligibility({ title: "t", artist: "a" }).reason, "no-id");
  eq(P.eligibility({ title: "t", artist: "a", youtubeId: "" }).reason, "no-id");
  eq(P.eligibility({ title: "t", artist: "a", status: "no_match" }).reason, "no-id");
});
check("A5 unsupported ids (spaces, slash, url, non-string, >64 chars) => bad-id", () => {
  ["ab cdefghij", "a/b/c/d/e/f", "https://x.y/z", 12345678901, {}, "x".repeat(65), "<script>"]
    .forEach((id) => eq(P.eligibility({ title: "t", artist: "a", youtubeId: id }).reason, "bad-id"));
});
check("A6 11-char id is canonical; other safe lengths stay eligible but canonical=false (unknown)", () => {
  const a = P.eligibility({ title: "t", artist: "a", youtubeId: "dQw4w9WgXcQ" });
  eq([a.ok, a.canonical, a.id], [true, true, "dQw4w9WgXcQ"]);
  const b = P.eligibility({ title: "t", artist: "a", youtubeId: "short1" });
  eq([b.ok, b.canonical], [true, false]);
});
check("A7 providerTrackId takes precedence (same convention as the provider); invalid one is not rescued", () => {
  eq(P.eligibility({ title: "t", artist: "a", providerTrackId: "AAAAAAAAAAA", youtubeId: "BBBBBBBBBBB" }).id, "AAAAAAAAAAA");
  eq(P.eligibility({ title: "t", artist: "a", providerTrackId: "bad id!", youtubeId: "BBBBBBBBBBB" }).reason, "bad-id");
});
check("A8 contract is pure: no input mutation, same answer twice, isEligible agrees", () => {
  const s = Object.freeze({ title: "t", artist: "a", youtubeId: sid(2) });
  eq(P.eligibility(s), P.eligibility(s)); eq(P.isEligible(s), true); eq(P.isEligible({}), false);
});
check("A9 id comparison is case-sensitive (YouTube ids are): two ids differing in case are different recordings", () => {
  const a = { title: "t", artist: "a", youtubeId: "AAAAAAAAAAa" }, b = { title: "t", artist: "a", youtubeId: "AAAAAAAAAAA" };
  ok(E.keyOf(a) !== E.keyOf(b));
});

// =============== B. engine ===============
check("B1 empty / null / non-array / all-null pool => null", () => {
  const e = engine(); eq(e.pick([]), null); eq(e.pick(null), null); eq(e.pick(undefined), null); eq(e.pick([null, undefined]), null);
});
check("B2 single-track pool returns it every time (no crash, no endless retry)", () => {
  const e = engine(); const p = mk(1); for (let i = 0; i < 5; i++) { const s = e.pick(p); ok(s === p[0]); e.commit(s); }
});
check("B3 pick is a non-mutating peek: 100 peeks leave history/played untouched and return the same song", () => {
  const e = engine(3); const p = mk(10); const first = e.pick(p);
  for (let i = 0; i < 100; i++) ok(e.pick(p) === first);
  eq(e.size(), { history: 0, played: 0 });
});
check("B4 repeated peeks on an identical pool consume no randomness (challenge sequence unaffected by preload)", () => {
  let calls = 0; const r = seeded(9); const m = loadMods(() => { calls++; return r(); }); const e = m.E.create(); const p = mk(20);
  e.pick(p); const c1 = calls; for (let i = 0; i < 20; i++) e.pick(p); eq(calls, c1);
});
check("B5 no repeat inside a cycle: 25 picks of a 25-song pool are all distinct", () => {
  const e = engine(5); const p = mk(25); const seen = new Set();
  for (let i = 0; i < 25; i++) { const s = e.pick(p); ok(!seen.has(s.youtubeId), "repeat " + s.youtubeId); seen.add(s.youtubeId); e.commit(s); }
  eq(seen.size, 25);
});
check("B6 exhausted cycle: next pick is not the last song, played resets only on commit", () => {
  const e = engine(6); const p = mk(6); let last;
  for (let i = 0; i < 6; i++) { last = e.pick(p); e.commit(last); }
  eq(e.size().played, 6);
  const nxt = e.pick(p); ok(nxt !== last, "immediate repeat at cycle boundary");
  eq(e.size().played, 6, "peek must not reset played");
  e.commit(nxt); eq(e.size().played, 1);
});
check("B7 no immediate repeat when an alternative exists (pools 2..8, 300 picks each)", () => {
  for (let n = 2; n <= 8; n++) {
    const e = engine(n); const p = mk(n); let prev = null;
    for (let i = 0; i < 300; i++) { const s = e.pick(p); ok(s.youtubeId !== prev, "repeat n=" + n + " i=" + i); prev = s.youtubeId; e.commit(s); }
  }
});
check("B8 identity survives a reload: commit original objects, pick from deep-cloned pool excludes them", () => {
  const e = engine(8); const p = mk(5); const played = [];
  for (let i = 0; i < 4; i++) { const s = e.pick(p); played.push(s.youtubeId); e.commit(s); }
  const q = clone(p); const s = e.pick(q); ok(played.indexOf(s.youtubeId) === -1, "replayed " + s.youtubeId);
});
check("B9 same artist + title but different recording ids are distinct (legit covers are not merged)", () => {
  const e = engine(1); const a = { title: "Hallelujah", artist: "Cover Band", youtubeId: sid(1, "c") }, b = { title: "Hallelujah", artist: "Cover Band", youtubeId: sid(2, "c") };
  ok(E.keyOf(a) !== E.keyOf(b)); e.commit(e.pick([a, b])); const s2 = e.pick([a, b]); e.commit(s2);
  eq(e.size().played, 2);
});
check("B10 equivalent objects with the same id are one identity", () => {
  ok(E.keyOf({ title: "x", artist: "y", youtubeId: sid(1) }) === E.keyOf({ title: "x2", artist: "y2", youtubeId: sid(1) }));
});
check("B11 keyOf falls back to artist|title when there is no id; null => empty key", () => {
  eq(E.keyOf({ title: "T", artist: "A" }), "at:A|T"); eq(E.keyOf(null), "");
});
check("B12 history and played are bounded (1500 commits over a rotating pool)", () => {
  const e = engine(2); const p = mk(40); for (let i = 0; i < 1500; i++) e.commit(e.pick(p));
  const z = e.size(); ok(z.history <= 50, "history " + z.history); ok(z.played <= 40, "played " + z.played);
});
check("B13 played is capped even across many distinct pools (5200 distinct commits)", () => {
  const e = engine(2); for (let i = 0; i < 5200; i++) e.commit({ title: "t" + i, artist: "a" + i, youtubeId: "x" + i });
  ok(e.size().played <= 5000 && e.size().history <= 50, JSON.stringify(e.size()));
});
check("B14 filter transition: finish pool A, switch to disjoint pool B => B song, back to A => no immediate repeat", () => {
  const e = engine(4); const A = mk(4, "a"), B = mk(4, "b");
  for (let i = 0; i < 4; i++) e.commit(e.pick(A));
  const b = e.pick(B); ok(/^b/.test(b.youtubeId)); e.commit(b);
  const a = e.pick(A); ok(a.youtubeId !== b.youtubeId); e.commit(a);
});
check("B15 filter narrowing/widening keeps exclusion: songs already played in the subset are not replayed in the wide pool", () => {
  const e = engine(11); const p = mk(10); const sub = p.slice(0, 5); const playedIds = [];
  for (let i = 0; i < 3; i++) { const s = e.pick(sub); playedIds.push(s.youtubeId); e.commit(s); }
  for (let i = 0; i < 2; i++) { const s = e.pick(p); ok(playedIds.indexOf(s.youtubeId) === -1); playedIds.push(s.youtubeId); e.commit(s); }
});
check("B16 seeded identical pool => identical 30-song sequence; another seed differs", () => {
  const run = (seed) => { const e = engine(seed); const p = mk(40); const o = []; for (let i = 0; i < 30; i++) { const s = e.pick(p); o.push(s.youtubeId); e.commit(s); } return o.join(); };
  eq(run(42), run(42)); ok(run(42) !== run(43));
});
check("B17 peek interleaved with commits yields the same sequence as commits alone (preload cannot change the order)", () => {
  const seq = (peeks) => { const e = engine(77); const p = mk(30); const o = []; for (let i = 0; i < 20; i++) { for (let k = 0; k < peeks; k++) e.pick(p); const s = e.pick(p); o.push(s.youtubeId); e.commit(s); } return o.join(); };
  eq(seq(0), seq(3));
});
check("B18 reset clears history, played and the peek cache", () => {
  const e = engine(1); const p = mk(5); e.commit(e.pick(p)); e.reset(); eq(e.size(), { history: 0, played: 0 });
});
check("B19 commit(null/undefined) is a no-op", () => {
  const e = engine(1); e.commit(null); e.commit(undefined); eq(e.size(), { history: 0, played: 0 });
});
check("B20 malformed entries inside the pool are skipped by pick (no throw)", () => {
  const e = engine(1); const p = [null, mk(1)[0], undefined]; ok(e.pick(p) === p[1]);
});
check("B21 all-same-artist pool still picks (soft rules degrade gracefully)", () => {
  const e = engine(1); const p = mk(6).map((s) => Object.assign(s, { artist: "Same", year: 1990 })); for (let i = 0; i < 6; i++) { const s = e.pick(p); ok(s); e.commit(s); }
});
check("B22 two-song pool alternates strictly", () => {
  const e = engine(1); const p = mk(2); let prev = null; for (let i = 0; i < 10; i++) { const s = e.pick(p); ok(s !== prev); prev = s; e.commit(s); }
});
check("B23 peek result changes after a commit (cache invalidated), and stays inside the pool", () => {
  const e = engine(1); const p = mk(8); const a = e.pick(p); e.commit(a); const b = e.pick(p); ok(a !== b && p.indexOf(b) !== -1);
});
check("B24 committing an already-played key starts a fresh cycle", () => {
  const e = engine(1); const p = mk(3); p.forEach((s) => e.commit(s)); eq(e.size().played, 3); e.commit(p[0]); eq(e.size().played, 1);
});

// =============== C. app-level mock playback flows (MOCK - not live) ===============
function startable(songs, o) { const e = boot(o); e.boot(songs); return e; }
function advance(e, n) { const seen = []; for (let i = 0; i < n; i++) { seen.push(iframeId(e)); e.load(); e.playing(); e.next(); } return seen; }

check("C1 malformed/null/disabled/id-less/bad-id entries are never played; eligible ones are", () => {
  const good = mk(8); const junk = [null, undefined, 7, [], { title: "x" }, { title: "d", artist: "d", youtubeId: sid(1, "d"), status: "disabled" },
    { title: "n", artist: "n" }, { title: "b", artist: "b", youtubeId: "no good id" }, { title: "e", artist: "e", youtubeId: sid(2, "e"), enabled: false }];
  const e = startable(junk.concat(good)); const ids = advance(e, 40);
  ids.forEach((id) => ok(good.some((g) => g.youtubeId === id), "ineligible id played: " + id));
});
check("C2 duplicate recording ids in one pool collapse to a single entry (each id once per cycle)", () => {
  const base = mk(6); const dup = base.concat(base.map((s) => ({ title: s.title + " (dup)", artist: s.artist, youtubeId: s.youtubeId })));
  const e = startable(dup); const ids = advance(e, 6); eq(new Set(ids).size, 6);
});
check("C3 same artist, distinct covers (different ids) are all kept and playable", () => {
  const covers = [1, 2, 3, 4, 5, 6].map((i) => ({ title: "Same Song", artist: "Same Artist", year: 2000 + i, youtubeId: sid(i, "k") }));
  const e = startable(covers); const ids = advance(e, 6); eq(new Set(ids).size, 6);
});
check("C4 preload is a pure peek: the previewed id is exactly what starts next", () => {
  const e = startable(mk(12)); const lastPre = e.preloads[e.preloads.length - 1];
  e.load(); e.playing(); e.next(); ok(lastPre.indexOf(iframeId(e)) !== -1, "preloaded " + lastPre + " but played " + iframeId(e));
});
check("C5 no immediate repeat across 80 nexts (pool of 5, many exhausted cycles)", () => {
  const e = startable(mk(5)); const ids = advance(e, 80); for (let i = 1; i < ids.length; i++) ok(ids[i] !== ids[i - 1], "repeat at " + i);
});
check("C6 failed-skip is bounded (3 auto-skips) then 'unavailable': no timers, no failed track re-served", () => {
  const e = startable(mk(20)); const tried = [iframeId(e)];
  for (let i = 0; i < 30; i++) { e.load(); e.error(150); if (e.iframes.length > tried.length) tried.push(iframeId(e)); }
  eq(e.state(), "unavailable"); eq(e.iframes.length, 4); eq(new Set(tried).size, tried.length); eq(e.clock.pending(), 0);
});
check("C7 failed skip with a single eligible track => unavailable immediately, no loop", () => {
  const e = startable(mk(1)); e.load(); e.error(150); eq(e.state(), "unavailable"); eq(e.iframes.length, 1);
});
check("C8 decade filter: plays stay inside the chosen decade; exhausted cycles do not repeat immediately", () => {
  const e = startable(mk(60), { decadeOptions: [{ value: "all" }, { value: "1990" }] });
  e.els.decadeSelect.value = "1990"; e.els.decadeSelect._fire("change");
  const ids = advance(e, 25); ids.forEach((id) => { const s = mk(60).find((x) => x.youtubeId === id); ok(s.year >= 1990 && s.year < 2000, "year " + s.year); });
  for (let i = 1; i < ids.length; i++) ok(ids[i] !== ids[i - 1]);
});
check("C9 language switch to a pack without the selected decade: NOT silently widened; clear empty state", () => {
  const e = startable(mk(60), { decadeOptions: [{ value: "all" }, { value: "1990" }] });
  e.els.decadeSelect.value = "1990"; e.els.decadeSelect._fire("change");
  const only2020 = mk(10).map((s) => Object.assign(s, { year: 2020 }));
  e.app.reload(only2020);
  eq(e.els.decadeSelect.value, "1990"); eq(e.state(), "empty"); eq(e.title(), "decadeNoSongs"); eq(e.artist(), "decadeNoSongsHint");
  eq(e.liveIframes(), 0);
  e.els.decadeSelect.value = "all"; e.els.decadeSelect._fire("change"); eq(e.state(), "loading");
});
check("C10 reload with a deep-cloned equivalent catalog keeps playing with one iframe", () => {
  const p = mk(10); const e = startable(p); e.load(); e.playing(); e.app.reload(clone(p)); eq(e.state(), "loading"); eq(e.liveIframes(), 1);
});
check("C11 hidden songs (local exclusion) never appear in 60 nexts", () => {
  const p = mk(12); const hidden = p.slice(0, 4).map((s) => s.artist + "|" + s.title);
  const e = startable(p, { storage: { "muzika-hidden-v1": JSON.stringify(hidden) } }); const ids = advance(e, 60);
  ids.forEach((id) => ok(p.slice(4).some((s) => s.youtubeId === id), "hidden played " + id));
});
check("C12 recent exclusion preserved: skipped while the fresh pool is >=5, ignored below that", () => {
  const p = mk(12); const rec = p.slice(0, 5).map((s) => s.artist + "|" + s.title);
  let e = startable(p, { storage: { "muzika-recent-v1": JSON.stringify(rec) } });
  advance(e, 3).forEach((id) => ok(p.slice(5).some((s) => s.youtubeId === id)));
  const p2 = mk(6); const rec2 = p2.slice(0, 3).map((s) => s.artist + "|" + s.title);
  e = startable(p2, { storage: { "muzika-recent-v1": JSON.stringify(rec2) } }); ok(iframeId(e));
});
check("C13 rolling 15-year 'new' mode: only recent years; <2 eligible => localized empty state; turning it off recovers", () => {
  const y = new Date().getFullYear(); const p = mk(10).map((s, i) => Object.assign(s, { year: i < 6 ? y - 3 : 1980 }));
  const e = startable(p); e.els.newBtn.click();
  advance(e, 12).forEach((id) => ok(p.slice(0, 6).some((s) => s.youtubeId === id)));
  const few = mk(10).map((s, i) => Object.assign(s, { year: i === 0 ? y : 1980 })); e.app.reload(few);
  eq(e.state(), "empty"); eq(e.title(), "newNoSongs"); e.els.newBtn.click(); eq(e.state(), "loading");
});
check("C14 zero eligible entries => 'noSongs' empty state, no iframe; the button does not throw or loop", () => {
  const e = startable([null, { title: "a", artist: "b" }, { title: "c", artist: "d", youtubeId: "bad id", status: "disabled" }]);
  eq(e.state(), "empty"); eq(e.title(), "noSongs"); eq(e.iframes.length, 0); e.els.primaryBtn.click(); e.clock.advance(600); eq(e.iframes.length, 0);
});
check("C15 challenge determinism: same seed + same pool => same app sequence; different seed differs", () => {
  const run = (seed) => { const e = startable(mk(30), { seed }); return advance(e, 15).join(); };
  eq(run(99), run(99)); ok(run(99) !== run(100));
});
check("C16 a failed track is not re-served within its skip streak", () => {
  const e = startable(mk(8)); const first = iframeId(e); e.load(); e.error(150); ok(iframeId(e) !== first);
});

// =============== D. static + hygiene ===============
check("D1 i18n: decadeNoSongs/decadeNoSongsHint exist in all 15 locales and are translated", () => {
  const src = fs.readFileSync(path.join(ROOT, "i18n.js"), "utf8");
  const found = {};
  const re = /(\w+): \{[^]*?decadeNoSongs: "([^"]+)", decadeNoSongsHint: "([^"]+)"/g; let m;
  const blocks = src.split(/\n(?=\s{4}\w{2}: \{)/);
  blocks.forEach((b) => { const l = /^\s*(\w{2}): \{/.exec(b); const a = /decadeNoSongs: "([^"]+)"/.exec(b); const h = /decadeNoSongsHint: "([^"]+)"/.exec(b); if (l && a && h) found[l[1]] = [a[1], h[1]]; });
  eq(Object.keys(found).length, 15);
  Object.keys(found).forEach((l) => { if (l !== "en") { ok(found[l][0] !== found.en[0] && found[l][1] !== found.en[1], l + " untranslated"); } });
});
check("D2 the changed runtime modules make no network/child_process calls", () => {
  ["musicProvider.js", "shuffleEngine.js"].forEach((f) => { const s = fs.readFileSync(path.join(ROOT, f), "utf8"); ok(!/XMLHttpRequest|fetch\(|child_process/.test(s), f); });
});

// =============== E. read-only catalog audit (all 15 locales) ===============
function catalogAudit() {
  const A = require("./mz105-catalog-audit.js");
  const cat = A.loadCatalog(path.join(ROOT, "songs"));
  const KEYS = ["malformed", "missing-text", "disabled", "no-id", "bad-id", "dupId", "nonCanonical"];
  const rows = []; const tot = { total: 0, before: 0, after: 0 }; KEYS.forEach((k) => { tot[k] = 0; });
  A.EXPECTED_LOCALES.forEach((code) => {
    const list = (cat[code] && cat[code].songs) || []; const r = { code, total: list.length, before: 0, after: 0 }; KEYS.forEach((k) => { r[k] = 0; });
    const seen = new Set();
    list.forEach((s) => {
      if (s && s.youtubeId && s.status !== "disabled") r.before++; // lang.js onlyVerified (baseline candidate set)
      const e = P.eligibility(s);
      if (!e.ok) { r[e.reason]++; return; }
      if (seen.has(e.id)) { r.dupId++; return; }
      seen.add(e.id); r.after++; if (!e.canonical) r.nonCanonical++;
    });
    r.reconciled = r.total === r.after + r.malformed + r["missing-text"] + r.disabled + r["no-id"] + r["bad-id"] + r.dupId;
    ["total", "before", "after"].concat(KEYS).forEach((k) => { tot[k] += r[k]; }); rows.push(r);
  });
  tot.reconciled = rows.every((r) => r.reconciled);
  return { rows, tot, locales: Object.keys(cat).length };
}
check("E1 catalog audit: 15 locales read-only, every record reconciled to exactly one outcome, after <= before", () => {
  const a = catalogAudit(); eq(a.locales, 15); ok(a.tot.reconciled, "unreconciled"); ok(a.tot.after <= a.tot.before);
  if (process.argv.includes("--audit")) {
    console.log("\nAUDIT (OBSERVED local metadata only - NOT a live availability claim)");
    a.rows.concat([Object.assign({ code: "ALL" }, a.tot)]).forEach((r) => console.log(JSON.stringify(r)));
  }
});

console.log("\n" + (failed ? "FAILED " : "ALL PASSED ") + passed + "/" + (passed + failed));
process.exit(failed ? 1 : 0);
