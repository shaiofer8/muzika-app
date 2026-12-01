#!/usr/bin/env node
"use strict";
// MZ-105 - read-only catalog quality audit (a product test, not a pipeline).
// Reads committed songs/<locale>.js files only. No network, no writes, no catalog extracts.
// Usage: node tests/mz105-catalog-audit.js [--year=YYYY] [--songs=DIR] [--json]
// Runtime rules mirrored from app.js / lang.js / shuffleEngine.js (OBSERVED in code):
//   playable = youtubeId truthy && status !== "disabled" && enabled !== false  (lang.js onlyVerified, app.js activePool)
//   "new" mode = typeof year === number && year >= currentYear - 15            (app.js newMinYear/filterNew)
//   new-mode pool < 2 => "no songs" message; decade option hidden if < 2 songs;
//   recent list ignored if fresh pool < 5; RECENT_MAX 30.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const EXPECTED_LOCALES = ["ar", "de", "en", "es", "fr", "he", "hi", "it", "ja", "ko", "pt", "ru", "tr", "vi", "zh"];
const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const ROLLING_YEARS = 15;
const MIN_POOL = 2; // DECADE_MIN_SONGS and new-mode minimum
const RECENT_MAX = 30;
const RECENT_MIN_POOL = 5;
const MIN_YEAR = 1900;
const REFERENCE_DEPTH = RECENT_MAX + RECENT_MIN_POOL; // pool size at which recent-exclusion always works

// ---------- loading ----------
function loadPackSource(source, code) {
  const sandbox = { window: { SONGS_BY_LANG: {} } };
  try {
    vm.runInNewContext(source, sandbox, { timeout: 5000 });
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), songs: [] };
  }
  const list = sandbox.window.SONGS_BY_LANG && sandbox.window.SONGS_BY_LANG[code];
  if (!Array.isArray(list)) return { ok: false, error: "no array for " + code, songs: [] };
  return { ok: true, songs: list };
}

function loadCatalog(dir) {
  const packs = {};
  const files = fs.readdirSync(dir).filter((f) => /^[a-z]{2,3}\.js$/.test(f)).sort();
  for (const f of files) {
    const code = f.slice(0, -3);
    packs[code] = loadPackSource(fs.readFileSync(path.join(dir, f), "utf8"), code);
  }
  return packs;
}

// ---------- normalization ----------
function normText(s) {
  if (typeof s !== "string") return "";
  return s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase()
    .replace(/[‘’ʼ`']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function songKey(s) { return normText(s.title) + "|" + normText(s.artist); }
function decadeOf(y) { return Math.floor(y / 10) * 10; }

// ---------- per-entry classification ----------
function isStr(v) { return typeof v === "string" && v.trim() !== ""; }
function classify(s) {
  if (!s || typeof s !== "object" || Array.isArray(s) || !isStr(s.title) || !isStr(s.artist)) return "malformed";
  if (s.status === "disabled" || s.enabled === false) return "disabled";
  if (!s.youtubeId || typeof s.youtubeId !== "string") return "missingId";
  return "playable";
}

// ---------- per-pack analysis ----------
function analyzePack(list, opts) {
  const nowYear = opts.nowYear;
  const minNew = nowYear - ROLLING_YEARS;
  const r = {
    total: list.length, playable: 0, disabled: 0, missingId: 0, malformed: 0,
    noMatch: 0, missingIdOther: 0, idFormatInvalid: 0, unknownYear: 0, implausibleYear: 0, eraMismatch: 0,
    dupInPool: 0, dupInPoolExample: null, dupYearConflict: 0, dupIdSameSong: 0, dupIdDifferentSong: 0, dupIdExample: null,
    sameTitleDiffArtist: 0, sameTitleExample: null,
    recent15: 0, decades: {}, artists: 0, topArtist: null, topArtistShare: 0,
    topDecadeShare: 0, reconciled: false,
  };
  const seenKey = new Map();
  const seenId = new Map();
  const titleOnly = new Map();
  const artistCount = new Map();
  for (const s of list) {
    const c = classify(s);
    r[c]++;
    if (c === "malformed") continue;
    if (c === "missingId") { if (s.status === "no_match") r.noMatch++; else r.missingIdOther++; }
    const hasYear = typeof s.year === "number" && isFinite(s.year);
    const yearOk = hasYear && Number.isInteger(s.year) && s.year >= MIN_YEAR && s.year <= nowYear + 1;
    if (!hasYear) r.unknownYear++;
    else if (!yearOk) r.implausibleYear++;
    if (typeof s.era === "number" && yearOk && s.era !== decadeOf(s.year)) r.eraMismatch++;
    if (c !== "playable") continue;
    if (!ID_RE.test(s.youtubeId)) r.idFormatInvalid++;
    const key = songKey(s);
    // duplicates are judged only inside the playable pool
    if (seenKey.has(key)) {
      r.dupInPool++;
      if (!r.dupInPoolExample) r.dupInPoolExample = s.title + " - " + s.artist;
      if (seenKey.get(key) !== s.year) r.dupYearConflict++;
    } else seenKey.set(key, s.year);
    if (seenId.has(s.youtubeId)) {
      if (seenId.get(s.youtubeId) === key) r.dupIdSameSong++; else r.dupIdDifferentSong++;
      if (!r.dupIdExample) r.dupIdExample = s.youtubeId + " (" + s.title + " - " + s.artist + ")";
    } else seenId.set(s.youtubeId, key);
    const tk = normText(s.title);
    const ak = normText(s.artist);
    if (titleOnly.has(tk)) {
      if (titleOnly.get(tk) !== ak) {
        r.sameTitleDiffArtist++; // possible legitimate cover - not a duplicate
        if (!r.sameTitleExample) r.sameTitleExample = s.title + " - " + s.artist;
      }
    } else titleOnly.set(tk, ak);
    artistCount.set(ak, (artistCount.get(ak) || 0) + 1);
    if (yearOk) {
      const d = decadeOf(s.year);
      r.decades[d] = (r.decades[d] || 0) + 1;
      if (s.year >= minNew) r.recent15++;
    }
  }
  r.artists = artistCount.size;
  let top = 0;
  let topName = null;
  for (const [a, n] of artistCount) if (n > top) { top = n; topName = a; }
  r.topArtist = topName;
  r.topArtistShare = r.playable ? top / r.playable : 0;
  const dv = Object.values(r.decades);
  r.topDecadeShare = r.playable && dv.length ? Math.max.apply(null, dv) / r.playable : 0;
  r.reconciled = r.total === r.playable + r.disabled + r.missingId + r.malformed &&
    r.missingId === r.noMatch + r.missingIdOther;
  r.sparseRecent = r.recent15 < MIN_POOL; // new mode shows "no songs"
  r.recentExclusionBypassed = r.playable < REFERENCE_DEPTH; // fresh pool < 5 once 30 recent songs came from this pool
  r.artistRuleInfeasible = r.artists < 3; // shuffle engine looks back 2 artists
  r.cycleLength = r.playable;
  return r;
}

// ---------- cross-locale ----------
function crossLocale(packs) {
  const byKey = new Map();
  const byId = new Map();
  for (const code of Object.keys(packs)) {
    for (const s of packs[code].songs) {
      if (classify(s) !== "playable") continue;
      const k = songKey(s);
      if (!byKey.has(k)) byKey.set(k, new Set());
      byKey.get(k).add(code);
      if (!byId.has(s.youtubeId)) byId.set(s.youtubeId, { locales: new Set(), keys: new Set() });
      byId.get(s.youtubeId).locales.add(code);
      byId.get(s.youtubeId).keys.add(k);
    }
  }
  let songsInMany = 0;
  let idsInMany = 0;
  let idsDifferentSongs = 0;
  let example = null;
  for (const [k, set] of byKey) {
    if (set.size > 1) {
      songsInMany++;
      if (!example) example = k.replace("|", " - ") + " [" + [...set].sort().join(",") + "]";
    }
  }
  for (const v of byId.values()) {
    if (v.locales.size > 1) { idsInMany++; if (v.keys.size > 1) idsDifferentSongs++; }
  }
  return { distinctSongs: byKey.size, songsInMultipleLocales: songsInMany, idsInMultipleLocales: idsInMany, idsDifferentSongs, example };
}

// ---------- gaps ----------
function findGaps(perLocale, nowYear) {
  const cells = [];
  const curDecade = decadeOf(nowYear);
  for (const code of Object.keys(perLocale)) {
    const a = perLocale[code];
    const ds = Object.keys(a.decades).map(Number);
    if (!ds.length) {
      cells.push({ locale: code, cell: "all", count: 0, deficit: REFERENCE_DEPTH, hidden: true });
      continue;
    }
    const lo = Math.min.apply(null, ds);
    const hi = Math.max(curDecade, Math.max.apply(null, ds));
    for (let d = Math.max(lo, 1950); d <= hi; d += 10) {
      const n = a.decades[d] || 0;
      cells.push({ locale: code, cell: d + "s", count: n, deficit: Math.max(0, REFERENCE_DEPTH - n), hidden: n < MIN_POOL });
    }
    cells.push({
      locale: code, cell: "rolling-" + ROLLING_YEARS + "y(>=" + (nowYear - ROLLING_YEARS) + ")", count: a.recent15,
      deficit: Math.max(0, REFERENCE_DEPTH - a.recent15), hidden: a.recent15 < MIN_POOL,
    });
  }
  return cells.filter((c) => c.deficit > 0)
    .sort((x, y) => (Number(y.hidden) - Number(x.hidden)) || (y.deficit - x.deficit) ||
      x.locale.localeCompare(y.locale) || x.cell.localeCompare(y.cell));
}

// ---------- full audit ----------
function audit(packs, opts) {
  opts = opts || {};
  const nowYear = opts.nowYear || new Date().getFullYear();
  const perLocale = {};
  const loadErrors = [];
  for (const code of Object.keys(packs)) {
    if (!packs[code].ok) { loadErrors.push(code + ": " + packs[code].error); continue; }
    perLocale[code] = analyzePack(packs[code].songs, { nowYear });
  }
  const present = Object.keys(perLocale).sort();
  const expected = opts.expectedLocales || EXPECTED_LOCALES;
  const sum = (f) => present.reduce((n, c) => n + perLocale[c][f], 0);
  const totals = {
    total: sum("total"), playable: sum("playable"), disabled: sum("disabled"), missingId: sum("missingId"), malformed: sum("malformed"),
    noMatch: sum("noMatch"), idFormatInvalid: sum("idFormatInvalid"), unknownYear: sum("unknownYear"), implausibleYear: sum("implausibleYear"),
    dupInPool: sum("dupInPool"), dupIdDifferentSong: sum("dupIdDifferentSong"), dupIdSameSong: sum("dupIdSameSong"),
    dupYearConflict: sum("dupYearConflict"), recent15: sum("recent15"),
  };
  totals.reconciled = totals.total === totals.playable + totals.disabled + totals.missingId + totals.malformed &&
    present.every((c) => perLocale[c].reconciled);
  const missingLocales = expected.filter((c) => present.indexOf(c) === -1);
  const extraLocales = present.filter((c) => expected.indexOf(c) === -1);
  const cross = crossLocale(packs);
  const gaps = findGaps(perLocale, nowYear);
  const findings = buildFindings(perLocale, present, totals, cross, nowYear);
  return { nowYear, present, missingLocales, extraLocales, loadErrors, perLocale, totals, cross, gaps, top5Gaps: gaps.slice(0, 5), findings };
}

function worst(perLocale, present, pred, rank) {
  const hit = present.filter((c) => pred(perLocale[c]));
  hit.sort((a, b) => rank(perLocale[b]) - rank(perLocale[a]) || a.localeCompare(b));
  return hit;
}

function buildFindings(per, present, t, cross, nowYear) {
  const f = [];
  const l1 = worst(per, present, (a) => a.disabled + a.missingId > 0, (a) => (a.disabled + a.missingId) / (a.total || 1))[0];
  if (l1) {
    f.push({
      id: "unplayable-share", pool: "all locales (entries)", numerator: t.disabled + t.missingId, denominator: t.total,
      worstLocale: l1 + " " + (per[l1].disabled + per[l1].missingId) + "/" + per[l1].total, example: null,
      basis: "OBSERVED (status=disabled/no_match or no youtubeId in files). Whether a playable ID plays today is NOT verified.",
    });
  }
  const dup = worst(per, present, (a) => a.dupInPool > 0, (a) => a.dupInPool)[0];
  f.push({
    id: "duplicate-title-artist-in-pool", pool: "playable per locale", numerator: t.dupInPool, denominator: t.playable,
    worstLocale: dup ? dup + " " + per[dup].dupInPool + "/" + per[dup].playable : "none", example: dup ? per[dup].dupInPoolExample : null,
    basis: "OBSERVED (normalized title+artist match inside one playable pool; other-artist covers and cross-locale reuse excluded)",
  });
  const idEx = worst(per, present, (a) => a.dupIdExample, (a) => a.dupIdSameSong + a.dupIdDifferentSong).map((c) => per[c].dupIdExample)[0] || null;
  f.push({
    id: "duplicate-video-id", pool: "playable per locale", numerator: t.dupIdSameSong + t.dupIdDifferentSong, denominator: t.playable,
    worstLocale: null, example: idEx,
    basis: "OBSERVED (same youtubeId twice in a pool; different-song collisions=" + t.dupIdDifferentSong + ")",
  });
  const sp = present.filter((c) => per[c].sparseRecent);
  f.push({
    id: "sparse-rolling-pool", pool: "playable with year >= " + (nowYear - ROLLING_YEARS) + " per locale (new mode)",
    numerator: sp.length, denominator: present.length, worstLocale: sp.join(",") || "none", example: null,
    basis: "OBSERVED counts under runtime rolling filter; user impact INFERRED (new mode shows 'no songs' when pool < " + MIN_POOL + ")",
  });
  const sm = present.filter((c) => per[c].recentExclusionBypassed);
  f.push({
    id: "recent-exclusion-bypass-risk", pool: "playable per locale < " + REFERENCE_DEPTH, numerator: sm.length, denominator: present.length,
    worstLocale: sm.join(",") || "none", example: null,
    basis: "INFERRED from app.js constants (RECENT_MAX 30, RECENT_MIN_POOL 5); needs a long session to occur",
  });
  const ct = worst(per, present, () => true, (a) => a.topArtistShare)[0];
  if (ct) {
    f.push({
      id: "artist-concentration", pool: "playable per locale", numerator: Math.round(per[ct].topArtistShare * per[ct].playable),
      denominator: per[ct].playable, worstLocale: ct + " top artist share " + (per[ct].topArtistShare * 100).toFixed(1) + "%",
      example: per[ct].topArtist,
      basis: "OBSERVED counts; effect on shuffle diversity INFERRED (engine avoids same artist in last 2 picks)",
    });
  }
  f.push({
    id: "year-quality", pool: "non-malformed entries", numerator: t.unknownYear + t.implausibleYear, denominator: t.total - t.malformed,
    worstLocale: null, example: null,
    basis: "OBSERVED (missing/non-integer/out-of-range year; such songs never match decade or new filters)",
  });
  f.push({
    id: "cross-locale-reuse", pool: "distinct playable songs across locales", numerator: cross.songsInMultipleLocales,
    denominator: cross.distinctSongs, worstLocale: null, example: cross.example,
    basis: "OBSERVED; classed as legitimate reuse, NOT a duplicate",
  });
  return f.sort((a, b) => (b.numerator / (b.denominator || 1)) - (a.numerator / (a.denominator || 1)));
}

// ---------- report ----------
function pct(n, d) { return d ? (100 * n / d).toFixed(1) + "%" : "n/a"; }
function formatReport(res) {
  const L = [];
  L.push("MZ-105 catalog audit (read-only) - year=" + res.nowYear + ", rolling filter >= " + (res.nowYear - ROLLING_YEARS));
  L.push("locales present " + res.present.length + "/" + EXPECTED_LOCALES.length +
    (res.missingLocales.length ? " missing: " + res.missingLocales.join(",") : "") +
    (res.extraLocales.length ? " extra: " + res.extraLocales.join(",") : "") +
    (res.loadErrors.length ? " LOAD ERRORS: " + res.loadErrors.join("; ") : ""));
  const t = res.totals;
  L.push("TOTAL " + t.total + " = playable " + t.playable + " + disabled " + t.disabled + " + missingId " + t.missingId +
    " (no_match " + t.noMatch + ") + malformed " + t.malformed + "  reconciled=" + t.reconciled);
  L.push("locale total playable disabled missingId malformed badIdFmt badYear dupPool dupId recent15 artists topArtist% topDecade%");
  for (const c of res.present) {
    const a = res.perLocale[c];
    L.push([c, a.total, a.playable, a.disabled, a.missingId, a.malformed, a.idFormatInvalid, a.unknownYear + a.implausibleYear, a.dupInPool,
      a.dupIdSameSong + a.dupIdDifferentSong, a.recent15, a.artists, (a.topArtistShare * 100).toFixed(1), (a.topDecadeShare * 100).toFixed(1)].join(" "));
  }
  L.push("cross-locale: distinct playable songs " + res.cross.distinctSongs + ", in >1 locale " + res.cross.songsInMultipleLocales +
    ", IDs in >1 locale " + res.cross.idsInMultipleLocales + " (different songs: " + res.cross.idsDifferentSongs + ")");
  L.push("FINDINGS (ranked by numerator/denominator):");
  res.findings.forEach((x, i) => L.push((i + 1) + ". " + x.id + " pool=" + x.pool + " " + x.numerator + "/" + x.denominator +
    " (" + pct(x.numerator, x.denominator) + ")" + (x.worstLocale ? " worst=" + x.worstLocale : "") +
    (x.example ? " example=" + x.example : "") + " | " + x.basis));
  L.push("TOP 5 GAPS (language/decade; reference depth " + REFERENCE_DEPTH + "; unusable-in-app first):");
  res.top5Gaps.forEach((g, i) => L.push((i + 1) + ". " + g.locale + " " + g.cell + " count=" + g.count + "/" + REFERENCE_DEPTH +
    (g.hidden ? " (decade/new option unusable: < " + MIN_POOL + ")" : "") + " OBSERVED"));
  L.push("NOTE: catalog presence is not evidence the video plays now; no network/YouTube check was performed.");
  return L.join("\n");
}

function main(argv) {
  const arg = (n) => { const m = argv.find((a) => a.indexOf("--" + n + "=") === 0); return m ? m.slice(n.length + 3) : null; };
  const dir = arg("songs") || path.join(__dirname, "..", "songs");
  const year = arg("year") ? parseInt(arg("year"), 10) : new Date().getFullYear();
  const res = audit(loadCatalog(dir), { nowYear: year });
  if (argv.indexOf("--json") !== -1) {
    console.log(JSON.stringify({ totals: res.totals, findings: res.findings, top5Gaps: res.top5Gaps }, null, 1));
  } else console.log(formatReport(res));
  return res.totals.reconciled && !res.loadErrors.length && !res.missingLocales.length ? 0 : 1;
}

module.exports = {
  loadPackSource, loadCatalog, normText, songKey, classify, analyzePack, crossLocale, findGaps, audit, formatReport,
  EXPECTED_LOCALES, REFERENCE_DEPTH, MIN_POOL, ID_RE,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
