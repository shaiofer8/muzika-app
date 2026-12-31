// shareCard.js — SPEC-growth-sharing CAP-2 / SPEC-growth-markets: the result card and its share message.
// Pure model + canvas drawing. Team game, not a 5/5 quiz: the card shows the winning score and how many songs
// were played (decision 1). Plum and lilac look; v4.0 rules kept: team game, link inside the picture, QR. Typed team names appear only when the host switches them on (decision 4).
// Never a song title, an artist, or an unmeasured claim. Works in the browser (window.MuzikaShareCard) and Node.
(function (root) {
  "use strict";

  var W = 1080, H = 1350;
  var RTL = { he: 1, ar: 1 };
  // Plum and lilac palette (SPEC-plum-lilac-look); the card keeps its own copy so it renders without the page CSS.
  var BG = "#141017", ROW = "#1e1823", LINE = "#352b3d", INK = "#f5f0fa", MUTED = "#b3a8c0", LEAD = "#ffb4a2";
  // SPEC-redesign-v1 G2: gold is kept for the deep link alone, as a pill behind the printed link.
  var GOLD = "#e8a100", ON_GOLD = "#1b0f3d";
  var NAMES_KEY = "muzika-card-names-v1";

  function fmt(s, vars) {
    return String(s).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? String(vars[k]) : m; });
  }
  function clean(n) {
    if (typeof n !== "string") return "";
    var s = n.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
    var cps = Array.from(s);
    return cps.length > 24 ? cps.slice(0, 24).join("") + "…" : s;
  }

  // opts: { t(key), lang, groups:[{name, score, custom}], showNames, songs, link, shortLink, kind: "challenge"|"daily"|"plain",
  //        midgame: true while the match is still being played (SPEC-midgame-share-card) }
  // shortLink (SPEC-viral-loop-phase1 CAP-1): the short challenge link that is printed in the picture, so a friend who
  // only has the image still reaches the same songs. Without it the picture shows the site's address.
  function model(opts) {
    opts = opts || {};
    var t = typeof opts.t === "function" ? opts.t : function (k) { return k; };
    var groups = Array.isArray(opts.groups) ? opts.groups.slice(0, 12) : [];
    var rows = groups.map(function (g, i) {
      var label = opts.showNames && g.custom && clean(g.name) ? clean(g.name) : t("teamNamePrefix") + " " + (i + 1);
      var score = Math.max(0, Math.min(9999, Math.floor(Number(g.score) || 0)));
      return { index: i, label: label, score: score };
    });
    var sorted = rows.slice().sort(function (a, b) { return b.score - a.score || a.index - b.index; });
    var top = sorted.length ? sorted[0].score : 0;
    var winners = sorted.filter(function (r) { return r.score === top; });
    // SPEC-midgame-share-card CAP-3: before the match ends nobody has won yet, so the card says who leads.
    var midgame = opts.midgame === true;
    var headline;
    if (rows.length <= 1) headline = fmt(t("cardSolo"), { score: top });
    else if (winners.length > 1) headline = fmt(t(midgame ? "cardLevel" : "cardTie"), { score: top });
    else headline = fmt(t(midgame ? "cardLeading" : "cardWon"), { winner: winners[0].label, score: top });
    var songs = Math.max(0, Math.floor(Number(opts.songs) || 0));
    var kind = opts.kind === "challenge" || opts.kind === "daily" ? opts.kind : "plain";
    // The gold line: songs played, and on a challenge or the daily songs the score to beat (the mockup's hook,
    // as a team score instead of "4/5").
    var parts = [];
    if (kind !== "plain" && top > 0 && rows.length) parts.push(fmt(t("challengeBeat"), { b: top }).replace(/[.\u3002\u06d4]\s*$/, ""));
    if (songs > 0) parts.push(fmt(t("cardSongs"), { songs: songs }));
    var sub = parts.join(" · ");
    var appName = t("title");
    var lead = kind === "challenge" ? fmt(t("shareScoreChallenge"), { appName: appName, score: top })
      : kind === "daily" ? fmt(t("shareScoreDaily"), { appName: appName, score: top })
      : fmt(t(midgame ? "shareScoreMid" : "shareScorePlain"), { appName: appName, score: top });
    lead = lead.replace(/([?\uff1f\u061f])\s*[.\u3002]/g, "$1"); // the game's name ends with "?": no "?." in the message
    var link = typeof opts.link === "string" ? opts.link : "";
    var shortLink = typeof opts.shortLink === "string" && /^https:\/\/[^\s]+$/.test(opts.shortLink) && link ? opts.shortLink : "";
    return {
      lang: opts.lang || "he", dir: RTL[opts.lang] ? "rtl" : "ltr", kind: kind, appName: appName, midgame: midgame,
      headline: headline, sub: sub,
      rows: sorted.slice(0, 4).map(function (r) { return { label: r.label, score: r.score, win: r.score === top && top > 0 }; }),
      caption: link ? t("qrCaption") : "",
      top: top, songs: songs, link: link,
      linkText: shortLink ? shortLink.replace(/^https?:\/\//, "")
        : link.replace(/^https?:\/\//, "").replace(/[?#].*$/, "").replace(/\/$/, ""),
      // Message body: the lead, then the link on its own line (WhatsApp may drop text next to an image, so the
      // link is also inside the picture).
      message: lead + (link ? "\n" + link : "")
    };
  }

  // Script coverage for every interface language: Rubik (Hebrew, Latin, Cyrillic) first, Noto for the rest.
  var FONT = '"Rubik", "Noto Sans", "Noto Sans Arabic", "Noto Sans SC", "Noto Sans JP", "Noto Sans KR", "Noto Sans Devanagari", sans-serif';

  function fitFont(ctx, text, weight, size, maxW, min) {
    var s = size;
    ctx.font = weight + " " + s + "px " + FONT;
    while (s > min && ctx.measureText(text).width > maxW) { s -= 2; ctx.font = weight + " " + s + "px " + FONT; }
    return s;
  }

  // Rounded rectangle path (only moveTo/lineTo/quadraticCurveTo, so it runs on every canvas).
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // Word-wraps text into at most maxLines lines of maxW, shrinking the font until it fits. Returns the lines.
  function wrap(ctx, text, weight, size, maxW, maxLines, min) {
    var s = size, words = String(text).split(" "), lines;
    for (;;) {
      ctx.font = weight + " " + s + "px " + FONT;
      lines = [];
      var cur = "";
      for (var i = 0; i < words.length; i++) {
        var test = cur ? cur + " " + words[i] : words[i];
        if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = words[i]; } else cur = test;
      }
      if (cur) lines.push(cur);
      var widest = 0;
      for (var j = 0; j < lines.length; j++) widest = Math.max(widest, ctx.measureText(lines[j]).width);
      if ((lines.length <= maxLines && widest <= maxW) || s <= min) return { lines: lines.slice(0, maxLines), size: s };
      s -= 4;
    }
  }

  // Draws the card on a 1080x1350 canvas context, in the plum and lilac look (SPEC-plum-lilac-look), keeping the
  // team game and the v4.0 rules: game name, the result in large type, the score to beat and the songs played,
  // one row per team (the winner in peach), then the link printed inside the picture (WhatsApp can drop the text
  // next to an image) beside the QR. No "share" button is drawn: a button in a picture cannot be tapped.
  // qr: an encoded MuzikaQR code (optional).
  function draw(ctx, m, qr) {
    var rtl = m.dir === "rtl";
    var X0 = 88, X1 = W - 88;              // content edges
    var startX = rtl ? X1 : X0, endX = rtl ? X0 : X1;
    var startAlign = rtl ? "right" : "left", endAlign = rtl ? "left" : "right";
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);

    try { ctx.direction = m.dir; } catch (e) { /* older canvas */ }
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = startAlign;
    ctx.fillStyle = MUTED;
    fitFont(ctx, m.appName, "500", 32, X1 - X0, 20);
    ctx.fillText(m.appName, startX, 128);

    var head = wrap(ctx, m.headline, "600", 92, X1 - X0, 2, 44);
    ctx.fillStyle = INK;
    ctx.font = "600 " + head.size + "px " + FONT;
    var y = 128 + 40;
    head.lines.forEach(function (line) { y += Math.round(head.size * 1.08); ctx.fillText(line, startX, y); });
    if (m.sub) {
      ctx.fillStyle = MUTED;
      fitFont(ctx, m.sub, "400", 36, X1 - X0, 22);
      y += 64;
      ctx.fillText(m.sub, startX, y);
    }

    var n = m.rows.length, rowH = n <= 2 ? 128 : 104, gap = 18;
    var top = Math.max(y + 60, 520);
    m.rows.forEach(function (r, i) {
      var ry = top + i * (rowH + gap);
      ctx.fillStyle = ROW;
      roundRect(ctx, X0, ry, X1 - X0, rowH, 36);
      ctx.fill();
      ctx.strokeStyle = r.win ? LEAD : LINE;
      ctx.lineWidth = r.win ? 3 : 2;
      ctx.stroke();
      var cy = ry + rowH / 2;
      ctx.textAlign = startAlign;
      ctx.fillStyle = INK;
      var ls = fitFont(ctx, r.label, "600", n <= 2 ? 48 : 42, 640, 24);
      ctx.fillText(r.label, rtl ? X1 - 40 : X0 + 40, cy + ls * 0.36);
      ctx.textAlign = endAlign;
      ctx.fillStyle = r.win ? LEAD : INK;
      var ss = fitFont(ctx, String(r.score), "600", n <= 2 ? 68 : 58, 200, 28);
      ctx.fillText(String(r.score), rtl ? X0 + 40 : X1 - 40, cy + ss * 0.36);
    });

    // Link block: the link and its caption on the start side, the QR on a white plate on the end side.
    var qrSize = 0;
    if (qr && root && root.MuzikaQR) {
      var px = Math.max(3, Math.floor(200 / (qr.size + 8)));
      qrSize = (qr.size + 8) * px;
      var qx = rtl ? X0 : X1 - qrSize, qy = H - 80 - qrSize;
      ctx.fillStyle = "#ffffff";
      roundRect(ctx, qx - 10, qy - 10, qrSize + 20, qrSize + 20, 22);
      ctx.fill();
      root.MuzikaQR.draw(ctx, qr, qx, qy, px, { dark: BG, light: "#ffffff" });
    }
    var textW = X1 - X0 - (qrSize ? qrSize + 60 : 0);
    if (m.linkText) {
      try { ctx.direction = "ltr"; } catch (e) { /* older canvas */ }
      ctx.textAlign = startAlign;
      // A deep link (SPEC-viral-loop-phase1 CAP-1) goes on two lines: the site, then "/?c=..." in the same size,
      // so each line stays large enough to read in a chat preview.
      var cut = m.linkText.indexOf("/?");
      var lines = cut > 0 ? [m.linkText.slice(0, cut), m.linkText.slice(cut)] : [m.linkText];
      // SPEC-redesign-v1 G2: the link sits on a gold pill (radius 32) with dark text; it moves up a little so the
      // caption under it keeps its room. Nothing else on the card is gold.
      var padX = 28, padY = 18, base = H - 166;
      var ls = 42;
      lines.forEach(function (line) { ls = Math.min(ls, fitFont(ctx, line, "700", 42, textW - 2 * padX, 22)); });
      ctx.font = "700 " + ls + "px " + FONT;
      var lh = Math.round(ls * 1.2), widest = 0;
      lines.forEach(function (line) { widest = Math.max(widest, ctx.measureText(line).width); });
      var pillW = Math.ceil(widest) + 2 * padX;
      var pillTop = base - (lines.length - 1) * lh - Math.round(ls * 0.82) - padY;
      var pillH = (base + Math.round(ls * 0.26) + padY) - pillTop;
      ctx.fillStyle = GOLD;
      roundRect(ctx, rtl ? X1 - pillW : X0, pillTop, pillW, pillH, 32);
      ctx.fill();
      ctx.fillStyle = ON_GOLD;
      var tx = rtl ? X1 - padX : X0 + padX;
      lines.forEach(function (line, i) { ctx.fillText(line, tx, base - (lines.length - 1 - i) * lh); });
      try { ctx.direction = m.dir; } catch (e) { /* older canvas */ }
    }
    if (m.caption) {
      ctx.textAlign = startAlign;
      ctx.fillStyle = MUTED;
      var cap = wrap(ctx, m.caption, "400", 30, textW, 2, 20);
      ctx.font = "400 " + cap.size + "px " + FONT;
      cap.lines.forEach(function (line, i) { ctx.fillText(line, startX, H - 100 + i * Math.round(cap.size * 1.3)); });
    }
  }

  // Browser: PNG Blob of the card, or null. doc: document.
  function toBlob(doc, m) {
    return new Promise(function (resolve) {
      try {
        var canvas = doc.createElement("canvas");
        canvas.width = W; canvas.height = H;
        var ctx = canvas.getContext("2d");
        if (!ctx) { resolve(null); return; }
        var qr = m.link && root && root.MuzikaQR ? root.MuzikaQR.encode(m.link, { ecl: "M" }) : null;
        draw(ctx, m, qr);
        canvas.toBlob(function (blob) { resolve(blob || null); }, "image/png");
      } catch (e) { resolve(null); }
    });
  }

  function namesOn(storage) { try { return storage.getItem(NAMES_KEY) === "1"; } catch (e) { return false; } }
  function setNamesOn(storage, on) { try { if (on) storage.setItem(NAMES_KEY, "1"); else storage.removeItem(NAMES_KEY); } catch (e) { /* this visit only */ } }

  var api = { W: W, H: H, NAMES_KEY: NAMES_KEY, model: model, draw: draw, toBlob: toBlob, namesOn: namesOn, setNamesOn: setNamesOn, clean: clean };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MuzikaShareCard = api;
})(typeof window !== "undefined" ? window : null);
