// MZ-209 tests: unit (fake DOM, Node only) + real headless-browser harness (HTML generated into a temp dir).
//   node tests/mz-209-v3.test.js            unit + browser (browser BLOCKED -> exit 2 if no Chromium-based browser)
//   node tests/mz-209-v3.test.js --static   unit only (browser reported NOT RUN)
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.resolve(__dirname, "..");
const JS = fs.readFileSync(path.join(ROOT, "gameFinale.js"), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "gameFinale.css"), "utf8");
const F = require(path.join(ROOT, "gameFinale.js"));

let pass = 0, fail = 0, n = 0;
function t(name, fn) { n++; try { fn(); pass++; console.log("ok   - " + n + " " + name); } catch (e) { fail++; console.log("FAIL - " + n + " " + name + "\n       " + (e && e.message)); } }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || "eq") + ": got " + JSON.stringify(a) + " expected " + JSON.stringify(b)); }
function ok(c, m) { if (!c) throw new Error(m || "assert"); }

// ---- fake DOM -------------------------------------------------------------------------
function mkDoc() {
  function El(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.style = { setProperty() {} }; this.className = ""; this._text = ""; this.parentNode = null; }
  El.prototype.appendChild = function (c) { c.parentNode = this; this.children.push(c); return c; };
  El.prototype.removeChild = function (c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; };
  El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
  El.prototype.addEventListener = function (e, f) { (this.listeners[e] = this.listeners[e] || []).push(f); };
  El.prototype.click = function () { (this.listeners.click || []).forEach((f) => f()); };
  El.prototype.focus = function () { this.focused = true; };
  Object.defineProperty(El.prototype, "textContent", { get() { return this._text + this.children.map((c) => c.textContent).join(""); }, set(v) { this._text = String(v); this.children = []; } });
  Object.defineProperty(El.prototype, "innerHTML", { set() { throw new Error("innerHTML must never be used"); }, get() { return ""; } });
  const doc = { createElement: (t) => new El(t), defaultView: { setTimeout: () => 1, clearTimeout() {}, matchMedia: () => ({ matches: false }) } };
  doc.body = doc.createElement("div"); doc.body.ownerDocument = doc;
  return doc;
}
function walk(e, f) { f(e); e.children.forEach((c) => walk(c, f)); }
function find(e, cls) { const r = []; walk(e, (x) => { if ((" " + x.className + " ").indexOf(" " + cls + " ") >= 0) r.push(x); }); return r; }
const G = (...s) => s.map((x, i) => ({ name: "G" + (i + 1), score: x }));
const S = (groups, id) => ({ id: id || "g1", completed: true, groups, completedAt: Date.UTC(2026, 11, 4, 12) });
const store = () => { const m = {}; return { m, getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } }; };
const DAY = 86400000, T0 = new Date(2026, 11, 4, 12).getTime();

// ---- unit ------------------------------------------------------------------------------
t("module exposes the documented contract", () => { ["normalizeSummary", "computeStandings", "render", "createTracker", "buildShareIntent"].forEach((k) => ok(typeof F[k] === "function", k)); });
t("15 languages, each with the same non-empty key set", () => { eq(F.LANGS.length, 15); const keys = Object.keys(F.LABELS.en); F.LANGS.forEach((l) => { eq(Object.keys(F.LABELS[l]).sort(), keys.slice().sort(), l); keys.forEach((k) => ok(F.LABELS[l][k].trim().length > 0, l + "." + k)); }); });
t("labels really translated (non-en differ from English for core keys)", () => { F.LANGS.filter((l) => l !== "en").forEach((l) => ["heading", "replay", "share", "standings", "tie"].forEach((k) => ok(F.LABELS[l][k] !== F.LABELS.en[k], l + "." + k))); });
t("placeholders preserved in every language", () => { F.LANGS.forEach((l) => { ok(F.LABELS[l].shareText.indexOf("{score}") >= 0, l + " shareText"); ok(F.LABELS[l].unnamed.indexOf("{n}") >= 0, l + " unnamed"); }); });
t("valid summary accepted, only whitelisted fields kept", () => { const r = F.normalizeSummary({ id: "a", completed: true, groups: [{ name: "A", score: 3, song: "X" }], song: "S", artist: "Y", url: "http://x" }); ok(r.ok); eq(Object.keys(r.summary).sort(), ["completed", "completedAt", "groups", "id"]); eq(Object.keys(r.summary.groups[0]).sort(), ["name", "score"]); });
t("incomplete / missing completed flag rejected", () => { eq(F.normalizeSummary({ id: "a", groups: G(1) }).reason, "not_completed"); eq(F.normalizeSummary({ id: "a", completed: "true", groups: G(1) }).reason, "not_completed"); });
t("invalid shapes rejected", () => { [null, 5, "x", [], {}].forEach((x) => ok(!F.normalizeSummary(x).ok)); });
t("group count bounds 1..12", () => { ok(F.normalizeSummary(S(G(1))).ok); ok(F.normalizeSummary(S(G(...new Array(12).fill(1)))).ok); ok(!F.normalizeSummary(S([])).ok); ok(!F.normalizeSummary(S(G(...new Array(13).fill(1)))).ok); });
t("bad scores rejected (negative, float, NaN, Infinity, string, huge)", () => { [-1, 1.5, NaN, Infinity, "3", 1e9, null].forEach((s) => ok(!F.normalizeSummary(S([{ name: "a", score: s }])).ok, String(s))); });
t("bad ids rejected", () => { ["", null, 5, "x".repeat(81)].forEach((id) => ok(!F.normalizeSummary({ id, completed: true, groups: G(1) }).ok)); });
t("preview/mock summaries rejected by normalize", () => { eq(F.normalizeSummary({ id: "a", completed: true, preview: true, groups: G(1) }).reason, "preview"); eq(F.normalizeSummary({ id: "a", completed: true, mock: true, groups: G(1) }).reason, "preview"); });
t("name cleaning: controls/bidi stripped, bounded, non-string -> empty", () => { eq(F.cleanName("a\u202eb\u0000c"), "a b c"); ok(Array.from(F.cleanName("x".repeat(500))).length <= 41); eq(F.cleanName(5), ""); eq(F.cleanName({}), ""); });
t("standings: clear winner", () => { const s = F.computeStandings(G(3, 9, 5)); eq(s.rows.map((r) => r.rank), [1, 2, 3]); eq(s.winners.length, 1); ok(!s.isTie); eq(s.rows[0].name, "G2"); });
t("standings: two-way tie for first, competition ranking", () => { const s = F.computeStandings(G(5, 5, 2)); eq(s.rows.map((r) => r.rank), [1, 1, 3]); ok(s.isTie); eq(s.winners.length, 2); });
t("standings: tie below the top is not a game tie", () => { const s = F.computeStandings(G(9, 2, 2)); ok(!s.isTie); eq(s.rows.map((r) => r.rank), [1, 2, 2]); ok(s.rows[1].tied); ok(!s.rows[0].tied); });
t("standings: all zero -> no winners", () => { const s = F.computeStandings(G(0, 0, 0)); ok(s.allZero); eq(s.winners.length, 0); });
t("standings: single group never a tie", () => { const s = F.computeStandings(G(4)); ok(!s.isTie); eq(s.rows[0].rank, 1); });
t("standings: 12 groups all tied", () => { const s = F.computeStandings(G(...new Array(12).fill(7))); ok(s.isTie); eq(s.winners.length, 12); });
t("standings do not mutate input", () => { const g = G(1, 9); F.computeStandings(g); eq(g[0].score, 1); });
t("model kinds: winner/tie/zero/solo", () => { const k = (g) => F.buildModel(F.normalizeSummary(S(g)).summary, { lang: "en" }).kind; eq(k(G(1, 2)), "winner"); eq(k(G(2, 2)), "tie"); eq(k(G(0, 0)), "zero"); eq(k(G(3)), "solo"); });
t("unnamed groups get localized fallback", () => { const m = F.buildModel(F.normalizeSummary(S([{ name: "", score: 1 }, { name: "  ", score: 0 }])).summary, { lang: "de" }); eq(m.rows[0].name, "Gruppe 1"); eq(m.rows[1].name, "Gruppe 2"); });
t("dir: he/ar rtl, others ltr, unknown lang falls back to en", () => { const d = (l) => F.buildModel(F.normalizeSummary(S(G(1, 2))).summary, { lang: l }); eq(d("he").dir, "rtl"); eq(d("ar").dir, "rtl"); eq(d("ja").dir, "ltr"); eq(d("xx").lang, "en"); });
t("render: DOM built with textContent only, malicious names stay text", () => {
  const doc = mkDoc(), c = doc.createElement("div"), evil = '<img src=x onerror="window.__pwn=1"><script>alert(1)</script>';
  const r = F.render(c, S([{ name: evil, score: 3 }, { name: "B", score: 1 }]), { document: doc, lang: "en", reducedMotion: true });
  ok(r.ok); const names = find(r.el, "mzf-name").map((x) => x.textContent); ok(names.some((x) => x.indexOf("<img") >= 0)); walk(r.el, (e) => ok(e.tagName !== "img" && e.tagName !== "script"));
});
t("render: invalid summary renders nothing and reports reason", () => { const doc = mkDoc(), c = doc.createElement("div"); const r = F.render(c, { id: "a", completed: false, groups: G(1) }, { document: doc }); ok(!r.ok); eq(c.children.length, 0); eq(r.reason, "not_completed"); });
t("render: replay and share are intent callbacks only", () => {
  const doc = mkDoc(), c = doc.createElement("div"), calls = [];
  const r = F.render(c, S(G(1, 5)), { document: doc, lang: "en", reducedMotion: true, onReplay: (i) => calls.push(["r", i]), onShare: (i) => calls.push(["s", i]) });
  eq(calls.length, 0, "nothing fires on render"); r.shareButton.click(); eq(calls.length, 1); eq(calls[0][1].type, "share"); r.replayButton.click(); eq(calls[1][1].type, "replay");
});
t("render: replay intent fires once even on repeated clicks", () => { const doc = mkDoc(), c = doc.createElement("div"); let k = 0; const r = F.render(c, S(G(1, 5)), { document: doc, reducedMotion: true, onReplay: () => k++ }); r.replayButton.click(); r.replayButton.click(); eq(k, 1); });
t("render: missing callbacks do not throw", () => { const doc = mkDoc(), c = doc.createElement("div"); const r = F.render(c, S(G(1, 5)), { document: doc, reducedMotion: true }); r.shareButton.click(); r.replayButton.click(); });
t("share intent: aggregate only, no names by default, no URL", () => {
  const m = F.buildModel(F.normalizeSummary(S([{ name: "SecretTeam", score: 8 }, { name: "B", score: 1 }])).summary, { lang: "en" }); const i = F.buildShareIntent(m);
  ok(i.text.indexOf("SecretTeam") < 0 && !/https?:|www\./.test(i.text)); ok(i.text.indexOf("8") >= 0); eq(Object.keys(i).sort(), ["groupCount", "lang", "text", "tie", "topScore"]);
});
t("share intent: names only when explicitly asked", () => { const m = F.buildModel(F.normalizeSummary(S([{ name: "Zed", score: 8 }, { name: "B", score: 1 }])).summary, { lang: "en" }); ok(F.buildShareIntent(m, { includeNames: true }).text.indexOf("Zed") >= 0); });
t("share intent never carries song metadata even if present in the input", () => { const raw = S(G(2, 1)); raw.song = "Hit Song"; raw.artist = "Famous"; raw.groups[0].lastSong = "Hit Song"; const nn = F.normalizeSummary(raw); const i = F.buildShareIntent(F.buildModel(nn.summary, { lang: "en" }), { includeNames: true }); ok(JSON.stringify(i).indexOf("Hit Song") < 0 && JSON.stringify(i).indexOf("Famous") < 0); });
t("celebration: on by default, off when disabled / style none / reduced motion / all-zero", () => {
  const go = (o, g) => { const doc = mkDoc(), c = doc.createElement("div"); return F.render(c, S(g || G(1, 5)), Object.assign({ document: doc }, o)); };
  ok(go({}).celebrating); ok(!go({ celebration: { enabled: false } }).celebrating); ok(!go({ celebration: { style: "none" } }).celebrating); ok(!go({ reducedMotion: true }).celebrating); ok(!go({}, G(0, 0)).celebrating);
});
t("celebration: prefers-reduced-motion read from matchMedia when not overridden", () => { const doc = mkDoc(); doc.defaultView.matchMedia = () => ({ matches: true }); const c = doc.createElement("div"); ok(!F.render(c, S(G(1, 5)), { document: doc }).celebrating); });
t("celebration: piece count clamped, aria-hidden", () => { const doc = mkDoc(), c = doc.createElement("div"); const r = F.render(c, S(G(1, 5)), { document: doc, celebration: { count: 9999 } }); eq(find(r.el, "mzf-piece").length, 60); eq(find(r.el, "mzf-confetti")[0].attrs["aria-hidden"], "true"); });
t("preview rendering is labelled and separate from real", () => {
  const doc = mkDoc(), c = doc.createElement("div"); const r = F.render(c, { id: "p", completed: true, preview: true, groups: G(1, 2) }, { document: doc, preview: true, reducedMotion: true, lang: "en" });
  ok(r.ok && r.model.preview); eq(find(r.el, "mzf-preview-badge").length, 1); ok(r.el.className.indexOf("mzf-is-preview") >= 0);
  const r2 = F.render(doc.createElement("div"), { id: "p", completed: true, preview: true, groups: G(1, 2) }, { document: doc }); ok(!r2.ok, "preview data without preview option is not rendered as real");
  const r3 = F.render(doc.createElement("div"), S(G(1, 2)), { document: doc, reducedMotion: true }); eq(find(r3.el, "mzf-preview-badge").length, 0);
});
t("preview never shows achievements", () => { const doc = mkDoc(), c = doc.createElement("div"); const r = F.render(c, { id: "p", completed: true, groups: G(1, 2) }, { document: doc, preview: true, reducedMotion: true, achievements: { streak: 5, unlocked: ["first"] } }); eq(find(r.el, "mzf-ach").length, 0); });
t("destroy removes the card", () => { const doc = mkDoc(), c = doc.createElement("div"); const r = F.render(c, S(G(1, 5)), { document: doc, reducedMotion: true }); eq(c.children.length, 1); r.destroy(); eq(c.children.length, 0); });
t("tracker: nothing stored without opt-in", () => { const st = store(), tr = F.createTracker({ storage: st, clock: () => T0 }); const r = tr.record(S(G(1, 2))); ok(!r.recorded); eq(r.reason, "not_opted_in"); eq(Object.keys(st.m).length, 0); });
t("tracker: opt-in, record, first-game achievement", () => { const tr = F.createTracker({ storage: store(), clock: () => T0 }); ok(tr.setOptIn(true).ok); const r = tr.record(S(G(1, 2))); ok(r.recorded); eq(r.newlyUnlocked, ["first"]); eq(r.status.games, 1); eq(r.status.streak, 1); });
t("tracker: duplicate completion counted once", () => { const tr = F.createTracker({ storage: store(), clock: () => T0 }); tr.setOptIn(true); tr.record(S(G(1, 2), "same")); const r = tr.record(S(G(1, 2), "same")); ok(!r.recorded); eq(r.reason, "duplicate"); eq(tr.status().games, 1); });
t("tracker: invalid/incomplete/preview summaries never counted", () => { const tr = F.createTracker({ storage: store(), clock: () => T0 }); tr.setOptIn(true); [{ id: "x", completed: false, groups: G(1) }, { id: "y", completed: true, groups: [] }, { id: "z", completed: true, preview: true, groups: G(1) }, null].forEach((x) => ok(!tr.record(x).recorded)); eq(tr.status().games, 0); });
t("tracker: 3-day streak unlocks streak3 only after 3 consecutive days", () => {
  let now = T0; const tr = F.createTracker({ storage: store(), clock: () => now }); tr.setOptIn(true);
  tr.record(Object.assign(S(G(1, 2), "d1"), { completedAt: now })); now += DAY; tr.record(Object.assign(S(G(1, 2), "d2"), { completedAt: now })); eq(tr.status().streak, 2); ok(tr.status().unlocked.indexOf("streak3") < 0);
  now += DAY; const r = tr.record(Object.assign(S(G(1, 2), "d3"), { completedAt: now })); eq(r.status.streak, 3); ok(r.newlyUnlocked.indexOf("streak3") >= 0);
});
t("tracker: gap breaks streak; many games in one day count as streak 1", () => {
  let now = T0; const tr = F.createTracker({ storage: store(), clock: () => now }); tr.setOptIn(true);
  for (let i = 0; i < 4; i++) tr.record(S(G(1, 2), "s" + i)); eq(tr.status().streak, 1); eq(tr.status().games, 4);
  now += 3 * DAY; eq(tr.status().streak, 0, "stale streak is shown as 0, not kept alive");
});
t("tracker: games5 / games10 thresholds", () => { const tr = F.createTracker({ storage: store(), clock: () => T0 }); tr.setOptIn(true); let u = []; for (let i = 0; i < 10; i++) u = u.concat(tr.record(S(G(1, 2), "m" + i)).newlyUnlocked); ok(u.indexOf("games5") >= 0 && u.indexOf("games10") >= 0); eq(u.filter((x) => x === "games5").length, 1); });
t("tracker: corrupt storage treated as empty, no crash", () => { const st = store(); st.m[F.STORE_KEY] = "{not json"; const tr = F.createTracker({ storage: st, clock: () => T0 }); eq(tr.status().games, 0); ok(tr.setOptIn(true).ok); });
t("tracker: future version is read-only and never overwritten", () => { const st = store(), raw = JSON.stringify({ v: 99, optIn: true, games: 5 }); st.m[F.STORE_KEY] = raw; const tr = F.createTracker({ storage: st, clock: () => T0 }); ok(!tr.setOptIn(true).ok); ok(!tr.record(S(G(1, 2))).recorded); ok(!tr.clear().ok); eq(st.m[F.STORE_KEY], raw); });
t("tracker: failed write (quota) keeps previous record and claims nothing", () => {
  const st = store(), tr = F.createTracker({ storage: st, clock: () => T0 }); tr.setOptIn(true); tr.record(S(G(1, 2), "A")); const before = st.m[F.STORE_KEY];
  st.setItem = () => { throw new Error("QuotaExceededError"); }; const r = tr.record(S(G(3, 2), "B")); ok(!r.recorded); eq(r.reason, "write_failed"); eq(r.newlyUnlocked, []); eq(st.m[F.STORE_KEY], before); eq(tr.status().games, 1);
});
t("tracker: unavailable storage (getItem throws) fails safe", () => { const st = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } }; const tr = F.createTracker({ storage: st, clock: () => T0 }); ok(!tr.setOptIn(true).ok); ok(!tr.record(S(G(1, 2))).recorded); const none = F.createTracker({ clock: () => T0 }); ok(!none.record(S(G(1, 2))).recorded); });
t("tracker: opting out wipes local history; clear resets", () => { const st = store(), tr = F.createTracker({ storage: st, clock: () => T0 }); tr.setOptIn(true); tr.record(S(G(1, 2))); tr.setOptIn(false); eq(tr.status().games, 0); ok(!tr.status().optIn); tr.setOptIn(true); tr.record(S(G(1, 2), "q")); tr.clear(); eq(tr.status().games, 0); });
t("tracker: stored record holds only ids/days/counters, never names or scores", () => { const st = store(), tr = F.createTracker({ storage: st, clock: () => T0 }); tr.setOptIn(true); tr.record(S([{ name: "PrivateName", score: 777 }, { name: "B", score: 1 }], "id1")); const raw = st.m[F.STORE_KEY]; ok(raw.indexOf("PrivateName") < 0 && raw.indexOf("777") < 0); });
t("tracker: id list is bounded", () => { const st = store(), tr = F.createTracker({ storage: st, clock: () => T0 }); tr.setOptIn(true); for (let i = 0; i < 230; i++) tr.record(S(G(1, 2), "b" + i)); ok(JSON.parse(st.m[F.STORE_KEY]).ids.length <= 200); });
t("achievements render from tracker status", () => { const doc = mkDoc(), c = doc.createElement("div"); const r = F.render(c, S(G(1, 5)), { document: doc, reducedMotion: true, lang: "es", achievements: { streak: 3, unlocked: ["first", "streak3", "bogus"] } }); eq(find(r.el, "mzf-ach-item").length, 2); ok(find(r.el, "mzf-streak")[0].textContent.indexOf("3") >= 0); });
t("source hygiene: no network/analytics/innerHTML/eval", () => {
  ["fetch(", "XMLHttpRequest", "sendBeacon", "innerHTML", "eval(", "new Function", "gtag", "MuzikaAnalytics", "insertAdjacentHTML", "document.write", "require("].forEach((w) => ok(JS.indexOf(w) < 0, "found " + w));
});
t("css: every selector scoped under .mzf-* (no global styles)", () => {
  const stripped = CSS.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "").replace(/@media[^{]*\{([\s\S]*?\})\s*\}/g, "$1");
  stripped.split("}").forEach((blk) => { const sel = blk.split("{")[0].trim(); if (sel) ok(sel.split(",").every((s) => /\.mzf-/.test(s)), "unscoped selector: " + sel); });
});
t("css: reduced-motion rule, 44px targets, logical properties, font floor", () => { ok(/prefers-reduced-motion: reduce/.test(CSS)); ok(/min-block-size: 2\.75rem/.test(CSS)); ok(!/(margin|padding)-(left|right)|text-align: *(left|right)/.test(CSS)); (CSS.match(/font-size: *[\d.]+(px|rem)/g) || []).forEach((d) => { const v = parseFloat(d.split(":")[1]) * (/rem/.test(d) ? 16 : 1); ok(v >= 14, "font below 14px: " + d); }); });
// Integration branch: the owner asked for the finale to be wired. The MZ-209 intent is kept - the core game files never
// call the finale directly; only modeController.js renders it (intents only), and the page loads it exactly once.
t("wired only through modeController.js (core files never call the finale directly)", () => {
  ["app.js", "score.js"].forEach((f) => ok(fs.readFileSync(path.join(ROOT, f), "utf8").indexOf("gameFinale") < 0 && fs.readFileSync(path.join(ROOT, f), "utf8").indexOf("MuzikaGameFinale") < 0, f));
  if (!fs.existsSync(path.join(ROOT, "modeController.js"))) { ["index.html", "service-worker.js"].forEach((f) => ok(fs.readFileSync(path.join(ROOT, f), "utf8").indexOf("gameFinale") < 0, f)); return; }
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  eq((html.match(/<script src="gameFinale\.js"><\/script>/g) || []).length, 1);
  ok(html.indexOf('href="gameFinale.css"') >= 0);
  ok(fs.readFileSync(path.join(ROOT, "modeController.js"), "utf8").indexOf("MuzikaGameFinale") >= 0);
});
t("changes confined to allowed files (git diff vs pinned base)", () => {
  if (fs.existsSync(path.join(ROOT, "modeController.js"))) return; // integration branch: scope was verified on the MZ-209 task branch (PR #19)
  const cp = require("child_process"); let out = ""; try { out = cp.execSync("git diff --name-only d11d2ad0835538cbfb14c11c765a579d4172d3b4 && git ls-files --others --exclude-standard", { cwd: ROOT, encoding: "utf8" }); } catch (e) { return; }
  out.split(/\r?\n/).filter(Boolean).forEach((f) => ok(["gameFinale.js", "gameFinale.css", "tests/mz-209-v3.test.js"].indexOf(f) >= 0, "unexpected change: " + f));
});

console.log("\nUNIT CASES: " + pass + " passed, " + fail + " failed (" + n + ")");

// ---- browser harness ---------------------------------------------------------------------
function findBrowser() {
  return [process.env.MUZIKA_BROWSER, "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean).find((f) => { try { return fs.existsSync(f); } catch (e) { return false; } }) || null;
}

async function runBrowser() {
  const http = require("http"), cp = require("child_process");
  const exe = findBrowser();
  if (!exe || typeof WebSocket !== "function") { console.log("BROWSER ACCEPTANCE: BLOCKED (no Chromium-based browser / global WebSocket) - not a pass"); return { blocked: true }; }
  // Test-generated standalone harness page (written to a temp dir; never committed).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mz209-"));
  const page = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>finale harness</title><link rel="stylesheet" href="gameFinale.css"><style>body{margin:0;background:#111}</style></head><body><main id="host" aria-label="harness"></main><script src="gameFinale.js"></script><script>window.__calls=[];window.__go=function(summary,opts){var h=document.getElementById("host");h.textContent="";opts=opts||{};opts.onReplay=function(i){window.__calls.push(i)};opts.onShare=function(i){window.__calls.push(i)};window.__r=MuzikaGameFinale.render(h,summary,opts);return !!window.__r.ok};</script></body></html>';
  fs.writeFileSync(path.join(dir, "harness.html"), page);
  const srv = await new Promise((res) => { const s = http.createServer((q, r) => { const p = q.url.split("?")[0]; const m = { "/harness.html": [path.join(dir, "harness.html"), "text/html"], "/gameFinale.js": [path.join(ROOT, "gameFinale.js"), "text/javascript"], "/gameFinale.css": [path.join(ROOT, "gameFinale.css"), "text/css"] }[p]; if (!m) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": m[1] + "; charset=utf-8", "cache-control": "no-store" }); r.end(fs.readFileSync(m[0])); }).listen(0, "127.0.0.1", () => res(s)); });
  const origin = "http://127.0.0.1:" + srv.address().port + "/", dbg = 9300 + Math.floor(Math.random() * 400);
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "mz209-prof-"));
  const proc = cp.spawn(exe, ["--headless=new", "--remote-debugging-port=" + dbg, "--user-data-dir=" + prof, "--no-first-run", "--disable-gpu", "--disable-extensions", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: "ignore" });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let target = null;
  for (let i = 0; i < 100 && !target; i++) { try { target = (await (await fetch("http://127.0.0.1:" + dbg + "/json/list")).json()).find((x) => x.type === "page"); } catch (e) { /* */ } if (!target) await sleep(200); }
  if (!target) { proc.kill(); srv.close(); console.log("BROWSER ACCEPTANCE: BLOCKED (no debugging endpoint) - not a pass"); return { blocked: true }; }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(), hs = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } else if (d.method && hs[d.method]) hs[d.method].forEach((f) => f(d.params)); };
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const errors = [], extNet = [];
  (hs["Runtime.exceptionThrown"] = []).push((p) => errors.push((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text));
  (hs["Network.requestWillBeSent"] = []).push((p) => { if (!p.request.url.startsWith(origin) && !/^(data|about):/.test(p.request.url)) extNet.push(p.request.url); });
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text); return r.result.value; };
  const key = (k, code, vk) => send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk }).then(() => send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }));
  async function load(w, h, opts) {
    opts = opts || {};
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h || 800, deviceScaleFactor: 1, mobile: true });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: opts.reduce ? "reduce" : "no-preference" }] });
    await send("Page.navigate", { url: origin + "harness.html" });
    for (let i = 0; i < 100; i++) { try { if (await ev("document.readyState==='complete'&&!!window.__go")) break; } catch (e) { /* */ } await sleep(30); }
    if (opts.font) await ev("document.documentElement.style.fontSize='" + opts.font + "px';1");
  }
  let scen = 0, checks = 0, bad = 0; const fails = [];
  const expect = (c, m) => { checks++; if (!c) { bad++; fails.push(m); } };
  const MEASURE = "(function(){var r=document.querySelector('.mzf-root');if(!r)return null;var vw=window.innerWidth,o={overflowX:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-vw,dir:r.getAttribute('dir'),lang:r.getAttribute('lang'),small:[],clip:[],minFont:99,rows:document.querySelectorAll('.mzf-row').length,title:document.querySelector('.mzf-title').textContent,pwn:!!window.__pwn};" +
    "document.querySelectorAll('.mzf-btn').forEach(function(b){var q=b.getBoundingClientRect();if(q.height<43.5||q.width<43.5)o.small.push(Math.round(q.width)+'x'+Math.round(q.height))});" +
    "document.querySelectorAll('.mzf-root *').forEach(function(e){var tx=Array.prototype.some.call(e.childNodes,function(c){return c.nodeType===3&&c.textContent.trim()});if(tx){var f=parseFloat(getComputedStyle(e).fontSize);if(f<o.minFont)o.minFont=f}});" +
    "document.querySelectorAll('.mzf-row').forEach(function(row){var q=row.getBoundingClientRect();if(q.right>vw+0.5||q.left<-0.5)o.clip.push('row-outside');row.querySelectorAll('.mzf-name,.mzf-score').forEach(function(c){var p=c.getBoundingClientRect();if(p.right>q.right+0.5||p.left<q.left-0.5)o.clip.push('cell-outside-row')})});return o})()";
  function baseCheck(m, tag) {
    expect(!!m, tag + " rendered"); if (!m) return;
    expect(m.overflowX <= 0, tag + " no horizontal overflow (" + m.overflowX + ")"); expect(m.small.length === 0, tag + " buttons >=44px " + m.small); expect(m.clip.length === 0, tag + " nothing outside its row/viewport " + m.clip); expect(m.minFont >= 14 - 0.01, tag + " font floor " + m.minFont); expect(!m.pwn, tag + " no injected script ran");
  }
  const NAMES = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet", "Kilo", "Lima"];
  const sum = (scores, id, nm) => ({ id: id || "b1", completed: true, groups: scores.map((s, i) => ({ name: nm ? nm(i) : NAMES[i], score: s })), completedAt: Date.now() });
  const run = (s, o) => ev("window.__go(" + JSON.stringify(s) + "," + JSON.stringify(Object.assign({ reducedMotion: true }, o || {})) + ")");

  // 1) 15 languages x 320/412/768
  for (const lang of F.LANGS) for (const w of [320, 412, 768]) {
    scen++; await load(w, 800); await run(sum([9, 4, 4]), { lang }); const m = await ev(MEASURE); baseCheck(m, lang + "@" + w);
    if (m) { expect(m.dir === ((lang === "he" || lang === "ar") ? "rtl" : "ltr"), lang + " dir"); expect(m.title === F.LABELS[lang].winner, lang + " title localized"); }
  }
  // 2) group counts x widths (+ long names)
  const LONGN = (i) => "הקבוצה המנצחת הגדולה ביותר בעולם כולו מספר " + i + " The Extremely Long Winning Team Name Donaudampfschifffahrtsgesellschaft";
  for (const g of [1, 2, 3, 6, 12]) for (const w of [320, 412, 768]) for (const long of [false, true]) {
    scen++; await load(w, 800); await run(sum(Array.from({ length: g }, (_, i) => 12 - i), "g" + g, long ? LONGN : null), { lang: "en" }); const m = await ev(MEASURE); baseCheck(m, g + " groups @" + w + (long ? " long" : "")); if (m) expect(m.rows === g, "row count " + g);
  }
  // 3) 200% font
  for (const lang of ["en", "he", "de", "ja"]) for (const w of [320, 412]) { scen++; await load(w, 800, { font: 32 }); await run(sum([5, 5, 1, 0], "f", LONGN), { lang }); const m = await ev(MEASURE); baseCheck(m, "200% " + lang + "@" + w); }
  // 4) malicious names
  scen++; await load(320); await run(sum([3, 1], "x", (i) => ['<img src=x onerror="window.__pwn=1">', "<script>window.__pwn=1</script>\u202e\u2066evil"][i]), { lang: "he" });
  { const m = await ev(MEASURE); baseCheck(m, "malicious"); expect((await ev("document.querySelectorAll('.mzf-root img, .mzf-root script').length")) === 0, "no injected elements"); expect((await ev("document.querySelector('.mzf-name').textContent")).indexOf("<img") >= 0, "shown as text"); }
  // 5) tie / zero / solo states
  for (const [label, sc, kind] of [["tie", [5, 5], "tie"], ["tie12", new Array(12).fill(3), "tie"], ["zero", [0, 0, 0], "zero"], ["solo", [7], "solo"], ["zero-solo", [0], "zero"]]) { scen++; await load(320); await run(sum(sc, label), { lang: "en" }); const m = await ev(MEASURE); baseCheck(m, label); const cls = await ev("document.querySelector('.mzf-root').className"); expect(cls.indexOf("mzf-" + kind) >= 0, label + " kind " + kind); }
  // 6) keyboard focus + intents
  scen++; await load(412); await run(sum([2, 8], "k"), { lang: "en" });
  await ev("window.__r.focus();1"); expect((await ev("document.activeElement.className")).indexOf("mzf-btn-primary") >= 0, "focus lands on replay");
  await key("Tab", "Tab", 9); expect((await ev("document.activeElement.textContent")) === F.LABELS.en.share, "Tab moves to share");
  expect((await ev("(function(){var s=getComputedStyle(document.activeElement);return s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>=2})()")) === true, "visible focus ring");
  await ev("document.activeElement.click();1");
  expect((await ev("window.__calls.filter(function(c){return c.type==='share'}).length")) >= 1, "share intent delivered on activation");
  expect((await ev("JSON.stringify(window.__calls)")).indexOf("http") < 0, "intent has no url");
  // 7) intents are not auto-fired
  scen++; await load(412); await run(sum([2, 8], "n"), { lang: "en" }); expect((await ev("window.__calls.length")) === 0, "no intent fired on render");
  // 8) duplicate completion: rendering the same summary twice leaves one card; replay once
  scen++; await load(412); await run(sum([2, 8], "dup"), { lang: "en" }); await run(sum([2, 8], "dup"), { lang: "en" }); expect((await ev("document.querySelectorAll('.mzf-root').length")) === 1, "single card after re-render");
  await ev("document.querySelector('.mzf-btn-primary').click();document.querySelector('.mzf-btn-primary').click();1"); expect((await ev("window.__calls.filter(function(c){return c.type==='replay'}).length")) === 1, "replay once");
  // 9) motion
  scen++; await load(412); await ev("window.__go(" + JSON.stringify(sum([2, 8], "mo")) + ",{lang:'en',reducedMotion:false});1"); { const r = await ev("(function(){var p=document.querySelector('.mzf-piece');return p?getComputedStyle(p).animationName:null})()"); expect(r === "mzf-fall", "motion: confetti animates when allowed (" + r + ")"); }
  scen++; await load(412, 800, { reduce: true }); await ev("window.__go(" + JSON.stringify(sum([2, 8], "mo2")) + ",{lang:'en'});1"); expect((await ev("document.querySelectorAll('.mzf-piece').length")) === 0, "prefers-reduced-motion (real media query) -> no confetti");
  scen++; await load(412, 800, { reduce: true }); await ev("window.__go(" + JSON.stringify(sum([2, 8], "mo3")) + ",{lang:'en',reducedMotion:false});1"); { const d = await ev("(function(){var c=document.querySelector('.mzf-confetti');return c?getComputedStyle(c).display:'none'})()"); expect(d === "none", "CSS hides confetti under reduced motion even if forced (" + d + ")"); }
  scen++; await load(412); await ev("window.__go(" + JSON.stringify(sum([2, 8], "mo4")) + ",{lang:'en',celebration:{enabled:false}});1"); expect((await ev("document.querySelectorAll('.mzf-piece').length")) === 0, "celebration configurable off");
  // 10) preview vs real
  scen++; await load(412); await ev("window.__go(" + JSON.stringify(Object.assign(sum([2, 8], "pv"), { preview: true })) + ",{lang:'en',preview:true,reducedMotion:true});1"); expect((await ev("document.querySelectorAll('.mzf-preview-badge').length")) === 1, "preview badge");
  scen++; await load(412); expect((await ev("window.__go(" + JSON.stringify(Object.assign(sum([2, 8], "pv2"), { preview: true })) + ",{lang:'en'})")) === false, "preview data refused without explicit preview option");
  // 11) invalid input renders nothing; no external network, no page errors
  scen++; await load(412); expect((await ev("window.__go({id:'z',completed:false,groups:[]},{lang:'en'})")) === false && (await ev("document.querySelectorAll('.mzf-root').length")) === 0, "invalid summary renders nothing");
  expect(extNet.length === 0, "no external requests: " + extNet.join(","));
  expect(errors.length === 0, "no page exceptions: " + errors.join(" | "));

  ws.close(); proc.kill(); srv.close(); try { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  console.log("BROWSER MATRIX: " + scen + " scenarios, " + checks + " checks, " + bad + " failed (" + path.basename(exe) + ")");
  fails.slice(0, 60).forEach((f) => console.log("  BROWSER FAIL: " + f));
  console.log("BROWSER ACCEPTANCE: " + (bad ? "FAILED " + bad : "PASSED"));
  return { failed: bad, scen };
}

(async () => {
  let code = fail ? 1 : 0;
  if (process.argv.includes("--static")) console.log("browser acceptance: NOT RUN (--static)");
  else { try { const r = await runBrowser(); if (r.blocked) code = code || 2; else if (r.failed) code = 1; } catch (e) { console.log("BROWSER ACCEPTANCE ERROR: " + (e && e.stack || e)); code = 1; } }
  process.exit(code);
})();
