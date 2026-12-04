// sessionStore.js — MZ-208: local session continuity + bounded replay history.
// Pure adapter over an INJECTED storage (getItem/setItem/removeItem) and clock.
// No DOM, no network, no analytics, no globals touched. Not wired into the app yet.
//
// INTEGRATION CONTRACT (next milestone):
//   var store = MuzikaSessionStore.create({ storage: localStorage, now: Date.now });
//   store.save({ gameId?, rev?, config, scores:[int], round:{index,total,target} })
//        -> {ok, reason?, unchanged?, gameId, dropped}
//   store.load() -> {status:'none'|'resumable'|'expired'|'corrupt'|'old'|'future'|'unavailable',
//                    session?, interrupted:true, autoplay:false}
//   store.startNew(config?) -> explicit new game, discards the resumable one.
//   store.complete({outcome?}) -> idempotent; clears active, adds summary to history only if opted in.
//   store.setHistoryOptIn(bool) (false also erases history); store.listHistory();
//   store.deleteOne(id); store.clearAll(); store.exportHistory() (no names); store.analyticsView().
// config = {version:1, mode, filters, uiLang, songLang, groups:[{name,custom}], opaque:{version,data}}
// Unknown mode-engine settings go in config.opaque (versioned, validated locally, size-bounded).
// Resume NEVER starts audio: loaded sessions always carry autoplay:false.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MuzikaSessionStore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var SCHEMA = 1;
  var KEYS = { active: "muzika-session-v1", history: "muzika-session-history-v1", meta: "muzika-session-meta-v1" };
  var LIMITS = {
    maxHistory: 30, maxTeams: 12, maxScore: 9999, maxName: 24, maxGroups: 12,
    maxFilterKeys: 12, maxFilterItems: 20, maxOpaqueBytes: 512, maxActiveBytes: 4096,
    maxHistoryBytes: 12288, maxAgeMs: 7 * 24 * 3600 * 1000, maxRecent: 8
  };
  // Keys that could carry sensitive ids, media links or analytics payloads are always dropped.
  var FORBIDDEN_KEY = /(url|uri|link|token|email|youtube|playlist|analytics|payload|video|track|song|artist|user|client|device|session|^id$|id$|^cid$|^gid$|phone|address|password|secret)/i;
  var URLISH = /(https?:|www\.|\/\/|youtu\.?be|[a-z0-9-]+\.(com|net|org|io|be)\b|@[a-z0-9-]+\.)/i;

  function isInt(n, lo, hi) { return typeof n === "number" && isFinite(n) && Math.floor(n) === n && n >= lo && n <= hi; }
  function clampInt(n, lo, hi, d) {
    if (typeof n !== "number" || !isFinite(n)) return d;
    n = Math.floor(n); return n < lo ? lo : n > hi ? hi : n;
  }
  function isPlain(o) { return o !== null && typeof o === "object" && !Array.isArray(o); }
  function safeStr(s, max) {
    if (typeof s !== "string") return null;
    s = s.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (!s || s.length > max || URLISH.test(s)) return null;
    return s;
  }
  function fnv(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return h.toString(16);
  }
  function isQuota(e) {
    return !!e && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22 || e.code === 1014);
  }

  // ---- validation / sanitising (never trusts input; never throws) ----
  var LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
  var MODE = /^[a-z0-9_-]{1,32}$/;
  var GAMEID = /^[A-Za-z0-9_-]{6,40}$/;

  function cleanScalar(v) {
    if (typeof v === "boolean") return v;
    if (typeof v === "number") return isFinite(v) ? v : undefined;
    if (typeof v === "string") return safeStr(v, 40) || undefined;
    return undefined;
  }
  // Generic bounded JSON cleaner; counts dropped entries.
  function cleanTree(v, depth, ctx, maxKeys, maxItems) {
    if (Array.isArray(v)) {
      if (depth > 3) { ctx.dropped++; return undefined; }
      var arr = [];
      for (var i = 0; i < v.length; i++) {
        if (arr.length >= maxItems) { ctx.dropped++; break; }
        var c = cleanTree(v[i], depth + 1, ctx, maxKeys, maxItems);
        if (c === undefined) ctx.dropped++; else arr.push(c);
      }
      return arr;
    }
    if (isPlain(v)) {
      if (depth > 3) { ctx.dropped++; return undefined; }
      var out = {}, n = 0, ks = Object.keys(v);
      for (var j = 0; j < ks.length; j++) {
        var k = ks[j];
        if (k === "__proto__" || k === "constructor" || k === "prototype" || !/^[A-Za-z][A-Za-z0-9_]{0,23}$/.test(k) || FORBIDDEN_KEY.test(k)) { ctx.dropped++; continue; }
        if (n >= maxKeys) { ctx.dropped++; continue; }
        var cv = cleanTree(v[k], depth + 1, ctx, maxKeys, maxItems);
        if (cv === undefined) ctx.dropped++; else { out[k] = cv; n++; }
      }
      return out;
    }
    return cleanScalar(v);
  }

  function sanitizeConfig(cfg, ctx) {
    ctx = ctx || { dropped: 0 };
    cfg = isPlain(cfg) ? cfg : {};
    var out = {
      version: 1,
      mode: typeof cfg.mode === "string" && MODE.test(cfg.mode) ? cfg.mode : "classic",
      filters: {}, uiLang: null, songLang: null, groups: [], opaque: null
    };
    if (isPlain(cfg.filters)) out.filters = cleanTree(cfg.filters, 1, ctx, LIMITS.maxFilterKeys, LIMITS.maxFilterItems) || {};
    if (typeof cfg.uiLang === "string" && LANG.test(cfg.uiLang)) out.uiLang = cfg.uiLang;
    if (typeof cfg.songLang === "string" && LANG.test(cfg.songLang)) out.songLang = cfg.songLang;
    if (Array.isArray(cfg.groups)) {
      for (var i = 0; i < cfg.groups.length; i++) {
        if (out.groups.length >= LIMITS.maxGroups) { ctx.dropped++; break; }
        var g = cfg.groups[i], name = isPlain(g) ? safeStr(g.name, LIMITS.maxName) : null;
        // names are kept only when user-typed (custom === true); defaults are re-derived by the UI.
        if (name && g.custom === true) out.groups.push({ name: name, custom: true });
        else out.groups.push({ name: null, custom: false });
      }
    }
    if (isPlain(cfg.opaque) && isInt(cfg.opaque.version, 1, 1000) && isPlain(cfg.opaque.data)) {
      var octx = { dropped: 0 };
      var data = cleanTree(cfg.opaque.data, 1, octx, 16, 20);
      var cand = { version: cfg.opaque.version, data: data || {} };
      if (octx.dropped === 0 && JSON.stringify(cand).length <= LIMITS.maxOpaqueBytes) out.opaque = cand;
      else ctx.dropped += octx.dropped || 1;
    } else if (cfg.opaque != null) ctx.dropped++;
    return out;
  }

  function sanitizeScores(s) {
    if (!Array.isArray(s) || s.length < 1 || s.length > LIMITS.maxTeams) return null;
    var out = [];
    for (var i = 0; i < s.length; i++) { if (!isInt(s[i], 0, LIMITS.maxScore)) return null; out.push(s[i]); }
    return out;
  }
  function sanitizeRound(r) {
    r = isPlain(r) ? r : {};
    return { index: clampInt(r.index, 0, 9999, 0), total: clampInt(r.total, 0, 9999, 0), target: clampInt(r.target, 0, 9999, 0) };
  }

  // ---- storage records: {v, sum, p} with checksum so torn/partial writes are detectable ----
  function create(opts) {
    opts = opts || {};
    var storage = opts.storage, clock = opts.now;
    var seq = 0;

    function nowMs() {
      var t;
      try { t = typeof clock === "function" ? clock() : NaN; } catch (e) { t = NaN; }
      return typeof t === "number" && isFinite(t) && t >= 0 ? Math.floor(t) : null;
    }
    function hasStorage() {
      return !!storage && typeof storage.getItem === "function" && typeof storage.setItem === "function" && typeof storage.removeItem === "function";
    }
    // read -> {state:'none'|'ok'|'corrupt'|'old'|'future'|'unavailable', payload}
    function readRec(key) {
      if (!hasStorage()) return { state: "unavailable" };
      var raw;
      try { raw = storage.getItem(key); } catch (e) { return { state: "unavailable" }; }
      if (raw === null || raw === undefined) return { state: "none" };
      if (typeof raw !== "string" || raw.length > 65536) return { state: "corrupt" };
      var rec;
      try { rec = JSON.parse(raw); } catch (e) { return { state: "corrupt" }; }
      if (!isPlain(rec) || typeof rec.p !== "string" || typeof rec.sum !== "string" || typeof rec.v !== "number") return { state: "corrupt" };
      if (rec.v > SCHEMA) return { state: "future" };
      if (rec.v < SCHEMA) return { state: "old" };
      if (fnv(rec.p) !== rec.sum) return { state: "corrupt" };
      var payload;
      try { payload = JSON.parse(rec.p); } catch (e) { return { state: "corrupt" }; }
      if (payload === null || typeof payload !== "object") return { state: "corrupt" };
      return { state: "ok", payload: payload };
    }
    // Atomic browser storage preserves the previous value when setItem throws.
    // Never delete it on quota/permission/readback failures. A non-atomic adapter
    // may leave an identifiable prefix of our write: attempt a bounded repair
    // only if that exact damaged value is still present. No cross-tab CAS is
    // available, so unrelated/concurrent values are left untouched.
    function writeRec(key, payload, maxBytes) {
      if (!hasStorage()) return { ok: false, reason: "storage_unavailable" };
      var p = JSON.stringify(payload);
      if (p.length > maxBytes) return { ok: false, reason: "too_large" };
      var raw = JSON.stringify({ v: SCHEMA, sum: fnv(p), p: p });
      var before, observed;
      try { before = storage.getItem(key); }
      catch (e) { return { ok: false, reason: "storage_unavailable" }; }
      try { storage.setItem(key, raw); }
      catch (e) { return { ok: false, reason: isQuota(e) ? "quota_exceeded" : "storage_unavailable" }; }
      try { observed = storage.getItem(key); }
      catch (e) { return { ok: false, reason: "storage_unavailable" }; }
      if (observed === raw) return { ok: true };
      if (observed !== before && typeof observed === "string" &&
          observed.length < raw.length && raw.indexOf(observed) === 0) {
        try {
          if (storage.getItem(key) === observed) {
            if (before === null || before === undefined) storage.removeItem(key);
            else storage.setItem(key, before);
          }
        } catch (e) { /* best effort only; caller receives verify_failed */ }
      }
      return { ok: false, reason: "verify_failed" };
    }
    function remove(key) {
      if (!hasStorage()) return false;
      try { storage.removeItem(key); return true; } catch (e) { return false; }
    }

    // ---- meta (opt-in flag + recently completed ids for idempotency) ----
    function readMeta() {
      var r = readRec(KEYS.meta);
      var m = r.state === "ok" && isPlain(r.payload) ? r.payload : {};
      return { historyOptIn: m.historyOptIn === true, recent: Array.isArray(m.recent) ? m.recent.filter(function (x) { return typeof x === "string" && GAMEID.test(x); }).slice(-LIMITS.maxRecent) : [] };
    }
    function writeMeta(m) { return writeRec(KEYS.meta, { historyOptIn: m.historyOptIn === true, recent: m.recent.slice(-LIMITS.maxRecent) }, 1024); }

    function newId(t) {
      seq++;
      return "g" + (t || 0).toString(36) + "-" + seq.toString(36) + fnv(String(t) + ":" + seq).slice(0, 4);
    }

    function normalize(input, prev, t) {
      var ctx = { dropped: 0 };
      if (!isPlain(input)) return { error: "invalid_session" };
      var scores = sanitizeScores(input.scores);
      if (!scores) return { error: "invalid_scores" };
      var gameId = typeof input.gameId === "string" && GAMEID.test(input.gameId) ? input.gameId : (prev && prev.gameId) || newId(t);
      var cfg = sanitizeConfig(input.config, ctx);
      var rev = isInt(input.rev, 0, 1e9) ? input.rev : (prev && prev.gameId === gameId ? prev.rev + 1 : 0);
      return {
        dropped: ctx.dropped,
        session: {
          gameId: gameId, rev: rev, config: cfg, scores: scores, round: sanitizeRound(input.round),
          startedAt: prev && prev.gameId === gameId ? prev.startedAt : t, updatedAt: t
        }
      };
    }
    function comparable(s) { return JSON.stringify([s.gameId, s.config, s.scores, s.round]); }

    function validStored(p) {
      if (!isPlain(p) || !GAMEID.test(String(p.gameId)) || !isInt(p.rev, 0, 1e9)) return null;
      var scores = sanitizeScores(p.scores);
      if (!scores || !isInt(p.startedAt, 0, 1e15) || !isInt(p.updatedAt, 0, 1e15)) return null;
      return { gameId: p.gameId, rev: p.rev, config: sanitizeConfig(p.config), scores: scores, round: sanitizeRound(p.round), startedAt: p.startedAt, updatedAt: p.updatedAt };
    }
    function readActive() {
      var r = readRec(KEYS.active);
      if (r.state !== "ok") return { state: r.state };
      var s = validStored(r.payload);
      return s ? { state: "ok", session: s } : { state: "corrupt" };
    }

    // ---- public API ----
    function save(input) {
      var t = nowMs();
      if (t === null) return { ok: false, reason: "invalid_clock" };
      var cur = readActive();
      if (cur.state === "unavailable") return { ok: false, reason: "storage_unavailable" };
      if (cur.state === "future") return { ok: false, reason: "future_version_present" };
      var prev = cur.state === "ok" ? cur.session : null;
      var n = normalize(input, prev, t);
      if (n.error) return { ok: false, reason: n.error };
      var s = n.session;
      if (prev && prev.gameId === s.gameId) {
        if (s.rev < prev.rev) return { ok: false, reason: "stale_rev", gameId: s.gameId };
        if (comparable(prev) === comparable(s)) return { ok: true, unchanged: true, gameId: s.gameId, dropped: n.dropped };
        s.updatedAt = Math.max(t, prev.updatedAt); // clock rollback never moves time backwards
        if (s.rev === prev.rev) s.rev = prev.rev + 1;
      }
      var w = writeRec(KEYS.active, s, LIMITS.maxActiveBytes);
      if (!w.ok) return { ok: false, reason: w.reason, gameId: s.gameId };
      return { ok: true, gameId: s.gameId, rev: s.rev, dropped: n.dropped };
    }

    function load() {
      var base = { autoplay: false, interrupted: true };
      var t = nowMs();
      var r = readActive();
      if (r.state === "none") return { status: "none", autoplay: false, interrupted: false };
      if (r.state === "unavailable") return { status: "unavailable", autoplay: false, interrupted: false };
      if (r.state === "future") return { status: "future", autoplay: false, interrupted: false }; // left untouched
      if (r.state === "corrupt" || r.state === "old") { remove(KEYS.active); return { status: r.state, autoplay: false, interrupted: false }; }
      if (t !== null && t - r.session.updatedAt > LIMITS.maxAgeMs) { remove(KEYS.active); return { status: "expired", autoplay: false, interrupted: false }; }
      base.status = "resumable"; base.session = r.session;
      return base;
    }

    function startNew(config) {
      var cur = readRec(KEYS.active);
      if (cur.state === "unavailable") return { ok: false, reason: "storage_unavailable" };
      var id = newId(nowMs() || 0);
      if (config === undefined) return remove(KEYS.active) ?
        { ok: true, gameId: id } : { ok: false, reason: "storage_unavailable" };
      // Replace the previous record only after the new game is valid and saved.
      var t = nowMs();
      if (t === null) return { ok: false, reason: "invalid_clock" };
      var groupCount = config && Array.isArray(config.groups) ? config.groups.length : 0;
      if (groupCount > LIMITS.maxGroups) return { ok: false, reason: "too_many_groups" }; // never truncate silently
      var zeros = [];
      for (var zi = 0; zi < (groupCount || 2); zi++) zeros.push(0);
      var n = normalize({ gameId: id, config: config, scores: zeros, round: {} }, null, t);
      if (n.error) return { ok: false, reason: n.error };
      var r = writeRec(KEYS.active, n.session, LIMITS.maxActiveBytes);
      return r.ok ? { ok: true, gameId: id } : r;
    }

    function trimHistory(list) {
      list = list.slice(0, LIMITS.maxHistory);
      while (list.length && JSON.stringify(list).length > LIMITS.maxHistoryBytes) list.pop();
      return list;
    }
    function validSummary(x) {
      if (!isPlain(x) || !GAMEID.test(String(x.id)) || !isInt(x.completedAt, 0, 1e15)) return null;
      var sc = sanitizeScores(x.scores);
      if (!sc) return null;
      return {
        id: x.id, completedAt: x.completedAt, outcome: x.outcome === "abandoned" ? "abandoned" : "finished",
        mode: typeof x.mode === "string" && MODE.test(x.mode) ? x.mode : "classic",
        uiLang: typeof x.uiLang === "string" && LANG.test(x.uiLang) ? x.uiLang : null,
        songLang: typeof x.songLang === "string" && LANG.test(x.songLang) ? x.songLang : null,
        teamCount: sc.length, scores: sc, rounds: clampInt(x.rounds, 0, 9999, 0)
      };
    }
    function readHistory() {
      var r = readRec(KEYS.history);
      if (r.state === "unavailable") return { state: "unavailable", list: [] };
      if (r.state === "future") return { state: "future", list: [] };
      if (r.state !== "ok") { if (r.state !== "none") remove(KEYS.history); return { state: r.state, list: [] }; }
      var arr = Array.isArray(r.payload.items) ? r.payload.items : [], out = [], seen = {};
      for (var i = 0; i < arr.length && out.length < LIMITS.maxHistory; i++) {
        var s = validSummary(arr[i]);
        if (s && !seen[s.id]) { seen[s.id] = 1; out.push(s); }
      }
      return { state: "ok", list: out };
    }
    function writeHistory(list) {
      list = trimHistory(list);
      for (;;) {
        var w = writeRec(KEYS.history, { items: list }, LIMITS.maxHistoryBytes);
        if (w.ok || w.reason !== "quota_exceeded" || list.length <= 1) return w.ok ? { ok: true, kept: list.length } : w;
        list = list.slice(0, Math.max(1, Math.floor(list.length / 2))); // quota: shed oldest and retry
      }
    }

    function complete(opt) {
      opt = opt || {};
      var t = nowMs();
      if (t === null) return { ok: false, reason: "invalid_clock" };
      var meta = readMeta();
      var cur = readActive();
      if (cur.state === "unavailable") return { ok: false, reason: "storage_unavailable" };
      var wantedId = typeof opt.gameId === "string" ? opt.gameId : null;
      if (cur.state !== "ok" || (wantedId && cur.session.gameId !== wantedId)) {
        var id0 = wantedId || null;
        if (id0 && meta.recent.indexOf(id0) >= 0) return { ok: true, duplicate: true, gameId: id0 };
        return { ok: false, reason: "no_active_session" };
      }
      var s = cur.session;
      if (meta.recent.indexOf(s.gameId) >= 0) { remove(KEYS.active); return { ok: true, duplicate: true, gameId: s.gameId }; }
      var summary = {
        id: s.gameId, completedAt: Math.max(t, s.updatedAt), outcome: opt.outcome === "abandoned" ? "abandoned" : "finished",
        mode: s.config.mode, uiLang: s.config.uiLang, songLang: s.config.songLang,
        teamCount: s.scores.length, scores: s.scores.slice(), rounds: s.round.index
      };
      var recorded = false, historyReason = null;
      if (meta.historyOptIn) {
        var h = readHistory();
        if (h.state === "future" || h.state === "unavailable") historyReason = h.state;
        else {
          var list = h.list.filter(function (x) { return x.id !== summary.id; });
          list.unshift(summary);
          var w = writeHistory(list);
          if (w.ok) recorded = true; else historyReason = w.reason;
        }
      }
      meta.recent.push(s.gameId);
      writeMeta(meta);
      remove(KEYS.active);
      return { ok: true, gameId: s.gameId, recorded: recorded, historyReason: historyReason, summary: summary };
    }

    function setHistoryOptIn(on) {
      var meta = readMeta();
      meta.historyOptIn = on === true;
      var w = writeMeta(meta);
      if (!w.ok) return w;
      if (!meta.historyOptIn) remove(KEYS.history);
      return { ok: true, historyOptIn: meta.historyOptIn };
    }
    function listHistory() { return readMeta().historyOptIn ? readHistory().list : []; }
    function deleteOne(id) {
      var h = readHistory();
      var list = h.list.filter(function (x) { return x.id !== id; });
      if (list.length === h.list.length) return { ok: true, removed: false };
      var w = list.length ? writeHistory(list) : (remove(KEYS.history) ? { ok: true } : { ok: false, reason: "storage_unavailable" });
      return w.ok ? { ok: true, removed: true } : { ok: false, reason: w.reason };
    }
    function clearAll() {
      var ok = remove(KEYS.active);
      ok = remove(KEYS.history) && ok;
      ok = remove(KEYS.meta) && ok;
      return { ok: ok };
    }
    // Export/analytics views never contain names, ids of playlists/songs or free text.
    function exportHistory() { return JSON.stringify({ schema: SCHEMA, items: listHistory() }); }
    function analyticsView() {
      var r = readActive();
      return {
        hasResumable: r.state === "ok",
        historyOptIn: readMeta().historyOptIn,
        historyCount: listHistory().length,
        mode: r.state === "ok" ? r.session.config.mode : null,
        teams: r.state === "ok" ? r.session.scores.length : 0
      };
    }

    return {
      save: save, load: load, startNew: startNew, complete: complete,
      setHistoryOptIn: setHistoryOptIn, listHistory: listHistory, deleteOne: deleteOne, clearAll: clearAll,
      exportHistory: exportHistory, analyticsView: analyticsView
    };
  }

  return { create: create, sanitizeConfig: sanitizeConfig, SCHEMA: SCHEMA, KEYS: KEYS, LIMITS: LIMITS };
});
