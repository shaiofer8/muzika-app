// MZ-310 SPEC-growth-markets (v3.0) + SPEC-growth-sharing: markets, QR, score to beat, songs of the day, result card,
// share bridge and channels, analytics market context, 15-language texts. vm + mocked DOM. No network.
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var crypto = require("crypto");
var assert = require("assert");

var ROOT = path.join(__dirname, "..");
var read = function (f) { return fs.readFileSync(path.join(ROOT, f), "utf8"); };
var passed = 0, failed = 0, pending = [];
function test(name, fn) { pending.push({ name: name, fn: fn }); }

function makeEl(id) {
  var handlers = {};
  var el = {
    id: id, hidden: false, textContent: "", value: "", href: "", disabled: false, style: {}, children: [], attrs: {},
    classList: { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } },
    addEventListener: function (n, f) { (handlers[n] = handlers[n] || []).push(f); },
    click: function () { (handlers.click || []).forEach(function (f) { f({ target: el }); }); },
    setAttribute: function (k, v) { el.attrs[k] = v; }, getAttribute: function (k) { return el.attrs[k] || null; }, removeAttribute: function () {},
    appendChild: function (c) { el.children.push(c); return c; }, insertBefore: function (c) { el.children.unshift(c); return c; },
    querySelector: function () { return null; }, querySelectorAll: function () { return []; }, focus: function () {}, select: function () {}
  };
  return el;
}

// opts: search, navLang (array), ua, bridge, share, clipboard, store
function boot(opts) {
  opts = opts || {};
  var els = {}, events = [], opened = [], storage = Object.assign({}, opts.store || {});
  var doc = {
    readyState: "complete", title: "", head: makeEl("head"), body: makeEl("body"), documentElement: makeEl("html"),
    getElementById: function (id) { return els[id] || (els[id] = makeEl(id)); },
    querySelector: function () { return null; }, querySelectorAll: function () { return []; },
    createElement: function (t) { return makeEl(t); }, addEventListener: function () {}
  };
  var win = {
    location: { search: opts.search || "", pathname: "/" }, document: doc, console: console,
    addEventListener: function () {}, setTimeout: function () { return 1; }, clearTimeout: function () {},
    open: function (u) { opened.push(u); }, history: { replaceState: function () {} },
    MuzikaAnalytics: { track: function (n, p) { events.push({ name: n, params: p || {} }); } }
  };
  if (opts.bridge) win.MuzikaShareNative = opts.bridge;
  win.window = win;
  var langs = opts.navLang || ["en-US"];
  var nav = { languages: langs, language: langs[0], userAgent: opts.ua || "Mozilla/5.0 (X11)" };
  if (opts.share) nav.share = opts.share;
  if (opts.clipboard) nav.clipboard = opts.clipboard;
  var ls = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
    setItem: function (k, v) { storage[k] = String(v); }, removeItem: function (k) { delete storage[k]; }
  };
  win.localStorage = ls;
  win.navigator = nav;
  var ctx = vm.createContext({
    window: win, document: doc, navigator: nav, URL: URL, URLSearchParams: URLSearchParams, Promise: Promise,
    console: console, Math: Math, Date: Date, JSON: JSON, Intl: Intl, Array: Array, Object: Object, localStorage: ls,
    unescape: unescape, encodeURIComponent: encodeURIComponent, setTimeout: win.setTimeout, clearTimeout: win.clearTimeout
  });
  (opts.files || ["i18n.js", "markets.js", "challenge.js", "qr.js", "shareCard.js", "share.js"]).forEach(function (f) {
    vm.runInContext(read(f), ctx, { filename: f });
  });
  win.MuzikaLang = { current: opts.lang || "en", t: function (k) { var d = win.I18N[this.current] || {}; return d[k] || win.I18N.he[k] || k; }, get: function () { return this.current; } };
  return { win: win, els: els, events: events, opened: opened, storage: storage };
}
function names(e) { return e.events.map(function (x) { return x.name; }); }

var M = require("../markets.js");
var Q = require("../qr.js");
var C = require("../shareCard.js");

// ---------------------------------------------------------------- markets (CAP-7)
test("markets: the 11 market cards of v3.0 (Russian as diaspora) with valid ids and channel lists", function () {
  var ids = M.MARKETS.map(function (m) { return m.id; });
  ["he-IL", "en-US", "en-GB", "es-ES", "es-MX", "fr-FR", "it-IT", "de-DE", "pt-BR", "ar-EG", "ar-SA", "ru-IL"].forEach(function (id) { assert.ok(ids.indexOf(id) >= 0, id); });
  M.MARKETS.forEach(function (m) {
    assert.ok(/^[a-z]{2}-[A-Z]{2}$/.test(m.id));
    assert.deepStrictEqual(m.channels.slice().sort(), ["sms", "telegram", "whatsapp"]);
  });
});
test("markets: detection order link > choice > device > language default > <lang>-XX", function () {
  assert.deepStrictEqual(M.detect({ lang: "es", linkMarket: "es-MX", saved: "es-ES", locales: ["es-ES"] }), { id: "es-MX", method: "link" });
  assert.deepStrictEqual(M.detect({ lang: "es", saved: "es-MX", locales: ["es-ES"] }), { id: "es-MX", method: "choice" });
  assert.deepStrictEqual(M.detect({ lang: "es", locales: ["en-US", "es-MX"] }), { id: "es-MX", method: "device" });
  assert.deepStrictEqual(M.detect({ lang: "es", locales: ["es-AR"] }), { id: "es-ES", method: "default" });
  assert.deepStrictEqual(M.detect({ lang: "tr", locales: ["tr-TR"] }), { id: "tr-XX", method: "none" });
  assert.deepStrictEqual(M.detect({ lang: "he", locales: ["iw-IL"] }), { id: "he-IL", method: "device" });
  // a market of another language never wins
  assert.strictEqual(M.detect({ lang: "fr", linkMarket: "es-MX", saved: "de-DE" }).id, "fr-FR");
  assert.strictEqual(M.isKnown("xx-YY"), false);
  assert.strictEqual(M.isKnown("<script>"), false);
});
test("markets: channel order follows the market (US texts first, Russian Telegram first)", function () {
  assert.strictEqual(M.channelsFor("en-US")[0], "sms");
  assert.strictEqual(M.channelsFor("ru-IL")[0], "telegram");
  assert.strictEqual(M.channelsFor("it-IT")[0], "whatsapp");
  assert.deepStrictEqual(M.channelsFor("tr-XX"), ["whatsapp", "telegram", "sms"]);
});
test("markets: a manual choice is saved, reported once as market_switched, and cleared with ''", function () {
  var e = boot({ lang: "es", navLang: ["es-ES"] });
  e.win.MuzikaMarket.refresh();
  assert.strictEqual(e.win.MuzikaMarket.get(), "es-ES");
  assert.strictEqual(e.win.MuzikaMarket.set("es-MX"), "es-MX");
  assert.strictEqual(e.storage["muzika-market-v1"], "es-MX");
  assert.deepStrictEqual(names(e).filter(function (n) { return n === "market_switched"; }).length, 1);
  e.win.MuzikaMarket.set("");
  assert.strictEqual(e.storage["muzika-market-v1"], undefined);
  assert.strictEqual(e.win.MuzikaMarket.get(), "es-ES");
});

// ---------------------------------------------------------------- QR (CAP-5)
test("qr: structure and a pinned snapshot of a full challenge link (decoded by an independent reader when written)", function () {
  var link = "https://muzika.sofrimyamim.com/?seed=4242&lang=he&v=1&b=12&m=he-IL&utm_source=share&utm_medium=qr";
  var c = Q.encode(link);
  assert.strictEqual(c.size, c.version * 4 + 17);
  // finder pattern corners are dark, separators light
  [[0, 0], [c.size - 1, 0], [0, c.size - 1]].forEach(function (p) { assert.strictEqual(c.get(p[0], p[1]), true); });
  assert.strictEqual(c.get(7, 7), false);
  var bits = ""; for (var y = 0; y < c.size; y++) for (var x = 0; x < c.size; x++) bits += c.get(x, y) ? 1 : 0;
  assert.strictEqual(crypto.createHash("sha256").update(bits).digest("hex"), "28366219b0c23517de301ca3a711b0f0163ee15a7532a44cea18bbb6173281f9");
});
test("qr: versions grow with the text, too long returns null, drawing paints the quiet zone", function () {
  assert.strictEqual(Q.encode("HELLO").version, 1);
  assert.ok(Q.encode("x".repeat(300)).version > 10);
  assert.strictEqual(Q.encode("x".repeat(2000)), null);
  var rects = 0; var ctx = { fillRect: function () { rects++; } };
  var full = Q.draw(ctx, Q.encode("HELLO"), 0, 0, 2);
  assert.strictEqual(full, (21 + 8) * 2);
  assert.ok(rects > 100);
});

// ---------------------------------------------------------------- challenge link: b, m, daily (decision 2, CAP-7, CAP-10)
test("link: b (score to beat) and m (market) parsed strictly; bad values dropped", function () {
  var e = boot({ search: "?seed=77&lang=fr&v=1&b=12&m=fr-FR" });
  assert.strictEqual(e.win.MuzikaChallenge.beat, 12);
  assert.strictEqual(e.win.MuzikaChallenge.market, "fr-FR");
  ["-1", "10000", "1e3", "012", "x", "%00"].forEach(function (b) {
    assert.strictEqual(boot({ search: "?seed=77&b=" + encodeURIComponent(b) }).win.MuzikaChallenge.beat, null, b);
  });
  ["xx-YY", "fr-fr", "<x>", "fr"].forEach(function (m) {
    assert.strictEqual(boot({ search: "?seed=77&m=" + encodeURIComponent(m) }).win.MuzikaChallenge.market, null, m);
  });
  assert.strictEqual(boot({ search: "?b=5" }).win.MuzikaChallenge.beat, null, "b without a seed is ignored");
});
test("link: makeLink carries b and the market of its own language only", function () {
  var e = boot({ lang: "fr", navLang: ["fr-FR"] });
  e.win.MuzikaMarket.refresh();
  var u = new URL(e.win.MuzikaChallenge.makeLink({ seed: 5, lang: "fr", beat: 7 }));
  assert.strictEqual(u.searchParams.get("b"), "7");
  assert.strictEqual(u.searchParams.get("m"), "fr-FR");
  var u2 = new URL(e.win.MuzikaChallenge.makeLink({ seed: 5, lang: "de", beat: 99999 }));
  assert.strictEqual(u2.searchParams.get("b"), null);
  assert.strictEqual(u2.searchParams.get("m"), null, "a French market never rides on a German link");
});
test("link: recipient banner shows the score to beat", function () {
  var e = boot({ search: "?seed=77&lang=en&v=1&b=12" });
  e.win.MuzikaChallenge.showBanner();
  assert.ok(/12/.test(e.els.challengeBanner.textContent), e.els.challengeBanner.textContent);
});
test("daily: same seed for one language and date, different for another date or language; role daily", function () {
  var e = boot({ lang: "it" });
  var ch = e.win.MuzikaChallenge;
  var a = ch.dailySeed("2026-12-25", "it");
  assert.strictEqual(a, ch.dailySeed("2026-12-25", "it"));
  assert.notStrictEqual(a, ch.dailySeed("2026-12-26", "it"));
  assert.notStrictEqual(a, ch.dailySeed("2026-12-25", "fr"));
  assert.ok(a >= 1 && a <= 4294967295);
  var s = ch.startDaily({ date: new Date(2026, 11, 25), lang: "it", pool: 400 });
  assert.strictEqual(s, a);
  assert.strictEqual(ch.role, "daily");
  assert.strictEqual(typeof e.win.MuzikaRandom, "function");
  var link = new URL(ch.activeLink({ beat: 9 }));
  assert.strictEqual(link.searchParams.get("seed"), String(a));
  assert.strictEqual(link.searchParams.get("b"), "9");
});
test("install attribution: ir=1 reports install_attributed once with the medium; no ir, no event", function () {
  var e = boot({ search: "?seed=77&lang=en&v=1&utm_source=share&utm_medium=qr&ir=1" });
  var ev = e.events.filter(function (x) { return x.name === "install_attributed"; });
  assert.strictEqual(ev.length, 1);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ev[0].params)), { medium: "qr", has_challenge: true });
  assert.strictEqual(names(boot({ search: "?seed=77" })).indexOf("install_attributed"), -1);
});

// ---------------------------------------------------------------- result card (CAP-2, decisions 1 and 4)
function tEn() { var I = boot({}).win.I18N; return function (k) { return I.en[k] || k; }; }
test("card: winning team score and songs; names off by default, on only for typed names", function () {
  var t = tEn();
  var g = [{ name: "Secret Team", score: 7, custom: true }, { name: "", score: 4, custom: false }];
  var m = C.model({ t: t, lang: "en", groups: g, songs: 15, link: "https://muzika.sofrimyamim.com/?seed=1", kind: "challenge" });
  assert.strictEqual(m.headline, "Team 1 won with 7 points");
  assert.strictEqual(m.sub, "Score to beat: 7 \u00b7 15 songs", "SPEC-share-card-v4: a challenge card shows the score to beat");
  assert.ok(m.message.indexOf("Secret") === -1);
  assert.ok(/same songs/.test(m.message));
  assert.ok(m.message.slice(-38) === "https://muzika.sofrimyamim.com/?seed=1");
  var on = C.model({ t: t, lang: "en", groups: g, showNames: true, songs: 15, link: "", kind: "plain" });
  assert.strictEqual(on.headline, "Secret Team won with 7 points");
  assert.strictEqual(on.rows[1].label, "Team 2", "an untyped default name stays a default label");
  assert.strictEqual(on.sub, "15 songs", "a plain card shows only the songs played");
  assert.strictEqual(on.caption, "", "no link, no scan caption");
});
test("card: tie, single team, zero songs, bounded scores, cleaned names, linkText without query", function () {
  var t = tEn();
  assert.strictEqual(C.model({ t: t, groups: [{ score: 3 }, { score: 3 }] }).headline, "Tie at 3 points");
  assert.strictEqual(C.model({ t: t, groups: [{ score: 5 }] }).headline, "5 points");
  assert.strictEqual(C.model({ t: t, groups: [{ score: 99999 }, { score: 1 }] }).top, 9999);
  assert.strictEqual(C.model({ t: t, groups: [{ score: 1 }, { score: 0 }], songs: 0 }).sub, "");
  assert.strictEqual(C.clean("a\u202ebad\u0007 name"), "a bad name");
  assert.strictEqual(C.model({ t: t, groups: [{ score: 1 }], link: "https://muzika.sofrimyamim.com/?seed=1&b=2" }).linkText, "muzika.sofrimyamim.com");
});
test("card: draw runs on a canvas-like context in RTL and LTR and never writes a song title", function () {
  var texts = [];
  function ctx() {
    var noop = function () {};
    var grad = { addColorStop: noop };
    return {
      fillRect: noop, beginPath: noop, moveTo: noop, lineTo: noop, quadraticCurveTo: noop, arc: noop, closePath: noop, fill: noop, stroke: noop,
      save: noop, restore: noop, translate: noop, rotate: noop, scale: noop,
      createLinearGradient: function () { return grad; }, createRadialGradient: function () { return grad; },
      measureText: function (s) { return { width: String(s).length * 20 }; }, fillText: function (s) { texts.push(String(s)); }
    };
  }
  var I = boot({}).win.I18N;
  ["he", "ar", "en"].forEach(function (l) {
    var m = C.model({ t: function (k) { return I[l][k]; }, lang: l, groups: [{ score: 2 }, { score: 1 }], songs: 3, link: "https://muzika.sofrimyamim.com/" });
    C.draw(ctx(), m, null);
  });
  assert.ok(texts.length > 10);
  assert.ok(texts.every(function (s) { return !/youtube|artist|title/i.test(s); }));
});

// ---------------------------------------------------------------- share: bridge, channels, store referrer (CAP-1, CAP-4, CAP-9)
test("share: the Android bridge is used first, with the image, and reported as share_bridge_opened", async function () {
  var got = null;
  var e = boot({ bridge: { share: function (text, img) { got = [text, img]; return true; } }, share: function () { throw new Error("must not be used"); } });
  var out = await e.win.MuzikaShareCore.run({ source: "score", text: "hi https://x", imageBase64: "QUJD" });
  assert.strictEqual(out, "bridge_opened");
  assert.deepStrictEqual(got, ["hi https://x", "QUJD"]);
  assert.deepStrictEqual(names(e), ["share_clicked", "share_bridge_opened"]);
  assert.strictEqual(e.events[1].params.image, true);
});
test("share: the app's origin-restricted message bridge gets one JSON message with text and image", async function () {
  var msgs = [];
  var e = boot({ bridge: { postMessage: function (m) { msgs.push(m); } } });
  var out = await e.win.MuzikaShareCore.run({ source: "score", text: "go", imageBase64: "QUJD" });
  assert.strictEqual(out, "bridge_opened");
  assert.deepStrictEqual(JSON.parse(msgs[0]), { type: "share", text: "go", image: "QUJD" });
});
test("share: a refused bridge falls through to the web share sheet", async function () {
  var used = false;
  var e = boot({ bridge: { share: function () { return false; } }, share: function () { used = true; return Promise.resolve(); } });
  var out = await e.win.MuzikaShareCore.run({ source: "score", text: "x" });
  assert.strictEqual(out, "native_resolved");
  assert.ok(used);
});
test("share: channel deep links (WhatsApp, Telegram, SMS) carry the message and nothing else", function () {
  var S = boot({}).win.MuzikaShareCore;
  var text = "We played. Beat us?\nhttps://muzika.sofrimyamim.com/?seed=1";
  assert.strictEqual(S.channelUrl("whatsapp", text), "https://wa.me/?text=" + encodeURIComponent(text));
  var tg = new URL(S.channelUrl("telegram", text, "https://muzika.sofrimyamim.com/?seed=1"));
  assert.strictEqual(tg.origin, "https://t.me");
  assert.strictEqual(tg.searchParams.get("url"), "https://muzika.sofrimyamim.com/?seed=1");
  assert.strictEqual(tg.searchParams.get("text"), "We played. Beat us?");
  assert.strictEqual(S.channelUrl("sms", text), "sms:?&body=" + encodeURIComponent(text));
  assert.strictEqual(S.channelUrl("email", text), null);
});
test("share: the store referrer carries only allowlisted challenge keys plus the source", function () {
  var S = boot({}).win.MuzikaShareCore;
  var link = "https://muzika.sofrimyamim.com/?seed=123&lang=he&v=1&b=4&m=he-IL&evil=%3Cx%3E&n=55";
  var ref = new URL(S.playLink("challenge", link)).searchParams.get("referrer");
  assert.strictEqual(ref, "seed=123&lang=he&v=1&n=55&b=4&m=he-IL&utm_source=share&utm_medium=challenge");
  assert.strictEqual(new URL(S.playLink("invite")).searchParams.get("referrer"), "utm_source=share&utm_medium=invite");
  assert.strictEqual(S.playLink("bogus"), S.PLAY_URL);
});
test("play-in-app link: only for a challenge recipient in an Android browser, never inside the app", function () {
  var android = "Mozilla/5.0 (Linux; Android 14) Chrome/130";
  var e = boot({ search: "?seed=9&lang=en&v=1&utm_medium=qr", ua: android });
  assert.strictEqual(e.els.playInAppLink.hidden, false);
  var ref = new URL(e.els.playInAppLink.href).searchParams.get("referrer");
  assert.ok(/^seed=9&lang=en&v=1/.test(ref) && /utm_medium=qr$/.test(ref), ref);
  assert.strictEqual(boot({ search: "?seed=9", ua: "iPhone" }).els.playInAppLink.hidden, true);
  assert.strictEqual(boot({ search: "", ua: android }).els.playInAppLink.hidden, true);
  assert.strictEqual(boot({ search: "?seed=9", ua: android, bridge: { share: function () { return true; } } }).els.playInAppLink.hidden, true);
});

// ---------------------------------------------------------------- analytics market context (REQ-21)
test("analytics: every event carries market and ui_lang when clean; the new events are allowlisted", function () {
  var sent = [];
  var win = { location: { search: "" }, document: { visibilityState: "visible", addEventListener: function () {}, createElement: function () { return {}; }, head: { appendChild: function () {} } },
    addEventListener: function () {}, navigator: {}, localStorage: { getItem: function () { return null; }, setItem: function () {} } };
  win.window = win;
  var ctx = vm.createContext({ window: win, document: win.document, navigator: {}, localStorage: win.localStorage, setTimeout: setTimeout, clearTimeout: clearTimeout, console: console, Math: Math, Date: Date, JSON: JSON, Object: Object, Promise: Promise });
  vm.runInContext(read("analytics.js"), ctx);
  win.gtag = function (kind, name, p) { if (kind === "event") sent.push({ name: name, p: p }); };
  win.MuzikaMarket = { get: function () { return "es-MX"; } };
  win.MuzikaLang = { get: function () { return "es"; } };
  win.MuzikaAnalytics.track("share_card_shown", { trigger: "finale", kind: "challenge" });
  var last = sent[sent.length - 1];
  assert.strictEqual(last.p.market, "es-MX");
  assert.strictEqual(last.p.ui_lang, "es");
  win.MuzikaMarket = { get: function () { return "<script>"; } };
  win.MuzikaAnalytics.track("qr_shown", { kind: "daily" });
  assert.strictEqual(sent[sent.length - 1].p.market, undefined, "a dirty market never leaves");
  var A = win.MuzikaAnalytics;
  ["share_card_shown", "share_bridge_opened", "share_channel_opened", "link_copied", "qr_shown", "card_names_toggled", "install_attributed",
    "challenge_match_completed", "daily_started", "play_in_app_clicked", "market_detected", "market_switched"].forEach(function (n) {
    assert.notStrictEqual(A.sanitize(n, {}), null, n);
  });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(A.sanitize("share_channel_opened", { source: "score", channel: "email", text: "x" }))), { source: "score" });
});

// ---------------------------------------------------------------- texts (CAP-8) and policy
test("texts: every new key exists in all 15 languages; no unmeasured statistic anywhere", function () {
  var I = boot({}).win.I18N, L = boot({}).win.LANGS;
  var keys = ["cardWon", "cardTie", "cardSolo", "cardSongs", "shareScoreChallenge", "shareScoreDaily", "shareScorePlain", "shareCta", "copyLink",
    "qrCaption", "showNames", "cardPreviewAlt", "challengeBeat", "dailyBtn", "dailyBanner", "playInApp", "marketLabel", "marketAuto", "via_whatsapp", "via_telegram", "via_sms"];
  assert.strictEqual(L.length, 15);
  L.forEach(function (l) {
    keys.forEach(function (k) { assert.ok(typeof I[l.code][k] === "string" && I[l.code][k].length, l.code + "." + k); });
    assert.ok(I[l.code].cardWon.indexOf("{winner}") >= 0 && I[l.code].cardWon.indexOf("{score}") >= 0, l.code);
    assert.ok(I[l.code].challengeBeat.indexOf("{b}") >= 0, l.code);
  });
  var all = read("i18n.js") + read("shareCard.js") + read("score.js") + read("share.js");
  assert.ok(!/1 in 10|1 מ-10|1 מ־10|1 de 10|1 sur 10|1 su 10|1 von 10|1 em 10|1 из 10/.test(all), "no 'only 1 in 10' claim");
});
test("wiring: new files are loaded before their users and precached by a bumped service worker", function () {
  var html = read("index.html"), sw = read("service-worker.js");
  var pos = function (f) { return html.indexOf('<script src="' + f + '"></script>'); };
  assert.ok(pos("markets.js") > 0 && pos("markets.js") < pos("challenge.js"));
  assert.ok(pos("qr.js") > 0 && pos("qr.js") < pos("shareCard.js") && pos("shareCard.js") < pos("score.js"));
  ["/markets.js", "/qr.js", "/shareCard.js"].forEach(function (f) { assert.ok(sw.indexOf('"' + f + '"') > 0, f); });
  var ver = /const CACHE_NAME = "muzika-app-v(\d+)";/.exec(sw);
  assert.ok(ver && Number(ver[1]) >= 53, "shell version bumped past the release that added the files");
  ["dailyBtn", "playInAppLink", "marketSelect"].forEach(function (id) { assert.ok(html.indexOf('id="' + id + '"') > 0, id); });
  ["markets.js", "qr.js", "shareCard.js"].forEach(function (f) { assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|import\(/.test(read(f)), f); });
});

(async function () {
  for (var i = 0; i < pending.length; i++) {
    try { await pending[i].fn(); passed++; console.log("ok   - " + pending[i].name); }
    catch (e) { failed++; console.log("FAIL - " + pending[i].name + "\n       " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join("\n       ") : e)); }
  }
  console.log("\nMZ-310: " + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();
