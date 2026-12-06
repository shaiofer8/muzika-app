// MZ-301: deterministic generator for the static preview pages (node growth-preview/build-pages.js). Local only.
"use strict";
const fs = require("fs"), path = require("path");
const GAME = "https://muzika.sofrimyamim.com/";
const OWNED = "https://muzika.sofrimyamim.com";
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const LOC = {
  he: { dir: "rtl", name: "מי מזהה את השיר?", cta: "פותחים את המשחק", other: "English", privacy: "מדיניות פרטיות", terms: "תנאי שימוש", kit: "ערכת מארח להדפסה", howH: "איך משחקים", exH: "דוגמאות לסיבובים", tipH: "טיפים למארח",
    facts: ["מכשיר מארח אחד", "בלי הרשמה", "עד 12 קבוצות", "בדפדפן"], note: "המשחק נפתח באתר נפרד ומשחקים בו במכשיר אחד. אין כאן משחק מקוון משותף.", home: "דף ההדגמה", pre: "טיוטת הדגמה, לא מפורסמת" },
  en: { dir: "ltr", name: "Who Knows That Song?", cta: "Open the game", other: "עברית", privacy: "Privacy policy", terms: "Terms of use", kit: "Printable host kit", howH: "How to play", exH: "Example rounds", tipH: "Host tips",
    facts: ["One host device", "No sign-up", "Up to 12 groups", "Opens in the browser"], note: "The game opens on a separate site and is played on one device. This page is not a live multiplayer game.", home: "Preview home", pre: "Draft preview, not published" }
};
const PAGES = [
  { slug: "music-party", he: { file: "music-party", title: "משחק ניחוש שירים למסיבה עם חברים", desc: "איך להפעיל משחק ניחוש שירים במסיבה: מכשיר אחד למארח, קבוצות של חברים וניקוד פשוט. בלי הרשמה.",
      h1: "משחק ניחוש שירים למסיבה עם חברים", lead: "ערב עם חברים צריך משהו שכולם יכולים להצטרף אליו תוך דקה. המארח מחזיק מכשיר אחד, כולם מנחשים ומתווכחים.",
      steps: ["חלקו את החבורה לשתי קבוצות או יותר, ובחרו מארח אחד שמחזיק את המכשיר.", "המארח מפעיל שיר. רק הוא מסתכל על המסך, כדי שאף אחד לא יציץ.", "מי שמזהה ראשון קורא בקול את שם השיר או האמן.", "המארח נותן נקודה לקבוצה ועובר לשיר הבא."],
      ex: ["סבב מהיר: הקבוצה הראשונה שקוראת את שם האמן מקבלת נקודה.", "סבב בונוס: נקודה נוספת למי שיודע גם באיזה עשור יצא השיר.", "סבב אחרון: הקבוצה המפגרת בוחרת איזו קבוצה תנחש ראשונה."],
      tips: ["חברו רמקול כדי שכולם ישמעו.", "הסכימו מראש על יעד נקודות, למשל 10, כדי שהערב לא יימשך בלי סוף.", "אם יש ויכוח, המארח מכריע."] },
    en: { file: "music-party", title: "Song guessing game for a party with friends", desc: "How to run a song-guessing game at a party: one host device, teams of friends and simple scoring. No sign-up.",
      h1: "A song guessing game for a party with friends", lead: "A night with friends needs something everyone can join in a minute. One host holds one device, everyone else guesses and argues.",
      steps: ["Split the group into two or more teams and pick one host to hold the device.", "The host starts a song. Only the host looks at the screen, so nobody peeks.", "Whoever recognises it first calls out the song or the artist.", "The host gives that team a point and moves on to the next song."],
      ex: ["Quick round: the first team to name the artist scores a point.", "Bonus round: one extra point for the team that also knows the decade.", "Final round: the team that is behind picks which team guesses first."],
      tips: ["Connect a speaker so everyone can hear.", "Agree on a target score, for example 10, so the night does not drag on.", "If there is an argument, the host decides."] } },
  { slug: "family-game-night", he: { file: "family-game-night", title: "ערב משחקים משפחתי: ניחוש שירים לכל הגילאים", desc: "רעיון לערב משפחתי: משחק ניחוש שירים עם מכשיר אחד, קבוצות מעורבות של הורים וילדים וכללים פשוטים.",
      h1: "ערב משחקים משפחתי עם ניחוש שירים", lead: "משחק שבו סבתא, ההורים והילדים באותה קבוצה. מכשיר אחד על השולחן וכללים שמסבירים תוך חצי דקה.",
      steps: ["בנו קבוצות מעורבות, כך שבכל קבוצה יש גם מבוגר וגם ילד.", "מבוגר או נער הם המארחים ומחזיקים את המכשיר, ומחליפים תפקיד כל כמה סיבובים.", "מארח מפעיל שיר ורק הוא רואה את המסך.", "הקבוצה שמזהה ראשונה זוכה בנקודה. אפשר להחליט שגם ניחוש חלקי, למשל רק האמן, שווה חצי נקודה."],
      ex: ["שיר מוכר מהילדות: מי שמזמזם את המנגינה ראשון נותן רמז לקבוצה.", "דו-קרב דורות: הורים מול ילדים, ובכל סבב מחליפים מי מנחש ראשון.", "סבב סבתא: כל הקבוצה עוזרת לקבוצה של הסבים והסבתות."],
      tips: ["אפשר לתת לקבוצות הצעירות יותר זמן נוסף לחשוב.", "החליפו מארח כדי שכולם ישחקו.", "הפסיקו בזמן טוב, אחרי כעשרה שירים, ושמרו על מצב רוח טוב."] },
    en: { file: "family-game-night", title: "Family game night: a song guessing game for all ages", desc: "An idea for family night: a song-guessing game on one device, mixed teams of parents and kids and simple rules.",
      h1: "A family game night built on guessing songs", lead: "A game where grandma, parents and kids can share a team. One device on the table and rules you can explain in half a minute.",
      steps: ["Build mixed teams so every team has at least one adult and one child.", "An adult or teenager is the host and holds the device; swap the role every few rounds.", "The host starts a song and only the host sees the screen.", "The first team to recognise it wins a point. You may agree that a partial answer, such as only the artist, earns half a point."],
      ex: ["A song from childhood: whoever hums the tune first gives their team a hint.", "Generations duel: parents against kids, and each round switches who guesses first.", "Grandparent round: the whole room helps the team of the grandparents."],
      tips: ["Give younger teams a little extra time to think.", "Rotate the host so everyone gets to play.", "Stop on a high after about ten songs."] } },
  { slug: "team-activity", he: { file: "team-activity", title: "פעילות צוות קלה: משחק ניחוש שירים לקבוצה", desc: "פעילות קצרה לצוות, לחוג או למפגש: משחק ניחוש שירים עם מכשיר מארח אחד, עד 12 קבוצות וניהול ניקוד פשוט.",
      h1: "פעילות צוות קצרה עם ניחוש שירים", lead: "שוברים קרח במפגש צוות, בחוג או בהפסקה. מארח אחד, מכשיר אחד ואין צורך בהכנה או בהרשמה של המשתתפים.",
      steps: ["חלקו את המשתתפים לקבוצות. במשחק אפשר להגדיר עד 12 קבוצות.", "המנחה מחזיק את המכשיר ומפעיל שיר, ורק הוא רואה את המסך.", "קבוצה שמזהה מרימה יד או קוראת בקול, והמנחה נותן נקודה.", "קובעים יעד נקודות מראש וממשיכים עד שקבוצה מגיעה אליו."],
      ex: ["שבירת קרח של עשר דקות: שלוש קבוצות, יעד של 5 נקודות.", "סיום סדנה: קבוצות לפי שולחנות, ניקוד לכל שולחן.", "פעילות חוג: כל קבוצה בוחרת שם לעצמה לפני שמתחילים."],
      tips: ["קבעו כלל אחד לתשובות, למשל רק קבוצה שהרימה יד ראשונה עונה.", "הכינו מראש רמקול או מקרן שמע.", "שמרו על זמן קצר ועל אווירה תחרותית אבל ידידותית."] },
    en: { file: "team-activity", title: "Easy team activity: a song guessing game for groups", desc: "A short activity for a team, class or meetup: a song-guessing game with one host device, up to 12 groups and simple scoring.",
      h1: "A short team activity built on guessing songs", lead: "Break the ice at a team meeting, a class or a break. One host, one device, and nobody has to sign up or prepare.",
      steps: ["Split participants into groups. The game can be set up with up to 12 groups.", "The facilitator holds the device and starts a song; only the facilitator sees the screen.", "A group that recognises it raises a hand or calls out, and the facilitator awards a point.", "Agree on a target score up front and continue until a group reaches it."],
      ex: ["A ten-minute icebreaker: three groups, a target of 5 points.", "End of a workshop: groups by table, one score per table.", "A class activity: each group picks a name before you start."],
      tips: ["Set one answering rule, for example only the group that raised a hand first may answer.", "Prepare a speaker in advance.", "Keep it short and competitive but friendly."] } }
];
const prop = (lang, p) => OWNED + "/" + lang + "/" + p.slug + "/";
const out = {};
function page(lang, p) {
  const L = LOC[lang], c = p[lang], other = lang === "he" ? "en" : "he";
  const html = `<!doctype html>
<html lang="${lang}" dir="${L.dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(c.title)} | ${esc(L.name)}</title>
<meta name="description" content="${esc(c.desc)}">
<meta name="robots" content="noindex, nofollow">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Muzika Party">
<meta property="og:title" content="${esc(c.title)}">
<meta property="og:description" content="${esc(c.desc)}">
<meta property="og:url" content="${prop(lang, p)}">
<meta property="og:image" content="${OWNED}/icons/icon-512.png">
<meta property="og:locale" content="${lang === "he" ? "he_IL" : "en_US"}">
<meta name="twitter:card" content="summary">
<link rel="stylesheet" href="../assets/growth.css">
</head>
<body>
<div class="wrap">
<header class="top"><span class="brand">${esc(L.name)}</span><a href="../${other}/${p[other].file}.html" hreflang="${other}" lang="${other}">${L.other}</a></header>
<main>
<h1>${esc(c.h1)}</h1>
<p class="lead">${esc(c.lead)}</p>
<ul class="facts">${L.facts.map((f) => "<li>" + esc(f) + "</li>").join("")}</ul>
<a class="cta-main" href="${GAME}" rel="noopener">${esc(L.cta)}</a>
<p class="note">${esc(L.note)}</p>
<h2>${esc(L.howH)}</h2>
<ol class="card">${c.steps.map((s) => "<li>" + esc(s) + "</li>").join("")}</ol>
<h2>${esc(L.exH)}</h2>
<ul class="card">${c.ex.map((s) => "<li>" + esc(s) + "</li>").join("")}</ul>
<h2>${esc(L.tipH)}</h2>
<ul class="card">${c.tips.map((s) => "<li>" + esc(s) + "</li>").join("")}</ul>
<p class="alt"><a href="../kit/host-kit-${lang}.html">${esc(L.kit)}</a></p>
</main>
<footer class="foot"><a href="${OWNED}/privacy-policy.html">${esc(L.privacy)}</a><a href="${OWNED}/terms.html">${esc(L.terms)}</a><a href="../index.html">${esc(L.home)}</a></footer>
</div>
</body>
</html>
`;
  fs.writeFileSync(path.join(__dirname, lang, c.file + ".html"), html);
  out[lang + "/" + c.file + ".html"] = { canonical: prop(lang, p), alternates: { he: prop("he", p), en: prop("en", p), "x-default": prop("he", p) } };
}
PAGES.forEach((p) => { page("he", p); page("en", p); });
fs.writeFileSync(path.join(__dirname, "proposed-seo-map.json"), JSON.stringify({ note: "Proposed canonical/hreflang for a FUTURE integration only. Not live; prototype pages are noindex.", pages: out }, null, 2) + "\n");
console.log("pages:", Object.keys(out).length);
