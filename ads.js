// ads.js — SPEC-viral-loop-phase2 v1.1 (CAP-3, CAP-4, CAP-5, and the late part of CAP-1).
// Remote config (one static JSON on our domain, with kill switches), the interstitial frequency gate, the rewarded
// daily cap, and the page side of the native channel MuzikaAdsNative (Android app only).
// AdMob does not serve inside the web layer: this file only DECIDES. Loading and showing happen in the app's native
// code, which also checks the user's consent (UMP canRequestAds) before every request. On iPhone and in a browser
// there is no native channel, so no rewarded or interstitial ad is ever shown there.
// Nothing here sends names, songs, seeds or links to analytics; events carry only the placement and the outcome.
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else if (root) api.boot(root);
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function () {
  "use strict";

  var CONFIG_URL = "/remote-config.json";
  var CONFIG_KEY = "muzika-remote-config-v1";
  var REWARDED_KEY = "muzika-rewarded-v1";
  var ADS_REMOVED_KEY = "muzika-ads-removed"; // phase 4 (subscription) sets it to "1"; nothing sets it today
  var FETCH_TIMEOUT_MS = 5000;
  var SHOW_ACK_MS = 1500; // the app answers "showing" fast; without an answer the next game starts anyway
  var PLACEMENTS = ["hint", "skip", "streak_shield"];
  var UNIT = /^ca-app-pub-\d{16}\/\d{10}$/;

  var DEFAULTS = {
    version: 1,
    ads_enabled: true,
    rewarded_enabled: false,          // v1.1: no rewarded button in the game until the owner picks a placement
    interstitial_enabled: true,
    landing_enabled: true,
    late_challenge_enabled: true,
    interstitial_every_n_games: 3,
    interstitial_min_seconds_between: 120,
    interstitial_max_per_session: 3,
    interstitial_skip_first_game: true,
    rewarded_daily_cap: 10,
    interstitial_unit: "",            // empty: no interstitial is ever loaded
    rewarded_units: { hint: "", skip: "", streak_shield: "" }
  };
  var BOOLS = ["ads_enabled", "rewarded_enabled", "interstitial_enabled", "landing_enabled", "late_challenge_enabled", "interstitial_skip_first_game"];
  var INTS = { version: [1, 1000], interstitial_every_n_games: [1, 50], interstitial_min_seconds_between: [0, 3600],
    interstitial_max_per_session: [0, 20], rewarded_daily_cap: [0, 100] };

  function has(o, k) { return o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k); }
  function copyDefaults() {
    var o = {};
    Object.keys(DEFAULTS).forEach(function (k) { o[k] = DEFAULTS[k]; });
    o.rewarded_units = { hint: "", skip: "", streak_shield: "" };
    return o;
  }

  // Every key is checked on its own: a wrong type, a value out of range or a malformed ad unit id is dropped and
  // the default stays. Unknown keys are ignored. Never throws.
  function sanitize(raw) {
    var c = copyDefaults();
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return c;
    BOOLS.forEach(function (k) { if (has(raw, k) && typeof raw[k] === "boolean") c[k] = raw[k]; });
    Object.keys(INTS).forEach(function (k) {
      var v = raw[k], r = INTS[k];
      if (has(raw, k) && typeof v === "number" && Math.floor(v) === v && v >= r[0] && v <= r[1]) c[k] = v;
    });
    if (has(raw, "interstitial_unit") && typeof raw.interstitial_unit === "string" && (raw.interstitial_unit === "" || UNIT.test(raw.interstitial_unit))) {
      c.interstitial_unit = raw.interstitial_unit;
    }
    if (has(raw, "rewarded_units") && raw.rewarded_units && typeof raw.rewarded_units === "object") {
      PLACEMENTS.forEach(function (p) {
        var v = raw.rewarded_units[p];
        if (typeof v === "string" && (v === "" || UNIT.test(v))) c.rewarded_units[p] = v;
      });
    }
    return c;
  }

  // CAP-4: interstitial gate. Pure, so the rules are tested without a browser.
  // In this product a "round" is one song and the result screen comes at the end of a GAME, so the only placement
  // is the host's "play again" after the result screen, and the cap counts finished games (spec v1.1 row 6).
  function createGate() {
    var s = { gamesFinished: 0, shown: 0, lastShownAt: null, lastShownGame: 0 };
    return {
      state: s,
      gameFinished: function () { s.gamesFinished++; },
      // flags: {adsRemoved, native} -> {show, reason}
      decide: function (cfg, now, flags) {
        flags = flags || {};
        if (!cfg.ads_enabled) return { show: false, reason: "ads_off" };
        if (!cfg.interstitial_enabled) return { show: false, reason: "interstitial_off" };
        if (flags.adsRemoved) return { show: false, reason: "ads_removed" };
        if (!flags.native) return { show: false, reason: "no_native" };
        if (!cfg.interstitial_unit) return { show: false, reason: "no_unit" };
        if (s.gamesFinished < 1) return { show: false, reason: "no_game" };
        if (cfg.interstitial_skip_first_game && s.gamesFinished < 2) return { show: false, reason: "first_game" };
        if (s.lastShownGame === s.gamesFinished) return { show: false, reason: "same_boundary" };
        if (s.gamesFinished - s.lastShownGame < cfg.interstitial_every_n_games) return { show: false, reason: "every_n" };
        if (s.shown >= cfg.interstitial_max_per_session) return { show: false, reason: "session_cap" };
        if (s.lastShownAt !== null && now - s.lastShownAt < cfg.interstitial_min_seconds_between * 1000) return { show: false, reason: "too_soon" };
        return { show: true, reason: null };
      },
      markShown: function (now) { s.shown++; s.lastShownAt = now; s.lastShownGame = s.gamesFinished; }
    };
  }

  function dayKey(d) {
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }
  // CAP-3 daily cap per device, counted only for rewarded ads that finished and paid out.
  function rewardedCount(storage, today) {
    try {
      var o = JSON.parse(storage.getItem(REWARDED_KEY) || "null");
      return o && o.day === today && typeof o.n === "number" ? o.n : 0;
    } catch (e) { return 0; }
  }
  function rewardedAdd(storage, today) {
    try { storage.setItem(REWARDED_KEY, JSON.stringify({ day: today, n: rewardedCount(storage, today) + 1 })); } catch (e) { /* cap stays local */ }
  }

  // The late part of CAP-1: the app read the install referrer after the first page had already opened. It sends the
  // address LinkGate built (own host, path "/", public keys only, ir=1). Returns null for anything else.
  function parseLate(url, origin) {
    var u;
    try { u = new URL(String(url)); } catch (e) { return null; }
    if (u.origin !== origin || (u.pathname !== "/" && u.pathname !== "")) return null;
    var p = u.searchParams;
    var medium = p.get("utm_medium");
    var hasChallenge = !!(p.get("seed") || p.get("c"));
    p.delete("ir"); // attribution is reported here, once; the challenge page must not report it again
    return { url: u.toString(), medium: medium, hasChallenge: hasChallenge };
  }

  function boot(win) {
    var doc = win.document;
    var storage = null;
    try { storage = win.localStorage; } catch (e) { storage = null; }
    var cfg = copyDefaults();
    try { if (storage) cfg = sanitize(JSON.parse(storage.getItem(CONFIG_KEY) || "null")); } catch (e) { cfg = copyDefaults(); }
    var gate = createGate();
    var nat = win.MuzikaAdsNative || null; // injected by the Android app only, for our own origin and main frame
    var interstitialReady = false;
    var pendingNext = null, ackTimer = null;
    var rewardedReady = {}, rewardedPending = {};

    function track(name, params) {
      try { if (win.MuzikaAnalytics) win.MuzikaAnalytics.track(name, params || {}); } catch (e) { /* never blocks */ }
    }
    function t(key) {
      var s = win.MuzikaLang && win.MuzikaLang.t ? win.MuzikaLang.t(key) : "";
      return s && s !== key ? s : "";
    }
    function post(msg) {
      if (!nat) return false;
      try { nat.postMessage(JSON.stringify(msg)); return true; } catch (e) { return false; }
    }
    function adsRemoved() {
      try { return !!storage && storage.getItem(ADS_REMOVED_KEY) === "1"; } catch (e) { return false; }
    }

    // CAP-5: fetched on every start with no-store, so a cached copy never holds back a kill switch.
    function loadConfig() {
      if (typeof win.fetch !== "function") return;
      var ctl = typeof win.AbortController === "function" ? new win.AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); }, FETCH_TIMEOUT_MS);
      win.fetch(CONFIG_URL, { cache: "no-store", credentials: "omit", signal: ctl ? ctl.signal : undefined })
        .then(function (res) { return res && res.ok ? res.json() : null; })
        .then(function (raw) {
          clearTimeout(timer);
          if (raw === null) return;
          cfg = sanitize(raw);
          try { if (storage) storage.setItem(CONFIG_KEY, JSON.stringify(cfg)); } catch (e) { /* in-memory copy still applies */ }
          if (!cfg.ads_enabled || !cfg.interstitial_enabled) interstitialReady = false;
        })
        .catch(function () { clearTimeout(timer); /* defaults or the stored copy stay */ });
    }

    function finishNext() {
      if (ackTimer) { clearTimeout(ackTimer); ackTimer = null; }
      var cb = pendingNext; pendingNext = null;
      if (cb) { try { cb(); } catch (e) { /* the game continues */ } }
    }

    function showLateOffer(late) {
      var box = doc.getElementById("lateChallenge");
      var text = doc.getElementById("lateChallengeText");
      var go = doc.getElementById("lateChallengePlay");
      var close = doc.getElementById("lateChallengeClose");
      if (!box || !go) return;
      if (text) text.textContent = t("lateChallengeText");
      go.textContent = t("lateChallengePlay") || go.textContent;
      if (close) {
        close.setAttribute("aria-label", t("lateChallengeClose") || "×");
        close.onclick = function () { box.hidden = true; };
      }
      go.onclick = function () { box.hidden = true; win.location.assign(late.url); };
      box.hidden = false; // a banner, not a dialog: a game that already started goes on
    }

    function onNative(ev) {
      var m;
      try { m = JSON.parse(ev && ev.data); } catch (e) { return; }
      if (!m || typeof m.type !== "string") return;
      switch (m.type) {
        case "interstitial_loaded": interstitialReady = true; break;
        case "interstitial_failed": interstitialReady = false; if (pendingNext) finishNext(); break; // no fill: continue silently
        case "interstitial_showing":
          if (ackTimer) { clearTimeout(ackTimer); ackTimer = null; }
          gate.markShown(Date.now());
          track("ad_interstitial_shown", { placement: "between_rounds" });
          break;
        case "interstitial_closed": interstitialReady = false; finishNext(); break;
        case "rewarded_loaded": if (PLACEMENTS.indexOf(m.placement) >= 0) rewardedReady[m.placement] = true; break;
        case "rewarded_failed": if (PLACEMENTS.indexOf(m.placement) >= 0) { rewardedReady[m.placement] = false; settleRewarded(m.placement, false); } break;
        case "rewarded_closed": if (PLACEMENTS.indexOf(m.placement) >= 0) { rewardedReady[m.placement] = false; settleRewarded(m.placement, m.earned === true); } break;
        case "late_referrer": {
          var late = parseLate(m.url, win.location.origin);
          if (!late) return;
          track("install_attributed", { medium: late.medium || "none", has_challenge: late.hasChallenge });
          if (late.hasChallenge && cfg.late_challenge_enabled) {
            if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", function () { showLateOffer(late); });
            else showLateOffer(late);
          }
          break;
        }
        default: break;
      }
    }

    function settleRewarded(placement, earned) {
      var cb = rewardedPending[placement];
      delete rewardedPending[placement];
      if (!cb) return;
      if (earned) rewardedAdd(storage, dayKey(new Date()));
      track("ad_rewarded_shown", { placement: placement, completed: earned });
      try { cb(earned); } catch (e) { /* the game continues */ }
    }

    function rewardedAllowed(placement) {
      return cfg.ads_enabled && cfg.rewarded_enabled && !adsRemoved() && !!nat && PLACEMENTS.indexOf(placement) >= 0 &&
        !!cfg.rewarded_units[placement] && rewardedCount(storage, dayKey(new Date())) < cfg.rewarded_daily_cap;
    }

    var api = {
      config: function () { return cfg; },
      hasNative: function () { return !!nat; },
      // score.js calls this when the result screen of a finished game opens: preload only if the next
      // "play again" may show an interstitial.
      gameFinished: function () {
        gate.gameFinished();
        if (!interstitialReady && gate.decide(cfg, Date.now(), { adsRemoved: adsRemoved(), native: !!nat }).show) {
          post({ type: "interstitial_load", unit: cfg.interstitial_unit });
        }
      },
      // score.js calls this on "play again" after the result screen. next() always runs exactly once.
      beforeNextGame: function (next) {
        var d = gate.decide(cfg, Date.now(), { adsRemoved: adsRemoved(), native: !!nat });
        if (!d.show || !interstitialReady || pendingNext) { next(); return; }
        pendingNext = next;
        if (!post({ type: "interstitial_show" })) { finishNext(); return; }
        ackTimer = setTimeout(finishNext, SHOW_ACK_MS);
      },
      // CAP-3 API, no button uses it yet (spec v1.1 row 7). done(earned) runs once; the reward is given only on true.
      rewarded: {
        available: function (p) { return rewardedAllowed(p) && rewardedReady[p] === true; },
        load: function (p) { if (rewardedAllowed(p) && !rewardedReady[p]) post({ type: "rewarded_load", placement: p, unit: cfg.rewarded_units[p] }); },
        show: function (p, done) {
          if (!api.rewarded.available(p) || rewardedPending[p]) { if (done) done(false); return false; }
          rewardedPending[p] = done || function () {};
          if (!post({ type: "rewarded_show", placement: p })) { settleRewarded(p, false); return false; }
          return true;
        }
      }
    };
    win.MuzikaAdsFlow = api;

    if (nat) {
      try { nat.onmessage = onNative; } catch (e) { nat = null; }
      post({ type: "hello" }); // lets the app answer (a late referrer may be waiting for the page)
    }
    loadConfig();
  }

  return { sanitize: sanitize, createGate: createGate, parseLate: parseLate, DEFAULTS: DEFAULTS, boot: boot,
    rewardedCount: rewardedCount, rewardedAdd: rewardedAdd, dayKey: dayKey };
});
