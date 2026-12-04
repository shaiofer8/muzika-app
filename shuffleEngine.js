// shuffleEngine.js — מנוע בחירה חכם (spec-smart-shuffle-engine): לא Pure
// Random, אלא Variety + Recognition + Challenge + Surprise. מוסיף לגבי
// המנגנון הקודם (שמנע רק חזרה מיידית) הימנעות רכה מ: אותו אמן ברצף, אותה
// שנה ברצף, רצף עשור אחד, ורצף רמת-קושי אחת — עם נפילה חינה (graceful
// degradation, CAP-6) כשמאגר הבחירה קטן מדי בשביל לקיים את כל האילוצים.
//
// CAP-5 (ללא חזרה בתוך Session): בניגוד לגרסה קודמת שרק הורידה עדיפות
// לשירים ששמעו, כאן זה חסימה קשה — שיר לעולם לא חוזר כל עוד יש שיר אחר
// במאגר שלא נוגן ב-Session הנוכחי. רק כששמעו את כל המאגר (מחזור מלא)
// המחזור מתחיל מחדש — ראה pick() למטה.
//
// עצמאי לגמרי מ-app.js/musicProvider.js — מקבל pool (מערך שירים) בכל
// pick() ומחזיר שיר אחד; app.js אחראי על commit() בפועל אחרי שהבחירה
// אושרה (כדי לתמוך ב"הצצה" לשיר הבא לצורך preload בלי לקבוע אותו).
(function () {
  "use strict";

  var RECENT_ARTIST_LOOKBACK = 2; // כמה בחירות אחרונות בודקים למניעת אותו אמן
  var RECENT_YEAR_LOOKBACK = 2;   // כנ"ל לגבי אותה שנה בדיוק
  var STREAK_LEN_DECADE = 3;      // רצף מקסימלי מותר מאותו עשור לפני שמחייבים גיוון
  var STREAK_LEN_DIFFICULTY = 3;  // כנ"ל לגבי רמת קושי זהה

  function difficultyOf(song) {
    return song.difficulty || "medium"; // שיר בלי תיוג נחשב ניטרלי (Assumptions)
  }

  function decadeOf(song) {
    if (typeof song.era === "number") return song.era;
    if (typeof song.year === "number") return Math.floor(song.year / 10) * 10;
    return null;
  }

  function tailAllSame(list, keyFn) {
    if (!list.length) return false;
    var key = keyFn(list[0]);
    if (key === null || key === undefined) return false;
    for (var i = 1; i < list.length; i++) {
      if (keyFn(list[i]) !== key) return false;
    }
    return true;
  }

  // בודק אם song מפר אחד מהחוקים הפעילים ב-rules ביחס להיסטוריה האחרונה.
  // (CAP-1 — "לא לחזור על השיר הרגעי" — לא נבדק כאן: הוא מובטח כבר ע"י
  // pick() דרך רשימת "השירים שלא נוגנו עדיין", כי השיר הרגעי תמיד כבר
  // committed ולכן כבר "נוגן".)
  function violatesRules(song, history, rules) {
    if (rules.artist) {
      var recentArtists = history.slice(-RECENT_ARTIST_LOOKBACK);
      for (var i = 0; i < recentArtists.length; i++) {
        if (recentArtists[i].artist === song.artist) return true;
      }
    }

    if (rules.year) {
      var recentYears = history.slice(-RECENT_YEAR_LOOKBACK);
      for (var j = 0; j < recentYears.length; j++) {
        if (recentYears[j].year === song.year) return true;
      }
    }

    if (rules.decade) {
      var decadeStreak = history.slice(-(STREAK_LEN_DECADE - 1));
      if (decadeStreak.length === STREAK_LEN_DECADE - 1 &&
        tailAllSame(decadeStreak, decadeOf) && decadeOf(song) === decadeOf(decadeStreak[0])) {
        return true;
      }
    }

    if (rules.difficulty) {
      var diffStreak = history.slice(-(STREAK_LEN_DIFFICULTY - 1));
      if (diffStreak.length === STREAK_LEN_DIFFICULTY - 1 &&
        tailAllSame(diffStreak, difficultyOf) && difficultyOf(song) === difficultyOf(diffStreak[0])) {
        return true;
      }
    }

    return false;
  }

  // CAP-6: סדר עדיפות ויתור כשהמאגר לא מאפשר לקיים הכל — קודם מוותרים על
  // קושי, אחר כך עשור, אחר כך שנה, לבסוף אמן; "לא לחזור על השיר הרגעי"
  // (CAP-1) לעולם לא מוותרים עליו כל עוד יש חלופה.
  var RULE_SETS = [
    { artist: true, year: true, decade: true, difficulty: true },
    { artist: true, year: true, decade: true, difficulty: false },
    { artist: true, year: true, decade: false, difficulty: false },
    { artist: true, year: false, decade: false, difficulty: false },
    {}
  ];

  function rand() {
    return typeof window.MuzikaRandom === "function" ? window.MuzikaRandom() : Math.random();
  }

  // MZ-203: זהות יציבה של שיר — מזהה ההקלטה של ה-provider (case-sensitive), ובהיעדרו
  // artist|title. אובייקטים שקולים (אחרי טעינה מחדש) מקבלים אותו מפתח; כיסויים
  // (אותו אמן/שם, מזהה שונה) נשארים נבדלים.
  function keyOf(song) {
    if (!song) return "";
    var id = song.providerTrackId || song.youtubeId;
    if (typeof id === "string" && id) return "id:" + id;
    return "at:" + song.artist + "|" + song.title;
  }

  var HISTORY_MAX = 50;    // חסם להיסטוריה (הכללים מסתכלים לכל היותר 2 אחורה)
  var PLAYED_MAX = 5000;   // חסם גס ל-played בין מחזורים (מעבר מסננים/שפות)

  function create() {
    var history = []; // שירים שאושרו (commit), מהישן לחדש, חסום ל-HISTORY_MAX
    var played = new Set(); // מפתחות שנוגנו במחזור הנוכחי — החסימה הקשה של CAP-5
    var version = 0;  // עולה בכל commit/reset; מבטל את מטמון ה"הצצה"
    var peeked = null; // { sig, version, key, song } — הצצה חוזרת על אותו מאגר לא צורכת אקראיות

    function lastKey() { return history.length ? keyOf(history[history.length - 1]) : null; }

    // טהור: לא משנה history/played. מחזור מלא => מחזור "וירטואלי" שבו רק השיר האחרון חסום;
    // האיפוס בפועל קורה ב-commit של שיר שכבר נוגן.
    function choose(pool) {
      var unplayed = pool.filter(function (song) { return !played.has(keyOf(song)); });
      if (!unplayed.length) {
        var lk = lastKey();
        unplayed = pool.filter(function (song) { return keyOf(song) !== lk; });
        if (!unplayed.length) unplayed = pool.slice(); // שיר בודד — אין חלופה
      }
      if (unplayed.length === 1) return unplayed[0];

      for (var r = 0; r < RULE_SETS.length; r++) {
        var candidates = unplayed.filter(function (song) {
          return !violatesRules(song, history, RULE_SETS[r]);
        });
        if (candidates.length) return candidates[Math.floor(rand() * candidates.length)];
      }
      return unplayed[Math.floor(rand() * unplayed.length)];
    }

    function pick(pool) {
      if (!Array.isArray(pool) || !pool.length) return null;
      var clean = pool.filter(function (s) { return s && typeof s === "object"; });
      if (!clean.length) return null;
      var sig = clean.map(keyOf).join("\n");
      if (peeked && peeked.version === version && peeked.sig === sig) return peeked.song;
      var song = choose(clean);
      peeked = { sig: sig, version: version, song: song };
      return song;
    }

    return {
      // הצצה בלבד: אין שינוי מצב (history/played), וקריאות חוזרות על אותו מאגר מחזירות אותו שיר.
      pick: pick,
      commit: function (song) {
        if (!song) return;
        var k = keyOf(song);
        // שיר שכבר נוגן נבחר רק כשהמחזור הסתיים => מתחילים מחזור חדש.
        if (played.has(k)) played = new Set();
        history.push(song);
        if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
        played.add(k);
        if (played.size > PLAYED_MAX) {
          var drop = played.size - PLAYED_MAX;
          played.forEach(function (key) { if (drop > 0) { played.delete(key); drop--; } });
        }
        version++;
        peeked = null;
      },
      reset: function () {
        history = [];
        played = new Set();
        version++;
        peeked = null;
      },
      size: function () { return { history: history.length, played: played.size }; }
    };
  }

  window.MuzikaShuffleEngine = { create: create, keyOf: keyOf };
})();
