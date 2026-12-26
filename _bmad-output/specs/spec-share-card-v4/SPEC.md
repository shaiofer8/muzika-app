---
id: SPEC-share-card-v4
companions: [spec-growth-sharing, spec-growth-markets, spec-gameshow-look]
sources: [owner choice 2026-12-26 ("כרטיס לפי 4.0"), viral loop spec v4.0 section 7.1 mockups (Hebrew, Arabic)]
---

# Result card after the v4.0 mockup, as a team game

## Why

Spec v4.0 (section 7.1) adds two mockups of the result card and asks the developer to reproduce their parts, order and palette. The owner chose to build the card after them (2026-12-26). The mockups show a solo quiz (4/5, emoji rows, "only 1 in 10 gets 5/5", a muzika.party link, a "share" button). The owner's standing decisions for the real product still hold: team game score, no unmeasured "1 in 10" claim, the muzika.sofrimyamim.com domain, QR on the card.

## Capabilities

- **CAP-1 Mockup layout.** Dark purple to purple background with magenta corner circles, a gold rounded frame, the trophy on top, the game name, a white result line, a gold line, one white rounded row per team with a gold edge, the link in a dark pill with a gold edge, a caption under it.
- **CAP-2 Team game in the mockup's slots.** Result line = who won with how many points (or a tie). Gold line = the score to beat on a challenge or the daily songs, then the number of songs played. Rows = teams (up to 4, best first), the score in a round badge where the mockup has its check mark; the winning row has a thicker gold edge and a gold badge. Two teams get taller rows.
- **CAP-3 Link inside the picture.** The link is printed in the image (WhatsApp can drop the text next to an image), with the QR above it on a white plate and the existing "scan" caption.
- **CAP-4 Every language.** Hebrew and Arabic right to left, the link always left to right. Fonts cover all 15 interface scripts. No text leaves the frame in any of the 15 languages with four teams.

## Constraints

- No "1 in 10", no song titles or artists, no emoji rows, no muzika.party link.
- No "share" button drawn in the picture: a button in an image cannot be tapped. Sharing stays the app's own buttons.
- Same 1080×1350 size, same model API and share message; no new strings.
- Canvas calls limited to the ones the existing tests use (rounded corners drawn with lines and curves).

## Non-goals

- Story (1080×1920) and landing (1200×630) sizes from section 7.1.
- Card variants for experiments.

## Success signal

The shared picture reads as the v4.0 mockup at a glance, shows which team won, and the link and QR are readable in a WhatsApp preview.

## Assumptions

- The QR keeps scanning at the smaller size (about 200 px, quiet zone included); checked by rendering, not by a phone camera.
