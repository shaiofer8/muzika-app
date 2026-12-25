---
id: SPEC-player-inline-fix
companions: [spec-main-screen-fit, spec-music-provider-abstraction, spec-song-shuffle]
sources: [owner report 2026-12-25, iPhone screenshot of the live site]
---

# Player stays inline, keeps its size, and starts from the host's tap

## Why

On the live site (iPhone, 2026-12-25) the owner reported three problems on the round screen: the YouTube player is squashed into a thin strip, playback does not start on its own, and tapping the player jumps out to YouTube. The causes in code:

1. `spec-main-screen-fit` CAP-1 lets the video frame shrink to 80-100 px tall at full width. That breaks 16:9 and puts the player under YouTube's documented 200x200 minimum, so the title link and "Watch on YouTube" sit on top of the play button. A tap there opens YouTube.
2. The embed URL has no `playsinline=1`, so iOS may hand playback to its own full-screen player or the YouTube app.
3. Mobile browsers block autoplay with sound in a new cross-origin iframe. "Retry" built a new iframe, which hits the same block every time.

## Capabilities

- **CAP-1 True 16:9 player.** The video frame keeps 16:9 at full width and never shrinks. On short screens the page scrolls instead of squashing the player.
- **CAP-2 Inline playback.** Every embed URL carries `playsinline=1`.
- **CAP-3 Retry from the tap.** When autoplay was blocked and the player is loaded, Retry sends `playVideo` to that player inside the tap and restarts the start watchdog. Only when no player is loaded does Retry build a new iframe.
- **CAP-4 Honest hint.** The "playback did not start" message (Hebrew, English) tells the host to tap ▶ in the player or Retry.

## Constraints

- Still at most one iframe at a time; no extra network calls; no new dependency (no full IFrame API script).
- Watchdog stays bounded: a failed Retry returns to the retry state, never a loop.

## Non-goals

- No visual redesign of the game screen (separate decision by the owner).
- No change to what the host sees: the answer is shown to the host by design (`spec-song-shuffle` CAP-2).

## Success signal

On a phone, the player shows at full width in 16:9, a tap on its play button plays in the page, and Retry after a blocked start plays without opening YouTube.

## Assumptions

- Whether iOS counts a `playVideo` message sent inside the tap as a user gesture is not verified on a device. If it does not, the host taps ▶ in the (now full-size) player, which plays inline.
