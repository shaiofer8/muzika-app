---
id: SPEC-viral-loop-phase1
companions: [spec-viral-loop-v4, spec-share-card-v4, spec-growth-sharing, spec-growth-markets, spec-funnel-attribution, spec-analytics]
sources: [owner request 2026-12-28 ("ממש את השלב הראשון בלבד: כרטיס תוצאה לשיתוף עם קישור עמוק מודפס בתוך התמונה, ואת אירועי המדידה של השיתוף"), viral loop spec v4.0 sections 7.1, 8, 12, 16, 18, appendices A-C]
---

# Viral loop v4.0, phase 1: deep link printed in the card, share measurement

## Why

Spec v4.0 makes phase 1 the first milestone: a result card that shares in one tap, a deep link to the same round that is printed inside the picture (WhatsApp can drop the text next to an image), and share measurement with a market id. Most of phase 1 was already live before this change (PR #36 growth v3.0, PR #37 Android v15, PR #41 card after the v4.0 mockup, PR #42 plum and lilac). A code review on 2026-12-28 found two gaps against the owner's phase 1 request:

1. The picture printed only the site address (`muzika.sofrimyamim.com`). The challenge link lived only in the QR and in the message text. A friend who got only the image and typed the address landed on the home page, not on the same songs.
2. The share events did not carry several facts that v4.0 appendix B asks for: the score and card design on the share tap, whether the challenge link opened in the app, and the score of the invited friend's first game. The time from the result to the share tap (section 7, "time to share") was not measured.

## Capabilities

- **CAP-1 Short deep link inside the picture.** On a challenge or daily-songs card, the picture prints the short form of the same challenge link on two lines: `muzika.sofrimyamim.com` and `/?c=<code>`. The code holds exactly the fields of the full link and nothing else: `<seed base36>.<lang>.<v>[.n<pool base36>][.d<decade/10>][.k][.b<score to beat base36>][.m<country>]`, at most 40 characters (example: `/?c=21i3v9.he.1.nds.bc.mIL`). A head script in `index.html`, run before every other script, turns `?c=` into the full query (`seed, lang, v, n, d, k, b, m`) plus `utm_source=share&utm_medium=card`, so language, market, challenge banner, analytics and the funnel read it like any challenge link. Strict format; anything else is dropped and the page opens as a normal game. A full `seed=` link wins over `c`. Other parameters (`source=pwa`, `ir=1` from the Android app) stay. The message text and the QR keep the full link (it already works in the released Android app v15).
- **CAP-2 Share measurement params (additive, taxonomy stays v2).**
  - `share_clicked` on a result-card share: `kind` (challenge, daily, plain), `score` (winning score), `card_variant` (`plum_v4`), `ms_since_finish` (ms from the end of the match to the tap, up to one hour).
  - `challenge_link_opened`: `has_app` (opened inside the Android app) and `medium` (`card` for the printed link).
  - `challenge_match_completed`: `score` (winning score of the game played from the link).
  - New medium `card` in `install_attributed`, `challenge_match_completed`, the Play store referrer and the Android link gate.
  - Every event already carries `market` and `ui_lang` (REQ-21, unchanged).
- **CAP-3 Android link gate.** `LinkGate` lets `c` through with the same strict format, and accepts `utm_medium=card`, so the printed link that opens the app reaches the page. Code and JVM unit test only; ships with the next Android build.

## Mapping to v4.0 appendix B

| v4.0 event | In the product | Note |
|---|---|---|
| round_completed (score, lang, pack, source) | `match_completed` (teams, trigger) | Team game; the score goes on `share_clicked` and `challenge_match_completed`. |
| share_clicked (score, lang, cardVariant) | `share_clicked` + kind, score, card_variant, ms_since_finish | lang = `ui_lang` on every event; the song pool follows the interface language. |
| share_completed (channel) | `share_native_resolved`, `share_bridge_opened`, `share_channel_opened`, `link_copied`, `share_copied` | No event is named "completed": MZ-102 rule, the app cannot know a message was sent. |
| challenge_opened (challengeId, hasApp) | `challenge_link_opened` + has_app, medium | No challenge id or seed is sent (spec-analytics CAP-3, MZ-205). |
| install_attributed (challengeId, lang, channel) | `install_attributed` (medium, has_challenge) | Same privacy rule; lang = `ui_lang`. |
| first_round_done (challengeId, score) | `challenge_match_completed` (role, medium) + score | |
| market_detected, market_switched | as named | Already live. |

## Constraints

- The owner's standing decisions win over v4.0 where they differ: team winning score (no 4/5, no emoji rows), no "only 1 in 10", the muzika.sofrimyamim.com domain (not muzika.party/c/...), QR in the card, no monetization code.
- No song title, artist, team name, seed or challenge id in any event or in the printed link beyond the challenge fields themselves.
- No new shell file: the expander is inline in `index.html`; the service worker shell version moves to `muzika-app-v59`.
- No server: the short link is an encoding of the existing public challenge fields, not a stored id.

## Non-goals

- A same-round link for a plain (non-challenge) game. A plain game is not reproducible today (random order plus each device's recent-songs memory), so its card keeps the site address. Making every game reproducible is a product decision for the owner.
- Story (1080x1920) and landing (1200x630) card sizes, card experiments.
- A `share_completed` event, a challenge id, a new funnel report section.
- Building or releasing a new Android version.

## Success signal

GA4 shows `install_attributed` and `challenge_link_opened` with `medium=card` (people who reached the game from the picture alone), and the share rate, installs per share and time to share can be read per market from `share_clicked` (kind, score, ms_since_finish), `challenge_link_opened` (has_app, medium) and `challenge_match_completed` (score).

## Assumptions

- The two link lines stay readable in a WhatsApp preview at 32 to 42 px. Checked with a canvas stub, not in a real browser or on a phone.
- Until the next Android build ships, a printed short link that the released app v15 intercepts opens the home page (v15's link gate drops `c`). An address typed into the browser bar usually opens in the browser, not the app, so the main path (type the printed link) works on the live site.
