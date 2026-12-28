# STATUS — muzika-app

Single coordination file. Update before starting, on handoff, on stop, and at completion.

## Last updated
2026-12-28 (Muse)

## Active tasks
- Viral loop spec v4.0 (branch `docs/viral-loop-spec-v4`, spec `_bmad-output/specs/spec-viral-loop-v4`): full plan for exponential growth — shareable result card with deep link in the image, rewarded invites, party mode, 11 markets, 4 launch waves, monetization beyond banners. Supersedes and expands the October `spec-growth-sharing`. Campaign data (28.12): no exponentiality yet — 2,133 views in 30 days, 5 followers, 0 bio link taps, 1 share total; the loop is the fix. Designed docx emailed to the owner 26.12.2026. Awaits owner's review; implementation by Claude Code.
- Redesign spec v1.0 (branch `docs/redesign-spec-v1`, spec `_bmad-output/specs/spec-redesign-v1`): documents screenshot defects D1–D8 with code sources; records what plum-lilac (PR #42) already fixed; specifies the remaining gaps — above all a click-to-play facade replacing the visible YouTube iframe (clipped title, overlapping text, red play button). Mockups: in the designed docx emailed to the owner 28.12.2026. Awaits owner's review; implementation by Claude Code.
- Plum and lilac look (branch `design/plum-lilac`, spec `_bmad-output/specs/spec-plum-lilac-look`): replaces the game show look after the owner's feedback; line icons instead of emoji, plum card, SW cache `muzika-app-v58`. Fit test 120/120. Waits for the owner's merge approval.
- Share card after the v4.0 mockup (branch `design/share-card-v4`, spec `_bmad-output/specs/spec-share-card-v4`): team game in the mockup's layout, link in a gold-edged pill with the QR, no "1 in 10", SW cache `muzika-app-v57`. Merged 2026-12-27 (PR #41).
- Game show look (branch `design/gameshow-look`, spec `_bmad-output/specs/spec-gameshow-look`): `theme.css` on swappable `--mz-*` tokens (navy stage, gold, white host card, Secular One), two-column round screen from 1100 px wide, iOS asks for the ▶ tap 2.5 s after the player loads instead of 8 s, SW cache `muzika-app-v56`. Fit test 120/120 (local headless Chrome); other suites unchanged from `main`. Not checked on a device. Merged 2026-12-26 (PR #40). Themes (party stage, vinyl) are the next step.
- Cloud Android build (branch `ci/android-cloud-build`, spec `_bmad-output/specs/spec-ci-android-build`): GitHub Actions builds and signs the release AAB from repo secrets. Secrets set 2026-12-26 (no Meta secret, so cloud builds have Meta install tracking off). First signed run green 2026-12-26: v15, jar verified, upload cert 8F:0A…5F:01. Waits for the owner's merge approval.
- Player fix (branch `fix/player-inline-size`, spec `_bmad-output/specs/spec-player-inline-fix`): 16:9 player that never shrinks, `playsinline=1`, Retry sends playVideo to the loaded player. Waits for the owner's merge approval. Not checked on a device.
- Android blank-screen fix (PR #28, branch `claude/mz-cache-recovery-v48`, service worker `muzika-app-v49`): hardened after an independent review and real-browser tests. Ready for merge; waits for the owner's explicit approval of the exact head SHA. PR #27 is superseded and must not be merged. Spec: `_bmad-output/specs/spec-offline-shell-recovery`.
- Rollback: `git revert -m 1 <merge-sha>` on `main` restores `muzika-app-v46`.
- Measurement gap: GA4 (`analytics.js`) has no service-worker events, so blank-screen, cache-failure and recovery counts are not measurable today. Uninstall baseline (Play, 7-13 Dec 2026): 30 installs, 20 uninstalls, 60 active devices; previous week 29 installs, 24 uninstalls.

## Branches
| Branch | Purpose | State |
|---|---|---|
| `main` | Live site (muzika.sofrimyamim.com) and song agent pushes | Up to date with release, design and legal changes |
| `muzika/local-state-admob-appid` | Older release branch (AdMob ID, TWA cleanup) | Superseded by `main` |
| `muzika/english-name` | Android release candidate (versions 4–8) | Merged into `main` |
| `design/android-polish` | Visual changes | Merged into `main` |
| `fix/legal-compliance` | Consent, privacy policy, neutral kids label | Merged into `main` |
| `docs/team-workflow` | This file and TEAM_WORKFLOW.md | Pending merge |
| `docs/redesign-spec-v1` | Redesign spec v1.0 (facade, hierarchy, gold rule) | Open, awaiting owner review |
| `docs/viral-loop-spec-v4` | Viral loop spec v4.0 (share card, deep links, markets, monetization) | Open, awaiting owner review |

## Release status (Google Play, com.muzikaparty.app)
- Production: versionCode 8 (submitted 2026-10-20, awaiting Google review).
- Internal testing: versionCode 8.
- Manual steps left in Play Console: Ads declaration, Advertising ID declaration (no), target audience (adults), Data safety form.

## File ownership
- `app/` (Android): Claude Code.
- `songs/*.js`, `tools/song-agent/`: song agent (daily 10:30). Do not edit by hand while it runs.
- `index.html`, `style.css`, `lang.js`, `i18n.js`, `score.js`: one owner at a time.

## Tests
- Full offline suite (`node --test tests/*.test.js`): 19/19 green on 2026-12-18 after the MZ-201 scope-check fix (merged to `main` 2026-12-18). Spec: `_bmad-output/specs/spec-test-suite-health`.
- Android bundle: built and signed (versionCode 8). Not run on a device.
- Web: checked on live site after deploy (labels, privacy page). Not checked on a real phone.
- Song agent: last run 2026-10-19 succeeded.

## Blockers
- Routine for daily status email is disabled: the cloud routine has no access to the GitHub repo yet (`trig_01GuuvHwc5r1a1xJV93uVfTf`).
- Secrets that were printed in chat need rotation (see below).

## Secrets (variable names and paths only)
- Keystore: `android.keystore` and `.keystore-secrets.txt` at repo root (both git-ignored). Password was printed in chat on 2026-10-20 — rotate.
- Play service account: `C:/Users/shaio/service-account.json` (outside repo).
- OAuth client: `C:/Users/shaio/.muzika-oauth.json` (outside repo); its refresh token is currently invalid.

## Next step
- Owner confirms Play Console declarations; then re-check release status.

## Codex pause (2026-10-20)
- Task: final step for Muzika Party (com.muzikaparty.app): verify declarations, then send version 9 for review. Shai authorized this step.
- Codex session 01a15af6-8134-7100-b3c8-edb14c7033d3 stopped with a usage limit. It did not report a send-for-review click.
- Retry: Codex reports the limit lifts at 2026-10-21 03:43 (Asia/Jerusalem). Do not buy credits or switch billing.
- Resume: verify the Publishing overview first, then resume the session. Do not send twice.
- Done before the pause: Data safety saved (deletion URL https://muzika.sofrimyamim.com/privacy-policy.html#deletion), Ads = Yes, Advertising ID = No, target audience 18+.

## Update 2026-10-29
- Live on main: score share card, link preview tags, recent-songs memory, one-time 3-slide onboarding, decade filter, GA4 loader (off until a measurement ID is set), cache v14.
- Play: version 9 is production. Review status must be checked in Publishing overview. Listing text (EN and HE) and feature graphic were updated and sent with the release.
- Song agent: daily 10:30, English gets 30 of 90 searches. Last run 2026-10-29 succeeded.
- Sofrim Yamim: UX fixes merged (labeled header buttons, hidden empty ad banner). AdSense: account still in review, sites option not available. Business domain sofrimyamim.com was added and verified in account settings.
- Open, needs owner: GA4 measurement ID; AdSense review reason; Play review result; keystore and YouTube key rotation (declined for now); routine repo connection; trademark check by a lawyer.
- Open, needs decisions: game modes (rounds, timer, guess year), genre tags, multiplayer, purchases.

## Update 2026-12-10 (MZ-228)
- Spec: `_bmad-output/specs/spec-funnel-attribution/SPEC.md`.
- Shared links now carry `utm_source=share&utm_medium=invite|score|challenge` (Play link: `referrer`). New event `match_started` (taxonomy v2). Funnel report accepts v1+v2. SW cache v45. Privacy policy now discloses Google Analytics.
- Tests: new `tests/mz228-attribution.test.js` (13/13). All other suites pass except two that fail the same way without this change: `mz201-integration` #41 (scope guard pinned to `35e524d`; `songs/` changed since by the song agent) and `mz225-product` #08 (expects no browser; this container has one).
- Open (Shai): Google Analytics on the web runs with no consent. Needed before EU/UK traffic: Consent Mode + banner (separate spec). Data safety form in Play Console must mention analytics.

## Update 2026-12-10 (MZ-229)
- Spec: `_bmad-output/specs/spec-seo-share-preview/SPEC.md`.
- `og-image.png` (1200x630) + `summary_large_image`; searchable Hebrew title/description; `/?lang=<code>` per language (saved menu choice still wins, URL language is never saved) + hreflang; `robots.txt`, `sitemap.xml`, JSON-LD. SW cache v46.
- Why `?lang=`: search engines render with an English browser, so before this Google only ever saw the English page ("Random Song Guesser").
- Tests: new `tests/mz229-seo.test.js` (14/14, incl. browser). Same two known failures as before (mz201 #41, mz225 #08).
- Open (Shai): Google Search Console: verify the site and submit `sitemap.xml`.
