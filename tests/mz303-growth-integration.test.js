// MZ-303: independent static and real-browser acceptance of the growth routes.
// node tests/mz303-growth-integration.test.js --static
// node tests/mz303-growth-integration.test.js --browser  (exit 2 if browser unavailable)
"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, ".."), OWNED = "https://muzika.sofrimyamim.com", GAME = OWNED + "/";
const langs = ["he","en"], slugs = ["music-party","family-game-night","team-activity","host-kit"];
const routes = langs.flatMap(l => slugs.map(s => "/" + l + "/" + s + "/"));
const read = p => fs.readFileSync(path.join(ROOT,p), "utf8");
const html = route => read(route.slice(1) + "index.html");
const assets = ["/growth/assets/growth.css","/growth/assets/game-qr.svg","/growth/assets/kit.js"];
const baseRoutes = ["/","/privacy-policy.html","/terms.html","/og-image.png"];
let count=0;
function check(value, label) { assert.ok(value,label); count++; }
const titles = new Set(), descriptions = new Set();
for(const route of routes) {
  const l=route.split("/")[1], slug=route.split("/")[2], mate=l==="he"?"en":"he", kit=slug==="host-kit", s=html(route);
  check(s.includes('<html lang="'+l+'" dir="'+(l==="he"?"rtl":"ltr")+'">'),route+" lang/dir");
  const title=/<title>([^<]+)<\/title>/.exec(s)?.[1];
  const desc=/<meta name="description" content="([^"]+)">/.exec(s)?.[1];
  check(title && !titles.has(title),route+" distinct title"); titles.add(title);
  check(desc && desc.length <= 160 && !descriptions.has(desc),route+" distinct description"); descriptions.add(desc);
  check(s.includes('<link rel="canonical" href="'+OWNED+route+'">'),route+" self canonical");
  for(const [hreflang,target] of [["he","he"],["en","en"],["x-default","he"]]) {
    const targetRoute="/"+target+"/"+slug+"/";
    check(s.includes('<link rel="alternate" hreflang="'+hreflang+'" href="'+OWNED+targetRoute+'">') && routes.includes(targetRoute),route+" reciprocal "+hreflang);
  }
  check(s.includes('<meta property="og:url" content="'+OWNED+route+'">'),route+" OG URL");
  check(s.includes('<meta property="og:image" content="'+OWNED+'/og-image.png">') && s.includes('content="summary_large_image"'),route+" preview");
  check(!/noindex|nofollow|draft|דף ההדגמה/i.test(s),route+" no draft labels");
  check((s.match(/class="cta-main[ "]/g)||[]).length===1 && s.includes(OWNED+"/?lang="+l),route+" exact CTA");
  check(s.includes('href="/'+mate+'/'+slug+'/" hreflang="'+mate+'" lang="'+mate+'">'+(mate==="en"?"English":"עברית")),route+" language switch label");
  check((s.match(/<h1>/g)||[]).length===1 && s.includes("<main>") && !/user-scalable=no|maximum-scale/.test(s),route+" accessible structure");
  check(s.includes(l==="he"?"השמעת השירים דורשת":"playback requires") || s.includes("Music playback needs"),route+" network limitation");
  check(!/ללא הגבלה|unlimited teams|App Store|live multiplayer game\s*<\/h/i.test(s),route+" no unsupported claims");
  if(!kit) { check(s.includes(l==="he"?"עד 12 קבוצות":"Up to 12 groups"),route+" team limit"); check(s.includes(l==="he"?"שאלות נפוצות":"Frequently asked questions"),route+" FAQ"); }
  else { check(s.includes('src="/growth/assets/game-qr.svg"') && s.includes('id="printBtn"'),route+" printable kit"); }
  for(const match of s.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const u=new URL(match[1],OWNED+route);
    check(u.origin===OWNED && !u.hash, route+" owned URL "+match[1]);
    check(routes.includes(u.pathname)||assets.includes(u.pathname)||baseRoutes.includes(u.pathname),route+" resolved path "+u.pathname);
    if(routes.includes(u.pathname)) check(fs.existsSync(path.join(ROOT,u.pathname.slice(1),"index.html")),route+" target exists "+u.pathname);
    if(assets.includes(u.pathname)) check(fs.existsSync(path.join(ROOT,u.pathname.slice(1))),route+" asset exists "+u.pathname);
  }
  const scripts=[...s.matchAll(/<script(?:\s[^>]*)?>/g)].map(m=>m[0]);
  check(kit?scripts.length===1 && scripts[0].includes('src="/growth/assets/kit.js"'):scripts.length===0,route+" no external or inline script");
}
const sm=read("sitemap.xml"), urls=[...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
const old=[GAME,...["he","en","es","ar","ru","fr","pt","de","it","tr","zh","hi","ja","ko","vi"].map(l=>GAME+"?lang="+l)];
check(urls.length===24 && new Set(urls).size===24,"sitemap 16 existing + 8 new unique");
for(const u of old.concat(routes.map(r=>OWNED+r))) check(urls.includes(u),"sitemap includes "+u);
check(!urls.some(u=>u.includes("growth-preview")),"no preview URLs");
function svgToMatrix(svg) {
  const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(svg); const n = +vb[1], quiet = 4, size = n - quiet * 2; const m = Array.from({ length: size }, () => new Array(size).fill(0));
  [...svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)].forEach((r) => { for (let i = 0; i < +r[3]; i++) m[+r[2] - quiet][+r[1] - quiet + i] = 1; });
  return { m, size };
}
function decodeQr(m, size) {
  assert(size === 29, "expected version 3 (29x29), got " + size);
  const fmt = []; for (let i = 0; i <= 5; i++) fmt.push(m[i][8]); fmt.push(m[7][8], m[8][8], m[8][7]); for (let i = 9; i < 15; i++) fmt.push(m[8][14 - i]);
  const fmt2 = []; for (let i = 0; i < 8; i++) fmt2.push(m[8][size - 1 - i]); for (let i = 8; i < 15; i++) fmt2.push(m[size - 15 + i][8]);
  const val = (a) => a.reduce((s, b, i) => s | (b << i), 0);
  assert(val(fmt) === val(fmt2), "two format copies disagree");
  let mask = -1; for (let cand = 0; cand < 32; cand++) { let r = cand; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537); const code = ((cand << 10) | r) ^ 0x5412; if (code === val(fmt)) { assert(cand >> 3 === 0, "not ECC level M"); mask = cand & 7; } }
  assert(mask >= 0, "format info invalid");
  const maskFn = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (((x / 3) | 0) + ((y / 2) | 0)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0][mask];
  const reserved = (x, y) => (x < 9 && y < 9) || (x >= size - 8 && y < 9) || (x < 9 && y >= size - 8) || x === 6 || y === 6 || (x >= 20 && x <= 24 && y >= 20 && y <= 24);
  const bits = []; let x = size - 1, dirUp = true;
  while (x > 0) { if (x === 6) x--; for (let k = 0; k < size; k++) { const y = dirUp ? size - 1 - k : k; for (const xx of [x, x - 1]) if (!reserved(xx, y)) bits.push(m[y][xx] ^ (maskFn(xx, y) ? 1 : 0)); } dirUp = !dirUp; x -= 2; }
  const cw = []; for (let i = 0; i + 8 <= 70 * 8; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  const exp = [], log = []; let v = 1; for (let i = 0; i < 255; i++) { exp[i] = v; log[v] = i; v <<= 1; if (v & 256) v ^= 285; }
  for (let s = 0; s < 26; s++) { let acc = 0; cw.forEach((c) => { acc = (acc ? exp[(log[acc] + s) % 255] : 0) ^ c; }); assert(acc === 0, "RS syndrome " + s + " non-zero"); }
  const stream = cw.slice(0, 44).map((b) => b.toString(2).padStart(8, "0")).join(""); assert(stream.slice(0, 4) === "0100", "not byte mode"); const len = parseInt(stream.slice(4, 12), 2);
  return Buffer.from(Array.from({ length: len }, (_, i) => parseInt(stream.substr(12 + i * 8, 8), 2))).toString("utf8");
}

const svg=read("growth/assets/game-qr.svg");
const matrix=svgToMatrix(svg);
check(decodeQr(matrix.m,matrix.size)===GAME,"independent QR decoding matches exact game URL");
const altered=svgToMatrix(svg);altered.m[14][14]^=1;
assert.throws(()=>decodeQr(altered.m,altered.size)); count++;
check(/@media print/.test(read("growth/assets/growth.css")),"print stylesheet");
console.log("STATIC + QR: "+count+"/"+count+" passed");
async function browser() {
  let pw;try{pw=require("playwright")}catch(e){console.log("BROWSER BLOCKED: playwright unavailable");process.exitCode=2;return;}
  let b;try{const candidates=[process.env.MUZIKA_BROWSER,"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe","C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe","C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",pw.chromium.executablePath(),"/usr/bin/chromium","/usr/bin/google-chrome"].filter(Boolean);const executable=candidates.find(p=>fs.existsSync(p));b=await pw.chromium.launch({executablePath:executable,headless:true});}catch(e){console.log("BROWSER BLOCKED: "+e.message);process.exitCode=2;return;}
  let n=0, load=0;
  const expect=(v,label)=>{assert.ok(v,label);n++};
  const ctx=await b.newContext({viewport:{width:320,height:740}});
  const bad=[], errors=[];
  const page=await ctx.newPage();
  page.on("pageerror",e=>errors.push(String(e)));
  // Synthetic HTTP route fixture: no public request is allowed. Root game is a stub
  // used only to prove CTA address; this is not a regression test of the game.
  const fixture=async r=>{
    const u=new URL(r.request().url());
    if(u.origin!==OWNED){bad.push(u.origin);return r.abort();}
    if(baseRoutes.includes(u.pathname)) return r.fulfill({status:200,contentType:"text/html",body:"<html><body>fixture route</body></html>"});
    const p=routes.includes(u.pathname)?u.pathname.slice(1)+"index.html":assets.includes(u.pathname)?u.pathname.slice(1):null;
    if(!p){bad.push(u.pathname);return r.fulfill({status:404,body:"Not found"});}
    const type=p.endsWith(".html")?"text/html; charset=utf-8":p.endsWith(".css")?"text/css":p.endsWith(".svg")?"image/svg+xml":"text/javascript";
    return r.fulfill({status:200,contentType:type,body:read(p)});
  };
  await ctx.route("**/*",fixture);
  try {
    for(const width of [320,360,412,1280]) {
      await page.setViewportSize({width,height:800});
      for(const route of routes){
        const res=await page.goto(OWNED+route,{waitUntil:"load",timeout:10000}); load++;
        if(!res || !res.ok()) throw Error("fixture navigation failed "+route+" "+(res&&res.status()));
        const m=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth-innerWidth,dir:getComputedStyle(document.documentElement).direction,cta:[...document.querySelectorAll(".cta-main")].map(a=>({h:a.getBoundingClientRect().height,w:a.getBoundingClientRect().width})),broken:[...document.images].filter(i=>!i.complete||!i.naturalWidth).length,small:[...document.querySelectorAll("a,button")].filter(a=>a.getBoundingClientRect().height>0&&a.getBoundingClientRect().height<43.5).length}));
        const tag=width+" "+route;
        expect(m.overflow<=0,tag+" overflow "+m.overflow);expect(m.dir===(route.startsWith("/he/")?"rtl":"ltr"),tag+" direction");
        expect(m.cta.length===1 && m.cta[0].h>=44 && m.cta[0].w<=width,tag+" CTA");
        expect(m.small===0,tag+" target size "+m.small);expect(m.broken===0,tag+" assets");
        if(width===360){let reached=false;for(let i=0;i<12;i++){await page.keyboard.press("Tab");if(await page.evaluate(()=>document.activeElement?.classList.contains("cta-main")&&document.activeElement.matches(":focus-visible"))){reached=true;break;}}expect(reached,tag+" keyboard focus");}
        if(route.includes("host-kit")){
          expect(await page.locator("#printBtn").isVisible(),tag+" print visible");
          await page.evaluate(()=>{window.__printCount=0;window.print=()=>window.__printCount++});
          await page.locator("#printBtn").click();
          expect(await page.evaluate(()=>window.__printCount===1),tag+" print called only after click");
          await page.emulateMedia({media:"print"});
          expect(!(await page.locator("#printBtn").isVisible()) && await page.locator(".qr-box img").isVisible(),tag+" print layout");
          await page.emulateMedia({media:"screen"});
        }
      }
    }
    await page.setViewportSize({width:360,height:800});
    await page.goto(OWNED+"/he/music-party/"); await page.locator(".top a").click();expect(page.url()===OWNED+"/en/music-party/","language navigation");
    await page.locator(".cta-main").click();expect(page.url()===GAME+"?lang=en","CTA navigation");
    const touch=await b.newContext({hasTouch:true,isMobile:true,viewport:{width:360,height:800}});
    await touch.route("**/*",fixture);
    const tp=await touch.newPage();tp.on("pageerror",e=>errors.push(String(e)));
    await tp.goto(OWNED+"/he/music-party/");await tp.locator(".top a").tap();expect(tp.url()===OWNED+"/en/music-party/","touch language switch");
    await tp.locator(".cta-main").tap();expect(tp.url()===GAME+"?lang=en","touch CTA");
    await touch.close();
    expect(bad.length===0,"no failed or external requests: "+bad.join(","));
    expect(errors.length===0,"no page errors: "+errors.join(","));
    console.log("REAL BROWSER (intercepted HTTP fixture): "+n+"/"+n+" checks, "+load+" page loads");
    console.log("Physical device/QR scanner: NOT RUN.");
  } catch(e){if(/ERR_BLOCKED_BY_ADMINISTRATOR|ERR_ACCESS_DENIED/.test(e.message)){console.log("BROWSER BLOCKED: "+e.message);process.exitCode=2;}else{console.error("BROWSER FAILED",e);process.exitCode=1;}}finally{await b.close();}
}
if(process.argv.includes("--browser")) browser().catch(e=>{console.error(e);process.exitCode=1;});
else console.log("BROWSER NOT RUN (use --browser)");
