// qr.js — SPEC-growth-markets CAP-5: a small self-contained QR Code encoder (byte mode, ECC level M or L,
// versions 1-20). No library, no network, no service: the code is drawn on the device.
// The algorithm follows ISO/IEC 18004 as described by Project Nayuki's reference implementation (MIT).
// API: MuzikaQR.encode(text, {ecl: "M"|"L"}) -> {size, get(x, y) -> boolean} | null (text too long)
//      MuzikaQR.draw(ctx, qr, x, y, px, {dark, light, quiet})  // paints on a 2D canvas context
(function (root) {
  "use strict";

  var MAX_VERSION = 20;
  // Index 0 unused. Values per version for ECC levels L and M.
  var ECC_PER_BLOCK = {
    L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28],
    M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26]
  };
  var NUM_BLOCKS = {
    L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8],
    M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16]
  };
  var ECL_BITS = { L: 1, M: 0 };

  function utf8(text) {
    var out = [];
    var s = unescape(encodeURIComponent(String(text)));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function rawDataModules(ver) {
    var result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }

  function dataCodewords(ver, ecl) {
    return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ecl][ver] * NUM_BLOCKS[ecl][ver];
  }

  function alignmentPositions(ver) {
    if (ver === 1) return [];
    var numAlign = Math.floor(ver / 7) + 2;
    var step = (ver === 32) ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
    var result = [6];
    for (var pos = ver * 4 + 10; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
    return result;
  }

  // ---- Reed-Solomon over GF(2^8) with polynomial 0x11D ----
  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xFF;
  }
  function rsDivisor(degree) {
    var result = [];
    for (var i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    var r = 1;
    for (var j = 0; j < degree; j++) {
      for (var k = 0; k < result.length; k++) {
        result[k] = gfMul(result[k], r);
        if (k + 1 < result.length) result[k] ^= result[k + 1];
      }
      r = gfMul(r, 0x02);
    }
    return result;
  }
  function rsRemainder(data, divisor) {
    var result = divisor.map(function () { return 0; });
    data.forEach(function (b) {
      var factor = b ^ result.shift();
      result.push(0);
      divisor.forEach(function (coef, i) { result[i] ^= gfMul(coef, factor); });
    });
    return result;
  }

  function addEccAndInterleave(data, ver, ecl) {
    var numBlocks = NUM_BLOCKS[ecl][ver];
    var blockEccLen = ECC_PER_BLOCK[ecl][ver];
    var rawCodewords = Math.floor(rawDataModules(ver) / 8);
    var numShortBlocks = numBlocks - rawCodewords % numBlocks;
    var shortBlockLen = Math.floor(rawCodewords / numBlocks);
    var blocks = [];
    var divisor = rsDivisor(blockEccLen);
    for (var i = 0, k = 0; i < numBlocks; i++) {
      var dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
      k += dat.length;
      var ecc = rsRemainder(dat, divisor);
      if (i < numShortBlocks) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var result = [];
    for (var c = 0; c < blocks[0].length; c++) {
      blocks.forEach(function (block, j) {
        if (c !== shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(block[c]);
      });
    }
    return result;
  }

  function Matrix(ver) {
    this.size = ver * 4 + 17;
    this.modules = [];
    this.isFunction = [];
    for (var i = 0; i < this.size; i++) {
      this.modules.push(new Array(this.size).fill(false));
      this.isFunction.push(new Array(this.size).fill(false));
    }
  }
  Matrix.prototype.set = function (x, y, dark) { this.modules[y][x] = dark; this.isFunction[y][x] = true; };

  function drawFunctionPatterns(m, ver) {
    var size = m.size, i;
    for (i = 0; i < size; i++) { m.set(6, i, i % 2 === 0); m.set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var dist = Math.max(Math.abs(dx), Math.abs(dy));
        var xx = c[0] + dx, yy = c[1] + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) m.set(xx, yy, dist !== 2 && dist !== 4);
      }
    });
    var pos = alignmentPositions(ver), n = pos.length;
    for (i = 0; i < n; i++) for (var j = 0; j < n; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
      for (var ay = -2; ay <= 2; ay++) for (var ax = -2; ax <= 2; ax++) m.set(pos[i] + ax, pos[j] + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
    }
    drawFormatBits(m, "M", 0); // reserve; real bits drawn after masking
    drawVersion(m, ver);
  }

  function drawFormatBits(m, ecl, mask) {
    var data = ECL_BITS[ecl] << 3 | mask;
    var rem = data;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    var bits = (data << 10 | rem) ^ 0x5412;
    var size = m.size;
    var bit = function (k) { return ((bits >>> k) & 1) !== 0; };
    for (i = 0; i <= 5; i++) m.set(8, i, bit(i));
    m.set(8, 7, bit(6));
    m.set(8, 8, bit(7));
    m.set(7, 8, bit(8));
    for (i = 9; i < 15; i++) m.set(14 - i, 8, bit(i));
    for (i = 0; i < 8; i++) m.set(size - 1 - i, 8, bit(i));
    for (i = 8; i < 15; i++) m.set(8, size - 15 + i, bit(i));
    m.set(8, size - 8, true);
  }

  function drawVersion(m, ver) {
    if (ver < 7) return;
    var rem = ver;
    for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    var bits = ver << 12 | rem;
    for (i = 0; i < 18; i++) {
      var dark = ((bits >>> i) & 1) !== 0;
      var a = m.size - 11 + i % 3, b = Math.floor(i / 3);
      m.set(a, b, dark);
      m.set(b, a, dark);
    }
  }

  function drawCodewords(m, data) {
    var i = 0, size = m.size;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          if (!m.isFunction[y][x] && i < data.length * 8) {
            m.modules[y][x] = ((data[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
            i++;
          }
        }
      }
    }
  }

  function applyMask(m, mask) {
    for (var y = 0; y < m.size; y++) for (var x = 0; x < m.size; x++) {
      var invert;
      switch (mask) {
        case 0: invert = (x + y) % 2 === 0; break;
        case 1: invert = y % 2 === 0; break;
        case 2: invert = x % 3 === 0; break;
        case 3: invert = (x + y) % 3 === 0; break;
        case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
        case 5: invert = x * y % 2 + x * y % 3 === 0; break;
        case 6: invert = (x * y % 2 + x * y % 3) % 2 === 0; break;
        default: invert = ((x + y) % 2 + x * y % 3) % 2 === 0;
      }
      if (!m.isFunction[y][x] && invert) m.modules[y][x] = !m.modules[y][x];
    }
  }

  // Penalty score (ISO 18004 section 7.8.3), used to pick the mask.
  function penalty(m) {
    var size = m.size, result = 0, x, y, dark = 0;
    function finderCount(h) {
      var n = h[1];
      var core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n;
      return (core && h[0] >= n * 4 && h[6] >= n ? 1 : 0) + (core && h[6] >= n * 4 && h[0] >= n ? 1 : 0);
    }
    function addHistory(run, h) { if (h[0] === 0) run += size; h.pop(); h.unshift(run); }
    function terminate(color, run, h) {
      if (color) { addHistory(run, h); run = 0; }
      run += size;
      addHistory(run, h);
      return finderCount(h);
    }
    for (var pass = 0; pass < 2; pass++) {
      for (var a = 0; a < size; a++) {
        var color = false, run = 0, h = [0, 0, 0, 0, 0, 0, 0];
        for (var b = 0; b < size; b++) {
          var mod = pass === 0 ? m.modules[a][b] : m.modules[b][a];
          if (mod === color) {
            run++;
            if (run === 5) result += 3; else if (run > 5) result++;
          } else {
            addHistory(run, h);
            if (!color) result += finderCount(h) * 40;
            color = mod;
            run = 1;
          }
        }
        result += terminate(color, run, h) * 40;
      }
    }
    for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) {
      var c = m.modules[y][x];
      if (c === m.modules[y][x + 1] && c === m.modules[y + 1][x] && c === m.modules[y + 1][x + 1]) result += 3;
    }
    for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (m.modules[y][x]) dark++;
    var total = size * size;
    var k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    return result + k * 10;
  }

  function encode(text, opts) {
    var ecl = opts && opts.ecl === "L" ? "L" : "M";
    var bytes = utf8(text);
    var ver = 0;
    for (var v = 1; v <= MAX_VERSION; v++) {
      var ccBits = v <= 9 ? 8 : 16;
      if (4 + ccBits + bytes.length * 8 <= dataCodewords(v, ecl) * 8) { ver = v; break; }
    }
    if (!ver) return null;
    var bits = [];
    function push(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    push(0x4, 4);
    push(bytes.length, ver <= 9 ? 8 : 16);
    bytes.forEach(function (b) { push(b, 8); });
    var capacity = dataCodewords(ver, ecl) * 8;
    push(0, Math.min(4, capacity - bits.length));
    push(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xEC; bits.length < capacity; pad ^= 0xEC ^ 0x11) push(pad, 8);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) {
      var byte = 0;
      for (var j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      data.push(byte);
    }
    var all = addEccAndInterleave(data, ver, ecl);
    var m = new Matrix(ver);
    drawFunctionPatterns(m, ver);
    drawCodewords(m, all);
    var best = 0, bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      applyMask(m, mask);
      drawFormatBits(m, ecl, mask);
      var score = penalty(m);
      if (score < bestScore) { best = mask; bestScore = score; }
      applyMask(m, mask); // undo
    }
    applyMask(m, best);
    drawFormatBits(m, ecl, best);
    var modules = m.modules;
    return {
      version: ver, size: m.size, mask: best,
      get: function (x, y) { return x >= 0 && y >= 0 && x < m.size && y < m.size && modules[y][x]; }
    };
  }

  // Paints the code with a 4-module quiet zone (default) on a 2D context.
  function draw(ctx, qr, x, y, px, style) {
    style = style || {};
    var quiet = typeof style.quiet === "number" ? style.quiet : 4;
    var full = (qr.size + quiet * 2) * px;
    ctx.fillStyle = style.light || "#ffffff";
    ctx.fillRect(x, y, full, full);
    ctx.fillStyle = style.dark || "#000000";
    for (var r = 0; r < qr.size; r++) for (var c = 0; c < qr.size; c++) {
      if (qr.get(c, r)) ctx.fillRect(x + (c + quiet) * px, y + (r + quiet) * px, px, px);
    }
    return full;
  }

  var api = { encode: encode, draw: draw, MAX_VERSION: MAX_VERSION };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MuzikaQR = api;
})(typeof window !== "undefined" ? window : null);
