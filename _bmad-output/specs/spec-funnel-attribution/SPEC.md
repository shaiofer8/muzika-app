---
id: SPEC-funnel-attribution
companions: [SPEC-analytics, SPEC-growth-sharing, SPEC-team-scoring]
sources: [analytics.js, share.js, score.js, challenge.js, gameModesAdapter.js, privacy-policy.html]
---

> **Canonical contract**, written before implementation (see `CLAUDE.md`).
> Written 2026-12-10, after an audit of the existing measurement. Zero real players so far.

# מקור הגעה והתחלת משחק — סגירת שני חורים במדידה

## Why

המדידה הקיימת (MZ-106, taxonomy v1) מכסה כמעט את כל המשפך, אבל חסרים בה שני דברים שבלעדיהם אי אפשר לדעת אם ההפצה בוואטסאפ עובדת:

1. קישורי ההזמנה והתוצאה הם `https://muzika.sofrimyamim.com/` בלי שום סימון. מי שנכנס מהודעה ששיתפו נראה ב-GA4 בדיוק כמו מי שהקליד את הכתובת. רואים שמישהו שיתף, לא רואים אם השיתוף הביא מישהו.
2. אין אירוע "משחק התחיל". `gameModesAdapter.js` מייצר `match_started`, אבל אף אחד לא מעביר אותו, וה-allowlist ב-`analytics.js` גם היה זורק אותו. לכן אין יחס בין משחקים שהתחילו למשחקים שהסתיימו (`match_completed` כבר קיים).

השאלה שהספק הזה עונה עליה: מתוך מי שמתחיל משחק, כמה מסיימים, כמה משתפים, וכמה אנשים חדשים מגיעים מהשיתוף.

## Capabilities

- **CAP-1: סימון מקור על קישורים משותפים**
  - **intent:** כל קישור שהמשחק מכניס להודעת שיתוף נושא פרמטרים שמסמנים מאיפה הגיע: `utm_source=share`, ו-`utm_medium` לפי המקור: `invite` (כפתור הזמנה), `score` (שיתוף תוצאה), `challenge` (קישור אתגר). קישור Play Store נושא את אותו סימון בפרמטר `referrer` של Play.
  - **success:** פתיחה של קישור מהודעת הזמנה, תוצאה או אתגר מופיעה ב-GA4 (Traffic acquisition) עם `share / invite`, `share / score` או `share / challenge`. הקלדה ישירה של הכתובת עדיין מופיעה כ-direct.

- **CAP-2: הקישור עדיין עובד כמו קודם**
  - **intent:** הפרמטרים החדשים לא משנים התנהגות. קישור אתגר ממשיך לפענח את `s`, `lang`, `v`, `n`, `d`, `k` בדיוק כמו היום, ופרמטר `utm_*` לא מפעיל מצב אתגר.
  - **success:** כל בדיקות האתגר הקיימות עוברות. קישור הזמנה עם `utm_*` נפתח במשחק רגיל ולא באתגר. יציאה מאתגר (`exit()`) עדיין מנקה את הכתובת.

- **CAP-3: אירוע `match_started`**
  - **intent:** כשהמארח מתחיל משחק עם ניקוד (בחר קבוצות ומתחיל לשחק), נשלח פעם אחת `match_started` עם `teams` (מספר) ו-`mode` (ערך מתוך רשימה סגורה של המצבים הקיימים). זה קורה גם במשחק רגיל (`score.js`) וגם במצבי משחק (`gameModesAdapter.js`, דרך `host.analytics`).
  - **success:** בכל משחק שמסתיים ב-`match_completed` יש לפניו בדיוק `match_started` אחד באותו סשן. משחק חוזר (`match_rematch`) שולח `match_started` חדש. רענון דף שממשיך משחק שמור לא שולח `match_started` נוסף.

- **CAP-4: ה-allowlist נשאר סגור**
  - **intent:** `match_started` נכנס ל-`EVENTS` עם טיפוסים מוגדרים. שאר האירועים שהמתאם מייצר (`round_started`, `match_reopened`) לא נשלחים בגרסה הזו.
  - **success:** הפרמטרים של `match_started` הם רק `teams` ו-`mode`. בלי שמות קבוצות, בלי שירים, בלי seed. ה-`taxonomyVersion` עולה ל-2.

## Constraints

- בלי ספק אנליטיקס חדש, בלי מזהה קבוע חדש ובלי שרת. GA4 קורא את `utm_*` מ-`page_location` לבד.
- הטקסט שהמשתמש רואה בהודעה נשאר קצר. הפרמטרים מתווספים רק לקישור.
- הקישור ב-Play נבנה לפי הפורמט של Play Install Referrer (`&referrer=utm_source%3Dshare%26utm_medium%3D...`). בגרסה הזו לא קוראים אותו באפליקציה. הוא רק מופיע ב-Play Console.
- בדיקות: בדיקת יחידה ל-`sanitize("match_started", …)`, ובדיקת דפדפן שפותחת קישור הזמנה ואתגר עם `utm_*` ובודקת עם `MUZIKA_DEBUG_ANALYTICS` שהמשחק תקין ושאירוע `session_start` יוצא.

## Non-goals

- לא בונים דשבורד. משתמשים בדוחות של GA4 כמו שהם.
- לא מודדים "מי שיתף הביא את מי". אין מזהה שעובר בין משתמשים.
- לא נוגעים בטקסט ההודעה, בכרטיס התוצאה או בזרימת השיתוף.
- לא פותרים כאן את נושא ההסכמה ב-web. ראה Assumptions.

## Success signal

אחרי חמשת ערבי הבדיקה הראשונים, אפשר לפתוח את GA4 ולענות במספרים על שלוש שאלות: כמה משחקים התחילו מול כמה הסתיימו, כמה שיתופים יצאו, וכמה סשנים חדשים הגיעו מ-`share / *`.

## Assumptions

- הנחה: `match_started` נשלח ברגע שהמשחק הראשון עם ניקוד מתחיל, לא בפתיחת האפליקציה. פתיחה בלי ניקוד כבר נמדדת ב-`session_start`.
- **פער שנמצא בבדיקה ונשאר פתוח (החלטה של שי):** GA4 נטען באתר בלי שום הסכמה. ה-UMP שנוסף ב-`3d1f981` חוסם רק פרסומות באפליקציית האנדרואיד, לא את GA4. מדיניות הפרטיות (`privacy-policy.html`) מזכירה AdMob ו-YouTube, אבל לא את Google Analytics בכלל. ב-`STATUS.md` טופס Data safety עדיין פתוח. הצעה: (א) להוסיף עכשיו פסקה על GA4 למדיניות הפרטיות, זה זול וחובה; (ב) לפני הפצה למשתמשים מהאיחוד האירופי או בריטניה, להפעיל Consent Mode (ברירת מחדל `analytics_storage: denied` באזורים האלה) עם באנר. (ב) הוא ספק נפרד.
