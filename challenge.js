// challenge.js — קישור אתגר: זרע (seed) בכתובת קובע את סדר השירים, כך שמי שנכנס
// לקישור מקבל את אותו רצף שירים כמו השולח (באותה גרסת מאגר ואותו מאגר זכאי).
// בלי זרע תקין, המשחק רנדומלי כרגיל. הכתובת לא נושאת שמות, ניקוד או מידע פרטי.
(function () {
  "use strict";

  var CANONICAL_URL = "https://muzika.sofrimyamim.com/";
  var CATALOG_VERSION = 1; // עולה כשמאגר/אלגוריתם הבחירה משתנים כך שרצפים ישנים כבר לא זהים
  var MAX_SEED = 4294967295;

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ולידציה קפדנית וחסומה: 1..4294967295 ספרות בלבד, בלי אפסים מובילים.
  function parseSeed(value) {
    if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return null;
    var n = Number(value);
    return n <= MAX_SEED ? n : null;
  }

  // קוד שפה: שתי אותיות קטנות בלבד; נתמך רק אם קיים במילון.
  function parseLang(value) {
    if (typeof value !== "string" || !/^[a-z]{2}$/.test(value)) return null;
    return window.I18N && window.I18N[value] ? value : null;
  }

  function parseVersion(value) {
    if (typeof value !== "string" || !/^[1-9]\d{0,2}$/.test(value)) return null;
    return Number(value);
  }

  // פרמטרים ציבוריים וחסומים בלבד: n = גודל מאגר זכאי (מספר), d = עשור, k = מצב "חדשים".
  // לעולם לא ניקוד, שמות, היסטוריה, מזהי שירים או מזהים אחרים.
  function parsePoolSize(value) {
    if (typeof value !== "string" || !/^[1-9]\d{0,4}$/.test(value)) return null;
    return Number(value);
  }
  function parseDecade(value) {
    if (typeof value !== "string" || !/^(19|20)\d0$/.test(value)) return null;
    var n = Number(value);
    return n >= 1900 && n <= 2090 ? n : null;
  }
  function parseNewMode(value) { return value === "1" ? true : null; }

  var params;
  try { params = new URLSearchParams(window.location.search); } catch (e) { params = new URLSearchParams(""); }
  var seed = parseSeed(params.get("seed"));
  var linkLang = seed !== null ? parseLang(params.get("lang")) : null;
  var linkVersion = seed !== null ? parseVersion(params.get("v")) : null;
  var linkPool = seed !== null ? parsePoolSize(params.get("n")) : null;
  var linkDecade = seed !== null ? parseDecade(params.get("d")) : null;
  var linkNew = seed !== null ? parseNewMode(params.get("k")) : null;

  var api = {
    isChallenge: false,
    role: null,            // "recipient" (opened a link) | "sender" (started one here)
    seed: null,
    lang: null,
    linkPool: null,
    decade: null,
    newMode: null,
    versionDiffers: false,
    poolDiffers: false,
    langDiffers: false,
    canonicalUrl: CANONICAL_URL,
    version: CATALOG_VERSION,
    parseSeed: parseSeed,
    parseLang: parseLang,
    parsePoolSize: parsePoolSize,
    parseDecade: parseDecade
  };

  function activate(s, role, info) {
    api.isChallenge = true;
    api.role = role;
    api.seed = s;
    api.lang = info.lang || null;
    api.linkPool = info.pool || null;
    api.decade = info.decade || null;
    api.newMode = info.newMode || null;
    api.versionDiffers = info.version !== CATALOG_VERSION;
    api.poolDiffers = false;
    api.langDiffers = false;
    window.MuzikaRandom = mulberry32(s);
  }

  // מתחיל את הרצף מחדש (אחרי איפוס מנוע/החלפת שפה) כדי שלא יישאר מצב RNG ישן.
  function rewind() {
    if (api.isChallenge) window.MuzikaRandom = mulberry32(api.seed);
  }

  // יציאה מפורשת למשחק רגיל: חוזרים ל-Math.random ומנקים פרמטרי אתגר מהכתובת.
  function exit() {
    api.isChallenge = false;
    api.role = null;
    api.seed = null;
    api.poolDiffers = false;
    api.langDiffers = false;
    api.versionDiffers = false;
    try { delete window.MuzikaRandom; } catch (e) { window.MuzikaRandom = undefined; }
    try {
      if (window.history && window.history.replaceState && window.location && window.location.pathname) {
        window.history.replaceState(null, "", window.location.pathname);
      }
    } catch (e) { /* URL cleanup is best effort */ }
    showBanner();
  }

  function note(key) {
    var n = window.MuzikaLang ? window.MuzikaLang.t(key) : "";
    return n && n !== key ? n : "";
  }

  function showBanner() {
    var banner = document.getElementById("challengeBanner");
    var exitBtn = document.getElementById("challengeExitBtn");
    if (!banner) return;
    if (!api.isChallenge) {
      banner.textContent = "";
      banner.hidden = true;
      if (exitBtn) exitBtn.hidden = true;
      return;
    }
    var text = window.MuzikaLang ? window.MuzikaLang.t(api.role === "sender" ? "challengeBannerSender" : "challengeBanner") : "";
    if (!text || text === "challengeBanner" || text === "challengeBannerSender") return;
    // Honest promise: only a matching version + pool + language gets the "same songs" note.
    if (api.role === "recipient") {
      if (api.versionDiffers || api.poolDiffers || api.langDiffers) {
        var diff = note("challengeVersionNote");
        if (diff) text += " " + diff;
      } else {
        var same = note("challengeSameNote");
        if (same) text += " " + same;
      }
    }
    banner.textContent = text;
    banner.hidden = false;
    if (exitBtn) exitBtn.hidden = false;
  }

  // app.js מדווח על המאגר בפועל אחרי כל טעינה — משווים לגודל/שפה שבקישור.
  function notePool(size, currentLang) {
    if (!api.isChallenge) return;
    api.poolDiffers = api.linkPool !== null && size !== api.linkPool;
    api.langDiffers = !!(api.lang && currentLang && api.lang !== currentLang);
    showBanner();
  }

  function newSeed() {
    return Math.floor(Math.random() * 1000000000) + 1;
  }

  // קישור אתגר: תמיד על הכתובת הקנונית; seed/lang/v + מסננים ציבוריים חסומים. אין שמות או ניקוד.
  function makeLink(opts) {
    opts = opts || {};
    var s = parseSeed(String(opts.seed || newSeed())) || newSeed();
    var l = parseLang(opts.lang || (window.MuzikaLang && window.MuzikaLang.get())) || null;
    var url = new URL(CANONICAL_URL);
    url.searchParams.set("seed", String(s));
    if (l) url.searchParams.set("lang", l);
    url.searchParams.set("v", String(CATALOG_VERSION));
    var n = opts.pool !== undefined && opts.pool !== null ? parsePoolSize(String(opts.pool)) : null;
    if (n !== null) url.searchParams.set("n", String(n));
    var d = opts.decade !== undefined && opts.decade !== null ? parseDecade(String(opts.decade)) : null;
    if (d !== null) url.searchParams.set("d", String(d));
    if (opts.newMode === true) url.searchParams.set("k", "1");
    return url.toString();
  }

  // יוצר אתגר חדש במפורש (לא משנה את המשחק הנוכחי עד start). מחזיר { seed, link }.
  var created = null;
  function create(opts) {
    opts = opts || {};
    var s = newSeed();
    var link = makeLink({ seed: s, pool: opts.pool, decade: opts.decade, newMode: opts.newMode });
    created = {
      seed: s, link: link,
      lang: parseLang(opts.lang || (window.MuzikaLang && window.MuzikaLang.get())) || null,
      pool: parsePoolSize(String(opts.pool)), decade: parseDecade(String(opts.decade)), newMode: opts.newMode === true
    };
    return { seed: s, link: link };
  }

  // הנשלח מתחיל את אותו אתגר אצלו (לחיצה מפורשת). בלי create קודם — לא עושה כלום.
  function startCreated() {
    if (!created) return false;
    activate(created.seed, "sender", { version: CATALOG_VERSION, lang: created.lang, pool: created.pool, decade: created.decade, newMode: created.newMode });
    showBanner();
    return true;
  }

  // קישור לשיתוף תוצאה: רק אם המשחק הנוכחי הוא באמת אתגר פעיל; אחרת null (אין הבטחת שווא).
  function activeLink() {
    if (!api.isChallenge || api.langDiffers || api.poolDiffers || api.versionDiffers) return null;
    return makeLink({ seed: api.seed, lang: api.lang, pool: api.linkPool, decade: api.decade, newMode: api.newMode });
  }

  api.showBanner = showBanner;
  api.notePool = notePool;
  api.rewind = rewind;
  api.exit = exit;
  api.create = create;
  api.startCreated = startCreated;
  api.activeLink = activeLink;
  api.makeLink = makeLink;
  window.MuzikaChallenge = api;

  if (seed !== null) {
    activate(seed, "recipient", { version: linkVersion, lang: linkLang, pool: linkPool, decade: linkDecade, newMode: linkNew });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showBanner);
    else showBanner();
  }
})();
