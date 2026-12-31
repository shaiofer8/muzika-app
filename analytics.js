// analytics.js — עטיפת אנליטיקס דקה (spec-analytics). track() הוא נקודת החיבור
// היחידה ל-GA4 (window.gtag). לא אוסף/שולח שום מידע מזהה אישית (CAP-3).
//
// MZ-106 (candidate code, measurement contract v1): טקסונומיית אירועים אחת,
// ממוספרת-גרסה ו-allowlist. פרמטרים מוגבלים בטיפוס/אורך ומנוקים; שמות שירים,
// שמות קבוצות, מזהי מכשיר/משתמש ו-URL לעולם לא יוצאים מכאן. לא נוסף ספק,
// מזהה מעקב או מזהה קבוע חדש (רק מונה קטן ב-localStorage, ללא מזהה).
(function () {
  "use strict";

  // Google Analytics 4 measurement ID (G-XXXXXXXXXX). Leave empty to keep analytics off.
  // When set, the gtag.js script loads and events go to GA4 through window.gtag below.
  var MEASUREMENT_ID = "G-R3G1WBC4CL";
  if (MEASUREMENT_ID) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", MEASUREMENT_ID, { anonymize_ip: true });
    var gtagScript = document.createElement("script");
    gtagScript.async = true;
    gtagScript.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(MEASUREMENT_ID);
    document.head.appendChild(gtagScript);
  }

  // v2 (SPEC-funnel-attribution): + match_started. SPEC-sw-health-telemetry events are additive (no rename).
  // v3 (SPEC-ga4-param-names): "source" goes out as "origin" and "medium" as "link_medium" (see WIRE_NAME).
  var TAXONOMY_VERSION = 3;
  var SESSION_TIMEOUT_MS = 30 * 60 * 1000; // hidden longer than this => next visible starts a NEW session
  var DEDUPE_MS = 800;                       // duplicate-click guard per (event, source/method)
  var FUNNEL_KEY = "muzika-funnel-v1";
  var MAX_STR = 24;
  var MAX_NUM = 1000000;
  var DAY = 24 * 60 * 60 * 1000;

  // spec: "n" integer clamped 0..MAX_NUM, "b" boolean, ["a","b"] enum, "s" short [a-z0-9_-] token
  var EVENTS = {
    // baseline events (names unchanged)
    game_session_started: {},
    onboarding_shown: {},
    onboarding_play: {},
    song_started: {},
    next_song: {},
    kids_mode_used: { enabled: "b" },
    video_unavailable: {},
    team_point: { source: "s", teams: "n" },
    // sharing (MZ-102 outcomes). None of these claims delivery: "native_resolved" only means the OS share
    // sheet promise resolved, and "fallback_opened" only means the user deliberately opened WhatsApp.
    // SPEC-viral-loop-phase1 CAP-2 (spec v4.0 appendix B, share_clicked: score, cardVariant): on a result-card share
    // also the kind of card, the winning score, the card design and the ms from the result to the tap.
    share_clicked: { source: ["invite", "score", "challenge"], kind: ["challenge", "daily", "plain"], score: "n", card_variant: ["plum_v4"], ms_since_finish: "n", moment: ["finale", "midgame", "popup"] },
    share_native_resolved: { source: ["invite", "score", "challenge"] },
    share_cancelled: { source: ["invite", "score", "challenge"] },
    share_native_failed: { source: ["invite", "score", "challenge"] },
    share_copied: { source: ["invite", "score", "challenge"], via: ["manual_panel"] },
    share_copy_failed: { source: ["invite", "score", "challenge"] },
    share_fallback_shown: { source: ["invite", "score", "challenge"], reason: ["no_native", "native_failed", "clipboard_rejected"] },
    share_fallback_opened: { source: ["invite", "score", "challenge"], method: ["whatsapp"] },
    // challenge funnel (MZ-205): intent (created/started/exit) is separate from results (link opened).
    // No seed, language, pool size, names, scores or song data are ever sent.
    challenge_created: {},
    challenge_started: { role: ["sender"] },
    // SPEC-viral-loop-phase1 CAP-2 (appendix B challenge_opened: hasApp): opened in the Android app or a browser, and
    // which link brought it (card = the short link printed in the picture). Still no seed or challenge id.
    challenge_link_opened: { same_setup: ["yes", "no"], has_app: "b", medium: ["invite", "score", "challenge", "qr", "daily", "card", "none"] },
    challenge_exit_normal: {},
    // playback recovery (MZ-103)
    playback_retry: { state: ["retry", "offline", "unavailable", "loading", "playing", "idle", "empty"] },
    playback_stalled: { reason: ["no-load", "no-start"], attempt: "n" },
    // match lifecycle (MZ-104)
    score_undo: { teams: "n" },
    match_rematch: { teams: "n", target: "n" },
    session_finished: { songs_per_session: "n", session_duration_ms: "n", rounds_distinct: "n", segment: "n" },
    // new funnel events
    session_start: { return_session: ["yes", "no", "unknown"], prior_sessions: "n", days_since_last: ["0", "1", "2_7", "8_plus", "unknown"], resumed: "b" },
    first_round_playable: { ms_since_select: "n" },
    round_playable: { round_index: "n", distinct_index: "n", replay: "b", ms_since_select: "n" },
    answer_displayed: { trigger: ["auto", "reveal"] },
    repeat_play: { distinct_rounds: "n" },
    rounds_milestone: { distinct_rounds: "n" },
    match_completed: { teams: "n", trigger: ["target", "timer", "host", "tournament"] },
    // SPEC-funnel-attribution CAP-3/4: once per match (start, reset, rematch). No names, songs or seed.
    match_started: { teams: "n", mode: ["classic", "artist", "year", "decade", "timed", "tournament"] },
    // SPEC-sw-health-telemetry: service-worker outcomes (aggregated per day on the device) and boot watchdog
    sw_repair: { sw: "s", result: ["ok", "failed", "timeout", "generation", "offline"], trigger: ["navigation", "asset", "background"], missing: "n", count: "n" },
    sw_offline_page: { sw: "s", count: "n" },
    sw_retire_generation: { sw: "s", count: "n" },
    sw_status: { sw: "s", controlled: "b" },
    boot_stalled: { sw: "s", delivery: ["live", "deferred"] },
    // SPEC-growth-markets (v3.0) CAP-6/CAP-7: the loop and the market. No seed, names, scores of named teams, songs or URLs.
    share_card_shown: { trigger: ["finale"], kind: ["challenge", "daily", "plain"] },
    share_bridge_opened: { source: ["invite", "score", "challenge"], image: "b" },
    share_channel_opened: { source: ["invite", "score", "challenge"], channel: ["whatsapp", "telegram", "sms"] },
    link_copied: { source: ["invite", "score", "challenge"] },
    qr_shown: { kind: ["challenge", "daily", "plain"] },
    card_names_toggled: { enabled: "b" },
    install_attributed: { medium: ["invite", "score", "challenge", "qr", "daily", "card", "none"], has_challenge: "b" },
    challenge_match_completed: { role: ["recipient", "sender", "daily"], medium: ["invite", "score", "challenge", "qr", "daily", "card", "none"], score: "n" },
    daily_started: {},
    play_in_app_clicked: {},
    market_detected: { method: ["link", "choice", "device", "default", "none"] },
    market_switched: { from_market: "s", to_market: "s" },
    // SPEC-viral-loop-phase2 v1.1 (spec v4.0 appendix B): desktop landing view, and the two ad formats. Only the
    // placement and the outcome; never a song, a seed or a link.
    landing_shown: {},
    landing_action: { action: ["store", "here"] },
    ad_interstitial_shown: { placement: ["between_rounds"] },
    ad_rewarded_shown: { placement: ["hint", "skip", "streak_shield"], completed: "b" },
    // SPEC-midgame-share-card CAP-4: the strip that offers the result card during a match (the song number only).
    share_offer_shown: { moment: ["midgame"], round_index: "n" },
    share_offer_dismissed: { moment: ["midgame"] }
  };
  // SPEC-ga4-param-names: GA4 reads an event parameter called source, medium, campaign, term or content as the
  // visit's traffic source (it is how manual campaign tags work), so team_point { source: "bar" } showed up in GA4 as a
  // "bar" visit and hid the real utm_source=share. Call sites and sanitize() keep the short names; only the copy that
  // goes to GA4 is renamed. No allowlisted name may be one of GA4_RESERVED (a test checks every event).
  var WIRE_NAME = { source: "origin", medium: "link_medium" };
  var GA4_RESERVED = ["source", "medium", "campaign", "campaign_id", "campaign_source", "campaign_medium", "campaign_name",
    "campaign_term", "campaign_content", "term", "content", "gclid", "dclid", "gbraid", "wbraid", "srsltid",
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id", "page_location", "page_referrer"];
  function toWire(clean) {
    var out = {};
    Object.keys(clean).forEach(function (k) { out[has(WIRE_NAME, k) ? WIRE_NAME[k] : k] = clean[k]; });
    return out;
  }

  // click-type events collapsed when repeated within DEDUPE_MS
  var DEDUPED = { share_clicked: 1, onboarding_play: 1 };

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  function clampNum(v) {
    if (typeof v !== "number" || !isFinite(v)) return null;
    v = Math.round(v);
    return v < 0 ? 0 : v > MAX_NUM ? MAX_NUM : v;
  }

  // Returns sanitized params, or null when the event is not allowlisted.
  // Unknown / mistyped params are dropped (never coerced).
  function sanitize(name, params) {
    if (typeof name !== "string" || !has(EVENTS, name)) return null;
    var spec = EVENTS[name];
    var out = {};
    if (params && typeof params === "object") {
      Object.keys(spec).forEach(function (k) {
        if (!has(params, k)) return;
        var v = params[k], t = spec[k];
        if (t === "n") { var n = clampNum(v); if (n !== null) out[k] = n; }
        else if (t === "b") { if (typeof v === "boolean") out[k] = v; }
        else if (t === "s") {
          if (typeof v === "string") {
            // only clean short tokens pass; anything else (URLs, titles, free text) is dropped, not scrubbed
            if (/^[A-Za-z0-9_-]{1,24}$/.test(v)) out[k] = v.toLowerCase();
          }
        } else if (Array.isArray(t)) {
          if (typeof v === "string" && t.indexOf(v) !== -1) out[k] = v;
        }
      });
    }
    return out;
  }

  function now() { return Date.now(); }

  // On-device counter blob only (no identifier). ok=false => storage unavailable => return metric "unknown".
  function loadFunnel() {
    try {
      var raw = window.localStorage.getItem(FUNNEL_KEY);
      if (!raw) return { ok: true, n: 0, last: null, f: 0 };
      var o = JSON.parse(raw);
      if (!o || typeof o !== "object") return { ok: true, n: 0, last: null, f: 0 };
      return { ok: true, n: clampNum(o.n) || 0, last: (typeof o.last === "number" && isFinite(o.last) && o.last > 0) ? o.last : null, f: o.f ? 1 : 0 };
    } catch (e) { return { ok: false, n: 0, last: null, f: 0 }; }
  }
  function saveFunnel() {
    if (!funnel.ok) return;
    try { window.localStorage.setItem(FUNNEL_KEY, JSON.stringify({ n: Math.min(funnel.n, 999), last: funnel.last, f: funnel.f })); } catch (e) { /* unknown stays unknown */ }
  }

  var sessionId, sessionStart, segment, songsThisSession, finished, hiddenAt, funnel;
  var selection, playedKeys, roundIndex, distinctRounds, milestoneSent, repeatSent;
  var lastSent = {};

  function newSessionId() { return now().toString(36) + "-" + Math.random().toString(36).slice(2, 8); }

  // SPEC-growth-markets CAP-7 (REQ-21): every event carries the market and the interface language, when they are
  // clean short tokens. A report per market, never one world average. Market is "he-IL", "es-MX" or "<lang>-XX".
  function marketContext(clean) {
    try {
      var m = window.MuzikaMarket && window.MuzikaMarket.get && window.MuzikaMarket.get();
      if (typeof m === "string" && /^[a-z]{2}-[A-Z]{2}$/.test(m)) clean.market = m;
      var l = window.MuzikaLang && window.MuzikaLang.get && window.MuzikaLang.get();
      if (typeof l === "string" && /^[a-z]{2}$/.test(l)) clean.ui_lang = l;
    } catch (e) { /* context is optional */ }
    return clean;
  }

  function send(name, params) {
    var clean = sanitize(name, params);
    if (clean === null) return false; // invalid event: dropped, never sent
    clean = toWire(clean);
    clean.session_id = sessionId;
    clean.tv = TAXONOMY_VERSION;
    marketContext(clean);
    if (window.MUZIKA_DEBUG_ANALYTICS && window.console && console.log) {
      console.log("[analytics]", name, clean);
    }
    try {
      if (typeof window.gtag === "function") window.gtag("event", name, clean);
    } catch (e) { /* a broken provider must never break the game */ }
    return true;
  }

  // Delivery confirmation for events whose only copy is deleted on success (worker telemetry, stalled-boot marker).
  // Resolves true only when gtag.js itself calls event_callback, i.e. after it dispatched the hit to GA4, within
  // CONFIRM_MS. Pushing into the local dataLayer is not enough: with gtag.js blocked or not loaded the callback
  // never runs. gtag.js also calls the callback when its own event_timeout expires without sending; that timeout is
  // set past CONFIRM_MS, so such a late call can never count as delivered.
  var CONFIRM_MS = 8000;
  function handoff(name, params) {
    return new Promise(function (resolve) {
      if (typeof window.gtag !== "function") { resolve(false); return; }
      var clean = sanitize(name, params);
      if (clean === null) { resolve(false); return; }
      clean = toWire(clean);
      clean.session_id = sessionId;
      clean.tv = TAXONOMY_VERSION;
      marketContext(clean);
      var done = false, timer = null;
      function finish(v) { if (done) return; done = true; if (timer !== null) clearTimeout(timer); resolve(v); }
      timer = setTimeout(function () { finish(false); }, CONFIRM_MS);
      clean.event_timeout = CONFIRM_MS + 4000;
      clean.event_callback = function () { finish(true); };
      try { window.gtag("event", name, clean); } catch (e) { finish(false); }
    });
  }

  function track(name, params) {
    // Legacy raw provider signal from app.js: song_started is now emitted once per
    // selection by providerPlaying(), so direct calls are ignored.
    if (name === "song_started") return false;
    if (has(DEDUPED, name)) {
      var key = name + "|" + ((params && (params.source || params.method)) || "");
      var t = now();
      if (has(lastSent, key) && t - lastSent[key] < DEDUPE_MS) return false;
      lastSent[key] = t;
    }
    return send(name, params);
  }

  function startSession() {
    sessionId = newSessionId();
    sessionStart = now();
    segment = 1;
    songsThisSession = 0;
    finished = false;
    hiddenAt = null;
    selection = null;
    playedKeys = {};
    roundIndex = 0;
    distinctRounds = 0;
    milestoneSent = false;
    repeatSent = false;
    funnel = loadFunnel();
    var t = now(), ret = "unknown", days = "unknown";
    if (funnel.ok) {
      ret = funnel.n > 0 ? "yes" : "no";
      if (funnel.last !== null) {
        var d = Math.floor(t / DAY) - Math.floor(funnel.last / DAY);
        days = d <= 0 ? "0" : d === 1 ? "1" : d <= 7 ? "2_7" : "8_plus";
      }
    }
    send("session_start", { return_session: ret, prior_sessions: funnel.ok ? funnel.n : undefined, days_since_last: days, resumed: false });
    if (funnel.ok) { funnel.n += 1; funnel.last = t; saveFunnel(); }
  }

  function hashKey(str) { // in-memory only, never sent; for distinct/replay detection
    var h = 5381;
    for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return String(h);
  }

  // app.js: a song was chosen and handed to the provider. Arms one activation slot.
  function songSelected(key) {
    selection = { key: hashKey(String(key || "")), t: now(), counted: false, answered: false };
    return true;
  }

  // app.js: provider failed on the selection (skip). Disarms; late "playing" signals are stale.
  function songFailed() {
    selection = null;
  }

  // app.js: provider reported "playing". Only the first one after a selection counts;
  // resume / buffering / stale repeats and signals with no selection are ignored.
  function providerPlaying() {
    if (!selection || selection.counted) return false;
    selection.counted = true;
    var ms = Math.max(0, now() - selection.t);
    roundIndex += 1;
    var replay = has(playedKeys, selection.key);
    if (!replay) { playedKeys[selection.key] = 1; distinctRounds += 1; }
    send("song_started", {});
    if (!funnel.f) { funnel.f = 1; saveFunnel(); send("first_round_playable", { ms_since_select: ms }); }
    send("round_playable", { round_index: roundIndex, distinct_index: distinctRounds, replay: replay, ms_since_select: ms });
    if (!replay && distinctRounds === 2 && !repeatSent) { repeatSent = true; send("repeat_play", { distinct_rounds: 2 }); }
    if (!replay && distinctRounds === 3 && !milestoneSent) { milestoneSent = true; send("rounds_milestone", { distinct_rounds: 3 }); }
    return true;
  }

  // app.js: the host answer is on screen. Only a deliberate reveal in a mode that
  // supports reveals is "reveal"; otherwise "auto". Once per selection.
  function answerDisplayed(opts) {
    if (!selection || selection.answered) return false;
    selection.answered = true;
    var reveal = !!(opts && opts.supportsReveal === true && opts.deliberate === true);
    return send("answer_displayed", { trigger: reveal ? "reveal" : "auto" });
  }

  // called by app.js on a user-initiated advance, for songs_per_session
  function songAdvanced() { songsThisSession += 1; }

  function finishSession() {
    if (finished) return; // visibilitychange + pagehide fire for the same hide: once per hidden episode
    finished = true;
    hiddenAt = now();
    send("session_finished", {
      songs_per_session: songsThisSession,
      session_duration_ms: now() - sessionStart,
      rounds_distinct: distinctRounds,
      segment: segment
    });
  }

  // Visible again (visibilitychange / pageshow). Within the timeout: same session,
  // next segment. After it: a new session.
  function resumeSession() {
    if (!finished) return;
    if (hiddenAt !== null && now() - hiddenAt > SESSION_TIMEOUT_MS) { startSession(); return; }
    finished = false;
    hiddenAt = null;
    segment += 1;
  }

  startSession();

  // SPEC-sw-health-telemetry CAP-2/CAP-3: on a good start, report a previous stalled boot and drain the
  // worker's outcome counters. Records are acknowledged only after they were handed to the provider.
  var STALL_KEY = "muzika-boot-stalled";
  var SW_EVENT = { repair: "sw_repair", offline_page: "sw_offline_page", retire: "sw_retire_generation" };
  function askWorker(worker, msg, ms) {
    return new Promise(function (resolve) {
      var done = false;
      function finish(v) { if (!done) { done = true; resolve(v); } }
      try {
        var ch = new MessageChannel();
        ch.port1.onmessage = function (e) { finish(e.data || null); };
        worker.postMessage(msg, [ch.port2]);
        setTimeout(function () { finish(null); }, ms);
      } catch (e) { finish(null); }
    });
  }
  // Marker written by the index.html watchdog: "<state>|<sw>", state "1" (not yet confirmed) or "live" (confirmed).
  function parseMark(mark) {
    var parts = String(mark).split("|");
    return { state: parts[0], sw: parts[1] || "none" };
  }
  function reportHealth() {
    if (typeof window.MuzikaApp !== "object" || typeof window.MuzikaScore !== "object") return Promise.resolve(false);
    var stalled = Promise.resolve();
    try {
      var mark = window.localStorage.getItem(STALL_KEY);
      if (mark) {
        var m = parseMark(mark);
        if (m.state === "live") window.localStorage.removeItem(STALL_KEY);
        else stalled = handoff("boot_stalled", { sw: m.sw, delivery: "deferred" }).then(function (ok) {
          try { if (ok && window.localStorage.getItem(STALL_KEY) === mark) window.localStorage.removeItem(STALL_KEY); } catch (e) { /* kept */ }
        });
      }
    } catch (e) { /* storage unavailable */ }
    var sw = window.navigator && window.navigator.serviceWorker;
    var worker = sw && sw.controller;
    if (!worker || typeof MessageChannel !== "function") { send("sw_status", { controlled: false }); return stalled.then(function () { return true; }); }
    var drained = askWorker(worker, { type: "mz-telemetry-take" }, 3000).then(function (reply) {
      send("sw_status", { sw: reply && reply.sw, controlled: true });
      var records = (reply && Array.isArray(reply.records)) ? reply.records : [];
      var token = reply && typeof reply.token === "string" ? reply.token : null;
      if (!token) return true;
      var jobs = records.map(function (r) {
        if (!r || !has(SW_EVENT, r.type)) return Promise.resolve(null);
        // The version of the worker that recorded the outcome, not the one draining it.
        var params = { sw: r.sw || "unknown", count: r.count };
        if (r.type === "repair") { params.result = r.result; params.trigger = r.trigger; params.missing = r.missing; }
        return handoff(SW_EVENT[r.type], params).then(function (ok) { return ok ? r.key : null; });
      });
      return Promise.all(jobs).then(function (keys) {
        var sent = keys.filter(function (k) { return k !== null; });
        return askWorker(worker, { type: "mz-telemetry-ack", token: token, sent: sent }, 3000);
      }).then(function () { return true; });
    });
    return Promise.all([stalled, drained]).then(function () { return true; });
  }
  if (window.addEventListener) window.addEventListener("load", function () { setTimeout(reportHealth, 1000); });

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") finishSession();
    else if (document.visibilityState === "visible") resumeSession();
  });
  window.addEventListener("pagehide", finishSession);
  window.addEventListener("pageshow", resumeSession);

  window.MuzikaAnalytics = {
    track: track,
    songAdvanced: songAdvanced,
    songSelected: songSelected,
    songFailed: songFailed,
    providerPlaying: providerPlaying,
    answerDisplayed: answerDisplayed,
    taxonomyVersion: TAXONOMY_VERSION,
    eventNames: function () { return Object.keys(EVENTS); },
    reportHealth: reportHealth,
    handoff: handoff,
    sanitize: sanitize,
    toWire: toWire,
    reservedParams: function () { return GA4_RESERVED.slice(); },
    paramNames: function () { var o = {}; Object.keys(EVENTS).forEach(function (n) { o[n] = Object.keys(EVENTS[n]); }); return o; }
  };
})();
