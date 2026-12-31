---
id: SPEC-ga4-param-names
companions: [SPEC-analytics, SPEC-funnel-attribution, SPEC-viral-loop-phase1]
sources: [analytics.js, score.js, share.js, index.html, service-worker.js]
---

> **Canonical contract**, written before implementation (see `CLAUDE.md`). Written 2026-12-31.

# GA4-safe event parameter names

## Why

GA4 treats an event parameter called `source`, `medium`, `campaign`, `term` or `content` as a manual campaign tag
and uses it as the traffic source of the visit. Our taxonomy sends `source` on `team_point` (where the +1 came from:
`bar`, `popup`) and on every share event (`invite`, `score`, `challenge`), and `medium` on the challenge link and install
events. In Traffic acquisition these show up as visits from "bar", "invite" or "challenge" with medium "(not set)".
They are not visits from anywhere. Worse, they can overwrite the real `utm_source=share` that a shared link carries,
so it is not possible to tell whether sharing brings new players (SPEC-funnel-attribution CAP-1 cannot be read).

## Capabilities

- **CAP-1: rename on the wire**
  - **intent:** `analytics.js` sends `source` as `origin` and `medium` as `link_medium`. Call sites, the allowlist and
    `sanitize()` keep the short names, so no game, share or challenge code changes. The renaming happens in one place
    (`toWire`), for `send()` and for `handoff()` (worker telemetry).
  - **success:** no event that leaves `analytics.js` carries a parameter named in `GA4_RESERVED` (source, medium,
    campaign and its `campaign_*` forms, term, content, click ids, `utm_*`, `page_location`, `page_referrer`). A test
    walks every allowlisted event.

- **CAP-2: taxonomy v3**
  - **intent:** the rename is a contract change, so `tv` goes from 2 to 3. Reports can split old and new rows by `tv`.
    The funnel report accepts v1 to v3.
  - **success:** every emitted event carries `tv: 3`.

- **CAP-3: the share link tag is untouched**
  - **intent:** shared links keep `utm_source=share` and `utm_medium=invite|score|challenge|qr|card|daily`. The short card
    link is expanded with these tags in the inline head script, before `analytics.js` loads, so GA4's first page view
    reads them.
  - **success:** a test checks both, and that the inline script comes before `analytics.js`.

- **CAP-4: the update reaches players**
  - **intent:** `analytics.js` is a cached shell file, so the service worker cache name moves to `muzika-app-v62`.

## Constraints

- No new vendor, identifier or parameter; only two parameter names change.
- GA4 custom definitions, if the owner registers any, use the new names (`origin`, `link_medium`).
- No GA4 or Play Console setting is changed by this work.

## Non-goals

- Rewriting old GA4 data. Rows before the merge keep the wrong sources.
- New events (the mid-game share card is a separate spec).

## Success signal

After the merge, Traffic acquisition no longer lists "bar", "invite" or "challenge" as sources. A visit from a shared
link shows as `share / <medium>`, and the share events carry `origin`.

## Assumptions

- GA4's handling of these parameter names is as documented for manual campaign parameters; the "bar" source seen in
  GA4 matches the score bar's `team_point` value, which supports it.
