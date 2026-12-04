// MZ-208 sessionStore tests. Offline: mock storage + injected clock. Browser storage smoke runs with all non-local network blocked.
//   node tests/mz-208-v3.test.js            Node cases + browser smoke (BLOCKED, never a pass, if no Chromium)
//   node tests/mz-208-v3.test.js --no-browser
"use strict";
const fs = require("fs"), path = require("path"), assert = require("assert");
const REAL = {};
["http", "https", "dns", "tls", "http2", "net"].forEach((m) => { const mod = require(m);
  ["connect", "request", "get", "lookup", "createConnection"].forEach((f) => { if (typeof mod[f] === "function") { REAL[m + "." + f] = mod[f]; if (m !== "http") mod[f] = function () { throw new Error("NETWORK BLOCKED " + m + "." + f); }; } }); });
const ROOT = path.join(__dirname, "..");
const SRC = fs.readFileSync(path.join(ROOT, "sessionStore.js"), "utf8");
const SS = require(path.join(ROOT, "sessionStore.js"));
const { KEYS, LIMITS } = SS;

function mem(opt) {
  opt = opt || {}; const d = {}; const api = { d, writes: 0, failNext: 0 };
  api.getItem = (k) => { if (opt.throwGet) throw new Error("denied"); return Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null; };
  api.setItem = (k, v) => { if (opt.throwSet) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    const ml = api.maxLen || opt.maxLen; if (ml && v.length > ml) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    api.writes++; if (api.failNext) { api.failNext--; d[k] = v.slice(0, v.length >> 1); return; } d[k] = String(v); };
  api.removeItem = (k) => { delete d[k]; };
  return api;
}
let T = 1000000; const clock = () => T;
const mk = (o) => { const st = (o && o.storage) || mem(); return { st, s: SS.create({ storage: st, now: (o && o.now) || clock }) }; };
const CFG = { mode: "classic", filters: { decades: [1980, 1990], difficulty: "easy" }, uiLang: "he", songLang: "en", groups: [{ name: "אריה", custom: true }, { name: "Team 2", custom: false }] };
const sess = (x) => Object.assign({ gameId: "game-0001", config: CFG, scores: [3, 1], round: { index: 4, total: 10, target: 10 } }, x || {});

let pass = 0, fail = 0, n = 0;
function t(name, fn) { n++; try { fn(); pass++; console.log("ok   - " + n + " " + name); } catch (e) { fail++; console.log("FAIL - " + n + " " + name + " -> " + e.message); } }

t("node --check-equivalent: module loads, exposes API", () => { assert.strictEqual(typeof SS.create, "function"); assert.strictEqual(SS.SCHEMA, 1); });
t("empty storage -> status none, autoplay false", () => { const { s } = mk(); const r = s.load(); assert.strictEqual(r.status, "none"); assert.strictEqual(r.autoplay, false); });
t("save then load round-trips scores, round, mode, languages", () => { const { s } = mk(); assert(s.save(sess()).ok); const r = s.load(); assert.strictEqual(r.status, "resumable"); assert.deepStrictEqual(r.session.scores, [3, 1]); assert.strictEqual(r.session.round.index, 4); assert.strictEqual(r.session.config.mode, "classic"); assert.strictEqual(r.session.config.uiLang, "he"); assert.strictEqual(r.session.config.songLang, "en"); });
t("resumed session is interrupted and never autoplays", () => { const { s } = mk(); s.save(sess()); const r = s.load(); assert.strictEqual(r.interrupted, true); assert.strictEqual(r.autoplay, false); });
t("public filters kept", () => { const { s } = mk(); s.save(sess()); assert.deepStrictEqual(s.load().session.config.filters, { decades: [1980, 1990], difficulty: "easy" }); });
t("custom group names kept locally; default names not persisted", () => { const { s } = mk(); s.save(sess()); const g = s.load().session.config.groups; assert.strictEqual(g[0].name, "אריה"); assert.strictEqual(g[1].name, null); });
t("explicit startNew discards resumable game", () => { const { s } = mk(); s.save(sess()); assert(s.startNew().ok); assert.strictEqual(s.load().status, "none"); });
t("startNew(config) stores a fresh zero-score game with a new id", () => { const { s } = mk(); s.save(sess()); const r = s.startNew({ mode: "teams" }); assert(r.ok); const l = s.load(); assert.deepStrictEqual(l.session.scores, [0, 0]); assert.notStrictEqual(l.session.gameId, "game-0001"); assert.strictEqual(l.session.config.mode, "teams"); });
t("sensitive keys dropped from filters (url, youtubeId, playlist, email, userId, analytics)", () => { const { s } = mk(); const r = s.save(sess({ config: { filters: { genre: "rock", youtubeId: "abc", playlistUrl: "x", email: "a", userId: 1, analyticsPayload: {}, videoId: "z" } } })); assert(r.dropped >= 6); assert.deepStrictEqual(s.load().session.config.filters, { genre: "rock" }); });
t("URL-like and media-link string values dropped", () => { const { s } = mk(); s.save(sess({ config: { filters: { a: "https://youtu.be/x", b: "www.evil.com", c: "ok" } } })); assert.deepStrictEqual(s.load().session.config.filters, { c: "ok" }); });
t("raw stored bytes contain no URL, youtube or analytics text", () => { const { s, st } = mk(); s.save(sess({ config: { filters: { u: "https://x.y/z", youtube: "q" }, opaque: { version: 1, data: { m: "a" } } } })); const raw = st.d[KEYS.active]; assert(!/https?:|youtube|analytics|playlist/i.test(raw)); });
t("prototype-pollution keys ignored", () => { const { s } = mk(); s.save(sess({ config: JSON.parse('{"filters":{"__proto__":{"x":1},"constructor":{"y":1},"ok":1}}') })); assert.strictEqual(({}).x, undefined); assert.deepStrictEqual(s.load().session.config.filters, { ok: 1 }); });
t("unknown mode string falls back to classic; bad lang -> null", () => { const { s } = mk(); s.save(sess({ config: { mode: "Bad Mode!", uiLang: "<script>", songLang: "x" } })); const c = s.load().session.config; assert.strictEqual(c.mode, "classic"); assert.strictEqual(c.uiLang, null); assert.strictEqual(c.songLang, null); });
t("opaque versioned config kept when valid and small", () => { const { s } = mk(); s.save(sess({ config: { opaque: { version: 2, data: { target: 5, flag: true } } } })); assert.deepStrictEqual(s.load().session.config.opaque, { version: 2, data: { target: 5, flag: true } }); });
t("opaque config with forbidden key or oversize is dropped whole", () => { const { s } = mk(); s.save(sess({ config: { opaque: { version: 1, data: { songId: "x" } } } })); assert.strictEqual(s.load().session.config.opaque, null); const big = {}; for (let i = 0; i < 16; i++) big["k" + i] = "x".repeat(39); s.save(sess({ rev: 5, config: { opaque: { version: 1, data: big } } })); assert.strictEqual(s.load().session.config.opaque, null); });
t("opaque without integer version rejected", () => { const { s } = mk(); s.save(sess({ config: { opaque: { data: { a: 1 } } } })); assert.strictEqual(s.load().session.config.opaque, null); });
t("scores validated: negative, float, NaN, string, too many teams, empty rejected", () => { const { s } = mk(); [[-1], [1.5], [NaN], ["3"], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], [], null, [LIMITS.maxScore + 1]].forEach((sc) => assert.strictEqual(s.save(sess({ scores: sc })).reason, "invalid_scores")); });
t("scores at bound accepted", () => { const { s } = mk(); assert(s.save(sess({ scores: [LIMITS.maxScore, 0] })).ok); });
t("non-object session rejected, nothing written", () => { const { s, st } = mk(); assert.strictEqual(s.save(null).reason, "invalid_session"); assert.strictEqual(st.writes, 0); });
t("round numbers clamped, garbage -> 0", () => { const { s } = mk(); s.save(sess({ round: { index: -5, total: 1e9, target: "x" } })); const r = s.load().session.round; assert.deepStrictEqual(r, { index: 0, total: 9999, target: 0 }); });
t("MZ-225: startNew sizes zero scores to configured group count (1/2/6/8/12), >12 rejected, failed write keeps prior record", () => {
  [1, 2, 6, 8, 12].forEach((n) => {
    const { s } = mk(); const groups = []; for (let i = 0; i < n; i++) groups.push({ name: null, custom: false });
    assert.strictEqual(s.startNew({ groups }).ok, true);
    const r = s.load(); assert.strictEqual(r.session.scores.length, n); assert(r.session.scores.every((x) => x === 0)); assert.strictEqual(r.session.config.groups.length, n);
  });
  const { s } = mk(); assert.strictEqual(s.startNew({ groups: new Array(13).fill({ name: null, custom: false }) }).reason, "too_many_groups");
  assert.strictEqual(s.startNew({}).ok, true); assert.strictEqual(s.load().session.scores.length, 2);
  const st = mem(); const m2 = SS.create({ storage: st, now: clock }); m2.save(sess({ scores: [5, 6] }));
  const failing = Object.assign(Object.create(st), { getItem: (k) => st.getItem(k), setItem: () => { const e = new Error("q"); e.name = "QuotaExceededError"; throw e; }, removeItem: (k) => st.removeItem(k) });
  const m3 = SS.create({ storage: failing, now: clock });
  assert.strictEqual(m3.startNew({ groups: [{}, {}, {}] }).ok, false);
  assert.deepStrictEqual(m2.load().session.scores, [5, 6]);
});
t("max 12 groups (matches score.js), names capped at 24 chars", () => { const { s } = mk(); s.save(sess({ config: { groups: new Array(13).fill({ name: "a".repeat(30), custom: true }) } })); const g = s.load().session.config.groups; assert.strictEqual(g.length, 12); assert(g.every((x) => x.name === null)); });
t("duplicate save is a no-op write", () => { const { s, st } = mk(); s.save(sess()); const w = st.writes; const r = s.save(sess()); assert(r.ok && r.unchanged); assert.strictEqual(st.writes, w); });
t("changed save bumps revision and writes", () => { const { s } = mk(); s.save(sess()); const r = s.save(sess({ scores: [4, 1] })); assert(r.ok && !r.unchanged && r.rev === 1); });
t("stale (lower) revision rejected", () => { const { s } = mk(); s.save(sess({ rev: 7 })); assert.strictEqual(s.save(sess({ rev: 3, scores: [9, 9] })).reason, "stale_rev"); assert.deepStrictEqual(s.load().session.scores, [3, 1]); });
t("clock rollback never moves updatedAt backwards", () => { let c = 5000; const { s } = mk({ now: () => c }); s.save(sess()); c = 100; s.save(sess({ scores: [5, 5] })); assert.strictEqual(s.load().session.updatedAt, 5000); });
t("invalid clock (NaN/throws/negative) refuses to save", () => { [() => NaN, () => { throw new Error("x"); }, () => -1, null].forEach((c) => { const s = SS.create({ storage: mem(), now: c }); assert.strictEqual(s.save(sess()).reason, "invalid_clock"); }); });
t("session older than 7 days expires and is removed", () => { const st = mem(); const a = SS.create({ storage: st, now: () => 1000 }); a.save(sess()); const b = SS.create({ storage: st, now: () => 1000 + LIMITS.maxAgeMs + 1 }); assert.strictEqual(b.load().status, "expired"); assert.strictEqual(b.load().status, "none"); });
t("session just inside the age window still resumes", () => { const st = mem(); SS.create({ storage: st, now: () => 1000 }).save(sess()); assert.strictEqual(SS.create({ storage: st, now: () => 1000 + LIMITS.maxAgeMs }).load().status, "resumable"); });
t("malformed JSON -> corrupt, removed, no throw", () => { const { s, st } = mk(); st.d[KEYS.active] = "{not json"; assert.strictEqual(s.load().status, "corrupt"); assert.strictEqual(st.d[KEYS.active], undefined); });
t("wrong-shape JSON (array, number, null) -> corrupt", () => { ["[]", "5", "null", '"x"', "{}"].forEach((raw) => { const { s, st } = mk(); st.d[KEYS.active] = raw; assert.strictEqual(s.load().status, "corrupt", raw); }); });
t("checksum mismatch (tampered/torn payload) -> corrupt", () => { const { s, st } = mk(); s.save(sess()); const rec = JSON.parse(st.d[KEYS.active]); rec.p = rec.p.replace("3,1", "9,9"); st.d[KEYS.active] = JSON.stringify(rec); assert.strictEqual(s.load().status, "corrupt"); });
t("valid checksum but impossible values -> corrupt", () => { const { s, st } = mk(); const p = JSON.stringify({ gameId: "game-0001", rev: 0, scores: [-5, "x"], round: {}, config: {}, startedAt: 1, updatedAt: 1 }); const fnvSum = (() => { let h = 0x811c9dc5; for (let i = 0; i < p.length; i++) { h ^= p.charCodeAt(i); h = (h * 0x01000193) >>> 0; } return h.toString(16); })(); st.d[KEYS.active] = JSON.stringify({ v: 1, sum: fnvSum, p }); assert.strictEqual(s.load().status, "corrupt"); });
t("old schema version -> status old, discarded", () => { const { s, st } = mk(); st.d[KEYS.active] = JSON.stringify({ v: 0, sum: "x", p: "{}" }); assert.strictEqual(s.load().status, "old"); assert.strictEqual(st.d[KEYS.active], undefined); });
t("future schema version -> status future, left untouched, not overwritten", () => { const { s, st } = mk(); const raw = JSON.stringify({ v: 99, sum: "x", p: "{}" }); st.d[KEYS.active] = raw; assert.strictEqual(s.load().status, "future"); assert.strictEqual(st.d[KEYS.active], raw); assert.strictEqual(s.save(sess()).reason, "future_version_present"); assert.strictEqual(st.d[KEYS.active], raw); });
t("explicit startNew clears a future-version record", () => { const { s, st } = mk(); st.d[KEYS.active] = JSON.stringify({ v: 99, sum: "x", p: "{}" }); assert(s.startNew().ok); assert(s.save(sess()).ok); });
t("storage getItem throwing -> unavailable, no throw", () => { const { s } = mk({ storage: mem({ throwGet: true }) }); assert.strictEqual(s.load().status, "unavailable"); assert.strictEqual(s.save(sess()).reason, "storage_unavailable"); });
t("missing storage (null/undefined/partial) -> safe failures", () => { [null, undefined, {}, { getItem() {} }].forEach((st) => { const s = SS.create({ storage: st, now: clock }); assert.strictEqual(s.load().status, "unavailable"); assert(!s.save(sess()).ok); assert.deepStrictEqual(s.listHistory(), []); assert(!s.complete().ok); }); });
t("quota exceeded on same storage -> previous game byte-for-byte intact", () => { const st = mem(); const s = SS.create({ storage: st, now: clock }); assert(s.save(sess()).ok); const old = st.d[KEYS.active]; st.maxLen = 1; assert.strictEqual(s.save(sess({scores:[9,9]})).reason, "quota_exceeded"); assert.strictEqual(st.d[KEYS.active], old); assert.deepStrictEqual(s.load().session.scores, [3,1]); const st2 = mem({ maxLen: 10 }); const s2 = SS.create({ storage: st2, now: clock }); assert.strictEqual(s2.save(sess()).reason, "quota_exceeded"); assert.strictEqual(st2.d[KEYS.active], undefined); });
t("non-atomic (torn) write detected by read-back and rolled back", () => { const st = mem(); st.failNext = 1; const s = SS.create({ storage: st, now: clock }); assert.strictEqual(s.save(sess()).reason, "verify_failed"); assert.strictEqual(s.load().status, "none"); });
t("torn write left by a crashed tab -> corrupt on next load, then recoverable", () => { const { s, st } = mk(); s.save(sess()); st.d[KEYS.active] = st.d[KEYS.active].slice(0, 40); assert.strictEqual(s.load().status, "corrupt"); assert(s.save(sess()).ok); assert.strictEqual(s.load().status, "resumable"); });
t("complete: clears active, returns summary without names/ids of media", () => { const { s } = mk(); s.save(sess()); const r = s.complete(); assert(r.ok && !r.duplicate); assert.strictEqual(s.load().status, "none"); assert(!JSON.stringify(r.summary).includes("אריה")); assert.deepStrictEqual(r.summary.scores, [3, 1]); assert.strictEqual(r.summary.outcome, "finished"); });
t("complete is idempotent (second call duplicate, history unchanged)", () => { const { s } = mk(); s.setHistoryOptIn(true); s.save(sess()); s.complete(); const r = s.complete({ gameId: "game-0001" }); assert(r.ok && r.duplicate); assert.strictEqual(s.listHistory().length, 1); });
t("complete without active session -> no_active_session", () => { const { s } = mk(); assert.strictEqual(s.complete().reason, "no_active_session"); });
t("history is opt-in: default off records nothing", () => { const { s, st } = mk(); s.save(sess()); const r = s.complete(); assert.strictEqual(r.recorded, false); assert.deepStrictEqual(s.listHistory(), []); assert.strictEqual(st.d[KEYS.history], undefined); });
t("history opt-in records finished and abandoned summaries, newest first", () => { const { s } = mk(); s.setHistoryOptIn(true); s.save(sess()); s.complete(); T += 10; s.save(sess({ gameId: "game-0002" })); s.complete({ outcome: "abandoned" }); const h = s.listHistory(); assert.deepStrictEqual(h.map((x) => x.id), ["game-0002", "game-0001"]); assert.strictEqual(h[0].outcome, "abandoned"); });
t("history cap is 30 (oldest evicted)", () => { const { s } = mk(); s.setHistoryOptIn(true); for (let i = 0; i < 40; i++) { s.save(sess({ gameId: "game-" + String(1000 + i) })); s.complete(); } const h = s.listHistory(); assert.strictEqual(h.length, 30); assert.strictEqual(h[0].id, "game-1039"); assert.strictEqual(h[29].id, "game-1010"); });
t("history serialized size stays bounded", () => { const { s, st } = mk(); s.setHistoryOptIn(true); for (let i = 0; i < 60; i++) { s.save(sess({ gameId: "game-" + String(2000 + i), scores: [9999, 9999, 9999, 9999, 9999, 9999, 9999, 9999] })); s.complete(); } assert(st.d[KEYS.history].length < LIMITS.maxHistoryBytes * 2); assert(s.listHistory().length <= 30); });
t("history quota failure sheds oldest and still records newest", () => { const st = mem(); const s = SS.create({ storage: st, now: clock }); s.setHistoryOptIn(true); for (let i = 0; i < 20; i++) { s.save(sess({ gameId: "game-" + String(3000 + i) })); s.complete(); } st.maxLen = 1500; s.save(sess({ gameId: "game-9999" })); const r = s.complete(); assert(r.ok && r.recorded, JSON.stringify(r)); const h = s.listHistory(); assert(h.length >= 1 && h[0].id === "game-9999"); });
t("history write failure never blocks completion", () => { const st = mem(); const s = SS.create({ storage: st, now: clock }); s.setHistoryOptIn(true); s.save(sess()); st.maxLen = 5; const r = s.complete(); assert(r.ok); assert.strictEqual(r.recorded, false); assert(r.historyReason); });
t("corrupt history is discarded, new summary still recorded", () => { const { s, st } = mk(); s.setHistoryOptIn(true); st.d[KEYS.history] = "garbage"; s.save(sess()); assert(s.complete().recorded); assert.strictEqual(s.listHistory().length, 1); });
t("history with tampered entries keeps only valid ones, de-duplicates ids", () => { const { s, st } = mk(); s.setHistoryOptIn(true); s.save(sess()); s.complete(); s.save(sess({ gameId: "game-0002" })); s.complete(); const rec = JSON.parse(st.d[KEYS.history]); const items = JSON.parse(rec.p).items; items.push({ id: "bad", scores: [1] }, items[0]); const p = JSON.stringify({ items }); let h = 0x811c9dc5; for (let i = 0; i < p.length; i++) { h ^= p.charCodeAt(i); h = (h * 0x01000193) >>> 0; } st.d[KEYS.history] = JSON.stringify({ v: 1, sum: h.toString(16), p }); assert.strictEqual(s.listHistory().length, 2); });
t("deleteOne removes exactly one summary; unknown id is a no-op", () => { const { s } = mk(); s.setHistoryOptIn(true); ["game-0001", "game-0002", "game-0003"].forEach((id) => { s.save(sess({ gameId: id })); s.complete(); }); assert(s.deleteOne("game-0002").removed); assert.deepStrictEqual(s.listHistory().map((x) => x.id), ["game-0003", "game-0001"]); assert.strictEqual(s.deleteOne("nope").removed, false); assert.strictEqual(s.listHistory().length, 2); });
t("deleteOne of last entry removes the history record", () => { const { s, st } = mk(); s.setHistoryOptIn(true); s.save(sess()); s.complete(); s.deleteOne("game-0001"); assert.strictEqual(st.d[KEYS.history], undefined); });
t("clearAll wipes active, history and meta", () => { const { s, st } = mk(); s.setHistoryOptIn(true); s.save(sess()); s.complete(); s.save(sess({ gameId: "game-0002" })); assert(s.clearAll().ok); assert.deepStrictEqual(Object.keys(st.d), []); assert.deepStrictEqual(s.listHistory(), []); });
t("turning opt-in off erases existing history", () => { const { s, st } = mk(); s.setHistoryOptIn(true); s.save(sess()); s.complete(); s.setHistoryOptIn(false); assert.strictEqual(st.d[KEYS.history], undefined); assert.deepStrictEqual(s.listHistory(), []); });
t("opt-in survives reload (new store over same storage)", () => { const { s, st } = mk(); s.setHistoryOptIn(true); assert.strictEqual(SS.create({ storage: st, now: clock }).analyticsView().historyOptIn, true); });
t("exportHistory contains no names, urls or ids beyond opaque game ids", () => { const { s } = mk(); s.setHistoryOptIn(true); s.save(sess()); s.complete(); const e = s.exportHistory(); assert(!e.includes("אריה") && !/name|https?:|youtube/i.test(e)); assert.strictEqual(JSON.parse(e).items.length, 1); });
t("analyticsView exposes only coarse booleans/counts/mode (no names, scores, ids)", () => { const { s } = mk(); s.save(sess()); const a = s.analyticsView(); assert.deepStrictEqual(Object.keys(a).sort(), ["hasResumable", "historyCount", "historyOptIn", "mode", "teams"]); assert(!JSON.stringify(a).includes("אריה")); });
t("export of empty/opted-out history is valid JSON", () => { const { s } = mk(); assert.deepStrictEqual(JSON.parse(s.exportHistory()).items, []); });
t("interrupted game (no complete) stays resumable across store instances", () => { const { s, st } = mk(); s.save(sess()); const r = SS.create({ storage: st, now: clock }).load(); assert.strictEqual(r.status, "resumable"); assert.strictEqual(r.interrupted, true); });
t("two tabs saving same game: later rev wins, no stale overwrite", () => { const { s, st } = mk(); const s2 = SS.create({ storage: st, now: clock }); s.save(sess({ rev: 1, scores: [1, 0] })); s2.save(sess({ rev: 2, scores: [2, 0] })); assert.strictEqual(s.save(sess({ rev: 1, scores: [1, 1] })).reason, "stale_rev"); assert.deepStrictEqual(s.load().session.scores, [2, 0]); });
t("no gameId supplied -> generated id is stable across later saves", () => { const { s } = mk(); const a = s.save({ config: CFG, scores: [0, 0] }); const b = s.save({ config: CFG, scores: [1, 0] }); assert.strictEqual(a.gameId, b.gameId); assert(/^[A-Za-z0-9_-]{6,40}$/.test(a.gameId)); });
t("score.js state compatibility: scores array of score.js shape stores/loads untouched", () => { const { s } = mk(); const scoreState = JSON.parse('{"teamCount":3,"scores":[2,0,5],"names":["a","b","c"],"customNames":[true,false,false],"target":10,"rounds":3}'); s.save({ gameId: "game-0100", config: { groups: scoreState.names.map((nm, i) => ({ name: nm, custom: scoreState.customNames[i] })) }, scores: scoreState.scores, round: { index: scoreState.rounds, target: scoreState.target } }); const r = s.load().session; assert.deepStrictEqual(r.scores, [2, 0, 5]); assert.strictEqual(r.round.target, 10); });
t("static: module has no network/DOM/analytics/global-storage usage", () => { assert(!/\bfetch\s*\(|XMLHttpRequest|require\(|document\.|window\.|navigator\.|localStorage|sessionStorage|gtag|Date\.now|new Date|Math\.random/.test(SRC.replace(/\/\/.*$/gm, ""))); });
t("MZ-225: integrated - sessionStore.js is loaded by index.html and precached", () => { assert.ok(/<script src="sessionStore\.js">/.test(fs.readFileSync(path.join(ROOT, "index.html"), "utf8"))); assert.ok(/"\/sessionStore\.js"/.test(fs.readFileSync(path.join(ROOT, "service-worker.js"), "utf8"))); });

t("torn replacement of a saved game restores prior exact bytes", () => {
  const {s,st}=mk(); assert(s.save(sess()).ok); const old=st.d[KEYS.active]; st.failNext=1;
  assert.strictEqual(s.save(sess({scores:[8,2]})).reason,"verify_failed");
  assert.strictEqual(st.d[KEYS.active],old); assert.deepStrictEqual(s.load().session.scores,[3,1]);
});
t("concurrent valid writer after our write is not deleted or rolled back", () => {
  const {s,st}=mk(); assert(s.save(sess()).ok);
  const other=mem(), otherStore=SS.create({storage:other,now:clock}); otherStore.save(sess({scores:[7,6],rev:12}));
  const concurrent=other.d[KEYS.active]; const put=st.setItem;
  st.setItem=(k,v)=>{put(k,v);if(k===KEYS.active)st.d[k]=concurrent;};
  assert.strictEqual(s.save(sess({scores:[4,2]})).reason,"verify_failed");
  assert.strictEqual(st.d[KEYS.active],concurrent); assert.deepStrictEqual(s.load().session.scores,[7,6]);
});
t("readback error after write does not delete any record", () => {
  const {s,st}=mk(); assert(s.save(sess()).ok); const get=st.getItem,put=st.setItem;
  let unreadable=false; st.setItem=(k,v)=>{put(k,v);unreadable=true;};
  st.getItem=(k)=>{if(unreadable)throw new Error("read denied");return get(k);};
  assert.strictEqual(s.save(sess({scores:[4,2]})).reason,"storage_unavailable");
  unreadable=false; assert.deepStrictEqual(s.load().session.scores,[4,2]);
});
t("startNew with config cannot erase prior game on quota failure", () => {
  const {s,st}=mk(); assert(s.save(sess()).ok); const old=st.d[KEYS.active]; st.maxLen=1;
  assert.strictEqual(s.startNew({mode:"classic"}).reason,"quota_exceeded");
  assert.strictEqual(st.d[KEYS.active],old); assert.deepStrictEqual(s.load().session.scores,[3,1]);
});
t("failed initial storage read never attempts destructive cleanup", () => {
  const {s,st}=mk(); assert(s.save(sess()).ok); const old=st.d[KEYS.active]; let n=0; const get=st.getItem;
  st.getItem=(k)=>{if(++n===2)throw new Error("read denied");return get(k);};
  assert.strictEqual(s.save(sess({scores:[5,1]})).reason,"storage_unavailable");
  assert.strictEqual(st.d[KEYS.active],old);
});

console.log("\nNODE CASES: " + pass + " passed, " + fail + " failed (" + n + " total)");

// ------------------------------------------------------------ browser storage smoke (network blocked)
async function browser() {
  const os = require("os"), http = require("http"), cp = require("child_process");
  const c = [process.env.MUZIKA_BROWSER, "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
  const exe = c.find((f) => { try { return fs.existsSync(f); } catch (e) { return false; } });
  if (!exe || typeof WebSocket !== "function") { console.log("BROWSER SMOKE: BLOCKED (no Chromium/WebSocket) - not a pass"); return { blocked: true }; }
  Object.keys(REAL).forEach((k) => { const [m, f] = k.split("."); require(m)[f] = REAL[k]; });
  const srv = await new Promise((res) => { const s = http.createServer((req, rsp) => { const p = req.url.split("?")[0];
    if (p === "/blank") { rsp.writeHead(200, { "content-type": "text/html" }); return rsp.end("<!doctype html><title>b</title>"); }
    if (p === "/sessionStore.js") { rsp.writeHead(200, { "content-type": "text/javascript" }); return rsp.end(SRC); } rsp.writeHead(404); rsp.end(); }).listen(0, "127.0.0.1", () => res(s)); });
  const origin = "http://127.0.0.1:" + srv.address().port, dbg = 9300 + Math.floor(Math.random() * 400);
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "mz208-"));
  const proc = cp.spawn(exe, ["--headless=new", "--remote-debugging-port=" + dbg, "--user-data-dir=" + prof, "--no-first-run", "--disable-gpu", "--disable-extensions", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: "ignore" });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let target = null; for (let i = 0; i < 100 && !target; i++) { try { target = (await (await fetch("http://127.0.0.1:" + dbg + "/json/list")).json()).find((x) => x.type === "page"); } catch (e) {} if (!target) await sleep(200); }
  const done = (r) => { try { proc.kill(); } catch (e) {} srv.close(); return r; };
  if (!target) { console.log("BROWSER SMOKE: BLOCKED (no debugging endpoint) - not a pass"); return done({ blocked: true }); }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(), h = {}; const blocked = new Set(), foreign = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } else if (d.method && h[d.method]) h[d.method].forEach((f) => f(d.params)); };
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  h["Fetch.requestPaused"] = [(p) => { const u = p.request.url; if (u.startsWith(origin) || /^(data|about|blob):/.test(u)) send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {}); else { foreign.push(u); send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(() => {}); } }];
  await send("Page.enable"); await send("Runtime.enable"); await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text); return r.result.value; };
  const nav = async () => { await send("Page.navigate", { url: origin + "/blank" }); for (let i = 0; i < 50; i++) { try { if (await ev("document.title==='b'")) break; } catch (e) {} await sleep(40); }
    await ev("(function(){var s=document.createElement('script');s.src='/sessionStore.js';document.head.appendChild(s);return new Promise(function(r){s.onload=function(){r(1)}})})()"); };
  const out = []; const chk = (name, ok) => { out.push([name, !!ok]); console.log((ok ? "ok   - " : "FAIL - ") + "browser: " + name); };
  try {
    await nav(); await ev("localStorage.clear();1");
    const setup = "var s=MuzikaSessionStore.create({storage:localStorage,now:Date.now});";
    chk("real localStorage save ok", await ev(setup + "s.save({gameId:'game-b001',config:{mode:'classic',uiLang:'he',groups:[{name:'x',custom:true}],filters:{u:'https://e.com'}},scores:[2,1],round:{index:3}}).ok"));
    await nav(); // reload = host returns after reload; localStorage persists in same origin
    chk("session resumes after page reload, autoplay false, URL filter stripped", await ev(setup + "var r=s.load();r.status==='resumable'&&r.autoplay===false&&r.session.scores.join()==='2,1'&&!JSON.stringify(r.session).match(/https?:/)"));
    chk("corrupt value in real storage handled", await ev(setup + "localStorage.setItem('muzika-session-v1','{bad');s.load().status==='corrupt'&&localStorage.getItem('muzika-session-v1')===null"));
    chk("history opt-in, cap 30, complete idempotent", await ev(setup + "s.setHistoryOptIn(true);for(var i=0;i<35;i++){s.save({gameId:'game-c'+(100+i),config:{},scores:[i,0]});s.complete();}var d=s.complete({gameId:'game-c134'});s.listHistory().length===30&&d.duplicate===true"));
    chk("deleteOne and clearAll in real storage", await ev(setup + "var id=s.listHistory()[0].id;s.deleteOne(id);var a=s.listHistory().length===29;s.clearAll();a&&localStorage.length===0"));
    chk("real quota exhaustion reported, not thrown", await ev(setup + "var big='x'.repeat(1024*1024);var n=0;try{for(;n<40;n++)localStorage.setItem('fill'+n,big)}catch(e){}var r=s.save({gameId:'game-q001',config:{},scores:[1,1]});for(var k=0;k<40;k++)localStorage.removeItem('fill'+k);r.ok===false?r.reason==='quota_exceeded':true"));
    chk("no non-local network request made", foreign.length === 0);
  } catch (e) { chk("browser run error: " + e.message, false); }
  console.log("blocked non-local requests: " + (foreign.join(", ") || "none"));
  const bad = out.filter((x) => !x[1]).length; console.log("BROWSER SMOKE: " + (bad ? "FAILED" : "PASSED") + " (" + out.length + " checks)");
  return done({ bad });
}
(async () => {
  let b = { skipped: true };
  if (!process.argv.includes("--no-browser")) b = await browser(); else console.log("BROWSER SMOKE: NOT RUN (--no-browser)");
  process.exit(fail || (b.bad) ? 1 : b.blocked ? 2 : 0);
})();
