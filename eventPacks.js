// eventPacks.js — MZ-207: optional event presets + a pure local eligibility planner.
// Independent module: no DOM, no network, no storage, no catalog writes. The caller passes
// already-eligible song records; this module only filters, plans and explains.
// Not wired into the UI (no live switch). Works in the browser (window.MuzikaEventPacks) and Node.
(function (root) {
  "use strict";

  var LOCALES = ["he", "en", "ar", "de", "es", "fr", "hi", "it", "ja", "ko", "pt", "ru", "tr", "vi", "zh"];
  var DEFAULT_LOCALE = "he";
  var OK_STATUS = { verified: 1, ok: 1, active: 1 };

  // Localized label + short description per pack, 15 canonical locale keys each.
  var TEXT = {
    friends: {
      he: ["ערב חברים", "שירים שכולם מכירים, תחרות קלילה ובלי לחץ."],
      en: ["Friends night", "Songs everyone knows, light competition, no pressure."],
      ar: ["سهرة أصدقاء", "أغانٍ يعرفها الجميع ومنافسة خفيفة بلا ضغط."],
      de: ["Freundesabend", "Lieder, die jeder kennt, lockerer Wettbewerb ohne Druck."],
      es: ["Noche de amigos", "Canciones que todos conocen, competencia ligera y sin presión."],
      fr: ["Soirée entre amis", "Des chansons que tout le monde connaît, une compétition légère."],
      hi: ["दोस्तों की शाम", "ऐसे गाने जो सब जानते हैं, हल्की-फुल्की प्रतियोगिता।"],
      it: ["Serata tra amici", "Canzoni che conoscono tutti, sfida leggera e senza stress."],
      ja: ["友だちの夜", "みんなが知っている曲で、気軽に盛り上がろう。"],
      ko: ["친구들과의 밤", "모두가 아는 노래로 가볍게 즐기는 대결."],
      pt: ["Noite de amigos", "Músicas que todos conhecem, disputa leve e sem pressão."],
      ru: ["Вечер с друзьями", "Песни, которые знают все, лёгкое соревнование."],
      tr: ["Arkadaş gecesi", "Herkesin bildiği şarkılar, rahat bir yarışma."],
      vi: ["Tối bạn bè", "Những bài hát ai cũng biết, thi đấu nhẹ nhàng."],
      zh: ["朋友之夜", "大家都熟悉的歌曲，轻松比拼。"]
    },
    family: {
      he: ["משפחה", "מתאים לכל הגילאים. מסנן רק לפי סימון מאומת במאגר."],
      en: ["Family", "Made for all ages. Filters only by verified catalog metadata."],
      ar: ["العائلة", "مناسب لكل الأعمار. يعتمد فقط على بيانات موثّقة في الكتالوج."],
      de: ["Familie", "Für alle Altersgruppen. Filtert nur nach verifizierten Katalogdaten."],
      es: ["Familia", "Para todas las edades. Filtra solo con metadatos verificados."],
      fr: ["Famille", "Pour tous les âges. Ne filtre que sur des métadonnées vérifiées."],
      hi: ["परिवार", "सभी उम्र के लिए। केवल सत्यापित कैटलॉग डेटा से फ़िल्टर।"],
      it: ["Famiglia", "Per ogni età. Filtra solo con metadati verificati."],
      ja: ["ファミリー", "全年齢向け。確認済みのメタデータのみで絞り込みます。"],
      ko: ["가족", "모든 연령대용. 검증된 메타데이터로만 걸러냅니다."],
      pt: ["Família", "Para todas as idades. Filtra só por metadados verificados."],
      ru: ["Семья", "Для любого возраста. Фильтр только по проверенным данным каталога."],
      tr: ["Aile", "Her yaş için. Yalnızca doğrulanmış katalog verisiyle filtreler."],
      vi: ["Gia đình", "Cho mọi lứa tuổi. Chỉ lọc theo dữ liệu danh mục đã xác minh."],
      zh: ["家庭", "适合所有年龄。仅依据已验证的曲库信息筛选。"]
    },
    intergenerational: {
      he: ["בין דורות", "שירים מכמה עשורים, כדי שגם סבא וגם נכד יצטרפו."],
      en: ["Across generations", "Songs from several decades so grandparents and kids both join in."],
      ar: ["بين الأجيال", "أغانٍ من عدة عقود ليشارك الجد والحفيد معًا."],
      de: ["Generationenmix", "Lieder aus mehreren Jahrzehnten, damit Oma und Enkel mitspielen."],
      es: ["Entre generaciones", "Canciones de varias décadas para que abuelos y nietos jueguen juntos."],
      fr: ["Entre générations", "Des chansons de plusieurs décennies pour jouer de 7 à 77 ans."],
      hi: ["पीढ़ियों के बीच", "कई दशकों के गाने, ताकि दादा और पोता साथ खेलें।"],
      it: ["Tra generazioni", "Canzoni di più decenni, così giocano nonni e nipoti."],
      ja: ["世代をこえて", "複数の年代の曲で、祖父母も孫も一緒に楽しめます。"],
      ko: ["세대 공감", "여러 연대의 노래로 할머니도 손주도 함께합니다."],
      pt: ["Entre gerações", "Músicas de várias décadas para avós e netos jogarem juntos."],
      ru: ["Для всех поколений", "Песни разных десятилетий — играют и бабушки, и внуки."],
      tr: ["Kuşaklar arası", "Büyükanne ve torun birlikte oynasın diye farklı on yıllardan şarkılar."],
      vi: ["Nhiều thế hệ", "Bài hát từ nhiều thập niên để ông bà và cháu cùng chơi."],
      zh: ["代际同乐", "涵盖多个年代的歌曲，祖孙都能参与。"]
    },
    birthday: {
      he: ["יום הולדת", "משחק חגיגי וארוך יותר, עם הרבה סיבובים לאורחים."],
      en: ["Birthday", "A festive, longer game with plenty of rounds for the guests."],
      ar: ["عيد ميلاد", "لعبة احتفالية أطول بجولات كثيرة للضيوف."],
      de: ["Geburtstag", "Ein festliches, längeres Spiel mit vielen Runden für die Gäste."],
      es: ["Cumpleaños", "Un juego festivo y más largo, con muchas rondas para los invitados."],
      fr: ["Anniversaire", "Une partie festive et plus longue, avec beaucoup de manches."],
      hi: ["जन्मदिन", "मेहमानों के लिए ढेर सारे राउंड वाला लंबा उत्सवी खेल।"],
      it: ["Compleanno", "Una partita festosa e più lunga, con tanti round per gli ospiti."],
      ja: ["誕生日", "ゲストみんなで遊べる、ラウンド多めのお祝いゲーム。"],
      ko: ["생일 파티", "손님을 위한 라운드가 많은 긴 축하 게임."],
      pt: ["Aniversário", "Um jogo festivo e mais longo, com muitas rodadas para os convidados."],
      ru: ["День рождения", "Праздничная игра подлиннее, с множеством раундов для гостей."],
      tr: ["Doğum günü", "Misafirler için çok turlu, daha uzun şenlikli oyun."],
      vi: ["Sinh nhật", "Trò chơi dài hơn, nhiều vòng cho khách mời."],
      zh: ["生日派对", "回合更多、时间更长的庆祝游戏。"]
    },
    work: {
      he: ["מפגש עבודה", "קצר ונגיש לצוות, בלי שירים שדורשים ידע מוזיקלי."],
      en: ["Work gathering", "Short and easy for a team, no deep music knowledge needed."],
      ar: ["لقاء عمل", "قصير وسهل للفريق دون حاجة إلى معرفة موسيقية عميقة."],
      de: ["Teamevent", "Kurz und leicht für das Team, ohne Musikkenntnisse."],
      es: ["Reunión de trabajo", "Corto y fácil para el equipo, sin saber mucho de música."],
      fr: ["Rencontre d'équipe", "Court et accessible pour l'équipe, sans expertise musicale."],
      hi: ["ऑफ़िस मिलन", "टीम के लिए छोटा और आसान, संगीत का गहरा ज्ञान ज़रूरी नहीं।"],
      it: ["Incontro di lavoro", "Breve e facile per il team, senza bisogno di essere esperti."],
      ja: ["職場の集まり", "短くて簡単。音楽の知識は不要です。"],
      ko: ["회사 모임", "팀이 가볍게 즐기는 짧은 게임. 음악 지식이 필요 없습니다."],
      pt: ["Encontro de equipe", "Curto e fácil para o time, sem exigir conhecimento musical."],
      ru: ["Рабочая встреча", "Коротко и просто для команды, знание музыки не нужно."],
      tr: ["İş buluşması", "Ekip için kısa ve kolay, müzik bilgisi gerekmez."],
      vi: ["Gặp gỡ đồng nghiệp", "Ngắn gọn, dễ chơi cho cả nhóm, không cần am hiểu nhạc."],
      zh: ["团队聚会", "简短易玩，无需专业音乐知识。"]
    },
    travel: {
      he: ["בדרך", "שירים ממספר שפות, מתאים לנסיעה ולטיול."],
      en: ["On the road", "Songs from several languages, great for trips and travel."],
      ar: ["في الطريق", "أغانٍ بعدة لغات، مناسبة للسفر والرحلات."],
      de: ["Unterwegs", "Lieder in mehreren Sprachen, ideal für Reisen und Ausflüge."],
      es: ["De viaje", "Canciones en varios idiomas, ideales para viajes."],
      fr: ["En voyage", "Des chansons en plusieurs langues, idéales pour la route."],
      hi: ["सफ़र में", "कई भाषाओं के गाने, यात्रा और सैर के लिए बढ़िया।"],
      it: ["In viaggio", "Canzoni in più lingue, perfette per le trasferte."],
      ja: ["旅のおとも", "いろいろな言語の曲で、移動中も盛り上がります。"],
      ko: ["여행길", "여러 언어의 노래로 이동 중에도 즐거워요."],
      pt: ["Na estrada", "Músicas em vários idiomas, ótimas para viagens."],
      ru: ["В дороге", "Песни на разных языках — отлично для поездок."],
      tr: ["Yolda", "Birden çok dilde şarkılar, yolculuk için ideal."],
      vi: ["Trên đường", "Bài hát nhiều ngôn ngữ, hợp cho chuyến đi."],
      zh: ["旅途中", "多语言歌曲，适合旅行途中。"]
    },
    nostalgia: {
      he: ["נוסטלגיה ועשורים", "שירים משנות ה-90 ומטה, מסע בזמן."],
      en: ["Nostalgia & decades", "Songs from the 1990s and earlier, a trip back in time."],
      ar: ["حنين وعقود", "أغانٍ من التسعينيات وما قبلها، رحلة في الزمن."],
      de: ["Nostalgie & Jahrzehnte", "Lieder aus den 90ern und früher, eine Zeitreise."],
      es: ["Nostalgia y décadas", "Canciones de los 90 y anteriores, un viaje en el tiempo."],
      fr: ["Nostalgie et décennies", "Des chansons des années 90 et avant, un voyage dans le temps."],
      hi: ["यादें और दशक", "90 के दशक और उससे पहले के गाने, समय की सैर।"],
      it: ["Nostalgia e decenni", "Canzoni degli anni 90 e prima, un viaggio nel tempo."],
      ja: ["懐かしの年代", "1990年代以前の曲で、タイムトリップ。"],
      ko: ["추억의 연대", "1990년대 이전 노래로 떠나는 시간 여행."],
      pt: ["Nostalgia e décadas", "Músicas dos anos 90 e anteriores, uma viagem no tempo."],
      ru: ["Ностальгия и десятилетия", "Песни 1990-х и раньше — путешествие во времени."],
      tr: ["Nostalji ve on yıllar", "90'lar ve öncesinden şarkılar, zamanda yolculuk."],
      vi: ["Hoài niệm & thập niên", "Bài hát từ thập niên 90 trở về trước, chuyến du hành thời gian."],
      zh: ["怀旧年代", "1990年代及更早的歌曲，一场时光之旅。"]
    },
    challenge: {
      he: ["אתגר קצר", "חמישה סיבובים מהירים, מי מנצח?"],
      en: ["Short challenge", "Five quick rounds, who wins?"],
      ar: ["تحدٍّ قصير", "خمس جولات سريعة، من سيفوز؟"],
      de: ["Kurze Challenge", "Fünf schnelle Runden, wer gewinnt?"],
      es: ["Reto corto", "Cinco rondas rápidas, ¿quién gana?"],
      fr: ["Défi express", "Cinq manches rapides, qui gagne ?"],
      hi: ["छोटी चुनौती", "पाँच तेज़ राउंड, कौन जीतेगा?"],
      it: ["Sfida breve", "Cinque round veloci, chi vince?"],
      ja: ["ショートチャレンジ", "5ラウンドの短期決戦。勝つのはだれ？"],
      ko: ["짧은 챌린지", "빠른 5라운드, 누가 이길까요?"],
      pt: ["Desafio rápido", "Cinco rodadas rápidas, quem vence?"],
      ru: ["Короткий вызов", "Пять быстрых раундов — кто победит?"],
      tr: ["Kısa meydan okuma", "Beş hızlı tur, kim kazanır?"],
      vi: ["Thử thách nhanh", "Năm vòng chớp nhoáng, ai thắng?"],
      zh: ["快速挑战", "五个快速回合，谁会赢？"]
    }
  };

  // Pack definitions. rounds: {min, default, max}. strategy: random | decadeSpread | langSpread.
  var PACKS = {
    friends: { rounds: { min: 5, def: 10, max: 30 }, strategy: "random", roundTypes: ["classic", "year", "artist"] },
    family: { rounds: { min: 5, def: 10, max: 30 }, strategy: "random", roundTypes: ["classic", "artist"], requireChildSafe: true },
    intergenerational: { rounds: { min: 6, def: 12, max: 30 }, strategy: "decadeSpread", roundTypes: ["classic", "decade", "year"], minDecades: 3 },
    birthday: { rounds: { min: 10, def: 20, max: 50 }, strategy: "random", roundTypes: ["classic", "year", "artist", "decade"] },
    work: { rounds: { min: 5, def: 8, max: 15 }, strategy: "random", roundTypes: ["classic", "artist"] },
    travel: { rounds: { min: 5, def: 12, max: 40 }, strategy: "langSpread", roundTypes: ["classic", "artist"] },
    nostalgia: { rounds: { min: 5, def: 12, max: 30 }, strategy: "decadeSpread", roundTypes: ["classic", "decade", "year"], filters: { maxYear: 1999 } },
    challenge: { rounds: { min: 5, def: 5, max: 5 }, strategy: "random", roundTypes: ["classic", "year"] }
  };
  var PACK_IDS = Object.keys(PACKS);
  var ROUND_TYPES = ["classic", "year", "decade", "artist"];

  // ---- helpers ----
  function norm(s) {
    var t = String(s == null ? "" : s).toLowerCase();
    try { t = t.normalize("NFKD").replace(/[̀-ͯ]/g, ""); } catch (e) { /* old engines */ }
    return t.replace(/[’‘`]/g, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim();
  }
  function hashSeed(seed) {
    var s = String(seed), h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    var a = hashSeed(seed);
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rand) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function isInt(n) { return typeof n === "number" && isFinite(n) && Math.floor(n) === n; }
  function str(v) { return typeof v === "string" ? v.trim() : ""; }
  function inc(map, k) { map[k] = (map[k] || 0) + 1; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  function listPacks(locale) {
    var loc = locale == null ? DEFAULT_LOCALE : locale;
    if (LOCALES.indexOf(loc) < 0) return { ok: false, reasonCodes: ["UNSUPPORTED_LOCALE"], packs: [] };
    return {
      ok: true, locale: loc, reasonCodes: [],
      packs: PACK_IDS.map(function (id) { return describePack(id, loc); })
    };
  }
  function describePack(id, locale) {
    var p = PACKS[id];
    if (!p || !has(TEXT, id) || LOCALES.indexOf(locale) < 0) return null;
    return {
      id: id, label: TEXT[id][locale][0], description: TEXT[id][locale][1],
      rounds: { min: p.rounds.min, default: p.rounds.def, max: p.rounds.max },
      requiresVerifiedChildSafe: !!p.requireChildSafe,
      defaultFilters: p.filters ? JSON.parse(JSON.stringify(p.filters)) : {}
    };
  }

  // Normalize a catalog record. Returns {song} or {reject: CODE}.
  function normalizeSong(rec, nowYear) {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) return { reject: "MALFORMED_RECORD" };
    var title = str(rec.title), artist = str(rec.artist);
    if (!title || !artist) return { reject: "MISSING_TITLE_OR_ARTIST" };
    if (rec.status != null && !OK_STATUS[String(rec.status).toLowerCase()]) return { reject: "STATUS_NOT_ELIGIBLE" };
    var yid = str(rec.youtubeId);
    var key = norm(artist) + "|" + norm(title);
    var year = (isInt(rec.year) && rec.year >= 1900 && rec.year <= nowYear && rec.yearVerified !== false) ? rec.year : null;
    var lang = str(rec.lang || rec.language).toLowerCase() || null;
    return {
      song: {
        id: yid || key, dedupeKey: key, title: title, artist: artist, artistKey: norm(artist),
        year: year, decade: year == null ? null : Math.floor(year / 10) * 10, lang: lang,
        childSafeVerified: rec.childSafeVerified === true && rec.childSafe === true,
        source: rec
      }
    };
  }

  // plan(opts): see the integration contract at the bottom of the file.
  function plan(opts) {
    opts = opts || {};
    var reasons = [], alts = [];
    function fail(status, code, extra) {
      reasons.push(code);
      var r = baseResult(status);
      if (extra) Object.keys(extra).forEach(function (k) { r[k] = extra[k]; });
      return r;
    }
    var nowYear = isInt(opts.nowYear) ? opts.nowYear : new Date().getFullYear();
    var locale = opts.uiLocale == null ? DEFAULT_LOCALE : opts.uiLocale;
    var seedUsed = opts.seed == null || opts.seed === "" ? "default" : String(opts.seed);
    if (opts.seed == null || opts.seed === "") reasons.push("SEED_DEFAULTED");

    function baseResult(status) {
      return {
        ok: status === "ok", status: status, packId: opts.packId || null, labelLocale: locale,
        label: null, description: null, seed: seedUsed,
        requestedRounds: null, plannedRounds: 0, rounds: [],
        coverage: null, availableRoundTypes: {}, reasonCodes: reasons, alternatives: alts
      };
    }

    if (LOCALES.indexOf(locale) < 0) return fail("invalid_input", "UNSUPPORTED_LOCALE");
    var pack = has(PACKS, opts.packId) ? PACKS[opts.packId] : null;
    if (!pack) return fail("invalid_input", "UNKNOWN_PACK");
    var desc = describePack(opts.packId, locale);
    function done(r) { r.label = desc.label; r.description = desc.description; return r; }
    function failP(status, code, extra) { return done(fail(status, code, extra)); }

    if (!Array.isArray(opts.songs)) return failP("invalid_input", "SONGS_NOT_ARRAY");
    var songLangs = opts.songLanguages == null ? null : opts.songLanguages;
    if (songLangs != null && (!Array.isArray(songLangs) || !songLangs.length || songLangs.some(function (l) { return LOCALES.indexOf(l) < 0; })))
      return failP("invalid_input", "UNSUPPORTED_SONG_LANGUAGE");

    // rounds
    var rounds = opts.rounds == null ? pack.rounds.def : opts.rounds;
    if (!isInt(rounds) || rounds < pack.rounds.min || rounds > pack.rounds.max) {
      alts.push({ code: "USE_PACK_DEFAULT_ROUNDS", rounds: pack.rounds.def });
      return failP("invalid_input", "ROUNDS_OUT_OF_PACK_RANGE", { requestedRounds: opts.rounds == null ? null : opts.rounds });
    }
    if (opts.maxRounds != null && (!isInt(opts.maxRounds) || opts.maxRounds < 1 || rounds > opts.maxRounds)) {
      alts.push({ code: "REDUCE_ROUNDS", rounds: isInt(opts.maxRounds) && opts.maxRounds >= pack.rounds.min ? Math.min(opts.maxRounds, pack.rounds.max) : pack.rounds.min });
      return failP("invalid_input", "ROUNDS_EXCEED_BUDGET", { requestedRounds: rounds });
    }

    // filters: caller filters intersected with the pack's defaults, conflicts reported
    var f = opts.filters && typeof opts.filters === "object" ? opts.filters : {};
    var minY = isInt(f.minYear) ? f.minYear : null, maxY = isInt(f.maxYear) ? f.maxYear : null;
    var packMax = pack.filters && pack.filters.maxYear;
    var packRangeDropped = !!opts.dropPackFilters;
    if (packMax != null && !packRangeDropped) {
      if (maxY == null || maxY > packMax) { maxY = packMax; reasons.push("PACK_YEAR_RANGE_APPLIED"); }
    }
    if (minY != null && maxY != null && minY > maxY) {
      alts.push({ code: "DROP_PACK_YEAR_RANGE" }, { code: "REMOVE_YEAR_FILTER" });
      return failP("insufficient", "FILTER_CONFLICT", { requestedRounds: rounds });
    }
    var excludeIds = {}, excludeArtists = {}, recent = {};
    (Array.isArray(f.excludeIds) ? f.excludeIds : []).forEach(function (x) { excludeIds[String(x)] = 1; });
    (Array.isArray(f.excludeArtists) ? f.excludeArtists : []).forEach(function (x) { excludeArtists[norm(x)] = 1; });
    (Array.isArray(opts.recentIds) ? opts.recentIds : []).forEach(function (x) { recent[String(x)] = 1; });
    var needChildSafe = f.childSafeOnly === true || (pack.requireChildSafe && !opts.dropChildSafeRequirement);
    var allowRepeats = opts.allowRepeats === true;

    // ingest
    var seen = {}, pool = [], rejected = {}, cov = {
      received: opts.songs.length, valid: 0, duplicates: 0, rejected: rejected,
      excludedByFilter: {}, matched: 0, byLanguage: {}, byDecade: {}, withYear: 0, childSafeVerified: 0
    };
    opts.songs.forEach(function (rec) {
      var n = normalizeSong(rec, nowYear);
      if (n.reject) { inc(rejected, n.reject); return; }
      var s = n.song;
      if (seen[s.dedupeKey] || seen["id:" + s.id]) { cov.duplicates++; return; }
      seen[s.dedupeKey] = 1; seen["id:" + s.id] = 1;
      cov.valid++;
      var why = null;
      if (excludeIds[s.id] || excludeIds[s.dedupeKey]) why = "EXCLUDED_ID";
      else if (excludeArtists[s.artistKey]) why = "EXCLUDED_ARTIST";
      else if (songLangs && (!s.lang || songLangs.indexOf(s.lang) < 0)) why = s.lang ? "LANGUAGE_FILTER" : "LANGUAGE_UNKNOWN";
      else if ((minY != null || maxY != null) && s.year == null) why = "YEAR_UNKNOWN_FOR_YEAR_FILTER";
      else if (minY != null && s.year < minY) why = "BEFORE_MIN_YEAR";
      else if (maxY != null && s.year > maxY) why = "AFTER_MAX_YEAR";
      else if (needChildSafe && !s.childSafeVerified) why = "CHILD_SAFE_NOT_VERIFIED";
      if (why) { inc(cov.excludedByFilter, why); return; }
      pool.push(s);
    });
    // stable order independent of caller order => same seed, same plan
    pool.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    cov.matched = pool.length;
    pool.forEach(function (s) {
      inc(cov.byLanguage, s.lang || "unknown");
      if (s.year != null) { cov.withYear++; inc(cov.byDecade, String(s.decade)); }
      if (s.childSafeVerified) cov.childSafeVerified++;
    });

    // available round types on the matched pool
    var decades = {}, artists = {};
    pool.forEach(function (s) { if (s.decade != null) decades[s.decade] = 1; artists[s.artistKey] = 1; });
    var avail = {};
    if (pool.length) avail.classic = pool.length;
    if (cov.withYear) avail.year = cov.withYear;
    if (Object.keys(decades).length >= 2) avail.decade = cov.withYear;
    if (Object.keys(artists).length >= 4) avail.artist = pool.length;

    function result(status) {
      var r = done(baseResult(status));
      r.requestedRounds = rounds; r.coverage = cov; r.availableRoundTypes = avail;
      return r;
    }

    // caller-requested round types must exist: no silent fallback
    var wantTypes = opts.roundTypes == null ? pack.roundTypes : opts.roundTypes;
    if (!Array.isArray(wantTypes) || !wantTypes.length || wantTypes.some(function (t) { return ROUND_TYPES.indexOf(t) < 0; })) {
      reasons.push("UNKNOWN_ROUND_TYPE");
      var bad = result("invalid_input"); return bad;
    }
    var types;
    if (opts.roundTypes == null) {
      types = wantTypes.filter(function (t) { return avail[t]; });
    } else {
      var missing = wantTypes.filter(function (t) { return !avail[t]; });
      if (missing.length) {
        reasons.push("ROUND_TYPE_UNAVAILABLE");
        if (avail.classic) alts.push({ code: "USE_AVAILABLE_ROUND_TYPES", roundTypes: ROUND_TYPES.filter(function (t) { return avail[t]; }) });
        return afterAlternatives(result("insufficient"));
      }
      types = wantTypes.slice();
    }

    if (pack.minDecades && Object.keys(decades).length < pack.minDecades) {
      reasons.push("LOW_DECADE_SPREAD");
    }

    // pool size
    var needed = rounds;
    if (pool.length < needed && !allowRepeats) {
      reasons.push(pool.length === 0 ? "EMPTY_POOL" : "INSUFFICIENT_POOL");
      return afterAlternatives(result("insufficient"));
    }
    if (pool.length === 0) { reasons.push("EMPTY_POOL"); return afterAlternatives(result("insufficient")); }

    // select
    var rand = rng(seedUsed + "|" + opts.packId);
    var fresh = shuffle(pool.filter(function (s) { return !recent[s.id]; }), rand);
    var stale = shuffle(pool.filter(function (s) { return recent[s.id]; }), rand);
    var ordered = fresh.concat(stale);
    var picks = [], used = {}, bucketUse = {};
    function bucketOf(s) {
      if (pack.strategy === "decadeSpread") return s.decade == null ? "?" : String(s.decade);
      if (pack.strategy === "langSpread") return s.lang || "?";
      return "all";
    }
    var recentReused = false;
    for (var i = 0; i < needed; i++) {
      if (picks.length && picks.length % pool.length === 0) used = {}; // only reachable with allowRepeats
      var prev = picks.length ? picks[picks.length - 1].artistKey : null;
      var best = null, bestKey = null;
      for (var j = 0; j < ordered.length; j++) {
        var s = ordered[j];
        if (used[s.id]) continue;
        // priority: not recently played > different artist than previous > least-used bucket (spread packs)
        var key = [recent[s.id] ? 1 : 0, s.artistKey === prev ? 1 : 0, pack.strategy === "random" ? 0 : (bucketUse[bucketOf(s)] || 0)];
        if (!best || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
          best = s; bestKey = key;
          if (key[0] === 0 && key[1] === 0 && key[2] === 0) break;
        }
      }
      if (bestKey[0] === 1) recentReused = true;
      used[best.id] = 1; inc(bucketUse, bucketOf(best)); picks.push(best);
    }
    if (recentReused) reasons.push("RECENT_SONG_REUSED");
    if (allowRepeats && pool.length < needed) reasons.push("REPEATS_ALLOWED_BY_CALLER");

    var r = result("ok");
    var ti = 0;
    r.rounds = picks.map(function (s, idx) {
      var type = "classic";
      for (var k = 0; k < types.length; k++) {
        var t = types[(ti + k) % types.length];
        if ((t === "year" || t === "decade") && s.year == null) continue;
        type = t; ti = ti + k + 1; break;
      }
      return { index: idx, songId: s.id, title: s.title, artist: s.artist, year: s.year, lang: s.lang, roundType: type };
    });
    r.plannedRounds = r.rounds.length;
    return r;

    function afterAlternatives(res) {
      // explicit alternatives only — never applied automatically
      if (pool.length >= pack.rounds.min && pool.length < rounds)
        alts.push({ code: "REDUCE_ROUNDS", rounds: Math.min(pool.length, pack.rounds.max) });
      if (pool.length > 0 && pool.length < rounds) alts.push({ code: "ALLOW_REPEATS" });
      var ex = cov.excludedByFilter;
      if (ex.AFTER_MAX_YEAR || ex.BEFORE_MIN_YEAR || ex.YEAR_UNKNOWN_FOR_YEAR_FILTER) {
        alts.push({ code: packMax != null && !packRangeDropped ? "DROP_PACK_YEAR_RANGE" : "REMOVE_YEAR_FILTER" });
      }
      if (ex.LANGUAGE_FILTER || ex.LANGUAGE_UNKNOWN) alts.push({ code: "ADD_SONG_LANGUAGES" });
      if (ex.CHILD_SAFE_NOT_VERIFIED) {
        reasons.push("CHILD_SAFE_METADATA_MISSING");
        alts.push({ code: "DROP_CHILD_SAFE_REQUIREMENT", note: "caller must opt in; content is then NOT child-safe verified" });
      }
      if (ex.EXCLUDED_ID || ex.EXCLUDED_ARTIST) alts.push({ code: "RELAX_EXCLUSIONS" });
      if (opts.packId !== "friends") alts.push({ code: "TRY_PACK", packId: "friends" });
      alts.push({ code: "CLASSIC_INSTANT", note: "instant classic game is unaffected" });
      return res;
    }
  }

  var api = {
    LOCALES: LOCALES.slice(), PACK_IDS: PACK_IDS.slice(), ROUND_TYPES: ROUND_TYPES.slice(),
    listPacks: listPacks, describePack: describePack, plan: plan
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MuzikaEventPacks = api;
})(typeof window !== "undefined" ? window : this);

// INTEGRATION CONTRACT (next milestone; not wired now):
//   MuzikaEventPacks.listPacks(locale) -> {ok, packs:[{id,label,description,rounds,requiresVerifiedChildSafe}]}
//   MuzikaEventPacks.plan({packId, uiLocale, songs, songLanguages?, rounds?, maxRounds?, seed?, recentIds?,
//        filters?:{minYear,maxYear,excludeIds,excludeArtists,childSafeOnly}, roundTypes?, allowRepeats?,
//        dropPackFilters?, dropChildSafeRequirement?, nowYear?})
//     -> {ok,status:'ok'|'insufficient'|'invalid_input', rounds:[{index,songId,roundType,...}],
//         coverage, availableRoundTypes, reasonCodes[], alternatives[{code,...}]}
//   Host: pass the already-loaded eligible pool; show alternatives to the user and re-call with the chosen option;
//   on status!=='ok' fall back only by an explicit user choice (the classic instant game is always separate).
//   Song records need an explicit `lang` (or `language`) key to be language-filterable.
