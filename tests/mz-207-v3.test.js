"use strict";
// MZ-207 tests for eventPacks.js. Synthetic fixtures (labelled SYNTHETIC) plus a read-only look at songs/*.js.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const net = require("net");
const http = require("http");
const https = require("https");
function blocked() { throw new Error("network blocked in MZ-207 tests"); }
net.Socket.prototype.connect = blocked; http.request = blocked; http.get = blocked;
https.request = blocked; https.get = blocked; global.fetch = blocked;

const E = require("../eventPacks.js");
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; console.log("ok: " + name); } catch (e) { failed++; console.log("FAIL: " + name + "\n  " + (e && e.stack || e)); } }

const NOW = 2026;
const ARTISTS = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel"];
// SYNTHETIC catalog: n songs, decades cycling 1960..2020, langs cycling.
function synth(n, langs, extra) {
  langs = langs || ["en"];
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(Object.assign({
      title: "Song " + i, artist: ARTISTS[i % ARTISTS.length] + " " + (i % 8),
      year: 1960 + (i * 7) % 62, youtubeId: "yid" + String(i).padStart(4, "0"), lang: langs[i % langs.length]
    }, extra || {}));
  }
  return out;
}
const P = (o) => E.plan(Object.assign({ packId: "friends", uiLocale: "en", seed: "s1", nowYear: NOW }, o));
const ids = (r) => r.rounds.map((x) => x.songId);

test("module exposes 8 packs, 15 locales, no throw on require", () => {
  assert.ok(E.PACK_IDS.length >= 8); assert.strictEqual(E.LOCALES.length, 15);
});
test("canonical locale keys match songs/ language files", () => {
  const files = fs.readdirSync(path.join(__dirname, "..", "songs")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)).sort();
  assert.deepStrictEqual(E.LOCALES.slice().sort(), files);
});
test("every pack has a real label and description in all 15 locales", () => {
  E.PACK_IDS.forEach((id) => E.LOCALES.forEach((l) => {
    const d = E.describePack(id, l);
    assert.ok(d.label.length >= 2 && d.description.length >= 8, id + l);
  }));
});
test("non-English locales are actually translated (not English placeholder)", () => {
  E.PACK_IDS.forEach((id) => {
    const en = E.describePack(id, "en");
    E.LOCALES.filter((l) => l !== "en").forEach((l) => {
      const d = E.describePack(id, l);
      assert.notStrictEqual(d.label, en.label, id + l);
      assert.notStrictEqual(d.description, en.description, id + l);
    });
  });
});
test("labels unique per locale", () => {
  E.LOCALES.forEach((l) => { const s = new Set(E.PACK_IDS.map((id) => E.describePack(id, l).label)); assert.strictEqual(s.size, E.PACK_IDS.length, l); });
});
test("rtl locales carry rtl script", () => {
  assert.ok(/[֐-׿]/.test(E.describePack("friends", "he").label));
  assert.ok(/[؀-ۿ]/.test(E.describePack("friends", "ar").label));
});
test("listPacks returns all packs in locale; unsupported locale is a reason, not a fallback", () => {
  const r = E.listPacks("de"); assert.ok(r.ok && r.packs.length >= 8 && r.packs[0].label === E.describePack(r.packs[0].id, "de").label);
  const bad = E.listPacks("xx"); assert.ok(!bad.ok && bad.reasonCodes.includes("UNSUPPORTED_LOCALE") && !bad.packs.length);
});
test("describePack unknown id/locale -> null", () => {
  assert.strictEqual(E.describePack("nope", "en"), null); assert.strictEqual(E.describePack("friends", "xx"), null);
});
test("plan: every pack works on a rich synthetic catalog", () => {
  E.PACK_IDS.forEach((id) => {
    const songs = synth(200, ["en", "he", "es"], { childSafeVerified: true, childSafe: true });
    const r = E.plan({ packId: id, uiLocale: "fr", songs, seed: "x", nowYear: NOW, filters: { minYear: id === "nostalgia" ? 1960 : undefined } });
    assert.ok(r.ok, id + " " + r.reasonCodes);
    assert.strictEqual(r.plannedRounds, E.describePack(id, "en").rounds.default);
    assert.strictEqual(r.label, E.describePack(id, "fr").label);
  });
});
test("empty catalog -> insufficient EMPTY_POOL, never throws, alternatives explicit", () => {
  const r = P({ songs: [] });
  assert.strictEqual(r.status, "insufficient"); assert.ok(r.reasonCodes.includes("EMPTY_POOL"));
  assert.strictEqual(r.rounds.length, 0); assert.ok(r.alternatives.some((a) => a.code === "CLASSIC_INSTANT"));
});
test("tiny catalog (3 songs, 10 rounds) -> insufficient, offers reduce/repeat but applies neither", () => {
  const r = P({ songs: synth(3) });
  assert.strictEqual(r.status, "insufficient"); assert.ok(r.reasonCodes.includes("INSUFFICIENT_POOL"));
  assert.strictEqual(r.rounds.length, 0);
  assert.ok(r.alternatives.some((a) => a.code === "ALLOW_REPEATS"));
  assert.strictEqual(r.coverage.matched, 3);
});
test("reduce-rounds alternative only when pool >= pack min; value honest", () => {
  const r = P({ songs: synth(7) });
  const a = r.alternatives.find((x) => x.code === "REDUCE_ROUNDS"); assert.strictEqual(a.rounds, 7);
  assert.ok(!P({ songs: synth(4) }).alternatives.some((x) => x.code === "REDUCE_ROUNDS"));
});
test("following the REDUCE_ROUNDS alternative really works", () => {
  const r = P({ songs: synth(7) }); const a = r.alternatives.find((x) => x.code === "REDUCE_ROUNDS");
  const r2 = P({ songs: synth(7), rounds: a.rounds }); assert.ok(r2.ok); assert.strictEqual(new Set(ids(r2)).size, 7);
});
test("explicit allowRepeats cycles and reports reason", () => {
  const r = P({ songs: synth(6), rounds: 10, allowRepeats: true });
  assert.ok(r.ok && r.plannedRounds === 10 && r.reasonCodes.includes("REPEATS_ALLOWED_BY_CALLER"));
});
test("no repeat when enough songs", () => {
  const r = P({ songs: synth(60), rounds: 30 }); assert.strictEqual(new Set(ids(r)).size, 30);
});
test("duplicates collapsed (same id and same artist/title with other id), counted", () => {
  const s = synth(12); s.push(Object.assign({}, s[0])); s.push(Object.assign({}, s[1], { youtubeId: "other" + 1, title: s[1].title.toUpperCase() }));
  const r = P({ songs: s, rounds: 12 }); assert.ok(r.ok); assert.strictEqual(r.coverage.duplicates, 2); assert.strictEqual(r.coverage.matched, 12);
});
test("all-duplicate catalog collapses to one song", () => {
  const r = P({ songs: new Array(50).fill(synth(1)[0]) }); assert.strictEqual(r.coverage.matched, 1); assert.strictEqual(r.status, "insufficient");
});
test("malformed records rejected with codes; good ones survive", () => {
  const s = synth(12).concat([null, 5, "x", [], {}, { title: "t" }, { artist: "a" }, { title: " ", artist: "a" }]);
  const r = P({ songs: s, rounds: 10 });
  assert.ok(r.ok); assert.strictEqual(r.coverage.rejected.MALFORMED_RECORD, 4); assert.strictEqual(r.coverage.rejected.MISSING_TITLE_OR_ARTIST, 4);
});
test("non-array songs -> invalid_input", () => {
  [undefined, null, {}, "x", 5].forEach((v) => { const r = P({ songs: v }); assert.strictEqual(r.status, "invalid_input"); assert.ok(r.reasonCodes.includes("SONGS_NOT_ARRAY")); });
});
test("bad year values ignored not inferred (string, float, future, 0, yearVerified:false)", () => {
  const s = synth(10).map((x, i) => Object.assign(x, { year: [ "1999", 1999.5, 2999, 0, 1980, NaN, null, undefined, -5, 1980 ][i] }));
  s[9].yearVerified = false;
  const r = P({ songs: s, rounds: 10 }); assert.ok(r.ok); assert.strictEqual(r.coverage.withYear, 1);
  r.rounds.forEach((x) => { if (x.roundType === "year" || x.roundType === "decade") assert.ok(x.year != null); });
});
test("status other than verified/ok/active is excluded (hidden/unverified)", () => {
  const s = synth(12); s[0].status = "unverified"; s[1].status = "hidden"; s[2].status = "verified";
  const r = P({ songs: s, rounds: 10 }); assert.strictEqual(r.coverage.rejected.STATUS_NOT_ELIGIBLE, 2); assert.ok(!ids(r).includes("yid0000"));
});
test("mixed-language catalog: songLanguages filters and unknown-lang excluded explicitly", () => {
  const s = synth(40, ["en", "he"]).concat(synth(3, [undefined]).map((x, i) => Object.assign(x, { youtubeId: "nolang" + i, title: "NL" + i, lang: undefined })));
  const r = P({ songs: s, songLanguages: ["he"], rounds: 10 });
  assert.ok(r.ok); r.rounds.forEach((x) => assert.strictEqual(x.lang, "he"));
  assert.strictEqual(r.coverage.excludedByFilter.LANGUAGE_UNKNOWN, 3);
});
test("language filter leaving nothing -> insufficient + ADD_SONG_LANGUAGES alternative", () => {
  const r = P({ songs: synth(40, ["en"]), songLanguages: ["ja"] });
  assert.strictEqual(r.status, "insufficient"); assert.ok(r.alternatives.some((a) => a.code === "ADD_SONG_LANGUAGES"));
});
test("unsupported song language / UI locale -> invalid_input, no fallback", () => {
  assert.ok(P({ songs: [], songLanguages: ["xx"] }).reasonCodes.includes("UNSUPPORTED_SONG_LANGUAGE"));
  assert.ok(P({ songs: [], songLanguages: [] }).reasonCodes.includes("UNSUPPORTED_SONG_LANGUAGE"));
  const r = P({ songs: synth(20), uiLocale: "xx" }); assert.strictEqual(r.status, "invalid_input"); assert.ok(r.reasonCodes.includes("UNSUPPORTED_LOCALE")); assert.strictEqual(r.rounds.length, 0);
});
test("UI locale and song language are independent", () => {
  const r = P({ songs: synth(40, ["ja"]), uiLocale: "he", songLanguages: ["ja"] }); assert.ok(r.ok); assert.strictEqual(r.labelLocale, "he"); assert.strictEqual(r.rounds[0].lang, "ja");
});
test("missing uiLocale reports labelLocale he explicitly", () => {
  const r = E.plan({ packId: "friends", songs: synth(20), seed: "a", nowYear: NOW }); assert.strictEqual(r.labelLocale, "he");
});
test("unknown pack -> invalid_input", () => {
  ["nope", undefined, "__proto__", "constructor", "toString"].forEach((p) => { const r = E.plan({ packId: p, songs: synth(20) }); assert.strictEqual(r.status, "invalid_input"); assert.ok(r.reasonCodes.includes("UNKNOWN_PACK")); });
});
test("plan() with no args does not throw", () => { assert.strictEqual(E.plan().status, "invalid_input"); assert.strictEqual(E.plan(null).status, "invalid_input"); });
test("same seed -> identical plan, even if input order is shuffled", () => {
  const s = synth(80); const a = P({ songs: s, seed: "q" }); const b = P({ songs: s.slice().reverse(), seed: "q" });
  assert.deepStrictEqual(ids(a), ids(b));
});
test("different seeds give different plans", () => {
  const s = synth(80); const set = new Set(["a", "b", "c", "d", "e"].map((x) => ids(P({ songs: s, seed: x })).join()));
  assert.ok(set.size >= 4);
});
test("missing seed reported as SEED_DEFAULTED and deterministic", () => {
  const s = synth(40); const a = E.plan({ packId: "friends", songs: s, nowYear: NOW }); const b = E.plan({ packId: "friends", songs: s, nowYear: NOW });
  assert.ok(a.reasonCodes.includes("SEED_DEFAULTED")); assert.deepStrictEqual(ids(a), ids(b)); assert.strictEqual(a.seed, "default");
});
test("exclusions by id, dedupe key and artist are preserved", () => {
  const s = synth(60); const ex = ids(P({ songs: s })).slice(0, 3);
  const r = P({ songs: s, filters: { excludeIds: ex, excludeArtists: ["alpha 0"] } });
  ids(r).forEach((i) => assert.ok(!ex.includes(i))); r.rounds.forEach((x) => assert.notStrictEqual(x.artist, "Alpha 0"));
  assert.ok(r.coverage.excludedByFilter.EXCLUDED_ARTIST > 0);
});
test("exclusions that empty the pool are NOT silently lifted", () => {
  const s = synth(12); const r = P({ songs: s, filters: { excludeIds: s.map((x) => x.youtubeId) } });
  assert.strictEqual(r.status, "insufficient"); assert.ok(r.alternatives.some((a) => a.code === "RELAX_EXCLUSIONS"));
});
test("recentIds avoided when alternatives exist", () => {
  const s = synth(40); const recent = s.slice(0, 20).map((x) => x.youtubeId);
  const r = P({ songs: s, recentIds: recent, rounds: 10 }); ids(r).forEach((i) => assert.ok(!recent.includes(i))); assert.ok(!r.reasonCodes.includes("RECENT_SONG_REUSED"));
});
test("recentIds reused only when unavoidable, and reported", () => {
  const s = synth(10); const r = P({ songs: s, recentIds: s.map((x) => x.youtubeId), rounds: 10 });
  assert.ok(r.ok); assert.ok(r.reasonCodes.includes("RECENT_SONG_REUSED"));
});
test("no consecutive same artist when alternatives exist", () => {
  const r = P({ songs: synth(80), rounds: 30 }); for (let i = 1; i < r.rounds.length; i++) assert.notStrictEqual(r.rounds[i].artist, r.rounds[i - 1].artist);
});
test("filter conflict (min>max year) -> insufficient FILTER_CONFLICT with alternatives", () => {
  const r = P({ songs: synth(80), filters: { minYear: 2010, maxYear: 1990 } }); assert.strictEqual(r.status, "insufficient"); assert.ok(r.reasonCodes.includes("FILTER_CONFLICT")); assert.ok(r.alternatives.length >= 1);
});
test("nostalgia pack range vs caller range conflict is surfaced, not overridden", () => {
  const r = P({ packId: "nostalgia", songs: synth(120), filters: { minYear: 2005 } });
  assert.strictEqual(r.status, "insufficient"); assert.ok(r.reasonCodes.includes("FILTER_CONFLICT")); assert.ok(r.alternatives.some((a) => a.code === "DROP_PACK_YEAR_RANGE"));
  const r2 = P({ packId: "nostalgia", songs: synth(120), filters: { minYear: 2005 }, dropPackFilters: true }); assert.ok(r2.ok); r2.rounds.forEach((x) => assert.ok(x.year >= 2005));
});
test("nostalgia applies <=1999 by default and says so", () => {
  const r = P({ packId: "nostalgia", songs: synth(200) }); assert.ok(r.ok && r.reasonCodes.includes("PACK_YEAR_RANGE_APPLIED")); r.rounds.forEach((x) => assert.ok(x.year <= 1999));
});
test("year filter excludes songs without a known year, reported", () => {
  const s = synth(30); s.forEach((x, i) => { if (i % 2) delete x.year; });
  const r = P({ songs: s, filters: { minYear: 1960 }, rounds: 10 }); assert.ok(r.coverage.excludedByFilter.YEAR_UNKNOWN_FOR_YEAR_FILTER > 0); r.rounds.forEach((x) => assert.ok(x.year != null));
});
test("family pack never claims child-safe without explicit verified metadata", () => {
  const r = P({ packId: "family", songs: synth(60) });
  assert.strictEqual(r.status, "insufficient"); assert.ok(r.reasonCodes.includes("CHILD_SAFE_METADATA_MISSING")); assert.strictEqual(r.rounds.length, 0);
  assert.ok(r.alternatives.some((a) => a.code === "DROP_CHILD_SAFE_REQUIREMENT"));
});
test("child-safe needs BOTH childSafe:true and childSafeVerified:true", () => {
  const a = P({ packId: "family", songs: synth(60, ["en"], { childSafe: true }) }); assert.strictEqual(a.status, "insufficient");
  const b = P({ packId: "family", songs: synth(60, ["en"], { childSafeVerified: true }) }); assert.strictEqual(b.status, "insufficient");
  const c = P({ packId: "family", songs: synth(60, ["en"], { childSafe: true, childSafeVerified: true }) }); assert.ok(c.ok);
});
test("family with only some verified songs uses only those", () => {
  const s = synth(60); s.slice(0, 15).forEach((x) => { x.childSafe = true; x.childSafeVerified = true; });
  const r = P({ packId: "family", songs: s }); assert.ok(r.ok); ids(r).forEach((i) => assert.ok(s.slice(0, 15).some((x) => x.youtubeId === i)));
});
test("dropChildSafeRequirement is explicit opt-in and works", () => {
  assert.ok(P({ packId: "family", songs: synth(60), dropChildSafeRequirement: true }).ok);
});
test("childSafeOnly filter works for any pack", () => {
  assert.strictEqual(P({ songs: synth(60), filters: { childSafeOnly: true } }).status, "insufficient");
});
test("round types: classic always, year/decade/artist only when data supports them", () => {
  const noYears = synth(20).map((x) => { delete x.year; return x; }); const r = P({ songs: noYears, packId: "birthday", rounds: 10 });
  assert.deepStrictEqual(Object.keys(r.availableRoundTypes), ["classic", "artist"]); r.rounds.forEach((x) => assert.ok(["classic", "artist"].includes(x.roundType)));
});
test("artist round type needs >=4 distinct artists", () => {
  const s = synth(20).map((x, i) => Object.assign(x, { artist: i % 2 ? "A" : "B" })); const r = P({ songs: s, rounds: 10 }); assert.ok(!r.availableRoundTypes.artist);
});
test("decade round type needs >=2 decades", () => {
  const s = synth(20).map((x) => Object.assign(x, { year: 1985 })); assert.ok(!P({ songs: s, packId: "birthday", rounds: 10 }).availableRoundTypes.decade);
});
test("caller-requested unavailable round type is not silently replaced", () => {
  const s = synth(20).map((x) => { delete x.year; return x; }); const r = P({ songs: s, roundTypes: ["year"], rounds: 10 });
  assert.strictEqual(r.status, "insufficient"); assert.ok(r.reasonCodes.includes("ROUND_TYPE_UNAVAILABLE")); assert.ok(r.alternatives.some((a) => a.code === "USE_AVAILABLE_ROUND_TYPES"));
});
test("unknown round type -> invalid_input", () => {
  assert.strictEqual(P({ songs: synth(20), roundTypes: ["karaoke"] }).status, "invalid_input"); assert.strictEqual(P({ songs: synth(20), roundTypes: [] }).status, "invalid_input");
});
test("caller roundTypes respected exactly", () => {
  const r = P({ songs: synth(40), roundTypes: ["year"], rounds: 10 }); assert.ok(r.ok); r.rounds.forEach((x) => assert.strictEqual(x.roundType, "year"));
});
test("round counts: default, explicit, out of range, budget", () => {
  assert.strictEqual(P({ songs: synth(80) }).plannedRounds, 10);
  assert.strictEqual(P({ songs: synth(80), rounds: 17 }).plannedRounds, 17);
  assert.ok(P({ songs: synth(80), rounds: 2 }).reasonCodes.includes("ROUNDS_OUT_OF_PACK_RANGE"));
  assert.ok(P({ songs: synth(80), rounds: 99 }).reasonCodes.includes("ROUNDS_OUT_OF_PACK_RANGE"));
  assert.ok(P({ songs: synth(80), rounds: 1.5 }).reasonCodes.includes("ROUNDS_OUT_OF_PACK_RANGE"));
  const b = P({ songs: synth(80), rounds: 20, maxRounds: 12 }); assert.ok(b.reasonCodes.includes("ROUNDS_EXCEED_BUDGET")); assert.strictEqual(b.alternatives[0].rounds, 12);
  assert.strictEqual(P({ songs: synth(80), rounds: 12, maxRounds: 12 }).plannedRounds, 12);
});
test("short challenge is exactly 5 rounds; 6 rejected", () => {
  assert.strictEqual(P({ packId: "challenge", songs: synth(40) }).plannedRounds, 5); assert.ok(!P({ packId: "challenge", songs: synth(40), rounds: 6 }).ok);
});
test("eligibility boundary: pool == rounds ok, rounds-1 insufficient", () => {
  assert.ok(P({ songs: synth(10), rounds: 10 }).ok); assert.strictEqual(P({ songs: synth(9), rounds: 10 }).status, "insufficient");
});
test("intergenerational spreads across decades; low spread flagged", () => {
  const r = P({ packId: "intergenerational", songs: synth(200), rounds: 12 });
  assert.ok(new Set(r.rounds.map((x) => Math.floor(x.year / 10))).size >= 5);
  const one = P({ packId: "intergenerational", songs: synth(30).map((x) => Object.assign(x, { year: 1990 })), rounds: 12 }); assert.ok(one.reasonCodes.includes("LOW_DECADE_SPREAD"));
});
test("travel pack spreads across song languages", () => {
  const r = P({ packId: "travel", songs: synth(120, ["en", "he", "es", "ja"]), rounds: 12 }); const c = {}; r.rounds.forEach((x) => { c[x.lang] = (c[x.lang] || 0) + 1; });
  assert.strictEqual(Object.keys(c).length, 4); Object.values(c).forEach((n) => assert.strictEqual(n, 3));
});
test("coverage reports decades, languages, counts", () => {
  const r = P({ songs: synth(100, ["en", "he"]) }); assert.strictEqual(r.coverage.received, 100); assert.strictEqual(r.coverage.byLanguage.en, 50); assert.ok(Object.keys(r.coverage.byDecade).length >= 5);
});
test("input records and catalog are never mutated", () => {
  const s = synth(40); const snap = JSON.stringify(s); P({ songs: s }); P({ songs: s, filters: { excludeIds: ["x"] } }); assert.strictEqual(JSON.stringify(s), snap);
});
test("huge catalog (20000) plans fast", () => {
  const t = Date.now(); const r = P({ songs: synth(20000, ["en", "he"]), packId: "birthday", rounds: 50 }); assert.ok(r.ok); assert.ok(Date.now() - t < 3000);
});
test("no dependency on MZ-206 and no I/O in module source", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "eventPacks.js"), "utf8");
  assert.ok(!/gameModes/.test(src)); assert.ok(!/require\(|fetch\(|XMLHttpRequest|localStorage|child_process|writeFile/.test(src));
});

// ---- demonstration: >=8 packs on SYNTHETIC fixtures ----
test("DEMO (SYNTHETIC fixtures): all packs plan on a mixed synthetic catalog", () => {
  const s = synth(300, ["en", "he", "es", "fr"], { childSafe: true, childSafeVerified: true });
  E.PACK_IDS.forEach((id) => {
    const r = E.plan({ packId: id, uiLocale: "en", songs: s, seed: "demo", nowYear: NOW });
    console.log("  [SYNTHETIC] " + id + ": " + r.status + " rounds=" + r.plannedRounds + " types=" + Object.keys(r.availableRoundTypes).join("/"));
    assert.ok(r.ok);
  });
  assert.ok(E.PACK_IDS.length >= 8);
});

// ---- read-only real catalog coverage (optional; songs/ is only read) ----
const dir = path.join(__dirname, "..", "songs");
if (fs.existsSync(dir)) {
  const real = {};
  E.LOCALES.forEach((l) => {
    const f = path.join(dir, l + ".js"); if (!fs.existsSync(f)) return;
    const w = { SONGS_BY_LANG: {} }; vm.runInNewContext(fs.readFileSync(f, "utf8"), { window: w }, { timeout: 5000 });
    real[l] = (w.SONGS_BY_LANG[l] || []).map((x) => Object.assign({ lang: l }, x));
  });
  test("REAL read-only catalog: every language file loaded", () => { assert.strictEqual(Object.keys(real).length, 15); });
  E.LOCALES.forEach((l) => {
    test("REAL read-only catalog (" + l + "): friends+challenge plan; coverage reported (family honest)", () => {
      const songs = real[l];
      const r = E.plan({ packId: "friends", uiLocale: l, songLanguages: [l], songs, seed: "real", nowYear: NOW });
      const c = E.plan({ packId: "challenge", uiLocale: l, songLanguages: [l], songs, seed: "real", nowYear: NOW });
      const fam = E.plan({ packId: "family", uiLocale: l, songs, seed: "real", nowYear: NOW });
      console.log("  [REAL] " + l + ": songs=" + songs.length + " matched=" + r.coverage.matched + " friends=" + r.status + " challenge=" + c.status + " family=" + fam.status);
      assert.ok(r.ok && c.ok); assert.strictEqual(fam.status, "insufficient"); // no verified child-safe metadata exists in the catalog
    });
  });
}

console.log("\nMZ-207: " + passed + " passed, " + failed + " failed");
if (failed) process.exit(1);
