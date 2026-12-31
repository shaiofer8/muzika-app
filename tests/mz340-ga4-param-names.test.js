// MZ-340 (SPEC-ga4-param-names): no event parameter reaches GA4 under a name that GA4 reads as a traffic source.
// GA4 treats event parameters called source / medium / campaign / term / content as manual campaign tags, so a
// team_point with source "bar" turned the visit into a "bar" visit. Call sites keep the short names; analytics.js
// renames them on the way out: source -> origin, medium -> link_medium.
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var assert = require("assert");
var ROOT = path.join(__dirname, "..");
function read(f) { return fs.readFileSync(path.join(ROOT, f), "utf8"); }

var results = [];
function test(name, fn) { try { fn(); results.push(["ok", name]); } catch (e) { results.push(["FAIL", name, e]); } }

function loadAnalytics() {
  var sent = [], store = {};
  var win = {
    location: { search: "" }, addEventListener: function () {}, navigator: {},
    localStorage: { getItem: function (k) { return store[k] || null; }, setItem: function (k, v) { store[k] = v; }, removeItem: function () {} },
    MuzikaMarket: { get: function () { return "he-IL"; } }, MuzikaLang: { get: function () { return "he"; } }
  };
  win.window = win;
  var doc = { head: { appendChild: function () {} }, createElement: function () { return {}; }, addEventListener: function () {}, visibilityState: "visible" };
  var ctx = vm.createContext({ window: win, document: doc, Date: Date, Math: Math, JSON: JSON, Promise: Promise, setTimeout: function () {}, clearTimeout: function () {}, console: console });
  vm.runInContext(read("analytics.js"), ctx, { filename: "analytics.js" });
  win.gtag = function (kind, name, params) { if (kind === "event") sent.push({ name: name, params: params }); };
  return { A: win.MuzikaAnalytics, sent: sent };
}

test("no allowlisted event parameter, once on the wire, is a GA4 traffic-source name", function () {
  var A = loadAnalytics().A, reserved = A.reservedParams(), names = A.paramNames();
  ["source", "medium", "campaign", "term", "content"].forEach(function (r) { assert.ok(reserved.indexOf(r) !== -1, r); });
  Object.keys(names).forEach(function (ev) {
    var probe = {}; names[ev].forEach(function (k) { probe[k] = 1; });
    Object.keys(A.toWire(probe)).forEach(function (k) { assert.ok(reserved.indexOf(k) === -1, ev + "." + k + " would reach GA4 as a traffic-source parameter"); });
  });
});
test("team_point from the score bar goes out as origin=bar, never source", function () {
  var E = loadAnalytics();
  assert.ok(E.A.track("team_point", { source: "bar", teams: 2 }));
  var p = E.sent.filter(function (e) { return e.name === "team_point"; })[0].params;
  assert.strictEqual(p.origin, "bar");
  assert.ok(!("source" in p));
  assert.strictEqual(p.teams, 2);
  assert.strictEqual(p.tv, 3);
});
test("share events: origin; link events: link_medium; sanitize() still speaks the short names", function () {
  var E = loadAnalytics();
  E.A.track("share_clicked", { source: "challenge", kind: "challenge" });
  E.A.track("challenge_link_opened", { same_setup: "yes", has_app: true, medium: "card" });
  E.A.track("install_attributed", { medium: "qr", has_challenge: true });
  E.A.track("challenge_match_completed", { role: "recipient", medium: "card", score: 7 });
  var by = {}; E.sent.forEach(function (e) { by[e.name] = e.params; });
  assert.strictEqual(by.share_clicked.origin, "challenge");
  assert.strictEqual(by.challenge_link_opened.link_medium, "card");
  assert.strictEqual(by.install_attributed.link_medium, "qr");
  assert.strictEqual(by.challenge_match_completed.link_medium, "card");
  E.sent.forEach(function (e) { assert.ok(!("source" in e.params) && !("medium" in e.params), e.name); });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(E.A.sanitize("share_clicked", { source: "score" }))), { source: "score" });
});
test("handoff (worker telemetry) uses the same renaming", function () {
  var src = read("analytics.js");
  assert.ok(/var clean = sanitize\(name, params\);\s*if \(clean === null\) return false;[^]*?clean = toWire\(clean\);/.test(src), "send()");
  assert.ok(/if \(clean === null\) \{ resolve\(false\); return; \}\s*clean = toWire\(clean\);/.test(src), "handoff()");
});
test("share links still carry utm_source=share in the address GA4 reads", function () {
  var share = read("share.js"), idx = read("index.html");
  assert.ok(/searchParams\.set\("utm_source", "share"\)/.test(share));
  assert.ok(/p\.set\("utm_source", "share"\); p\.set\("utm_medium", "card"\);/.test(idx), "short card link expands with utm before analytics.js loads");
  assert.ok(idx.indexOf('id="mz-short-link"') < idx.indexOf('src="analytics.js"'));
});

var bad = results.filter(function (r) { return r[0] !== "ok"; });
results.forEach(function (r) { console.log((r[0] === "ok" ? "ok: " : "FAIL: ") + r[1] + (r[2] ? "\n   " + (r[2].message || r[2]) : "")); });
console.log("MZ-340: " + (results.length - bad.length) + " passed, " + bad.length + " failed");
if (bad.length) process.exitCode = 1;
