// modeController.js — integration glue for the optional game modes (gameModes.js + gameModesAdapter.js, MZ-206/216),
// event packs (eventPacks.js, MZ-207) and local session continuity (sessionStore.js, MZ-208).
// Rules: classic is the default and stays exactly as before (no gating, no extra taps). Nothing here plays audio,
// touches the network or sends song/team data anywhere; everything is local to this device.
(function () {
  "use strict";
  var G = window.MuzikaGameModes, A = window.MuzikaGameModesAdapter, P = window.MuzikaEventPacks, S = window.MuzikaSessionStore;
  var F = window.MuzikaGameFinale; // MZ-209 finale card + opt-in local achievements
  var $ = function (id) { return document.getElementById(id); };
  var els = {
    mode: $("gameModeSelect"), timerRow: $("timerRow"), timer: $("timerSelect"), pack: $("eventPackSelect"),
    packStatus: $("packStatus"), status: $("modeStatus"), resume: $("resumeBanner"), resumeYes: $("resumeYes"),
    resumeNew: $("resumeNew"), historyOptIn: $("historyOptIn"), historyList: $("historyList"), historyClear: $("historyClear"),
    historyEmpty: $("historyEmpty"), finale: $("finaleSlot")
  };
  if (!els.mode || !G || !A) return; // markup or modules missing: classic game only

  function t(key, vars) {
    var s = (window.MuzikaLang && window.MuzikaLang.t(key)) || key;
    if (vars) Object.keys(vars).forEach(function (k) { s = s.split("{" + k + "}").join(String(vars[k])); });
    return s;
  }
  function lang() { return (window.MuzikaLang && window.MuzikaLang.get && window.MuzikaLang.get()) || "he"; }
  function core() { return window.MuzikaMatchCore; }
  function scoreState() { var c = core(); return c ? c.getState() : null; }
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }

  // ------------------------------------------------------------------ settings (session config)
  var MODES = ["classic", "artist", "timed", "year", "decade", "tournament"];
  var MODE_KEYS = { classic: "modeClassic", artist: "modeArtist", timed: "modeTimed", year: "modeYear", decade: "modeDecade", tournament: "modeTournament" };
  var NEEDS_VERIFIED_YEAR = { year: 1, decade: 1, tournament: 1 }; // tournament rotates through year/decade rounds
  var cfg = { mode: "classic", seconds: 60, pack: null, packRound: 0, packSeed: 0 };

  var adapter = null, finished = null, roundMap = null, lastRound = null, tickTimer = 0, statusNote = "", noteTimer = 0;

  function hasVerifiedYears() {
    var pool = window.MuzikaApp && window.MuzikaApp.getEligiblePool ? window.MuzikaApp.getEligiblePool() : [];
    return pool.some(function (s) { return s && s.yearVerified === true && typeof s.year === "number"; });
  }
  function modeAvailable(m) { return !NEEDS_VERIFIED_YEAR[m] || hasVerifiedYears(); }

  function fillModeSelect() {
    els.mode.innerHTML = "";
    MODES.forEach(function (m) {
      var o = document.createElement("option");
      o.value = m;
      var ok = modeAvailable(m);
      o.textContent = t(MODE_KEYS[m]) + (ok ? "" : " (" + t("modeNeedsYears") + ")");
      o.disabled = !ok;
      els.mode.appendChild(o);
    });
    if (!modeAvailable(cfg.mode)) cfg.mode = "classic";
    els.mode.value = cfg.mode;
    els.timer.innerHTML = "";
    [30, 60, 90].forEach(function (n) {
      var o = document.createElement("option"); o.value = String(n); o.textContent = t("timerSeconds", { n: n }); els.timer.appendChild(o);
    });
    els.timer.value = String(cfg.seconds);
    els.timerRow.hidden = cfg.mode !== "timed";
  }
  function fillPackSelect() {
    if (!els.pack) return;
    els.pack.innerHTML = "";
    var none = document.createElement("option"); none.value = ""; none.textContent = t("packNone"); els.pack.appendChild(none);
    var list = P ? P.listPacks(lang()) : { ok: false };
    if (!list.ok && P) list = P.listPacks("en");
    (list.packs || []).forEach(function (p) {
      var o = document.createElement("option"); o.value = p.id; o.textContent = p.label; o.title = p.description; els.pack.appendChild(o);
    });
    els.pack.value = cfg.pack || "";
  }

  // ------------------------------------------------------------------ game modes (adapter)
  function teamCount() { var s = scoreState(); return s ? s.teamCount : 2; }
  function newAdapter() {
    stopTick();
    adapter = null; finished = null; roundMap = null;
    if (cfg.mode === "classic") { render(); return; }
    var conf = { mode: cfg.mode, teams: teamCount(), seed: 1 + Math.floor(Math.random() * 0xfffffff0) };
    if (cfg.mode === "timed") conf.seconds = cfg.seconds;
    try {
      adapter = A.create({ config: conf, now: now });
      adapter.startMatch();
      if (document.hidden) adapter.setVisible(false);
    } catch (e) {
      adapter = null; // e.g. one team in a competitive mode: stay classic, say why
      note(t("modeNeedsTeams"));
    }
    // A song may already be on screen: it becomes the first round of the new mode.
    var cur = window.MuzikaApp && window.MuzikaApp.getCurrentRound ? window.MuzikaApp.getCurrentRound() : null;
    if (adapter && cur) { startRound(cur.round, cur.song); if (cur.playing) onPlaying(cur.round); }
    render();
  }
  function meta(song) {
    return { eligible: true, title: song.title, artist: song.artist, year: song.year, yearVerified: song.yearVerified === true };
  }
  function closeRound() {
    if (!adapter) return;
    var v = adapter.view();
    if (v.phase !== "round") return;
    adapter.host({ action: v.played ? "end_round" : "skip" });
    if (adapter.view().phase === "round") adapter.host({ action: "end_round" }); // awarded but not "played" cannot happen; safety
    handleFinish();
  }
  function startRound(appRound, song) {
    lastRound = { round: appRound, song: song };
    if (!adapter) return;
    closeRound();
    if (adapter.view().phase === "finished") { render(); return; }
    var r = adapter.startRound(meta(song));
    roundMap = r.accepted ? { appRound: appRound, token: adapter.token() } : null;
    if (!r.accepted && r.reason === "metadata_unavailable") note(t("modeNoVerifiedYear"));
    render();
  }
  function onPlaying(appRound) {
    if (!adapter || !roundMap || roundMap.appRound !== appRound) return;
    adapter.provider({ type: "playing", token: roundMap.token });
    ensureTick();
    render();
  }
  function handleFinish() {
    if (!adapter) return;
    var v = adapter.view();
    if (v.phase === "finished" && !finished) {
      finished = { reason: v.finishReason };
      stopTick();
      completeMatch("finished");
    }
  }
  function ensureTick() {
    if (tickTimer || !adapter || cfg.mode !== "timed") return;
    tickTimer = window.setInterval(function () {
      if (!adapter) return stopTick();
      adapter.tick();
      handleFinish();
      render();
    }, 250);
  }
  function stopTick() { if (tickTimer) { window.clearInterval(tickTimer); tickTimer = 0; } }

  // score.js consults this before every +1 (classic: never called with an adapter, so always allowed).
  window.MuzikaModeHooks = {
    allowAward: function (team) {
      if (!adapter) return true;
      var v = adapter.view();
      if (v.phase === "finished") { note(t("modeOver")); return false; }
      if (v.phase !== "round") { note(t("waitForPlay")); return false; }
      var r = adapter.host({ action: "award", team: team });
      if (!r.accepted) {
        note(r.reason === "already_awarded" ? t("onePointPerSong") : r.reason === "duplicate_input" ? "" : t("waitForPlay"));
        return false;
      }
      handleFinish();
      render();
      return true;
    },
    onUndo: function () {
      if (!adapter) return;
      adapter.host({ action: "undo" }); // same-round undo frees the round for another award; older undos only fix the score
      render();
    }
  };

  // ------------------------------------------------------------------ event packs
  var planCache = null;
  function poolKey(pool) { return lang() + ":" + pool.length; }
  function makePlan(pool) {
    if (!P || !cfg.pack) return null;
    var res = P.plan({ packId: cfg.pack, songs: pool, uiLocale: lang(), seed: String(cfg.packSeed || 1) });
    return res;
  }
  function packProblem(res) {
    var r = res.reasonCodes || [];
    if (r.indexOf("CHILD_SAFE_METADATA_MISSING") !== -1) return t("packChildSafe");
    var have = res.coverage ? res.coverage.matched : 0;
    return t("packShort", { n: have });
  }
  function choosePack(id) {
    if (!id) { cfg.pack = null; cfg.packRound = 0; planCache = null; renderPack(""); persist(); render(); return; }
    var pool = window.MuzikaApp && window.MuzikaApp.getEligiblePool ? window.MuzikaApp.getEligiblePool() : [];
    cfg.pack = id; cfg.packRound = 0; cfg.packSeed = 1 + Math.floor(Math.random() * 1e9);
    var res = makePlan(pool);
    if (!res || !res.ok) {
      var msg = res ? packProblem(res) : "";
      cfg.pack = null; planCache = null; els.pack.value = "";
      renderPack(msg); persist(); render(); return;
    }
    planCache = { key: poolKey(pool), plan: res };
    renderPack(t("packRound", { n: 0, total: res.plannedRounds }) + " · " + res.description);
    persist(); render();
  }
  function currentPlan(pool) {
    if (!cfg.pack) return null;
    if (!planCache || planCache.key !== poolKey(pool)) {
      var res = makePlan(pool);
      if (!res || !res.ok) { endPack(res ? packProblem(res) : ""); return null; }
      planCache = { key: poolKey(pool), plan: res };
    }
    return planCache.plan;
  }
  function endPack(msg) {
    cfg.pack = null; cfg.packRound = 0; planCache = null;
    if (els.pack) els.pack.value = "";
    renderPack(msg || ""); note(msg || ""); persist();
  }
  // app.js asks for the next song while a pack is active. Returns an element of the given pool or null.
  function nextPackSong(pool, keyOf) {
    var plan = currentPlan(pool);
    if (!plan) return null;
    var byKey = {};
    pool.forEach(function (s) { byKey[String(s.youtubeId || s.providerTrackId || "") || keyOf(s)] = s; });
    while (cfg.packRound < plan.rounds.length) {
      var r = plan.rounds[cfg.packRound++];
      var s = byKey[r.songId];
      if (s) { packRoundType = r.roundType; persist(); render(); return s; }
    }
    endPack(t("packDone"));
    render();
    return null;
  }
  var packRoundType = null;
  window.MuzikaModes = { nextPackSong: nextPackSong };

  // ------------------------------------------------------------------ status line under the team bar
  function note(msg) {
    statusNote = msg || "";
    if (noteTimer) window.clearTimeout(noteTimer);
    if (statusNote) noteTimer = window.setTimeout(function () { statusNote = ""; render(); }, 3500);
    render();
  }
  function winnersText(v) {
    var s = scoreState(); if (!s) return "";
    var hi = Math.max.apply(null, s.scores.slice(0, s.teamCount));
    if (!(hi > 0)) return "";
    var w = []; for (var i = 0; i < s.teamCount; i++) if (s.scores[i] === hi) w.push(s.names[i]);
    return w.length === 1 ? t("winnerOne", { name: w[0] }) : t("winnerTie", { names: w.join(", ") });
  }
  function render() {
    if (!els.status) return;
    var parts = [];
    if (cfg.pack && planCache && cfg.packRound > 0) parts.push(t("packRound", { n: cfg.packRound, total: planCache.plan.plannedRounds }));
    if (adapter) {
      var v = adapter.view();
      if (v.phase === "finished") {
        parts.push(v.finishReason === "timer_expired" ? t("timeUp") : t("modeOver"));
        var w = winnersText(v); if (w) parts.push(w);
      } else {
        if (v.currentKind === "artist") parts.push(t("askArtist"));
        else if (v.currentKind === "year") parts.push(t("askYear"));
        else if (v.currentKind === "decade") parts.push(t("askDecade"));
        if (cfg.mode === "timed") {
          var sec = Math.ceil(v.remainingMs / 1000);
          parts.push("⏱ " + Math.floor(sec / 60) + ":" + ("0" + (sec % 60)).slice(-2));
        }
        if (cfg.mode === "tournament") parts.push(t("modeStage", { n: v.stage, total: v.totalStages }));
      }
    } else if (cfg.pack && packRoundType && packRoundType !== "classic") {
      parts.push(t(packRoundType === "artist" ? "askArtist" : packRoundType === "year" ? "askYear" : "askDecade"));
    }
    if (statusNote) parts.push(statusNote);
    var text = parts.join(" · ");
    if (els.status.textContent !== text) els.status.textContent = text;
    els.status.hidden = !text;
  }
  function renderPack(msg) { if (els.packStatus) els.packStatus.textContent = msg || ""; }

  // ------------------------------------------------------------------ session continuity (sessionStore)
  var store = null;
  try { store = S ? S.create({ storage: window.localStorage, now: Date.now }) : null; } catch (e) { store = null; }
  function groups(s) {
    var out = [];
    for (var i = 0; i < s.teamCount; i++) out.push({ name: s.names[i], custom: !!(s.customNames && s.customNames[i]) });
    return out;
  }
  var matchClosed = false; // the finished match was summarised; nothing to resume until a new match starts
  function completeMatch(outcome) {
    if (matchClosed) return;
    if (store) { persist(); store.complete({ outcome: outcome }); }
    matchClosed = true;
    if (outcome === "finished") showFinale();
    renderHistory();
  }

  // ------------------------------------------------------------------ finale (gameFinale.js): inline, dismissible card
  var tracker = null, finaleCtl = null;
  try { tracker = F ? F.createTracker({ storage: window.localStorage }) : null; } catch (e) { tracker = null; }
  function hideFinale() {
    if (finaleCtl) { finaleCtl.destroy(); finaleCtl = null; }
    if (els.finale) { els.finale.innerHTML = ""; els.finale.hidden = true; }
  }
  function showFinale() {
    var s = scoreState();
    if (!F || !els.finale || !s) return;
    hideFinale();
    var groups = [];
    for (var i = 0; i < s.teamCount; i++) groups.push({ name: s.names[i], score: s.scores[i] || 0 });
    var summary = { id: "m" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36), completed: true, groups: groups, completedAt: Date.now() };
    var ach = null;
    if (tracker && tracker.status().optIn) {
      var rec = tracker.record(summary);
      ach = { streak: rec.status.streak, unlocked: rec.newlyUnlocked };
    }
    var close = document.createElement("button");
    close.type = "button"; close.className = "finale-close"; close.textContent = "×";
    close.setAttribute("aria-label", t("tipDismiss"));
    close.addEventListener("click", hideFinale);
    els.finale.appendChild(close);
    finaleCtl = F.render(els.finale, summary, {
      lang: lang(), achievements: ach,
      // Intents only: replay = an explicit rematch tap; share = the existing honest score-share flow.
      onReplay: function () { hideFinale(); if (core()) core().requestRematch(function () { return true; }); },
      onShare: function () {
        hideFinale();
        var open = $("scoreOpenBtn"), btn = $("shareScoreBtn");
        if (open) open.click();
        if (btn) btn.click();
      }
    });
    if (!finaleCtl || !finaleCtl.ok) { hideFinale(); return; }
    els.finale.hidden = false;
  }
  function persist() {
    var s = scoreState();
    if (!store || !s || matchClosed) return;
    var app = window.MuzikaApp && window.MuzikaApp.getChallengeConfig ? window.MuzikaApp.getChallengeConfig() : {};
    store.save({
      config: {
        mode: cfg.mode, uiLang: lang(), songLang: lang(),
        filters: { decade: app.decade || null, newMode: !!app.newMode },
        groups: groups(s),
        opaque: { version: 1, data: { seconds: cfg.seconds, pack: cfg.pack || "", packRound: cfg.packRound, packSeed: cfg.packSeed || 0 } }
      },
      scores: s.scores.slice(0, s.teamCount),
      round: { index: cfg.packRound, total: planCache ? planCache.plan.plannedRounds : 0, target: s.target || 0 }
    }); // >8 teams or blocked storage: save refuses, the score itself is still kept by score.js
  }
  function meaningful(sess) {
    var sum = (sess.scores || []).reduce(function (a, b) { return a + b; }, 0);
    var d = sess.config && sess.config.opaque && sess.config.opaque.data;
    return sum > 0 || (sess.config && sess.config.mode !== "classic") || !!(d && d.pack);
  }
  function restore(sess) {
    var c = sess.config || {}, d = (c.opaque && c.opaque.data) || {};
    if (MODES.indexOf(c.mode) !== -1) cfg.mode = c.mode;
    if ([30, 60, 90].indexOf(d.seconds) !== -1) cfg.seconds = d.seconds;
    if (P && typeof d.pack === "string" && P.PACK_IDS.indexOf(d.pack) !== -1) {
      cfg.pack = d.pack; cfg.packSeed = typeof d.packSeed === "number" ? d.packSeed : 1; cfg.packRound = typeof d.packRound === "number" ? d.packRound : 0;
    }
  }
  function renderHistory() {
    if (!store || !els.historyList) return;
    var items = store.listHistory() || [];
    var optIn = !!store.analyticsView().historyOptIn;
    if (els.historyOptIn) els.historyOptIn.checked = optIn;
    els.historyList.innerHTML = "";
    items.forEach(function (h) {
      var li = document.createElement("li");
      var label = document.createElement("span");
      var d = new Date(h.completedAt);
      label.textContent = d.toLocaleDateString(lang()) + " · " + t(MODE_KEYS[h.mode] || "modeClassic") + " · " + h.scores.join(" : ");
      var del = document.createElement("button");
      del.type = "button"; del.className = "link-btn"; del.textContent = t("historyDelete");
      del.setAttribute("aria-label", t("historyDelete") + " " + label.textContent);
      del.addEventListener("click", function () { store.deleteOne(h.id); renderHistory(); });
      li.appendChild(label); li.appendChild(del); els.historyList.appendChild(li);
    });
    if (els.historyEmpty) els.historyEmpty.hidden = items.length > 0;
    if (els.historyClear) els.historyClear.hidden = items.length === 0;
  }

  // ------------------------------------------------------------------ wiring
  els.mode.addEventListener("change", function () {
    var m = els.mode.value;
    if (!modeAvailable(m)) { els.mode.value = cfg.mode; return; }
    cfg.mode = m; els.timerRow.hidden = m !== "timed";
    newAdapter(); persist();
  });
  els.timer.addEventListener("change", function () {
    var n = Number(els.timer.value); if ([30, 60, 90].indexOf(n) === -1) return;
    cfg.seconds = n; newAdapter(); persist();
  });
  if (els.pack) els.pack.addEventListener("change", function () { choosePack(els.pack.value); });
  window.addEventListener("muzika:roundstart", function (e) {
    var d = e.detail || {};
    if (!d.song) return;
    if (!cfg.pack) packRoundType = null;
    if (!modesFilled) { modesFilled = true; fillModeSelect(); }
    startRound(d.round, d.song); persist();
  });
  window.addEventListener("muzika:playing", function (e) { if (e.detail) onPlaying(e.detail.round); });
  window.addEventListener("muzika:matchrestart", function () { matchClosed = false; hideFinale(); newAdapter(); persist(); });
  window.addEventListener("muzika:matchcomplete", function () { completeMatch("finished"); });
  var lastTeams = teamCount();
  window.addEventListener("muzika:scorestate", function () {
    if (teamCount() !== lastTeams) { lastTeams = teamCount(); newAdapter(); }
    persist(); render();
  });
  document.addEventListener("visibilitychange", function () {
    if (adapter) { adapter.setVisible(!document.hidden); render(); }
  });
  var modesFilled = false;
  // lang.js switches language by setting <html lang>: relabel our options (pack labels come from eventPacks.js).
  if (typeof MutationObserver === "function") {
    new MutationObserver(function () { fillModeSelect(); fillPackSelect(); render(); renderHistory(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  }
  // One local opt-in covers both the results history (sessionStore) and the finale achievements (gameFinale tracker).
  if (els.historyOptIn) els.historyOptIn.addEventListener("change", function () {
    if (store) store.setHistoryOptIn(els.historyOptIn.checked);
    if (tracker) tracker.setOptIn(els.historyOptIn.checked);
    renderHistory();
  });
  if (els.historyClear) els.historyClear.addEventListener("click", function () { if (store) store.clearAll(); if (tracker) tracker.clear(); renderHistory(); });
  if (els.resumeYes) els.resumeYes.addEventListener("click", function () { els.resume.hidden = true; });
  if (els.resumeNew) els.resumeNew.addEventListener("click", function () {
    els.resume.hidden = true;
    completeMatch("abandoned");
    cfg.mode = "classic"; cfg.pack = null; cfg.packRound = 0; planCache = null; packRoundType = null;
    if (store) store.startNew();
    fillModeSelect(); fillPackSelect(); renderPack("");
    if (core() && core().startNewGame) core().startNewGame(); // fires matchrestart -> fresh classic match, persists
    matchClosed = false; newAdapter(); persist(); renderHistory();
  });

  // Boot: a resumable local session restores its setup (never audio) and offers an explicit new game.
  var loaded = store ? store.load() : { status: "unavailable" };
  if (loaded.status === "resumable" && loaded.session && meaningful(loaded.session)) {
    restore(loaded.session);
    if (els.resume) els.resume.hidden = false;
  }
  fillModeSelect(); fillPackSelect();
  newAdapter();
  renderHistory();
  render();
  // Exposed for tests/debugging only (no data leaves the page).
  window.MuzikaModeController = { config: function () { return JSON.parse(JSON.stringify(cfg)); }, view: function () { return adapter ? adapter.view() : null; } };
})();
