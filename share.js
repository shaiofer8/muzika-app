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

  // SPEC-growth-markets CAP-9: deep links that open a messaging app with the message ready. They open only from a
  // deliberate tap, and the person still presses send there. In the Android app they open through openExternally.
  function channelUrl(channel, text, link) {
    if (channel === "whatsapp") return whatsappUrl(text);
    if (channel === "telegram") {
      var body = link ? String(text).replace(link, "").replace(/\s+$/, "") : text;
      return "https://t.me/share/url?url=" + encodeURIComponent(link || WEB_URL) + "&text=" + encodeURIComponent(body);
    }
    if (channel === "sms") return "sms:?&body=" + encodeURIComponent(text);
    return null;
  }

  // SPEC-growth-sharing CAP-1: the Android app exposes window.MuzikaShareNative (MainActivity). It opens the system
  // share sheet with the card image and the text. Returns false when the bridge is missing or refused.
  // The app registers it with WebViewCompat.addWebMessageListener for https://muzika.sofrimyamim.com only, so it
  // exists only on the app's own pages (never in the YouTube frame); messages are JSON {type, text, image}.
  function bridge() {
    var b = typeof window !== "undefined" ? window.MuzikaShareNative : null;
    if (!b) return null;
    if (typeof b.share === "function") return b;
    if (typeof b.postMessage === "function") {
      return { share: function (text, image) { b.postMessage(JSON.stringify({ type: "share", text: String(text), image: image ? String(image) : "" })); return true; } };
    }
    return null;
  }

  // Outcomes: native_resolved | cancelled | copied | fallback_shown | unknown.
  // "native_resolved" only means the share sheet promise resolved — not that anyone received anything.
  // ctx: { source, text (full message incl. link), url, title, files, showFallback(text), clickParams }
  function run(ctx) {
    var source = ctx.source || "invite";
    var base = { source: source };
    // SPEC-viral-loop-phase1 CAP-2: extra facts on the tap only (kind of card, winning score, card design, ms since
    // the result). analytics.js keeps only allowlisted keys of the right type.
    var click = { source: source };
    if (ctx.clickParams && typeof ctx.clickParams === "object") {
      Object.keys(ctx.clickParams).forEach(function (k) { if (k !== "source") click[k] = ctx.clickParams[k]; });
    }
    track("share_clicked", click);

    var nb = bridge();
    if (nb) {
      var opened = false;
      try { opened = nb.share(String(ctx.text), ctx.imageBase64 ? String(ctx.imageBase64) : "") === true; } catch (e) { opened = false; }
      if (opened) {
        track("share_bridge_opened", { source: source, image: !!ctx.imageBase64 });
        return Promise.resolve("bridge_opened");
      }
    }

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
  var MEDIUMS = { invite: 1, score: 1, challenge: 1, qr: 1, daily: 1, card: 1 };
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
  // SPEC-growth-sharing CAP-4: a challenge's public parameters may ride along, so the app can open the same
  // challenge on its first launch. Only the allowlisted keys pass; the app checks them again.
  var REF_KEYS = ["seed", "lang", "v", "n", "d", "k", "b", "m"];
  function playLink(medium, challengeLink) {
    var parts = [];
    if (challengeLink) {
      try {
        var u = new URL(challengeLink);
        REF_KEYS.forEach(function (k) {
          var v = u.searchParams.get(k);
          if (v !== null && /^[A-Za-z0-9-]{1,12}$/.test(v)) parts.push(k + "=" + v);
        });
      } catch (e) { parts = []; }
    }
    if (has(MEDIUMS, medium)) parts.push("utm_source=share", "utm_medium=" + medium);
    if (!parts.length) return PLAY_URL;
    return PLAY_URL + "&referrer=" + encodeURIComponent(parts.join("&"));
  }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  // SPEC-viral-loop-phase2 v1.1 row 3: "desktop" means no phone or tablet at all: not Android, not iPhone/iPad/iPod,
  // no "Mobile" in the user agent, and not iPadOS (which reports "Macintosh" but has a touch screen).
  function isDesktop(ua, touchPoints) {
    ua = String(ua || "");
    if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle|BlackBerry|Opera Mini|IEMobile/i.test(ua)) return false;
    if (/Macintosh/i.test(ua) && touchPoints > 1) return false;
    return ua.length > 0;
  }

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
    channelUrl: channelUrl,
    hasBridge: function () { return !!bridge(); },
    inviteText: inviteText,
    challengeText: challengeText,
    tagLink: tagLink,
    playLink: playLink,
    isDesktop: isDesktop,
    PLAY_URL: PLAY_URL,
    WEB_URL: WEB_URL
  };

  // SPEC-growth-sharing CAP-4: a friend who opened a challenge in an Android browser can move to the app. The
  // store link carries the challenge, so the app opens the same songs on its first launch.
  (function playInApp() {
    var a = document.getElementById("playInAppLink");
    var ch = window.MuzikaChallenge;
    if (!a) return;
    var inApp = !!(window.MuzikaAds || window.MuzikaShareNative);
    var android = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent || "");
    if (inApp || !android || !ch || !ch.isChallenge || ch.role !== "recipient" || !ch.makeLink) { a.hidden = true; return; }
    var link = ch.makeLink({ seed: ch.seed, lang: ch.lang, pool: ch.linkPool, decade: ch.decade, newMode: ch.newMode, beat: ch.beat, market: ch.market });
    a.href = playLink(ch.medium || "challenge", link);
    a.hidden = false;
    a.addEventListener("click", function () { track("play_in_app_clicked"); });
  })();

  // SPEC-viral-loop-phase2 v1.1 CAP-2: a challenge link opened on a desktop computer shows a landing view first:
  // the score to beat, "play here" (main, people also play on a computer that is plugged into the TV), a QR code for
  // the phone and the Play button with the challenge in its referrer. Phones, iPhone included, keep today's behaviour.
  (function landing() {
    var box = document.getElementById("challengeLanding");
    var ch = window.MuzikaChallenge;
    if (!box || !ch || !ch.isChallenge || ch.role !== "recipient" || !ch.makeLink) return;
    var cfg = window.MuzikaAdsFlow && window.MuzikaAdsFlow.config ? window.MuzikaAdsFlow.config() : null;
    if (cfg && cfg.landing_enabled === false) return;
    if (window.MuzikaAds || window.MuzikaShareNative) return; // inside the Android app
    var nav = typeof navigator !== "undefined" ? navigator : {};
    if (!isDesktop(nav.userAgent || "", nav.maxTouchPoints || 0)) return;
    var link = ch.makeLink({ seed: ch.seed, lang: ch.lang, pool: ch.linkPool, decade: ch.decade, newMode: ch.newMode, beat: ch.beat, market: ch.market });
    function fill() {
      var beat = document.getElementById("landingBeat");
      if (beat) {
        var txt = ch.beat !== null ? t("landingBeat") : "";
        beat.textContent = txt && txt !== "landingBeat" ? txt.replace("{b}", String(ch.beat)) : "";
        beat.hidden = !beat.textContent;
      }
      var store = document.getElementById("landingStore");
      if (store) {
        store.href = playLink(ch.medium || "challenge", link);
        store.addEventListener("click", function () { track("landing_action", { action: "store" }); });
      }
      var canvas = document.getElementById("landingQr");
      var Q = window.MuzikaQR;
      var qr = Q && canvas && canvas.getContext ? Q.encode(tagLink(link, "qr"), { ecl: "M" }) : null;
      if (qr) {
        var px = Math.max(2, Math.floor(200 / (qr.size + 8)));
        canvas.width = canvas.height = (qr.size + 8) * px;
        try { Q.draw(canvas.getContext("2d"), qr, 0, 0, px, { dark: "#141017", light: "#ffffff", quiet: 4 }); } catch (e) { canvas.hidden = true; }
      } else if (canvas) canvas.hidden = true;
      var here = document.getElementById("landingPlayHere");
      if (here) {
        here.addEventListener("click", function () {
          box.hidden = true;
          document.body.classList.remove("modal-open");
          track("landing_action", { action: "here" });
        });
      }
      box.hidden = false;
      document.body.classList.add("modal-open");
      track("landing_shown", {});
      if (here && here.focus) here.focus();
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fill);
    else fill();
  })();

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
