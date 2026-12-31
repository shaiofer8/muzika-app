# STATUS — muzika-app

Single coordination file. Update before starting, on handoff, on stop, and at completion.

## Last updated
2026-12-31 (GA4-safe parameter names; mid-game share card)

## Active tasks
- Viral loop phase 2 build (branch `feat/viral-loop-phase2`, spec `_bmad-output/specs/spec-viral-loop-phase2` v1.1 with the five PR #48 review fixes): deferred link wait 2 s, 30-day challenge expiry and a late challenge offered to the page instead of dropped (Android); desktop-only landing view (QR, Play button with referrer, "play here"); remote config `remote-config.json` with kill switches (`ads.js`); interstitial after the result screen on "play again", at most one per 3 finished games, never after the first, 120 s apart, 3 per session (Android v16 only, native channel `MuzikaAdsNative`, consent checked); rewarded API and native support with no button and `rewarded_enabled=false` (no hints in the product, "different song" is free: owner picks a placement or drops it). Ad unit ids are empty until the owner creates them in AdMob, so no new ad loads yet. SW `muzika-app-v61`, versionCode 16 (not built). Merged into `main` (PR #49), live SW `muzika-app-v61`; the cloud workflow built a signed v16 bundle, not uploaded to Play.
- GA4-safe parameter names (branch `fix/ga4-param-names`, spec `_bmad-output/specs/spec-ga4-param-names`): `source` goes to GA4 as `origin` and `medium` as `link_medium`, taxonomy v3, SW `muzika-app-v62`. Open PR, waits for the owner.
- Mid-game share card (branch `feat/midgame-share-card`, spec `_bmad-output/specs/spec-midgame-share-card`). Open PR, waits for the owner; merge after `fix/ga4-param-names` (service worker version).
- Open owner decisions from phase 1: a same-round link for plain (non-challenge) games (needs every game to be reproducible, which turns off the recent-songs memory in that game); story and landing card sizes; whether events may carry a challenge id (today: never, by the analytics privacy rule).
- Uninstall baseline (Play, 7-13 Dec 2026): 30 installs, 20 uninstalls, 60 active devices.

## Done recently (on `main`)
- 2026-12-29: viral loop phase 2 build (PR #49, SW v61, live; signed v16 bundle built in the cloud, not uploaded).
- 2026-12-29: viral loop phase 2 spec v1.0 (PR #48, docs only); redesign v1.0 (PR #46, SW v60, live) and its spec v1.1 (PR #47).
- 2026-12-29: viral loop phase 1 (PR #45, SW v59, live): short `/?c=` deep link printed in the card, share measurement params; Android `LinkGate` change ships with the next build.
- 2026-12-28: viral loop spec v4.0 (PR #44) and redesign spec v1.0 (PR #43), docs only.
- 2026-12-27: plum and lilac look (PR #42, SW v58, live); share card after the v4.0 mockup (PR #41); game show look (PR #40, replaced by #42).
- 2026-12-26: cloud Android build in GitHub Actions (PR #38); Play App signing certificate in `assetlinks.json` (PR #39).
- 2026-12-25: growth v3.0 web (PR #36), player fix (PR #35), Android v15 code (PR #37).
- Earlier: blank-screen fix (PR #28, SW v49), SW health telemetry (PR #30).

## Branches
| Branch | Purpose | State |
|---|---|---|
| `main` | Live site (muzika.sofrimyamim.com) and song agent pushes | Live, SW `muzika-app-v61` |
| `fix/ga4-param-names` | GA4-safe event parameter names (taxonomy v3) | Open PR, awaiting owner approval |
| `feat/midgame-share-card` | Result card offered during a match, not only at the end | Open PR, awaiting owner approval |
| `feat/viral-loop-phase2` | Viral loop phase 2 build (spec v1.1): deferred link, desktop landing, remote config, interstitial, rewarded API | Merged into `main` (PR #49), live SW v61 |
| `docs/viral-loop-phase2` | Viral loop phase 2 spec v1.0 | Merged into `main` (PR #48) |
| `design/redesign-v1` | Redesign v1.0: playback screen, masthead, gold only for deep links | Merged into `main` (PR #46), live SW v60 |
| `feat/viral-loop-phase1-card-link` | Viral loop phase 1: short deep link in the card, share params | Merged into `main` (PR #45) |
| `docs/viral-loop-spec-v4`, `docs/redesign-spec-v1`, `design/plum-lilac`, `design/share-card-v4`, `design/gameshow-look`, `ci/android-cloud-build`, `fix/player-inline-size` | Merged work | Merged into `main` |
| `muzika/local-state-admob-appid` | Older release branch (AdMob ID, TWA cleanup) | Superseded by `main` |
| `docs/team-workflow` | This file and TEAM_WORKFLOW.md | Pending merge |

## Release status (Google Play, com.muzikaparty.app)
- From the project notes, not checked in Play Console from here: versionCode 15 was sent to production (100%) on 2026-12-26 and was in Google review; production before that was versionCode 13. The owner checks the status and download numbers in the Play Console app.
- Cloud builds sign from repo secrets. `feat/viral-loop-phase2` already sets versionCode 16; the next build carries the `LinkGate` change of phase 1 and the phase 2 native code. A merge of that branch into `main` starts the cloud bundle workflow (it changes `app/**`).

## Tests
- 2026-12-29 on `feat/viral-loop-phase2` (Node 22): new mz330 15/15; all other node suites pass as on `main` (mz229 fails 8 cases on `main` too; browser parts BLOCKED as before). Real headless Chromium (local server, network blocked): desktop challenge link shows the landing view in he and de (also from a `?c=` short link), Play button carries the challenge in its referrer, "play here" closes it, iPhone UA and plain desktop visit show no landing, no console errors. Android: `LinkGateTest` 8/8 on a desktop JVM; `MainActivity` compiles with javac against hand-written stubs of the Android/AdMob APIs, not against the real SDK (no Android SDK here). Not checked on a phone or an Android device.
- 2026-12-28 on `feat/viral-loop-phase1-card-link` (Node 22, no browser in the container): node cases of every suite pass, including mz320 (13/13), mz205 (45/45, #38 updated for the new params), mz310 (23/23), mz228 (13/13). Browser parts of mz202, mz-209, mz225, mz229, mz230, mz311 could not run (no Chromium); they fail or report BLOCKED the same way on `main`. Android `LinkGateTest` 6/6 on a desktop JVM; no Android build.
- Web: not checked in a real browser or on a phone for this change.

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
- Owner: approve or reject the GA4 parameter names PR and the mid-game share card PR; upload v16 when ready.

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
