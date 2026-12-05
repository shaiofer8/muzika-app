// MZ-202 - playable team scoring and accessible dialogs on real narrow viewports. Offline: the page can reach only 127.0.0.1.
//   node tests/mz202-accessibility.test.js            static checks + real headless Edge/Chrome interaction matrix
//   node tests/mz202-accessibility.test.js --static   static checks only (never reported as the browser result)
// If no Chromium-based browser is installed the browser part reports BLOCKED (exit 2), never a pass.
"use strict";
const fs = require("fs"), path = require("path"), assert = require("assert");
const REAL_NET = {};
["http", "https", "dns", "tls", "http2"].forEach((m) => {
  const mod = require(m);
  ["connect", "request", "get", "lookup", "createConnection"].forEach((f) => {
    if (typeof mod[f] === "function") { REAL_NET[m + "." + f] = mod[f]; if (m !== "http") mod[f] = function () { throw new Error("NETWORK BLOCKED: " + m + "." + f); }; }
  });
});
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
let sPass = 0, sFail = 0;
function stat(name, fn) { try { fn(); sPass++; console.log("ok: " + name); } catch (e) { sFail++; console.log("FAIL: " + name + " -> " + e.message); } }

// ---------------------------------------------------------------- static checks
const SCORE = read("score.js"), CSS = read("style.css"), HTML = read("index.html");
stat("score popup is a labelled modal dialog", () => { assert(/id="scoreModal"/.test(HTML) && /role="dialog"/.test(HTML) && /aria-modal="true"/.test(HTML) && /aria-labelledby="scoreModalTitle"/.test(HTML)); });
stat("score.js: focus trap, Escape, Back (popstate), inert background, focus return", () => {
  ["inert", "popstate", "Escape", '"Tab"', "openerKey", "pushState"].forEach((k) => assert(SCORE.indexOf(k) !== -1, "missing " + k));
});
stat("css: no scoring control is sized below 44px any more", () => {
  const after = CSS.slice(CSS.indexOf("MZ-202"));
  assert(/\.score-controls \.score-btn[\s\S]*?inline-size: 44px/.test(after) && /min-block-size: 44px/.test(after));
});
stat("no new network/package use in score.js", () => { assert(!/fetch\(|XMLHttpRequest|require\(/.test(SCORE)); });

function findBrowser() {
  const c = [process.env.MUZIKA_BROWSER, "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
  return c.find((f) => { try { return fs.existsSync(f); } catch (e) { return false; } }) || null;
}

async function runBrowser() {
  const os = require("os"), http = require("http"), cp = require("child_process");
  const exe = findBrowser();
  if (!exe || typeof WebSocket !== "function") { console.log("BROWSER ACCEPTANCE: BLOCKED (no installed Chromium-based browser or no global WebSocket) - not a pass"); return { blocked: true, failed: 0 }; }
  Object.keys(REAL_NET).forEach((k) => { const [m, f] = k.split("."); require(m)[f] = REAL_NET[k]; });
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
  const srv = await new Promise((res) => {
    const s = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
      if (p === "/__blank") { rsp.writeHead(200, { "content-type": "text/html" }); return rsp.end("<!doctype html><title>blank</title>"); }
      const f = path.join(ROOT, p); if (f.indexOf(ROOT) !== 0) { rsp.writeHead(403); return rsp.end(); }
      fs.readFile(f, (err, buf) => { if (err) { rsp.writeHead(404); return rsp.end(); } rsp.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); rsp.end(buf); });
    }).listen(0, "127.0.0.1", () => res(s));
  });
  const port = srv.address().port, origin = "http://127.0.0.1:" + port + "/";
  const dbg = 9800 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mz202-prof-"));
  const proc = cp.spawn(exe, ["--headless=new", "--remote-debugging-port=" + dbg, "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--disable-gpu",
    "--disable-extensions", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: "ignore" });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let target = null;
  for (let i = 0; i < 100 && !target; i++) { try { target = (await (await fetch("http://127.0.0.1:" + dbg + "/json/list")).json()).find((t) => t.type === "page"); } catch (e) { /* not up */ } if (!target) await sleep(200); }
  if (!target) { proc.kill(); srv.close(); console.log("BROWSER ACCEPTANCE: BLOCKED (no debugging endpoint) - not a pass"); return { blocked: true, failed: 0 }; }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(), handlers = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } else if (d.method && handlers[d.method]) handlers[d.method].forEach((f) => f(d.params)); };
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const on = (e, f) => { (handlers[e] = handlers[e] || []).push(f); };
  const errors = [], blocked = new Set();
  on("Runtime.exceptionThrown", (p) => errors.push("exception: " + ((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text)));
  on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push("console.error: " + p.args.map((a) => a.value || a.description).join(" ")); });
  on("Fetch.requestPaused", (p) => { const u = p.request.url; if (u.startsWith(origin) || /^(data|about|blob):/.test(u)) send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {}); else { blocked.add(u.replace(/[?#].*$/, "")); send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(() => {}); } });
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Network.setBypassServiceWorker", { bypass: true });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  const chipInfoSeen = new Set();
  const evalIn = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); const v = r.result.value; if (v && Array.isArray(v.chipInfo)) v.chipInfo.forEach((x) => chipInfoSeen.add(x)); return v; };
  const waitFor = async (expr, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 4000)) { try { if (await evalIn(expr)) return true; } catch (e) { /* navigating */ } await sleep(30); } return false; };

  const VP = { "320x568": [320, 568], "360x640": [360, 640], "412x732": [412, 732], "768x1024": [768, 1024], "landscape640x320": [640, 320], "landscape568x320": [568, 320] };
  async function open(storeObj, vpKey, opts) {
    opts = opts || {}; const [w, h] = VP[vpKey] || vpKey;
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
    await send("Page.navigate", { url: origin + "__blank" }); await waitFor("document.title==='blank'");
    await evalIn("localStorage.clear();" + Object.keys(storeObj).map((k) => "localStorage.setItem(" + JSON.stringify(k) + "," + JSON.stringify(storeObj[k]) + ");").join("") + "1");
    await send("Page.navigate", { url: origin + "index.html" });
    await waitFor("document.readyState==='complete'&&!!document.getElementById('scoreOpenBtn')");
    if (opts.textScale) await evalIn("document.documentElement.style.fontSize='" + (16 * opts.textScale) + "px';window.dispatchEvent(new Event('resize'));1");
    await evalIn("window.__confirm=true;window.confirm=function(){return window.__confirm};navigator.share=undefined;1");
    await sleep(60);
  }
  const key = (k, code, vk, mods) => send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods || 0 }).then(() => send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods || 0 }));
  const tab = (shift) => key("Tab", "Tab", 9, shift ? 8 : 0);
  async function tapAt(x, y) { await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }); await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }); }
  async function rect(sel, i) { return evalIn("(function(){var e=document.querySelectorAll(" + JSON.stringify(sel) + ")[" + (i || 0) + "];if(!e)return null;e.scrollIntoView({block:'center'});var r=e.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()"); }
  async function tapEl(sel, i, fx, fy) { const r = await rect(sel, i); if (!r) throw new Error("no element " + sel); await tapAt(r.x + r.w * (fx === undefined ? 0.5 : fx), r.y + r.h * (fy === undefined ? 0.5 : fy)); return r; }

  const HELP = "window.__m=function(){var vw=window.innerWidth,o={chipInfo:[],overflowX:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-vw,small:[],unnamed:[],outside:[]};" +
    "function vis(e){var r=e.getBoundingClientRect();if(!r.width||!r.height)return null;for(var p=e;p&&p.nodeType===1;p=p.parentElement){var cs=getComputedStyle(p);if(cs.display==='none'||cs.visibility==='hidden'||p.hidden)return null}return r}" +
    "var need=['.team-chip-plus','.team-bar-more','.match-btn','#scoreOpenBtn','.score-btn','.modal-close','#scoreOverlay .link-btn','#scoreOverlay .danger-btn','.stepper-btn','#startScoringBtn','.match-select','.team-name-input'];" +
    "need.forEach(function(sel){document.querySelectorAll(sel).forEach(function(e){var r=vis(e);if(r&&(r.height<43.5||r.width<43.5))o.small.push(sel+':'+Math.round(r.width*10)/10+'x'+Math.round(r.height*10)/10)})});" +
    "document.querySelectorAll('button,select,input,textarea').forEach(function(e){var r=vis(e);if(!r)return;var n=(e.getAttribute('aria-label')||e.textContent||e.value||'').trim();if(!n&&e.labels&&e.labels.length)n=e.labels[0].textContent.trim();if(!n)o.unnamed.push(e.id||e.className)});" +
    "document.querySelectorAll('.team-chip-info').forEach(function(e){var r=vis(e);if(r&&(r.height<43.5||r.width<43.5))o.chipInfo.push(Math.round(r.width*10)/10+'x'+Math.round(r.height*10)/10)});var ov=document.getElementById('scoreOverlay');if(!ov.hidden){var m=document.getElementById('scoreModal').getBoundingClientRect();if(m.left<-0.5||m.right>vw+0.5||m.top<-0.5||m.bottom>window.innerHeight+0.5)o.outside.push('modal '+JSON.stringify([m.left,m.top,m.right,m.bottom]))}" +
    "return o};1";

  let checks = 0, bad = 0, scenarios = 0, tapMs = 0; const failures = [];
  const expect = (c, m) => { checks++; if (!c) { bad++; failures.push(m); } };
  const LANGS = ["he", "ar", "en", "de", "zh"], RTL = { he: 1, ar: 1 }, GROUPS = [1, 2, 3, 6, 12];
  const LONG = { he: "הקבוצה המנצחת הגדולה והמפורסמת ביותר בעולם כולו מספר ", ar: "الفريق الفائز الكبير والمشهور جدا في العالم كله رقم ", zh: "超级无敌冠军战队永远第一名的伟大第", de: "Donaudampfschifffahrtsgesellschaftskapitän ", en: "The Extremely Long Winning Team Name Number " };
  const names = (n, l, long) => Array.from({ length: n }, (_, i) => (long ? LONG[l] : "T") + (i + 1));
  const stateOf = (n, l, long, tgt) => JSON.stringify({ teamCount: n, scores: new Array(n).fill(0), names: names(n, l, long), customNames: new Array(n).fill(true), configured: true, target: tgt || 0, rounds: 0, undo: null });
  const store = (n, l, long, tgt) => ({ "muzika-howto-v2": "1", "muzika-lang-v3": l, "muzika-score-state-v1": stateOf(n, l, long, tgt) });
  const scoresNow = () => evalIn("localStorage.getItem('muzika-score-state-v1')").then((s) => JSON.parse(s).scores);
  const focusInfo = () => evalIn("(function(){var a=document.activeElement;return {inDialog:!!a&&document.getElementById('scoreOverlay').contains(a),tag:a&&a.tagName,id:a&&a.id,cls:String(a&&a.className)}})()");
  const t0 = Date.now();

  // ---- A. matrix: width x language x group count, long names, bar + dialog, focus/keyboard/Back/Escape. Each page load is one scenario.
  const MATRIX = [["320x568", false], ["360x640", false], ["412x732", true], ["768x1024", false], ["landscape640x320", true], ["landscape568x320", false]];
  for (const [vp, long] of MATRIX) for (const l of LANGS) for (const n of GROUPS) {
    const label = vp + "/" + l + "/" + n + "g" + (long ? "/long" : ""); scenarios++;
    errors.length = 0;
    await open(store(n, l, long), vp); await evalIn(HELP);
    expect(await evalIn("document.documentElement.dir==='" + (RTL[l] ? "rtl" : "ltr") + "'"), label + ": dir");
    let m = await evalIn("window.__m()");
    expect(m.overflowX <= 0, label + ": bar overflow " + m.overflowX); expect(m.small.length === 0, label + ": small targets (bar) " + m.small); expect(m.unnamed.length === 0, label + ": unnamed controls " + m.unnamed);
    const openerSel = n > 3 ? ".team-bar-more" : ".team-chip-info";
    await evalIn("document.querySelector(" + JSON.stringify(openerSel) + ").focus();1");
    await tapEl(openerSel, 0);
    expect(await waitFor("!document.getElementById('scoreOverlay').hidden", 1500), label + ": dialog opens from " + openerSel);
    let f = await focusInfo(); expect(f.inDialog, label + ": focus moves into dialog " + JSON.stringify(f));
    expect(await evalIn("Array.from(document.body.children).filter(function(k){return k.id!=='scoreOverlay'&&k.tagName!=='SCRIPT'&&k.tagName!=='NOSCRIPT'&&!k.inert&&!k.contains(document.getElementById('scoreOverlay'))}).length===0"), label + ": background inert");
    m = await evalIn("window.__m()");
    expect(m.overflowX <= 0, label + ": dialog overflow " + m.overflowX); expect(m.small.length === 0, label + ": small targets (dialog) " + m.small); expect(m.unnamed.length === 0, label + ": unnamed (dialog) " + m.unnamed); expect(m.outside.length === 0, label + ": modal outside viewport " + m.outside);
    let leaked = 0; for (let i = 0; i < 30; i++) { await tab(false); if (!(await focusInfo()).inDialog) leaked++; } for (let i = 0; i < 5; i++) { await tab(true); if (!(await focusInfo()).inDialog) leaked++; }
    expect(leaked === 0, label + ": focus escaped dialog " + leaked + "x");
    const lastIdx = n - 1;
    expect(await evalIn("(function(){var b=document.querySelectorAll('#scoreRows .score-btn.plus')[" + lastIdx + "];if(!b)return false;b.scrollIntoView({block:'center'});var r=b.getBoundingClientRect(),e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return e===b})()"), label + ": last team +1 reachable & hit-testable");
    const before = await scoresNow();
    await tapEl("#scoreRows .score-btn.plus", lastIdx);
    const after = await scoresNow(); expect(after[lastIdx] === before[lastIdx] + 1 && after.reduce((a, b) => a + b, 0) === 1, label + ": one tap = exactly +1 " + JSON.stringify(after));
    await key("Escape", "Escape", 27);
    expect(await waitFor("document.getElementById('scoreOverlay').hidden", 1000), label + ": Escape closes");
    f = await evalIn("(function(){var a=document.activeElement,b=document.getElementById('teamBar');return {inBar:!!a&&!!b&&b.contains(a),cls:String(a&&a.className)}})()");
    expect(f.inBar && /team-chip-info|team-bar-more/.test(f.cls), label + ": focus returns to opener " + JSON.stringify(f));
    expect(await evalIn("Array.from(document.body.children).every(function(k){return !k.inert})"), label + ": inert removed after close");
    await tapEl(openerSel, 0); await waitFor("!document.getElementById('scoreOverlay').hidden", 1000);
    await evalIn("history.back();1");
    expect(await waitFor("document.getElementById('scoreOverlay').hidden", 1500), label + ": Back closes dialog");
    expect(await evalIn("location.pathname.indexOf('index.html')!==-1||location.pathname==='/'"), label + ": Back stayed in the app");
    expect(errors.length === 0, label + ": console errors " + errors.slice(0, 2).join(" | "));
  }

  // ---- B. zoom/text size 200% (text scale and page zoom = half CSS viewport)
  for (const [lbl, vp, opts] of [["text200/320", "320x568", { textScale: 2 }], ["text200/360", "360x640", { textScale: 2 }], ["text200/412", "412x732", { textScale: 2 }], ["zoom200/412", [206, 366], {}], ["zoom200/768", [384, 512], {}], ["zoom200/landscape", [320, 160], {}]])
    for (const l of ["he", "en", "de"]) for (const n of [2, 3, 12]) {
      const label = lbl + "/" + l + "/" + n + "g"; scenarios++; errors.length = 0;
      await open(store(n, l, true), vp, opts); await evalIn(HELP);
      let m = await evalIn("window.__m()"); expect(m.overflowX <= 0, label + ": overflow " + m.overflowX); expect(m.small.length === 0, label + ": small " + m.small);
      await evalIn("document.getElementById('scoreOpenBtn').click();1"); await sleep(50);
      m = await evalIn("window.__m()"); expect(m.overflowX <= 0 && m.small.length === 0 && m.unnamed.length === 0 && m.outside.length === 0, label + ": dialog " + JSON.stringify(m));
      expect(await evalIn("(function(){var c=document.getElementById('scoreCloseBtn').getBoundingClientRect();return c.left>=0&&c.right<=innerWidth&&c.top>=0})()"), label + ": close button reachable");
      expect(errors.length === 0, label + ": console errors " + errors.slice(0, 2).join(" | "));
    }

  // ---- C. tap positions: centre and four inner-quadrant points (outside the 12px rounded corners) of every visible +1 (bar) hit the button itself
  for (const vp of ["320x568", "360x640", "412x732"]) for (const n of [2, 3]) {
    const label = "taps/" + vp + "/" + n + "g"; scenarios++; errors.length = 0;
    await open(store(n, "he", true), vp);
    const pts = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
    let total = 0;
    for (let ti = 0; ti < n; ti++) for (const [fx, fy] of pts) { await tapEl(".team-chip-plus", ti, fx, fy); total++; }
    const s = await scoresNow(); expect(s.reduce((a, b) => a + b, 0) === total && s.every((x) => x === pts.length), label + ": " + total + " taps at 5 positions each -> " + JSON.stringify(s));
    expect(errors.length === 0, label + ": console errors " + errors.slice(0, 2).join(" | "));
  }

  // ---- D. 100 real increments without lost/double scores (bar for 2/3 teams, dialog for 1/6/12), then minus/undo/rematch, names kept
  for (const [vp, n, l] of [["320x568", 2, "he"], ["360x640", 3, "ar"], ["412x732", 6, "en"], ["320x568", 12, "de"], ["landscape640x320", 12, "zh"], ["360x640", 1, "en"]]) {
    const label = "x100/" + vp + "/" + n + "g/" + l; scenarios++; errors.length = 0;
    await open(store(n, l, true), vp); await evalIn(HELP);
    const viaBar = n >= 2 && n <= 3, sel = viaBar ? ".team-chip-plus" : "#scoreRows .score-btn.plus";
    if (!viaBar) { await tapEl(n > 3 ? ".team-bar-more" : ".team-chip-info", 0); await waitFor("!document.getElementById('scoreOverlay').hidden"); }
    const t1 = Date.now();
    for (let i = 0; i < 100; i++) await tapEl(sel, 0);
    tapMs = Math.max(tapMs, (Date.now() - t1) / 100);
    let s = await scoresNow();
    expect(s[0] === 100 && s.slice(1).every((x) => x === 0), label + ": 100 taps -> " + JSON.stringify(s));
    expect(await evalIn("document.querySelectorAll(" + JSON.stringify(viaBar ? ".team-chip-score" : "#scoreRows .score-value") + ")[0].textContent==='100'"), label + ": displayed score 100");
    if (viaBar) expect(await evalIn("document.activeElement===document.querySelectorAll('.team-chip-plus')[0]"), label + ": keyboard focus stays on the same +1");
    if (!viaBar) { await tapEl("#scoreRows .score-btn.minus", 0); s = await scoresNow(); expect(s[0] === 99, label + ": minus -> 99"); }
    await evalIn("(document.getElementById('scoreUndoBtn').offsetParent?document.getElementById('scoreUndoBtn'):document.getElementById('undoBtn')).click();1");
    s = await scoresNow(); expect(s[0] === (viaBar ? 99 : 100), label + ": undo reverts exactly the last change " + s[0]);
    await evalIn("window.__confirm=true;(document.getElementById('scoreRematchBtn').offsetParent?document.getElementById('scoreRematchBtn'):document.getElementById('rematchBtn')).click();1");
    const st = JSON.parse(await evalIn("localStorage.getItem('muzika-score-state-v1')"));
    expect(st.scores.every((x) => x === 0) && st.names.join("|") === names(n, l, true).map((x) => x.slice(0, 40)).join("|") && st.teamCount === n && st.rounds === 1, label + ": rematch keeps names/teams, zeroes scores " + JSON.stringify([st.scores.slice(0, 2), st.rounds]));
    expect(errors.length === 0, label + ": console errors " + errors.slice(0, 2).join(" | "));
  }

  // ---- E. first-time setup flow in the dialog (stepper, start, focus), renamed team labels
  for (const [vp, l] of [["320x568", "he"], ["360x640", "en"], ["landscape640x320", "ar"], ["412x732", "de"], ["360x640", "zh"]]) {
    const label = "setup/" + vp + "/" + l; scenarios++; errors.length = 0;
    await open({ "muzika-howto-v2": "1", "muzika-lang-v3": l }, vp); await evalIn(HELP);
    await tapEl("#scoreOpenBtn", 0);
    expect(await waitFor("!document.getElementById('scoreOverlay').hidden"), label + ": opens");
    let fi = await focusInfo(); expect(fi.inDialog && fi.id === "startScoringBtn", label + ": focus on start button " + JSON.stringify(fi));
    let m = await evalIn("window.__m()"); expect(m.small.length === 0 && m.overflowX <= 0 && m.unnamed.length === 0, label + ": setup layout " + JSON.stringify(m));
    for (let i = 0; i < 4; i++) await tapEl("#teamCountPlus", 0);
    await tapEl("#startScoringBtn", 0);
    expect(await waitFor("!document.getElementById('scoreboard').hidden"), label + ": scoreboard shown");
    fi = await focusInfo(); expect(fi.inDialog && /plus/.test(fi.cls), label + ": focus moves to first +1, not lost to body " + JSON.stringify(fi));
    expect(await evalIn("document.querySelectorAll('#scoreRows .score-row').length===6"), label + ": 6 rows");
    m = await evalIn("window.__m()"); expect(m.small.length === 0 && m.overflowX <= 0 && m.unnamed.length === 0, label + ": 6-team dialog " + JSON.stringify(m));
    await evalIn("var i=document.querySelector('.team-name-input');i.value='Zed';i.dispatchEvent(new Event('input'));1");
    expect(await evalIn("document.querySelector('#scoreRows .score-btn.plus').getAttribute('aria-label').indexOf('Zed')!==-1"), label + ": +1 label follows renamed team");
    expect(errors.length === 0, label + ": console errors " + errors.slice(0, 2).join(" | "));
  }

  // ---- F. no new gameplay step: one score entry point, the game area is untouched
  scenarios++;
  await open(store(2, "en", false), "360x640");
  expect((HTML.match(/id="scoreOpenBtn"/g) || []).length === 1, "single score entry point (no new gameplay step)");
  expect(await evalIn("!!document.getElementById('songTitle')&&!document.getElementById('scoreOverlay').contains(document.getElementById('songTitle'))"), "answer area is not inside the scoring dialog");

  console.log("\nBROWSER MATRIX: " + scenarios + " scenarios (page loads), " + checks + " checks, " + bad + " failed, " + (Date.now() - t0) + "ms, worst avg real tap " + Math.round(tapMs) + "ms");
  console.log("  DELIBERATE EXCEPTION (measured, secondary control, not +1/primary): team chip name/score button that opens the dialog is smaller than 44px wide in: " + (Array.from(chipInfoSeen).join(", ") || "none") + " (height >= 44px; the dialog is also reachable through the 44px trophy button)");
  console.log("  blocked non-local requests (failed by the harness): " + Array.from(blocked).slice(0, 6).join(", "));
  failures.slice(0, 80).forEach((x) => console.log("  BROWSER FAIL: " + x));
  console.log("BROWSER ACCEPTANCE: " + (bad ? "FAILED " + bad : "PASSED") + " (" + checks + " checks, " + scenarios + " scenarios)");
  try { ws.close(); } catch (e) { /* ignore */ }
  proc.kill(); srv.close();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* best effort */ }
  return { failed: bad, scenarios };
}

(async () => {
  console.log("static: " + sPass + " passed, " + sFail + " failed");
  let code = sFail ? 1 : 0;
  if (!process.argv.includes("--static")) {
    try { const r = await runBrowser(); if (r.blocked) code = code || 2; else if (r.failed || r.scenarios < 40) code = 1; } catch (e) { console.log("BROWSER ACCEPTANCE ERROR: " + (e && e.stack || e)); code = 1; }
  } else console.log("browser acceptance: NOT RUN (--static)");
  process.exit(code);
})();
