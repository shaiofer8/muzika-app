// shareCard.js — SPEC-growth-sharing CAP-2 / SPEC-growth-markets: the result card and its share message.
// Pure model + canvas drawing. Team game, not a 5/5 quiz: the card shows the winning score and how many songs
// were played (decision 1). Typed team names appear only when the host switches them on (decision 4).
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
    var appName = t("title");
    var lead = kind === "challenge" ? fmt(t("shareScoreChallenge"), { appName: appName, score: top })
      : kind === "daily" ? fmt(t("shareScoreDaily"), { appName: appName, score: top })
      : fmt(t("shareScorePlain"), { appName: appName, score: top });
    lead = lead.replace(/([?\uff1f\u061f])\s*[.\u3002]/g, "$1"); // the game's name ends with "?": no "?." in the message
    var link = typeof opts.link === "string" ? opts.link : "";
    return {
      lang: opts.lang || "he", dir: RTL[opts.lang] ? "rtl" : "ltr", kind: kind, appName: appName,
      headline: headline, sub: songs > 0 ? fmt(t("cardSongs"), { songs: songs }) : "",
      rows: sorted.slice(0, 4).map(function (r) { return { label: r.label, score: r.score, win: r.score === top && top > 0 }; }),
      top: top, songs: songs, link: link, linkText: link.replace(/^https?:\/\//, "").replace(/[?#].*$/, "").replace(/\/$/, ""),
      // Message body: the lead, then the link on its own line (WhatsApp may drop text next to an image, so the
      // link is also inside the picture).
      message: lead + (link ? "\n" + link : "")
    };
  }

  function fitFont(ctx, text, weight, size, maxW, min) {
    var s = size;
    ctx.font = weight + " " + s + "px sans-serif";
    while (s > min && ctx.measureText(text).width > maxW) { s -= 4; ctx.font = weight + " " + s + "px sans-serif"; }
    return s;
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

  function confetti(ctx) {
    var colors = [GOLD, "#ff4fa3", "#6ee7ff", "#b388ff", "#ffffff"];
    var x = 97, y = 31;
    for (var i = 0; i < 46; i++) {
      x = (x * 73 + 151) % W; y = (y * 37 + 89) % 380; // deterministic scatter above the title
      if (x > 330 && x < 750 && y > 70) continue; // keep the trophy clear
      ctx.save();
      ctx.translate(x, y + 20);
      ctx.rotate((i * 47 % 180) * Math.PI / 180);
      ctx.fillStyle = colors[i % colors.length];
      ctx.globalAlpha = 0.75;
      ctx.fillRect(-9, -4, 18, 8);
      ctx.restore();
    }
  }

  // Draws the card on a 1080x1350 canvas context. qr: an encoded MuzikaQR code (optional).
  function draw(ctx, m, qr) {
    var bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#3a1a8a");
    bg.addColorStop(0.55, "#22105a");
    bg.addColorStop(1, "#0d0726");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(540, 250, 20, 540, 250, 420);
    glow.addColorStop(0, "rgba(255,210,74,0.35)");
    glow.addColorStop(1, "rgba(255,210,74,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, 700);
    confetti(ctx);
    trophy(ctx, 540, 250, 1.25);
    try { ctx.direction = m.dir; } catch (e) { /* older canvas */ }
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = SOFT;
    fitFont(ctx, m.appName, "600", 52, 940, 28);
    ctx.fillText(m.appName, 540, 480);
    ctx.fillStyle = GOLD;
    fitFont(ctx, m.headline, "bold", 76, 960, 36);
    ctx.fillText(m.headline, 540, 575);
    if (m.sub) {
      ctx.fillStyle = INK;
      ctx.font = "500 42px sans-serif";
      ctx.fillText(m.sub, 540, 640);
    }
    var rowTop = 690;
    m.rows.forEach(function (r, i) {
      var y = rowTop + i * 92;
      ctx.fillStyle = r.win ? "rgba(255,210,74,0.18)" : "rgba(255,255,255,0.08)";
      ctx.fillRect(140, y, 800, 76);
      var nameX = m.dir === "rtl" ? 900 : 180, scoreX = m.dir === "rtl" ? 180 : 900;
      ctx.textAlign = m.dir === "rtl" ? "right" : "left";
      ctx.fillStyle = INK;
      fitFont(ctx, r.label, "600", 44, 560, 24);
      ctx.fillText(r.label, nameX, y + 53);
      ctx.textAlign = m.dir === "rtl" ? "left" : "right";
      ctx.fillStyle = r.win ? GOLD : SOFT;
      ctx.font = "bold 52px sans-serif";
      ctx.fillText(String(r.score), scoreX, y + 56);
    });
    ctx.textAlign = "center";
    if (qr && root && root.MuzikaQR) {
      var px = Math.max(4, Math.floor(230 / (qr.size + 8)));
      var full = (qr.size + 8) * px;
      root.MuzikaQR.draw(ctx, qr, 540 - full / 2, 1065 - (full - 230) / 2 - 10, px, { dark: "#12082e", light: "#ffffff" });
    }
    if (m.linkText) {
      try { ctx.direction = "ltr"; } catch (e) { /* older canvas */ }
      ctx.fillStyle = INK;
      fitFont(ctx, m.linkText, "600", 40, 960, 24);
      ctx.fillText(m.linkText, 540, H - 36);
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
