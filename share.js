// share.js — שיתוף: הזמנה ניטרלית לאפליקציה או קישור אתגר. Web Share API כשזמין,
// אחרת העתקה ללוח, ואם גם זה נכשל — חלונית ידנית (שדה להעתקה + כפתור וואטסאפ
// שנפתח רק בלחיצה מכוונת). לעולם לא נשלח כלום אוטומטית, ולעולם לא מדווחים
// "נמסר" — רק מה שהדפדפן אישר בפועל. הליבה (MuzikaShareCore) משמשת גם את score.js.
(function () {
  "use strict";

  var PLAY_URL = "https://play.google.com/store/apps/details?id=com.muzikaparty.app";
  var WEB_URL = "https://muzika.sofrimyamim.com/";

  function track(name, params) {
    try { if (window.MuzikaAnalytics) window.MuzikaAnalytics.track(name, params); } catch (e) { /* analytics never blocks sharing */ }
  }

  function t(key) {
    return (window.MuzikaLang && window.MuzikaLang.t(key)) || key;
  }

  function isAbort(err) {
    return !!err && (err.name === "AbortError" || (err.name === "NotAllowedError" && /cancel|abort|dismiss/i.test(String(err.message || ""))));
  }

  function whatsappUrl(text) {
    return "https://wa.me/?text=" + encodeURIComponent(text);
  }

  // Outcomes: native_resolved | cancelled | copied | fallback_shown | unknown.
  // "native_resolved" only means the share sheet promise resolved — not that anyone received anything.
  // ctx: { source, text (full message incl. link), url, title, files, showFallback(text) }
  function run(ctx) {
    var source = ctx.source || "invite";
    var base = { source: source };
    track("share_clicked", base);

    function fallback(reason) {
      var shown = false;
      try { if (ctx.showFallback) { ctx.showFallback(ctx.text); shown = true; } } catch (e) { /* ignore */ }
      track("share_fallback_shown", { source: source, reason: reason });
      return shown ? "fallback_shown" : "unknown";
    }

    function copy(reason) {
      var clip = typeof navigator !== "undefined" && navigator.clipboard;
      if (!clip || typeof clip.writeText !== "function") return Promise.resolve(fallback(reason));
      var p;
      try { p = Promise.resolve(clip.writeText(ctx.text)); } catch (e) { p = Promise.reject(e); }
      return p.then(function () {
        track("share_copied", { source: source });
        return "copied";
      }, function () {
        track("share_copy_failed", { source: source });
        return fallback("clipboard_rejected");
      });
    }

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      var payload = { text: ctx.text };
      if (ctx.title) payload.title = ctx.title;
      if (ctx.files && ctx.files.length && typeof navigator.canShare === "function") {
        try { if (navigator.canShare({ files: ctx.files })) payload.files = ctx.files; } catch (e) { /* text only */ }
      }
      var sp;
      try { sp = Promise.resolve(navigator.share(payload)); } catch (e) { sp = Promise.reject(e); }
      return sp.then(function () {
        track("share_native_resolved", base);
        return "native_resolved";
      }, function (err) {
        if (isAbort(err)) {
          track("share_cancelled", base);
          return "cancelled";
        }
        track("share_native_failed", base);
        return copy("native_failed");
      });
    }
    return copy("no_native");
  }

  // SPEC-funnel-attribution CAP-1: every link we put in a message says where it came from
  // (utm_source=share, utm_medium=invite|score|challenge). Only the source is marked: no ids, names or scores.
  var MEDIUMS = { invite: 1, score: 1, challenge: 1 };
  function tagLink(link, medium) {
    if (!has(MEDIUMS, medium)) return link;
    try {
      var url = new URL(link);
      url.searchParams.set("utm_source", "share");
      url.searchParams.set("utm_medium", medium);
      return url.toString();
    } catch (e) { return link; }
  }
  // Play Store reads campaign data from its own "referrer" parameter (Install Referrer format).
  function playLink(medium) {
    if (!has(MEDIUMS, medium)) return PLAY_URL;
    return PLAY_URL + "&referrer=" + encodeURIComponent("utm_source=share&utm_medium=" + medium);
  }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  // תוכן ההודעה: קישור אינטרנט קנוני (עובד גם ב-iOS/דסקטופ) + אפשרות חנות לאנדרואיד.
  function inviteText() {
    return t("shareInviteText") + "\n" + tagLink(WEB_URL, "invite") + "\nAndroid: " + playLink("invite");
  }
  function challengeText(link) {
    return t("shareChallengeText") + "\n" + tagLink(link, "challenge");
  }

  window.MuzikaShareCore = {
    run: run,
    whatsappUrl: whatsappUrl,
    inviteText: inviteText,
    challengeText: challengeText,
    tagLink: tagLink,
    playLink: playLink,
    PLAY_URL: PLAY_URL,
    WEB_URL: WEB_URL
  };

  var btn = document.getElementById("shareBtn");
  if (!btn) return;

  var defaultHTML = btn.innerHTML;
  var resetTimer = null;
  var labelActive = false;
  var inflight = false;
  var panel = document.getElementById("shareFallback");
  var field = document.getElementById("shareFallbackText");
  var copyBtn = document.getElementById("shareFallbackCopy");
  var waBtn = document.getElementById("shareFallbackWa");
  var panelText = "";
  var panelSource = "invite";

  function setTempLabel(text) {
    window.clearTimeout(resetTimer);
    btn.textContent = text;
    labelActive = true;
    resetTimer = window.setTimeout(function () {
      labelActive = false;
      btn.innerHTML = defaultHTML;
    }, 2200);
  }

  function showFallback(text, source) {
    panelText = text;
    panelSource = source || "invite";
    if (!panel) return;
    if (field) field.value = text;
    panel.hidden = false;
    if (field && field.focus) { try { field.focus(); field.select(); } catch (e) { /* ignore */ } }
  }

  if (copyBtn) copyBtn.addEventListener("click", function () {
    var clip = navigator.clipboard;
    var done = function () { track("share_copied", { source: panelSource, via: "manual_panel" }); copyBtn.textContent = t("shareCopied"); };
    if (clip && clip.writeText) { try { Promise.resolve(clip.writeText(panelText)).then(done, function () { if (field) field.select(); }); } catch (e) { /* ignore */ } }
    else if (field) field.select();
  });
  // WhatsApp opens only from this deliberate click; the user still has to press send there.
  if (waBtn) waBtn.addEventListener("click", function () {
    track("share_fallback_opened", { source: panelSource, method: "whatsapp" });
    window.open(whatsappUrl(panelText), "_blank", "noopener");
  });

  btn.addEventListener("click", function () {
    if (inflight) return; // repeated taps while the sheet is open must not double count
    inflight = true;
    if (panel) panel.hidden = true;
    var text = inviteText();
    run({ source: "invite", text: text, title: t("title"), showFallback: function (x) { showFallback(x, "invite"); } }).then(function (outcome) {
      inflight = false;
      if (outcome === "copied") setTempLabel(t("shareCopied"));
    }, function () { inflight = false; });
  });

  // ---- אתגר חדש (אופציונלי, מפורש): לחיצה אחת יוצרת קישור ומשתפת; כלום לא נשלח אוטומטית ----
  var chBtn = document.getElementById("challengeBtn");
  var chMade = document.getElementById("challengeMade");
  var chStatus = document.getElementById("challengeStatus");
  var chStart = document.getElementById("challengeStartBtn");
  var chInflight = false;
  if (chBtn) chBtn.addEventListener("click", function () {
    if (chInflight) return;
    var ch = window.MuzikaChallenge;
    if (!ch || !ch.create) return;
    chInflight = true;
    if (panel) panel.hidden = true;
    var cfg = (window.MuzikaApp && window.MuzikaApp.getChallengeConfig && window.MuzikaApp.getChallengeConfig()) || {};
    var made = ch.create({ pool: cfg.pool, decade: cfg.decade, newMode: cfg.newMode });
    track("challenge_created");
    if (chMade) chMade.hidden = false;
    if (chStatus) chStatus.textContent = t("challengeMade");
    var text = challengeText(made.link);
    run({ source: "challenge", text: text, title: t("title"), showFallback: function (x) { showFallback(x, "challenge"); } }).then(function (outcome) {
      chInflight = false;
      if (outcome === "copied" && chStatus) chStatus.textContent = t("shareCopied") + " " + t("challengeMade");
    }, function () { chInflight = false; });
  });
  if (chStart) chStart.addEventListener("click", function () {
    if (window.MuzikaApp && window.MuzikaApp.startChallenge && window.MuzikaApp.startChallenge()) {
      if (chMade) chMade.hidden = true;
    }
  });

  // lang.js מרענן אחרי החלפת שפה כדי שהתווית המוגנת לא תישאר בשפה הישנה.
  window.MuzikaShare = {
    refresh: function () {
      if (!labelActive) defaultHTML = btn.innerHTML;
    }
  };
})();
