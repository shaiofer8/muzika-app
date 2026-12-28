// app.js — לולאת המשחק: Listen → Guess → Reveal → Next (spec-reveal-flow),
// בחירה חכמה של השיר הבא דרך shuffleEngine.js (spec-smart-shuffle-engine),
// וניגון דרך שכבת ה-Provider ב-musicProvider.js (spec-music-provider-abstraction)
// — אין כאן יותר שום בנייה ישירה של URL של youtube.com.
// מופעל ע"י lang.js (MuzikaApp.init עם רשימת השירים של השפה הנוכחית),
// לא רץ אוטומטית עם טעינת הסקריפט — כדי לחכות לבחירת שפה/מאגר שירים.
(function () {
  "use strict";

  var provider = window.MuzikaMusicProvider && window.MuzikaMusicProvider.create();
  var engine = window.MuzikaShuffleEngine && window.MuzikaShuffleEngine.create();

  var current = null;     // השיר שמנוגן כרגע (null גם במסך שגיאה/ריק)
  var pendingNext = null; // "הצצה" לשיר הבא, מחושבת מראש לצורך preload — לא committed עדיין
  var pending = false;    // מגן מפני לחיצות-בזק על הכפתור הראשי/שיר-אחר
  var songs = [];         // מאגר מלא של השפה הנוכחית (לא מסונן) — מגיע מ-lang.js
  var newMode = false;    // מצב "חדשים" — לא נשמר בין ביקורים, ולא מתאפס במעבר שפה
  var gameStarted = false; // game_started נורה פעם אחת בלבד לכל טעינת דף

  var els = {
    title: document.getElementById("songTitle"),
    artist: document.getElementById("songArtist"),
    year: document.getElementById("songYear"),
    frame: document.getElementById("videoFrame"),
    revealState: document.getElementById("revealState"),
    trackInfo: document.querySelector(".track-info"),
    primaryBtn: document.getElementById("primaryBtn"),
    primaryIcon: document.getElementById("primaryIcon"),
    primaryLabel: document.getElementById("primaryLabel"),
    ytLink: document.getElementById("ytLink"),
    hideSongBtn: document.getElementById("hideSongBtn"),
    newBtn: document.getElementById("newBtn"),
    status: document.getElementById("playStatus"),
    retryBtn: document.getElementById("retryBtn"),
    pauseBtn: document.getElementById("pauseBtn"),
    pauseIcon: document.getElementById("pauseIcon"),
    roundBadge: document.getElementById("roundBadge"),
    roleTip: document.getElementById("roleTip"),
    roleTipClose: document.getElementById("roleTipClose")
  };

  var round = 0;             // סיבובי שיר בקבוצה/משחק הנוכחי (לא נשמר). דילוג אוטומטי וניסיון חוזר לא נספרים.
  var songsLoaded = false;   // המאגר נטען (גם אם ריק)
  var awaitingStart = false; // ביקור ראשון: הסיבוב הראשון מתחיל רק בלחיצה על "משחקים"
  var selectionArmed = false; // יש בחירה פעילה באנליטיקס שמחכה לאירוע playing ראשון
  var TIP_KEY = "muzika-roletip-v1";
  var tipEligible = false;   // הטיפ מוצג רק למי שראה את מסך "איך משחקים" בביקור הזה
  var tipDismissedNow = false;

  // ---------------------------------------------------------------------
  // מצבי ניגון מפורשים (MZ-103): idle / loading / playing / retry / offline /
  // unavailable / empty. כל מעבר מעדכן את ה-DOM סינכרונית (בלי טיימרים), ולכן
  // ה-UI מגיב מיידית. השיר הנוכחי (כותרת/אמן) נשאר מוצג בכל המצבים.
  // ---------------------------------------------------------------------
  var MAX_SAME_SONG_ATTEMPTS = 2; // ניסיון ראשון + ניסיון אוטומטי אחד לאותו שיר
  var MAX_AUTO_SKIPS = 3;         // דילוגים אוטומטיים רצופים לפני שעוצרים ומציגים "לא זמין"
  var playState = "idle";
  var activeRound = 0;    // סיבוב ה-provider שאירועיו רלוונטיים; כל השאר מתעלמים
  var attempts = 0;       // ניסיונות ניגון לשיר הנוכחי
  var failedInStreak = []; // שירים שנכשלו ברצף הדילוגים הנוכחי — לא נבחרים שוב
  var autoSkips = 0;      // דילוגים אוטומטיים רצופים (מתאפס כשמתחיל ניגון אמיתי)

  var STATE_TEXT = {
    loading: "statusLoading", retry: "statusRetry", offline: "statusOffline",
    unavailable: "statusUnavailable"
  };

  function setPlayState(state, noteKey) {
    playState = state;
    if (document.body && document.body.setAttribute) document.body.setAttribute("data-play-state", state);
    var key = noteKey || STATE_TEXT[state]; // noteKey: הודעה זמנית (למשל "מדלגים") במצב loading
    if (els.status) {
      els.status.hidden = !key;
      els.status.textContent = key ? t(key) : "";
      els.status.setAttribute("data-state", state);
    }
    if (els.retryBtn) {
      var showRetry = state === "retry" || state === "offline" || state === "unavailable";
      els.retryBtn.hidden = !showRetry || !current;
    }
    paused = false;
    refreshPauseButton();
  }

  // spec-player-controls CAP-1: play/pause from the game itself, so nobody has to tap the YouTube player.
  var paused = false;
  var PAUSE_LABELS = { // [pause, play]; languages not listed use English
    he: ["השהיה", "ניגון"], en: ["Pause", "Play"], es: ["Pausar", "Reproducir"], ru: ["Пауза", "Воспроизвести"],
    fr: ["Pause", "Lecture"], pt: ["Pausar", "Reproduzir"], de: ["Pause", "Abspielen"], it: ["Pausa", "Riproduci"],
    tr: ["Duraklat", "Oynat"], zh: ["暂停", "播放"], hi: ["रोकें", "चलाएं"], ja: ["一時停止", "再生"],
    ko: ["일시정지", "재생"], vi: ["Tạm dừng", "Phát"]
  };
  function refreshPauseButton() {
    if (!els.pauseBtn) return;
    var canPause = playState === "playing" && !paused;
    var lang = (document.documentElement && document.documentElement.lang) || "en";
    els.pauseBtn.disabled = !(playState === "playing" || playState === "retry") || !activeRound;
    if (els.pauseIcon) {
      els.pauseIcon.textContent = canPause || els.pauseBtn.disabled ? "⏸" : "▶";
      // SPEC-plum-lilac-look: the theme draws a line icon from data-icon; the glyph stays for old styles and tests.
      if (els.pauseIcon.setAttribute) els.pauseIcon.setAttribute("data-icon", canPause || els.pauseBtn.disabled ? "pause" : "play");
    }
    els.pauseBtn.setAttribute("aria-label", (PAUSE_LABELS[lang] || PAUSE_LABELS.en)[canPause || els.pauseBtn.disabled ? 0 : 1]);
  }
  if (els.pauseBtn) {
    els.pauseBtn.addEventListener("click", function () {
      if (!provider || !activeRound) return;
      if (playState === "playing" && !paused) provider.pause();
      else provider.resume();
    });
  }
  function onPauseChange(value) {
    return function (evt) {
      if (!isActive(evt) || playState !== "playing") return;
      paused = value;
      refreshPauseButton();
    };
  }
  window.addEventListener("muzika:paused", onPauseChange(true));
  window.addEventListener("muzika:resumed", onPauseChange(false));

  if (provider && els.frame) provider.mount(els.frame);

  function t(key) {
    return (window.MuzikaLang && window.MuzikaLang.t(key)) || key;
  }

  // The Android app opens the site with source=pwa and adds its own bridges (share sheet, ads).
  function inAndroidApp() {
    if (window.MuzikaShareNative || window.MuzikaAds) return true;
    try { return new URLSearchParams(window.location.search).get("source") === "pwa"; } catch (e) { return false; }
  }

  function track(name, params) {
    if (window.MuzikaAnalytics) window.MuzikaAnalytics.track(name, params);
  }

  // מפעיל מחדש את אנימציית ה-CSS "pop" (הסרה+הוספה כדי לאלץ reflow) — הן
  // במעבר לשיר חדש והן ברגע החשיפה עצמו.
  function replayPop() {
    if (!els.trackInfo) return;
    els.trackInfo.classList.remove("pop");
    void els.trackInfo.offsetWidth;
    els.trackInfo.classList.add("pop");
  }

  // ---------------------------------------------------------------------
  // שלושת מצבי התצוגה: האזנה (לפני חשיפה) / חשיפה / הודעת שגיאה-ריק.
  // ---------------------------------------------------------------------
  function refreshRound() {
    if (!els.roundBadge) return;
    els.roundBadge.hidden = round < 1;
    els.roundBadge.textContent = t("roundLabel") + " " + round;
  }

  // התחלת משחק חדש (איפוס ניקוד / משחק חוזר): הסיבוב הנוכחי הוא סיבוב 1 של המשחק החדש.
  window.addEventListener("muzika:matchrestart", function () {
    round = current ? 1 : 0;
    refreshRound();
  });

  function showRevealed(song) {
    els.title.textContent = song.title;
    els.artist.textContent = song.artist;
    els.year.textContent = song.year || t("unknownYear");
    els.revealState.hidden = false;
    els.ytLink.hidden = false;
    if (els.hideSongBtn) els.hideSongBtn.hidden = false;
    replayPop();
  }

  function showMessage(titleKey, hintKey) {
    els.title.textContent = t(titleKey);
    els.artist.textContent = t(hintKey);
    els.year.textContent = "—";
    els.revealState.hidden = false;
    els.ytLink.hidden = true;
    if (els.hideSongBtn) els.hideSongBtn.hidden = true;
  }

  function updatePrimaryButton() {
    els.primaryIcon.textContent = "▶️";
    els.primaryLabel.setAttribute("data-i18n", "nextBtn");
    els.primaryLabel.textContent = t("nextBtn");
  }

  // ---------------------------------------------------------------------
  // ניגון בפועל דרך ה-Provider + preload לשיר הבא הצפוי.
  // ---------------------------------------------------------------------
  // אירוע שלא שייך לסיבוב הפעיל (דילוג/החלפת שפה בינתיים) — מתעלמים ממנו.
  function isActive(evt) {
    return !!current && !!activeRound && !!evt && !!evt.detail && evt.detail.round === activeRound;
  }

  window.addEventListener("muzika:playing", function (evt) {
    if (!isActive(evt) || playState === "playing") return;
    autoSkips = 0;
    failedInStreak = [];
    setPlayState("playing");
    selectionArmed = false;
    // MZ-106: counted once per selection inside analytics (resume/buffer repeats are ignored there).
    if (window.MuzikaAnalytics) window.MuzikaAnalytics.providerPlaying();
  });

  function isOffline() {
    return typeof navigator !== "undefined" && navigator.onLine === false;
  }

  // opts.retry: ניסיון חוזר לאותו שיר (בלי rememberPlayed נוסף ובלי איפוס מונה דילוגים).
  function playSong(song, opts) {
    var retry = !!(opts && opts.retry);
    current = song;
    attempts = retry ? attempts + 1 : 1;
    if (!retry) {
      if (!(opts && opts.auto)) round++; // חילוף אוטומטי של שיר שנכשל הוא אותו סיבוב
      refreshRound();
      showTipOnce();
      rememberPlayed(song);
    }
    // MZ-106: arm one activation slot per selection (also after a terminal failure disarmed it).
    if (!retry || !selectionArmed) {
      selectionArmed = true;
      if (window.MuzikaAnalytics) window.MuzikaAnalytics.songSelected(songKey(song));
    }
    if (!retry) {
      // MZ-225: explicit local signal for the optional game-mode layer (no ids/urls). A year counts as verified only when the catalog says so.
      try {
        window.dispatchEvent(new CustomEvent("muzika:songselected", { detail: {
          auto: !!(opts && opts.auto), round: round,
          meta: { eligible: true, title: song.title, artist: song.artist, year: typeof song.year === "number" ? song.year : undefined, yearVerified: song.yearVerified === true }
        } }));
      } catch (e) { /* the optional layer never blocks playback */ }
    }
    els.ytLink.href = "https://www.youtube.com/results?search_query=" +
      encodeURIComponent(song.artist + " " + song.title);
    showRevealed(song); // המארח רואה את השיר גם כשהאודיו עדיין ממתין
    updatePrimaryButton();
    // This game shows the answer automatically (no reveal step), so never "reveal".
    if (window.MuzikaAnalytics) window.MuzikaAnalytics.answerDisplayed({ supportsReveal: false });
    if (isOffline()) {
      // ה-shell נטען מה-cache, אבל ניגון דורש חיבור — אין טעם להרים iframe.
      if (provider) provider.stop();
      activeRound = 0;
      setPlayState("offline");
    } else {
      activeRound = provider ? (provider.play(song) || 0) : 0;
      setPlayState("loading", opts && opts.auto ? "songUnavailableSkip" : null);
    }
    if (!retry) preloadNext();
  }

  function retryCurrent() {
    if (!current || !provider) return;
    track("playback_retry", { state: playState });
    // Autoplay was blocked but the player is loaded: start it from this tap.
    if (playState === "retry" && provider.retry && provider.retry()) {
      setPlayState("loading");
      return;
    }
    attempts = 0;
    autoSkips = 0;
    failedInStreak = [];
    playSong(current, { retry: true });
  }
  if (els.retryBtn) els.retryBtn.addEventListener("click", retryCurrent);

  // חזרת חיבור: מנסים שוב את השיר המוצג פעם אחת (לא לולאה).
  window.addEventListener("online", function () {
    if (playState === "offline" && current) retryCurrent();
  });
  window.addEventListener("offline", function () {
    if (current && (playState === "loading" || playState === "retry")) {
      activeRound = 0;
      if (provider) provider.stop();
      setPlayState("offline");
    }
  });

  // שיר לא ניתן לניגון: קופצים לשיר אחר זכאי (לא הנוכחי) עד MAX_AUTO_SKIPS פעמים,
  // ואז עוצרים במצב "לא זמין" עם כפתור ידני — לעולם לא לולאה אינסופית.
  function autoSkip() {
    if (autoSkips >= MAX_AUTO_SKIPS) { giveUp(); return; }
    autoSkips++;
    pendingNext = null;
    failedInStreak.push(current);
    if (window.MuzikaAnalytics) window.MuzikaAnalytics.songFailed();
    selectionArmed = false;
    if (!pickAndPlay({ exclude: failedInStreak, auto: true })) giveUp();
  }

  function giveUp() {
    activeRound = 0;
    if (provider) provider.stop();
    setPlayState("unavailable");
  }

  window.addEventListener("muzika:playbackStalled", function (evt) {
    if (!isActive(evt) || playState !== "loading") return;
    track("playback_stalled", { reason: evt.detail.reason, attempt: attempts });
    if (evt.detail.reason === "no-load" && attempts < MAX_SAME_SONG_ATTEMPTS) {
      playSong(current, { retry: true }); // רשת חלשה: ניסיון אוטומטי אחד
      return;
    }
    // autoplay חסום או שאין אירוע התחלה: נדרשת לחיצה (מחווה) — מציגים "לחצו לניגון".
    setPlayState("retry");
  });

  // מציץ לשיר הבא הצפוי בלי לקבוע אותו סופית (commit קורה רק כשבאמת
  // עוברים אליו, ב-pickAndPlay) — כדי ש-provider.preload() יספיק לחמם
  // רשת/thumbnail מראש (spec-music-provider-abstraction CAP-3).
  function preloadNext() {
    pendingNext = engine ? engine.pick(activePool()) : null;
    if (pendingNext && provider) provider.preload(pendingNext);
  }

  function clearDisplay(opts) {
    current = null;
    pendingNext = null;
    activeRound = 0;
    if (provider) provider.stop();
    setPlayState("empty");
    var newEmpty = opts && opts.newEmpty;
    var decadeEmpty = opts && opts.decadeEmpty;
    showMessage(newEmpty ? "newNoSongs" : decadeEmpty ? "decadeNoSongs" : "noSongs",
      newEmpty ? "newNoSongsHint" : decadeEmpty ? "decadeNoSongsHint" : "tryRefresh");
    updatePrimaryButton();
  }

  // "15 שנה אחרונות" (spec-kids-mode) — מחושב דינמית מהשנה הנוכחית בכל
  // קריאה, לא קבוע בקוד.
  function newMinYear() {
    return new Date().getFullYear() - 15;
  }

  function filterNew(list) {
    var minYear = newMinYear();
    return list.filter(function (s) {
      return typeof s.year === "number" && s.year >= minYear;
    });
  }

  // מאגר הבחירה הפעיל: כל השירים, או רק שירים "חדשים" מתוך מאגר השפה
  // הנוכחית, לפי מצב הכפתור. שדה s.enabled === false (spec-smart-shuffle-engine
  // §9) מוציא שיר מהבחירה בלי למחוק אותו מהקובץ.
  // Decade filter: null = all songs, otherwise the first year of the chosen decade.
  var decadeStart = null;
  var decadeSelect = document.getElementById("decadeSelect");
  if (decadeSelect) {
    decadeSelect.addEventListener("change", function () {
      decadeStart = decadeSelect.value === "all" ? null : Number(decadeSelect.value);
      current = null;
      pendingNext = null;
      pickAndPlay();
    });
  }

  // Hide decades the current language pack can't fill (spec-decade-filter-empty).
  // Fewer than 2 songs would only show the "no songs for this language" error.
  var DECADE_MIN_SONGS = 2;
  function updateDecadeOptions() {
    if (!decadeSelect) return;
    var counts = {};
    songs.forEach(function (s) {
      if (s.enabled === false || typeof s.year !== "number") return;
      var d = Math.floor(s.year / 10) * 10;
      counts[d] = (counts[d] || 0) + 1;
    });
    for (var i = 0; i < decadeSelect.options.length; i++) {
      var opt = decadeSelect.options[i];
      if (opt.value === "all") continue;
      var empty = (counts[Number(opt.value)] || 0) < DECADE_MIN_SONGS;
      opt.hidden = empty;
      opt.disabled = empty;
    }
    // MZ-203: עשור שנבחר ע"י המשתמש לא מורחב בשקט ל"הכל" במעבר שפה — האפשרות נשארת
    // גלויה ומוצג מצב ריק ברור (decadeNoSongs) עם הנחיה לבחור עשור אחר.
    if (decadeStart !== null) {
      for (var j = 0; j < decadeSelect.options.length; j++) {
        if (Number(decadeSelect.options[j].value) === decadeStart) {
          decadeSelect.options[j].hidden = false;
          decadeSelect.options[j].disabled = false;
        }
      }
    }
  }

  // Last 30 songs played, kept across visits (per device). Used to avoid repeats.
  var RECENT_KEY = "muzika-recent-v1";
  var RECENT_MAX = 30;
  var RECENT_MIN_POOL = 5; // if avoiding recent songs leaves fewer than this, ignore the list
  function songKey(s) { return s.artist + "|" + s.title; }
  function loadRecent() {
    try { var raw = localStorage.getItem(RECENT_KEY); var arr = raw ? JSON.parse(raw) : []; return Array.isArray(arr) ? arr : []; } catch (e) { return []; }
  }
  function rememberPlayed(s) {
    try {
      var arr = loadRecent().filter(function (k) { return k !== songKey(s); });
      arr.push(songKey(s));
      localStorage.setItem(RECENT_KEY, JSON.stringify(arr.slice(-RECENT_MAX)));
    } catch (e) { /* storage unavailable: just skip the memory */ }
  }

  // Songs the user chose "never show again" (per device).
  var HIDDEN_KEY = "muzika-hidden-v1";
  function loadHidden() {
    try { var raw = localStorage.getItem(HIDDEN_KEY); var arr = raw ? JSON.parse(raw) : []; return Array.isArray(arr) ? arr : []; } catch (e) { return []; }
  }
  function hideCurrent() {
    if (!current) return;
    try {
      var arr = loadHidden();
      if (arr.indexOf(songKey(current)) === -1) arr.push(songKey(current));
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(arr));
    } catch (e) { /* storage unavailable: the song simply comes back */ }
    pendingNext = null;
    pickAndPlay();
  }
  if (els.hideSongBtn) els.hideSongBtn.addEventListener("click", hideCurrent);

  // מאגר זכאי ללא העדפות אישיות של "לא חזרו לאחרונה": שירים מוסתרים (החרגה מפורשת של המשתמש),
  // עשור ומצב "חדשים". זה המאגר שגודלו נכנס לקישור אתגר.
  function challengePool() {
    var hiddenList = loadHidden();
    var base = songs.filter(function (s) { return s.enabled !== false && hiddenList.indexOf(songKey(s)) === -1; });
    if (decadeStart !== null) {
      base = base.filter(function (s) { return typeof s.year === "number" && s.year >= decadeStart && s.year < decadeStart + 10; });
    }
    return newMode ? filterNew(base) : base;
  }

  function challengeActive() {
    return !!(window.MuzikaChallenge && window.MuzikaChallenge.isChallenge);
  }

  // MZ-225: optional game-mode / event-pack restriction (a predicate from score.js). Null = no restriction.
  var poolFilter = null;
  var holdAuto = false; // MZ-225: a resumable session is waiting for the user's choice - never start audio on load

  function activePool() {
    var pool = challengePool();
    if (poolFilter) {
      try { pool = pool.filter(poolFilter); } catch (e) { poolFilter = null; }
    }
    // באתגר פעיל ההיסטוריה האישית לא משפיעה על הבחירה, כדי שפרופילים שקולים יקבלו אותו רצף.
    if (challengeActive()) return pool;
    var recent = loadRecent();
    var fresh = pool.filter(function (s) { return recent.indexOf(songKey(s)) === -1; });
    return fresh.length >= RECENT_MIN_POOL ? fresh : pool;
  }

  function keyOf(s) {
    return window.MuzikaShuffleEngine && window.MuzikaShuffleEngine.keyOf ?
      window.MuzikaShuffleEngine.keyOf(s) : songKey(s);
  }
  function poolHasKey(pool, song) {
    var k = keyOf(song);
    return pool.some(function (s) { return keyOf(s) === k; });
  }

  // MZ-203: חוזה הזכאות היחיד (musicProvider.eligibility) + ניקוי כפילויות מזהה הקלטה
  // בתוך מאגר אחד (הראשון נשאר; כיסויים עם מזהה שונה נשמרים).
  function eligibleDeduped(list) {
    var elig = window.MuzikaMusicProvider && window.MuzikaMusicProvider.eligibility;
    var seen = {};
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (s) {
      var e = elig ? elig(s) : { ok: !!(s && typeof s.title === "string" && s.title.trim() && typeof s.artist === "string" && s.artist.trim()), id: s && s.youtubeId };
      if (!e.ok) return;
      var k = "id:" + e.id;
      if (e.id && seen[k]) return;
      if (e.id) seen[k] = true;
      out.push(s);
    });
    return out;
  }

  // opts.exclude: שיר שאסור לבחור (למשל זה שנכשל). מחזיר true אם התחיל ניגון.
  function pickAndPlay(opts) {
    var pool = activePool();
    var exclude = opts && opts.exclude;
    if (exclude) {
      var excludeKeys = exclude.map(keyOf);
      pool = pool.filter(function (s) { return excludeKeys.indexOf(keyOf(s)) === -1; });
    }
    if (exclude && !pool.length) return false; // אין חלופה — הקורא מציג "לא זמין"
    if (!(opts && opts.auto)) { autoSkips = 0; failedInStreak = []; }

    // פחות מ-2 שירים בטווח בזמן שמצב "חדשים" דלוק שובר את מנגנון "לא לחזור
    // מיידית על השיר הקודם" — מוצגת הודעה ברורה במקום מסך ריק/תקיעה.
    if (newMode && pool.length < 2) {
      clearDisplay({ newEmpty: true });
      return false;
    }
    if (!pool.length) {
      clearDisplay(decadeStart !== null ? { decadeEmpty: true } : undefined);
      return false;
    }

    var next = (pendingNext && poolHasKey(pool, pendingNext)) ?
      pendingNext :
      (engine ? engine.pick(pool) : pool[Math.floor((window.MuzikaRandom ? window.MuzikaRandom() : Math.random()) * pool.length)]);
    if (engine) engine.commit(next);
    playSong(next, { auto: !!(opts && opts.auto) });
    return true;
  }

  // ---------------------------------------------------------------------
  // הכפתור הראשי: חשיפה (שלב 1) → הבא (שלב 2) → חוזר לחשיפה על השיר הבא...
  // ---------------------------------------------------------------------
  function onPrimaryClick() {
    if (pending) return;

    if (!current) { pickAndPlay(); return; } // מסך שגיאה — "הבא" מנסה שוב

    pending = true;
    if (window.MuzikaAnalytics) window.MuzikaAnalytics.songAdvanced();
    track("next_song");
    pickAndPlay();
    window.setTimeout(function () { pending = false; }, 500);
  }

  function updateNewButton() {
    if (!els.newBtn) return;
    els.newBtn.classList.toggle("active", newMode);
    els.newBtn.setAttribute("aria-pressed", newMode ? "true" : "false");
  }

  if (els.primaryBtn) els.primaryBtn.addEventListener("click", onPrimaryClick);

  // Auto-fit: shrink the game area (never enlarge) so it fits the visible height on any phone.
  var appShell = document.getElementById("appShell");
  // Zoom-based fitting shifted the layout in some Android WebViews, so the game is sized with CSS only.
  function fitToScreen() {
    if (appShell) appShell.style.zoom = "";
  }
  window.addEventListener("resize", fitToScreen);
  window.addEventListener("orientationchange", fitToScreen);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", fitToScreen);
  fitToScreen();
  window.addEventListener("load", fitToScreen);
  window.setTimeout(fitToScreen, 400);
  window.MuzikaFit = fitToScreen;

  // "איך משחקים": כרטיס אחד וכפתור "משחקים" שמנגן שיר מיד (spec-onboarding-fast-start).
  // מוצג פעם אחת בכל מכשיר (try/catch, כי localStorage עלול להיות חסום). קבוצות רק דרך "ניקוד".
  (function () {
    var howto = document.getElementById("howto");
    var play = document.getElementById("howtoPlay");
    if (!howto || !play) return;
    var KEY = "muzika-howto-v2"; // unchanged: players who saw the old how-to are not shown it again
    var seen = false;
    try { seen = !!localStorage.getItem(KEY); } catch (e) {}
    if (seen) return; // משתמש חוזר: בלי onboarding, השיר הראשון מתחיל מיד עם טעינת המאגר
    howto.hidden = false;
    awaitingStart = true;
    tipEligible = true;
    track("onboarding_shown");
    play.addEventListener("click", function () {
      howto.hidden = true;
      awaitingStart = false;
      try { localStorage.setItem(KEY, "1"); } catch (e) {}
      track("onboarding_play");
      // Inside the tap, so the browser lets the video start with sound.
      pendingNext = null;
      if (songsLoaded) pickAndPlay(); // אחרת setSongs יתחיל את הסיבוב ברגע שהמאגר מגיע
    });
  })();

  // טיפ הקשרי (מנחה/מנחים) — נסגר ונזכר; לא חוסם משחק.
  function tipDismissed() {
    try { return !!localStorage.getItem(TIP_KEY); } catch (e) { return false; }
  }
  function showTipOnce() {
    if (!els.roleTip || !tipEligible || tipDismissedNow || tipDismissed()) return;
    els.roleTip.hidden = false;
  }
  if (els.roleTipClose) {
    els.roleTipClose.addEventListener("click", function () {
      tipDismissedNow = true;
      if (els.roleTip) els.roleTip.hidden = true;
      try { localStorage.setItem(TIP_KEY, "1"); } catch (e) {}
    });
  }

  if (els.newBtn) {
    els.newBtn.addEventListener("click", function () {
      newMode = !newMode;
      updateNewButton();
      track("kids_mode_used", { enabled: newMode });
      pickAndPlay();
    });
  }

  // זיהוי שגיאת YouTube "סרטון לא זמין להטמעה" (קוד 150/101/100) — קפיצה
  // אוטומטית לשיר הבא בלי שהמשתמש יצטרך ללחוץ כלום.
  window.addEventListener("muzika:videoUnavailable", function (evt) {
    if (!isActive(evt)) return;
    track("video_unavailable"); // בלי מזהה שיר/כותרת (פרטיות)
    autoSkip();
  });

  // ---------------------------------------------------------------------
  // API ל-lang.js: קריאה עם מאגר שירים חדש (טעינה ראשונה או החלפת שפה).
  // ---------------------------------------------------------------------
  // סינון ציבורי מקישור אתגר (עשור / "חדשים") — מוחל פעם אחת, ורק אם הוא זמין במאגר הנוכחי.
  var challengeFiltersApplied = false;
  var challengeOpenedSent = false;
  function applyChallengeFilters() {
    var ch = window.MuzikaChallenge;
    if (challengeFiltersApplied || !ch || !ch.isChallenge || ch.role !== "recipient") return;
    challengeFiltersApplied = true;
    if (ch.decade && decadeSelect) {
      var opt = null;
      for (var i = 0; i < decadeSelect.options.length; i++) if (decadeSelect.options[i].value === String(ch.decade)) opt = decadeSelect.options[i];
      if (opt && !opt.disabled) { decadeSelect.value = String(ch.decade); decadeStart = ch.decade; }
    }
    if (ch.newMode) { newMode = true; updateNewButton(); }
  }

  // התחלה מפורשת של אתגר (לחיצת משתמש): מאפסים מנוע ו-RNG ומתחילים מהסיבוב הראשון.
  function startChallengeHere() {
    var ch = window.MuzikaChallenge;
    if (!ch || !ch.startCreated()) return false;
    track("challenge_started", { role: "sender" });
    if (engine) engine.reset();
    ch.rewind();
    pendingNext = null;
    current = null;
    pickAndPlay();
    return true;
  }

  // SPEC-growth-markets CAP-10: songs of the day (explicit tap). Same RNG path as a challenge, seed from date + language.
  function startDailyHere() {
    var ch = window.MuzikaChallenge;
    if (!ch || !ch.startDaily || !songsLoaded) return false;
    ch.startDaily({ pool: challengePool().length });
    track("daily_started");
    if (engine) engine.reset();
    ch.rewind();
    pendingNext = null;
    current = null;
    if (awaitingStart) return true; // first visit: the how-to's play button starts the sequence
    pickAndPlay();
    return true;
  }
  var dailyBtn = document.getElementById("dailyBtn");
  if (dailyBtn) dailyBtn.addEventListener("click", startDailyHere);

  function exitChallenge() {
    var ch = window.MuzikaChallenge;
    if (!ch || !ch.isChallenge) return;
    ch.exit();
    track("challenge_exit_normal");
    pendingNext = null; // ההצצה הבאה כבר לא תלויה ברצף האתגר
  }
  var exitBtn = document.getElementById("challengeExitBtn");
  if (exitBtn) exitBtn.addEventListener("click", exitChallenge);

  function setSongs(newSongs, opts) {
    songs = eligibleDeduped(newSongs);
    songsLoaded = true;
    activeRound = 0;
    if (provider) provider.stop(); // מבטל כל אירוע/טיימר מהסיבוב הקודם (שפה קודמת)
    if (engine) engine.reset(); // מאגר חדש (למשל שפה אחרת) = היסטוריית המנוע לא רלוונטית יותר
    updateDecadeOptions();
    applyChallengeFilters();
    if (window.MuzikaChallenge) window.MuzikaChallenge.rewind(); // מאגר/שפה חדשים: אין RNG ישן
    if (window.MuzikaChallenge && challengeActive()) {
      window.MuzikaChallenge.notePool(challengePool().length, window.MuzikaLang && window.MuzikaLang.get());
      if (!challengeOpenedSent && window.MuzikaChallenge.role === "recipient") {
        challengeOpenedSent = true; // תוצאת קישור (נפתח) נפרדת מכוונת הזמנה; בלי seed/שפה/ערכים
        var ch0 = window.MuzikaChallenge;
        track("challenge_link_opened", {
          same_setup: (ch0.versionDiffers || ch0.poolDiffers || ch0.langDiffers) ? "no" : "yes",
          has_app: inAndroidApp(), medium: ch0.medium || "none" // SPEC-viral-loop-phase1 CAP-2
        });
      }
    }
    current = null;
    pendingNext = null;
    if (!gameStarted) {
      gameStarted = true;
      track("game_session_started");
    }
    selectionArmed = false;
    if (window.MuzikaAnalytics) window.MuzikaAnalytics.songFailed(); // אירוע playing מאוחר של המאגר הקודם לא נספר
    refreshRound();
    if (opts && opts.silent) return; // lang.js יזום showError בעצמו
    if (holdAuto) return; // MZ-225: resume prompt pending - no audio before the user chooses
    if (awaitingStart) return; // ביקור ראשון: לא מנגנים לפני לחיצה מכוונת (אין ניגון מאחורי המסך)
    pickAndPlay();
  }

  window.MuzikaApp = {
    init: function (newSongs) { setSongs(newSongs); },
    reload: function (newSongs) { setSongs(newSongs); },
    // opts.langFailed: the language pack could not be loaded (e.g. offline) - say so honestly, not "no songs".
    showError: function (opts) {
      clearDisplay();
      if (opts && opts.langFailed) showMessage("langOffline", "langOfflineHint");
    },
    getPlayState: function () { return playState; },
    getActiveRound: function () { return activeRound; },
    getCurrentSongMeta: function () {
      return current ? { eligible: true, title: current.title, artist: current.artist, year: typeof current.year === "number" ? current.year : undefined, yearVerified: current.yearVerified === true } : null;
    },
    setPoolFilter: function (fn) { poolFilter = typeof fn === "function" ? fn : null; pendingNext = null; },
    holdAutoStart: function (on) { holdAuto = !!on; },
    // Explicit user action (e.g. "new game" in the resume banner): start a round now if nothing is playing.
    playNow: function () { if (songsLoaded && !current && !awaitingStart) pickAndPlay(); },
    // Eligible, non-hidden songs of the current language (for pack planning). Copies of the records, never mutated.
    getPlayableSongs: function () { return challengePool().slice(); },
    getChallengeConfig: function () {
      return { pool: challengePool().length, decade: decadeStart, newMode: newMode };
    },
    startChallenge: startChallengeHere,
    startDaily: startDailyHere,
    // Songs played in this game (SPEC-growth-sharing decision 1: the card says how many songs were played).
    getRound: function () { return round; },
    exitChallenge: exitChallenge
  };
})();
