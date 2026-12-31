// MZ-106: offline aggregate funnel report over a (synthetic) event stream.
// Reads nothing from the network or disk by default; `node tests/mz106-funnel-report.js`
// prints a report for a built-in SYNTHETIC stream (not production data).
"use strict";

// Metric definitions (denominator / window / dedup / missing data):
//  sessions            denominator = distinct session_id with a session_start (one per session_id; re-entry
//                      after background within 30 min keeps the id and adds a segment, so it is NOT a new session).
//  first_play_completion  num = sessions with >=1 round_playable (first_round_playable is install-level and
//                      reported separately); den = sessions with session_start. Window: same session.
//  three_distinct_rounds  num = sessions with rounds_milestone (3 DISTINCT songs that reached playing; failed skips
//                      and replays excluded); den = sessions with >=1 round_playable (conditional) and also
//                      reported against all sessions.
//  answer_displayed_rate  num = round_playable rounds with a matching answer_displayed ... reported as counts per trigger.
//  share_intent        num = sessions with share_clicked; den = sessions with >=1 round_playable.
//  share_outcomes      counts of browser-reported outcomes (native_resolved, copied, cancelled, fallback_*); delivery is unknowable.
//  repeat_session      num = sessions with return_session=yes; den = sessions with return_session in {yes,no}.
//                      return_session=unknown (storage blocked) is excluded from the denominator and counted as unknown.
//  match_completion_of_started  num = sessions with match_started AND match_completed; den = sessions with
//                      match_started (taxonomy v2+). A match resumed after reload has no start in its session: not counted.
//  A rate is null (UNKNOWN) when its denominator is 0 -- never reported as 0.
function rate(num, den) { return den > 0 ? { num: num, den: den, pct: Math.round(1000 * num / den) / 10 } : { num: num, den: den, pct: null }; }

function build(events) {
  var by = {};
  var invalid = 0;
  (Array.isArray(events) ? events : []).forEach(function (e) {
    if (!e || typeof e.name !== "string" || !e.params || typeof e.params.session_id !== "string") { invalid++; return; }
    if (e.params.tv !== 1 && e.params.tv !== 2 && e.params.tv !== 3) { invalid++; return; } // v2 = v1 + match_started; v3 = GA4-safe param names
    (by[e.params.session_id] = by[e.params.session_id] || []).push(e);
  });
  var ids = Object.keys(by);
  var c = { sessions: 0, played: 0, three: 0, share: 0, shareDen: 0, retYes: 0, retNo: 0, retUnknown: 0,
            reveal: 0, auto: 0, shareOutcomes: {}, matches: 0, started: 0, startedDone: 0, firstRound: 0, noSessionStart: 0 };
  ids.forEach(function (id) {
    var evs = by[id];
    function has(n) { return evs.some(function (e) { return e.name === n; }); }
    var start = evs.filter(function (e) { return e.name === "session_start"; })[0];
    if (!start) { c.noSessionStart++; return; }
    c.sessions++;
    var played = has("round_playable");
    if (played) c.played++;
    if (has("first_round_playable")) c.firstRound++;
    if (has("rounds_milestone")) c.three++;
    if (played) c.shareDen++;
    if (has("share_clicked")) c.share++;
    if (has("match_completed")) c.matches++;
    if (has("match_started")) { c.started++; if (has("match_completed")) c.startedDone++; }
    evs.forEach(function (e) {
      if (e.name === "answer_displayed") { if (e.params.trigger === "reveal") c.reveal++; else c.auto++; }
      if (/^share_(native_resolved|cancelled|native_failed|copied|copy_failed|fallback_shown|fallback_opened)$/.test(e.name)) c.shareOutcomes[e.name] = (c.shareOutcomes[e.name] || 0) + 1;
    });
    var r = start.params.return_session;
    if (r === "yes") c.retYes++; else if (r === "no") c.retNo++; else c.retUnknown++;
  });
  return {
    taxonomy_version: 1,
    invalid_events: invalid,
    sessions_without_session_start: c.noSessionStart,
    sessions: c.sessions,
    first_play_completion: rate(c.played, c.sessions),
    install_first_round_events: c.firstRound,
    three_distinct_rounds_of_played: rate(c.three, c.played),
    three_distinct_rounds_of_all: rate(c.three, c.sessions),
    share_intent_of_played: rate(c.share, c.shareDen),
    share_outcomes: c.shareOutcomes, // what the browser reported; never "delivered"
    answer_displayed: { auto: c.auto, reveal: c.reveal },
    matches_completed: c.matches,
    // SPEC-funnel-attribution: sessions that started a match (v2+) and how many of those also finished one
    matches_started: c.started,
    match_completion_of_started: rate(c.startedDone, c.started),
    repeat_session: rate(c.retYes, c.retYes + c.retNo),
    repeat_session_unknown: c.retUnknown
  };
}

function syntheticStream() {
  var out = [];
  function ev(sid, name, params) { var p = { session_id: sid, tv: 1 }; for (var k in params) p[k] = params[k]; out.push({ name: name, params: p }); }
  // 8 sessions: 7 played, 4 reach 3 rounds, 3 share intent, return 2 yes / 4 no / 2 unknown
  var plan = [
    ["yes", true, 3, true], ["yes", true, 3, true], ["no", true, 3, false], ["no", true, 3, true],
    ["no", true, 1, false], ["no", true, 2, false], ["unknown", true, 1, false], ["unknown", false, 0, false]
  ];
  plan.forEach(function (p, i) {
    var sid = "s" + i;
    ev(sid, "session_start", { return_session: p[0], resumed: false });
    for (var r = 1; r <= p[2]; r++) {
      ev(sid, "round_playable", { round_index: r, distinct_index: r, replay: false });
      ev(sid, "answer_displayed", { trigger: "auto" });
      if (r === 3) ev(sid, "rounds_milestone", { distinct_rounds: 3 });
    }
    if (p[3]) ev(sid, "share_clicked", { source: "main" });
  });
  ev("s0", "match_completed", { teams: 2, trigger: "target" });
  return out;
}

module.exports = { build: build, syntheticStream: syntheticStream, rate: rate };

if (require.main === module) {
  console.log("SYNTHETIC stream -- local aggregate only, NOT production data. null pct = UNKNOWN (denominator 0).");
  console.log(JSON.stringify(build(syntheticStream()), null, 2));
}
