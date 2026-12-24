# Muzika: why users leave

Spec for issue #32. Translated from the owner's Hebrew spec (Dec 24, 2026).

## Goal
Understand why almost everyone who installs Muzika also uninstalls it, and fix the main cause.

Success metric: weekly net installs (installs minus uninstalls) positive and growing, and the 7-day uninstall rate cut in half.

## What we know
- Play Console installs data (user-based) for Dec 6–19 shows uninstalls close to installs. The figures are kept in the owner's private notes, not in this repo.
- Dec 20–23 data was not published yet when this was written.
- Change in the period: version 14 with a new ads library (play-services-ads 25.6.0). The banner has not been checked on an Android device yet.

## Hypotheses, in order of checking
1. **Crashes or freezes:** if the app crashes or hangs on first launch, people uninstall right away. Check Android vitals: crash rate and ANR rate by version and device.
2. **Ads:** a banner that covers content, a full-screen ad too early, or too many ads. Check when the first ad appears, and compare uninstalls before and after the ads library change.
3. **First experience:** if in the first minute the user doesn't understand what to do or doesn't reach a song, they leave. Count the steps until the first song plays.
4. **Store listing vs app:** if the screenshots and text promise something the app doesn't have, uninstalls are fast. Compare the store screenshots with the first screen.
5. **Language and country:** installs may come from countries or languages without enough songs. Check the split by country and device language, against the Spanish, French and Portuguese songs that are not merged yet.
6. **Reviews:** read all reviews and ratings from the last month. One complaint that repeats is worth more than any hypothesis.

## How to check
- **Data:** read-only Play Developer API access: installs report by day, country, version and device, and the crash report.
- **App:** run it in an Android emulator and record the first 60 seconds as a new user, including when an ad appears.
- **Reviews:** pull them through the Play API and summarize by topic.
- **In-app measurement:** if there is none, add analytics events for first open, first song and first ad, to see where people stop.

## Output
- **One or two main findings:** with the data that proves them.
- **One proposed fix:** the smallest one that addresses the main cause, with a metric to check after two weeks.

## Out of scope
New features, redesign and paid promotion, until the reason for uninstalls is clear.

## Open questions
- Is there analytics in the app today, and which one?
- Should version 14 be checked in Internal testing first, before drawing conclusions about the ads?
