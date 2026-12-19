---
id: SPEC-offline-shell-recovery
companions: [SPEC-device-fit, SPEC-seo-share-preview, SPEC-test-suite-health]
sources: [service-worker.js, tests/mz204-pwa.test.js, tests/mz225-product.test.js, tests/mz230-sw-recovery.test.js]
---

> **Canonical contract.** First written 2026-12-14 (PR #27), rewritten 2026-12-18 for the PR #28 design after an
> independent review (Codex CLI; Gemini quota was exhausted) and real-browser tests. PR #27 is superseded and must not be merged.

# Offline shell recovery

## Why

On 2026-12-14 the owner's Google Play app opened to a blank screen. The website opened fine in Chrome on the same
phone, and clearing the app's storage fixed it. The service worker's shell cache inside the app's WebView was damaged
(some shell files gone, the worker still registered). The old rule "a controlled shell miss fails closed (503)" made
that damage permanent, and the Android wrapper shows no error, so the player saw a blank screen until they cleared
storage by hand.

## Capabilities

- **CAP-1: Detect a damaged shell cache.** On every app navigation the worker checks that every *required* shell file
  is in the current versioned cache. Required = `APP_SHELL` minus `OPTIONAL_SHELL` (`/`, `/manifest.json`, the two
  icons). A complete cache is served with no network request except the generation check described in CAP-2.
  - **success:** a complete cache opens offline; an incomplete optional-only cache still opens offline.

- **CAP-2: Repair only the missing files, from the same generation.** If required files are missing, the navigation
  waits for one single-flight repair: fetch the network `service-worker.js` (at `self.location.pathname`) and require
  its `CACHE_NAME` to equal ours, download each missing file completely into memory, re-check the worker generation,
  then write all files and verify. A body that fails mid-download is never written. The repair gives up after 20 s:
  its AbortController cancels every request of that repair, and the signal is checked after each download and right
  before the writes, so a timed-out repair never writes late and never collides with the next repair.
  Asset requests that miss the shell cache (eviction after load) run the same repair before answering.
  - **success:** partial and full deletion both recover on the next launch with no manual step; three windows at once
    share one repair; an evicted asset is served 200 after repair.

- **CAP-3: Retire a damaged cache when a newer version is deployed.** If the network worker has a different
  `CACHE_NAME`, the worker deletes its own damaged cache, unregisters itself, and answers an "Updating" page that
  reloads (at most twice per tab session) so the browser installs the new worker.
  - **success:** damaged old generation + newer deploy boots the app on its own; the old cache is gone.

- **CAP-4: A readable offline page instead of a blank screen.** If the repair cannot finish (offline, network failure,
  timeout), the navigation answers a bilingual (Hebrew + English) HTML page with a "Try again" button that also
  reloads by itself when the device comes back online. Asset misses still answer the plain-text 503.
  - **success:** offline + damaged cache shows the page; reconnecting boots the app.

- **CAP-5: Migration from the production worker (v46).** Clients already on v46 with a damaged cache install the new
  worker in the background on their next online launch (v46 itself cannot be changed). It takes over once every
  window of the app is closed, removes the v46 cache and keeps user data.
  - **success:** damaged v46 with three windows open: new worker installs and waits; after closing all windows and
    reopening, the app boots on the new version, only the new cache remains, localStorage is intact.

## Constraints

- No `skipWaiting` / `clients.claim`; the versioned single cache and the atomic install stay as before.
- Never mix shell generations in one cache: every repaired file is fetched only while the network worker reports the
  same `CACHE_NAME`, checked before and after the downloads.
- Never touch caches whose name does not start with `CACHE_PREFIX`; user data (localStorage, scores, settings) is
  never cleared.
- `CACHE_NAME` goes to `muzika-app-v49` so every installed client picks up the new worker.
- No Android wrapper change (needs a Play release, owner's call).

## Non-goals

- A native error screen in the Android app.
- Changing the lazy language-pack caching rules.
- Protecting against a non-atomic (rolling) hosting deploy; GitHub Pages publishes a commit atomically. Residual risk
  is documented in the PR.

## Success signal

No new blank-screen reports. Uninstall rate is watched against the baseline recorded in `STATUS.md`
(Play, 7-13 Dec 2026: 30 installs, 20 uninstalls); a change is not attributed to this fix without enough data.

## Assumptions

- The damage on the owner's phone was partial eviction of Cache Storage while the registration survived. Not
  verified on the device beyond "clear storage fixed it".

## Rollback

Revert the merge commit on `main` (`git revert -m 1 <merge-sha>`) and push. That restores `service-worker.js` at
`muzika-app-v46`; because the name changes again, every client installs the reverted worker on its next visit.
