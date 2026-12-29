# Redesign v1.0 — implementation notes (2026-12-29)

Companion to `SPEC.md` in this folder. Branch `design/redesign-v1`. What was built, and where it differs from the spec.

## Owner decision that changes G1
YouTube's terms forbid hiding the player or playing audio only. On 2026-12-29 the owner approved this change:
the playback screen keeps the YouTube player **inside it, visible and small** (at least YouTube's minimum
of 200 px high), instead of the click-to-play facade of 7.1. The rest of the spec stands as written.

## Built
| Item | What | Files |
|---|---|---|
| G1 (as changed) | `.player-stage`: a plum card around the visible player. Player 16:9, at least 200 px high, at most 480 px wide (640 px on TV), centered. Under it, our status line (round number, a quiet equalizer while playing, a spinner line while loading, the full-width prompt when playback needs a tap). | `index.html`, `style.css`, `theme.css` |
| G2 | One gold for deep links: `--mz-gold #E8A100`, text `--mz-on-gold #1B0F3D` (7.4:1). `.play-in-app` uses it (it was lilac in theme.css, `#ffd24a` in style.css). The result card draws a gold pill, radius 32, behind the printed link. No other gold anywhere (`#ffd24a`, `#FFC529` searched: none left). | `theme.css`, `style.css`, `shareCard.js` |
| G4 | Masthead: title at the start and the score button at the end on one row; decade, language and kids mode below as quiet muted text (an active kids mode keeps its edge). On phones under 770 px high the title is already hidden visually, so settings and score share one row. The kicker dot is muted. Next stays the only lilac button. | `style.css`, `theme.css` |
| G5 | Checked: title clamps to 2 lines, artist keeps one full line with an ellipsis after it. The round badge used to sit over the host card and covered the first word of the title on 375x667; it moved into the playback screen's status line. | `index.html`, `style.css` |
| G6 | Loading is a muted line with a spinner and a shimmer in the player's place until YouTube paints. On iOS the tap prompt shows 0.6 s after the player loads (was 2.5 s). Retry, offline and unavailable keep the lilac edge. Animations stop under `prefers-reduced-motion`. | `style.css`, `theme.css`, `musicProvider.js` |
| G7 | TV two-column layout kept. The game area and masthead now take the full page width so they line up; the player column holds the playback screen. | `style.css`, `theme.css` |
| Release | Service worker cache `muzika-app-v60`. | `service-worker.js` |

## Left out, and why
- **Facade (7.1 steps 1, 2, 5) and the 7.7 facade tests**: replaced by the owner's decision above. A facade would also cost a tap on every round on desktop and TV, where autoplay works today (tests mz201 and mz225 expect the first song with zero taps).
- **`controls=0`**: with the player visible, iPhone needs YouTube's own play button when it blocks autoplay; hiding the controls would leave nothing to tap.
- **`modestbranding=1`**: YouTube has ignored this parameter since 2023, so it would change nothing.
- **The old equalizer above the host card** (`.now-row > .visualizer`) is hidden: it repeated the one in the playback screen and was a second lilac.
- D2 to D4 (YouTube's own title, description and red button) remain visible by design now; our CSS no longer crops the player (exact frame, no overflow cut), so YouTube's title is not cut by us.

## Checked
- `tests/mz311-fit-screen.test.js`: 120/120 (main: 119/120, Turkish 402x700 was 4 px over).
- Browser suites with a local headless Chromium: mz201 1670 checks pass, mz202 3365 checks pass, mz-208 and mz-209 pass. mz225: the same 18 "replay" failures on main and on this branch; every playback check passes. mz230: the same 2 failures on main (old worker source not in git; a timing check).
- Not checked on a real iPhone, Android or TV. Screenshots use a stand-in page for the YouTube player.
