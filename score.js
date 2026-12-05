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

  function emit(name) {
    try {
      if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent(name));
    } catch (e) { /* never blocks scoring */ }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      /* לא קריטי — הניקוד פשוט לא ישרוד רענון */
    }
    emit("muzika:scorestate"); // integration: local session continuity (sessionStore) follows the score state
  }

  // Integration: an optional game mode (modeController.js) may refuse a +1 (e.g. one point per song, or the
  // timer ran out). Without a mode controller, or in classic mode, nothing changes.
  function modeAllowsAward(idx) {
    var h = window.MuzikaModeHooks;
    try { return !(h && typeof h.allowAward === "function" && h.allowAward(idx) === false); } catch (e) { return true; }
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
    if (delta > 0 && !modeAllowsAward(idx)) return false;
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
    if (completed) track("match_completed", { teams: state.teamCount, trigger: "target" });
    if (completed) emit("muzika:matchcomplete");
    return true;
  }

  // Reverts only the latest score change of the current match. Refuses (and drops the entry) if the score moved since.
  function undoLast() {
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
    if (window.MuzikaModeHooks && typeof window.MuzikaModeHooks.onUndo === "function") {
      try { window.MuzikaModeHooks.onUndo(u.idx, u.next - u.prev); } catch (e) { /* never blocks undo */ }
    }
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

  function zeroScores() {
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
    zeroScores();
    saveState();
    hooks.change();
    return true;
  }

  function requestRematch(confirmFn) {
    if (!confirmFn(t("rematchConfirm"))) return false;
    zeroScores();
    state.rounds = Math.min(MAX_SCORE, (state.rounds || 0) + 1); // names, team count and target are kept
    saveState();
    hooks.change();
    track("match_rematch", { teams: state.teamCount, target: state.target });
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
    // Integration (session continuity): an explicit "New game" chosen by the host - scores reset, names/setup kept.
    startNewGame: function () { zeroScores(); saveState(); hooks.change(); return true; },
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
    els.teamCountValue.textContent = state.teamCount;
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
      more.textContent = "🏆 " + t("teamsMore").replace("{n}", n);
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
    var w = winners();
    var show = state.configured || state.target > 0 || !!state.undo;
    els.strip.hidden = !show;

    var text = "";
    if (w.length === 1) text = t("winnerOne").replace("{name}", state.names[w[0]]);
    else if (w.length > 1) text = t("winnerTie").replace("{names}", joinNames(w));
    else if (state.target) text = t("matchTargetN").replace("{n}", state.target) + " · " + maxScore() + "/" + state.target;
    else if (state.rounds) text = t("matchN").replace("{n}", state.rounds + 1);
    if (state.target && state.rounds && !w.length) text += " · " + t("matchN").replace("{n}", state.rounds + 1);
    els.statusText.textContent = text;
    if (els.statusText.parentNode) els.statusText.parentNode.hidden = !text;
    els.fill.style.inlineSize = Math.round(progress() * 100) + "%";
    els.strip.classList.toggle("match-strip--won", w.length > 0);

    var u = state.undo;
    var undoLabel = u
      ? t("undoAria").replace("{name}", state.names[u.idx]).replace("{delta}", (u.next > u.prev ? "+" : "−") + Math.abs(u.next - u.prev))
      : t("undoBtn");
    [els.undoBtn, els.popupUndo].forEach(function (b) {
      b.disabled = !u;
      b.setAttribute("aria-label", undoLabel);
    });
    els.rematchBtn.hidden = w.length === 0;
    els.popupRematch.disabled = !state.configured;
    els.targetSelect.value = String(state.target);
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

  // Draws a 1080x1350 result card: teams, scores, and the challenge link. Returns a PNG Blob.
  function buildScoreCard(link) {
    return new Promise(function (resolve) {
      var canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1350;
      var ctx = canvas.getContext("2d");
      var grad = ctx.createLinearGradient(0, 0, 1080, 1350);
      grad.addColorStop(0, "#2a1763");
      grad.addColorStop(1, "#090d19");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1080, 1350);
      ctx.textAlign = "center";
      ctx.fillStyle = "#f5f7ff";
      ctx.font = "bold 96px sans-serif";
      ctx.fillText("Muzika Party", 540, 200);
      var rowTop = 340;
      state.names.forEach(function (name, i) {
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.fillRect(120, rowTop + i * 150, 840, 120);
        ctx.fillStyle = "#f5f7ff";
        ctx.font = "600 56px sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(name, 900, rowTop + i * 150 + 76);
        ctx.textAlign = "left";
        ctx.fillStyle = "#c3b1ff";
        ctx.font = "bold 72px sans-serif";
        ctx.fillText(String(state.scores[i]), 180, rowTop + i * 150 + 80);
      });
      ctx.textAlign = "center";
      ctx.fillStyle = "#bdc8df";
      ctx.font = "44px sans-serif";
      ctx.fillText(link.replace(/^https?:\/\//, "").slice(0, 60), 540, 1250);
      canvas.toBlob(function (blob) { resolve(blob); }, "image/png");
    });
  }

  var scoreBusy = false;
  var scoreFallbackText = "";

  // Last-resort manual panel (never auto-opens WhatsApp): the user copies, or taps WhatsApp deliberately.
  function showScoreFallback(text) {
    scoreFallbackText = text;
    var panel = document.getElementById("scoreShareFallback");
    var field = document.getElementById("scoreShareFallbackText");
    if (field) field.value = text;
    if (panel) panel.hidden = false;
    if (field && field.focus) { try { field.focus(); field.select(); } catch (e) { /* ignore */ } }
  }

  function shareScore() {
    if (scoreBusy) return; // repeated taps must not double count
    var core = window.MuzikaShareCore;
    if (!core) return;
    scoreBusy = true;
    var panel = document.getElementById("scoreShareFallback");
    if (panel) panel.hidden = true;
    var lines = state.names.map(function (name, i) { return name + ": " + state.scores[i]; });
    // A finished game cannot be reproduced by a fresh random seed: the result carries a challenge link
    // only when this game really is an active, matching challenge; otherwise the plain invite URL.
    var activeLink = window.MuzikaChallenge && window.MuzikaChallenge.activeLink ? window.MuzikaChallenge.activeLink() : null;
    var link = activeLink || core.WEB_URL;
    // Names and scores travel only in the message body the user sends, never in the URL.
    var message = t(activeLink ? "shareChallengeText" : "shareText") +"\n" + lines.join("\n") + "\n" + link;
    var sharePromise;
    var canNative = typeof navigator.share === "function";
    var cardPromise = canNative ? buildScoreCard(link).catch(function () { return null; }) : Promise.resolve(null);
    sharePromise = cardPromise.then(function (blob) {
      var files = [];
      if (blob && typeof File === "function") {
        try { files = [new File([blob], "muzika-score.png", { type: "image/png" })]; } catch (e) { files = []; }
      }
      return core.run({ source: "score", text: message, files: files, showFallback: showScoreFallback });
    }).then(function (outcome) {
      var status = document.getElementById("scoreShareStatus");
      if (status) status.textContent = outcome === "copied" ? t("shareCopied") : "";
      return outcome;
    });
    sharePromise.then(function () { scoreBusy = false; }, function () { scoreBusy = false; });
    return sharePromise;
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

  function showSetupStep() {
    els.setup.hidden = false;
    els.scoreboard.hidden = true;
    renderStepper();
  }

  function showScoreboardStep() {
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
    if (!els.scoreboard.hidden) target = els.rows.querySelector(".score-btn.plus");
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
    state.teamCount = clampTeamCount(state.teamCount - 1);
    renderStepper();
  });
  els.plusBtn.addEventListener("click", function () {
    state.teamCount = clampTeamCount(state.teamCount + 1);
    renderStepper();
  });

  els.startBtn.addEventListener("click", function () {
    startScoring();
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

  buildTargetOptions();
  renderStepper();
  renderBar();

  // ---------------------------------------------------------------------
  // API ל-lang.js: מרענן תוויות (שמות ברירת-מחדל/aria) בהחלפת שפה, בלי
  // לגעת בשמות שהוקלדו ידנית או באיפוס הניקוד.
  // ---------------------------------------------------------------------
  window.MuzikaScore = {
    share: shareScore,
    open: function () { openModal(); },
    refresh: function () {
      for (var i = 0; i < state.names.length; i++) {
        if (!state.customNames[i]) state.names[i] = defaultName(i);
      }
      saveState();
      buildTargetOptions();
      renderBar();
      if (!els.overlay.hidden) {
        if (state.configured) renderScoreboard(); else renderStepper();
      }
    }
  };
})();
