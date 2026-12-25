---
title: Usable player - own play/pause button, larger video, real playback state
status: draft
created: 2026-12-25
companions: [SPEC-main-screen-fit, SPEC-music-provider-abstraction]
---

# Usable player

## Why
Shai reported (2026-12-25, phone): the YouTube player is small, the song cannot be paused or resumed, and every tap opens YouTube.
Local measurements of the live code:
- At 412x780 the player is 350x100 px. YouTube requires at least 200x200. At 100 px its title, logo, "more videos" and share controls overlap the pause button, and those controls lead to YouTube.
- The game has no pause button. `provider.pause()` / `resume()` exist but nothing calls them.
- YouTube reports the player state in `infoDelivery` messages. The provider listened only for `onStateChange`, which did not arrive, so a playing song was reported as stalled after 8 seconds.

## Capabilities
- **CAP-1 Own play/pause button** next to "Next", at least 52 px, no extra screen height. It never leaves the app.
- **CAP-2 Real playback state.** The provider reads the state from `infoDelivery` / `initialDelivery` as well as `onStateChange`, once per change. Pausing emits `muzika:paused`; timed modes stop counting while paused.
- **CAP-3 Larger video.** The player is at least 200 px tall on every phone (fix/ios-player). Up to 960 px the equalizer icon and the "press play inside the player" hint are hidden; artist and year share a line, and the round badge moves to the card corner.
- **CAP-4 Everything fits without scrolling** (Shai, iPhone screenshot, 2026-12-25), also after "Songs of the day" was added. Up to 960 px the five small actions use two rows: share, daily and challenge as text, then remove-song and YouTube. The host tip is compact and takes the place of the small actions until it is closed. Up to 770 px the page heading is hidden visually and the song title keeps one line. Checked by `tests/mz311-fit-screen.test.js` (10 sizes, 6 languages, with and without the tip).

## Constraints
- No overlay on the player and no blocking of its own controls or links (YouTube terms).
- Web files only; the Android app loads the site, so no new app version is needed.
- Pushing to `main` is a live deploy and needs Shai's approval.

## Non-goals
- Arabic wording for the button's screen-reader label: English is used until the owner supplies one.

## Verification
- Unit: playing, pause, resume, duplicates and stale rounds through `infoDelivery`.
- Browser: 360x640, 360x740, 390x844, 412x780, 412x915: no page scroll, player height, a real pause and resume.
