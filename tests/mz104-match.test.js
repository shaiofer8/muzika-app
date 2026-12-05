// MZ-104 match lifecycle tests. No network, no browser: score.js runs in a vm with stubs.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const KEY = "muzika-score-state-v1";

function boot(store, opts) {
  opts = opts || {};
  const events = [];
  const storage = {
    getItem: (k) => { if (opts.denied) throw new Error("denied"); return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: (k, v) => { if (opts.denied) throw new Error("denied"); store[k] = String(v); },
  };
  const win = {
    MuzikaLang: { t: (k) => ({ teamNamePrefix: "Team", resetConfirm: "Reset?", rematchConfirm: "Rematch?" }[k] || k) },
    MuzikaAnalytics: { track: (n, p) => events.push([n, p]) },
    addEventListener() {},
  };
  const ctx = { window: win, document: { getElementById: () => null }, localStorage: storage, console };
  win.window = win;
  vm.createContext(ctx);
  vm.runInContext(read("score.js"), ctx, { filename: "score.js" });
  // vm objects have another realm's prototypes: hand plain, JSON-cloned values to deepStrictEqual.
  const raw = win.MuzikaMatchCore;
  const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const core = Object.assign({}, raw, { getState: () => plain(raw.getState()), winners: () => plain(raw.winners()) });
  core.live = raw.getState;
  return { core, events, store };
}

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("ok: " + name); }
  catch (e) { failed++; console.log("FAIL: " + name + "\n   " + (e && e.stack || e)); }
}
const yes = () => true, no = () => false;
const saved = (store) => JSON.parse(store[KEY]);

test("fresh start: defaults, no target, no winner, no undo", () => {
  const { core } = boot({});
  const s = core.getState();
  assert.deepStrictEqual(s.scores, [0, 0]); assert.strictEqual(s.target, 0);
  assert.strictEqual(s.undo, null); assert.deepStrictEqual(core.winners(), []);
});
test("plus increments, persists, records undo", () => {
  const { core, store } = boot({});
  assert.ok(core.changeScore(0, 1, "bar"));
  assert.strictEqual(core.getState().scores[0], 1);
  assert.deepStrictEqual(saved(store).undo, { idx: 0, prev: 0, next: 1 });
});
test("undo reverts only the latest change and then is empty", () => {
  const { core } = boot({});
  core.changeScore(0, 1); core.changeScore(1, 1); core.changeScore(1, 1);
  assert.ok(core.undoLast());
  assert.deepStrictEqual(core.getState().scores, [1, 1]);
  assert.strictEqual(core.undoLast(), false); // single level
  assert.deepStrictEqual(core.getState().scores, [1, 1]);
});
test("undo restores the correct team", () => {
  const { core } = boot({});
  core.changeScore(1, 1); core.changeScore(0, 1); core.changeScore(1, 1);
  core.undoLast();
  assert.deepStrictEqual(core.getState().scores, [1, 1]);
  assert.strictEqual(core.getState().undo, null);
});
test("undo of a manual minus (edit score) restores the point", () => {
  const { core } = boot({});
  core.changeScore(0, 1); core.changeScore(0, 1);
  core.changeScore(0, -1);
  assert.strictEqual(core.getState().scores[0], 1);
  core.undoLast();
  assert.strictEqual(core.getState().scores[0], 2);
});
test("minus at zero is not a mutation: keeps previous undo intact", () => {
  const { core } = boot({});
  core.changeScore(0, 1);
  assert.strictEqual(core.changeScore(1, -1), false);
  assert.deepStrictEqual(core.getState().undo, { idx: 0, prev: 0, next: 1 });
});
test("undo survives reload and still works", () => {
  const store = {};
  let b = boot(store); b.core.changeScore(1, 1); b.core.changeScore(1, 1);
  b = boot(store);
  assert.deepStrictEqual(b.core.getState().undo, { idx: 1, prev: 1, next: 2 });
  assert.ok(b.core.undoLast());
  assert.deepStrictEqual(boot(store).core.getState().scores, [0, 1]);
});
test("undo is rejected if the stored score no longer matches (tampered/stale)", () => {
  const store = { [KEY]: JSON.stringify({ teamCount: 2, scores: [5, 0], configured: true, undo: { idx: 0, prev: 1, next: 2 } }) };
  const { core } = boot(store);
  assert.strictEqual(core.getState().undo, null);
  assert.strictEqual(core.undoLast(), false);
  assert.deepStrictEqual(core.getState().scores, [5, 0]);
});
test("target reached: single winner, progress 100%", () => {
  const { core } = boot({});
  core.setTarget(5);
  for (let i = 0; i < 4; i++) core.changeScore(0, 1);
  assert.deepStrictEqual(core.winners(), []); assert.strictEqual(core.progress(), 0.8);
  core.changeScore(0, 1);
  assert.deepStrictEqual(core.winners(), [0]); assert.strictEqual(core.progress(), 1);
});
test("undo of the winning point removes the winner", () => {
  const { core } = boot({});
  core.setTarget(5); for (let i = 0; i < 5; i++) core.changeScore(1, 1);
  assert.deepStrictEqual(core.winners(), [1]);
  core.undoLast();
  assert.deepStrictEqual(core.winners(), []);
});
test("tie at/above target: all leaders are winners", () => {
  const { core } = boot({});
  core.setTarget(5);
  for (let i = 0; i < 5; i++) { core.changeScore(0, 1); core.changeScore(1, 1); }
  assert.deepStrictEqual(core.winners(), [0, 1]);
  core.changeScore(0, 1);
  assert.deepStrictEqual(core.winners(), [0]);
});
test("no target: never a winner, progress 0", () => {
  const { core } = boot({});
  for (let i = 0; i < 30; i++) core.changeScore(0, 1);
  assert.deepStrictEqual(core.winners(), []); assert.strictEqual(core.progress(), 0);
});
test("one team can win a target", () => {
  const store = { [KEY]: JSON.stringify({ teamCount: 1, scores: [0], configured: true }) };
  const { core } = boot(store);
  core.setTarget(5); for (let i = 0; i < 5; i++) core.changeScore(0, 1);
  assert.deepStrictEqual(core.winners(), [0]);
});
test("12 teams: scoring, winner among many, bounds", () => {
  const store = { [KEY]: JSON.stringify({ teamCount: 12, scores: new Array(12).fill(0), configured: true }) };
  const { core } = boot(store);
  core.setTarget(10);
  for (let i = 0; i < 10; i++) core.changeScore(11, 1);
  assert.deepStrictEqual(core.winners(), [11]);
  assert.strictEqual(core.changeScore(12, 1), false); assert.strictEqual(core.changeScore(-1, 1), false);
});
test("125 increments: exact, undo exact, persisted", () => {
  const { core, store } = boot({});
  for (let i = 0; i < 125; i++) core.changeScore(0, 1, "bar");
  assert.strictEqual(core.getState().scores[0], 125);
  core.undoLast();
  assert.strictEqual(saved(store).scores[0], 124);
});
test("invalid target values are refused; valid ones persist", () => {
  const { core, store } = boot({});
  assert.strictEqual(core.setTarget(7), false); assert.strictEqual(core.setTarget("5"), false);
  assert.strictEqual(core.getState().target, 0);
  assert.ok(core.setTarget(10)); assert.strictEqual(saved(store).target, 10);
});
test("cancel reset keeps score, names, undo", () => {
  const { core, store } = boot({});
  core.changeScore(0, 1); core.changeScore(0, 1);
  const before = JSON.stringify(core.getState());
  assert.strictEqual(core.requestReset(no), false);
  assert.strictEqual(JSON.stringify(core.getState()), before);
  assert.strictEqual(JSON.stringify(saved(store)), before);
});
test("cancel rematch keeps score, names, undo, rounds", () => {
  const { core } = boot({});
  core.setTarget(5); for (let i = 0; i < 5; i++) core.changeScore(0, 1);
  const before = JSON.stringify(core.getState());
  assert.strictEqual(core.requestRematch(no), false);
  assert.strictEqual(JSON.stringify(core.getState()), before);
  assert.ok(core.getState().undo);
});
test("confirmed reset zeros scores, invalidates undo, keeps names/target", () => {
  const { core } = boot({});
  core.setTarget(10); core.changeScore(0, 1);
  assert.ok(core.requestReset(yes));
  const s = core.getState();
  assert.deepStrictEqual(s.scores, [0, 0]); assert.strictEqual(s.undo, null);
  assert.strictEqual(s.target, 10); assert.strictEqual(core.undoLast(), false);
});
test("confirmed rematch: scores 0, undo gone, names+target+teams kept, round +1", () => {
  const store = { [KEY]: JSON.stringify({ teamCount: 3, scores: [3, 1, 0], names: ["Red", "Blue", "Green"], customNames: [true, true, true], configured: true, target: 5 }) };
  const { core, events } = boot(store);
  core.changeScore(0, 1);
  assert.ok(core.requestRematch(yes));
  const s = core.getState();
  assert.deepStrictEqual(s.scores, [0, 0, 0]); assert.deepStrictEqual(s.names, ["Red", "Blue", "Green"]);
  assert.strictEqual(s.target, 5); assert.strictEqual(s.teamCount, 3); assert.strictEqual(s.rounds, 1);
  assert.strictEqual(s.undo, null);
  assert.ok(events.some((e) => e[0] === "match_rematch"));
});
test("repeated rematch x5: rounds count, scores always 0, stable after reload", () => {
  const store = {};
  const { core } = boot(store);
  for (let r = 1; r <= 5; r++) { core.changeScore(r % 2, 1); assert.ok(core.requestRematch(yes)); assert.strictEqual(core.getState().rounds, r); }
  const b = boot(store).core.getState();
  assert.strictEqual(b.rounds, 5); assert.deepStrictEqual(b.scores, [0, 0]); assert.strictEqual(b.undo, null);
});
test("undo invalidated by rematch also after reload", () => {
  const store = {}; const { core } = boot(store);
  core.changeScore(0, 1); core.requestRematch(yes);
  assert.strictEqual(boot(store).core.getState().undo, null);
});
test("legacy v1 state (no target/undo/rounds) loads and migrates safely", () => {
  const store = { [KEY]: JSON.stringify({ teamCount: 2, scores: [4, 2], names: ["A", "B"], customNames: [true, false], configured: true }) };
  const s = boot(store).core.getState();
  assert.deepStrictEqual(s.scores, [4, 2]); assert.deepStrictEqual(s.names, ["A", "B"]);
  assert.strictEqual(s.target, 0); assert.strictEqual(s.undo, null); assert.strictEqual(s.rounds, 0);
  assert.strictEqual(s.configured, true); assert.deepStrictEqual(s.customNames, [true, false]);
});
test("legacy state with missing names/short scores is repaired", () => {
  const store = { [KEY]: JSON.stringify({ teamCount: 3, scores: [2] }) };
  const s = boot(store).core.getState();
  assert.deepStrictEqual(s.scores, [2, 0, 0]); assert.deepStrictEqual(s.names, ["Team 1", "Team 2", "Team 3"]);
});
test("corrupted localStorage (garbage / wrong types / arrays) falls back to defaults", () => {
  const bad = ["{not json", "null", "42", "\"x\"", "[]", "{}", JSON.stringify({ teamCount: "2", scores: [1] }), JSON.stringify({ teamCount: 2, scores: "no" })];
  bad.forEach((raw) => {
    const s = boot({ [KEY]: raw }).core.getState();
    assert.deepStrictEqual(s.scores, [0, 0], raw); assert.strictEqual(s.teamCount, 2);
  });
});
test("hostile field values are clamped (NaN, negatives, huge, bad target, bad undo)", () => {
  const raw = { teamCount: 99, scores: [-5, "x", 1e12, null, 2.7], names: [7, "  ", "ok"], target: 999, rounds: -3, undo: { idx: 50, prev: 1, next: 2 }, configured: "yes" };
  const s = boot({ [KEY]: JSON.stringify(raw) }).core.getState();
  assert.strictEqual(s.teamCount, 12); assert.strictEqual(s.scores.length, 12);
  assert.deepStrictEqual(s.scores.slice(0, 5), [0, 0, 9999, 0, 2]);
  assert.strictEqual(s.target, 0); assert.strictEqual(s.rounds, 0); assert.strictEqual(s.undo, null);
  assert.strictEqual(s.configured, false); assert.strictEqual(s.names[2], "ok"); assert.strictEqual(s.names[0], "Team 1");
});
test("localStorage denied: everything still works in memory", () => {
  const { core } = boot({}, { denied: true });
  core.changeScore(0, 1); core.setTarget(5); assert.ok(core.undoLast());
  assert.ok(core.requestRematch(yes));
});
test("team count shrink drops an undo that points at a removed team", () => {
  const store = {}; const { core } = boot(store);
  core.setTeamCount(3); core.startScoring(); core.changeScore(2, 1);
  core.setTeamCount(2); core.startScoring();
  assert.strictEqual(core.getState().undo, null); assert.strictEqual(core.getState().scores.length, 2);
});
test("score ceiling 9999: no mutation, no undo entry", () => {
  const store = { [KEY]: JSON.stringify({ teamCount: 2, scores: [9999, 0], configured: true }) };
  const { core } = boot(store);
  assert.strictEqual(core.changeScore(0, 1), false); assert.strictEqual(core.getState().undo, null);
});
test("analytics: team_point only on +, score_undo on undo; params carry no personal data", () => {
  const { core, events } = boot({});
  core.changeScore(0, 1, "bar"); core.changeScore(0, -1); core.changeScore(0, 1); core.undoLast();
  assert.deepStrictEqual(events.map((e) => e[0]), ["team_point", "team_point", "score_undo"]);
  events.forEach((e) => Object.values(e[1]).forEach((v) => assert.ok(typeof v === "number" || v === "bar" || v === "popup")));
});

// ---- static checks: markup, SW, i18n in all 15 locales ----
const NEW_KEYS = ["matchTargetLabel", "matchTargetNone", "matchTargetN", "matchN", "undoBtn", "undoAria", "winnerOne", "winnerTie", "rematchBtn", "rematchConfirm"];
test("i18n: all changed keys present and placeholder-correct in all 15 locales", () => {
  const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(read("i18n.js"), ctx);
  const codes = ctx.window.LANGS.map((l) => l.code);
  assert.strictEqual(codes.length, 15);
  const need = { matchTargetN: "{n}", matchN: "{n}", undoAria: "{name}", winnerOne: "{name}", winnerTie: "{names}" };
  codes.forEach((c) => {
    const d = ctx.window.I18N[c];
    NEW_KEYS.forEach((k) => {
      assert.ok(typeof d[k] === "string" && d[k].trim(), c + "." + k);
      if (need[k]) assert.ok(d[k].indexOf(need[k]) !== -1, c + "." + k + " lacks " + need[k]);
    });
    assert.ok(d.undoAria.indexOf("{delta}") !== -1, c + ".undoAria lacks {delta}");
    assert.ok(d.resetConfirm, c + ".resetConfirm");
  });
});
test("markup: strip, undo, rematch, target select exist as real controls", () => {
  const h = read("index.html");
  ["matchStrip", "matchStatusText", "matchFill", "undoBtn", "rematchBtn", "matchTargetSelect", "scoreUndoBtn", "scoreRematchBtn", "teamBar"].forEach((id) => assert.ok(h.indexOf('id="' + id + '"') !== -1, id));
  assert.ok(/<button[^>]*id="undoBtn"/.test(h) && /<button[^>]*id="rematchBtn"/.test(h));
  assert.ok(/<label[^>]*for="matchTargetSelect"/.test(h));
});
test("css: match buttons >= 44px, focus-visible, wrapping, no tiny fonts", () => {
  const c = read("style.css");
  const blk = c.slice(c.indexOf("MZ-104: match strip"));
  assert.ok(/\.match-btn \{[^}]*min-inline-size: 44px[^}]*min-block-size: 44px/s.test(blk));
  assert.ok(/focus-visible/.test(blk)); assert.ok(/flex-wrap: wrap/.test(blk));
  assert.ok(!/font-size:\s*(?:[0-9]|10)px/.test(blk), "no tiny fonts");
});
test("service worker cache bumped to >= v37 and score.js still in shell", () => {
  const sw = read("service-worker.js");
  assert.ok(Number((/muzika-app-v(\d+)/.exec(sw) || [0, 0])[1]) >= 37, "SW cache version >= v37"); assert.ok(sw.indexOf('"/score.js"') !== -1);
});
test("score.js makes no network calls", () => {
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(read("score.js")));
});

console.log((failed ? "FAILED " : "ALL PASSED ") + passed + "/" + (passed + failed));
process.exit(failed ? 1 : 0);
