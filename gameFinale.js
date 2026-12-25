// gameFinale.js — MZ-209: reusable end-of-game finale (result card, standings, celebration,
// replay/share INTENTS, opt-in local achievements). Independent module: NOT wired into the app.
//
// INTEGRATION CONTRACT (for the next milestone):
//   var F = window.MuzikaGameFinale  (also module.exports under Node)
//   F.normalizeSummary(raw)            -> {ok:true, summary} | {ok:false, reason}   (aggregate only)
//   F.computeStandings(groups)         -> {rows:[{name,score,rank,tied}], winners, isTie, allZero, top}
//   F.render(container, summary, opts) -> controller {model, el, destroy()}
//        opts: lang, preview(bool: mock data, never recorded), celebration:{enabled,style,count},
//              reducedMotion(bool override), achievements(tracker result), includeNamesInShare(bool, default false),
//              onReplay(intent), onShare(intent {text}), document, shareFirst(bool), shareLabel(string)
//        Callbacks are INTENTS only. This module never sends, navigates, fetches or tracks anything.
//   F.createTracker({storage,clock}) -> opt-in local streak/achievements (key muzika-finale-v1);
//        tracker.setOptIn(bool), tracker.record(summary) (idempotent by summary.id), tracker.status(), tracker.clear()
//   Summary: {id:string, completed:true, groups:[{name,score}] (1..12), completedAt?:ms}
//   No song/artist/URL data is ever accepted, rendered, stored or shared. Needs gameFinale.css (all .mzf-*).
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MuzikaGameFinale = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function () {
  "use strict";

  var MAX_GROUPS = 12, MAX_NAME = 40, MAX_SCORE = 1000000, MAX_ID = 80;
  var STORE_KEY = "muzika-finale-v1", STORE_VER = 1, MAX_IDS = 200, MAX_DAYS = 60;
  var RTL = { he: 1, ar: 1 };

  var LABELS = {
    he: { heading: "המשחק הסתיים", winner: "הקבוצה המנצחת", winners: "הקבוצות המנצחות", tie: "תיקו!", zero: "אף קבוצה לא קיבלה נקודות", solo: "התוצאה הסופית", standings: "טבלת דירוג", points: "נקודות", tied: "תיקו", replay: "משחק חוזר", share: "שיתוף התוצאה", preview: "תצוגה מקדימה – נתוני דוגמה", achievements: "הישגים", streak: "ימים ברצף", shareText: "סיימנו משחק במוזיקה! הניקוד הגבוה: {score}", a_first: "המשחק הראשון", a_games5: "5 משחקים", a_games10: "10 משחקים", a_streak3: "3 ימים ברצף", a_streak7: "7 ימים ברצף", unnamed: "קבוצה {n}" },
    en: { heading: "Game over", winner: "Winning group", winners: "Winning groups", tie: "It's a tie!", zero: "Nobody scored any points", solo: "Final score", standings: "Standings", points: "points", tied: "tied", replay: "Play again", share: "Share result", preview: "Preview – sample data", achievements: "Achievements", streak: "day streak", shareText: "We just finished a Muzika game! Top score: {score}", a_first: "First game", a_games5: "5 games", a_games10: "10 games", a_streak3: "3-day streak", a_streak7: "7-day streak", unnamed: "Group {n}" },
    es: { heading: "Fin del juego", winner: "Grupo ganador", winners: "Grupos ganadores", tie: "¡Empate!", zero: "Nadie consiguió puntos", solo: "Puntuación final", standings: "Clasificación", points: "puntos", tied: "empatado", replay: "Jugar de nuevo", share: "Compartir resultado", preview: "Vista previa – datos de ejemplo", achievements: "Logros", streak: "días seguidos", shareText: "¡Acabamos una partida de Muzika! Mejor puntuación: {score}", a_first: "Primera partida", a_games5: "5 partidas", a_games10: "10 partidas", a_streak3: "Racha de 3 días", a_streak7: "Racha de 7 días", unnamed: "Grupo {n}" },
    ar: { heading: "انتهت اللعبة", winner: "المجموعة الفائزة", winners: "المجموعات الفائزة", tie: "تعادل!", zero: "لم يسجّل أحد أي نقطة", solo: "النتيجة النهائية", standings: "الترتيب", points: "نقطة", tied: "تعادل", replay: "العب مرة أخرى", share: "شارك النتيجة", preview: "معاينة – بيانات تجريبية", achievements: "الإنجازات", streak: "أيام متتالية", shareText: "أنهينا لعبة في Muzika! أعلى نتيجة: {score}", a_first: "أول لعبة", a_games5: "5 ألعاب", a_games10: "10 ألعاب", a_streak3: "3 أيام متتالية", a_streak7: "7 أيام متتالية", unnamed: "المجموعة {n}" },
    ru: { heading: "Игра окончена", winner: "Группа-победитель", winners: "Группы-победители", tie: "Ничья!", zero: "Никто не набрал очков", solo: "Итоговый счёт", standings: "Таблица результатов", points: "очков", tied: "ничья", replay: "Играть снова", share: "Поделиться результатом", preview: "Предпросмотр – тестовые данные", achievements: "Достижения", streak: "дней подряд", shareText: "Мы сыграли в Muzika! Лучший счёт: {score}", a_first: "Первая игра", a_games5: "5 игр", a_games10: "10 игр", a_streak3: "3 дня подряд", a_streak7: "7 дней подряд", unnamed: "Группа {n}" },
    fr: { heading: "Partie terminée", winner: "Groupe gagnant", winners: "Groupes gagnants", tie: "Égalité !", zero: "Personne n'a marqué de point", solo: "Score final", standings: "Classement", points: "points", tied: "ex æquo", replay: "Rejouer", share: "Partager le résultat", preview: "Aperçu – données d'exemple", achievements: "Succès", streak: "jours d'affilée", shareText: "On vient de finir une partie de Muzika ! Meilleur score : {score}", a_first: "Première partie", a_games5: "5 parties", a_games10: "10 parties", a_streak3: "3 jours d'affilée", a_streak7: "7 jours d'affilée", unnamed: "Groupe {n}" },
    pt: { heading: "Fim de jogo", winner: "Grupo vencedor", winners: "Grupos vencedores", tie: "Empate!", zero: "Ninguém marcou pontos", solo: "Pontuação final", standings: "Classificação", points: "pontos", tied: "empatado", replay: "Jogar de novo", share: "Compartilhar resultado", preview: "Prévia – dados de exemplo", achievements: "Conquistas", streak: "dias seguidos", shareText: "Acabamos uma partida de Muzika! Maior pontuação: {score}", a_first: "Primeiro jogo", a_games5: "5 jogos", a_games10: "10 jogos", a_streak3: "3 dias seguidos", a_streak7: "7 dias seguidos", unnamed: "Grupo {n}" },
    de: { heading: "Spiel beendet", winner: "Siegergruppe", winners: "Siegergruppen", tie: "Unentschieden!", zero: "Niemand hat Punkte erzielt", solo: "Endstand", standings: "Rangliste", points: "Punkte", tied: "gleichauf", replay: "Nochmal spielen", share: "Ergebnis teilen", preview: "Vorschau – Beispieldaten", achievements: "Erfolge", streak: "Tage in Folge", shareText: "Wir haben eine Muzika-Runde beendet! Höchste Punktzahl: {score}", a_first: "Erstes Spiel", a_games5: "5 Spiele", a_games10: "10 Spiele", a_streak3: "3 Tage in Folge", a_streak7: "7 Tage in Folge", unnamed: "Gruppe {n}" },
    it: { heading: "Partita finita", winner: "Gruppo vincitore", winners: "Gruppi vincitori", tie: "Pareggio!", zero: "Nessuno ha fatto punti", solo: "Punteggio finale", standings: "Classifica", points: "punti", tied: "pari", replay: "Gioca ancora", share: "Condividi il risultato", preview: "Anteprima – dati di esempio", achievements: "Traguardi", streak: "giorni di fila", shareText: "Abbiamo finito una partita a Muzika! Punteggio migliore: {score}", a_first: "Prima partita", a_games5: "5 partite", a_games10: "10 partite", a_streak3: "3 giorni di fila", a_streak7: "7 giorni di fila", unnamed: "Gruppo {n}" },
    tr: { heading: "Oyun bitti", winner: "Kazanan grup", winners: "Kazanan gruplar", tie: "Berabere!", zero: "Kimse puan alamadı", solo: "Final skoru", standings: "Sıralama", points: "puan", tied: "berabere", replay: "Tekrar oyna", share: "Sonucu paylaş", preview: "Önizleme – örnek veriler", achievements: "Başarılar", streak: "gün üst üste", shareText: "Bir Muzika oyununu bitirdik! En yüksek skor: {score}", a_first: "İlk oyun", a_games5: "5 oyun", a_games10: "10 oyun", a_streak3: "3 gün üst üste", a_streak7: "7 gün üst üste", unnamed: "Grup {n}" },
    zh: { heading: "游戏结束", winner: "获胜小组", winners: "获胜小组", tie: "平局！", zero: "没有人得分", solo: "最终得分", standings: "排名", points: "分", tied: "并列", replay: "再玩一次", share: "分享结果", preview: "预览 – 示例数据", achievements: "成就", streak: "天连续", shareText: "我们刚玩完一局 Muzika！最高分：{score}", a_first: "第一局", a_games5: "5 局", a_games10: "10 局", a_streak3: "连续 3 天", a_streak7: "连续 7 天", unnamed: "第 {n} 组" },
    hi: { heading: "खेल समाप्त", winner: "विजेता समूह", winners: "विजेता समूह (एकाधिक)", tie: "बराबरी!", zero: "किसी ने अंक नहीं बनाए", solo: "अंतिम स्कोर", standings: "रैंकिंग", points: "अंक", tied: "बराबर", replay: "फिर से खेलें", share: "नतीजा साझा करें", preview: "पूर्वावलोकन – नमूना डेटा", achievements: "उपलब्धियाँ", streak: "दिन लगातार", shareText: "हमने अभी एक Muzika खेल पूरा किया! सबसे ऊँचा स्कोर: {score}", a_first: "पहला खेल", a_games5: "5 खेल", a_games10: "10 खेल", a_streak3: "लगातार 3 दिन", a_streak7: "लगातार 7 दिन", unnamed: "समूह {n}" },
    ja: { heading: "ゲーム終了", winner: "優勝グループ", winners: "優勝グループ(複数)", tie: "引き分け！", zero: "誰も得点していません", solo: "最終スコア", standings: "順位表", points: "点", tied: "同点", replay: "もう一度遊ぶ", share: "結果をシェア", preview: "プレビュー – サンプルデータ", achievements: "実績", streak: "日連続", shareText: "Muzikaで1ゲーム終わりました！最高得点: {score}", a_first: "初めてのゲーム", a_games5: "5ゲーム", a_games10: "10ゲーム", a_streak3: "3日連続", a_streak7: "7日連続", unnamed: "グループ{n}" },
    ko: { heading: "게임 종료", winner: "우승 그룹", winners: "우승 그룹들", tie: "동점!", zero: "아무도 점수를 얻지 못했습니다", solo: "최종 점수", standings: "순위", points: "점", tied: "공동", replay: "다시 하기", share: "결과 공유", preview: "미리보기 – 샘플 데이터", achievements: "업적", streak: "일 연속", shareText: "Muzika 게임을 방금 끝냈어요! 최고 점수: {score}", a_first: "첫 게임", a_games5: "5게임", a_games10: "10게임", a_streak3: "3일 연속", a_streak7: "7일 연속", unnamed: "그룹 {n}" },
    vi: { heading: "Kết thúc trò chơi", winner: "Nhóm thắng", winners: "Các nhóm thắng", tie: "Hòa!", zero: "Không ai ghi điểm", solo: "Điểm cuối cùng", standings: "Bảng xếp hạng", points: "điểm", tied: "đồng hạng", replay: "Chơi lại", share: "Chia sẻ kết quả", preview: "Xem trước – dữ liệu mẫu", achievements: "Thành tích", streak: "ngày liên tiếp", shareText: "Chúng tôi vừa xong một ván Muzika! Điểm cao nhất: {score}", a_first: "Ván đầu tiên", a_games5: "5 ván", a_games10: "10 ván", a_streak3: "3 ngày liên tiếp", a_streak7: "7 ngày liên tiếp", unnamed: "Nhóm {n}" }
  };
  var LANG_CODES = Object.keys(LABELS);

  function pickLang(l) { return LABELS[l] ? l : "en"; }
  function labels(l) { return LABELS[pickLang(l)]; }
  function fmt(s, vars) { return String(s).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? String(vars[k]) : m; }); }

  // Strip control + bidi-override/isolate chars, collapse whitespace, bound length (by code points).
  function cleanName(n) {
    if (typeof n !== "string") return "";
    var s = n.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, " ").replace(/\s+/g, " ").trim();
    var cps = Array.from(s);
    return cps.length > MAX_NAME ? cps.slice(0, MAX_NAME).join("") + "…" : s;
  }

  function normalizeSummary(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "not_object" };
    if (raw.completed !== true) return { ok: false, reason: "not_completed" };
    if (raw.preview === true || raw.mock === true) return { ok: false, reason: "preview" };
    if (typeof raw.id !== "string" || !raw.id || raw.id.length > MAX_ID) return { ok: false, reason: "bad_id" };
    if (!Array.isArray(raw.groups) || raw.groups.length < 1 || raw.groups.length > MAX_GROUPS) return { ok: false, reason: "bad_groups" };
    var groups = [];
    for (var i = 0; i < raw.groups.length; i++) {
      var g = raw.groups[i];
      if (!g || typeof g !== "object") return { ok: false, reason: "bad_group" };
      if (typeof g.score !== "number" || !isFinite(g.score) || Math.floor(g.score) !== g.score || g.score < 0 || g.score > MAX_SCORE) return { ok: false, reason: "bad_score" };
      groups.push({ name: cleanName(g.name), score: g.score });
    }
    var at = raw.completedAt;
    if (at !== undefined && (typeof at !== "number" || !isFinite(at) || at < 0)) return { ok: false, reason: "bad_time" };
    // Only whitelisted aggregate fields survive: song/artist/url/etc. are dropped here.
    return { ok: true, summary: { id: raw.id, completed: true, groups: groups, completedAt: at } };
  }

  // Competition ranking (1,1,3). Input order is kept for ties (stable).
  function computeStandings(groups) {
    var rows = groups.map(function (g, i) { return { name: g.name, score: g.score, index: i, rank: 0, tied: false }; });
    rows.sort(function (a, b) { return b.score - a.score || a.index - b.index; });
    rows.forEach(function (r, i) { r.rank = i > 0 && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1; });
    rows.forEach(function (r) { r.tied = rows.filter(function (o) { return o.rank === r.rank; }).length > 1; });
    var top = rows.length ? rows[0].score : 0;
    var winners = rows.filter(function (r) { return r.rank === 1; });
    var allZero = top === 0;
    return { rows: rows, winners: allZero ? [] : winners, isTie: rows.length > 1 && winners.length > 1, allZero: allZero, top: top };
  }

  function displayName(row, lang, pos) { return row.name || fmt(labels(lang).unnamed, { n: pos + 1 }); }

  function buildModel(summary, opts) {
    opts = opts || {};
    var L = labels(opts.lang), st = computeStandings(summary.groups);
    var title, kind;
    if (st.allZero) { kind = "zero"; title = L.zero; }
    else if (st.isTie) { kind = "tie"; title = L.tie; }
    else if (summary.groups.length === 1) { kind = "solo"; title = L.solo; }
    else { kind = "winner"; title = L.winner; }
    var rows = st.rows.map(function (r) { return { rank: r.rank, tied: r.tied && !st.allZero ? true : (r.tied && st.allZero), name: displayName(r, opts.lang, r.index), score: r.score, winner: !st.allZero && r.rank === 1 && summary.groups.length > 1 }; });
    return {
      lang: pickLang(opts.lang), dir: RTL[pickLang(opts.lang)] ? "rtl" : "ltr", kind: kind, title: title, heading: L.heading,
      preview: !!opts.preview, rows: rows, top: st.top, isTie: st.isTie, allZero: st.allZero, groupCount: summary.groups.length,
      winnerNames: st.winners.map(function (r) { return displayName(r, opts.lang, r.index); })
    };
  }

  // Share INTENT payload: aggregate only. Names excluded unless explicitly requested. Never includes URL/song data.
  function buildShareIntent(model, opts) {
    opts = opts || {};
    var L = labels(model.lang), text = fmt(L.shareText, { score: model.top });
    if (opts.includeNames && model.winnerNames.length && !model.allZero) text += " – " + model.winnerNames.join(", ");
    return { text: text, lang: model.lang, groupCount: model.groupCount, topScore: model.top, tie: model.isTie };
  }

  function reducedMotion(opts, win) {
    if (opts && typeof opts.reducedMotion === "boolean") return opts.reducedMotion;
    try { return !!(win && win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) { return false; }
  }

  function el(doc, tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function render(container, rawSummary, opts) {
    opts = opts || {};
    var doc = opts.document || container.ownerDocument || (typeof document !== "undefined" ? document : null);
    var norm = opts.preview && rawSummary && typeof rawSummary === "object" && rawSummary.completed === true
      ? normalizeSummary(Object.assign({}, rawSummary, { preview: false })) : normalizeSummary(rawSummary);
    if (!norm.ok) return { ok: false, reason: norm.reason, model: null, el: null, destroy: function () {} };
    var model = buildModel(norm.summary, opts), L = labels(opts.lang);
    var win = doc.defaultView || (typeof window !== "undefined" ? window : null);
    var calm = reducedMotion(opts, win);
    var cel = Object.assign({ enabled: true, style: "confetti", count: 18 }, opts.celebration || {});
    var celebrate = cel.enabled !== false && cel.style !== "none" && !calm && !model.allZero;

    var root = el(doc, "section", "mzf-root mzf-" + model.kind + (model.preview ? " mzf-is-preview" : "") + (calm ? " mzf-calm" : ""));
    root.setAttribute("dir", model.dir); root.setAttribute("lang", model.lang);
    root.setAttribute("aria-labelledby", "mzf-title-" + hashId(norm.summary.id));
    if (model.preview) root.appendChild(el(doc, "p", "mzf-preview-badge", L.preview));
    var cf = null;
    if (celebrate) {
      cf = el(doc, "div", "mzf-confetti"); cf.setAttribute("aria-hidden", "true");
      var n = Math.max(0, Math.min(60, Math.floor(Number(cel.count)) || 0));
      for (var c = 0; c < n; c++) { var p = el(doc, "span", "mzf-piece mzf-p" + (c % 6)); p.style.setProperty("--mzf-i", String(c)); cf.appendChild(p); }
      root.appendChild(cf);
    }
    root.appendChild(el(doc, "p", "mzf-eyebrow", model.heading));
    var h = el(doc, "h2", "mzf-title", model.title); h.id = "mzf-title-" + hashId(norm.summary.id); root.appendChild(h);
    if (model.winnerNames.length && model.groupCount > 1) {
      var wl = el(doc, "p", "mzf-winners");
      var lab = el(doc, "span", "mzf-winners-label", model.isTie ? L.winners : L.winner); wl.appendChild(lab);
      model.winnerNames.forEach(function (nm) { wl.appendChild(el(doc, "bdi", "mzf-name", nm)); });
      root.appendChild(wl);
    }
    var ol = el(doc, "ol", "mzf-standings"); ol.setAttribute("aria-label", L.standings);
    model.rows.forEach(function (r) {
      var li = el(doc, "li", "mzf-row" + (r.winner ? " mzf-row-win" : ""));
      li.appendChild(el(doc, "span", "mzf-rank", "#" + r.rank));
      var nm = el(doc, "bdi", "mzf-name", r.name); li.appendChild(nm);
      if (r.tied && !model.allZero) li.appendChild(el(doc, "span", "mzf-tied", L.tied));
      var sc = el(doc, "span", "mzf-score"); sc.appendChild(el(doc, "strong", "mzf-score-num", String(r.score))); sc.appendChild(el(doc, "span", "mzf-score-unit", " " + L.points));
      li.appendChild(sc); ol.appendChild(li);
    });
    root.appendChild(ol);
    var ach = opts.achievements;
    if (ach && !model.preview && (ach.streak > 0 || (ach.unlocked && ach.unlocked.length))) {
      var box = el(doc, "div", "mzf-ach"); box.appendChild(el(doc, "h3", "mzf-ach-title", L.achievements));
      if (ach.streak > 0) box.appendChild(el(doc, "p", "mzf-streak", ach.streak + " " + L.streak));
      var ul = el(doc, "ul", "mzf-ach-list");
      (ach.unlocked || []).forEach(function (k) { if (L["a_" + k]) ul.appendChild(el(doc, "li", "mzf-ach-item", L["a_" + k])); });
      box.appendChild(ul); root.appendChild(box);
    }
    var actions = el(doc, "div", "mzf-actions");
    // opts.shareFirst (SPEC-growth-sharing CAP-2): sharing is the main action at the end, replay comes second.
    var shareFirst = opts.shareFirst === true;
    var replay = el(doc, "button", shareFirst ? "mzf-btn" : "mzf-btn mzf-btn-primary", L.replay); replay.type = "button";
    var share = el(doc, "button", shareFirst ? "mzf-btn mzf-btn-primary" : "mzf-btn", typeof opts.shareLabel === "string" && opts.shareLabel ? opts.shareLabel : L.share); share.type = "button";
    var replayed = false;
    replay.addEventListener("click", function () { if (replayed) return; replayed = true; if (typeof opts.onReplay === "function") opts.onReplay({ type: "replay", summaryId: norm.summary.id }); });
    share.addEventListener("click", function () { if (typeof opts.onShare === "function") opts.onShare(Object.assign({ type: "share" }, buildShareIntent(model, { includeNames: !!opts.includeNamesInShare }))); });
    if (shareFirst) { actions.appendChild(share); actions.appendChild(replay); } else { actions.appendChild(replay); actions.appendChild(share); }
    root.appendChild(actions);
    container.appendChild(root);
    var timer = null;
    if (cf && win && win.setTimeout) timer = win.setTimeout(function () { if (cf.parentNode) cf.parentNode.removeChild(cf); }, 4500);
    return {
      ok: true, model: model, el: root, replayButton: replay, shareButton: share, celebrating: celebrate,
      focus: function () { try { (shareFirst ? share : replay).focus(); } catch (e) { /* ignore */ } },
      destroy: function () { if (timer && win.clearTimeout) win.clearTimeout(timer); if (root.parentNode) root.parentNode.removeChild(root); }
    };
  }

  function hashId(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }

  // ---- opt-in local achievements --------------------------------------------------------
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function dayNum(k) { var p = k.split("-"); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); }

  function createTracker(cfg) {
    cfg = cfg || {};
    var storage = cfg.storage, clock = cfg.clock || function () { return Date.now(); };
    function blank() { return { v: STORE_VER, optIn: false, games: 0, ids: [], days: [], unlocked: [] }; }
    function load() {
      var raw = null;
      try { raw = storage ? storage.getItem(STORE_KEY) : null; } catch (e) { return { rec: blank(), future: false, ok: false }; }
      if (raw == null) return { rec: blank(), future: false, ok: true };
      var o; try { o = JSON.parse(raw); } catch (e) { return { rec: blank(), future: false, ok: true, corrupt: true }; }
      if (!o || typeof o !== "object" || typeof o.v !== "number") return { rec: blank(), future: false, ok: true, corrupt: true };
      if (o.v > STORE_VER) return { rec: blank(), future: true, ok: true };
      var r = blank();
      r.optIn = o.optIn === true;
      r.games = Number.isInteger(o.games) && o.games >= 0 && o.games < 1e7 ? o.games : 0;
      r.ids = Array.isArray(o.ids) ? o.ids.filter(function (x) { return typeof x === "string" && x.length <= MAX_ID; }).slice(-MAX_IDS) : [];
      r.days = Array.isArray(o.days) ? o.days.filter(function (x) { return typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x); }).slice(-MAX_DAYS) : [];
      r.unlocked = Array.isArray(o.unlocked) ? o.unlocked.filter(function (x) { return ["first", "games5", "games10", "streak3", "streak7"].indexOf(x) >= 0; }) : [];
      return { rec: r, future: false, ok: true };
    }
    // Write never removes the previous record on failure (setItem throws -> old value stays).
    function save(rec) {
      try { storage.setItem(STORE_KEY, JSON.stringify(rec)); return storage.getItem(STORE_KEY) === JSON.stringify(rec); } catch (e) { return false; }
    }
    function streakOf(days) {
      if (!days.length) return 0;
      var sorted = days.slice().sort(), today = dayNum(dayKey(clock()));
      var last = dayNum(sorted[sorted.length - 1]);
      if (last > today || today - last > 1) return 0;
      var n = 1;
      for (var i = sorted.length - 1; i > 0; i--) { if (dayNum(sorted[i]) - dayNum(sorted[i - 1]) === 1) n++; else if (dayNum(sorted[i]) !== dayNum(sorted[i - 1])) break; }
      return n;
    }
    function status() {
      var s = load(), r = s.rec;
      return { optIn: r.optIn, games: r.games, streak: r.optIn ? streakOf(r.days) : 0, unlocked: r.unlocked.slice(), readOnly: s.future, persistent: s.ok };
    }
    function setOptIn(on) {
      var s = load(); if (s.future || !s.ok) return { ok: false, reason: s.future ? "future_version" : "storage_unavailable" };
      s.rec.optIn = !!on;
      if (!on) { s.rec = Object.assign(blank(), { optIn: false }); }
      return save(s.rec) ? { ok: true } : { ok: false, reason: "write_failed" };
    }
    function clear() { var s = load(); if (s.future) return { ok: false, reason: "future_version" }; return save(blank()) ? { ok: true } : { ok: false, reason: "write_failed" }; }
    function record(raw) {
      var n = normalizeSummary(raw);
      if (!n.ok) return { recorded: false, reason: n.reason, newlyUnlocked: [], status: status() };
      var s = load();
      if (s.future) return { recorded: false, reason: "future_version", newlyUnlocked: [], status: status() };
      if (!s.ok) return { recorded: false, reason: "storage_unavailable", newlyUnlocked: [], status: status() };
      var r = s.rec;
      if (!r.optIn) return { recorded: false, reason: "not_opted_in", newlyUnlocked: [], status: status() };
      if (r.ids.indexOf(n.summary.id) >= 0) return { recorded: false, reason: "duplicate", newlyUnlocked: [], status: status() };
      var next = { v: STORE_VER, optIn: true, games: r.games + 1, ids: r.ids.concat(n.summary.id).slice(-MAX_IDS), days: r.days.slice(), unlocked: r.unlocked.slice() };
      var dk = dayKey(typeof n.summary.completedAt === "number" ? n.summary.completedAt : clock());
      if (next.days.indexOf(dk) < 0) next.days.push(dk);
      next.days = next.days.sort().slice(-MAX_DAYS);
      var st = streakOf(next.days), want = [];
      if (next.games >= 1) want.push("first");
      if (next.games >= 5) want.push("games5");
      if (next.games >= 10) want.push("games10");
      if (st >= 3) want.push("streak3");
      if (st >= 7) want.push("streak7");
      var fresh = want.filter(function (k) { return next.unlocked.indexOf(k) < 0; });
      next.unlocked = next.unlocked.concat(fresh);
      if (!save(next)) return { recorded: false, reason: "write_failed", newlyUnlocked: [], status: status() };
      return { recorded: true, newlyUnlocked: fresh, status: status() };
    }
    return { status: status, setOptIn: setOptIn, record: record, clear: clear };
  }

  return {
    LANGS: LANG_CODES, LABELS: LABELS, STORE_KEY: STORE_KEY, MAX_GROUPS: MAX_GROUPS,
    normalizeSummary: normalizeSummary, computeStandings: computeStandings, buildModel: buildModel,
    buildShareIntent: buildShareIntent, render: render, createTracker: createTracker, cleanName: cleanName
  };
});
