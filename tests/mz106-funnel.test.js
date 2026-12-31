// MZ-106 fixture tests. No real network: net/http/https/dns are blocked, the page
// environment is a vm sandbox with a fake gtag provider and a controllable clock.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
["net", "http", "https", "dns", "tls", "http2"].forEach(function (m) {
  const mod = require(m);
  ["connect", "request", "get", "lookup", "createConnection"].forEach(function (f) {
    if (typeof mod[f] === "function") mod[f] = function () { throw new Error("NETWORK BLOCKED: " + m + "." + f); };
  });
});
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

function makeEnv(opts) {
  opts = opts || {};
  const t = { now: 1800000000000 };
  const listeners = { doc: {}, win: {} };
  const store = opts.storage === "blocked" ? null : (opts.store || {});
  const sent = [];
  const win = {
    dataLayer: [], console: { log() {} },
    addEventListener(n, f) { (listeners.win[n] = listeners.win[n] || []).push(f); },
    localStorage: store === null ? { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } }
      : { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    location: { href: "https://example.invalid/?secret=1" }
  };
  const doc = {
    visibilityState: "visible",
    addEventListener(n, f) { (listeners.doc[n] = listeners.doc[n] || []).push(f); },
    createElement() { return {}; },
    head: { appendChild() {} }
  };
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(t.now); } static now() { return t.now; } }
  win.window = win;
  const ctx = vm.createContext({ window: win, document: doc, Date: FakeDate, console: win.console });
  vm.runInContext(read("analytics.js"), ctx, { filename: "analytics.js" });
  // session_start fires during load, before a provider can be swapped in: read it from dataLayer
  const boot = win.dataLayer.filter((a) => a[0] === "event").map((a) => ({ name: a[1], params: a[2] }));
  if (opts.provider === "missing") win.gtag = undefined;
  else if (opts.provider === "throwing") win.gtag = function () { throw new Error("provider down"); };
  else win.gtag = function (kind, name, params) { if (kind === "event") sent.push({ name, params }); };
  const all = () => boot.concat(sent);
  return {
    A: win.MuzikaAnalytics, win, doc, t, sent, boot, store, all,
    count: (n) => all().filter((e) => e.name === n).length,
    fire(kind) { (listeners[kind === "visibilitychange" ? "doc" : "win"][kind] || []).forEach((f) => f()); },
    hide() { doc.visibilityState = "hidden"; this.fire("visibilitychange"); },
    show() { doc.visibilityState = "visible"; this.fire("visibilitychange"); },
    pagehide() { this.fire("pagehide"); },
    pageshow() { this.fire("pageshow"); }
  };
}

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("ok   - " + name); }
  catch (e) { failed++; console.log("FAIL - " + name + "\n       " + (e && e.message)); }
}
const play = (E, key) => { E.A.songSelected(key); return E.A.providerPlaying(); };
const lastOf = (E, n) => E.sent.filter((e) => e.name === n).pop();

test("1 analytics loads and exposes contract v3 (v2 + GA4-safe param names)", () => {
  const E = makeEnv(); assert.strictEqual(E.A.taxonomyVersion, 3); assert(E.A.eventNames().indexOf("round_playable") >= 0);
});
test("2 existing GA4 config preserved (id, anonymize_ip, one script, no new endpoints)", () => {
  const src = read("analytics.js");
  assert(/MEASUREMENT_ID = "G-R3G1WBC4CL"/.test(src)); assert(/anonymize_ip: true/.test(src));
  assert.strictEqual((src.match(/createElement\("script"\)/g) || []).length, 1);
  assert.strictEqual((src.match(/https?:\/\/[^"' )]+/g) || []).filter((u) => !/googletagmanager/.test(u)).length, 0);
});
test("3 session_start emitted once at load with tv and session_id", () => {
  const E = makeEnv(); assert.strictEqual(E.count("session_start"), 1);
  const p = E.boot.filter((e) => e.name === "session_start")[0].params; assert.strictEqual(p.tv, 3); assert(p.session_id);
});
test("4 first playing signal counts one round_playable, song_started, first_round_playable", () => {
  const E = makeEnv(); assert.strictEqual(play(E, "a|b"), true);
  assert.strictEqual(E.count("round_playable"), 1); assert.strictEqual(E.count("song_started"), 1); assert.strictEqual(E.count("first_round_playable"), 1);
});
test("5 repeated provider playing signals (resume/buffer) for one selection count once", () => {
  const E = makeEnv(); E.A.songSelected("a|b"); for (let i = 0; i < 5; i++) E.A.providerPlaying();
  assert.strictEqual(E.count("round_playable"), 1);
});
test("6 playing with no selection (stale/load) is ignored", () => {
  const E = makeEnv(); assert.strictEqual(E.A.providerPlaying(), false); assert.strictEqual(E.count("round_playable"), 0);
});
test("7 no player ready: selection never playing => no activation", () => {
  const E = makeEnv(); E.A.songSelected("a|b"); assert.strictEqual(E.count("round_playable"), 0); assert.strictEqual(E.count("first_round_playable"), 0);
});
test("8 failed skip disarms; late playing is stale and not counted; next real round is distinct #1", () => {
  const E = makeEnv(); E.A.songSelected("a|b"); E.A.songFailed(); assert.strictEqual(E.A.providerPlaying(), false);
  play(E, "c|d"); assert.strictEqual(E.count("round_playable"), 1); assert.strictEqual(lastOf(E, "round_playable").params.distinct_index, 1);
});
test("9 three distinct rounds: milestone once, repeat_play once", () => {
  const E = makeEnv(); ["a", "b", "c", "d"].forEach((k) => play(E, k));
  assert.strictEqual(E.count("rounds_milestone"), 1); assert.strictEqual(E.count("repeat_play"), 1);
});
test("10 replay of same song is not a new distinct round", () => {
  const E = makeEnv(); play(E, "a"); play(E, "a"); play(E, "a");
  assert.strictEqual(E.count("round_playable"), 3); assert.strictEqual(E.count("rounds_milestone"), 0);
  const p = lastOf(E, "round_playable").params; assert.strictEqual(p.replay, true); assert.strictEqual(p.distinct_index, 1);
});
test("11 failed skips excluded from the 3-distinct milestone", () => {
  const E = makeEnv(); play(E, "a"); E.A.songSelected("x"); E.A.songFailed(); play(E, "b"); E.A.songSelected("y"); E.A.songFailed();
  assert.strictEqual(E.count("rounds_milestone"), 0); play(E, "c"); assert.strictEqual(E.count("rounds_milestone"), 1);
});
test("12 first_round_playable once per install across sessions (storage flag)", () => {
  const store = {}; const E1 = makeEnv({ store }); play(E1, "a");
  const E2 = makeEnv({ store }); play(E2, "a"); assert.strictEqual(E1.count("first_round_playable"), 1); assert.strictEqual(E2.count("first_round_playable"), 0);
});
test("13 answer_displayed: auto mode never counts as reveal even if deliberate=true", () => {
  const E = makeEnv(); E.A.songSelected("a"); E.A.answerDisplayed({ supportsReveal: false, deliberate: true });
  assert.strictEqual(lastOf(E, "answer_displayed").params.trigger, "auto");
});
test("14 answer_displayed: deliberate reveal in supporting mode = reveal; once per selection", () => {
  const E = makeEnv(); E.A.songSelected("a"); E.A.answerDisplayed({ supportsReveal: true, deliberate: true }); E.A.answerDisplayed({ supportsReveal: true, deliberate: true });
  assert.strictEqual(E.count("answer_displayed"), 1); assert.strictEqual(lastOf(E, "answer_displayed").params.trigger, "reveal");
});
test("15 repeated visibilitychange hidden + pagehide => one session_finished", () => {
  const E = makeEnv(); E.hide(); E.hide(); E.pagehide(); E.pagehide(); assert.strictEqual(E.count("session_finished"), 1);
});
test("16 hidden then restored within timeout = same session, segment 2", () => {
  const E = makeEnv(); const sid = E.boot[0].params.session_id; E.hide(); E.t.now += 60000; E.show(); E.hide();
  const f = E.sent.filter((e) => e.name === "session_finished"); assert.strictEqual(f.length, 2);
  assert(f.every((e) => e.params.session_id === sid)); assert.strictEqual(f[1].params.segment, 2); assert.strictEqual(E.count("session_start"), 1);
});
test("17 hidden longer than 30 min => restore starts a NEW session", () => {
  const E = makeEnv(); const sid = E.boot[0].params.session_id; E.hide(); E.t.now += 31 * 60000; E.show();
  const starts = E.all().filter((e) => e.name === "session_start"); assert.strictEqual(starts.length, 2); assert.notStrictEqual(starts[1].params.session_id, sid);
});
test("18 bfcache pageshow after pagehide resumes same session", () => {
  const E = makeEnv(); E.pagehide(); E.pageshow(); E.pagehide(); assert.strictEqual(E.count("session_finished"), 2); assert.strictEqual(E.count("session_start"), 1);
});
test("19 visible without prior hide creates no session and no finish", () => {
  const E = makeEnv(); E.show(); E.show(); assert.strictEqual(E.count("session_start"), 1); assert.strictEqual(E.count("session_finished"), 0);
});
test("20 reload: second load marks return_session=yes with prior_sessions=1", () => {
  const store = {}; makeEnv({ store }); const E2 = makeEnv({ store }); const p = E2.boot.filter((e) => e.name === "session_start")[0].params;
  assert.strictEqual(p.return_session, "yes"); assert.strictEqual(p.prior_sessions, 1);
});
test("21 first ever load: return_session=no, prior_sessions real 0 (not unknown)", () => {
  const E = makeEnv(); const p = E.boot[0].params; assert.strictEqual(p.return_session, "no"); assert.strictEqual(p.prior_sessions, 0); assert.strictEqual(p.days_since_last, "unknown");
});
test("22 storage blocked: return_session=unknown, prior_sessions absent (unknown != 0), game still works", () => {
  const E = makeEnv({ storage: "blocked" }); const p = E.boot[0].params; assert.strictEqual(p.return_session, "unknown"); assert(!("prior_sessions" in p));
  assert.strictEqual(play(E, "a"), true);
});
test("23 days_since_last buckets", () => {
  const base = makeEnv().t.now;
  [[0, "0"], [1, "1"], [4, "2_7"], [30, "8_plus"]].forEach(([d, exp]) => {
    const st = { "muzika-funnel-v1": JSON.stringify({ n: 1, last: base - d * 86400000, f: 1 }) };
    assert.strictEqual(makeEnv({ store: st }).boot[0].params.days_since_last, exp);
  });
});
test("24 missing analytics provider: nothing throws, game calls still work", () => {
  const E = makeEnv({ provider: "missing" }); play(E, "a"); E.hide(); E.A.track("next_song"); assert.strictEqual(E.sent.length, 0);
});
test("25 throwing provider never breaks caller", () => {
  const E = makeEnv({ provider: "throwing" }); assert.doesNotThrow(() => { play(E, "a"); E.hide(); });
});
test("26 invalid event name dropped (incl. prototype keys, non-strings)", () => {
  const E = makeEnv(); ["bogus", "__proto__", "constructor", "", null, 5, undefined].forEach((n) => E.A.track(n, {}));
  assert.strictEqual(E.sent.length, 0);
});
test("27 invalid/extra params dropped; strings sanitized; numbers clamped; enums enforced", () => {
  const S = makeEnv().A.sanitize;
  assert.strictEqual(JSON.stringify(S("team_point", { source: "Popup", teams: 1e12, extra: "x", title: "Song" })), JSON.stringify({ source: "popup", teams: 1000000 }));
  assert.strictEqual(JSON.stringify(S("team_point", { source: "Pop UP!<script>", teams: 2 })), JSON.stringify({ teams: 2 }));
  assert.strictEqual(JSON.stringify(S("team_point", { source: 5, teams: "3" })), JSON.stringify({}));
  assert.strictEqual(JSON.stringify(S("share_clicked", { source: "evil" })), JSON.stringify({}));
  assert.strictEqual(JSON.stringify(S("kids_mode_used", { enabled: "true" })), "{}");
  assert.strictEqual(JSON.stringify(S("kids_mode_used", { enabled: true })), JSON.stringify({ enabled: true }));
  assert.strictEqual(JSON.stringify(S("round_playable", { round_index: -4, replay: false })), JSON.stringify({ round_index: 0, replay: false }));
  assert.strictEqual(JSON.stringify(S("round_playable", { round_index: NaN, distinct_index: Infinity })), JSON.stringify({}));
  assert.strictEqual("source" in S("team_point", { source: "x".repeat(100) }), false);
});
test("28 no raw titles/team names/ids/URLs in any emitted payload", () => {
  const E = makeEnv(); E.A.songSelected("Secret Artist|Secret Title"); E.A.providerPlaying(); E.A.answerDisplayed({});
  E.A.track("video_unavailable", { youtubeId: "dQw4w9WgXcQ" }); E.A.track("team_point", { source: "https://x.invalid/?q=1", teams: 2, name: "Team Red" });
  const blob = JSON.stringify(E.all()); ["Secret", "dQw4w9", "Team Red", "https", "example.invalid", "youtubeId"].forEach((s) => assert(blob.indexOf(s) < 0, s));
});
test("29 every emitted event carries tv and session_id", () => {
  const E = makeEnv(); play(E, "a"); E.hide(); assert(E.all().every((e) => e.params.tv === 3 && e.params.session_id));
});
test("30 duplicate share clicks within window counted once; later click counts", () => {
  const E = makeEnv(); for (let i = 0; i < 4; i++) E.A.track("share_clicked", { source: "invite" });
  assert.strictEqual(E.count("share_clicked"), 1); E.t.now += 2000; E.A.track("share_clicked", { source: "invite" }); assert.strictEqual(E.count("share_clicked"), 2);
});
test("31 distinct share sources not deduped together; honest outcomes kept distinct (no delivery claim)", () => {
  const E = makeEnv(); E.A.track("share_clicked", { source: "invite" }); E.A.track("share_clicked", { source: "score" });
  E.A.track("share_native_resolved", { source: "score" }); E.A.track("share_fallback_opened", { source: "invite", method: "whatsapp" });
  assert.strictEqual(E.count("share_clicked"), 2); assert.strictEqual(E.count("share_native_resolved"), 1); assert.strictEqual(E.count("share_fallback_opened"), 1);
  assert.strictEqual(E.A.eventNames().filter((n) => /completed|delivered|sent/.test(n) && n !== "match_completed" && n !== "challenge_match_completed").length, 0, "no event may claim share completion/delivery");
});
test("32 legacy direct song_started track is ignored (no early/duplicate activation)", () => {
  const E = makeEnv(); E.A.track("song_started", { language: "he" }); assert.strictEqual(E.count("song_started"), 0);
});
test("33 session_finished carries real zeros for songs_per_session and rounds_distinct", () => {
  const E = makeEnv(); E.hide(); const p = lastOf(E, "session_finished").params;
  assert.strictEqual(p.songs_per_session, 0); assert.strictEqual(p.rounds_distinct, 0);
});
test("34 new session after timeout resets round counters", () => {
  const E = makeEnv(); play(E, "a"); play(E, "b"); E.hide(); E.t.now += 31 * 60000; E.show(); play(E, "c");
  assert.strictEqual(E.count("rounds_milestone"), 0);
});
test("35 wiring: app/share/score use the contract; gameplay code paths intact", () => {
  const app = read("app.js").replace(/\r/g, ""), share = read("share.js"), score = read("score.js");
  assert(/providerPlaying\(\)/.test(app) && /songSelected\(songKey\(song\)\)/.test(app) && /songFailed\(\)/.test(app));
  assert(!/youtubeId: current/.test(app)); assert(/pickAndPlay\(\);\s*window\.setTimeout/.test(app));
  assert(/provider\.play\(song\)/.test(app) && /showRevealed\(song\)/.test(app) && /preloadNext\(\)/.test(app));
  assert(/source: "invite"/.test(share)); assert(/match_completed/.test(score));
});

// ---- report: synthetic local stream with known funnel denominators ----
const R = require("./mz106-funnel-report.js");
test("36 report: known denominators on synthetic stream", () => {
  const r = R.build(R.syntheticStream());
  assert.strictEqual(r.sessions, 8); assert.deepStrictEqual([r.first_play_completion.num, r.first_play_completion.den], [7, 8]);
  assert.deepStrictEqual([r.three_distinct_rounds_of_played.num, r.three_distinct_rounds_of_played.den], [4, 7]);
  assert.deepStrictEqual([r.share_intent_of_played.num, r.share_intent_of_played.den], [3, 7]);
  assert.deepStrictEqual([r.repeat_session.num, r.repeat_session.den], [2, 6]); assert.strictEqual(r.repeat_session_unknown, 2);
  assert.strictEqual(r.matches_completed, 1);
});
test("37 report: empty stream gives UNKNOWN (null), never 0%", () => {
  const r = R.build([]); assert.strictEqual(r.first_play_completion.pct, null); assert.strictEqual(r.repeat_session.pct, null);
});
test("38 report: real 0 vs unknown", () => {
  const r = R.build([{ name: "session_start", params: { session_id: "a", tv: 1, return_session: "no" } }]);
  assert.strictEqual(r.first_play_completion.pct, 0); assert.strictEqual(r.three_distinct_rounds_of_played.pct, null);
});
test("39 report: invalid/old-version/orphan events counted, no crash", () => {
  const r = R.build([null, { name: 5 }, { name: "round_playable", params: { session_id: "z", tv: 0 } }, { name: "round_playable", params: { session_id: "o", tv: 1 } }]);
  assert.strictEqual(r.invalid_events, 3); assert.strictEqual(r.sessions_without_session_start, 1); assert.strictEqual(r.sessions, 0);
});
test("40 end-to-end: events from real analytics.js feed the report", () => {
  const E = makeEnv(); ["a", "b", "c"].forEach((k) => play(E, k)); E.A.track("share_clicked", { source: "invite" });
  const r = R.build(E.all()); assert.strictEqual(r.sessions, 1); assert.strictEqual(r.three_distinct_rounds_of_played.pct, 100); assert.strictEqual(r.share_intent_of_played.pct, 100);
});
test("41 harness blocks network", () => {
  assert.throws(() => require("https").request("https://example.invalid"), /NETWORK BLOCKED/);
});

console.log("\n" + (failed ? "FAILED" : "ALL PASSED") + " " + passed + "/" + (passed + failed));
process.exit(failed ? 1 : 0);
