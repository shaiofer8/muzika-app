// service-worker.js -- offline-first cache for the PWA/TWA wrapper (MZ-204 hardening).
// Rules: (1) only caches whose name starts with CACHE_PREFIX belong to Muzika;
// (2) the shell is installed atomically into ONE versioned cache - a partial install
// fails and leaves the previous worker + cache untouched; (3) a new worker waits until
// the old pages are closed (no skipWaiting/claim), so a page never mixes JS versions;
// (4) only same-origin GETs for the shell and songs/<lang>.js are handled - media,
// analytics, ranges and any other cross-origin traffic go straight to the network.
const CACHE_PREFIX = "muzika-app-";
const CACHE_NAME = "muzika-app-v61"; // the single shell-version reference (must start with CACHE_PREFIX)
const APP_SHELL = [
  "/",
  "/index.html",
  "/style.css",
  "/i18n.js",
  "/lang.js",
  "/app.js",
  "/musicProvider.js",
  "/challenge.js",
  "/shuffleEngine.js",
  "/analytics.js",
  "/ads.js",
  "/score.js",
  "/gameModes.js",
  "/gameModesAdapter.js",
  "/eventPacks.js",
  "/sessionStore.js",
  "/gameFinale.js",
  "/markets.js",
  "/qr.js",
  "/shareCard.js",
  "/gameFinale.css",
  "/theme.css",
  "/share.js",
  "/songs/he.js",
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];
// Lazy language packs: cached only after the player actually opened that language
// (at most one file per supported language, never bulk-precached).
const SUPPORTED_LANGS = ["he", "en", "ar", "de", "es", "fr", "hi", "it", "ja", "ko", "pt", "ru", "tr", "vi", "zh"];
const SONG_PACKS = new Set(SUPPORTED_LANGS.map((lang) => "/songs/" + lang + ".js"));
const APP_NAVIGATION = new Set(["/", "/index.html"]);

// STABLE-KEY POLICY (MZ-222). Cache keys for the shell and language packs are ALWAYS
// origin + pathname, never the raw request URL, so a query string can neither miss the
// version-matched shell nor create extra entries (one entry per supported language path).
//  - harmless cache-busting query (only v/ver/version/cb/t/ts/_ with a short token value):
//    ignored for the key; the canonical entry is served.
//  - any other query on a SHELL file: rejected (400) - never fetched from the network, so an
//    older controlled client can never pull a shell from a newer/mismatched deploy.
//  - any other query on a language pack: passed straight to the network, never cached.
//  - a damaged shell is repaired from the same verified generation before HTML is served (and on a later asset miss);
//    assets never fall back to unverified network bytes. A newer live generation retires the damaged worker.
//  - only app entry navigations are intercepted; preserve their original query URL.
//  - paths outside the shell/supported packs, non-GET, Range and cross-origin are not intercepted.
const HARMLESS_QUERY_KEYS = ["v", "ver", "version", "cb", "t", "ts", "_"];
function queryKind(url) {
  if (!url.search) return "none";
  let ok = true;
  url.searchParams.forEach((val, key) => {
    if (HARMLESS_QUERY_KEYS.indexOf(key) === -1 || !/^[A-Za-z0-9._-]{1,32}$/.test(val)) ok = false;
  });
  return ok ? "harmless" : "unknown";
}
function canonicalKey(url) { return url.origin + url.pathname; }

function offlineResponse() {
  return new Response("Offline - the app could not be loaded. Reconnect and reload.", {
    status: 503,
    statusText: "Offline",
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// Pages shown instead of the app (SPEC-offline-shell-recovery CAP-4). Self-contained, Hebrew + English,
// never a blank screen: the Android wrapper has no error UI of its own.
const PAGE_STYLE = "body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0f1f;color:#f4f1ff;" +
  "font:18px/1.5 system-ui,sans-serif;text-align:center;padding:24px;box-sizing:border-box}" +
  "h1{font-size:26px;margin:0 0 8px}button{margin-top:20px;font:inherit;font-weight:700;padding:14px 32px;border:0;border-radius:999px;background:#c3b1ff;color:#13102a}";
function servicePage(title, en, he, script) {
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<title>Muzika - " + title + "</title><style>" + PAGE_STYLE + "</style></head><body><main><h1>" + title + "</h1><p>" + en + "</p>" +
    '<p dir="rtl" lang="he">' + he + '</p><button id="retry" type="button" onclick="location.reload()">Try again · נסו שוב</button></main>' +
    "<script>" + script + "</script></body></html>";
  return new Response(html, { status: 503, statusText: title, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
function offlinePage() {
  return servicePage("Offline", "The game could not be loaded. Check the connection and try again.",
    "המשחק לא נטען. בדקו את החיבור ונסו שוב.", "addEventListener('online',function(){location.reload()});");
}
function updatingPage() {
  // Reloads by itself at most twice per tab session, so a failed retirement can never loop.
  return servicePage("Updating", "A new version is being installed.", "גרסה חדשה מותקנת.",
    "try{var k='muzika-sw-retire',n=+(sessionStorage.getItem(k)||0);if(n<2){sessionStorage.setItem(k,n+1);setTimeout(function(){location.reload()},400)}}catch(e){}");
}

function installShell() {
  return caches.open(CACHE_NAME).then((cache) =>
    Promise.allSettled(
      APP_SHELL.map((url) =>
        Promise.resolve().then(() => fetch(new Request(url, { cache: "reload" }))).then((res) => {
          if (!res || !res.ok) throw new Error("shell fetch failed: " + url);
          return cache.put(url, res);
        })
      )
    ).then((results) => {
      const failure = results.find((result) => result.status === "rejected");
      // Wait until every write has settled before deleting the failed new cache.
      if (failure) return caches.delete(CACHE_NAME).then(() => { throw failure.reason; });
    })
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(installShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.indexOf(CACHE_PREFIX) === 0 && k !== CACHE_NAME) // never touch unrelated caches
          .map((k) => caches.delete(k))
      )
    )
  );
});

// SPEC-sw-health-telemetry CAP-1: outcome counters kept in the worker's own IndexedDB (never Cache Storage,
// so cache cleanup cannot touch them), one aggregated record per outcome per day, at most TELE_MAX records.
// The page drains them on its next good start (CAP-3). Every call is best effort and never affects recovery.
const TELE_DB = "muzika-sw-telemetry";
const TELE_STORE = "outcomes";
const TELE_PENDING = "claimed"; // batches handed to a page, kept until that page acknowledges them
const TELE_CLAIM_MS = 60000;   // an unacknowledged batch returns to the queue after this
const TELE_MAX = 50;
const SW_TOKEN = CACHE_NAME.slice(CACHE_PREFIX.length); // e.g. "v55"
function teleDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined" || !indexedDB) { reject(new Error("no indexedDB")); return; }
    const req = indexedDB.open(TELE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TELE_STORE)) db.createObjectStore(TELE_STORE, { keyPath: "key" });
      if (!db.objectStoreNames.contains(TELE_PENDING)) db.createObjectStore(TELE_PENDING, { keyPath: "token" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function teleTx(db, mode, work, stores) {
  return new Promise((resolve, reject) => {
    const names = stores || [TELE_STORE];
    const tx = db.transaction(names, mode);
    const st = names.map((n) => tx.objectStore(n));
    let out;
    Promise.resolve(work(...st)).then((v) => { out = v; }, reject);
    tx.oncomplete = () => { db.close(); resolve(out); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
function note(type, fields, event) {
  const f = fields || {};
  const day = new Date().toISOString().slice(0, 10);
  const key = [SW_TOKEN, type, f.result || "", f.trigger || "", day].join("|"); // records of each worker version stay apart
  const work = teleDb().then((db) => teleTx(db, "readwrite", async (store) => {
    const prev = await reqP(store.get(key));
    if (!prev) {
      const count = await reqP(store.count());
      if (count >= TELE_MAX) return; // bounded: a broken device cannot grow the store
    }
    const rec = prev || { key, sw: SW_TOKEN, type, result: f.result || null, trigger: f.trigger || null, missing: 0, count: 0 };
    rec.count += 1;
    if (typeof f.missing === "number") rec.missing = Math.max(rec.missing, f.missing);
    store.put(rec);
  })).catch(() => {});
  if (event && typeof event.waitUntil === "function") { try { event.waitUntil(work); } catch (_) { /* response already sent */ } }
  return work;
}
// Atomic claim: one transaction moves every queued record into a claimed batch with a fresh token, so two pages
// draining at once never receive the same counts. Increments recorded after the claim start new records.
// A batch nobody acknowledged within TELE_CLAIM_MS (page closed mid-delivery) is merged back first.
function teleTake() {
  const token = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  return teleDb().then((db) => teleTx(db, "readwrite", async (store, pending) => {
    const now = Date.now();
    for (const batch of await reqP(pending.getAll())) {
      if (now - batch.t < TELE_CLAIM_MS) continue;
      for (const r of batch.records) {
        const cur = await reqP(store.get(r.key));
        if (cur) { cur.count += r.count; cur.missing = Math.max(cur.missing, r.missing); store.put(cur); } else store.put(r);
      }
      pending.delete(batch.token);
    }
    const records = await reqP(store.getAll());
    if (!records.length) return { token: null, records: [] };
    for (const r of records) store.delete(r.key);
    pending.put({ token, t: now, records });
    return { token, records };
  }, [TELE_STORE, TELE_PENDING])).catch(() => ({ token: null, records: [] }));
}
// The page confirms which records it handed to the provider. Those are dropped; any it could not hand over go back
// to the queue. A token is honoured once; an unknown or already used token changes nothing.
function teleAck(token, sentKeys) {
  if (typeof token !== "string") return Promise.resolve();
  const sent = new Set(Array.isArray(sentKeys) ? sentKeys : []);
  return teleDb().then((db) => teleTx(db, "readwrite", async (store, pending) => {
    const batch = await reqP(pending.get(token));
    if (!batch) return;
    pending.delete(token);
    for (const r of batch.records) {
      if (sent.has(r.key)) continue;
      const cur = await reqP(store.get(r.key));
      if (cur) { cur.count += r.count; cur.missing = Math.max(cur.missing, r.missing); store.put(cur); } else store.put(r);
    }
  }, [TELE_STORE, TELE_PENDING])).catch(() => {});
}
self.addEventListener("message", (event) => {
  const data = event.data || {};
  const port = event.ports && event.ports[0];
  if (data.type === "mz-version" && port) {
    port.postMessage({ sw: SW_TOKEN }); // lets the boot watchdog stamp a stalled boot with this worker's version
  } else if (data.type === "mz-telemetry-take" && port) {
    const work = teleTake().then((claim) => port.postMessage({ sw: SW_TOKEN, token: claim.token, records: claim.records }));
    if (typeof event.waitUntil === "function") event.waitUntil(work);
  } else if (data.type === "mz-telemetry-ack") {
    const work = teleAck(data.token, data.sent).then(() => { if (port) port.postMessage({ ok: true }); });
    if (typeof event.waitUntil === "function") event.waitUntil(work);
  }
});
function repairOutcome(e) {
  if (!e) return "ok";
  if (e.generation) return "generation";
  if (/timed out|aborted/.test(String(e.message))) return "timeout";
  if (self.navigator && self.navigator.onLine === false) return "offline";
  return "failed";
}

// One repair at a time. A page only receives cached HTML when every REQUIRED shell file is present.
// A deployed shell change must bump CACHE_NAME (the existing release invariant); repair only writes
// network bytes after the live worker proves the same generation.
const OPTIONAL_SHELL = new Set(["/", "/manifest.json", "/icons/icon-192.png", "/icons/icon-512.png"]);
const REQUIRED_SHELL = APP_SHELL.filter((url) => !OPTIONAL_SHELL.has(url));
const REPAIR_TIMEOUT_MS = 20000;
const WORKER_URL = (self.location && self.location.pathname) || "/service-worker.js";
let repairInFlight = null;
async function missingShell(cache, list) {
  const files = list || APP_SHELL;
  const hits = await Promise.all(files.map((url) => cache.match(url)));
  return files.filter((_, i) => !hits[i]);
}
// Each repair owns an AbortController. On timeout the controller aborts every request of that repair
// (headers and body), and the repair checks the signal before it writes, so a timed-out repair can
// never write late or race a newer repair.
function newAbort() {
  if (typeof AbortController === "function") return new AbortController();
  const stub = { signal: { aborted: false }, abort() { stub.signal.aborted = true; } };
  return stub;
}
function withTimeout(promise, ms, controller) {
  if (typeof setTimeout !== "function") return promise;
  let timer;
  const expiry = new Promise((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error("repair timed out")); }, ms);
  });
  return Promise.race([promise, expiry]).finally(() => { if (typeof clearTimeout === "function") clearTimeout(timer); });
}
function checkLive(signal) {
  if (signal.aborted) throw new Error("repair aborted");
}
function repairRequest(url, cacheMode, signal) {
  const init = { cache: cacheMode, redirect: "error" };
  if (typeof AbortSignal === "function" && signal instanceof AbortSignal) init.signal = signal;
  return new Request(url, init);
}
async function networkWorkerSource(signal) {
  const res = await fetch(repairRequest(WORKER_URL, "no-store", signal));
  if (!res || !res.ok || res.type === "opaque") throw new Error("worker version unavailable");
  const source = await res.text();
  checkLive(signal);
  const match = /^const CACHE_NAME = "([^"]+)";/m.exec(source);
  if (!match) throw new Error("worker version unreadable");
  if (match[1] !== CACHE_NAME) { const e = new Error("different shell generation"); e.generation = true; throw e; }
  return source;
}
async function fetchComplete(url, signal) {
  const res = await fetch(repairRequest(url, "reload", signal));
  if (!res || !res.ok || res.type === "opaque") throw new Error("repair fetch failed: " + url);
  // Read the whole body before anything is written, so a dropped connection never stores half a file.
  const body = await res.arrayBuffer();
  checkLive(signal);
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}
function repairShell(cache, trigger, event) {
  if (repairInFlight) return repairInFlight;
  let missingCount = 0;
  const controller = newAbort();
  const signal = controller.signal;
  const run = withTimeout((async () => {
    const missing = await missingShell(cache);
    checkLive(signal);
    if (!missing.length) return;
    missingCount = missing.length;
    const versionBefore = await networkWorkerSource(signal);
    const responses = await Promise.all(missing.map((url) => fetchComplete(url, signal)));
    // Reject a deployment that changes the worker during this recovery.
    if (await networkWorkerSource(signal) !== versionBefore) throw new Error("deployment changed during repair");
    // Last gate: no await between this check and starting the writes, so a timer cannot slip in between.
    checkLive(signal);
    const writes = await Promise.allSettled(missing.map((url, i) => {
      try { return cache.put(url, responses[i]); } catch (e) { return Promise.reject(e); }
    }));
    if (writes.some((r) => r.status === "rejected") || (await missingShell(cache)).length) {
      throw new Error("shell repair incomplete");
    }
  })(), REPAIR_TIMEOUT_MS, controller).then(
    () => { if (missingCount) note("repair", { result: "ok", trigger, missing: missingCount }, event); },
    (e) => { note("repair", { result: repairOutcome(e), trigger, missing: missingCount }, event); throw e; }
  ).finally(() => { if (repairInFlight === run) repairInFlight = null; });
  repairInFlight = run;
  return run;
}
// A newer generation is live and this damaged one cannot be completed without mixing deploys.
// Retire this registration: the next load bypasses it, loads from the network and registers the new worker.
async function retireForNewGeneration(event) {
  note("retire", {}, event); // never awaited: telemetry must not delay recovery
  try { await caches.delete(CACHE_NAME); } catch (_) { /* nothing to clean */ }
  try { if (self.registration && self.registration.unregister) await self.registration.unregister(); } catch (_) { /* best effort */ }
  return updatingPage();
}
async function handleNavigation(request, event) {
  const offline = () => { note("offline_page", {}, event); return offlinePage(); };
  try {
    const cache = await caches.open(CACHE_NAME);
    if (repairInFlight) await repairInFlight.catch(() => {});
    if ((await missingShell(cache, REQUIRED_SHELL)).length) {
      try { await repairShell(cache, "navigation", event); } catch (e) { if (e && e.generation) return retireForNewGeneration(event); }
      if ((await missingShell(cache, REQUIRED_SHELL)).length) return offline();
    } else if (event && typeof event.waitUntil === "function" && (await missingShell(cache)).length) {
      // Only optional files (icons, manifest, "/" alias) are gone: open the app now, repair them in the background.
      event.waitUntil(repairShell(cache, "background", event).catch(() => {}));
    }
    const hit = (await cache.match(request, { ignoreSearch: true })) || (await cache.match("/index.html"));
    return hit || offline();
  } catch (_) { return offline(); }
}

function handleAsset(request, url, event) {
  const isPack = SONG_PACKS.has(url.pathname);
  const isShell = APP_SHELL.indexOf(url.pathname) !== -1;
  const kind = queryKind(url);
  if (kind === "unknown") {
    if (isPack && !isShell) return fetch(request).catch(() => offlineResponse()); // pass through, never cached
    return Promise.resolve(new Response("Bad request", { status: 400, headers: { "Cache-Control": "no-store" } }));
  }
  const key = canonicalKey(url);
  return caches.open(CACHE_NAME).then((cache) =>
    cache.match(key).then((hit) => {
      if (hit) return hit;
      // Controlled shell misses cannot be repaired with unversioned network bytes safely.
      if (!isPack || isShell) {
        // Evicted after the page loaded: repair from the same verified generation, never raw network bytes.
        return repairShell(cache, "asset", event).catch(() => {}).then(() => cache.match(key)).then((repaired) => repaired || offlineResponse());
      }
      return fetch(new Request(key)).then(async (res) => {
        if (res && res.ok && res.type !== "opaque") {
          // Keep the fetch event alive until the cache write settles. Online playback
          // can still use the response if persistence fails; offline will fail honestly.
          try { await cache.put(key, res.clone()); } catch (_) { /* no cached copy promised */ }
        }
        return res;
      });
    })
  ).catch(() => offlineResponse());
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.get("range")) return; // media / partial content: never from the shell cache
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // YouTube, analytics, fonts, ...
  if (request.mode === "navigate") {
    if (!APP_NAVIGATION.has(url.pathname)) return;
    event.respondWith(handleNavigation(request, event));
    return;
  }
  if (APP_SHELL.indexOf(url.pathname) === -1 && !SONG_PACKS.has(url.pathname)) return;
  event.respondWith(handleAsset(request, url, event));
});
