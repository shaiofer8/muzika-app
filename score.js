// score.js — פופאפ ניקוד קבוצות, עצמאי לגמרי מלוגיקת בחירת השירים ב-app.js.
(function () {
  "use strict";

  var STORAGE_KEY = "muzika-score-state-v1";
  var MIN_TEAMS = 1;
  var MAX_TEAMS = 12;
  var MAX_SCORE = 9999;
  var TARGETS = [0, 5, 10, 15, 20]; // 0 = no target (open-ended play)

  function t(key) {
    return (window.MuzikaLang && window.MuzikaLang.t(key)) || key;
  }

  function defaultName(idx) {
    return t("teamNamePrefix") + " " + (idx + 1);
  }

  function clampTeamCount(n) {
    return Math.min(MAX_TEAMS, Math.max(MIN_TEAMS, n));
  }

  function toCount(v, fallback) {
    var n = Number(v);
    if (typeof v === "boolean" || v === null || !isFinite(n)) return fallback;
    return Math.min(MAX_SCORE, Math.max(0, Math.floor(n)));
  }

  // Builds a safe state from anything that came out of storage (legacy v1 shape, new shape or garbage).
  function sanitize(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (typeof raw.teamCount !== "number" || !isFinite(raw.teamCount) || !Array.isArray(raw.scores)) return null;
    var n = clampTeamCount(Math.floor(raw.teamCount));
    var out = { teamCount: n, scores: [], names: [], customNames: [], configured: raw.configured === true, target: 0, rounds: 0, matchDone: false, undo: null };
    for (var i = 0; i < n; i++) {
      out.scores.push(toCount(raw.scores[i], 0));
      var nm = Array.isArray(raw.names) ? raw.names[i] : null;
      var custom = Array.isArray(raw.customNames) ? raw.customNames[i] === true : false;
      if (typeof nm === "string" && nm.trim()) {
        out.names.push(nm.slice(0, 40));
        out.customNames.push(custom);
      } else {
        out.names.push(defaultName(i));
        out.customNames.push(false);
      }
    }
    if (TARGETS.indexOf(raw.target) !== -1) out.target = raw.target;
    out.rounds = toCount(raw.rounds, 0);
    out.matchDone = raw.matchDone === true;
    var u = raw.undo;
    if (u && typeof u === "object" && Number.isInteger(u.idx) && u.idx >= 0 && u.idx < n &&
        Number.isInteger(u.prev) && Number.isInteger(u.next) && u.prev >= 0 && u.next >= 0 &&
        u.prev !== u.next && out.scores[u.idx] === u.next) {
      out.undo = { idx: u.idx, prev: u.prev, next: u.next };
    }
    return out;
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return sanitize(JSON.parse(raw));
    } catch (e) {
      return null; // localStorage לא זמין או נתון פגום — מתחילים מברירת מחדל
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      /* לא קריטי — הניקוד פשוט לא ישרוד רענון */
    }
    persist(); // MZ-225: the versioned session record (a failed write keeps the previous record)
  }

  var state = loadState() || { teamCount: 2, scores: [0, 0], names: [defaultName(0), defaultName(1)], customNames: [false, false], configured: false, target: 0, rounds: 0, matchDone: false, undo: null };

  // מוודא שמערך השמות מכסה בדיוק את מספר הקבוצות הנוכחית, בלי לדרוס שמות שכבר הוקלדו.
  function normalizeNames() {
    if (!Array.isArray(state.names)) state.names = [];
    if (!Array.isArray(state.customNames)) state.customNames = [];
    for (var i = 0; i < state.teamCount; i++) {
      if (typeof state.names[i] !== "string") state.names[i] = defaultName(i);
      if (typeof state.customNames[i] !== "boolean") state.customNames[i] = false;
    }
    state.names.length = state.teamCount;
    state.customNames.length = state.teamCount;
  }

  // ---- Match lifecycle (MZ-104): target, undo of the latest point, winner, rematch. No DOM in this block. ----
  var hooks = { change: function () {} };

  function track(name, params) {
    if (window.MuzikaAnalytics) window.MuzikaAnalytics.track(name, params);
  }

  function maxScore() {
    var m = 0;
    for (var i = 0; i < state.teamCount; i++) m = Math.max(m, state.scores[i] || 0);
    return m;
  }

  // Indexes of the winning teams: score reached the target and is the highest. Several => a tie. [] => not finished.
  function winners() {
    if (!state.target) return [];
    var m = maxScore();
    if (m < state.target) return [];
    var w = [];
    for (var i = 0; i < state.teamCount; i++) if ((state.scores[i] || 0) === m) w.push(i);
    return w;
  }

  function progress() {
    if (!state.target) return 0;
    return Math.min(1, maxScore() / state.target);
  }

  function changeScore(idx, delta, source) {
    if (!(idx >= 0 && idx < state.teamCount)) return false;
    if (live) return liveChange(idx, delta, source);
    if (!state.configured) {
      state.configured = true;
      state.scores = state.scores.slice(0, state.teamCount);
    }
    var prev = state.scores[idx] || 0;
    var next = Math.min(MAX_SCORE, Math.max(0, prev + delta));
    if (next === prev) return false; // no real mutation (e.g. minus at 0): nothing to undo either
    state.scores[idx] = next;
    state.undo = { idx: idx, prev: prev, next: next };
    // A match completes when a point first reaches the target (once per match, even if that point is undone and re-scored).
    var completed = !state.matchDone && winners().length > 0;
    if (completed) state.matchDone = true;
    saveState();
    hooks.change();
    if (delta > 0) track("team_point", { source: source || "popup", teams: state.teamCount });
    if (completed) { track("match_completed", { teams: state.teamCount, trigger: "target" }); onMatchComplete(); }
    else if (delta > 0 && typeof maybeOfferMidShare === "function") maybeOfferMidShare();
    return true;
  }

  // Reverts only the latest score change of the current match. Refuses (and drops the entry) if the score moved since.
  function undoLast() {
    if (live) return liveUndo();
    var u = state.undo;
    if (!u) return false;
    if (u.idx >= state.teamCount || state.scores[u.idx] !== u.next) {
      state.undo = null;
      saveState();
      hooks.change();
      return false;
    }
    state.scores[u.idx] = u.prev;
    state.undo = null;
    saveState();
    hooks.change();
    track("score_undo", { teams: state.teamCount });
    return true;
  }

  function setTarget(n) {
    if (TARGETS.indexOf(n) === -1) return false;
    state.target = n;
    if (winners().length) state.matchDone = true; // target moved below an existing score: no point reached it, so no completion event
    saveState();
    hooks.change();
    return true;
  }

  // SPEC-funnel-attribution CAP-3: one match_started per match on this page. In memory only, so a reload
  // that continues a saved match sends nothing new. A fresh 0-0 (reset/rematch/new mode match) re-arms it.
  var startedSent = false;
  function matchStarted() {
    if (startedSent) return;
    startedSent = true;
    var mode = (typeof modeCfg !== "undefined" && modeCfg && modeCfg.mode) || "classic";
    track("match_started", { teams: state.teamCount, mode: mode });
  }

  function zeroScores() {
    startedSent = false;
    for (var i = 0; i < state.teamCount; i++) state.scores[i] = 0;
    state.undo = null;
    state.matchDone = false;
    // A new match starts: the song round counter in app.js restarts with it.
    try {
      if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("muzika:matchrestart"));
    } catch (e) { /* never blocks scoring */ }
  }

  // Destructive actions run only when the user explicitly confirms; cancelling changes nothing (score, names, undo).
  function requestReset(confirmFn) {
    if (!confirmFn(t("resetConfirm"))) return false;
    if (live) restartLive();
    zeroScores();
    saveState();
    hooks.change();
    matchStarted();
    return true;
  }

  function requestRematch(confirmFn) {
    if (!confirmFn(t("rematchConfirm"))) return false;
    if (live) restartLive();
    zeroScores();
    state.rounds = Math.min(MAX_SCORE, (state.rounds || 0) + 1); // names, team count and target are kept
    saveState();
    hooks.change();
    track("match_rematch", { teams: state.teamCount, target: state.target });
    matchStarted();
    return true;
  }

  function startScoring() {
    // מתאים את מערך הניקוד לכמות הקבוצות הנוכחית — שומר ניקוד קיים לקבוצות שנשארות.
    var next = [];
    for (var i = 0; i < state.teamCount; i++) next.push(state.scores[i] || 0);
    state.scores = next;
    state.configured = true;
    if (state.undo && state.undo.idx >= state.teamCount) state.undo = null;
    normalizeNames();
    saveState();
  }

  window.MuzikaMatchCore = {
    sanitize: sanitize, getState: function () { return state; }, changeScore: changeScore, undoLast: undoLast,
    setTarget: setTarget, requestReset: requestReset, requestRematch: requestRematch, winners: winners,
    progress: progress, startScoring: startScoring, setTeamCount: function (n) { state.teamCount = clampTeamCount(n); },
    TARGETS: TARGETS
  };

  var els = {
    fab: document.getElementById("scoreOpenBtn"),
    overlay: document.getElementById("scoreOverlay"),
    closeBtn: document.getElementById("scoreCloseBtn"),
    setup: document.getElementById("scoreSetup"),
    teamCountValue: document.getElementById("teamCountValue"),
    minusBtn: document.getElementById("teamCountMinus"),
    plusBtn: document.getElementById("teamCountPlus"),
    startBtn: document.getElementById("startScoringBtn"),
    scoreboard: document.getElementById("scoreboard"),
    rows: document.getElementById("scoreRows"),
    reconfigureBtn: document.getElementById("reconfigureBtn"),
    resetBtn: document.getElementById("resetScoresBtn"),
    strip: document.getElementById("matchStrip"),
    statusText: document.getElementById("matchStatusText"),
    fill: document.getElementById("matchFill"),
    undoBtn: document.getElementById("undoBtn"),
    rematchBtn: document.getElementById("rematchBtn"),
    targetSelect: document.getElementById("matchTargetSelect"),
    popupUndo: document.getElementById("scoreUndoBtn"),
    popupRematch: document.getElementById("scoreRematchBtn")
  };

  // אם מבנה ה-DOM חסר (למשל מישהו ערך את index.html) — לא מפילים את שאר האתר.
  var required = [els.fab, els.overlay, els.closeBtn, els.setup, els.teamCountValue,
    els.minusBtn, els.plusBtn, els.startBtn, els.scoreboard, els.rows,
    els.reconfigureBtn, els.resetBtn, els.strip, els.statusText, els.fill, els.undoBtn,
    els.rematchBtn, els.targetSelect, els.popupUndo, els.popupRematch];
  if (required.indexOf(null) !== -1 || required.indexOf(undefined) !== -1) return;

  function renderStepper() {
    state.teamCount = Math.min(MAX_TEAMS, Math.max(minTeams(), state.teamCount));
    els.teamCountValue.textContent = state.teamCount;
    els.plusBtn.disabled = state.teamCount >= MAX_TEAMS; // the limit is shown, never silently truncated
    els.minusBtn.disabled = state.teamCount <= minTeams();
    if (mEls.limit) mEls.limit.hidden = state.teamCount < MAX_TEAMS;
  }

  function renderScoreboard() {
    normalizeNames();
    els.rows.innerHTML = "";
    for (var i = 0; i < state.teamCount; i++) {
      els.rows.appendChild(buildScoreRow(i));
    }
  }

  function buildScoreRow(idx) {
    var row = document.createElement("div");
    row.className = "score-row";

    var name = document.createElement("input");
    name.type = "text";
    name.className = "team-name-input";
    name.value = state.names[idx];
    name.setAttribute("aria-label", t("teamNameAriaPrefix") + " " + (idx + 1));
    name.setAttribute("maxlength", "40");
    name.addEventListener("input", function () {
      state.names[idx] = name.value;
      state.customNames[idx] = true;
      saveState();
      var label = name.value.trim() || defaultName(idx);
      minus.setAttribute("aria-label", t("teamMinusAriaPrefix") + " " + label);
      plus.setAttribute("aria-label", t("teamPlusAriaPrefix") + " " + label);
    });
    name.addEventListener("blur", function () {
      // אם השם נשאר ריק, חוזרים לברירת המחדל במקום להציג תווית ריקה.
      if (!name.value.trim()) {
        name.value = defaultName(idx);
        state.names[idx] = name.value;
        state.customNames[idx] = false;
        saveState();
      }
      renderMatch();
    });

    var controls = document.createElement("div");
    controls.className = "score-controls";

    var minus = document.createElement("button");
    minus.type = "button";
    minus.className = "score-btn minus";
    minus.textContent = "−";
    minus.setAttribute("aria-label", t("teamMinusAriaPrefix") + " " + state.names[idx]);
    minus.disabled = !!live; // a rules-engine match only moves forward (one point per round) and undoes the latest point
    minus.addEventListener("click", function () { changeScore(idx, -1); });

    var value = document.createElement("span");
    value.className = "score-value";
    value.textContent = state.scores[idx];

    var plus = document.createElement("button");
    plus.type = "button";
    plus.className = "score-btn plus";
    plus.textContent = "+";
    plus.setAttribute("aria-label", t("teamPlusAriaPrefix") + " " + state.names[idx]);
    plus.addEventListener("click", function () { changeScore(idx, 1); });
    value.setAttribute("aria-hidden", "true"); // the score is announced through the labelled group below
    controls.setAttribute("role", "group");

    controls.appendChild(minus);
    controls.appendChild(value);
    controls.appendChild(plus);
    row.appendChild(name);
    row.appendChild(controls);
    return row;
  }

  // Every state change (score, undo, reset, rematch, target) lands here and refreshes all views.
  hooks.change = function () {
    var valueEls = els.rows.querySelectorAll(".score-value");
    for (var i = 0; i < valueEls.length; i++) valueEls[i].textContent = state.scores[i] || 0;
    renderBar();
  };

  // spec-two-team-clarity CAP-1: the team bar on the main screen. 2-3 teams get a chip each with "+1";
  // 4 or more get one button that opens the score popup.
  var bar = document.getElementById("teamBar");
  function renderBar() {
    renderMatch();
    if (!bar) return;
    normalizeNames();
    bar.textContent = "";
    var n = state.teamCount;
    if (n > 3) {
      bar.className = "team-bar team-bar--many";
      var more = document.createElement("button");
      more.type = "button";
      more.className = "team-bar-more";
      more.textContent = t("teamsMore").replace("{n}", n);
      more.addEventListener("click", openModal);
      bar.appendChild(more);
      return;
    }
    bar.className = "team-bar team-bar--" + n;
    for (var i = 0; i < n; i++) {
      if (i > 0 && n === 2) {
        var vs = document.createElement("span");
        vs.className = "team-vs";
        vs.setAttribute("aria-hidden", "true");
        vs.textContent = "VS";
        bar.appendChild(vs);
      }
      bar.appendChild(buildChip(i));
    }
    fitNames();
  }

  function joinNames(idxs) {
    return idxs.map(function (i) { return state.names[i]; }).join(", ");
  }

  // Match strip under the team bar: target progress, winner, undo, rematch.
  function renderMatch() {
    var w = live ? ((live.view && live.view.winners) || []) : winners();
    var show = state.configured || state.target > 0 || !!state.undo;
    els.strip.hidden = !show;

    var text = "";
    if (w.length === 1) text = t("winnerOne").replace("{name}", state.names[w[0]]);
    else if (w.length > 1) text = t("winnerTie").replace("{names}", joinNames(w));
    else if (state.target) text = t("matchTargetN").replace("{n}", state.target) + " · " + maxScore() + "/" + state.target;
    else if (state.rounds) text = t("matchN").replace("{n}", state.rounds + 1);
    if (state.target && state.rounds && !w.length) text += " · " + t("matchN").replace("{n}", state.rounds + 1);
    if (live) text = liveStatusText();
    els.statusText.textContent = text;
    if (els.statusText.parentNode) els.statusText.parentNode.hidden = !text;
    els.fill.style.inlineSize = Math.round(progress() * 100) + "%";
    els.strip.classList.toggle("match-strip--won", w.length > 0);
    if (live) els.strip.hidden = false;

    var u = state.undo;
    var undoLabel = u
      ? t("undoAria").replace("{name}", state.names[u.idx]).replace("{delta}", (u.next > u.prev ? "+" : "−") + Math.abs(u.next - u.prev))
      : t("undoBtn");
    [els.undoBtn, els.popupUndo].forEach(function (b) {
      b.disabled = !u;
      b.setAttribute("aria-label", undoLabel);
    });
    els.rematchBtn.hidden = live ? !(live.view && live.view.phase === "finished") : w.length === 0;
    if (mEls.end) mEls.end.hidden = !live || (live.view && live.view.phase === "finished");
    els.targetSelect.disabled = !!live;
    els.popupRematch.disabled = !state.configured;
    els.targetSelect.value = String(state.target);
    if (typeof placeMidShare === "function") placeMidShare();
  }

  function buildTargetOptions() {
    els.targetSelect.textContent = "";
    TARGETS.forEach(function (n) {
      var o = document.createElement("option");
      o.value = String(n);
      o.textContent = n ? t("matchTargetN").replace("{n}", n) : t("matchTargetNone");
      els.targetSelect.appendChild(o);
    });
    els.targetSelect.value = String(state.target);
  }

  // Narrow screens: shrink a long team name gradually (from its CSS size down to 12px, never smaller); only then does the CSS ellipsis apply.
  var MIN_NAME_PX = 12;
  function fitNames() {
    if (!bar) return;
    var names = bar.querySelectorAll(".team-chip-name");
    for (var i = 0; i < names.length; i++) {
      var el = names[i];
      el.style.fontSize = "";
      var size = parseFloat(window.getComputedStyle(el).fontSize) || 14;
      while (size > MIN_NAME_PX && el.scrollWidth > el.clientWidth) {
        size = Math.max(MIN_NAME_PX, size - 0.5);
        el.style.fontSize = size + "px";
      }
    }
  }
  window.addEventListener("resize", fitNames);
  window.addEventListener("load", fitNames);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitNames);

  function buildChip(idx) {
    var chip = document.createElement("div");
    chip.className = "team-chip team-chip--" + idx;
    var info = document.createElement("button");
    info.type = "button";
    info.className = "team-chip-info";
    var name = document.createElement("span");
    name.className = "team-chip-name";
    name.textContent = state.names[idx];
    var score = document.createElement("span");
    score.className = "team-chip-score";
    score.textContent = state.scores[idx] || 0;
    info.appendChild(name);
    info.appendChild(score);
    info.addEventListener("click", openModal);
    var plus = document.createElement("button");
    plus.type = "button";
    plus.className = "team-chip-plus";
    plus.textContent = "+1";
    plus.dir = "ltr";
    plus.setAttribute("aria-label", t("teamPlusAriaPrefix") + " " + state.names[idx]);
    plus.addEventListener("click", function () {
      changeScore(idx, 1, "bar");
      // The bar was rebuilt by the change: keep keyboard focus on the same team's +1.
      var plusBtns = bar.querySelectorAll(".team-chip-plus");
      if (plusBtns[idx]) plusBtns[idx].focus();
      var s = bar.querySelectorAll(".team-chip-score")[idx];
      if (s) { s.classList.remove("bump"); void s.offsetWidth; s.classList.add("bump"); }
    });
    chip.appendChild(info);
    chip.appendChild(plus);
    return chip;
  }

  // ---- SPEC-growth-sharing CAP-2 / SPEC-growth-markets: result card, share message, finale share panel ----
  // The card shows the winning score and the songs played (decision 1); typed names only when switched on (decision 4).
  function cardStorage() { try { return window.localStorage; } catch (e) { return null; } }
  function cardNamesOn() { var C = window.MuzikaShareCard; return !!(C && C.namesOn(cardStorage())); }
  function songsPlayed() {
    try { var a = window.MuzikaApp; return a && a.getRound ? a.getRound() : 0; } catch (e) { return 0; }
  }
  function cardModel() {
    var C = window.MuzikaShareCard, core = window.MuzikaShareCore;
    var groups = [];
    for (var i = 0; i < state.teamCount; i++) groups.push({ name: state.names[i], score: state.scores[i] || 0, custom: !!state.customNames[i] });
    var ch = window.MuzikaChallenge;
    // A finished game cannot be reproduced by a fresh random seed: the card carries a challenge link only when this
    // game really is an active, matching challenge (or today's songs); otherwise the plain invite address.
    var activeLink = ch && ch.activeLink ? ch.activeLink({ beat: maxScore() }) : null;
    var kind = activeLink ? (ch.role === "daily" ? "daily" : "challenge") : "plain";
    var link = activeLink || (core ? core.WEB_URL : "");
    // SPEC-viral-loop-phase1 CAP-1: the picture prints the short form of the same challenge link.
    var shortLink = activeLink && ch.shortFromLink ? ch.shortFromLink(activeLink) : null;
    // SPEC-midgame-share-card CAP-3: until the match ends the card says who leads, not who won.
    return C.model({ t: t, lang: uiLang(), groups: groups, showNames: cardNamesOn(), songs: songsPlayed(), link: link, shortLink: shortLink, kind: kind, midgame: !state.matchDone });
  }
  function mediumOf(m) { return m.kind === "daily" ? "daily" : "score"; }
  function qrLink(m) { var core = window.MuzikaShareCore; return core && core.tagLink ? core.tagLink(m.link, "qr") : m.link; }
  function blobToBase64(blob) {
    return new Promise(function (resolve) {
      if (!blob || typeof FileReader !== "function") { resolve(""); return; }
      try {
        var fr = new FileReader();
        fr.onload = function () { var r = String(fr.result || ""); resolve(r.indexOf(",") > 0 ? r.slice(r.indexOf(",") + 1) : ""); };
        fr.onerror = function () { resolve(""); };
        fr.readAsDataURL(blob);
      } catch (e) { resolve(""); }
    });
  }
  function cardBlob(m) {
    var C = window.MuzikaShareCard;
    if (!C) return Promise.resolve(null);
    var withQr = Object.assign({}, m, { link: qrLink(m) });
    withQr.linkText = m.linkText; // the picture prints the short link (or the site); the QR carries the full link with utm_medium=qr
    return C.toBlob(document, withQr).catch(function () { return null; });
  }

  var scoreBusy = false;
  var scoreFallbackText = "";
  var CARD_VARIANT = "plum_v4"; // the card design in use; a new design or an experiment gets a new token (analytics.js)
  var matchDoneAt = null;       // when the last match ended, for the seconds from the result to the share tap

  // Last-resort manual panel (never auto-opens WhatsApp): the user copies, or taps WhatsApp deliberately.
  function showScoreFallback(text) {
    if (finaleVisible()) { showScoreboardStep(); focusDialog(); } // the manual-copy panel lives in the scoreboard
    scoreFallbackText = text;
    var panel = document.getElementById("scoreShareFallback");
    var field = document.getElementById("scoreShareFallbackText");
    if (field) field.value = text;
    if (panel) panel.hidden = false;
    if (field && field.focus) { try { field.focus(); field.select(); } catch (e) { /* ignore */ } }
  }

  // opts.moment (SPEC-midgame-share-card CAP-4): "midgame" from the strip; otherwise "finale" once the match is over,
  // "popup" for the score popup's share button before that.
  function shareScore(opts) {
    if (scoreBusy) return; // repeated taps must not double count
    var core = window.MuzikaShareCore;
    if (!core || !window.MuzikaShareCard) return;
    scoreBusy = true;
    var panel = document.getElementById("scoreShareFallback");
    if (panel) panel.hidden = true;
    var m = cardModel();
    // The message link is tagged as a score share (SPEC-funnel-attribution); the card image shows the clean link.
    var sentLink = core.tagLink ? core.tagLink(m.link, mediumOf(m)) : m.link;
    var message = m.link ? m.message.replace(m.link, sentLink) : m.message;
    // SPEC-viral-loop-phase1 CAP-2: what was shared and how fast after the game ended. Numbers and fixed tokens only.
    var moment = opts && opts.moment === "midgame" ? "midgame" : state.matchDone ? "finale" : "popup";
    var clickParams = { kind: m.kind, score: m.top, card_variant: CARD_VARIANT, moment: moment };
    if (matchDoneAt !== null) { var ms = Date.now() - matchDoneAt; if (ms >= 0 && ms <= 3600000) clickParams.ms_since_finish = ms; }
    var bridge = core.hasBridge && core.hasBridge();
    var canNative = typeof navigator.share === "function";
    var cardPromise = (bridge || canNative) ? cardBlob(m) : Promise.resolve(null);
    var sharePromise = cardPromise.then(function (blob) {
      if (bridge) {
        return blobToBase64(blob).then(function (b64) {
          return core.run({ source: "score", text: message, imageBase64: b64, showFallback: showScoreFallback, clickParams: clickParams });
        });
      }
      var files = [];
      if (blob && typeof File === "function") {
        try { files = [new File([blob], "muzika-score.png", { type: "image/png" })]; } catch (e) { files = []; }
      }
      return core.run({ source: "score", text: message, files: files, showFallback: showScoreFallback, clickParams: clickParams });
    }).then(function (outcome) {
      var status = document.getElementById("scoreShareStatus");
      if (status) status.textContent = outcome === "copied" ? t("shareCopied") : "";
      return outcome;
    });
    sharePromise.then(function () { scoreBusy = false; }, function () { scoreBusy = false; });
    return sharePromise;
  }

  // Finale share panel: card preview, copy link, messaging apps in the market's order, QR, names switch.
  var previewUrl = null;
  function revokePreview() {
    if (previewUrl && window.URL && URL.revokeObjectURL) { try { URL.revokeObjectURL(previewUrl); } catch (e) { /* ignore */ } }
    previewUrl = null;
  }
  function buildSharePanel() {
    var core = window.MuzikaShareCore;
    if (!core || !window.MuzikaShareCard) return null;
    var m = cardModel();
    var medium = mediumOf(m);
    var sentLink = core.tagLink ? core.tagLink(m.link, medium) : m.link;
    var message = m.link ? m.message.replace(m.link, sentLink) : m.message;
    var panel = document.createElement("div");
    panel.className = "mz-share-panel";

    var img = document.createElement("img");
    img.className = "mz-card-preview";
    img.alt = t("cardPreviewAlt");
    img.hidden = true;
    function renderPreview(model) {
      cardBlob(model).then(function (blob) {
        if (!blob || !window.URL || !URL.createObjectURL) return;
        revokePreview();
        previewUrl = URL.createObjectURL(blob);
        img.src = previewUrl;
        img.hidden = false;
      });
    }
    renderPreview(m);

    var tools = document.createElement("div");
    tools.className = "mz-share-tools";
    var copy = document.createElement("button");
    copy.type = "button";
    copy.className = "mzf-btn mz-share-copy";
    copy.textContent = t("copyLink");
    copy.addEventListener("click", function () {
      var clip = navigator.clipboard;
      track("link_copied", { source: "score" });
      if (clip && clip.writeText) {
        Promise.resolve(clip.writeText(sentLink)).then(function () { copy.textContent = t("shareCopied"); }, function () { showScoreFallback(message); });
      } else showScoreFallback(message);
    });
    tools.appendChild(copy);
    var market = window.MuzikaMarket ? window.MuzikaMarket.get() : null;
    var channels = window.MuzikaMarket ? window.MuzikaMarket.channelsFor(market) : ["whatsapp", "telegram", "sms"];
    channels.forEach(function (ch) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "mzf-btn mz-share-channel mz-ch-" + ch;
      b.textContent = t("via_" + ch);
      b.addEventListener("click", function () {
        var url = core.channelUrl ? core.channelUrl(ch, message, sentLink) : null;
        if (!url) return;
        track("share_channel_opened", { source: "score", channel: ch });
        window.open(url, "_blank", "noopener"); // the person still presses send in that app
      });
      tools.appendChild(b);
    });
    panel.appendChild(tools);

    var Q = window.MuzikaQR;
    var code = Q ? Q.encode(qrLink(m), { ecl: "M" }) : null;
    if (code) {
      var box = document.createElement("figure");
      box.className = "mz-qr";
      var cv = document.createElement("canvas");
      var px = 5;
      cv.width = cv.height = (code.size + 8) * px;
      cv.setAttribute("role", "img");
      cv.setAttribute("aria-label", t("qrCaption"));
      var ctx = cv.getContext && cv.getContext("2d");
      if (ctx) Q.draw(ctx, code, 0, 0, px, { dark: "#12082e", light: "#ffffff" });
      var cap = document.createElement("figcaption");
      cap.textContent = t("qrCaption");
      box.appendChild(cv);
      box.appendChild(cap);
      panel.appendChild(box);
      track("qr_shown", { kind: m.kind });
    }

    var anyCustom = state.customNames.some(function (c) { return c === true; });
    if (anyCustom) {
      var lab = document.createElement("label");
      lab.className = "mz-names-toggle";
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = cardNamesOn();
      cb.addEventListener("change", function () {
        window.MuzikaShareCard.setNamesOn(cardStorage(), cb.checked);
        track("card_names_toggled", { enabled: cb.checked });
        renderPreview(cardModel());
      });
      var span = document.createElement("span");
      span.textContent = t("showNames");
      lab.appendChild(cb);
      lab.appendChild(span);
      panel.appendChild(lab);
    }
    track("share_card_shown", { trigger: "finale", kind: m.kind });
    return { preview: img, tools: panel };
  }

  (function () {
    var wa = document.getElementById("scoreShareFallbackWa");
    var cp = document.getElementById("scoreShareFallbackCopy");
    var tr = function (n, p) { if (window.MuzikaAnalytics) window.MuzikaAnalytics.track(n, p); };
    if (wa) wa.addEventListener("click", function () {
      tr("share_fallback_opened", { source: "score", method: "whatsapp" });
      window.open(window.MuzikaShareCore.whatsappUrl(scoreFallbackText), "_blank", "noopener");
    });
    if (cp) cp.addEventListener("click", function () {
      var clip = navigator.clipboard;
      var field = document.getElementById("scoreShareFallbackText");
      if (clip && clip.writeText) {
        Promise.resolve(clip.writeText(scoreFallbackText)).then(function () { tr("share_copied", { source: "score", via: "manual_panel" }); cp.textContent = t("shareCopied"); }, function () { if (field) field.select(); });
      } else if (field) field.select();
    });
  })();

  // ---- SPEC-midgame-share-card: one quiet offer of the result card during a match ----
  // After a +1 from the fifth song on: a slim strip in the match row under the team bar (never over the player). Once per match; gone on
  // close, after a share, when the song after the next one starts, at the finale or on a reset. Two closes in a row:
  // 7 days off.
  var MID_SHARE_ROUND = 5;
  var MID_SHARE_KEY = "muzika-midshare-v1";
  var MID_SHARE_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
  var midShareOffered = false;   // this match (in memory: a reload of a saved match may offer it once more)
  var midShareEl = null, midShareLabel = null, midShareCloseBtn = null;
  function midSharePrefs() {
    try {
      var o = JSON.parse(window.localStorage.getItem(MID_SHARE_KEY) || "null");
      if (o && typeof o === "object") return { closes: Math.max(0, Math.min(9, Number(o.closes) || 0)), until: Number(o.until) || 0 };
    } catch (e) { /* storage off: treat as fresh */ }
    return { closes: 0, until: 0 };
  }
  function saveMidSharePrefs(p) { try { window.localStorage.setItem(MID_SHARE_KEY, JSON.stringify(p)); } catch (e) { /* best effort */ } }
  function hideMidShare() {
    if (!midShareEl) return;
    midShareEl.hidden = true;
    placeMidShare();
  }
  function buildMidShare() {
    if (midShareEl) return midShareEl;
    // Inside the match strip, in the free space beside "undo" (placeMidShare): the row already exists once a point is
    // scored, so the strip does not push "next" down the screen, and "undo" never moves (a wrong point is undone
    // right after a +1, exactly when the strip appears).
    var anchor = els.strip;
    if (!anchor || typeof anchor.appendChild !== "function") return null;
    var box = document.createElement("div");
    box.className = "mid-share";
    box.id = "midShare";
    box.setAttribute("role", "group");
    box.hidden = true;
    var go = document.createElement("button");
    go.type = "button";
    go.className = "mid-share-btn";
    var ico = document.createElement("span");
    ico.className = "mz-ico mz-ico--share";
    ico.setAttribute("aria-hidden", "true");
    var label = document.createElement("span");
    label.className = "mid-share-label";
    go.appendChild(ico);
    go.appendChild(label);
    var close = document.createElement("button");
    close.type = "button";
    close.className = "mid-share-close";
    close.textContent = "\u00d7";
    go.addEventListener("click", function () {
      hideMidShare();
      saveMidSharePrefs({ closes: 0, until: 0 });
      shareScore({ moment: "midgame" });
    });
    close.addEventListener("click", function () {
      hideMidShare();
      var p = midSharePrefs();
      p.closes += 1;
      if (p.closes >= 2) { p.until = Date.now() + MID_SHARE_SNOOZE_MS; p.closes = 0; }
      saveMidSharePrefs(p);
      track("share_offer_dismissed", { moment: "midgame" });
    });
    box.appendChild(go);
    box.appendChild(close);
    anchor.appendChild(box);
    midShareEl = box;
    midShareLabel = label;
    midShareCloseBtn = close;
    return box;
  }
  function labelMidShare() {
    if (!midShareEl) return;
    midShareEl.setAttribute("aria-label", t("midShareBtn"));
    midShareLabel.textContent = t("midShareBtn");
    midShareLabel.parentNode.title = t("midShareBtn");
    midShareCloseBtn.setAttribute("aria-label", t("midShareClose"));
    midShareCloseBtn.title = t("midShareClose");
  }
  // "undo" sits at the start of the row when the row has no status text, and at its end when it has one (the status
  // fills the space before it). So the strip either takes the free space after "undo", or takes the status's place
  // for as long as it shows (the status comes back with it gone). Either way "undo" keeps its exact place, in RTL and
  // LTR, and the row keeps its height (the strip is never taller than "undo").
  function placeMidShare() {
    if (!midShareEl || !midShareEl.style) return;
    var status = els.statusText && els.statusText.parentNode;
    var hasStatus = !!status && status !== els.strip && !!els.statusText.textContent;
    var on = !midShareEl.hidden;
    midShareEl.style.order = hasStatus ? "-1" : "1";
    midShareEl.setAttribute("data-place", hasStatus ? "status" : "after-undo");
    if (hasStatus) status.hidden = on;
  }
  function maybeOfferMidShare() {
    if (midShareOffered || state.matchDone || maxScore() < 1) return;
    if (!window.MuzikaShareCore || !window.MuzikaShareCard) return;
    var round = songsPlayed();
    if (!(round >= MID_SHARE_ROUND)) return;
    if (finaleVisible()) return;
    if (midSharePrefs().until > Date.now()) return;
    var box = buildMidShare();
    if (!box) return;
    midShareOffered = true;
    midShareSongs = 0;
    labelMidShare();
    box.hidden = false;
    placeMidShare();
    track("share_offer_shown", { moment: "midgame", round_index: round });
  }
  // The host usually taps +1 and then "next" right away, so the strip stays through the next song and goes when the
  // song after it starts.
  var midShareSongs = 0;
  window.addEventListener("muzika:songselected", function (e) {
    if (e && e.detail && e.detail.auto) return;
    if (!midShareEl || midShareEl.hidden) return;
    midShareSongs += 1;
    if (midShareSongs >= 2) hideMidShare();
  });
  // A fresh 0-0 is a new match: it may offer the card once more.
  window.addEventListener("muzika:matchrestart", function () { midShareOffered = false; hideMidShare(); });

  function showSetupStep() {
    hideFinale();
    els.setup.hidden = false;
    els.scoreboard.hidden = true;
    buildModeOptions();
    renderStepper();
  }

  function showScoreboardStep() {
    hideFinale();
    els.setup.hidden = true;
    els.scoreboard.hidden = false;
    renderScoreboard();
  }

  // ---- Dialog behaviour (MZ-202): focus moves in, is trapped, content behind is inert, Escape/Back close, focus returns to the opener. ----
  var opener = null;
  var openerKey = null;
  var inertSaved = [];
  var historyPushed = false;
  var FOCUSABLE = "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex='-1'])";

  function visibleFocusables() {
    var list = els.overlay.querySelectorAll(FOCUSABLE);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var hiddenUp = false;
      for (var p = el; p && p !== els.overlay; p = p.parentElement) {
        if (p.hidden) { hiddenUp = true; break; }
        // content of a closed <details> is not focusable (its own <summary> is)
        if (p.tagName === "DETAILS" && !p.open && p !== el && !(el.tagName === "SUMMARY" && el.parentElement === p)) { hiddenUp = true; break; }
      }
      if (!hiddenUp) out.push(el);
    }
    return out;
  }

  function setBackgroundInert(on) {
    if (on) {
      inertSaved = [];
      var kids = document.body.children;
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        if (k === els.overlay || k.tagName === "SCRIPT" || k.tagName === "NOSCRIPT" || k.contains(els.overlay)) continue;
        if (k.inert) continue;
        k.inert = true;
        k.setAttribute("aria-hidden", "true");
        inertSaved.push(k);
      }
    } else {
      inertSaved.forEach(function (k) { k.inert = false; k.removeAttribute("aria-hidden"); });
      inertSaved = [];
    }
  }

  function focusDialog() {
    var target = null;
    if (finaleVisible()) target = mEls.finale.querySelector("button");
    else if (!els.scoreboard.hidden) target = els.rows.querySelector(".score-btn.plus");
    else if (!els.setup.hidden) target = els.startBtn;
    if (!target) target = els.closeBtn;
    try { target.focus(); } catch (e) { /* ignore */ }
  }

  function openModal() {
    if (!els.overlay.hidden) return;
    opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : els.fab;
    openerKey = null;
    if (bar && bar.contains(opener)) {
      var cls = opener.classList.contains("team-bar-more") ? ".team-bar-more" : ".team-chip-info";
      openerKey = { sel: cls, idx: Array.prototype.indexOf.call(bar.querySelectorAll(cls), opener) };
    }
    els.overlay.hidden = false;
    document.body.classList.add("modal-open");
    setBackgroundInert(true);
    if (window.MuzikaAds) window.MuzikaAds.show();
    renderMatch();
    if (state.configured) {
      showScoreboardStep();
    } else {
      showSetupStep();
    }
    try { history.pushState({ muzikaScore: 1 }, ""); historyPushed = true; } catch (e) { historyPushed = false; }
    focusDialog();
  }

  function closeModal(fromPop) {
    if (els.overlay.hidden) return;
    var back = opener;
    renderBar();
    els.overlay.hidden = true;
    document.body.classList.remove("modal-open");
    setBackgroundInert(false);
    if (window.MuzikaAds) window.MuzikaAds.hide();
    if (historyPushed) {
      historyPushed = false;
      if (!fromPop) { try { if (history.state && history.state.muzikaScore) history.back(); } catch (e) { /* ignore */ } }
    }
    opener = null;
    // The opener may have been rebuilt (team bar): fall back to the equivalent control, never to <body>.
    var f = back && document.contains(back) && !back.disabled ? back : null;
    if (!f && openerKey && bar) f = bar.querySelectorAll(openerKey.sel)[Math.max(0, openerKey.idx)] || bar.querySelector(openerKey.sel);
    if (!f) f = (bar && bar.querySelector(".team-chip-info, .team-bar-more")) || els.fab;
    if (f && f.focus) { try { f.focus(); } catch (e) { /* ignore */ } }
  }

  function focusFirstPlus() {
    var b = bar && bar.querySelector(".team-chip-plus, .team-bar-more");
    if (b) b.focus();
  }

  function doUndo(fromPopup) {
    undoLast();
    // The undo button just became disabled: hand keyboard focus to something usable.
    if (fromPopup) { els.popupRematch.disabled ? els.closeBtn.focus() : els.popupRematch.focus(); } else focusFirstPlus();
  }

  function doRematch() {
    if (requestRematch(function (m) { return window.confirm(m); })) {
      if (!els.overlay.hidden) els.popupRematch.focus(); else focusFirstPlus();
    }
  }

  els.fab.addEventListener("click", openModal);
  els.closeBtn.addEventListener("click", function () { closeModal(false); });
  els.overlay.addEventListener("click", function (e) {
    if (e.target === els.overlay) closeModal(false);
  });
  document.addEventListener("keydown", function (e) {
    if (els.overlay.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); closeModal(false); return; }
    if (e.key !== "Tab") return;
    var f = visibleFocusables();
    if (!f.length) { e.preventDefault(); return; }
    var first = f[0], last = f[f.length - 1], cur = document.activeElement;
    if (!els.overlay.contains(cur)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
  });
  window.addEventListener("popstate", function () {
    if (!els.overlay.hidden && historyPushed) { historyPushed = false; closeModal(true); }
  });

  els.minusBtn.addEventListener("click", function () {
    state.teamCount = Math.max(minTeams(), clampTeamCount(state.teamCount - 1));
    renderStepper();
  });
  els.plusBtn.addEventListener("click", function () {
    state.teamCount = clampTeamCount(state.teamCount + 1);
    renderStepper();
  });

  els.startBtn.addEventListener("click", function () {
    if (!planPack()) { installFilter(); return; } // not enough songs for the pack: explained in the setup, nothing starts
    endLive();
    startScoring();
    if (modeCfg.mode !== "classic") {
      zeroScores();           // a rules-engine match always starts at 0-0
      state.target = 0;
      beginLive([]);
    } else {
      installFilter();
    }
    saveState();
    // A classic re-setup keeps the running score: only a match still at 0-0 counts as started here.
    if (!state.matchDone && state.scores.every(function (v) { return v === 0; })) matchStarted();
    showScoreboardStep();
    renderMatch();
    focusDialog(); // the start button just disappeared: keep focus inside the dialog
  });

  document.getElementById("shareScoreBtn").addEventListener("click", shareScore);

  els.reconfigureBtn.addEventListener("click", function () {
    showSetupStep();
    focusDialog();
  });

  els.resetBtn.addEventListener("click", function () {
    requestReset(function (m) { return window.confirm(m); });
  });

  els.undoBtn.addEventListener("click", function () { doUndo(false); });
  els.popupUndo.addEventListener("click", function () { doUndo(true); });
  els.rematchBtn.addEventListener("click", doRematch);
  els.popupRematch.addEventListener("click", doRematch);
  els.targetSelect.addEventListener("change", function () {
    setTarget(parseInt(els.targetSelect.value, 10));
  });

  // =====================================================================
  // MZ-225: optional game modes, event packs, local resume and finale wired into the real UI.
  // Classic two-team play needs none of this: with the default setup nothing below is active (live === null).
  // =====================================================================
  var MODE_KEYS = { classic: "modeClassic", artist: "modeArtist", year: "modeYear", decade: "modeDecade", timed: "modeTimed", tournament: "modeTournament" };
  var MODE_ORDER = ["classic", "artist", "year", "decade", "timed", "tournament"];
  var TIMER_CHOICES = [30, 60, 90];
  var modeCfg = { mode: "classic", seconds: 60, pack: "" };
  var live = null;          // { adapter, base:[..], view, timer, startedAt } while a non-classic match runs
  var packKeys = null;      // { "artist|title": 1 } restriction chosen through an event pack (null = whole catalog)
  var pendingResume = null; // a resumable stored session waiting for the user's decision (persist is paused)
  var sessionStore = null;
  try { if (window.MuzikaSessionStore) sessionStore = window.MuzikaSessionStore.create({ storage: window.localStorage, now: function () { return Date.now(); } }); } catch (e) { sessionStore = null; }
  var statusTimer = null;

  var mEls = {
    mode: document.getElementById("gameModeSelect"), modeNote: document.getElementById("modeNote"),
    timerRow: document.getElementById("timerRow"), timer: document.getElementById("timerSelect"),
    pack: document.getElementById("eventPackSelect"), packNote: document.getElementById("packNote"),
    limit: document.getElementById("teamsLimitNote"), end: document.getElementById("endGameBtn"),
    finale: document.getElementById("scoreFinale"), status: document.getElementById("modeStatus"),
    banner: document.getElementById("resumeBanner"), detail: document.getElementById("resumeDetail"),
    yes: document.getElementById("resumeYesBtn"), no: document.getElementById("resumeNewBtn")
  };
  var finaleCtl = null;

  function appApi() { return window.MuzikaApp || {}; }
  function uiLang() { return (window.MuzikaLang && window.MuzikaLang.get && window.MuzikaLang.get()) || "he"; }
  function songKeyOf(s) { return s.artist + "|" + s.title; }

  function say(msg, sticky) {
    if (!mEls.status) return;
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
    mEls.status.textContent = msg || "";
    mEls.status.hidden = !msg;
    if (msg && !sticky) statusTimer = setTimeout(function () { mEls.status.hidden = true; mEls.status.textContent = ""; }, 4000);
  }

  function verifiedYearSongs() {
    var list = appApi().getPlayableSongs ? appApi().getPlayableSongs() : [];
    return list.filter(function (s) { return s.yearVerified === true && typeof s.year === "number"; }).length;
  }
  function modeAvailable(mode) {
    if (mode === "year" || mode === "decade" || mode === "tournament") return verifiedYearSongs() >= 2;
    return true;
  }

  function buildModeOptions() {
    if (!mEls.mode) return;
    mEls.mode.textContent = "";
    var blocked = false;
    MODE_ORDER.forEach(function (m) {
      var o = document.createElement("option");
      o.value = m;
      o.textContent = t(MODE_KEYS[m]);
      if (!modeAvailable(m)) { o.disabled = true; blocked = true; }
      mEls.mode.appendChild(o);
    });
    if (!modeAvailable(modeCfg.mode)) modeCfg.mode = "classic";
    mEls.mode.value = modeCfg.mode;
    if (mEls.modeNote) { mEls.modeNote.hidden = !blocked; mEls.modeNote.textContent = blocked ? t("modeUnavailable") : ""; }
    if (mEls.timer) {
      mEls.timer.textContent = "";
      TIMER_CHOICES.forEach(function (n) {
        var o = document.createElement("option");
        o.value = String(n);
        o.textContent = t("timerOption").replace("{n}", n);
        mEls.timer.appendChild(o);
      });
      mEls.timer.value = String(modeCfg.seconds);
    }
    if (mEls.timerRow) mEls.timerRow.hidden = modeCfg.mode !== "timed";
    buildPackOptions();
  }

  function buildPackOptions() {
    if (!mEls.pack) return;
    mEls.pack.textContent = "";
    var none = document.createElement("option");
    none.value = "";
    none.textContent = t("packNone");
    mEls.pack.appendChild(none);
    var P = window.MuzikaEventPacks;
    var lp = P && P.listPacks ? P.listPacks(uiLang()) : null;
    if (lp && lp.ok) lp.packs.forEach(function (p) {
      var o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.label;
      mEls.pack.appendChild(o);
    });
    mEls.pack.value = modeCfg.pack;
    if (mEls.pack.value !== modeCfg.pack) { modeCfg.pack = ""; mEls.pack.value = ""; }
  }

  function minTeams() { return modeCfg.mode === "classic" ? MIN_TEAMS : 2; }

  // Event pack: the planner decides eligibility on the real, already-eligible local pool. Never applied silently when insufficient.
  function planPack() {
    packKeys = null;
    if (mEls.packNote) { mEls.packNote.hidden = true; mEls.packNote.textContent = ""; }
    if (!modeCfg.pack) return true;
    var P = window.MuzikaEventPacks, songs = appApi().getPlayableSongs ? appApi().getPlayableSongs() : [];
    var lang = uiLang();
    var recs = songs.map(function (s) {
      return { title: s.title, artist: s.artist, youtubeId: s.youtubeId, year: s.yearVerified === true ? s.year : undefined, lang: lang, childSafe: s.childSafe, childSafeVerified: s.childSafeVerified };
    });
    var res = P ? P.plan({ packId: modeCfg.pack, uiLocale: lang, songs: recs, seed: String(Date.now()) }) : { ok: false };
    if (!res.ok || !res.rounds.length) {
      if (mEls.packNote) { mEls.packNote.hidden = false; mEls.packNote.textContent = t("packInsufficient"); }
      return false;
    }
    packKeys = {};
    res.rounds.forEach(function (r) { packKeys[r.artist + "|" + r.title] = 1; });
    return true;
  }

  function installFilter() {
    if (!appApi().setPoolFilter) return;
    if (!packKeys && !live) { appApi().setPoolFilter(null); return; }
    appApi().setPoolFilter(function (song) {
      if (packKeys && !packKeys[songKeyOf(song)]) return false;
      if (live) {
        var k = live.adapter.view().nextKind;
        if (k === "year" || k === "decade") return song.yearVerified === true && typeof song.year === "number";
      }
      return true;
    });
  }

  // ---- live (non-classic) match ----
  function monotonicNow() { return Math.floor(window.performance && performance.now ? performance.now() : Date.now()); }

  function endLive() {
    if (live && live.timer) clearInterval(live.timer);
    live = null;
  }

  function beginLive(base) {
    var A = window.MuzikaGameModesAdapter;
    endLive();
    if (modeCfg.mode === "classic" || !A) { installFilter(); return true; }
    var cfg = { mode: modeCfg.mode, teams: state.teamCount, seed: (Date.now() % 4294967295) + 1 };
    if (modeCfg.mode === "timed") cfg.seconds = modeCfg.seconds;
    var adapter;
    try { adapter = A.create({ config: cfg, now: monotonicNow }); } catch (e) { modeCfg.mode = "classic"; installFilter(); return false; }
    live = { adapter: adapter, base: base || [], view: null, timer: null };
    state.target = 0; // non-classic matches end by their own rules; the classic target does not apply
    var r = adapter.startMatch();
    live.view = r.view;
    // A song is already on screen: it becomes round 1 (and is "playing" when the provider already said so), so scoring works at once.
    var cur = appApi().getCurrentSongMeta ? appApi().getCurrentSongMeta() : null;
    if (cur) {
      var r1 = adapter.startRound(cur);
      if (r1.accepted) {
        live.view = r1.view;
        if (appApi().getPlayState && appApi().getPlayState() === "playing") live.view = adapter.provider({ type: "playing", token: adapter.token() }).view;
      }
    }
    if (modeCfg.mode === "timed") live.timer = setInterval(liveTick, 500);
    installFilter();
    applyLiveScores(live.view.scores);
    return true;
  }

  function applyLiveScores(scores) {
    for (var i = 0; i < state.teamCount; i++) state.scores[i] = Math.min(MAX_SCORE, (live.base[i] || 0) + (scores[i] || 0));
  }

  function liveTick() {
    if (!live) return;
    var r = live.adapter.tick();
    if (r.accepted) handleLive(r); else renderMatch();
    var v = live.adapter.view();
    if (v.phase === "round" && modeCfg.mode === "timed") renderMatch();
  }

  function handleLive(r) {
    if (!live || !r) return r;
    live.view = r.view;
    if (!r.accepted) return r;
    if (r.host && r.host.score) applyLiveScores(r.host.score.scores);
    var effects = r.effects || [];
    var award = effects.filter(function (e) { return e.type === "POINT_AWARDED"; })[0];
    if (award) { var cur = state.scores[award.team]; state.undo = { idx: award.team, prev: Math.max(0, cur - 1), next: cur }; }
    else if (effects.some(function (e) { return e.type === "POINT_UNDONE" || e.type === "ROUND_STARTED" || e.type === "ROUND_COMPLETED" || e.type === "ROUND_SKIPPED" || e.type === "REMATCH_READY"; })) state.undo = null;
    if (effects.some(function (e) { return e.type === "MATCH_COMPLETE" && e.final === false; })) {
      // a tied tournament: the host accepts the tie (tie-break is not offered in this UI)
      return handleLive(live.adapter.host({ action: "finalize" }));
    }
    var fin = effects.filter(function (e) { return e.type === "MATCH_COMPLETE" && e.final === true; })[0];
    if (effects.some(function (e) { return e.type === "MATCH_REOPENED"; })) { state.matchDone = false; hideFinale(); }
    saveState();
    hooks.change();
    if (fin) {
      var TRIG = { target: "target", timer_expired: "timer", host_ended: "host", tournament_complete: "tournament" };
      track("match_completed", { teams: state.teamCount, trigger: TRIG[fin.reason] || "host" });
      onMatchComplete();
    }
    return r;
  }

  function liveChange(idx, delta, source) {
    if (delta < 0) return false;
    var r = live.adapter.host({ action: "award", team: idx });
    if (r.accepted) { track("team_point", { source: source || "popup", teams: state.teamCount }); handleLive(r); if (typeof maybeOfferMidShare === "function") maybeOfferMidShare(); return true; }
    if (r.reason === "not_adjudicable") say(t("modeWaitPlay"));
    else if (r.reason === "already_awarded") say(t("modeOnePoint"));
    return false;
  }

  function liveUndo() {
    var r = live.adapter.host({ action: "undo" });
    if (!r.accepted) { state.undo = null; hooks.change(); return false; }
    track("score_undo", { teams: state.teamCount });
    handleLive(r);
    return true;
  }

  function liveEnd() {
    if (!live || live.view.phase === "finished") return;
    if (!window.confirm(t("endGameConfirm"))) return;
    handleLive(live.adapter.host({ action: "end" }));
  }

  function liveStatusText() {
    var v = live.view || live.adapter.view();
    var parts = [t(MODE_KEYS[modeCfg.mode])];
    if (modeCfg.mode === "timed") {
      var s = Math.ceil(v.remainingMs / 1000);
      parts.push("⏱ " + Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2));
    } else if (modeCfg.mode === "tournament") parts.push(Math.min(v.stage, v.totalStages) + "/" + v.totalStages);
    if (v.opened) parts.push(t("roundLabel") + " " + v.opened);
    return parts.join(" · ");
  }

  window.addEventListener("muzika:songselected", function (e) {
    if (!live) return;
    var d = e.detail || {}, a = live.adapter, v = a.view();
    if (d.auto && v.phase === "round") return; // an unplayable song was replaced: still the same round
    if (v.phase === "round") {
      var r1 = a.host({ action: "end_round" });
      if (!r1.accepted && r1.reason === "not_played") r1 = a.host({ action: "skip" });
      handleLive(r1);
    }
    if (a.view().phase === "between") {
      var r2 = a.startRound(d.meta);
      if (!r2.accepted && r2.reason === "metadata_unavailable") say(t("modeUnavailable"));
      handleLive(r2);
    }
  });
  function providerFeed(type) {
    return function (e) {
      if (!live) return;
      var ar = appApi().getActiveRound ? appApi().getActiveRound() : 0;
      if (e && e.detail && ar && e.detail.round !== ar) return;
      var tok = live.adapter.token();
      if (!tok) return;
      handleLive(live.adapter.provider({ type: type, token: tok }));
    };
  }
  window.addEventListener("muzika:playing", providerFeed("playing"));
  window.addEventListener("muzika:resumed", providerFeed("playing"));
  window.addEventListener("muzika:buffering", providerFeed("buffering"));
  // A manual pause stops the round clock like a stall does; the end of the song does not.
  var pauseFeed = providerFeed("buffering");
  window.addEventListener("muzika:paused", function (e) {
    if (!(e && e.detail && e.detail.ended)) pauseFeed(e);
  });
  document.addEventListener("visibilitychange", function () {
    if (!live) return;
    var r = live.adapter.setVisible(!document.hidden);
    if (r.accepted) handleLive(r);
  });

  // ---- local session continuity (sessionStore) ----
  function persist(finalScore) {
    if (!sessionStore || pendingResume || !state.configured || (state.matchDone && finalScore !== true)) return;
    var groups = [];
    for (var i = 0; i < state.teamCount; i++) groups.push({ name: String(state.names[i] || "").slice(0, 24), custom: !!state.customNames[i] });
    var lang = uiLang();
    var res = sessionStore.save({
      config: { mode: live ? modeCfg.mode : "classic", uiLang: lang, songLang: lang, groups: groups, opaque: { version: 1, data: { target: state.target, seconds: modeCfg.seconds, pack: modeCfg.pack || "none", rounds: state.rounds || 0 } } },
      scores: state.scores.slice(0, state.teamCount),
      round: { index: live && live.view ? live.view.opened : 0, total: 0, target: state.target }
    });
    if (!res.ok) say(t("sessionSaveFail"), true);
    else if (mEls.status && !mEls.status.hidden && mEls.status.textContent === t("sessionSaveFail")) say("");
    return res;
  }

  function checkResume() {
    if (!sessionStore) return;
    var ld = sessionStore.load();
    if (ld.status !== "resumable" || !ld.session || ld.session.config.mode === "classic" || !mEls.banner) return;
    pendingResume = ld.session;
    appApi().holdAutoStart && appApi().holdAutoStart(true); // resume never starts audio by itself
    var parts = [];
    ld.session.scores.forEach(function (sc, i) {
      var g = ld.session.config.groups[i];
      parts.push(((g && g.name) || defaultName(i)) + ": " + sc);
    });
    mEls.detail.textContent = t(MODE_KEYS[ld.session.config.mode] || "modeClassic") + " · " + parts.join(" · ");
    mEls.banner.hidden = false;
  }

  function settleResume() {
    pendingResume = null;
    if (mEls.banner) mEls.banner.hidden = true;
    appApi().holdAutoStart && appApi().holdAutoStart(false);
  }

  function resumeYes() {
    var s = pendingResume;
    if (!s) return;
    var n = Math.min(MAX_TEAMS, Math.max(1, s.scores.length));
    state.teamCount = n;
    state.scores = s.scores.slice(0, n);
    state.names = []; state.customNames = [];
    for (var i = 0; i < n; i++) {
      var g = s.config.groups[i];
      if (g && g.custom && g.name) { state.names.push(g.name); state.customNames.push(true); }
      else { state.names.push(defaultName(i)); state.customNames.push(false); }
    }
    var data = s.config.opaque && s.config.opaque.data || {};
    modeCfg.mode = MODE_KEYS[s.config.mode] ? s.config.mode : "classic";
    modeCfg.seconds = TIMER_CHOICES.indexOf(data.seconds) !== -1 ? data.seconds : 60;
    modeCfg.pack = typeof data.pack === "string" && data.pack !== "none" ? data.pack : "";
    state.rounds = toCount(data.rounds, 0);
    state.configured = true; state.matchDone = false; state.undo = null;
    state.target = TARGETS.indexOf(data.target) !== -1 ? data.target : 0;
    if (!modeAvailable(modeCfg.mode)) modeCfg.mode = "classic";
    planPack();
    // The rules engine restarts its round counters; the stored scores continue as the base of the resumed match.
    beginLive(s.scores.slice(0, n));
    settleResume();
    saveState();
    renderBar();
    renderMatch();
    if (els.fab && els.fab.focus) els.fab.focus();
  }

  function resumeNew() {
    if (sessionStore) sessionStore.startNew();
    settleResume();
    endLive();
    packKeys = null;
    installFilter();
    zeroScores();
    saveState();
    renderBar();
    if (appApi().playNow) appApi().playNow();
  }

  if (mEls.yes) mEls.yes.addEventListener("click", resumeYes);
  if (mEls.no) mEls.no.addEventListener("click", resumeNew);

  // ---- finale / replay ----
  function finaleVisible() { return !!mEls.finale && !mEls.finale.hidden; }
  function hideFinale() {
    if (finaleCtl) { try { finaleCtl.destroy(); } catch (e) { /* ignore */ } finaleCtl = null; }
    revokePreview();
    if (mEls.finale) { mEls.finale.hidden = true; mEls.finale.textContent = ""; }
  }

  function onMatchComplete() {
    state.matchDone = true;
    matchDoneAt = Date.now();
    saveState();
    // Persist the winning point before consuming the active session. Never complete stale data.
    if (sessionStore) {
      var saved = persist(true);
      if (saved && saved.ok && saved.gameId) {
        var finished = sessionStore.complete({ gameId: saved.gameId, outcome: "finished" });
        if (!finished.ok || finished.historyReason) say(t("sessionSaveFail"), true);
      }
    }
    var ch = typeof window !== "undefined" ? window.MuzikaChallenge : null;
    if (ch && ch.isChallenge && (ch.role === "recipient" || ch.role === "sender" || ch.role === "daily")) {
      track("challenge_match_completed", { role: ch.role, medium: ch.medium || "none", score: maxScore() });
    }
    // SPEC-viral-loop-phase2 v1.1 CAP-4: a finished game counts toward the interstitial cap (Android app only).
    try { if (window.MuzikaAdsFlow) window.MuzikaAdsFlow.gameFinished(); } catch (e) { /* ads never block the game */ }
    if (typeof hideMidShare === "function") hideMidShare();
    showFinale();
    renderHistory();
  }

  // ---- integration: opt-in local records (MZ-208 results history + MZ-209 achievements), one switch ----
  var finaleTracker = null;
  try { finaleTracker = window.MuzikaGameFinale ? window.MuzikaGameFinale.createTracker({ storage: window.localStorage }) : null; } catch (e) { finaleTracker = null; }
  var hEls = { optIn: document.getElementById("historyOptIn"), list: document.getElementById("historyList"),
    empty: document.getElementById("historyEmpty"), clear: document.getElementById("historyClear") };
  var MODE_LABEL = { classic: "modeClassic", artist: "modeArtist", year: "modeYear", decade: "modeDecade", timed: "modeTimed", tournament: "modeTournament" };
  function recordsOptIn() { try { return !!(sessionStore && sessionStore.analyticsView().historyOptIn); } catch (e) { return false; } }
  function renderHistory() {
    if (!hEls || !hEls.list || !sessionStore) return; // also before this block ran (e.g. a match completing during init)
    var items = [];
    try { items = sessionStore.listHistory() || []; } catch (e) { items = []; }
    if (hEls.optIn) hEls.optIn.checked = recordsOptIn();
    hEls.list.textContent = "";
    items.forEach(function (h) {
      var li = document.createElement("li");
      var label = document.createElement("span");
      var when = "";
      try { when = new Date(h.completedAt).toLocaleDateString(uiLang()); } catch (e) { when = ""; }
      label.textContent = when + " · " + t(MODE_LABEL[h.mode] || "modeClassic") + " · " + h.scores.join(" : ");
      var del = document.createElement("button");
      del.type = "button"; del.className = "link-btn"; del.textContent = t("historyDelete");
      del.setAttribute("aria-label", t("historyDelete") + ": " + label.textContent);
      del.addEventListener("click", function () { sessionStore.deleteOne(h.id); renderHistory(); if (hEls.optIn) hEls.optIn.focus(); });
      li.appendChild(label); li.appendChild(del); hEls.list.appendChild(li);
    });
    if (hEls.empty) hEls.empty.hidden = items.length > 0;
    if (hEls.clear) hEls.clear.hidden = items.length === 0;
  }
  if (hEls.optIn) hEls.optIn.addEventListener("change", function () {
    if (sessionStore) sessionStore.setHistoryOptIn(hEls.optIn.checked);
    if (finaleTracker) finaleTracker.setOptIn(hEls.optIn.checked);
    renderHistory();
  });
  if (hEls.clear) hEls.clear.addEventListener("click", function () {
    // history + achievements only; the game in progress and the opt-in choice are kept
    var keep = recordsOptIn();
    if (sessionStore) { sessionStore.setHistoryOptIn(false); if (keep) sessionStore.setHistoryOptIn(true); }
    if (finaleTracker) { finaleTracker.clear(); if (keep) finaleTracker.setOptIn(true); }
    renderHistory();
    if (hEls.optIn) hEls.optIn.focus();
  });
  renderHistory();

  function showFinale() {
    var F = window.MuzikaGameFinale;
    if (!F || !mEls.finale) return;
    if (els.overlay.hidden) openModal();
    var groups = [];
    for (var i = 0; i < state.teamCount; i++) groups.push({ name: state.customNames[i] ? state.names[i] : "", score: state.scores[i] || 0 });
    hideFinale();
    els.setup.hidden = true;
    els.scoreboard.hidden = true;
    mEls.finale.hidden = false;
    var summary = { id: "m" + (state.rounds || 0) + "-" + monotonicNow() + "-" + Math.floor(Math.random() * 1e6), completed: true, groups: groups };
    var achievements = null;
    if (finaleTracker && finaleTracker.status().optIn) { // opt-in only; idempotent per summary id
      var rec = finaleTracker.record(summary);
      achievements = { streak: rec.status.streak, unlocked: rec.newlyUnlocked };
    }
    finaleCtl = F.render(mEls.finale, summary, {
      lang: uiLang(), achievements: achievements,
      shareFirst: true, shareLabel: t("shareCta"),
      // CAP-4: the only interstitial placement is here, after the result screen, when the host starts the next game.
      onReplay: function () {
        var flow = window.MuzikaAdsFlow;
        if (flow && flow.beforeNextGame) { try { flow.beforeNextGame(replay); return; } catch (e) { /* fall through */ } }
        replay();
      },
      onShare: function () { shareScore(); }
    });
    if (finaleCtl && finaleCtl.shareButton && finaleCtl.shareButton.parentNode && finaleCtl.el) {
      // Order: card preview, then "share the challenge" (main) and "play again", then link, apps, QR, names switch.
      var sp = buildSharePanel();
      var actions = finaleCtl.shareButton.parentNode;
      if (sp) {
        finaleCtl.el.insertBefore(sp.preview, actions);
        if (actions.nextSibling) finaleCtl.el.insertBefore(sp.tools, actions.nextSibling); else finaleCtl.el.appendChild(sp.tools);
      }
    }
    if (finaleCtl && finaleCtl.focus) finaleCtl.focus();
  }

  function replay() {
    if (live) {
      var r = live.adapter.host({ action: "rematch" });
      if (!r.accepted) { restartLive(); }
      else {
        live.base = [];
        live.view = live.adapter.startMatch().view; // the rematch state is "ready": open the new match
        for (var i = 0; i < state.teamCount; i++) state.scores[i] = 0;
        zeroScoresOnly();
      }
    } else {
      zeroScoresOnly();
    }
    state.rounds = Math.min(MAX_SCORE, (state.rounds || 0) + 1);
    track("match_rematch", { teams: state.teamCount, target: state.target });
    matchStarted();
    hideFinale();
    saveState();
    hooks.change();
    showScoreboardStep();
    focusDialog();
  }
  function zeroScoresOnly() { zeroScores(); }

  function restartLive() {
    if (!live) return;
    beginLive([]);
    zeroScores();
  }

  // classic completion also reaches the finale
  window.MuzikaSessionUi = {
    mode: function () { return modeCfg.mode; },
    live: function () { return !!live; },
    view: function () { return live ? live.adapter.view() : null; },
    pendingResume: function () { return !!pendingResume; }
  };

  if (mEls.mode) mEls.mode.addEventListener("change", function () {
    modeCfg.mode = mEls.mode.value;
    if (mEls.timerRow) mEls.timerRow.hidden = modeCfg.mode !== "timed";
    renderStepper();
  });
  if (mEls.timer) mEls.timer.addEventListener("change", function () { modeCfg.seconds = parseInt(mEls.timer.value, 10) || 60; });
  if (mEls.pack) mEls.pack.addEventListener("change", function () { modeCfg.pack = mEls.pack.value; if (mEls.packNote) mEls.packNote.hidden = true; });
  if (mEls.end) mEls.end.addEventListener("click", liveEnd);
  buildTargetOptions();
  renderStepper();
  renderBar();
  checkResume();

  // ---------------------------------------------------------------------
  // API ל-lang.js: מרענן תוויות (שמות ברירת-מחדל/aria) בהחלפת שפה, בלי
  // לגעת בשמות שהוקלדו ידנית או באיפוס הניקוד.
  // ---------------------------------------------------------------------
  window.MuzikaScore = {
    share: shareScore,
    open: function () { openModal(); },
    getSessionInfo: function () { return { mode: modeCfg.mode, pack: modeCfg.pack, live: !!live, packSize: packKeys ? Object.keys(packKeys).length : 0, packKeys: packKeys ? Object.keys(packKeys) : [] }; },
    refresh: function () {
      for (var i = 0; i < state.names.length; i++) {
        if (!state.customNames[i]) state.names[i] = defaultName(i);
      }
      saveState();
      buildTargetOptions();
      renderBar();
      if (typeof labelMidShare === "function") labelMidShare();
      if (!els.setup.hidden) buildModeOptions();
      if (!els.overlay.hidden) {
        if (state.configured) renderScoreboard(); else renderStepper();
      }
    }
  };
})();
