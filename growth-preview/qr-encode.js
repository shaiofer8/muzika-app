// MZ-301 local QR encoder (byte mode, version 3, error correction M, single block). No dependencies, no network.
// Usage: node growth-preview/qr-encode.js <https-url> <out.svg>   (also: require("./qr-encode.js").encode(url))
"use strict";
const SIZE = 29, DATA_CW = 44, EC_CW = 26;

function gfTables() {
  const exp = new Array(512), log = new Array(256); let x = 1;
  for (let i = 0; i < 255; i++) { exp[i] = x; log[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];
  return { exp, log };
}
const GF = gfTables();
const mul = (a, b) => (a && b ? GF.exp[GF.log[a] + GF.log[b]] : 0);
function rsEncode(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) { const next = new Array(gen.length + 1).fill(0); gen.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, GF.exp[i]); }); gen = next; }
  const res = data.concat(new Array(n).fill(0));
  for (let i = 0; i < data.length; i++) { const f = res[i]; if (f) for (let j = 0; j < gen.length; j++) res[i + j] ^= mul(gen[j], f); }
  return res.slice(data.length);
}
function codewords(text) {
  const bytes = Array.from(Buffer.from(text, "utf8"));
  if (bytes.length > DATA_CW - 2) throw new Error("URL too long for version 3-M (" + bytes.length + " bytes)");
  const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(4, 4); put(bytes.length, 8); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, DATA_CW * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const cw = []; for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let p = 0; cw.length < DATA_CW; p ^= 1) cw.push(p ? 0x11 : 0xec);
  return cw.concat(rsEncode(cw, EC_CW));
}
function formatBits(mask) { // ECC level M = 00
  const data = mask; let rem = data; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];

function functionMap() { // true where a module belongs to a function pattern (not data)
  const f = Array.from({ length: SIZE }, () => new Array(SIZE).fill(false));
  const box = (x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) f[y][x] = true; };
  box(0, 0, 8, 8); box(SIZE - 8, 0, SIZE - 1, 8); box(0, SIZE - 8, 8, SIZE - 1);
  for (let i = 0; i < SIZE; i++) { f[6][i] = true; f[i][6] = true; }
  box(20, 20, 24, 24);
  return f;
}
function buildMatrix(cw, mask) {
  const m = Array.from({ length: SIZE }, () => new Array(SIZE).fill(false));
  const fn = functionMap();
  const set = (x, y, v) => { m[y][x] = !!v; };
  for (let i = 0; i < SIZE; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue; const d = Math.max(Math.abs(dx), Math.abs(dy)); set(x, y, d !== 2 && d !== 4); } };
  finder(3, 3); finder(SIZE - 4, 3); finder(3, SIZE - 4);
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(22 + dx, 22 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  const fb = formatBits(mask), bit = (i) => ((fb >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(SIZE - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, SIZE - 15 + i, bit(i));
  set(8, SIZE - 8, true); // dark module
  let i = 0; const total = cw.length * 8;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < SIZE; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? SIZE - 1 - vert : vert;
      if (!fn[y][x] && i < total) { m[y][x] = ((cw[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (!fn[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x];
  return m;
}
function penalty(m) {
  let p = 0;
  const lines = []; for (let a = 0; a < SIZE; a++) { lines.push(m[a].slice()); lines.push(m.map((r) => r[a])); }
  lines.forEach((l) => {
    let run = 1; for (let i = 1; i <= SIZE; i++) { if (i < SIZE && l[i] === l[i - 1]) run++; else { if (run >= 5) p += 3 + run - 5; run = 1; } }
    const s = l.map((v) => (v ? 1 : 0)).join("");
    [/1011101/g].forEach((re) => { for (let i = 0; i + 7 <= s.length; i++) if (s.substr(i, 7) === "1011101") { const l4 = i >= 4 && s.substr(i - 4, 4) === "0000", r4 = s.substr(i + 7, 4) === "0000"; if (l4 || r4) p += 40; } });
  });
  for (let y = 0; y < SIZE - 1; y++) for (let x = 0; x < SIZE - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
  let dark = 0; m.forEach((r) => r.forEach((v) => { if (v) dark++; }));
  p += Math.floor(Math.abs((dark * 100) / (SIZE * SIZE) - 50) / 5) * 10;
  return p;
}
function encode(url) {
  if (!/^https:\/\/[^\s]+$/.test(url)) throw new Error("only HTTPS URLs are encoded");
  const cw = codewords(url); let best = null, bestP = Infinity;
  for (let mask = 0; mask < 8; mask++) { const m = buildMatrix(cw, mask), p = penalty(m); if (p < bestP) { bestP = p; best = m; } }
  return best;
}
function toSvg(matrix, url) {
  const quiet = 4, n = matrix.length + quiet * 2; let d = "";
  matrix.forEach((row, y) => { let x = 0; while (x < row.length) { if (!row[x]) { x++; continue; } let e = x; while (e < row.length && row[e]) e++; d += "M" + (x + quiet) + " " + (y + quiet) + "h" + (e - x) + "v1h-" + (e - x) + "z"; x = e; } });
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + " " + n + '" width="' + n * 8 + '" height="' + n * 8 + '" shape-rendering="crispEdges" role="img" aria-label="QR code: ' + url + '"><title>QR code: ' + url + '</title><rect width="' + n + '" height="' + n + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>\n';
}
module.exports = { encode, toSvg, SIZE };
if (require.main === module) {
  const [url, out] = process.argv.slice(2); if (!url || !out) { console.error("usage: node qr-encode.js <https-url> <out.svg>"); process.exit(1); }
  require("fs").writeFileSync(out, toSvg(encode(url), url)); console.log("wrote " + out);
}
