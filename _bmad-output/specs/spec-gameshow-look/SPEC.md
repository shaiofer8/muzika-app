---
id: SPEC-gameshow-look
companions: [spec-main-screen-fit, spec-player-controls, spec-player-inline-fix, spec-two-team-clarity, spec-growth-markets]
sources: [owner choice 2026-12-26 ("כן, שעשועון ואז ערכות"), design canvas "TV game show" direction, owner iPhone screenshot 2026-12-26]
---

# TV game show look, built on swappable theme tokens

## Why

The owner found the current look unattractive (2026-12-25) and picked the "TV game show" direction from the design canvas as the one base look of the app. A single look keeps one face for the brand: store screenshots, the share card and the QR all look the same, and someone who gets a challenge link recognises it. The two other directions (party stage, clean vinyl) come later as themes ("ערכות") that a host picks before a game or that are drawn per game, so the look must be built on tokens a later theme can swap.

The same day the owner sent an iPhone screenshot of the live site sitting on "Loading the song…" while YouTube showed its own play button. That is iOS blocking autoplay with sound in a new cross-origin iframe (expected, not a regression of PR #35), but the app waited the full 8 s watchdog before telling the host to tap ▶.

## Capabilities

- **CAP-1 Theme tokens.** One stylesheet, `theme.css`, loaded after `style.css` and `gameFinale.css`. It defines every colour, the display font, radii and button depth as `--mz-*` tokens on `:root` (and `:root[data-theme="gameshow"]`), maps the existing `style.css` variables onto them, and styles components only through tokens. A later theme is a block that redefines the tokens under `:root[data-theme="<name>"]`.
- **CAP-2 Game show look.** Navy stage, gold accents, white "host card" for the song, gold-framed scoreboard with big score digits, chunky gold "Next" button with a pressed edge, Secular One display font (Hebrew and Latin; other scripts fall back to the existing Rubik/Noto stack). Every existing control keeps its place and function: team +1, next, pause, share, songs of the day, challenge, remove song, open in YouTube, decade filter, kids toggle, language and country picker, score modal, finale.
- **CAP-3 Large screens.** From 1100 px wide (TV, laptop on a TV) the round screen uses two columns: the player on one side, song, scoreboard and controls on the other, with score digits sized to read across a room.
- **CAP-4 Faster honest prompt on iPhone/iPad.** On iOS, once the YouTube frame has loaded and no "playing" event arrived within 2.5 s, the app reports the start as blocked and shows the existing "tap ▶ in the player, or Retry" state, instead of "Loading…" for 8 s. Other platforms keep the 8 s watchdog.
- **CAP-5 Release.** Service worker cache bumped and `theme.css` added to the app shell, so installed users get the new look on the next visit. Browser `theme-color` follows the stage colour.

## Constraints

- No markup changes to the game screen, no new JS for layout, no new i18n strings. `score.js`, `app.js` DOM contracts stay as they are.
- The main screen keeps fitting without scrolling on the phone sizes in `tests/mz311-fit-screen.test.js` (all six languages), the player keeps ≥ 200 px and 16:9, touch targets stay ≥ 44 px.
- Text contrast ≥ 4.5:1 (gold #FFC529 on navy #0F2A78 is about 9:1; navy on gold the same).
- RTL and LTR both work (logical properties only).
- The share card keeps its own purple and gold identity (`spec-growth-markets`: unchanged).
- Android: no app rebuild. The TWA's splash and status bar colours stay until the next Android build.

## Non-goals

- Building the party stage and vinyl themes, or a theme picker (next step, after this is live).
- Replacing emoji icons in buttons, or changing copy.
- Any change to scoring, modes, sharing or analytics behaviour.

## Success signal

On an iPhone the round screen reads as a TV game show at first glance, scores are readable from across a room on a TV, nothing scrolls on common phones, and a blocked autoplay on iPhone asks for the tap within about 3 s of the player loading.

## Assumptions

- The 2.5 s iOS prompt is based on WebKit's documented autoplay policy; not checked on a device. If YouTube does start on its own on some iOS build, the "playing" event clears the prompt as before.
- Secular One loads from Google Fonts with the existing font request; if it fails, the display text falls back to Rubik.
