// shareCard.js — SPEC-growth-sharing CAP-2 / SPEC-growth-markets: the result card and its share message.
// Pure model + canvas drawing. Team game, not a 5/5 quiz: the card shows the winning score and how many songs
// were played (decision 1). Layout after the v4.0 mockup (section 7.1), adapted to the team game. Typed team names appear only when the host switches them on (decision 4).
// Never a song title, an artist, or an unmeasured claim. Works in the browser (window.MuzikaShareCard) and Node.
(function (root) {
  "use strict";

  var W = 1080, H = 1350;
  var RTL = { he: 1, ar: 1 };
  var GOLD = "#ffd24a", INK = "#ffffff", SOFT = "#d9ccff";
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

  // opts: { t(key), lang, groups:[{name, score, custom}], showNames, songs, link, kind: "challenge"|"daily"|"plain" }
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
    var headline;
    if (rows.length <= 1) headline = fmt(t("cardSolo"), { score: top });
    else if (winners.length > 1) headline = fmt(t("cardTie"), { score: top });
    else headline = fmt(t("cardWon"), { winner: winners[0].label, score: top });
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
      : fmt(t("shareScorePlain"), { appName: appName, score: top });
    lead = lead.replace(/([?\uff1f\u061f])\s*[.\u3002]/g, "$1"); // the game's name ends with "?": no "?." in the message
    var link = typeof opts.link === "string" ? opts.link : "";
    return {
      lang: opts.lang || "he", dir: RTL[opts.lang] ? "rtl" : "ltr", kind: kind, appName: appName,
      headline: headline, sub: sub,
      rows: sorted.slice(0, 4).map(function (r) { return { label: r.label, score: r.score, win: r.score === top && top > 0 }; }),
      caption: link ? t("qrCaption") : "",
      top: top, songs: songs, link: link, linkText: link.replace(/^https?:\/\//, "").replace(/[?#].*$/, "").replace(/\/$/, ""),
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

  function circle(ctx, cx, cy, r) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
  }

  function trophy(ctx, cx, cy, k) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(k, k);
    var g = ctx.createLinearGradient(-90, -100, 90, 120);
    g.addColorStop(0, "#fff1a8");
    g.addColorStop(0.5, GOLD);
    g.addColorStop(1, "#c98a12");
    ctx.fillStyle = g;
    ctx.strokeStyle = g;
    ctx.lineWidth = 18;
    ctx.beginPath(); ctx.arc(-92, -40, 40, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke(); // handles
    ctx.beginPath(); ctx.arc(92, -40, 40, Math.PI * 1.5, Math.PI * 0.5); ctx.stroke();
    ctx.beginPath(); // cup
    ctx.moveTo(-90, -100); ctx.lineTo(90, -100);
    ctx.quadraticCurveTo(90, 40, 0, 60);
    ctx.quadraticCurveTo(-90, 40, -90, -100);
    ctx.fill();
    ctx.fillRect(-14, 56, 28, 40); // stem
    ctx.fillStyle = "#8a5a12";
    ctx.fillRect(-60, 96, 120, 26); // base
    ctx.fillStyle = "rgba(255,255,255,0.55)"; // star
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var r = i % 2 ? 14 : 34, a = -Math.PI / 2 + i * Math.PI / 5;
      ctx[i ? "lineTo" : "moveTo"](Math.cos(a) * r, -40 + Math.sin(a) * r);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // Draws the card on a 1080x1350 canvas context, after the v4.0 mockup (section 7.1), as a team game:
  // trophy, game name, the result line, a gold line, one white row per team, then the link printed inside
  // the picture (WhatsApp can drop the text next to an image) with the QR and its caption.
  // No "share" button is drawn: a button in a picture cannot be tapped. qr: an encoded MuzikaQR code (optional).
  function draw(ctx, m, qr) {
    var rtl = m.dir === "rtl";
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#1e0c45");
    bg.addColorStop(1, "#4b1a8c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(196,54,132,0.32)"; // magenta circles of the mockup
    circle(ctx, W - 40, 30, 300); ctx.fill();
    circle(ctx, 20, H - 40, 260); ctx.fill();

    ctx.strokeStyle = GOLD; // gold frame
    ctx.lineWidth = 6;
    roundRect(ctx, 26, 26, W - 52, H - 52, 44);
    ctx.stroke();

    trophy(ctx, 540, 120, 0.62);

    try { ctx.direction = m.dir; } catch (e) { /* older canvas */ }
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = INK;
    fitFont(ctx, m.appName, "800", 80, 900, 40);
    ctx.fillText(m.appName, 540, 268);
    fitFont(ctx, m.headline, "700", 52, 900, 30);
    ctx.fillText(m.headline, 540, 345);
    if (m.sub) {
      ctx.fillStyle = GOLD;
      fitFont(ctx, m.sub, "700", 48, 900, 28);
      ctx.fillText(m.sub, 540, 405);
    }

    // One white row per team (the mockup's song rows), centred in the space above the link block.
    var n = m.rows.length, rowH = n <= 2 ? 128 : 100, gap = n <= 2 ? 24 : 14;
    var y0 = 440 + Math.max(0, 470 - (n * rowH + (n - 1) * gap)) / 2;
    m.rows.forEach(function (r, i) {
      var y = y0 + i * (rowH + gap);
      ctx.fillStyle = "#ffffff";
      roundRect(ctx, 72, y, W - 144, rowH, 26);
      ctx.fill();
      ctx.strokeStyle = r.win ? GOLD : "#d9a400";
      ctx.lineWidth = r.win ? 5 : 2;
      ctx.stroke();
      var badgeX = rtl ? 72 + 64 : W - 72 - 64, cy = y + rowH / 2, big = rowH > 110;
      ctx.fillStyle = r.win ? GOLD : "#3b1a7a"; // score badge, where the mockup has its check mark
      circle(ctx, badgeX, cy, big ? 44 : 36); ctx.fill();
      ctx.textAlign = "center";
      ctx.fillStyle = r.win ? "#1e0c45" : "#ffffff";
      var sz = fitFont(ctx, String(r.score), "800", big ? 48 : 40, big ? 74 : 60, 22);
      ctx.fillText(String(r.score), badgeX, cy + sz * 0.36);
      ctx.textAlign = rtl ? "right" : "left";
      ctx.fillStyle = "#1e0c45";
      var ls = fitFont(ctx, r.label, "700", big ? 54 : 46, 680, 24);
      ctx.fillText(r.label, rtl ? W - 72 - 40 : 72 + 40, cy + ls * 0.36);
    });

    // Link block: QR on a white plate, the link in a dark pill with a gold edge, the caption under it.
    ctx.textAlign = "center";
    if (qr && root && root.MuzikaQR) {
      var px = Math.max(3, Math.floor(196 / (qr.size + 8)));
      var full = (qr.size + 8) * px;
      ctx.fillStyle = "#ffffff";
      roundRect(ctx, 540 - full / 2 - 10, 940, full + 20, full + 20, 18);
      ctx.fill();
      root.MuzikaQR.draw(ctx, qr, 540 - full / 2, 950, px, { dark: "#1e0c45", light: "#ffffff" });
    }
    if (m.linkText) {
      ctx.fillStyle = "#1a0838";
      roundRect(ctx, 150, 1172, W - 300, 74, 37);
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 3;
      ctx.stroke();
      try { ctx.direction = "ltr"; } catch (e) { /* older canvas */ }
      ctx.fillStyle = INK;
      fitFont(ctx, m.linkText, "700", 44, W - 360, 24);
      ctx.fillText(m.linkText, 540, 1224);
      try { ctx.direction = m.dir; } catch (e) { /* older canvas */ }
    }
    if (m.caption) {
      ctx.fillStyle = SOFT;
      fitFont(ctx, m.caption, "500", 34, 880, 20);
      ctx.fillText(m.caption, 540, 1292);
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
