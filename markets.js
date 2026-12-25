// markets.js — SPEC-growth-markets CAP-7/CAP-9: a market is a language + a country (he-IL, es-MX).
// One record per market; code reads the record, it never branches on a country. Detection order
// (recommendation doc v3.0, 15.2): challenge link "m" > the player's saved choice > a device locale
// that names a known market > the language's default market > "<lang>-XX" for a language with no market card.
// Only the market id travels (analytics, challenge link). No location, no IP, nothing personal.
(function (root) {
  "use strict";

  var STORAGE_KEY = "muzika-market-v1";
  var CHANNELS = ["whatsapp", "telegram", "sms"];

  // The 11 market cards of the v3.0 recommendation (Russian starts with the diaspora in Israel).
  // channels: order of the share buttons. wave: suggested launch wave (15.7), information only.
  var MARKETS = [
    { id: "he-IL", lang: "he", country: "IL", wave: 1, channels: ["whatsapp", "telegram", "sms"] },
    { id: "fr-FR", lang: "fr", country: "FR", wave: 1, channels: ["whatsapp", "sms", "telegram"] },
    { id: "it-IT", lang: "it", country: "IT", wave: 1, channels: ["whatsapp", "telegram", "sms"] },
    { id: "de-DE", lang: "de", country: "DE", wave: 1, channels: ["whatsapp", "telegram", "sms"] },
    { id: "es-ES", lang: "es", country: "ES", wave: 2, channels: ["whatsapp", "telegram", "sms"] },
    { id: "es-MX", lang: "es", country: "MX", wave: 2, channels: ["whatsapp", "sms", "telegram"] },
    { id: "pt-BR", lang: "pt", country: "BR", wave: 2, channels: ["whatsapp", "telegram", "sms"] },
    { id: "en-US", lang: "en", country: "US", wave: 3, channels: ["sms", "whatsapp", "telegram"] },
    { id: "en-GB", lang: "en", country: "GB", wave: 3, channels: ["whatsapp", "sms", "telegram"] },
    { id: "ar-EG", lang: "ar", country: "EG", wave: 4, channels: ["whatsapp", "telegram", "sms"] },
    { id: "ar-SA", lang: "ar", country: "SA", wave: 4, channels: ["whatsapp", "telegram", "sms"] },
    { id: "ru-IL", lang: "ru", country: "IL", wave: 4, channels: ["telegram", "whatsapp", "sms"] }
  ];
  // Default market of a language when the device does not name a known country.
  var DEFAULT_FOR_LANG = { he: "he-IL", fr: "fr-FR", it: "it-IT", de: "de-DE", es: "es-ES", pt: "pt-BR", en: "en-US", ar: "ar-EG", ru: "ru-IL" };

  var BY_ID = {};
  MARKETS.forEach(function (m) { BY_ID[m.id] = m; });

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isKnown(id) { return typeof id === "string" && has(BY_ID, id); }
  function fallbackId(lang) { return /^[a-z]{2}$/.test(lang || "") ? lang + "-XX" : "xx-XX"; }
  // A valid market id for analytics: a known market or "<lang>-XX".
  function isValidId(id) { return isKnown(id) || (typeof id === "string" && /^[a-z]{2}-XX$/.test(id)); }

  function forLang(lang) {
    return MARKETS.filter(function (m) { return m.lang === lang; });
  }

  // From a list of BCP-47 tags (navigator.languages), the first one that names a known market of this language.
  function fromLocales(lang, tags) {
    tags = tags || [];
    for (var i = 0; i < tags.length; i++) {
      var parts = String(tags[i] || "").replace("_", "-").split("-");
      var l = (parts[0] || "").toLowerCase();
      if (l === "iw") l = "he";
      var region = "";
      for (var j = 1; j < parts.length; j++) if (/^[A-Za-z]{2}$/.test(parts[j])) { region = parts[j].toUpperCase(); break; }
      if (l === lang && region && isKnown(lang + "-" + region)) return lang + "-" + region;
    }
    return null;
  }

  // Pure detection. ctx: { lang, linkMarket, saved, locales }. Returns { id, method }.
  function detect(ctx) {
    ctx = ctx || {};
    var lang = ctx.lang;
    if (isKnown(ctx.linkMarket) && BY_ID[ctx.linkMarket].lang === lang) return { id: ctx.linkMarket, method: "link" };
    if (isKnown(ctx.saved) && BY_ID[ctx.saved].lang === lang) return { id: ctx.saved, method: "choice" };
    var loc = fromLocales(lang, ctx.locales);
    if (loc) return { id: loc, method: "device" };
    if (has(DEFAULT_FOR_LANG, lang)) return { id: DEFAULT_FOR_LANG[lang], method: "default" };
    return { id: fallbackId(lang), method: "none" };
  }

  function channelsFor(id) {
    return isKnown(id) ? BY_ID[id].channels.slice() : CHANNELS.slice();
  }

  var api = {
    MARKETS: MARKETS, CHANNELS: CHANNELS, STORAGE_KEY: STORAGE_KEY,
    isKnown: isKnown, isValidId: isValidId, forLang: forLang, fromLocales: fromLocales, detect: detect,
    channelsFor: channelsFor, get: get, set: set, refresh: refresh, info: function (id) { return isKnown(id) ? BY_ID[id] : null; }
  };

  // ---- browser state ----
  var current = null;
  var linkMarket = null;
  try {
    if (root && root.location) {
      var p = new URLSearchParams(root.location.search || "");
      if (p.get("seed")) linkMarket = isKnown(p.get("m")) ? p.get("m") : null; // only a challenge link may carry a market
    }
  } catch (e) { linkMarket = null; }

  function uiLang() { return (root && root.MuzikaLang && root.MuzikaLang.get && root.MuzikaLang.get()) || "he"; }
  function saved() { try { return root.localStorage.getItem(STORAGE_KEY); } catch (e) { return null; } }
  function locales() {
    var n = root && root.navigator;
    if (!n) return [];
    return (n.languages && n.languages.length) ? Array.prototype.slice.call(n.languages) : [n.language];
  }

  // Re-detects for the current language (on load and after a language change). Reports market_detected once per id.
  var reported = {};
  function refresh() {
    var r = detect({ lang: uiLang(), linkMarket: linkMarket, saved: saved(), locales: locales() });
    current = r.id;
    if (!reported[r.id]) {
      reported[r.id] = true;
      try { if (root.MuzikaAnalytics) root.MuzikaAnalytics.track("market_detected", { method: r.method }); } catch (e) { /* never blocks */ }
    }
    return r;
  }
  function get() { return current || detect({ lang: uiLang(), linkMarket: linkMarket, saved: saved(), locales: locales() }).id; }
  // The player picks a country in the language menu. "" clears the choice (back to automatic).
  function set(id) {
    var from = get();
    try {
      if (isKnown(id)) root.localStorage.setItem(STORAGE_KEY, id);
      else root.localStorage.removeItem(STORAGE_KEY);
    } catch (e) { /* storage blocked: the choice lasts for this visit only */ }
    linkMarket = null;
    if (isKnown(id) && BY_ID[id].lang === uiLang()) current = id; else refresh();
    if (from !== current) {
      try { if (root.MuzikaAnalytics) root.MuzikaAnalytics.track("market_switched", { from_market: from, to_market: current }); } catch (e) { /* ignore */ }
    }
    return current;
  }

  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MuzikaMarket = api;
})(typeof window !== "undefined" ? window : null);
