// musicProvider.js — שכבת Music Provider (spec-music-provider-abstraction).
// מפרידה בין לוגיקת המשחק (app.js) לפרטי הספק (YouTube embed) מאחורי ממשק
// אחיד: mount/play/updateTitle/stop/preload/getPlaybackState. app.js לא
// בונה יותר URL של youtube.com בעצמו — קורא רק לממשק הזה.
//
// מימוש יחיד בגרסה זו: YouTubeProvider, שעוטף בדיוק את לוגיקת ה-iframe
// שהייתה קודם בתוך app.js. ספק שני (Spotify/Apple Music/קובץ מקומי) לא
// נבנה כאן — רק התפר שמאפשר זאת בעתיד בלי לשכתב את app.js.
(function () {
  "use strict";

  // שדות provider/providerTrackId הם ה-API העתידי (SPEC-smart-shuffle-engine
  // §9); עד שלמאגרי השירים יתווספו, נופלים חזרה ל-youtubeId הקיים בכל
  // רשומה כדי לא לשבור אף קובץ songs/*.js קיים.
  function trackId(song) {
    return song.providerTrackId || song.youtubeId || "";
  }

  // MZ-203: חוזה זכאות יחיד וטהור (ללא רשת, ללא בדיקת YouTube) למטא-דאטה מקומי.
  // eligibility(song) -> { ok, reason, id, canonical }. סיבות: malformed | missing-text |
  // disabled | no-id | bad-id. canonical=false: מזהה תקין בתווים אך לא באורך 11 (נשאר זכאי, "לא ידוע").
  var ID_SAFE_RE = /^[A-Za-z0-9_-]{1,64}$/;
  var ID_CANON_RE = /^[A-Za-z0-9_-]{11}$/;
  function isText(v) { return typeof v === "string" && v.trim() !== ""; }
  function eligibility(song) {
    if (!song || typeof song !== "object" || Array.isArray(song)) return { ok: false, reason: "malformed" };
    if (!isText(song.title) || !isText(song.artist)) return { ok: false, reason: "missing-text" };
    if (song.status === "disabled" || song.enabled === false) return { ok: false, reason: "disabled" };
    var raw = song.providerTrackId || song.youtubeId;
    if (!raw) return { ok: false, reason: "no-id" };
    if (typeof raw !== "string" || !ID_SAFE_RE.test(raw)) return { ok: false, reason: "bad-id" };
    return { ok: true, reason: "ok", id: raw, canonical: ID_CANON_RE.test(raw) };
  }

  function searchQuery(song) {
    return song.artist + " " + song.title;
  }

  function embedSrc(song) {
    var id = trackId(song);
    if (id) {
      // playsinline=1: on iPhone the video plays inside the page, not in the full-screen player.
      // enablejsapi=1 מאפשר תקשורת postMessage עם YouTube IFrame API —
      // בלי לטעון את סקריפט ה-API המלא. נדרש כדי לקבל onError / onStateChange.
      return "https://www.youtube.com/embed/" + encodeURIComponent(id) +
        "?autoplay=1&playsinline=1&rel=0&enablejsapi=1";
    }
    return "https://www.youtube.com/embed/videoseries?listType=search&list=" +
      encodeURIComponent(searchQuery(song)) + "&autoplay=1&playsinline=1&rel=0";
  }

  function postCommand(iframe, func) {
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage(
        JSON.stringify({ event: "command", func: func, args: [] }), "*"
      );
    } catch (e) { /* לא קריטי — הנגן פשוט ימשיך במצבו הנוכחי */ }
  }

  // שולח ל-YouTube הודעת "listening" כך שיתחיל לשדר events (onError, onStateChange).
  // חייב להיקרא רק לאחר שה-iframe עלה (onload) — לפני כן contentWindow עדיין לא קיים.
  function sendListening(iframe) {
    try {
      iframe.contentWindow.postMessage(JSON.stringify({ event: "listening" }), "*");
    } catch (e) {}
  }

  var preconnected = false;
  function ensurePreconnect() {
    if (preconnected) return;
    preconnected = true;
    ["https://www.youtube.com", "https://i.ytimg.com"].forEach(function (href) {
      var link = document.createElement("link");
      link.rel = "preconnect";
      link.href = href;
      link.crossOrigin = "";
      document.head.appendChild(link);
    });
  }

  function createYouTubeProvider() {
    var container = null;
    var frameEl = null;
    var mounted = false;   // true בין play() ל-stop()
    var bufferingNow = false; // MZ-225: mid-song stall after playback started
    var pausedNow = false;  // paused or ended after playback started
    var isPlaying = false; // true כשקיבלנו onStateChange:1 (ניגון התחיל)
    var fallbackTimer = null;
    var currentSong = null;
    var round = 0;          // מזהה סיבוב ניגון; כל play()/stop() מבטל סיבובים קודמים
    var frameLoaded = false; // אירועים לפני onload של ה-iframe הנוכחי נחשבים ישנים

    // זמן מקסימלי (ms) מ-play() עד אירוע "מנגן" לפני שמדווחים תקיעה/חסימת autoplay.
    var START_TIMEOUT_MS = 8000;
    // SPEC-gameshow-look CAP-4: iOS (iPhone, iPad) blocks autoplay with sound in a new cross-origin iframe,
    // and YouTube then just shows its own play button. Once the frame has loaded, waiting the full 8 s
    // only delays the "tap ▶" prompt, so on iOS report the blocked start sooner.
    // SPEC-redesign-v1 G6: show the prompt at once; the short wait only lets a start that does work win.
    var IOS_BLOCKED_MS = 600;
    function isIOS() {
      var nav = window.navigator || {};
      var ua = nav.userAgent || "";
      return /iP(hone|ad|od)/.test(ua) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
    }
    function emit(name, extra) {
      var detail = { round: round };
      if (extra) for (var k in extra) detail[k] = extra[k];
      window.dispatchEvent(new CustomEvent(name, { detail: detail }));
    }

    function clearFallbackTimer() {
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
    }

    function isYouTubeOrigin(origin) {
      return typeof origin === "string" &&
        /^https:\/\/(www\.|m\.)?youtube(-nocookie)?\.com$/.test(origin);
    }

    // One event per real change: 1 = playing, 2 = paused, 3 = buffering, 0 = ended.
    function handleState(state) {
      if (state === 1) {
        clearFallbackTimer();
        var first = !isPlaying;
        var wasHeld = bufferingNow || pausedNow;
        isPlaying = true;
        bufferingNow = false;
        pausedNow = false;
        if (first) emit("muzika:playing");
        else if (wasHeld) emit("muzika:resumed");
      } else if (state === 3 && isPlaying && !bufferingNow && !pausedNow) {
        // MZ-225: timed modes only count playing time.
        bufferingNow = true;
        emit("muzika:buffering");
      } else if ((state === 2 || state === 0) && isPlaying && !pausedNow) {
        pausedNow = true;
        bufferingNow = false;
        emit("muzika:paused", { ended: state === 0 });
      }
    }

    // מאזין גלובלי יחיד לאירועי YouTube IFrame API.
    var listenerAdded = false;
    function ensureListener() {
      if (listenerAdded) return;
      listenerAdded = true;
      window.addEventListener("message", function (evt) {
        // פילטר: רק הודעות מיוטיוב (מארח מדויק, לא סתם מחרוזת שמכילה youtube.com),
        // ורק מה-iframe הנוכחי (חלון זר או iframe שהוחלף בינתיים מתעלמים ממנו).
        if (!isYouTubeOrigin(evt.origin)) return;
        if (!frameEl || !frameLoaded || typeof evt.data !== "string") return;
        if (evt.source && frameEl.contentWindow && evt.source !== frameEl.contentWindow) return;
        var data;
        try { data = JSON.parse(evt.data); } catch (e) { return; }
        if (!data) return;

        // YouTube reports the state in infoDelivery/initialDelivery; onStateChange does not always arrive.
        var state = null;
        if (data.event === "onStateChange") state = data.info;
        else if ((data.event === "infoDelivery" || data.event === "initialDelivery") && data.info) state = data.info.playerState;
        if (typeof state === "number") {
          handleState(state);
        } else if (data.event === "onError") {
          // 100 = סרטון לא קיים/הוסר, 101/150 = הטמעה חסומה ע"י הבעלים
          if (data.info === 100 || data.info === 101 || data.info === 150) {
            clearFallbackTimer();
            emit("muzika:videoUnavailable", { code: data.info });
          }
        }
      }, false);
    }

    return {
      name: "youtube",

      mount: function (containerEl) {
        container = containerEl;
      },

      // בונה iframe חדש מהיסוד (לא רק מחליף src) — כמו קודם, כדי לשמור על
      // autoplay אמין בין דפדפנים (CAP-3 של spec-song-shuffle).
      // opts.hideMetadata=true מציב title גנרי על ה-iframe בזמן שלב ההאזנה
      // (spec-reveal-flow CAP-1) — updateTitle() מחליף אותו אחרי חשיפה.
      play: function (song, opts) {
        if (!container) return;
        ensureListener();
        clearFallbackTimer();
        round++;
        var myRound = round;
        isPlaying = false;
        bufferingNow = false;
        pausedNow = false;
        frameLoaded = false;
        currentSong = song;
        container.innerHTML = ""; // iframe אחד לכל היותר: הקודם מוסר לפני יצירת החדש
        var iframe = document.createElement("iframe");
        iframe.src = embedSrc(song);
        iframe.title = (opts && opts.hideMetadata) ? "שיר מתנגן" : (song.title + " – " + song.artist);
        iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
        iframe.setAttribute("allowfullscreen", "");
        iframe.setAttribute("loading", "lazy");

        // לאחר שה-iframe עלה: שלח "listening" ליוטיוב כדי לקבל events
        iframe.addEventListener("load", function () {
          if (frameEl !== iframe || myRound !== round) return;
          frameLoaded = true;
          sendListening(iframe);
          if (isIOS()) {
            setTimeout(function () {
              if (frameEl !== iframe || myRound !== round || !mounted || isPlaying || !fallbackTimer) return;
              clearFallbackTimer();
              emit("muzika:playbackStalled", { reason: "no-start" });
            }, IOS_BLOCKED_MS);
          }
        });

        container.appendChild(iframe);
        frameEl = iframe;
        mounted = true;
        // watchdog חסום-זמן: אם לא הגיע אירוע "מנגן" (autoplay חסום, רשת חלשה,
        // אירוע שאבד) — מדווחים פעם אחת; ההחלטה מה לעשות שייכת ל-app.js.
        fallbackTimer = setTimeout(function () {
          fallbackTimer = null;
          if (myRound !== round || !mounted || isPlaying) return;
          emit("muzika:playbackStalled", { reason: frameLoaded ? "no-start" : "no-load" });
        }, START_TIMEOUT_MS);
        return myRound;
      },

      getRound: function () { return round; },
      startTimeoutMs: START_TIMEOUT_MS,

      updateTitle: function (song) {
        if (frameEl) frameEl.title = song.title + " – " + song.artist;
      },

      // Host tap after a blocked autoplay: ask the player that is already loaded to
      // play (inside the tap, so the browser can count it as a user gesture) instead
      // of building a new iframe, which hits the same autoplay block again.
      // Returns the round, or 0 when there is no loaded player (caller rebuilds).
      retry: function () {
        if (!frameEl || !frameLoaded || !mounted || isPlaying) return 0;
        var myRound = round;
        postCommand(frameEl, "playVideo");
        clearFallbackTimer();
        fallbackTimer = setTimeout(function () {
          fallbackTimer = null;
          if (myRound !== round || !mounted || isPlaying) return;
          emit("muzika:playbackStalled", { reason: "no-start" });
        }, START_TIMEOUT_MS);
        return myRound;
      },

      pause: function () { postCommand(frameEl, "pauseVideo"); },
      resume: function () { postCommand(frameEl, "playVideo"); },

      stop: function () {
        clearFallbackTimer();
        round++;
        if (container) container.innerHTML = "";
        frameEl = null;
        frameLoaded = false;
        mounted = false;
        isPlaying = false;
        currentSong = null;
      },

      // preload: אין דרך אמיתית "לטעון מראש" iframe של YouTube בלי להריץ
      // אותו בפועל — לכן זה best-effort: preconnect ל-domains הרלוונטיים +
      // prefetch לתמונה הממוזערת, כדי שהרשת כבר "חמה" כשה-iframe הבא נבנה.
      // עובד רק לשירים עם providerTrackId/youtubeId ידוע (לא לנפילת חיפוש).
      preload: function (song) {
        var id = song && trackId(song);
        if (!id) return;
        ensurePreconnect();
        var img = new Image();
        img.src = "https://i.ytimg.com/vi/" + encodeURIComponent(id) + "/hqdefault.jpg";
      },

      getPlaybackState: function () {
        return (mounted && isPlaying) ? "playing" : mounted ? "loading" : "stopped";
      }
    };
  }

  window.MuzikaMusicProvider = {
    // בגרסה זו יש ספק אחד בלבד; הפרמטר קיים כדי שקוד קורא (app.js) לא
    // יצטרך להשתנות ביום שיתווסף ספק שני אמיתי.
    eligibility: eligibility,
    isEligible: function (song) { return eligibility(song).ok; },
    create: function (providerName) {
      return createYouTubeProvider();
    }
  };
})();
