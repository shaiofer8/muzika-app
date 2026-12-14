---
id: SPEC-offline-shell-recovery
companions: [SPEC-device-fit, SPEC-seo-share-preview]
sources: [service-worker.js, tests/mz204-pwa.test.js]
---

> **Canonical contract**, written before implementation (see `CLAUDE.md`).
> Written 2026-12-14. Trigger: owner report from a real phone.

# Offline shell recovery

## Why

On 2026-12-14 the owner's Google Play app opened to a blank screen. The website opened fine in Chrome on the same phone, and clearing the app's storage fixed it. So the service worker's shell cache inside the app's WebView was damaged (some shell files gone, the worker still registered).

The MZ-204/MZ-222 rule "a controlled shell cache miss fails closed (503)" then made the damage permanent: the cached `index.html` loads, every missing shell file answers 503, the page never boots, and nothing ever repairs the cache. The Android wrapper shows no error, so the player sees a blank screen until they clear storage by hand. A player who hits this will most likely uninstall.

## Capabilities

- **CAP-1: Detect a damaged shell cache**
  - **intent:** On an app navigation, the worker checks that every `APP_SHELL` file is present in the current versioned cache before serving the cached `index.html`.
  - **success:** A complete cache is served exactly as before (no network request, offline works).

- **CAP-2: Self-repair online, without mixing versions**
  - **intent:** If the current cache is incomplete, the worker deletes that whole cache, serves the navigation from the network, and rebuilds the cache in the background with the normal atomic install. Shell assets requested while the current cache is missing or incomplete also come from the network. Because the damaged cache is discarded as a whole, a page never mixes cached files with network files.
  - **success:** With one shell file evicted and the network up, the next app launch loads from the network (200), the damaged cache is gone or rebuilt complete, and the launch after that is served from the rebuilt cache.

- **CAP-3: Honest failure offline**
  - **intent:** If the cache is damaged and the network is down, the navigation still answers the explicit offline 503 page, never a broken half-shell.
  - **success:** Offline plus damaged cache gives 503 "Offline" for the navigation.

## Constraints

- A complete cache keeps every current guarantee: no network for shell files, no query-string shell fetches from the network, versioned single cache, no `skipWaiting`/`clients.claim`, unrelated caches untouched.
- Repair never reads or writes a cache whose name does not start with `CACHE_PREFIX`.
- `CACHE_NAME` goes up one version (v46 to v47) so every installed client picks up the new worker.
- No change to the Android wrapper in this spec; it needs a Play release, which is the owner's call.

## Non-goals

- An error page with a retry button inside the Android app (needs a Play release; separate spec).
- Changing the language-pack (lazy) caching rules.

## Success signal

No new blank-screen reports; Play uninstall rate does not rise after the release.

## Assumptions

- The damage seen on the owner's phone was partial eviction of Cache Storage while the worker registration survived. Not verified on the device beyond "clear storage fixed it".
