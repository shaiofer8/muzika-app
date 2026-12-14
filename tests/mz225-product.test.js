// MZ-225 - integrated product acceptance: the real app in an installed Chromium-family browser.
// Network is blocked (only the loopback fixture server is reachable); the music provider is a local fixture
// (YouTube iframe events are injected as MessageEvents from the real iframe's window; no provider is contacted).
//
//   node tests/mz225-product.test.js            static contracts + blocked-browser regression + full browser acceptance
//   node tests/mz225-product.test.js --no-browser   static only (reported NOT RUN for the browser part, exit code 3: not a pass)
//
// Exit codes: 0 = everything ran and passed; 1 = a failure / incomplete matrix; 2 = browser blocked/unavailable (NOT a pass); 3 = browser part skipped.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), cp = require("child_process"), os = require("os"), http = require("http"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log("ok   - " + name); } catch (e) { fail++; console.log("FAIL - " + name + "\n       " + (e && e.message)); } }

// ------------------------------------------------------------------ static contracts
const HTML = read("index.html"), SW = read("service-worker.js"), SCORE = read("score.js"), APP = read("app.js");
const MODULES = ["gameModes.js", "gameModesAdapter.js", "eventPacks.js", "sessionStore.js", "gameFinale.js"];
t("01 every integrated module is loaded by index.html before score.js, and its stylesheet is linked", () => {
  const order = (HTML.match(/<script src="([^"]+)"/g) || []).map((x) => /"([^"]+)"/.exec(x)[1]);
  MODULES.forEach((m) => { assert.ok(order.indexOf(m) >= 0, m + " not loaded"); assert.ok(order.indexOf(m) < order.indexOf("score.js"), m + " must load before score.js"); });
  assert.ok(/href="gameFinale\.css"/.test(HTML));
});
t("02 one cache generation (>= v40) precaches all new JS/CSS, no stale generation string anywhere", () => {
  const v = SW.match(/muzika-app-v\d+/g); assert.strictEqual(v.length, 1, "one generation string: " + v); assert.ok(Number(v[0].slice("muzika-app-v".length)) >= 40, v[0]);
  const shell = (/APP_SHELL = \[([\s\S]*?)\]/.exec(SW)[1].match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1));
  MODULES.concat(["gameFinale.css"]).forEach((m) => assert.ok(shell.indexOf("/" + m) >= 0, m + " not precached"));
  (HTML.match(/<script src="([^"]+)"/g) || []).map((x) => /"([^"]+)"/.exec(x)[1]).concat(["style.css", "gameFinale.css"]).forEach((f) => assert.ok(shell.indexOf("/" + f) >= 0, f + " not precached"));
  shell.filter((f) => f !== "/").forEach((f) => assert.ok(fs.existsSync(path.join(ROOT, f)), f + " missing"));
});
t("03 team capacity is one number everywhere (12): score, rules engine, session store, finale; nothing truncates silently", () => {
  assert.ok(/MAX_TEAMS = 12/.test(SCORE));
  const w = {}; vm.runInContext(read("sessionStore.js"), vm.createContext({ self: w, module: undefined, window: w }));
  const SS = w.MuzikaSessionStore; assert.strictEqual(SS.LIMITS.maxTeams, 12); assert.strictEqual(SS.LIMITS.maxGroups, 12);
  const G = require("../gameModes.js"); assert.strictEqual(G.create({ teams: 12 }).scores.length, 12); assert.throws(() => G.create({ teams: 13 }));
  const F = require("../gameFinale.js"); assert.ok(F.normalizeSummary({ id: "x", completed: true, groups: new Array(12).fill({ name: "a", score: 1 }) }).ok);
  [1, 2, 6, 8, 12].forEach((n) => {
    const mem = {}; const st = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
    const s = SS.create({ storage: st, now: () => 1000 }); const groups = []; for (let i = 0; i < n; i++) groups.push({ name: null, custom: false });
    assert.ok(s.startNew({ groups }).ok); const r = s.load(); assert.strictEqual(r.session.scores.length, n); assert.ok(r.session.scores.every((x) => x === 0)); assert.strictEqual(r.session.config.groups.length, n);
  });
  const mem2 = {}; const s2 = SS.create({ storage: { getItem: (k) => (k in mem2 ? mem2[k] : null), setItem: (k, v) => { mem2[k] = String(v); }, removeItem: (k) => { delete mem2[k]; } }, now: () => 1 });
  assert.strictEqual(s2.startNew({ groups: new Array(13).fill({}) }).reason, "too_many_groups");
});
t("04 all 15 locales carry every new key (translated, placeholders kept)", () => {
  const w = {}; vm.runInContext(read("i18n.js"), vm.createContext({ window: w }));
  const KEYS = ["modeLabel", "modeClassic", "modeArtist", "modeYear", "modeDecade", "modeTimed", "modeTournament", "modeUnavailable", "packLabel", "packNone", "packInsufficient", "timerOption", "resumeTitle", "resumeBtn", "resumeNew", "endGameBtn", "endGameConfirm", "modeWaitPlay", "modeOnePoint", "sessionSaveFail", "teamsAtLimit"];
  const codes = w.LANGS.map((l) => l.code); assert.strictEqual(codes.length, 15); const same = [];
  codes.forEach((c) => KEYS.forEach((k) => { const v = w.I18N[c][k]; assert.ok(v && v.trim(), c + "." + k); if (c !== "en" && v === w.I18N.en[k]) same.push(c + "." + k); if (/\{n\}/.test(w.I18N.en[k])) assert.ok(v.indexOf("{n}") >= 0, c + "." + k); }));
  assert.deepStrictEqual(same, []);
});
t("05 classic default needs no setup: the markup keeps the two-team bar and no mandatory step", () => {
  assert.ok(/id="teamBar"/.test(HTML)); assert.ok(/team-bar--2/.test(HTML));
  assert.ok(/mode:\s*"classic"/.test(SCORE)); assert.ok(/if \(live\) return liveChange/.test(SCORE));
});
t("06 provider emits buffering/resumed only through the guarded state machine", () => { const m = read("musicProvider.js"); assert.ok(/muzika:buffering/.test(m) && /muzika:resumed/.test(m)); });
t("07 no network/storage primitives were added to the pure modules", () => { MODULES.forEach((m) => { const src = read(m); assert.ok(!/\bfetch\s*\(|XMLHttpRequest|sendBeacon|child_process/.test(src), m); }); });

// ------------------------------------------------------------------ blocked-browser regression (deterministic)
t("08 mz201 --browser exits NON-ZERO (2) and says BLOCKED when no browser is available (never exit 0)", () => {
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, "mz201-integration.test.js"), "--browser"], { env: Object.assign({}, process.env, { MUZIKA_NO_BROWSER: "1" }), encoding: "utf8", timeout: 120000 });
  assert.strictEqual(r.status, 2, "exit code was " + r.status + "\n" + (r.stdout || "").slice(-400));
  assert.ok(/BROWSER ACCEPTANCE: BLOCKED/.test(r.stdout));
  assert.ok(!/BROWSER ACCEPTANCE: PASSED/.test(r.stdout));
});

const TIMED_TEAM2_SCORE = "(function(){var s=document.querySelectorAll('.team-chip-score');return s.length===2&&s[0].textContent==='0'&&s[1].textContent==='1'})()";
t("09 timed score assertion distinguishes correct, wrong-team and missing points", () => {
  function check(scores) {
    return vm.runInNewContext(TIMED_TEAM2_SCORE, {
      document: { querySelectorAll: () => scores.map(textContent => ({textContent})) }
    });
  }
  assert.strictEqual(check(["0", "1"]), true);
  [["0", "0"], ["1", "0"], ["1", "1"], ["0", "2"], ["0"], [], ["0", "1", "0"]].forEach(scores => {
    assert.strictEqual(check(scores), false, JSON.stringify(scores));
  });
});

t("10 final score persistence: winning point, failed final save, opt-out and non-classic mode", () => {
  const SS = require("../sessionStore.js");
  function cut(a, b) {
    const i = SCORE.indexOf(a), j = SCORE.indexOf(b, i + a.length);
    assert.ok(i >= 0 && j > i, a);
    return SCORE.slice(i, j);
  }
  // Real score lifecycle and session store; fake only UI, clock and Storage.
  const source = [
    cut("  function saveState() {", "  var state ="),
    cut("  function maxScore() {", "  function progress()"),
    cut("  function changeScore(idx, delta, source) {", "  // Reverts only"),
    cut("  function persist(", "  function checkResume()"),
    cut("  function onMatchComplete() {", "  // ---- integration: opt-in")
  ].join("\n");
  function run(opt, failAtWin, liveMode, n=2, winner=0) {
    const ctx = vm.createContext({ SS, opt, failAtWin, liveMode, n, winner });
    return JSON.parse(vm.runInContext(`
      const data = new Map(), storage = {
        getItem: k => data.has(k) ? data.get(k) : null,
        setItem: (k,v) => {
          if (failAtWin && k === SS.KEYS.active && state.scores[winner] === 5) {
            const e = new Error("quota"); e.name = "QuotaExceededError"; throw e;
          }
          data.set(k, String(v));
        },
        removeItem: k => data.delete(k)
      };
      const localStorage = storage, STORAGE_KEY = "legacy", MAX_SCORE = 9999;
      const state = { configured:false, matchDone:false, teamCount:n, scores:Array(n).fill(0),
        names:Array.from({length:n},(_,i)=>"Team "+i), customNames:Array(n).fill(true), target:5, rounds:0, undo:null };
      let tick = 1000;
      const sessionStore = SS.create({storage, now:() => ++tick});
      const live = liveMode ? {view:{opened:4}} : null;
      const modeCfg = {mode:liveMode ? "artist" : "classic", seconds:60, pack:""};
      const pendingResume = null, mEls = {status:{hidden:true,textContent:""}};
      const hooks = {change(){}}, track = () => {}, uiLang = () => "en", t = x => x;
      const say = msg => {mEls.status.hidden = !msg; mEls.status.textContent = msg;};
      let finale = null;
      const showFinale = () => {finale = state.scores.slice();}, renderHistory = () => {};
      ${source}
      if (opt && !sessionStore.setHistoryOptIn(true).ok) throw Error("opt-in failed");
      if (liveMode) {
        state.configured = true; state.scores = [4,0]; saveState();
        state.scores = [5,0]; onMatchComplete();
      } else {
        if (winner !== 0) for (let i=0;i<2;i++) changeScore(0,1,"test");
        for (let i=0;i<5;i++) changeScore(winner,1,"test");
      }
      JSON.stringify({finale, history:sessionStore.listHistory(), active:sessionStore.load(),
        warning:mEls.status.textContent});
    `, ctx));
  }
  const ok = run(true,false,false);
  assert.deepStrictEqual(ok.history[0].scores,[5,0]);
  assert.strictEqual(ok.active.status,"none");
  assert.deepStrictEqual(ok.finale,[5,0]);
  const failed = run(true,true,false);
  assert.deepStrictEqual(failed.history,[]);
  assert.deepStrictEqual(failed.active.session.scores,[4,0]);
  assert.strictEqual(failed.warning,"sessionSaveFail");
  assert.deepStrictEqual(failed.finale,[5,0]);
  const off = run(false,false,false);
  assert.deepStrictEqual(off.history,[]);
  assert.strictEqual(off.active.status,"none");
  const live = run(true,false,true);
  assert.deepStrictEqual(live.history[0].scores,[5,0]);
  assert.strictEqual(live.history[0].mode,"artist");
  for (const n of [1,2,6,8,12]) {
    const winner = n - 1, expected = Array(n).fill(0);
    if (winner !== 0) expected[0] = 2;
    expected[winner] = 5;
    const previous = expected.slice();
    previous[winner] = 4;
    for (const [opt, failAtWin] of [[true,false],[false,false],[true,true]]) {
      const result = run(opt,failAtWin,false,n,winner);
      assert.deepStrictEqual(result.finale,expected);
      if (failAtWin) {
        assert.deepStrictEqual(result.history,[]);
        assert.deepStrictEqual(result.active.session.scores,previous);
        assert.strictEqual(result.warning,"sessionSaveFail");
      } else {
        assert.strictEqual(result.active.status,"none");
        assert.strictEqual(result.history.length,opt ? 1 : 0);
        if (opt) {
          assert.deepStrictEqual(result.history[0].scores,expected);
          assert.strictEqual(result.history[0].teamCount,n);
        }
      }
    }
  }
});

t("11 MZ-227 negative control: the Arabic provider fixture validator accepts the fixture and rejects malformed provider data", () => {
  const good = arabicFixtureSongs().map((x) => Object.assign({}, x)); // (validateSongs is defined below as a hoisted function)
  assert.strictEqual(validateSongs(good), true);
  assert.strictEqual(validateSongs(malformedArabicSongs()), false);
  [null, {}, [], [null], good.slice(0, 5), good.map((x, i) => i ? x : Object.assign({}, x, { youtubeId: "bad" })), good.map((x, i) => i ? x : Object.assign({}, x, { title: " " })), good.map((x, i) => i ? x : Object.assign({}, x, { youtubeId: good[1].youtubeId }))].forEach((bad, i) => assert.strictEqual(validateSongs(bad), false, "malformed case " + i));
  assert.ok(good.every((x) => /[\u0600-\u06FF]/.test(x.title)), "fixture titles are Arabic script");
});
t("12 MZ-227 negative control: with no browser the Arabic acceptance reports BLOCKED and exits 2 (never 0)", () => {
  if (process.env.MZ227_CHILD === "1") return;
  const r = cp.spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { MUZIKA_NO_BROWSER: "1", MZ227_CHILD: "1" }), encoding: "utf8", timeout: 120000 });
  assert.strictEqual(r.status, 2, "exit " + r.status + (r.stdout || "").slice(-300));
  assert.ok(/BROWSER ACCEPTANCE: BLOCKED/.test(r.stdout) && !/BROWSER ACCEPTANCE: PASSED/.test(r.stdout));
});

console.log("\nSTATIC CASES: " + pass + " passed, " + fail + " failed");

// ------------------------------------------------------------------ fixture catalogue (local provider fixture)
function fixtureSongs() {
  const out = [];
  for (let i = 0; i < 36; i++) out.push({ title: "Fixture Song " + i, artist: "Fixture Artist " + (i % 12), year: 1970 + i, yearVerified: i < 30, youtubeId: "fx" + String(i).padStart(9, "0") });
  return out;
}
// MZ-227: synthetic Arabic provider fixture (harness only, no catalog files) + a validator that must reject malformed provider data.
function arabicFixtureSongs() {
  const out = [];
  for (let i = 0; i < 36; i++) out.push({ title: "أغنية تجريبية " + i, artist: "فنان تجريبي " + (i % 12), year: 1970 + i, yearVerified: i < 30, youtubeId: "ar" + String(i).padStart(9, "0") });
  return out;
}
function malformedArabicSongs() { return [{ title: 5, artist: {}, youtubeId: 7 }, { title: "بلا معرف", artist: "فنان" }, { title: "", artist: "", youtubeId: "short" }]; }
function validateSongs(list) {
  if (!Array.isArray(list) || list.length < 12) return false;
  const ids = new Set();
  return list.every((s) => s && typeof s === "object" && typeof s.title === "string" && s.title.trim() && typeof s.artist === "string" && s.artist.trim() && typeof s.youtubeId === "string" && /^[A-Za-z0-9_-]{11}$/.test(s.youtubeId) && !ids.has(s.youtubeId) && ids.add(s.youtubeId));
}
const FIXTURE_JS = (code) => "window.SONGS_BY_LANG=window.SONGS_BY_LANG||{};window.SONGS_BY_LANG." + code + "=" + JSON.stringify(fixtureSongs()) + ";";

function findBrowser() {
  if (process.env.MUZIKA_NO_BROWSER === "1") return null;
  return [process.env.MUZIKA_BROWSER, "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean).find((f) => { try { return fs.existsSync(f); } catch (e) { return false; } }) || null;
}

async function browser() {
  const exe = findBrowser();
  if (!exe || typeof WebSocket !== "function") { console.log("BROWSER ACCEPTANCE: BLOCKED (no installed Chromium-based browser or no global WebSocket) - not a pass"); return { blocked: true }; }
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
  let arMode = "good";
  const srv = await new Promise((res) => {
    const s = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
      if (p === "/__blank") { rsp.writeHead(200, { "content-type": "text/html" }); return rsp.end("<!doctype html><title>blank</title>"); }
      const m = /^\/songs\/([a-z]{2})\.js$/.exec(p);
      if (m && m[1] === "ar") { const list = arMode === "malformed" ? malformedArabicSongs() : arabicFixtureSongs(); if (arMode !== "malformed" && !validateSongs(list)) { rsp.writeHead(500); return rsp.end(); } rsp.writeHead(200, { "content-type": MIME[".js"], "cache-control": "no-store" }); return rsp.end("window.SONGS_BY_LANG=window.SONGS_BY_LANG||{};window.SONGS_BY_LANG.ar=" + JSON.stringify(list) + ";"); }
      if (m && (m[1] === "he" || m[1] === "en")) { rsp.writeHead(200, { "content-type": MIME[".js"], "cache-control": "no-store" }); return rsp.end(FIXTURE_JS(m[1])); }
      const f = path.join(ROOT, p);
      if (f.indexOf(ROOT) !== 0 || /^\/(songs|tools|docs|_bmad)/.test(p)) { rsp.writeHead(404); return rsp.end(); }
      fs.readFile(f, (err, buf) => { if (err) { rsp.writeHead(404); return rsp.end(); } rsp.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); rsp.end(buf); });
    }).listen(0, "127.0.0.1", () => res(s));
  });
  const port = srv.address().port;
  const dbg = 9800 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mz225-prof-"));
  const proc = cp.spawn(exe, ["--headless=new", "--remote-debugging-port=" + dbg, "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-extensions",
    "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: "ignore" });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let target = null;
  for (let i = 0; i < 100 && !target; i++) { try { const list = await (await fetch("http://127.0.0.1:" + dbg + "/json/list")).json(); target = list.find((x) => x.type === "page"); } catch (e) { /* not up yet */ } if (!target) await sleep(200); }
  if (!target) { proc.kill(); srv.close(); console.log("BROWSER ACCEPTANCE: BLOCKED (browser did not expose a debugging endpoint) - not a pass"); return { blocked: true }; }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(); const handlers = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } else if (d.method && handlers[d.method]) handlers[d.method].forEach((f) => f(d.params)); };
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const on = (n, f) => { (handlers[n] = handlers[n] || []).push(f); };
  const consoleErrors = [], blockedExternal = new Set();
  on("Runtime.exceptionThrown", (p) => consoleErrors.push("exception: " + ((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text)));
  on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") consoleErrors.push("console.error: " + p.args.map((a) => a.value || a.description).join(" ")); });
  on("Fetch.requestPaused", (p) => {
    const u = p.request.url;
    if (u.startsWith("http://127.0.0.1:" + port + "/") || /^(data|about|blob):/.test(u)) send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {});
    else { blockedExternal.add(u.replace(/[?#].*$/, "")); send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(() => {}); }
  });
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Network.setBypassServiceWorker", { bypass: true });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  const evalIn = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); return r.result.value; };
  const waitFor = async (expr, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 4000)) { try { if (await evalIn(expr)) return true; } catch (e) { /* navigating */ } await sleep(40); } return false; };
  async function open(store, width, opts) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: true });
    if (!(opts && opts.keepStorage)) {
      await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/__blank" }); await waitFor("document.title==='blank'");
      await evalIn("localStorage.clear();" + Object.keys(store).map((k) => "localStorage.setItem(" + JSON.stringify(k) + "," + JSON.stringify(store[k]) + ");").join("") + "1");
    }
    await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/index.html" });
    await waitFor("document.readyState==='complete'");
    await evalIn("navigator.share=undefined;try{Object.defineProperty(navigator,'clipboard',{value:{writeText:()=>Promise.reject(new Error('denied'))},configurable:true})}catch(e){};1");
    await evalIn(HELPERS);
  }
  const HELPERS = `window.__yt=function(event,info){var f=document.querySelector('#videoFrame iframe');if(!f)return false;window.dispatchEvent(new MessageEvent('message',{origin:'https://www.youtube.com',source:f.contentWindow,data:JSON.stringify({event:event,info:info})}));return true};
    window.__click=function(sel,i){var e=document.querySelectorAll(sel)[i||0];if(!e)return false;e.click();return true};
    window.__set=function(sel,v){var e=document.querySelector(sel);if(!e)return false;e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}));return e.value===String(v)};
    window.__txt=function(sel){var e=document.querySelector(sel);return e?e.textContent:null};
    window.__vis=function(sel){var e=document.querySelector(sel);if(!e)return false;for(var p=e;p&&p.nodeType===1;p=p.parentElement){if(p.hidden||getComputedStyle(p).display==='none')return false}return true};
    window.__measure=function(){var vw=window.innerWidth,o={vw:vw,overflowX:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-vw,dupIds:[],small:[],clipped:[]};
      var seen={};document.querySelectorAll('[id]').forEach(function(e){if(seen[e.id])o.dupIds.push(e.id);seen[e.id]=1});
      function vis(e){var r=e.getBoundingClientRect();if(!r.width||!r.height)return null;for(var p=e;p&&p.nodeType===1;p=p.parentElement){var cs=getComputedStyle(p);if(cs.display==='none'||cs.visibility==='hidden'||p.hidden)return null}return r}
      var need=['#primaryBtn','#retryBtn','.team-chip-plus','.team-bar-more','.match-btn','#gameModeSelect','#eventPackSelect','#timerSelect','#endGameBtn','#resumeYesBtn','#resumeNewBtn','.mzf-btn','.stepper-btn','.score-btn','.modal-close','#startScoringBtn','#scoreOpenBtn','#matchTargetSelect'];
      need.forEach(function(sel){document.querySelectorAll(sel).forEach(function(e){var r=vis(e);if(r&&(r.height<43.5||r.width<43.5))o.small.push(sel+':'+Math.round(r.width)+'x'+Math.round(r.height))})});
      document.querySelectorAll('button,a[href],select,input,textarea').forEach(function(e){var r=vis(e);if(!r)return;if(r.left<-0.5||r.right>vw+0.5)o.clipped.push((e.id||e.className)+' outside viewport')});
      return o};1`;
  let bad = 0, checks = 0; const failures = [], measurements = [];
  const expect = (cond, msg) => { checks++; if (!cond) { bad++; failures.push(msg); } };
  const stored = () => evalIn("(function(){var r=localStorage.getItem('muzika-session-v1');if(!r)return null;var o=JSON.parse(r);return JSON.parse(o.p)})()");
  const I = (l, k) => evalIn("I18N[" + JSON.stringify(l) + "][" + JSON.stringify(k) + "]");
  async function layout(label) {
    const m = await evalIn("window.__measure()");
    measurements.push({ label, vw: m.vw, overflowX: m.overflowX, small: m.small.length, clipped: m.clipped.length });
    expect(m.overflowX <= 0, label + ": page overflow " + m.overflowX + "px");
    expect(m.dupIds.length === 0, label + ": duplicate ids " + m.dupIds);
    expect(m.small.length === 0, label + ": small targets " + m.small.join(","));
    expect(m.clipped.length === 0, label + ": clipped " + m.clipped.slice(0, 3).join(" | "));
  }
  const BASE = (l) => ({ "muzika-howto-v2": "1", "muzika-lang-v3": l });
  const nextSong = async () => { await sleep(560); await evalIn("__click('#primaryBtn')"); await sleep(120); };

  const WIDTHS = [320, 360, 412], LANGS = ["he", "en"];
  const t0 = Date.now(); let loads = 0;
  try {
    for (const w of (process.env.MZ225_ONLY_H === "1" || process.env.MZ227_ONLY_I === "1" ? [] : WIDTHS)) for (const l of LANGS) { // MZ225_ONLY_H=1: debug aid, runs only section H
      const L = w + "px/" + l; const RTL = l === "he";
      // ---- A. classic, zero setup: two teams, score, undo, share, target -> finale -> replay
      consoleErrors.length = 0; loads++;
      await open(BASE(l), w);
      expect(await evalIn("document.documentElement.dir===" + JSON.stringify(RTL ? "rtl" : "ltr")), L + " A: dir attribute");
      expect(await waitFor("!!document.querySelector('#videoFrame iframe')&&__txt('#songTitle').length>1&&__txt('#songTitle')!=='—'"), L + " A: first song starts with zero taps");
      expect(await evalIn("document.querySelectorAll('.team-chip').length===2&&!__vis('#scoreSetup')"), L + " A: two-team bar present, no setup step");
      const title1 = await evalIn("__txt('#songTitle')");
      await sleep(200); await evalIn("__yt('onStateChange',1)");
      expect(await waitFor("MuzikaApp.getPlayState()==='playing'", 2000), L + " A: playing");
      await evalIn("__click('.team-chip-plus',0);__click('.team-chip-plus',0)");
      expect(await evalIn("__txt('.team-chip-score')==='2'"), L + " A: two points");
      await evalIn("__click('#undoBtn')");
      expect(await evalIn("__txt('.team-chip-score')==='1'"), L + " A: undo reverts only the latest point");
      await nextSong();
      expect(await evalIn("__txt('#songTitle')!==" + JSON.stringify(title1)), L + " A: next song differs (no immediate repeat)");
      await layout(L + " A playing");
      await evalIn("__click('#scoreOpenBtn')");
      expect(await waitFor("!document.getElementById('scoreOverlay').hidden"), L + " A: score dialog opens");
      await evalIn("__click('#shareScoreBtn')");
      expect(await waitFor("__vis('#scoreShareFallback')", 2500), L + " A: share with no native share/clipboard shows the manual panel (honest)");
      await layout(L + " A share fallback");
      await evalIn("__click('#scoreCloseBtn')");
      await evalIn("__set('#matchTargetSelect','5')");
      await evalIn("__click('#scoreOpenBtn')"); await sleep(100);
      await evalIn("__set('#matchTargetSelect','5');__click('#scoreCloseBtn')");
      expect(await evalIn("MuzikaSessionStore.create({storage:localStorage,now:Date.now}).setHistoryOptIn(true).ok===true"), L + " A: history opt-in for final score");
      await evalIn("for(var i=0;i<4;i++)__click('.team-chip-plus',0)");
      expect(await waitFor("__vis('#scoreFinale .mzf-root')", 2500), L + " A: finale shown when the target is reached");
      expect(await evalIn("(function(){var h=MuzikaSessionStore.create({storage:localStorage,now:Date.now}).listHistory();return h.length===1&&h[0].scores.join(',')==='5,0'})()"), L + " A: history includes the winning point exactly once");
      expect(await evalIn("document.getElementById('scoreFinale').contains(document.activeElement)"), L + " A: focus moved into the finale");
      await layout(L + " A finale");
      await evalIn("__click('#scoreFinale .mzf-btn-primary')");
      expect(await waitFor("!__vis('#scoreFinale .mzf-root')&&__vis('#scoreboard')", 2000), L + " A: replay returns to the scoreboard");
      expect(await evalIn("Array.prototype.every.call(document.querySelectorAll('.score-value'),function(e){return e.textContent==='0'})"), L + " A: replay zeroes the scores");
      await evalIn("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
      expect(await waitFor("document.getElementById('scoreOverlay').hidden", 1500), L + " A: Escape closes the dialog");
      expect(consoleErrors.length === 0, L + " A: console errors " + consoleErrors.slice(0, 2).join(" | "));
      // ---- A2 (MZ-226). locale switch + reload: the winning score stays in local history exactly once, and the first round is ready in the other locale
      { const l2 = l === "he" ? "en" : "he"; loads++;
        await evalIn("localStorage.setItem('muzika-lang-v3'," + JSON.stringify(l2) + ");1");
        await open(BASE(l2), w, { keepStorage: true });
        expect(await evalIn("document.documentElement.dir===" + JSON.stringify(l2 === "he" ? "rtl" : "ltr")), L + " A2: locale switched to " + l2);
        expect(await waitFor("!!document.querySelector('#videoFrame iframe')&&__txt('#songTitle').length>1&&__txt('#songTitle')!=='—'", 4000), L + " A2: first round ready after locale switch + reload");
        expect(await evalIn("(function(){var h=MuzikaSessionStore.create({storage:localStorage,now:Date.now}).listHistory();return h.length===1&&h[0].scores.join(',')==='5,0'})()"), L + " A2: winning score persisted exactly once across reload and locale switch");
        expect(await evalIn("document.querySelectorAll('.team-chip').length===2&&Array.prototype.every.call(document.querySelectorAll('.team-chip-score'),function(e){return e.textContent==='0'})"), L + " A2: fresh two-team game after reload"); }

      // ---- B. failed session write keeps the prior record (classic scoring is unaffected)
      loads++;
      await open(BASE(l), w);
      await waitFor("!!document.querySelector('#videoFrame iframe')"); await sleep(200);
      await evalIn("__click('.team-chip-plus',0)");
      expect(await waitFor("localStorage.getItem('muzika-session-v1')!==null", 1500), L + " B: session record written after the first point");
      const before = await evalIn("localStorage.getItem('muzika-session-v1')");
      await evalIn("window.__realSet=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(/muzika-session/.test(k)){var e=new Error('quota');e.name='QuotaExceededError';throw e}return window.__realSet.apply(this,arguments)};1");
      await evalIn("__click('.team-chip-plus',0)");
      expect(await evalIn("__txt('.team-chip-score')==='2'"), L + " B: play continues in memory when the write fails");
      expect(await waitFor("__vis('#modeStatus')&&__txt('#modeStatus')===I18N[" + JSON.stringify(l) + "].sessionSaveFail", 1500), L + " B: honest save-failed message");
      expect(await evalIn("localStorage.getItem('muzika-session-v1')===" + JSON.stringify(before)), L + " B: the previous record is byte-identical after the failed write");
      await layout(L + " B save failed");
      await evalIn("Storage.prototype.setItem=window.__realSet;__click('.team-chip-plus',0)");
      expect(await waitFor("(function(){var r=JSON.parse(localStorage.getItem('muzika-session-v1'));return JSON.parse(r.p).scores[0]===3})()", 1500), L + " B: saving recovers once storage works");
      expect(await evalIn("!__vis('#modeStatus')"), L + " B: failure message cleared after a successful save");

      // ---- C. timed mode: optional setup, scoring gate, buffering pauses the clock, no autoplay needed
      loads++;
      await open(BASE(l), w);
      await waitFor("!!document.querySelector('#videoFrame iframe')"); await sleep(200);
      await evalIn("__click('#scoreOpenBtn')");
      expect(await waitFor("__vis('#gameModeSelect')"), L + " C: mode selector in setup");
      expect(await evalIn("document.getElementById('gameModeSelect').value==='classic'"), L + " C: default mode is classic");
      await evalIn("__set('#gameModeSelect','timed')");
      expect(await evalIn("__vis('#timerSelect')&&document.getElementById('teamCountMinus').disabled"), L + " C: timer choice visible, 2 teams minimum for rules modes");
      await evalIn("__set('#timerSelect','30')");
      await layout(L + " C setup");
      await evalIn("__click('#startScoringBtn')");
      expect(await waitFor("MuzikaScore.getSessionInfo().live===true&&MuzikaSessionUi.view().phase==='round'"), L + " C: live timed match with the current song as round 1");
      expect(await evalIn("MuzikaSessionUi.view().remainingMs===30000"), L + " C: 30 second clock");
      await evalIn("__click('#scoreCloseBtn')");
      await evalIn("__click('.team-chip-plus',1)");
      expect(await evalIn("__txt('.team-chip-score')==='0'"), L + " C: no point before the song is playing");
      expect(await waitFor("__vis('#modeStatus')&&__txt('#modeStatus')===I18N[" + JSON.stringify(l) + "].modeWaitPlay", 1500), L + " C: honest explanation");
      const r0 = await evalIn("MuzikaSessionUi.view().remainingMs"); await sleep(1300);
      expect(await evalIn("MuzikaSessionUi.view().remainingMs")===r0, L + " C: clock does not run while the song has not started playing");
      await evalIn("__yt('onStateChange',1)");
      expect(await waitFor("MuzikaSessionUi.view().remainingMs<" + r0, 3000), L + " C: clock runs while playing");
      await evalIn("__click('.team-chip-plus',1)");
      expect(await evalIn(TIMED_TEAM2_SCORE), L + " C: exactly one point awarded to team 2 while playing");
      await evalIn("__click('.team-chip-plus',0)");
      expect(await waitFor("__txt('#modeStatus')===I18N[" + JSON.stringify(l) + "].modeOnePoint", 1500), L + " C: one point per round enforced");
      await evalIn("__yt('onStateChange',3)"); await sleep(700);
      const rb = await evalIn("MuzikaSessionUi.view().remainingMs"); await sleep(1300);
      expect(await evalIn("MuzikaSessionUi.view().remainingMs")===rb, L + " C: buffering stops the clock");
      await evalIn("__yt('onStateChange',1)");
      expect(await waitFor("MuzikaSessionUi.view().remainingMs<" + rb, 3000), L + " C: clock resumes after buffering");
      expect(await evalIn("(function(){var s=document.getElementById('matchStatusText').textContent;return /\\d:\\d\\d/.test(s)})()"), L + " C: remaining time visible");
      await layout(L + " C playing");
      // resume without autoplay
      const savedC = await stored();
      expect(savedC && savedC.config.mode === "timed" && savedC.scores.join() === "0,1", L + " C: record holds mode and scores " + JSON.stringify(savedC && savedC.scores));
      loads++;
      await send("Page.reload"); await waitFor("document.readyState==='complete'"); await evalIn(HELPERS);
      expect(await waitFor("__vis('#resumeBanner')", 4000), L + " C: resume offered after reload");
      await sleep(1200);
      expect(await evalIn("!document.querySelector('#videoFrame iframe')&&MuzikaApp.getPlayState()==='idle'"), L + " C: nothing plays while the resume choice is pending");
      await layout(L + " C resume banner");
      await evalIn("__click('#resumeYesBtn')");
      await sleep(900);
      expect(await evalIn("!__vis('#resumeBanner')&&!document.querySelector('#videoFrame iframe')"), L + " C: resuming does not start audio");
      expect(await evalIn("document.querySelectorAll('.team-chip-score')[1].textContent==='1'&&MuzikaScore.getSessionInfo().mode==='timed'"), L + " C: scores and mode restored");
      await evalIn("__click('#primaryBtn')");
      expect(await waitFor("!!document.querySelector('#videoFrame iframe')", 3000), L + " C: the next song starts only on the user's tap");

      // ---- D. artist mode + End game + finale + replay (ties/zero handled by the finale module)
      loads++;
      await open(BASE(l), w);
      await waitFor("!!document.querySelector('#videoFrame iframe')"); await sleep(200);
      await evalIn("__click('#scoreOpenBtn')");
      await evalIn("__set('#gameModeSelect','artist');__click('#startScoringBtn')");
      await waitFor("MuzikaSessionUi.view()&&MuzikaSessionUi.view().phase==='round'");
      await evalIn("__yt('onStateChange',1)");
      await evalIn("__click('.score-btn.plus',0)");
      expect(await evalIn("MuzikaSessionUi.view().scores.join()==='1,0'"), L + " D: dialog + scores the live round");
      expect(await evalIn("document.querySelector('.score-btn.minus').disabled"), L + " D: minus disabled in rules modes (undo is the correction path)");
      expect(await evalIn("__vis('#endGameBtn')"), L + " D: End game offered");
      await layout(L + " D scoreboard");
      await evalIn("window.confirm=function(){return true};__click('#endGameBtn')");
      expect(await waitFor("__vis('#scoreFinale .mzf-root')", 2500), L + " D: finale after ending");
      expect(await evalIn("document.querySelectorAll('#scoreFinale .mzf-row').length===2"), L + " D: standings rows");
      await layout(L + " D finale");
      expect(await evalIn("localStorage.getItem('muzika-session-v1')===null"), L + " D: finished game is not offered for resume");
      await evalIn("__click('#scoreFinale .mzf-btn-primary')");
      expect(await waitFor("__vis('#scoreboard')&&MuzikaSessionUi.view().phase==='between'", 2000), L + " D: replay starts a fresh match");

      // ---- E. event packs: planner decides; insufficient is explained and never silently applied
      loads++;
      await open(BASE(l), w);
      await waitFor("!!document.querySelector('#videoFrame iframe')"); await sleep(200);
      await evalIn("__click('#scoreOpenBtn')");
      expect(await evalIn("document.getElementById('eventPackSelect').options.length>=9"), L + " E: eight localized packs + none");
      await evalIn("__set('#eventPackSelect','family');__click('#startScoringBtn')");
      expect(await waitFor("__vis('#packNote')&&__txt('#packNote')===I18N[" + JSON.stringify(l) + "].packInsufficient", 1500), L + " E: family pack (needs verified child-safe data) is refused with an explanation");
      expect(await evalIn("__vis('#scoreSetup')&&!__vis('#scoreboard')"), L + " E: nothing started on refusal");
      await layout(L + " E refused");
      await evalIn("__set('#eventPackSelect','friends');__click('#startScoringBtn')");
      expect(await waitFor("__vis('#scoreboard')&&MuzikaScore.getSessionInfo().packSize>=5", 2000), L + " E: friends pack accepted");
      await evalIn("__click('#scoreCloseBtn')");
      let allIn = true, lastTitle = null, repeats = 0;
      for (let i = 0; i < 6; i++) {
        await nextSong();
        const ok = await evalIn("(function(){var k=MuzikaScore.getSessionInfo().packKeys,a=__txt('#songArtist'),t0=__txt('#songTitle');return k.indexOf(a+'|'+t0)>=0?t0:null})()");
        if (!ok) allIn = false; if (ok && ok === lastTitle) repeats++; lastTitle = ok;
      }
      expect(allIn, L + " E: every song played belongs to the pack plan");
      expect(repeats === 0, L + " E: no immediate repeats inside a pack");

      // ---- F. tournament / year with verified years (fixture); classic songs without verified years are never asked as year
      loads++;
      await open(BASE(l), w);
      await waitFor("!!document.querySelector('#videoFrame iframe')"); await sleep(200);
      await evalIn("__click('#scoreOpenBtn')");
      expect(await evalIn("!document.querySelector('#gameModeSelect option[value=year]').disabled&&!document.querySelector('#gameModeSelect option[value=tournament]').disabled"), L + " F: year/tournament available when the catalog has verified years");
      await evalIn("__set('#gameModeSelect','tournament');__click('#startScoringBtn');__click('#scoreCloseBtn')");
      let kindsOk = true;
      for (let i = 0; i < 4; i++) {
        await nextSong();
        const v = await evalIn("(function(){var v=MuzikaSessionUi.view();var c=document.getElementById('songTitle').textContent;return {phase:v.phase,kind:v.currentKind,t:c}})()");
        if (v.phase !== "round") kindsOk = false;
        if (v.kind === "year" || v.kind === "decade") { const n = Number(/Fixture Song (\d+)/.exec(v.t)[1]); if (n >= 30) kindsOk = false; }
      }
      expect(kindsOk, L + " F: every tournament round opened, year/decade rounds only on verified-year songs");
      await layout(L + " F tournament");

      // ---- G. team capacity 1/2/6/8/12: configured count, zero scores and the stored record agree
      for (const n of [1, 2, 6, 8, 12]) {
        loads++;
        await open(BASE(l), w);
        await waitFor("!!document.querySelector('#videoFrame iframe')"); await sleep(150);
        await evalIn("__click('#scoreOpenBtn')");
        await evalIn("(function(){var c=document.getElementById('teamCountValue');for(var i=0;i<14&&Number(c.textContent)>" + n + ";i++)document.getElementById('teamCountMinus').click();for(var j=0;j<14&&Number(c.textContent)<" + n + ";j++)document.getElementById('teamCountPlus').click();return c.textContent})()");
        expect(await evalIn("document.getElementById('teamCountValue').textContent==='" + n + "'"), L + " G" + n + ": stepper reaches " + n);
        if (n === 12) { expect(await evalIn("document.getElementById('teamCountPlus').disabled&&__vis('#teamsLimitNote')"), L + " G12: limit is disabled + explained, not silently clamped"); await layout(L + " G12 setup"); }
        await evalIn("__click('#startScoringBtn')");
        await evalIn("__click('.score-btn.plus',0)");
        expect(await waitFor("(function(){var r=localStorage.getItem('muzika-session-v1');if(!r)return false;var p=JSON.parse(JSON.parse(r).p);return p.scores.length===" + n + "&&p.config.groups.length===" + n + "&&p.scores[0]===1&&p.scores.slice(1).every(function(x){return x===0})})()", 2000), L + " G" + n + ": stored record has exactly " + n + " groups/scores");
        expect(await evalIn("document.querySelectorAll('.score-row').length===" + n), L + " G" + n + ": scoreboard shows " + n + " rows");
        if (n === 12) await layout(L + " G12 scoreboard");
      }
    }

    // ---- I (MZ-227). non-Latin locale (Arabic, RTL) at 320px: language select, two-team match, provider error -> skip, give-up -> retry, score once, reload, no stale callbacks / overflow
    { const L = "320px/ar I"; const AR = "ar"; const arTitle = "(function(){var m=/embed\\/(ar\\d{9})/.exec((document.querySelector('#videoFrame iframe')||{}).src||'');return m?'أغنية تجريبية '+Number(m[1].slice(2)):null})()";
      const arOk = "(function(){var t=document.getElementById('songTitle').textContent;return /^أغنية تجريبية \\d+$/.test(t)&&t===" + arTitle + "})()";
      arMode = "good"; consoleErrors.length = 0; loads++;
      await open({ "muzika-howto-v2": "1", "muzika-lang-v3": "he" }, 320);
      await evalIn("MuzikaLang.set('ar');1");
      await waitFor("document.documentElement.dir==='rtl'&&document.documentElement.lang==='ar'", 1500);
      let viaUi = true;
      if (!(await evalIn("document.documentElement.lang==='ar'"))) { viaUi = false; await evalIn("localStorage.setItem('muzika-lang-v3','ar');1"); await open({}, 320, { keepStorage: true }); }
      expect(await waitFor("document.documentElement.lang==='ar'&&document.documentElement.dir==='rtl'", 3000), L + ": Arabic selected, dir=rtl");
      expect(await waitFor("!!document.querySelector('#videoFrame iframe')&&" + arOk, 4000), L + ": first round ready from the Arabic fixture; host-visible title matches the playing video");
      expect(await evalIn("document.querySelectorAll('.team-chip').length===2"), L + ": two-team match by default");
      // provider error -> auto skip; the stale callback from the replaced iframe must not skip again
      await sleep(900); // let the (blocked) iframe fire its load event so the provider accepts events from it
      const oldWin = await evalIn("(function(){window.__oldWin=document.querySelector('#videoFrame iframe').contentWindow;return window.__oldWin?1:0})()");
      const t1 = await evalIn("__txt('#songTitle')");
      await evalIn("__yt('onError',150)");
      expect(await waitFor("(function(){var f=document.querySelectorAll('#videoFrame iframe');return f.length===1&&__txt('#songTitle')!==" + JSON.stringify(t1) + "})()", 3000), L + ": provider error skips to a different song with exactly one iframe");
      const t2 = await evalIn("__txt('#songTitle')"); await sleep(300);
      await evalIn("(function(){window.dispatchEvent(new MessageEvent('message',{origin:'https://www.youtube.com',source:window.__oldWin,data:JSON.stringify({event:'onError',info:150})}))})()");
      await sleep(400);
      expect(await evalIn("__txt('#songTitle')===" + JSON.stringify(t2) + "&&" + arOk), L + ": stale error callback from the replaced player is ignored (" + oldWin + ")");
      // three more consecutive errors exhaust the auto-skip budget -> unavailable + retry
      for (let i = 0; i < 4; i++) { await sleep(900); await evalIn("__yt('onError',101)"); }
      expect(await waitFor("document.body.getAttribute('data-play-state')==='unavailable'&&__vis('#retryBtn')", 3000), L + ": after repeated provider errors the app stops honestly and offers Retry");
      expect(await evalIn("__txt('#playStatus')===I18N.ar.statusUnavailable"), L + ": Arabic unavailable message shown");
      await layout(L + " provider error");
      await evalIn("__click('#retryBtn')");
      expect(await waitFor("!!document.querySelector('#videoFrame iframe')&&document.body.getAttribute('data-play-state')!=='unavailable'", 3000), L + ": Retry replays the song");
      await sleep(200); await evalIn("__yt('onStateChange',1)");
      expect(await waitFor("MuzikaApp.getPlayState()==='playing'&&" + arOk, 2500), L + ": playing after retry with the correct title");
      // two-team artist match, one point once
      await evalIn("__click('#scoreOpenBtn')");
      await evalIn("__set('#gameModeSelect','artist');__click('#startScoringBtn')");
      expect(await waitFor("MuzikaSessionUi.view()&&MuzikaSessionUi.view().phase==='round'&&MuzikaScore.getSessionInfo().live===true", 2500), L + ": two-team live match started");
      await evalIn("__yt('onStateChange',1);__click('.score-btn.plus',0)");
      expect(await evalIn("MuzikaSessionUi.view().scores.join()==='1,0'"), L + ": team 1 scored once");
      await evalIn("__click('.score-btn.plus',0)"); await sleep(200);
      expect(await evalIn("MuzikaSessionUi.view().scores.join()==='1,0'"), L + ": no double-count for the same round");
      await layout(L + " scoreboard");
      await evalIn("__click('#scoreCloseBtn')");
      expect(await waitFor("(function(){var r=localStorage.getItem('muzika-session-v1');return !!r&&JSON.parse(JSON.parse(r).p).scores.join()==='1,0'})()", 2000), L + ": score stored once");
      const titleBefore = await evalIn("__txt('#songTitle')");
      expect(titleBefore && titleBefore.length > 1, L + ": host-visible title present before reload");
      loads++;
      await send("Page.reload"); await waitFor("document.readyState==='complete'"); await evalIn(HELPERS);
      expect(await waitFor("__vis('#resumeBanner')", 4000), L + ": resume offered after reload");
      expect(await evalIn("document.documentElement.lang==='ar'&&document.documentElement.dir==='rtl'"), L + ": still Arabic/RTL after reload");
      await sleep(900);
      expect(await evalIn("!document.querySelector('#videoFrame iframe')&&MuzikaApp.getPlayState()==='idle'"), L + ": no stale callback starts playback while resume is pending");
      await layout(L + " resume banner");
      await evalIn("__click('#resumeYesBtn')"); await sleep(600);
      expect(await evalIn("document.querySelectorAll('.team-chip-score').length===2&&document.querySelectorAll('.team-chip-score')[0].textContent==='1'&&document.querySelectorAll('.team-chip-score')[1].textContent==='0'"), L + ": score preserved after reload");
      await evalIn("__click('#primaryBtn')");
      expect(await waitFor("!!document.querySelector('#videoFrame iframe')&&" + arOk, 3500), L + ": next song after reload shows its correct Arabic title");
      await evalIn("__yt('onStateChange',1)"); await sleep(300);
      expect(await evalIn("(function(){var h=MuzikaSessionStore.create({storage:localStorage,now:Date.now}).listHistory();return h.length===0})()") && await evalIn("Array.prototype.map.call(document.querySelectorAll('.team-chip-score'),function(e){return e.textContent}).join()==='1,0'&&JSON.parse(JSON.parse(localStorage.getItem('muzika-session-v1')).p).scores.join()==='1,0'"), L + ": score (chips + stored record) unchanged by stale callbacks after reload; engine round counters restart by design");
      await layout(L + " after reload");
      expect(consoleErrors.length === 0, L + ": console errors " + consoleErrors.slice(0, 2).join(" | "));
      // negative control in the browser: malformed provider data never yields a bogus song or an exception
      arMode = "malformed"; consoleErrors.length = 0; loads++;
      await open({ "muzika-howto-v2": "1", "muzika-lang-v3": "ar" }, 320);
      await sleep(1200);
      expect(await evalIn("!document.querySelector('#videoFrame iframe')"), L + " NEG: malformed provider data starts no playback");
      expect(consoleErrors.length === 0, L + " NEG: malformed provider data raises no exception " + consoleErrors.slice(0, 2).join(" | "));
      await layout(L + " NEG malformed");
      arMode = "good"; }

    // ---- H. cache generation, old/new isolation, offline, recovery (service worker enabled)
    const cur = /muzika-app-v\d+/.exec(SW)[0];
    for (const l of (process.env.MZ227_ONLY_I === "1" ? [] : LANGS)) { // MZ227_ONLY_I=1: debug aid, runs only section I
      loads++;
      await send("Network.setBypassServiceWorker", { bypass: false });
      await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
      await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/__blank" }); await waitFor("document.title==='blank'");
      await evalIn("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister()}))}).then(function(){return 1})");
      await evalIn("localStorage.clear();localStorage.setItem('muzika-howto-v2','1');localStorage.setItem('muzika-lang-v3'," + JSON.stringify(l) + ");caches.keys().then(function(k){return Promise.all(k.map(function(n){return caches.delete(n)}))}).then(function(){return caches.open('muzika-app-v39')}).then(function(c){return c.put('/old-marker',new Response('old'))}).then(function(){return caches.open('unrelated-cache')}).then(function(c){return c.put('/keep',new Response('keep'))}).then(function(){return 1})");
      await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/index.html" });
      await waitFor("document.readyState==='complete'");
      expect(await waitFor("navigator.serviceWorker.getRegistration().then(function(r){return !!(r&&r.active)})", 8000), "H/" + l + ": service worker active");
      await sleep(1500);
      const names = JSON.parse(await evalIn("caches.keys().then(function(k){return JSON.stringify(k.sort())})"));
      expect(names.indexOf(cur) >= 0 && names.indexOf("muzika-app-v39") < 0, "H/" + l + ": old generation removed, current present: " + names);
      expect(names.indexOf("unrelated-cache") >= 0, "H/" + l + ": unrelated cache untouched");
      const shell = (/APP_SHELL = \[([\s\S]*?)\]/.exec(SW)[1].match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1));
      const missing = await evalIn("Promise.all(" + JSON.stringify(shell) + ".map(function(u){return caches.match(u).then(function(r){return r?null:u})})).then(function(a){return a.filter(Boolean)})");
      expect(missing.length === 0, "H/" + l + ": every shell asset (including the 6 new files) is precached: missing " + JSON.stringify(missing));
      await send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/index.html" });
      expect(await waitFor("document.readyState==='complete'&&!!document.getElementById('scoreOpenBtn')", 6000), "H/" + l + ": offline reload serves the shell");
      await evalIn(HELPERS); await evalIn("__click('#scoreOpenBtn')");
      expect(await waitFor("__vis('#gameModeSelect')&&document.getElementById('gameModeSelect').options.length===6", 3000), "H/" + l + ": mode UI works offline from the cache");
      await evalIn("__set('#gameModeSelect','artist');__click('#startScoringBtn')");
      expect(await waitFor("MuzikaScore.getSessionInfo().live===true", 2000), "H/" + l + ": a rules-engine match starts offline");
      await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      // degraded cache: one new asset missing while online -> SPEC-offline-shell-recovery: the damaged cache is discarded,
      // the page and all its modules come from the network (never mixed with the old cache), and the cache is rebuilt.
      await evalIn("caches.open(" + JSON.stringify(cur) + ").then(function(c){return c.delete('/gameFinale.js')}).then(function(x){return x})");
      consoleErrors.length = 0;
      await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/index.html" });
      expect(await waitFor("document.readyState==='complete'&&!!document.getElementById('scoreOpenBtn')", 6000), "H/" + l + ": app boots with one cache entry lost");
      await evalIn(HELPERS);
      expect(await evalIn("typeof window.MuzikaGameFinale==='object'&&typeof MuzikaScore==='object'"), "H/" + l + ": the lost module is recovered from the network, score UI intact");
      await waitFor("!!document.querySelector('#videoFrame iframe')", 4000);
      await evalIn("__click('.team-chip-plus',0)");
      expect(await evalIn("document.querySelector('.team-chip-score').textContent==='1'"), "H/" + l + ": classic scoring keeps working without the lost module");
      await evalIn("navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister()}))}).then(function(){return caches.keys()}).then(function(k){return Promise.all(k.map(function(n){return caches.delete(n)}))}).then(function(){return 1})");
      await send("Page.navigate", { url: "http://127.0.0.1:" + port + "/index.html" });
      await waitFor("document.readyState==='complete'");
      expect(await waitFor("navigator.serviceWorker.getRegistration().then(function(r){return !!(r&&r.active)})", 8000), "H/" + l + ": fresh install activates after recovery");
      await sleep(1500);
      expect(await evalIn("caches.match('/gameFinale.js').then(function(r){return !!r})"), "H/" + l + ": recovery re-precaches the lost asset");
      await send("Network.setBypassServiceWorker", { bypass: true });
    }
  } catch (e) { expect(false, "browser run error: " + (e && e.stack || e)); }

  console.log("\nVIEWPORT MEASUREMENTS (document overflow / sub-44px targets / clipped controls):");
  const agg = {}; measurements.forEach((m) => { const k = m.vw + "px"; agg[k] = agg[k] || { n: 0, maxOverflow: -1e9, small: 0, clipped: 0 }; agg[k].n++; agg[k].maxOverflow = Math.max(agg[k].maxOverflow, m.overflowX); agg[k].small += m.small; agg[k].clipped += m.clipped; });
  Object.keys(agg).forEach((k) => console.log("  " + k + ": " + agg[k].n + " layouts, max overflow " + agg[k].maxOverflow + "px, small targets " + agg[k].small + ", clipped " + agg[k].clipped));
  console.log("  blocked non-local requests (failed by the harness, none reached a network): " + (Array.from(blockedExternal).slice(0, 6).join(", ") || "none"));
  console.log("BROWSER MATRIX: " + loads + " page loads, widths " + WIDTHS.join("/") + ", languages " + LANGS.join("/") + ", " + checks + " checks, " + bad + " failed, " + (Date.now() - t0) + "ms (" + path.basename(exe) + ")");
  failures.slice(0, 80).forEach((f) => console.log("  BROWSER FAIL: " + f));
  console.log("BROWSER ACCEPTANCE: " + (bad ? "FAILED " + bad : "PASSED") + " (" + checks + " checks)");
  try { ws.close(); } catch (e) { /* ignore */ }
  proc.kill(); srv.close();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* best effort */ }
  return { failed: bad, checks, loads, minLoads: WIDTHS.length * LANGS.length * 10 };
}

(async () => {
  let code = fail ? 1 : 0;
  if (process.argv.includes("--no-browser")) { console.log("BROWSER ACCEPTANCE: NOT RUN (--no-browser) - this is not a pass"); process.exit(code || 3); }
  let r;
  try { r = await browser(); } catch (e) { console.log("BROWSER ACCEPTANCE ERROR: " + (e && e.stack || e)); process.exit(1); }
  if (r.blocked) process.exit(2);
  if (r.failed || !(r.checks > 0) || r.loads < r.minLoads) { console.log("BROWSER ACCEPTANCE: FAILED or INCOMPLETE matrix"); process.exit(1); }
  process.exit(code);
})();
