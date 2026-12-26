---
id: SPEC-ci-android-build
companions: [spec-growth-sharing]
sources: [.github/workflows/android-release.yml, tools/ci/aab_version.py, app/build.gradle]
---

> **Canonical contract.** This SPEC is the complete, preservation-validated contract for what to build, test, and validate.

# בנייה וחתימה של גרסת אנדרואיד בענן (GitHub Actions)

## Why

עד עכשיו כל גרסת אנדרואיד נבנתה ונחתמה רק על המחשב של שי, כי שם נמצאים מפתח החתימה והסיסמאות. כשהמחשב כבוי (כמו ב-25.12, כש-v15 נבנתה ולא הועתקה), אין גרסה. שי עובד בעיקר מהטלפון. המטרה: כל מיזוג של שינוי אנדרואיד ל-main בונה וחותם AAB לבד, והקובץ מחכה להורדה מהטלפון.

## Capabilities

- **CAP-1**
  - **intent:** push ל-main שנוגע בקבצי אנדרואיד (או הפעלה ידנית) בונה `bundleRelease` ומריץ את בדיקות היחידה.
  - **success:** הריצה ירוקה על main, עם Java 21 ו-Gradle wrapper 8.11.1, בלי המחשב.
- **CAP-2**
  - **intent:** ה-AAB נחתם במפתח ההעלאה (PKCS12, alias `android`) מסודות הריפו בלבד, באותה דרך כמו במחשב (jarsigner, SHA256withRSA).
  - **success:** `jarsigner -verify` עובר, וטביעת SHA-256 של התעודה זהה ל-`8F:0A:3C:...:5F:01` (המפתח שחתם על v14 ו-v15). אחרת הריצה נכשלת.
- **CAP-3**
  - **intent:** הריצה מוודאת ש-versionCode בתוך הבנדל זהה לזה ב-`app/build.gradle`.
  - **success:** אי-התאמה מכשילה את הריצה.
- **CAP-4**
  - **intent:** הקובץ החתום נשמר כ-artifact של הריצה ל-7 ימים, בשם `muzika-v<code>-release-signed`.
  - **success:** שי מוריד אותו מאפליקציית GitHub או מהדפדפן בטלפון.
- **CAP-5**
  - **intent:** מזהי Meta App Events נכנסים מסוד `META_APP_JSON` (אותו JSON כמו במחשב). בלי הסוד נבנית אפליקציה עם מזהים ריקים ומופיעה אזהרה, כמו במחשב בלי הקובץ.

## Constraints

- הריפו ציבורי: אין טריגר `pull_request`; הריצה רק בריפו `shaiofer8/muzika-app`; סודות רק דרך משתני סביבה; שום סיסמה לא מודפסת; הקיסטור נמחק מהרץ בסוף הריצה.
- סודות: `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD` (אופציונלי, ברירת מחדל = סיסמת הקיסטור), `ANDROID_KEY_ALIAS` (אופציונלי, ברירת מחדל `android`), `META_APP_JSON` (אופציונלי). שי מכניס אותם בעצמו מהמחשב.
- Actions מוצמדים ל-SHA.
- הבנייה המקומית במחשב ממשיכה לעבוד כמו קודם (`MUZIKA_META_JSON` רק מחליף את נתיב קובץ Meta אם הוא מוגדר).

## Non-goals

- אין העלאה אוטומטית ל-Google Play. ההעלאה נשארת של שי.
- אין שינוי של versionCode אוטומטית.
- אין שינוי של מפתח החתימה או של App Signing ב-Play.

## Success signal

שי ממזג שינוי אנדרואיד מהטלפון, ותוך כרבע שעה יש בריצה artifact חתום עם הטביעה הנכונה, שהוא מעלה ל-Play Console מהטלפון.

## Assumptions

- Play App Signing פעיל, כך שהמפתח בענן הוא מפתח העלאה בלבד. אם הוא דולף, אפשר לבקש מ-Google לאפס אותו.
- הרץ `ubuntu-latest` כולל Android SDK עם platform 36 (או ש-AGP מוריד אותו).
