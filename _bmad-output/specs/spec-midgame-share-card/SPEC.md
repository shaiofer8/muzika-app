---
id: SPEC-midgame-share-card
companions: [SPEC-growth-sharing, SPEC-viral-loop-phase1, SPEC-share-card-v4, SPEC-redesign-v1, SPEC-ga4-param-names]
sources: [score.js, shareCard.js, i18n.js, style.css, theme.css, analytics.js, service-worker.js]
---

> **Canonical contract**, written before implementation (see `CLAUDE.md`). Written 2026-12-31.

# Offer the result card during a match, not only at its end

## Why

The result card (picture, short link, QR) is offered only on the finale screen, which appears when a team reaches
the match target. The default target is "none", so most matches never reach a finale and the card is never offered.
Sharing from the score popup exists but is buried in a dialog. The loop needs one light, well-timed offer while the
group is still playing.

## Capabilities

- **CAP-1: one quiet offer per match**
  - **intent:** right after the host gives a point (+1) from the fifth song on, a slim strip appears in the match row under the team bar,
    beside "undo" (the row already exists once a point is scored, so "next" does not move):
    a share button ("Share the score so far") and a close button. It never covers the player, the song or the +1
    buttons, takes no focus, and plays no sound.
  - **undo never moves:** the strip appears right after a +1, exactly when a host may want to undo a wrong point, so
    "undo" and "next" keep their exact place (RTL and LTR, iPhone SE, the longest translations). With no status line in
    the row the strip takes the free space after "undo"; with a status line ("Match 2", target) the strip takes the
    status line's place while it shows, and the status line comes back when it goes. The strip is one line, the height
    of "undo", and a long label ends with "…" (its full text is the button's title). Checked by MZ-351 (browser) and
    VM case 46.
  - **when, and why then:** a +1 is the moment the host is already looking at the phone and the group just reacted; by
    the fifth song there is a score worth showing and the group has settled into the game. Showing it as a song starts
    would compete with listening.
  - **success:** in a match, the strip appears at most once. It goes away when the host taps close, after a share, when
    the second song after it starts (hosts tap +1 and then "next" at once, so it stays through one song), when the match ends (the finale takes over) or when the scores are reset.

- **CAP-2: not annoying**
  - **intent:** closing the strip in two matches in a row hides it for 7 days on this device (local storage only, no
    identifier). A share resets the count. No strip in a match that already reached the target, or with no points yet.

- **CAP-3: the same card, worded for a match in progress**
  - **intent:** the share button opens the existing share flow (picture, message, link, fallback) with the current
    scores. Before the match ends the card says who leads ("Team 1 leads with 4 points", "Level at 3 points") and the
    message says the game is in progress. The finale card is unchanged. The same wording applies to a share from the
    score popup before the match ends.
  - **success:** plum design and tokens only (no gold); works in all 15 interface languages and right to left.

- **CAP-4: measurement**
  - **intent:** `share_offer_shown` and `share_offer_dismissed` (moment `midgame`, the song number), and
    `share_clicked` carries `moment`: `midgame` (the strip), `popup` (score popup before the end) or `finale`.
  - **success:** mid-game and end-of-match shares can be told apart in GA4.

- **CAP-5: the update reaches players**
  - **intent:** service worker cache name `muzika-app-v63` (v62 is the GA4 parameter-names change; this change merges
    after it, or alone).

## Constraints

- No new file, vendor, identifier or network call. No change to the finale, the challenge links or the ads flow.
- Texts other than he and en need a native reviewer before a store campaign.

## Non-goals

- Changing the default match target.
- An automatic share or an interstitial; the host always taps.

## Success signal

`share_offer_shown` appears in matches with no target, and some `share_clicked` rows carry `moment=midgame`.

## Assumptions

- A fifth song with a point scored is reached in most real party matches; if not, the threshold is one constant.
