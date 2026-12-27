---
id: SPEC-plum-lilac-look
companions: [spec-gameshow-look, spec-share-card-v4, spec-main-screen-fit, spec-player-controls]
sources: [owner feedback 2026-12-27 (game show look "very Maccabi Tel Aviv, childish, not 2027"), rendered mockups A/B/C 2026-12-27, owner choice "שזיף ולילך"]
---

# Plum and lilac look replaces the game show look

## Why

The owner rejected the blue and gold game show look as childish and dated (2026-12-27). Of three rendered directions (graphite and coral, paper and ink, plum and lilac) he chose plum and lilac. It becomes the base theme; the other two stay possible as themes later.

## Capabilities

- **CAP-1 Tokens.** `theme.css` keeps its role from SPEC-gameshow-look: every colour, the font, radii and the line icons are `--mz-*` tokens on `:root` (and `:root[data-theme="plum"]`). A later theme redefines the tokens under `:root[data-theme="<name>"]`.
- **CAP-2 The look.** Plum-black page with no panel, soft plum cards, lilac for the one main action (Next), peach for the first team and winners, Heebo for all text (other scripts fall back to the Noto stack). Host card start-aligned. Scoreboard as one card per team.
- **CAP-3 Line icons instead of emoji.** Score, kids/new songs, next, pause/play, share, songs of the day, challenge, and the first-visit card use thin line icons (CSS masks in the text colour). Leading emoji are removed from the UI labels roleHost, roleGuests, retryBtn, hideSong, challengeBtn, winnerOne and listeningHint in all 15 languages, and from the "more teams" button. Share messages keep their emoji.
- **CAP-4 Contrast.** WCAG AA or better everywhere, checked for a dark room on a TV: body text 16.8:1, muted text ≥ 6.7:1 on every surface, lilac button text 10:1, control borders ≥ 3:1 against the page.
- **CAP-5 Result card.** Same palette on the shared picture: game name, the result in large type (wrapped to two lines when long), the score to beat and songs played, one row per team with the winner in peach, the link printed in the picture beside the QR. SPEC-share-card-v4 rules stay: team game, no "1 in 10", no drawn share button.
- **CAP-6 Release.** Service worker cache bumped; browser theme-color follows the page colour.

## Constraints

- No layout markup changes beyond icon spans; app.js keeps writing the pause glyph (tests read it) and adds `data-icon` for the theme.
- The main screen still fits without scrolling on the phone sizes of `tests/mz311-fit-screen.test.js`; touch targets ≥ 44 px; RTL and LTR.

## Non-goals

- Graphite and paper themes, a theme picker.
- Copy changes beyond removing emoji.

## Success signal

The owner sees a grown-up 2027 look on his iPhone and on a TV, and the shared card matches it.

## Assumptions

- Checked in a desktop headless browser at iPhone and TV sizes, not on a device or a real TV.
