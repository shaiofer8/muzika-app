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

  var params;
  try { params = new URLSearchParams(window.location.search); } catch (e) { params = new URLSearchParams(""); }
  var seed = parseSeed(params.get("seed"));
  var lang = seed !== null ? parseLang(params.get("lang")) : null;
  var linkVersion = seed !== null ? parseVersion(params.get("v")) : null;
  var versionDiffers = seed !== null && linkVersion !== CATALOG_VERSION;

  if (seed !== null) {
    window.MuzikaRandom = mulberry32(seed);
  }

  function showBanner() {
    var banner = document.getElementById("challengeBanner");
    if (!banner) return;
    var text = window.MuzikaLang ? window.MuzikaLang.t("challengeBanner") : "";
    if (!text || text === "challengeBanner") return;
    if (versionDiffers) {
      var note = window.MuzikaLang.t("challengeVersionNote");
      if (note && note !== "challengeVersionNote") text += " " + note;
    }
    banner.textContent = text;
    banner.hidden = false;
  }

  function newSeed() {
    return Math.floor(Math.random() * 1000000000) + 1;
  }

  // קישור אתגר: תמיד על הכתובת הקנונית, רק seed/lang/v. אין שמות או ניקוד.
  function makeLink(opts) {
    opts = opts || {};
    var s = parseSeed(String(opts.seed || newSeed())) || newSeed();
    var l = parseLang(opts.lang || (window.MuzikaLang && window.MuzikaLang.get())) || null;
    var url = new URL(CANONICAL_URL);
    url.searchParams.set("seed", String(s));
    if (l) url.searchParams.set("lang", l);
    url.searchParams.set("v", String(CATALOG_VERSION));
    return url.toString();
  }

  window.MuzikaChallenge = {
    isChallenge: seed !== null,
    seed: seed,
    lang: lang,
    versionDiffers: versionDiffers,
    canonicalUrl: CANONICAL_URL,
    version: CATALOG_VERSION,
    parseSeed: parseSeed,
    parseLang: parseLang,
    showBanner: showBanner,
    makeLink: makeLink
  };
  if (seed !== null) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showBanner);
    else showBanner();
  }
})();
