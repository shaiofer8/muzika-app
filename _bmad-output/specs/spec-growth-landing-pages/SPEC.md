---
id: SPEC-growth-landing-pages
companions: [SPEC-seo-share-preview, SPEC-funnel-attribution]
sources: [he/, en/, growth/assets/, sitemap.xml, tests/mz303-growth-integration.test.js]
---

# Organic landing pages and host kit (MZ-303)

## Why
Existing v49 production already supports one host device, no sign-up and up to 12 teams (score.js). The MZ-301 prototype (PR #26, a8f3ec2674a41cca24193c48239e8c74a01b7071) supplies six useful landing pages and two printable host kits. Integrate only those reviewed content assets onto the verified v49 source base 568634cfe76fabc2004cb0b0ee7aac8a58365bce, while the independent v50 PR #30 awaits approval. A pilot candidate, not a production release.

## Capabilities
- Six static, distinct Hebrew/English pages for friends, family and team activities at /{he,en}/{music-party,family-game-night,team-activity}/. Two printable host-kit pages at /{he,en}/host-kit/. Reciprocal canonical/hreflang, one CTA to the game in the page language, meaningful cross-links and privacy/terms. No dependency on JS for the content or links; no signup.
- Existing QR (exact https://muzika.sofrimyamim.com/) retained, local asset, print action triggered by user. QR opens a separate game, not multiplayer. Music playback requires connectivity.
- Sitemap preserves existing 16 URLs and adds only the eight actual directory routes. The root game, robots, service worker, song catalog, analytics, Android wrapper and release settings remain byte-identical to base.
- Static acceptance: paths, metadata, reciprocal language links, distinct titles, local links, exact CTA, no new network scripts, no gameplay resources modified, sitemap and QR independent decode. Browser acceptance: 320/360/412/1280 px, keyboard/touch, QR/print and load/HTTP checks; missing browser must be reported BLOCKED, not pass.

## Constraints
No live deployment, PR merge, outreach, account changes, new analytics or costs. Do not include the partner-pilot draft or generator scripts in publicly served routes. The user must explicitly confirm they are by the tablet before a potentially disruptive release. Reconcile the exact eventual v50 release SHA before any approval; run full regression on combined head. Keep the existing project freeze for gameplay changes.

## Success signal
A reviewable independent PR with working static routes and actual test receipts; not search ranking or conversion claims. The acquisition measurement contract and real Search Console data remain separate. No user-facing release until owner acceptance.

## Assumptions
GitHub Pages serves directory index.html routes and the existing privacy-policy.html, terms.html and og-image.png. Physical phone/QR print test and live route check remain release acceptance gates.
