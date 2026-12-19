---
id: SPEC-sw-health-telemetry
companions: [SPEC-offline-shell-recovery, SPEC-analytics, SPEC-funnel-attribution]
sources: [service-worker.js, analytics.js, index.html]
---

> **Canonical contract**, written before implementation (see `CLAUDE.md`). Draft 2026-12-19.
> Status: implemented 2026-12-19 after the owner's go (service worker `muzika-app-v50`).

# Service-worker health telemetry

## Why

The blank-screen fix (`SPEC-offline-shell-recovery`, service worker `muzika-app-v49`, merge `568634c`) shipped on
2026-12-19, but nothing measures whether it works for real players. GA4 has no event for a failed boot, a damaged
cache, a repair or the offline page, so the only signal today is the Play uninstall rate, which has many causes.
We need counts that answer: how often does the shell cache break, how often does repair succeed, and do players
still get a screen that never boots.

## Capabilities

- **CAP-1: Record service-worker outcomes without a page.** The worker cannot call GA4, and the offline / updating
  pages load no analytics. The worker keeps a small, bounded queue of outcome records in its own IndexedDB store
  (not Cache Storage, so cache cleanup never touches it). One record per outcome:
  - `repair` with `result` in `ok | failed | timeout | generation | offline` and `trigger` in
    `navigation | asset | background`, plus `missing` (count of missing shell files, clamped);
  - `offline_page` (navigation answered with the offline page);
  - `retire` (damaged older generation retired for a newer deploy).
  - **success:** in the real-browser suite each scenario of `mz230` leaves exactly the expected records.

- **CAP-2: Detect a screen that never boots.** An inline watchdog in `index.html` (no dependency on any shell file)
  checks 15 s after start whether the app booted (`window.MuzikaApp` and `window.MuzikaScore`). If not, it sends
  `boot_stalled` { delivery: live } when online and analytics loaded, and always leaves a `localStorage` marker
  (`live` or `1`). The next good start removes the marker and sends `boot_stalled` { delivery: deferred } only when
  the live report was not possible. A player who closes the app before 15 s is not counted.
  - **success:** broken `app.js` gives a live report and no resend; broken `app.js` + `analytics.js` gives exactly one
    deferred report on the next good start; a normal start gives neither.

- **CAP-3: Deliver on the next good start.** When the app boots, `analytics.js` asks the controlling worker for its
  queued records (`postMessage`), sends each as a GA4 event, and the worker deletes only what was acknowledged.
  - **success:** records survive the worker being stopped and restarted; nothing is sent twice; nothing is lost when
    the page closes mid-delivery.

- **CAP-4: Allowlisted, anonymous events.** New allowlist entries in `analytics.js`, same sanitizer as today:
  - `sw_repair` { result: ok|failed|timeout|generation|offline, trigger: navigation|asset|background, missing: n, count: n }
  - `sw_offline_page` { count: n }
  - `sw_retire_generation` { count: n }
  - `sw_status` { sw: short token such as `v50`, controlled: b }, once per good start, so funnels can be split by version
  - `boot_stalled` { delivery: live|deferred }
  - Taxonomy version stays 2: the events are additive and no existing event changes.
  - **success:** no names, URLs, file names, cache names, device ids or song data in any of them.

## Constraints

- No new vendor, tracking id or persistent device identifier; GA4 only (as in `SPEC-analytics`).
- The queue is capped (50 records); oldest dropped first; one aggregated record per outcome type per day, so a broken
  device cannot flood GA4.
- Telemetry never changes recovery behaviour: every telemetry call is wrapped and its failure ignored.
- Bumps `CACHE_NAME` to `muzika-app-v50` and keeps every `mz204` / `mz230` scenario green. The worker's only
  IndexedDB use is its own `muzika-sw-telemetry` database (mz204 test 28).
- Consent: the app has no separate consent gate; telemetry follows `analytics.js` (nothing is sent when
  `MEASUREMENT_ID` is empty). Worker records then stay capped on the device and are never sent.

## Non-goals

- Native Android error reporting (needs a Play release).
- Dashboards beyond GA4 explorations.
- Attributing uninstall changes to the fix.

## Success signal

Two weeks after release, GA4 shows: share of sessions preceded by `boot_failed_before`, `sw_repair` ok vs failed
ratio, and `sw_offline_page` count. Target: `boot_failed_before` under 0.5% of `session_start`, repair success
above 95%. Uninstall trend is read alongside the 7-13 Dec 2026 baseline (30 installs, 20 uninstalls) only.

## Assumptions

- IndexedDB is available to the worker in the Android WebView (it is in current Chromium WebViews).
- GA4 accepts the five new event names without console configuration.
- Players who are offline during the failure come back online later, so delivery on the next good start is enough.
