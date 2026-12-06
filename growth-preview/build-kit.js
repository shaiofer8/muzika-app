// MZ-301: generates the printable host kit and the generic partner-pilot sheet (node growth-preview/build-kit.js).
"use strict";
const fs = require("fs"), path = require("path");
const GAME = "https://muzika.sofrimyamim.com/", OWNED = "https://muzika.sofrimyamim.com";
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const T = {
  he: { dir: "rtl", name: "מי מזהה את השיר?", other: "English", cta: "פותחים את המשחק", privacy: "מדיניות פרטיות", terms: "תנאי שימוש", home: "דף ההדגמה", print: "הדפסה", partnerLink: "דף שימוש לשותפים (אופציונלי)", kitLink: "ערכת מארח",
    kit: { title: "ערכת מארח להדפסה", desc: "דף להדפסה או לפתיחה בטלפון: כללים פשוטים, שלושה רעיונות לאירוע וקוד QR שפותח את המשחק.", h1: "ערכת מארח: מי מזהה את השיר?",
      scanH: "סרקו כדי לפתוח את המשחק", scanQ: "קוד QR פותח את המשחק בטלפון של מי שסורק. זו הזמנה לפתוח משחק נפרד, לא משחק מקוון משותף.", urlLabel: "או הקלידו את הכתובת:", alt: "קוד QR שמוביל אל " + GAME,
      rulesH: "כללים בקצרה", rules: ["מארח אחד מחזיק את המכשיר. רק הוא רואה את המסך.", "מחלקים את המשתתפים לקבוצות.", "המארח מפעיל שיר. הקבוצה שמזהה ראשונה קוראת בקול.", "המארח נותן נקודה ועובר לשיר הבא.", "מסכמים בנקודות לפי יעד שהוסכם מראש."],
      evH: "שלושה רעיונות לאירוע", ev: ["ערב חברים: שתי קבוצות, יעד 10 נקודות, רמקול על השולחן.", "ארוחה משפחתית: קבוצות מעורבות של דורות, מחליפים מארח כל כמה שירים.", "מפגש צוות: קבוצות לפי שולחנות, עשר דקות לשבירת קרח."] },
    partner: { title: "דף שימוש לשותפים: טיוטה כללית", desc: "דף קצר ואופציונלי להצגת המשחק במקום או באירוע. טיוטה כללית בלבד.", h1: "דף שימוש לשותפים (אופציונלי)",
      lead: "טיוטה כללית שאפשר להציג באירוע או במקום שבו מארחים משחקים. אין כאן הסכם, הבטחה או שותף מסוים.",
      stepsH: "איך להשתמש", steps: ["הדפיסו את ערכת המארח או הציגו אותה על מסך.", "מי שמארח פותח את המשחק במכשיר אחד ומחלק את הקבוצות.", "אורחים שרוצים לשחק בנפרד יכולים לסרוק את קוד ה-QR ולפתוח את המשחק בטלפון שלהם."],
      limH: "מה הדף לא עושה", lim: ["לא אוסף פרטים ולא מבקש הרשמה.", "לא מבטיח זמינות שירים או שמע.", "לא משחק מקוון משותף: כל מכשיר פותח משחק נפרד."] } },
  en: { dir: "ltr", name: "Who Knows That Song?", other: "עברית", cta: "Open the game", privacy: "Privacy policy", terms: "Terms of use", home: "Preview home", print: "Print", partnerLink: "Partner usage sheet (optional)", kitLink: "Host kit",
    kit: { title: "Printable host kit", desc: "A page to print or open on a phone: simple rules, three event ideas and a QR code that opens the game.", h1: "Host kit: Who Knows That Song?",
      scanH: "Scan to open the game", scanQ: "The QR code opens the game on the phone of whoever scans it. It is an invitation to open a separate game, not live multiplayer.", urlLabel: "Or type the address:", alt: "QR code linking to " + GAME,
      rulesH: "Rules in short", rules: ["One host holds the device. Only the host looks at the screen.", "Split the players into teams.", "The host starts a song. The first team to recognise it calls it out.", "The host awards a point and moves to the next song.", "Finish at a target score agreed in advance."],
      evH: "Three event ideas", ev: ["Friends night: two teams, target 10 points, a speaker on the table.", "Family meal: mixed-generation teams, swap the host every few songs.", "Team meetup: teams by table, a ten-minute icebreaker."] },
    partner: { title: "Partner usage sheet: generic draft", desc: "A short optional sheet for showing the game at a venue or event. A generic draft only.", h1: "Partner usage sheet (optional)",
      lead: "A generic draft that can be shown at an event or a venue that hosts games. It is not an agreement, a promise or about any specific partner.",
      stepsH: "How to use it", steps: ["Print the host kit or show it on a screen.", "The person hosting opens the game on one device and splits the teams.", "Guests who want to play on their own can scan the QR code and open the game on their phone."],
      limH: "What this sheet does not do", lim: ["It does not collect details or ask anyone to sign up.", "It does not promise song or audio availability.", "It is not live multiplayer: each device opens its own separate game."] } }
};
const li = (a) => a.map((s) => "<li>" + esc(s) + "</li>").join("");
function head(lang, title, desc, file) {
  const L = T[lang];
  return `<!doctype html>
<html lang="${lang}" dir="${L.dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | ${esc(L.name)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="noindex, nofollow">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Muzika Party">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${OWNED}/${lang}/${file}/">
<meta property="og:image" content="${OWNED}/icons/icon-512.png">
<meta name="twitter:card" content="summary">
<link rel="stylesheet" href="../assets/growth.css">
</head>
`;
}
function foot(lang) { const L = T[lang]; return `<footer class="foot no-print"><a href="${OWNED}/privacy-policy.html">${esc(L.privacy)}</a><a href="${OWNED}/terms.html">${esc(L.terms)}</a><a href="../index.html">${esc(L.home)}</a></footer>\n</div>\n</body>\n</html>\n`; }
for (const lang of ["he", "en"]) {
  const L = T[lang], k = L.kit, p = L.partner, other = lang === "he" ? "en" : "he";
  fs.writeFileSync(path.join(__dirname, "kit", "host-kit-" + lang + ".html"), head(lang, k.title, k.desc, "host-kit") + `<body>
<div class="wrap">
<header class="top no-print"><span class="brand">${esc(L.name)}</span><a href="host-kit-${other}.html" hreflang="${other}" lang="${other}">${T[other].other}</a></header>
<main>
<h1>${esc(k.h1)}</h1>
<button type="button" class="print-btn no-print" id="printBtn" hidden>${esc(L.print)}</button>
<h2>${esc(k.scanH)}</h2>
<div class="qr-box"><img src="../assets/game-qr.svg" width="296" height="296" alt="${esc(k.alt)}"><span>${esc(k.urlLabel)}</span><span class="url">${GAME}</span></div>
<p class="note">${esc(k.scanQ)}</p>
<a class="cta-main no-print" href="${GAME}" rel="noopener">${esc(L.cta)}</a>
<h2>${esc(k.rulesH)}</h2>
<ol class="card">${li(k.rules)}</ol>
<h2>${esc(k.evH)}</h2>
<ul class="card">${li(k.ev)}</ul>
<p class="alt no-print"><a href="partner-pilot-${lang}.html">${esc(L.partnerLink)}</a></p>
</main>
${foot(lang).replace("</body>", '<script src="../assets/kit.js"></script>\n</body>')}`);
  fs.writeFileSync(path.join(__dirname, "kit", "partner-pilot-" + lang + ".html"), head(lang, p.title, p.desc, "partner-pilot") + `<body>
<div class="wrap">
<header class="top"><span class="brand">${esc(L.name)}</span><a href="partner-pilot-${other}.html" hreflang="${other}" lang="${other}">${T[other].other}</a></header>
<main>
<h1>${esc(p.h1)}</h1>
<p class="lead">${esc(p.lead)}</p>
<h2>${esc(p.stepsH)}</h2>
<ol class="card">${li(p.steps)}</ol>
<h2>${esc(p.limH)}</h2>
<ul class="card">${li(p.lim)}</ul>
<a class="cta-main" href="${GAME}" rel="noopener">${esc(L.cta)}</a>
<p class="alt"><a href="host-kit-${lang}.html">${esc(L.kitLink)}</a></p>
</main>
${foot(lang)}`);
}
// preview index (no CTA to the game; list of local pages)
const rows = [["he/music-party.html", "מסיבה עם חברים"], ["he/family-game-night.html", "ערב משפחתי"], ["he/team-activity.html", "פעילות צוות"], ["en/music-party.html", "Party with friends"], ["en/family-game-night.html", "Family game night"], ["en/team-activity.html", "Team activity"], ["kit/host-kit-he.html", "ערכת מארח"], ["kit/host-kit-en.html", "Host kit"], ["kit/partner-pilot-he.html", "דף שותפים"], ["kit/partner-pilot-en.html", "Partner sheet"]];
fs.writeFileSync(path.join(__dirname, "index.html"), `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Muzika growth preview (draft)</title>
<meta name="description" content="Local draft preview of organic landing pages and a host kit. Not published.">
<meta name="robots" content="noindex, nofollow">
<link rel="stylesheet" href="assets/growth.css">
</head>
<body>
<div class="wrap"><main>
<h1>Growth preview (draft, not published)</h1>
<p class="lead">Local prototype pages. Not for indexing, no live routes.</p>
<ul class="card">${rows.map((r) => `<li><a href="${r[0]}">${r[1]}</a></li>`).join("")}</ul>
</main></div>
</body>
</html>
`);
console.log("kit ok");
