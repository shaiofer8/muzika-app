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
  // SPEC-growth-sharing decision 2: the score to beat, display only, never trusted for anything else.
  function parseBeat(value) {
    if (typeof value !== "string" || !/^(0|[1-9]\d{0,3})$/.test(value)) return null;
    return Number(value);
  }
  // SPEC-growth-markets CAP-7: a market id from the closed list in markets.js, else nothing.
  function parseMarket(value) {
    return window.MuzikaMarket && window.MuzikaMarket.isKnown && window.MuzikaMarket.isKnown(value) ? value : null;
  }
  // "card": the short link printed inside the result card (SPEC-viral-loop-phase1 CAP-1); the head script in index.html
  // turns ?c=... into the full challenge query with utm_medium=card before any other script reads the address.
  var MEDIUMS = ["invite", "score", "challenge", "qr", "daily", "card"];
  function parseMedium(value) { return MEDIUMS.indexOf(value) >= 0 ? value : null; }

  var params;
  try { params = new URLSearchParams(window.location.search); } catch (e) { params = new URLSearchParams(""); }
  var seed = parseSeed(params.get("seed"));
  var linkLang = seed !== null ? parseLang(params.get("lang")) : null;
  var linkVersion = seed !== null ? parseVersion(params.get("v")) : null;
  var linkPool = seed !== null ? parsePoolSize(params.get("n")) : null;
  var linkDecade = seed !== null ? parseDecade(params.get("d")) : null;
  var linkNew = seed !== null ? parseNewMode(params.get("k")) : null;
  var linkBeat = seed !== null ? parseBeat(params.get("b")) : null;
  var linkMarket = seed !== null ? parseMarket(params.get("m")) : null;
  var linkMedium = parseMedium(params.get("utm_medium"));

  var api = {
    isChallenge: false,
    role: null,            // "recipient" (opened a link) | "sender" (started one here)
    seed: null,
    lang: null,
    linkPool: null,
    decade: null,
    newMode: null,
    beat: null,            // score to beat from the link (display only)
    market: null,          // market from the link
    medium: null,          // utm_medium of the link that opened this page
    versionDiffers: false,
    poolDiffers: false,
    langDiffers: false,
    canonicalUrl: CANONICAL_URL,
    version: CATALOG_VERSION,
    parseSeed: parseSeed,
    parseLang: parseLang,
    parsePoolSize: parsePoolSize,
    parseDecade: parseDecade,
    parseBeat: parseBeat,
    parseMarket: parseMarket
  };

  function activate(s, role, info) {
    api.isChallenge = true;
    api.role = role;
    api.seed = s;
    api.lang = info.lang || null;
    api.linkPool = info.pool || null;
    api.decade = info.decade || null;
    api.newMode = info.newMode || null;
    api.beat = typeof info.beat === "number" ? info.beat : null;
    api.market = info.market || null;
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
    var key = api.role === "sender" ? "challengeBannerSender" : api.role === "daily" ? "dailyBanner" : "challengeBanner";
    var text = window.MuzikaLang ? window.MuzikaLang.t(key) : "";
    if (!text || text === key) return;
    if (api.role === "recipient" && api.beat !== null) {
      var beat = note("challengeBeat");
      if (beat) text += " " + beat.replace("{b}", String(api.beat));
    }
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
    var b = opts.beat !== undefined && opts.beat !== null ? parseBeat(String(opts.beat)) : null;
    if (b !== null) url.searchParams.set("b", String(b));
    var m = parseMarket(opts.market !== undefined ? opts.market : (window.MuzikaMarket && window.MuzikaMarket.get && window.MuzikaMarket.get()));
    if (m && (!l || m.indexOf(l + "-") === 0)) url.searchParams.set("m", m);
    return url.toString();
  }

  // SPEC-viral-loop-phase1 CAP-1: the short form of a challenge link, printed inside the result card picture so it can be
  // read and typed (WhatsApp can drop the text next to an image). Same fields as the full link, nothing more:
  // c = <seed base36>.<lang>.<v>[.n<pool base36>][.d<decade/10>][.k][.b<beat base36>][.m<country>].
  // index.html expands it back to seed/lang/v/n/d/k/b/m. Returns null when the link is not a valid challenge link.
  function shortFromLink(link) {
    var u;
    try { u = new URL(String(link)); } catch (e) { return null; }
    if (u.origin + "/" !== CANONICAL_URL || (u.pathname !== "/" && u.pathname !== "")) return null;
    var p = u.searchParams;
    var s = parseSeed(p.get("seed")), l = p.get("lang"), v = parseVersion(p.get("v"));
    if (s === null || v === null || typeof l !== "string" || !/^[a-z]{2}$/.test(l)) return null;
    var parts = [s.toString(36), l, String(v)];
    var n = parsePoolSize(p.get("n")); if (n !== null) parts.push("n" + n.toString(36));
    var d = parseDecade(p.get("d")); if (d !== null) parts.push("d" + String(d / 10));
    if (p.get("k") === "1") parts.push("k");
    var b = parseBeat(p.get("b")); if (b !== null) parts.push("b" + b.toString(36));
    var m = p.get("m");
    if (typeof m === "string" && /^[a-z]{2}-[A-Z]{2}$/.test(m) && m.slice(0, 2) === l) parts.push("m" + m.slice(3));
    return CANONICAL_URL + "?c=" + parts.join(".");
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
  // opts.beat: the winning score of this game, carried as "b" (display only).
  function activeLink(opts) {
    if (!api.isChallenge || api.langDiffers || api.poolDiffers || api.versionDiffers) return null;
    return makeLink({ seed: api.seed, lang: api.lang, pool: api.linkPool, decade: api.decade, newMode: api.newMode, beat: opts && opts.beat });
  }

  // ---- SPEC-growth-markets CAP-10: songs of the day. Same seed for everyone playing one language on one local date.
  function dayKey(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }
  // FNV-1a over "YYYY-MM-DD|lang" -> 1..4294967295 (never 0, so it passes parseSeed).
  function dailySeed(day, lang) {
    var str = String(day) + "|" + String(lang || "");
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h === 0 ? 1 : h;
  }
  // Explicit user action. Starts today's sequence for the current language. Returns the seed.
  function startDaily(opts) {
    opts = opts || {};
    var l = parseLang(opts.lang || (window.MuzikaLang && window.MuzikaLang.get())) || null;
    var s = dailySeed(dayKey(opts.date), l);
    activate(s, "daily", { version: CATALOG_VERSION, lang: l, pool: parsePoolSize(String(opts.pool)), decade: null, newMode: null });
    showBanner();
    return s;
  }

  api.showBanner = showBanner;
  api.notePool = notePool;
  api.rewind = rewind;
  api.exit = exit;
  api.create = create;
  api.startCreated = startCreated;
  api.activeLink = activeLink;
  api.makeLink = makeLink;
  api.shortFromLink = shortFromLink;
  api.dailySeed = dailySeed;
  api.dayKey = dayKey;
  api.startDaily = startDaily;
  api.medium = linkMedium;
  window.MuzikaChallenge = api;

  // SPEC-growth-markets CAP-4: the Android app adds ir=1 only on the first open after an install whose
  // Play referrer it read. Reported once, with the medium and whether a challenge came with it. Nothing else.
  if (params.get("ir") === "1") {
    try {
      if (window.MuzikaAnalytics) window.MuzikaAnalytics.track("install_attributed", { medium: linkMedium || "none", has_challenge: seed !== null });
    } catch (e) { /* never blocks the game */ }
  }

  if (seed !== null) {
    activate(seed, "recipient", { version: linkVersion, lang: linkLang, pool: linkPool, decade: linkDecade, newMode: linkNew, beat: linkBeat, market: linkMarket });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showBanner);
    else showBanner();
  }
})();
