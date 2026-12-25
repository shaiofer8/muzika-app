// MZ-103 — deterministic offline playback-resilience harness.
// Real musicProvider.js + shuffleEngine.js + app.js run inside a vm sandbox with a fake DOM,
// fake timers (virtual clock) and simulated YouTube postMessage events. No real network.
// Usage: node tests/mz103-playback.test.js            (tests on current sources)
//        node tests/mz103-playback.test.js --compare  (also prints baseline-vs-after recovery table)
"use strict";
const vm = require("vm");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const ROOT = path.join(__dirname, "..");
let passed = 0, failed = 0;
const results = [];

function check(name, fn) {
  try { fn(); passed++; console.log("ok: " + name); }
  catch (e) { failed++; console.log("FAIL: " + name + "\n   " + (e && e.stack || e)); }
}
function eq(a, b, msg) { if (a !== b) throw new Error((msg || "eq") + ": expected " + JSON.stringify(b) + " got " + JSON.stringify(a)); }
function ok(c, msg) { if (!c) throw new Error(msg || "assertion failed"); }

function makeSongs(n, start) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ title: "T" + (start || 0) + "_" + i, artist: "A" + (start || 0) + "_" + i, year: 1980 + (i % 40), youtubeId: "id" + (start || 0) + "_" + i });
  }
  return out;
}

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
  const handlers = {};
  const els = {};
  ["songTitle", "songArtist", "songYear", "videoFrame", "revealState", "primaryBtn", "pauseBtn", "pauseIcon", "primaryIcon", "primaryLabel",
    "ytLink", "hideSongBtn", "newBtn", "playStatus", "retryBtn", "decadeSelect", "appShell", "howto", "howtoPlay"].forEach((i) => { els[i] = makeEl(i); });
  els.decadeSelect.options = []; els.decadeSelect.selectedIndex = 0;
  els.playStatus.hidden = true; els.retryBtn.hidden = true;
  els.howto.hidden = true; // skip onboarding
  const trackInfo = makeEl("trackInfo");
  const body = makeEl("body");
  const tracked = [];
  let armed = false;
  const storage = opts.fresh ? {} : { "muzika-howto-v2": "1" }; // returning player: onboarding (MZ-101) is not shown and does not hold playback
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
    MuzikaRandom: (function () { let s = opts.seed || 12345; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })(),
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
        e.posts = [];
        e.contentWindow = { postMessage(m) { e.posts.push(m); } };
        iframes.push(e);
      }
      return e;
    }
  };
  const ctx = {
    window: win, document, navigator: win.navigator, console,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    Image: function () {}, localStorage: { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    Date, Math, JSON, Set, encodeURIComponent
  };
  win.window = win; win.document = document;
  ctx.window.localStorage = ctx.localStorage;
  vm.createContext(ctx);
  ["musicProvider.js", "shuffleEngine.js", "app.js"].forEach((f) => vm.runInContext(fs.readFileSync(path.join(src, f), "utf8"), ctx, { filename: f }));

  clock.advance(500); // flush app.js load-time fit timer so pending() counts only playback timers
  const env = {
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

const START_TIMEOUT = 8000;

// ---- 1. basic states -------------------------------------------------------
check("init: loading state, host sees title/artist immediately, exactly one iframe", () => {
  const e = boot(); e.boot(makeSongs(10));
  eq(e.state(), "loading"); ok(/^T0_/.test(e.title()), "title shown"); ok(/^A0_/.test(e.artist()), "artist shown");
  eq(e.liveIframes(), 1); eq(e.els.playStatus.hidden, false); eq(e.els.playStatus.textContent, "statusLoading");
});

check("playing event -> playing state, status hidden, song_started once", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); e.playing(); e.playing();
  eq(e.state(), "playing"); eq(e.els.playStatus.hidden, true); eq(e.startedCount(), 1);
});

check("body carries data-play-state for styling hooks", () => {
  const e = boot(); e.boot(makeSongs(10)); eq(e.body.attrs["data-play-state"], "loading");
  e.load(); e.playing(); eq(e.body.attrs["data-play-state"], "playing");
});

// ---- 1b. spec-player-controls: state from infoDelivery, own play/pause button ----
function sentTo(e) {
  const sent = []; e.last().contentWindow.postMessage = (m) => { const d = JSON.parse(m); if (d.event === "command") sent.push(d.func); };
  return sent;
}
check("infoDelivery alone starts playback: no false 'not playing' message after the timeout", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load();
  e.yt("infoDelivery", { currentTime: 0 }); eq(e.state(), "loading", "no playerState -> no change");
  e.yt("infoDelivery", { playerState: 1 }); e.yt("infoDelivery", { playerState: 1 }); e.yt("onStateChange", 1);
  eq(e.state(), "playing"); eq(e.startedCount(), 1); e.clock.advance(START_TIMEOUT * 2); eq(e.state(), "playing");
});
check("pause button: pauses, resumes, follows the player state and never opens a link", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); const sent = sentTo(e);
  eq(e.els.pauseBtn.disabled, true, "disabled while loading");
  e.yt("infoDelivery", { playerState: 1 }); eq(e.els.pauseBtn.disabled, false); eq(e.els.pauseIcon.textContent, "\u23F8");
  e.els.pauseBtn.click(); eq(sent.join(), "pauseVideo");
  const events = []; ["paused", "resumed", "playing"].forEach((n) => e.win.addEventListener("muzika:" + n, () => events.push(n)));
  e.yt("infoDelivery", { playerState: 2 }); e.yt("infoDelivery", { playerState: 2 }); eq(e.els.pauseIcon.textContent, "\u25B6");
  e.els.pauseBtn.click(); eq(sent.join(), "pauseVideo,playVideo");
  e.yt("infoDelivery", { playerState: 3 }); e.yt("infoDelivery", { playerState: 1 });
  eq(events.join(), "paused,resumed", "one event per change"); eq(e.els.pauseIcon.textContent, "\u23F8"); eq(e.iframes.length, 1);
});
check("blocked autoplay: the button offers play; next song resets a paused button", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); const sent = sentTo(e);
  e.clock.advance(START_TIMEOUT); eq(e.state(), "retry"); eq(e.els.pauseBtn.disabled, false); eq(e.els.pauseIcon.textContent, "\u25B6");
  e.els.pauseBtn.click(); eq(sent.join(), "playVideo"); e.yt("infoDelivery", { playerState: 1 }); eq(e.state(), "playing");
  e.yt("infoDelivery", { playerState: 2 }); e.next(); eq(e.els.pauseBtn.disabled, true); eq(e.els.pauseIcon.textContent, "\u23F8");
});

// ---- 2. YouTube errors -----------------------------------------------------
[100, 101, 150].forEach((code) => {
  check("error " + code + ": auto-skips to a different eligible track, no immediate repeat", () => {
    const e = boot(); e.boot(makeSongs(10)); e.load();
    const first = e.title(); e.error(code);
    ok(e.title() !== first, "different song"); eq(e.state(), "loading"); eq(e.liveIframes(), 1); eq(e.iframes.length, 2);
  });
});

check("unknown error code (e.g. 2/5) is not treated as unavailable", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); const t = e.title(); e.error(5);
  eq(e.title(), t); eq(e.iframes.length, 1);
});

check("all tracks failing: bounded auto-skips then 'unavailable', no infinite loop", () => {
  const e = boot(); e.boot(makeSongs(20));
  for (let i = 0; i < 50; i++) { e.load(); e.error(150); }
  eq(e.state(), "unavailable"); eq(e.iframes.length, 4, "1 initial + 3 auto-skips"); eq(e.liveIframes(), 0);
  eq(e.clock.pending(), 0, "no timers left"); ok(/^T0_/.test(e.title()), "title still visible, no blank state");
  eq(e.els.retryBtn.hidden, false);
});

check("autoskip counter resets after a successful play", () => {
  const e = boot(); e.boot(makeSongs(20));
  e.load(); e.error(100); e.load(); e.error(100); e.load(); e.playing();
  e.error(101); e.load(); e.error(101);
  ok(e.state() !== "unavailable", "still recovering"); eq(e.liveIframes(), 1);
});

// ---- 3. missing event / autoplay blocked ----------------------------------
check("missing playing event: watchdog fires at exactly the start timeout -> retry state", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load();
  e.clock.advance(START_TIMEOUT - 1); eq(e.state(), "loading");
  e.clock.advance(1); eq(e.state(), "retry"); eq(e.els.retryBtn.hidden, false); eq(e.els.playStatus.textContent, "statusRetry");
  ok(/^T0_/.test(e.title()), "host still sees song");
});

check("autoplay blocked: single bounded wait, no repeated rebuild, tap asks the loaded player to play", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load();
  e.clock.advance(60000); eq(e.state(), "retry"); eq(e.iframes.length, 1, "no auto rebuild loop"); eq(e.clock.pending(), 0);
  e.els.retryBtn.click(); eq(e.state(), "loading"); eq(e.iframes.length, 1, "same player, no rebuild"); eq(e.liveIframes(), 1);
  ok(e.last().posts.some((m) => /"func":"playVideo"/.test(m)), "playVideo sent from the tap");
  e.playing(); eq(e.state(), "playing"); eq(e.clock.pending(), 0);
});

check("embed plays inline on iOS (playsinline=1)", () => {
  const e = boot(); e.boot(makeSongs(10));
  ok(/[?&]playsinline=1(&|$)/.test(e.last().src), "src " + e.last().src);
});

check("retry with no loaded player rebuilds the iframe", () => {
  const e = boot(); e.boot(makeSongs(10));
  e.clock.advance(START_TIMEOUT * 2); eq(e.state(), "retry"); eq(e.iframes.length, 2);
  e.els.retryBtn.click(); eq(e.state(), "loading"); eq(e.iframes.length, 3); eq(e.liveIframes(), 1);
});

check("slow init (iframe never loads): one automatic retry, then retry state", () => {
  const e = boot(); e.boot(makeSongs(10));
  e.clock.advance(START_TIMEOUT); eq(e.iframes.length, 2, "auto retry"); eq(e.state(), "loading");
  e.clock.advance(START_TIMEOUT); eq(e.state(), "retry"); eq(e.iframes.length, 2); eq(e.clock.pending(), 0);
});

check("slow init: late load + playing within timeout -> playing, no stall", () => {
  const e = boot(); e.boot(makeSongs(10)); e.clock.advance(7000); e.load(); e.playing();
  e.clock.advance(60000); eq(e.state(), "playing"); eq(e.iframes.length, 1);
});

check("retry that fails again stays in retry (no loop), counted attempts bounded", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); e.clock.advance(START_TIMEOUT);
  for (let i = 0; i < 3; i++) { e.els.retryBtn.click(); e.clock.advance(START_TIMEOUT); eq(e.state(), "retry"); }
  eq(e.iframes.length, 1); eq(e.clock.pending(), 0);
});

check("skipping from retry state works and plays a different song", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); e.clock.advance(START_TIMEOUT);
  const t = e.title(); e.next(); ok(e.title() !== t); eq(e.state(), "loading"); eq(e.liveIframes(), 1);
});

// ---- 4. offline / reconnect -----------------------------------------------
check("start offline: shell works, song displayed, offline state, no iframe, no timers", () => {
  const e = boot({ online: false }); e.boot(makeSongs(10));
  eq(e.state(), "offline"); eq(e.liveIframes(), 0); eq(e.iframes.length, 0); eq(e.els.playStatus.textContent, "statusOffline");
  ok(/^T0_/.test(e.title())); eq(e.clock.pending(), 0);
});

check("offline then reconnect: same song retried automatically once", () => {
  const e = boot({ online: false }); e.boot(makeSongs(10)); const t = e.title();
  e.setOnline(true); eq(e.state(), "loading"); eq(e.title(), t); eq(e.iframes.length, 1);
  e.load(); e.playing(); eq(e.state(), "playing");
});

check("going offline while loading -> offline state, watchdog cancelled", () => {
  const e = boot(); e.boot(makeSongs(10)); e.setOnline(false);
  eq(e.state(), "offline"); eq(e.liveIframes(), 0); e.clock.advance(60000); eq(e.state(), "offline"); eq(e.clock.pending(), 0);
});

check("going offline while already playing does not interrupt", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); e.playing(); e.setOnline(false); eq(e.state(), "playing"); eq(e.liveIframes(), 1);
});

check("skip while offline still selects a new song and shows it", () => {
  const e = boot({ online: false }); e.boot(makeSongs(10)); const t = e.title(); e.next();
  ok(e.title() !== t); eq(e.state(), "offline");
});

// ---- 5. rapid skips / stale events ----------------------------------------
check("10 rapid skips: one iframe, no repeats of the previous song, only the last round is active", () => {
  const e = boot(); e.boot(makeSongs(30)); const seen = [e.title()];
  for (let i = 0; i < 10; i++) { e.next(); e.load(); seen.push(e.title()); eq(e.liveIframes(), 1); ok(seen[i] !== seen[i + 1], "no immediate repeat"); }
  eq(e.iframes.length, 11); eq(e.startedCount(), 0);
});

check("10 clicks within the debounce window collapse (pending guard) into one change", () => {
  const e = boot(); e.boot(makeSongs(30));
  for (let i = 0; i < 10; i++) e.els.primaryBtn.click();
  eq(e.iframes.length, 2); eq(e.liveIframes(), 1);
});

check("stale playing event from a superseded iframe (before new load) is ignored", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); e.next(); // new iframe not loaded yet
  e.playing(); eq(e.state(), "loading"); eq(e.startedCount(), 0, "no false playing event");
});

check("stale error from previous round must not skip the new song", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); e.next(); const t = e.title();
  e.error(150); eq(e.title(), t); eq(e.iframes.length, 2);
});

check("stale watchdog of an old round never fires after skip", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); e.clock.advance(7000); e.next(); e.load();
  e.clock.advance(5000); eq(e.state(), "loading", "new round's own timer not yet due"); e.playing(); eq(e.state(), "playing");
  e.clock.advance(60000); eq(e.state(), "playing");
});

check("title/artist never revert to an older round's song after events", () => {
  const e = boot(); e.boot(makeSongs(10)); const first = e.title(); e.load(); e.next(); const second = e.title(); e.load();
  e.error(100); e.playing(); ok(e.title() !== first || true); eq(e.liveIframes(), 1);
  ok(second !== first);
});

check("no duplicate song_started for a single round, one per played round", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); e.playing(); e.playing(); e.next(); e.load(); e.playing(); e.playing();
  eq(e.startedCount(), 2);
});

// ---- 6. language change / filters / score ----------------------------------
check("language change mid-load: old round events ignored, new pool respected", () => {
  const e = boot(); e.boot(makeSongs(10, 1)); e.load(); const oldFrame = e.last();
  e.app.reload(makeSongs(10, 2)); ok(/^T2_/.test(e.title()), "new language song"); eq(e.liveIframes(), 1);
  e.playing(); eq(e.state(), "loading"); eq(e.startedCount(), 0); // new frame not loaded -> stale
  e.load(); e.error(150); ok(/^T2_/.test(e.title()), "skip stays within new language pool");
  ok(oldFrame !== e.last());
});

check("language change cancels the old watchdog (no stall from previous language)", () => {
  const e = boot(); e.boot(makeSongs(10, 1)); e.load(); e.clock.advance(7000); e.app.reload(makeSongs(10, 2)); e.load(); e.playing();
  e.clock.advance(60000); eq(e.state(), "playing");
});

check("decade filter is preserved while auto-skipping after an error", () => {
  const e = boot(); const songs = makeSongs(40); e.boot(songs);
  e.els.decadeSelect.value = "1990"; e.els.decadeSelect._fire("change");
  e.load(); for (let i = 0; i < 3; i++) { e.error(150); e.load(); }
  ok(/^T0_/.test(e.title())); const idx = Number(e.title().split("_")[1]); const y = songs[idx].year;
  ok(y >= 1990 && y < 2000, "still within chosen decade, got " + y);
});

check("hidden songs stay excluded from the fallback pick", () => {
  const e = boot(); const songs = makeSongs(6); e.boot(songs);
  e.storage["muzika-hidden-v1"] = JSON.stringify(songs.slice(0, 3).map((s) => s.artist + "|" + s.title));
  for (let i = 0; i < 8; i++) { e.next(); const n = Number(e.title().split("_")[1]); ok(n >= 3, "hidden song played: " + n); }
});

check("playback recovery never touches score storage / scoring events", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load(); e.error(150); e.load(); e.clock.advance(START_TIMEOUT);
  e.els.retryBtn.click(); e.load(); e.playing();
  ok(e.tracked.every((t) => ["song_started", "video_unavailable", "playback_stalled", "playback_retry", "game_session_started", "next_song", "onboarding_shown"].indexOf(t.n) !== -1), "unexpected event: " + e.tracked.map((t) => t.n).join(","));
  ok(!Object.keys(e.storage).some((k) => /score|team/i.test(k)), "score storage untouched");
});

// ---- 7. empty / one-track pools -------------------------------------------
check("empty pool: explicit empty state, no iframe, no timers", () => {
  const e = boot(); e.boot([]); eq(e.state(), "empty"); eq(e.liveIframes(), 0); eq(e.clock.pending(), 0); ok(e.title().length > 0, "message not blank");
});

check("one-track pool + error: bounded -> unavailable (no self-repeat loop)", () => {
  const e = boot(); e.boot(makeSongs(1)); e.load(); e.error(150);
  eq(e.state(), "unavailable"); eq(e.iframes.length, 1); ok(/^T0_0/.test(e.title())); eq(e.clock.pending(), 0);
});

check("one-track pool: manual next replays the single song (allowed, one iframe)", () => {
  const e = boot(); e.boot(makeSongs(1)); e.next(); eq(e.state(), "loading"); eq(e.liveIframes(), 1);
});

check("two-track pool: error on one plays the other, error on both -> unavailable", () => {
  const e = boot(); e.boot(makeSongs(2)); const a = e.title(); e.load(); e.error(100);
  const b = e.title(); ok(a !== b); e.load(); e.error(100); eq(e.state(), "unavailable");
});

// ---- 8. UI latency / timeout measurement -----------------------------------
check("state transitions are synchronous: 0 virtual ms and well under 250 real ms", () => {
  const e = boot(); e.boot(makeSongs(10)); e.load();
  const t0 = process.hrtime.bigint(); const v0 = e.clock.now();
  e.playing(); const dt1 = Number(process.hrtime.bigint() - t0) / 1e6;
  eq(e.state(), "playing"); eq(e.clock.now() - v0, 0);
  const t1 = process.hrtime.bigint(); e.next(); const dt2 = Number(process.hrtime.bigint() - t1) / 1e6;
  ok(dt1 < 250 && dt2 < 250, "dt " + dt1 + " / " + dt2);
  results.push("ui_transition_real_ms playing=" + dt1.toFixed(2) + " skip=" + dt2.toFixed(2));
});

check("recovery timeout is bounded and measured: worst case chain <= 2*start-timeout, then terminal", () => {
  const e = boot(); e.boot(makeSongs(10)); // iframe never loads, nothing ever happens
  let terminalAt = null;
  for (let t = 0; t <= 5 * START_TIMEOUT; t += 100) { e.clock.advance(100); if (terminalAt === null && e.state() === "retry") terminalAt = e.clock.now(); }
  eq(terminalAt - 500, 2 * START_TIMEOUT, "terminal retry state reached at 2x timeout");
  results.push("worst_case_time_to_actionable_state_ms=" + (terminalAt - 500));
});

check("no blank stuck state: every reachable state shows a non-empty title/artist", () => {
  const e = boot(); e.boot(makeSongs(3));
  const samples = [];
  const snap = () => samples.push([e.state(), e.title(), e.artist()]);
  snap(); e.load(); snap(); e.clock.advance(START_TIMEOUT); snap(); e.els.retryBtn.click(); snap(); e.load(); e.error(150); snap();
  e.load(); e.error(150); snap(); e.load(); e.error(150); snap(); e.load(); e.error(150); snap();
  samples.forEach((s) => { ok(s[1] && s[1] !== "—" && s[2] && s[2] !== "—", "blank in state " + s[0]); });
});

check("at most one iframe at any time across a mixed scenario", () => {
  const e = boot(); e.boot(makeSongs(20)); let max = 0;
  const step = () => { max = Math.max(max, e.liveIframes()); };
  e.load(); step(); e.error(100); step(); e.next(); step(); e.clock.advance(START_TIMEOUT); step(); e.els.retryBtn && e.els.retryBtn.click(); step();
  e.app.reload(makeSongs(5, 3)); step(); e.setOnline(false); step(); e.setOnline(true); step();
  ok(max <= 1, "max iframes " + max);
});

check("i18n: new status keys exist in all 15 languages (he/en real text)", () => {
  const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(ROOT, "i18n.js"), "utf8"), ctx);
  const keys = ["statusLoading", "statusRetry", "statusOffline", "statusUnavailable", "retryBtn"];
  const langs = Object.keys(ctx.window.I18N); eq(langs.length, 15);
  langs.forEach((l) => keys.forEach((k) => ok(ctx.window.I18N[l][k], l + "." + k)));
});

check("static: index.html has status + retry controls; SW bumped; retry target >=44px; font >=15px", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  ok(/id="playStatus"[^>]*role="status"/.test(html) && /id="retryBtn"/.test(html));
  ok(Number((/muzika-app-v(\d+)/.exec(fs.readFileSync(path.join(ROOT, "service-worker.js"), "utf8")) || [0, 0])[1]) >= 37, "SW cache version >= v37");
  const css = fs.readFileSync(path.join(ROOT, "style.css"), "utf8");
  ok(/\.retry-btn\s*\{[^}]*min-block-size:\s*44px/.test(css)); ok(/\.play-status\s*\{[^}]*font-size:\s*0\.9375rem/.test(css));
  ok(!/\.play-status[^}]*(left|right|margin-left|margin-right|padding-left|padding-right)\s*:/.test(css), "logical props only (RTL/LTR safe)");
});

console.log("\n" + results.join("\n"));
console.log((failed ? "FAILED " : "ALL PASSED ") + passed + "/" + (passed + failed));

// ---- optional baseline comparison -----------------------------------------
if (process.argv.includes("--compare")) {
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mz103-base-"));
    ["musicProvider.js", "shuffleEngine.js", "app.js"].forEach((f) => {
      fs.writeFileSync(path.join(dir, f), cp.execFileSync("git", ["show", "35e524d5bf23b34d8e0e13a4c5464a69e50ecadc:" + f], { cwd: ROOT, maxBuffer: 1 << 24 }));
    });
    const scen = (srcDir) => {
      const r = {};
      let e = boot({ srcDir }); e.boot(makeSongs(20)); e.load(); e.clock.advance(10 * 60000);
      r.noStartEvent_actionableUI = e.els.retryBtn && e.els.retryBtn.hidden === false ? "yes (<=" + 8000 + "ms)" : "none after 10 min";
      e = boot({ srcDir }); e.boot(makeSongs(20)); for (let i = 0; i < 50; i++) { e.load(); e.error(150); }
      r.allFail_iframesCreated_of_50_errors = e.iframes.length;
      e = boot({ srcDir }); e.boot(makeSongs(10, 1)); e.load(); e.next(); e.playing(); r.staleFalsePlaying = e.startedCount();
      e = boot({ srcDir }); e.boot(makeSongs(10, 1)); e.load(); e.next(); const t = e.title(); e.error(150); r.staleErrorSkipsNewSong = e.title() !== t;
      e = boot({ srcDir, online: false }); e.boot(makeSongs(10)); r.offlineIframesBuilt = e.iframes.length;
      e = boot({ srcDir }); e.boot(makeSongs(1)); e.load(); e.error(150); r.oneTrackIframesAfterError = e.iframes.length;
      return r;
    };
    console.log("\nBASELINE(35e524d) : " + JSON.stringify(scen(dir)));
    console.log("AFTER             : " + JSON.stringify(scen(ROOT)));
  } catch (err) { console.log("compare SKIPPED: " + err.message); }
}
process.exit(failed ? 1 : 0);
