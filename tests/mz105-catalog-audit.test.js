"use strict";
// MZ-105 tests for tests/mz105-catalog-audit.js. Fixtures only (plus one read of committed songs/).
// Real network is blocked for the whole run.
const assert = require("assert");
const net = require("net");
const http = require("http");
const https = require("https");
const path = require("path");

let networkAttempts = 0;
function blocked() { networkAttempts++; throw new Error("network blocked in MZ-105 tests"); }
net.Socket.prototype.connect = blocked;
http.request = blocked; http.get = blocked; https.request = blocked; https.get = blocked;
global.fetch = blocked;

const A = require("./mz105-catalog-audit.js");
const NOW = 2026;
let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("ok: " + name); } catch (e) { failed++; console.log("FAIL: " + name + "\n  " + (e && e.stack || e)); }
}
const id = (n) => ("abcdefghij" + n).slice(-11).padEnd(11, "x");
const S = (title, artist, year, yid, extra) => Object.assign({ title, artist, year, youtubeId: yid }, extra || {});
const pack = (list) => A.analyzePack(list, { nowYear: NOW });
const packsOf = (o) => { const p = {}; Object.keys(o).forEach((k) => { p[k] = { ok: true, songs: o[k] }; }); return p; };

test("normText: case, diacritics, punctuation, curly/straight apostrophes", () => {
  assert.strictEqual(A.normText("Don't Stop Me Now!"), A.normText("DON’T stop me now"));
  assert.strictEqual(A.normText("Édith Piaf"), "edith piaf");
});

test("normText: non-Latin text is preserved (Hebrew, Japanese, Cyrillic)", () => {
  assert.strictEqual(A.normText("  איך שהיא!  "), "איך שהיא");
  assert.notStrictEqual(A.normText("楽園"), "");
  assert.strictEqual(A.normText("Кино"), "кино");
  assert.notStrictEqual(A.songKey({ title: "א", artist: "ב" }), A.songKey({ title: "ב", artist: "א" }));
});

test("normText: non-string values do not throw", () => {
  assert.strictEqual(A.normText(null), "");
  assert.strictEqual(A.normText(42), "");
  assert.strictEqual(A.normText(undefined), "");
});

test("classify: playable / disabled / missingId / malformed", () => {
  assert.strictEqual(A.classify(S("a", "b", 2000, id(1))), "playable");
  assert.strictEqual(A.classify(S("a", "b", 2000, id(1), { status: "disabled" })), "disabled");
  assert.strictEqual(A.classify(S("a", "b", 2000, id(1), { enabled: false })), "disabled");
  assert.strictEqual(A.classify({ title: "a", artist: "b", year: 2000, status: "no_match" }), "missingId");
  assert.strictEqual(A.classify(S("a", "b", 2000, "")), "missingId");
  assert.strictEqual(A.classify(null), "malformed");
  assert.strictEqual(A.classify([]), "malformed");
  assert.strictEqual(A.classify({ title: "", artist: "b" }), "malformed");
  assert.strictEqual(A.classify({ title: 5, artist: "b" }), "malformed");
});

test("verified-ID format: valid 11-char id vs invalid values", () => {
  const r = pack([S("a", "x", 2000, "fJ9rUzIMcZQ"), S("b", "y", 2001, "-tJYN-eG1zk"), S("c", "z", 2002, "short"), S("d", "w", 2003, "has space!!")]);
  assert.strictEqual(r.playable, 4);
  assert.strictEqual(r.idFormatInvalid, 2);
});

test("reconciliation: total = playable + disabled + missingId + malformed", () => {
  const r = pack([
    S("a", "x", 2000, id(1)), S("b", "x", 2001, id(2), { status: "disabled", reason: "live" }),
    { title: "c", artist: "x", year: 2002, status: "no_match" }, { title: "d", artist: "x", year: 2003 },
    null, { title: 3 }, "str",
  ]);
  assert.strictEqual(r.total, 7);
  assert.deepStrictEqual([r.playable, r.disabled, r.missingId, r.malformed], [1, 1, 2, 3]);
  assert.strictEqual(r.noMatch, 1);
  assert.strictEqual(r.missingIdOther, 1);
  assert.strictEqual(r.reconciled, true);
});

test("duplicate normalized title+artist inside one pool (apostrophes/case/diacritics)", () => {
  const r = pack([S("Don't Stop", "Queen", 1978, id(1)), S("DON’T STOP", "queen", 1979, id(2)), S("Café", "A", 2000, id(3)), S("Cafe", "A", 2000, id(4))]);
  assert.strictEqual(r.dupInPool, 2);
  assert.strictEqual(r.dupYearConflict, 1);
  assert.ok(r.dupInPoolExample);
});

test("duplicates ignore disabled / no-ID copies (not part of the playable pool)", () => {
  const r = pack([S("A", "B", 2000, id(1)), S("A", "B", 2000, id(2), { status: "disabled" }), { title: "A", artist: "B", year: 2000, status: "no_match" }]);
  assert.strictEqual(r.dupInPool, 0);
});

test("legitimate cover (same title, different artist) is not a duplicate", () => {
  const r = pack([S("Hallelujah", "Leonard Cohen", 1984, id(1)), S("Hallelujah", "Jeff Buckley", 1994, id(2))]);
  assert.strictEqual(r.dupInPool, 0);
  assert.strictEqual(r.sameTitleDiffArtist, 1);
});

test("duplicate video IDs: same song vs different song collision", () => {
  const r = pack([S("A", "X", 2000, id(1)), S("A", "X", 2000, id(1)), S("B", "Y", 2001, id(1)), S("C", "Z", 2002, id(2))]);
  assert.strictEqual(r.dupIdSameSong, 1);
  assert.strictEqual(r.dupIdDifferentSong, 1);
  assert.ok(r.dupIdExample);
});

test("same song in different languages: cross-locale reuse, not a pool duplicate", () => {
  const packs = packsOf({ en: [S("Despacito", "Luis Fonsi", 2017, id(1))], es: [S("Despacito", "Luis Fonsi", 2017, id(1)), S("Other", "Q", 2000, id(2))] });
  const x = A.crossLocale(packs);
  assert.strictEqual(x.songsInMultipleLocales, 1);
  assert.strictEqual(x.idsInMultipleLocales, 1);
  assert.strictEqual(x.idsDifferentSongs, 0);
  const res = A.audit(packs, { nowYear: NOW, expectedLocales: ["en", "es"] });
  assert.strictEqual(res.totals.dupInPool, 0);
  assert.strictEqual(res.totals.reconciled, true);
});

test("same video ID across locales with different songs is flagged", () => {
  const x = A.crossLocale(packsOf({ en: [S("A", "X", 2000, id(1))], de: [S("B", "Y", 2001, id(1))] }));
  assert.strictEqual(x.idsDifferentSongs, 1);
});

test("unknown / malformed year values are counted and excluded from decades", () => {
  const r = pack([S("a", "x", undefined, id(1)), S("b", "x", "2001", id(2)), S("c", "x", NaN, id(3)), S("d", "x", 1850, id(4)), S("e", "x", 2999, id(5)), S("f", "x", 1999.5, id(6)), S("g", "x", 1999, id(7))]);
  assert.strictEqual(r.unknownYear, 3);
  assert.strictEqual(r.implausibleYear, 3);
  assert.deepStrictEqual(r.decades, { 1990: 1 });
});

test("era field inconsistent with year is detected", () => {
  const r = pack([S("a", "x", 1985, id(1), { era: 1990 }), S("b", "x", 1985, id(2), { era: 1980 })]);
  assert.strictEqual(r.eraMismatch, 1);
});

test("rolling 15-year filter: boundary year included, year-1 excluded, unknown year excluded", () => {
  const r = pack([S("a", "x", NOW - 15, id(1)), S("b", "x", NOW - 16, id(2)), S("c", "x", NOW, id(3)), S("d", "x", undefined, id(4))]);
  assert.strictEqual(r.recent15, 2);
  assert.strictEqual(r.sparseRecent, false);
  const lower = A.analyzePack([S("a", "x", NOW - 15, id(1))], { nowYear: NOW });
  assert.strictEqual(lower.sparseRecent, true); // 1 < 2 -> app shows "no songs" in new mode
  assert.strictEqual(A.analyzePack([S("a", "x", NOW - 15, id(1))], { nowYear: NOW + 1 }).recent15, 0);
});

test("zero-size pool: no crash, zero shares, flagged sparse", () => {
  const r = pack([]);
  assert.strictEqual(r.total, 0);
  assert.strictEqual(r.topArtistShare, 0);
  assert.strictEqual(r.topDecadeShare, 0);
  assert.strictEqual(r.reconciled, true);
  assert.strictEqual(r.sparseRecent, true);
  assert.strictEqual(r.artistRuleInfeasible, true);
  const res = A.audit(packsOf({ en: [] }), { nowYear: NOW, expectedLocales: ["en"] });
  assert.strictEqual(res.totals.reconciled, true);
  assert.ok(res.gaps.some((g) => g.locale === "en" && g.hidden));
  assert.ok(A.formatReport(res).length > 0);
});

test("recent-exclusion bypass and artist diversity risks derive from pool size/artists", () => {
  const small = pack([S("a", "X", 2000, id(1)), S("b", "X", 2001, id(2)), S("c", "Y", 2002, id(3))]);
  assert.strictEqual(small.recentExclusionBypassed, true);
  assert.strictEqual(small.artistRuleInfeasible, true);
  assert.strictEqual(small.topArtistShare, 2 / 3);
  const big = pack(Array.from({ length: 40 }, (_, i) => S("t" + i, "A" + (i % 10), 1990 + (i % 30), "id" + String(i).padStart(9, "0"))));
  assert.strictEqual(big.recentExclusionBypassed, false);
  assert.strictEqual(big.artistRuleInfeasible, false);
});

test("gaps: decade below the in-app minimum ranks first; top 5 capped and deterministic", () => {
  const list = [];
  for (let i = 0; i < 40; i++) list.push(S("n" + i, "A" + i, 2000 + (i % 10), "id" + String(i).padStart(9, "0")));
  list.push(S("old", "O", 1970, id(9)));
  const per = { en: pack(list) };
  const gaps = A.findGaps(per, NOW);
  const fv = gaps.findIndex((g) => !g.hidden);
  const firstVisible = fv === -1 ? gaps.length : fv; // all deficit cells are unusable here
  assert.ok(firstVisible > 0);
  assert.ok(gaps.slice(0, firstVisible).every((g) => g.hidden)); // unusable cells first
  assert.ok(gaps.slice(firstVisible).every((g) => !g.hidden));
  assert.ok(gaps.slice(0, firstVisible).some((g) => g.cell === "1970s" && g.count === 1));
  assert.ok(gaps.some((g) => g.cell === "1980s" && g.count === 0));
  const res = A.audit(packsOf({ en: list }), { nowYear: NOW, expectedLocales: ["en"] });
  assert.ok(res.top5Gaps.length <= 5);
  assert.deepStrictEqual(A.audit(packsOf({ en: list }), { nowYear: NOW, expectedLocales: ["en"] }).top5Gaps, res.top5Gaps);
});

test("loadPackSource: valid pack, syntax error, wrong shape (malformed file does not throw)", () => {
  assert.strictEqual(A.loadPackSource('window.SONGS_BY_LANG=window.SONGS_BY_LANG||{};window.SONGS_BY_LANG.en=[{title:"a",artist:"b",year:1}];', "en").songs.length, 1);
  assert.strictEqual(A.loadPackSource("window.SONGS_BY_LANG.en = [ {", "en").ok, false);
  assert.strictEqual(A.loadPackSource("window.SONGS_BY_LANG.en = 5;", "en").ok, false);
  assert.strictEqual(A.loadPackSource("window.SONGS_BY_LANG = window.SONGS_BY_LANG || {};", "en").ok, false);
});

test("audit surfaces missing and extra locales and load errors", () => {
  const packs = packsOf({ en: [S("a", "x", 2000, id(1))], zz: [] });
  packs.bad = { ok: false, error: "boom", songs: [] };
  const res = A.audit(packs, { nowYear: NOW, expectedLocales: ["en", "he"] });
  assert.deepStrictEqual(res.missingLocales, ["he"]);
  assert.deepStrictEqual(res.extraLocales, ["zz"]);
  assert.strictEqual(res.loadErrors.length, 1);
});

test("findings carry numerator/denominator and an OBSERVED/INFERRED basis", () => {
  const res = A.audit(packsOf({ en: [S("a", "x", 2000, id(1)), S("a", "x", 2000, id(2)), S("b", "y", 2001, "", { status: "disabled" })] }), { nowYear: NOW, expectedLocales: ["en"] });
  assert.ok(res.findings.length >= 5);
  res.findings.forEach((f) => {
    assert.ok(Number.isFinite(f.numerator) && Number.isFinite(f.denominator));
    assert.ok(/OBSERVED|INFERRED/.test(f.basis));
  });
  assert.strictEqual(res.findings.find((f) => f.id === "duplicate-title-artist-in-pool").numerator, 1);
});

test("committed catalog: all 15 locales scanned, counts reconcile, nothing written", () => {
  const dir = path.join(__dirname, "..", "songs");
  const res = A.audit(A.loadCatalog(dir), { nowYear: NOW });
  assert.strictEqual(res.present.length, 15);
  assert.deepStrictEqual(res.missingLocales, []);
  assert.deepStrictEqual(res.loadErrors, []);
  assert.strictEqual(res.totals.reconciled, true);
  assert.strictEqual(res.totals.total, res.totals.playable + res.totals.disabled + res.totals.missingId + res.totals.malformed);
  res.present.forEach((c) => assert.strictEqual(res.perLocale[c].reconciled, true, c));
  assert.strictEqual(res.top5Gaps.length, 5);
});

test("no network attempt happened during the run", () => {
  assert.strictEqual(networkAttempts, 0);
});

console.log(failed ? "FAILED " + failed + " of " + (passed + failed) : "ALL PASSED " + passed + "/" + passed);
process.exitCode = failed ? 1 : 0;
