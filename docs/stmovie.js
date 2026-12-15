/* Strider Hiryu for Saturn - patcher. The Capcom logo movie: the PS1 disc's LOGO/CAPCOM15.STR (pictures packed the
   PS1's way, 320x240, 15 a second, with XA sound) as the Saturn port's MOVIE.CPK, a Sega FILM file with Cinepak
   pictures of 352x240 and 16-bit stereo sound at 22050 Hz, laid out for the player in saturn/diagnostic/platform.c.
   Same bytes in any browser (integers, and sums and products of doubles; cosines from stmus.js). */
'use strict';
(function (root) {
const M = (typeof require !== 'undefined') ? require('./stmus.js') : root.StriderMus;
const SEC = 2352, PI = 3.141592653589793;

/* ---------------- the PS1's pictures ---------------- */
/* the variable-length codes of the coefficients (MPEG-1's table): code without its sign bit, zeros before, value */
const VLC_TXT = '11:0:1 011:1:1 0100:0:2 0101:2:1 00101:0:3 00111:3:1 00110:4:1 000110:1:2 000111:5:1 000101:6:1 000100:7:1 0000110:0:4 0000100:2:2 0000111:8:1 0000101:9:1 ' +
 '00100110:0:5 00100001:0:6 00100101:1:3 00100100:3:2 00100111:10:1 00100011:11:1 00100010:12:1 00100000:13:1 0000001010:0:7 0000001100:1:4 0000001011:2:3 0000001111:4:2 0000001001:5:2 0000001110:14:1 0000001101:15:1 0000001000:16:1 ' +
 '000000011101:0:8 000000011000:0:9 000000010011:0:10 000000010000:0:11 000000011011:1:5 000000010100:2:4 000000011100:3:3 000000010010:4:3 000000011110:6:2 000000010101:7:2 000000010001:8:2 000000011111:17:1 000000011010:18:1 000000011001:19:1 000000010111:20:1 000000010110:21:1 ' +
 '0000000011010:0:12 0000000011001:0:13 0000000011000:0:14 0000000010111:0:15 0000000010110:1:6 0000000010101:1:7 0000000010100:2:5 0000000010011:3:4 0000000010010:5:3 0000000010001:9:2 0000000010000:10:2 0000000011111:22:1 0000000011110:23:1 0000000011101:24:1 0000000011100:25:1 0000000011011:26:1 ' +
 '00000000011111:0:16 00000000011110:0:17 00000000011101:0:18 00000000011100:0:19 00000000011011:0:20 00000000011010:0:21 00000000011001:0:22 00000000011000:0:23 00000000010111:0:24 00000000010110:0:25 00000000010101:0:26 00000000010100:0:27 00000000010011:0:28 00000000010010:0:29 00000000010001:0:30 00000000010000:0:31 ' +
 '000000000011000:0:32 000000000010111:0:33 000000000010110:0:34 000000000010101:0:35 000000000010100:0:36 000000000010011:0:37 000000000010010:0:38 000000000010001:0:39 000000000010000:0:40 000000000011111:1:8 000000000011110:1:9 000000000011101:1:10 000000000011100:1:11 000000000011011:1:12 000000000011010:1:13 000000000011001:1:14 ' +
 '0000000000010011:1:15 0000000000010010:1:16 0000000000010001:1:17 0000000000010000:1:18 0000000000010100:6:3 0000000000011010:11:2 0000000000011001:12:2 0000000000011000:13:2 0000000000010111:14:2 0000000000010110:15:2 0000000000010101:16:2 0000000000011111:27:1 0000000000011110:28:1 0000000000011101:29:1 0000000000011100:30:1 0000000000011011:31:1';
const P2 = []; for (let i = 0, v = 1; i < 40; i++, v *= 2) P2.push(v);
const VLC = {}; for (const t of VLC_TXT.split(' ')) { const [c, r, l] = t.split(':'); VLC[c] = [+r, +l]; }
const ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const QT = [2, 16, 19, 22, 26, 27, 29, 34, 16, 16, 22, 24, 27, 29, 34, 37, 19, 22, 26, 27, 29, 34, 34, 38, 22, 22, 26, 27, 29, 34, 37, 40, 22, 26, 27, 29, 32, 35, 40, 48, 26, 27, 29, 32, 35, 40, 48, 58, 26, 27, 29, 34, 38, 46, 56, 69, 27, 29, 35, 38, 46, 56, 69, 83];
const COS = new Float64Array(64); for (let u = 0; u < 8; u++) for (let x = 0; x < 8; x++) COS[u * 8 + x] = (u ? 0.5 : 0.35355339059327373) * M.dcos((2 * x + 1) * u * PI / 16);
function idct(b, o) {                                  // 64 coefficients -> 64 values, in place in o
  const t = new Float64Array(64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += b[y * 8 + u] * COS[u * 8 + x]; t[y * 8 + x] = s; }
  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) { let s = 0; for (let v = 0; v < 8; v++) s += t[v * 8 + x] * COS[v * 8 + y]; o[y * 8 + x] = s; }
}
/* one picture: d = its data (the sectors' 2016 bytes joined), w x h -> Uint8Array of w*h*3 (red, green, blue) */
function mdecFrame(d, w, h) {
  const q = d[4] | d[5] << 8, ver = d[6] | d[7] << 8; if (ver !== 2) throw new Error('the movie: unexpected picture format');
  let pos = 8, bits = 0, nb = 0;                         // 16-bit words, lowest byte first; their bits from the top
  const need = n => { while (nb < n) { bits = (bits * 65536 + (d[pos] | d[pos + 1] << 8)); pos += 2; nb += 16; } };
  const get = n => { need(n); const sh = nb - n, v = Math.floor(bits / P2[sh]); bits -= v * P2[sh]; nb = sh; return v; };
  const mw = Math.ceil(w / 16), mh = Math.ceil(h / 16), out = new Uint8Array(w * h * 3);
  const blk = new Float64Array(64), px = [0, 1, 2, 3, 4, 5].map(() => new Float64Array(64));
  for (let mx = 0; mx < mw; mx++) for (let my = 0; my < mh; my++) {
    for (let k = 0; k < 6; k++) {
      blk.fill(0);
      let dc = get(10); if (dc & 0x200) dc -= 0x400;
      blk[0] = dc * QT[0];
      for (let i = 0; ;) {
        let code = '', e = null;
        if (get(1)) { if (!get(1)) break; code = '11'; }             // 10: the end of the block
        else { code = '0'; for (;;) { code += get(1); if (code === '000001') break; if (VLC[code]) break; if (code.length > 16) throw new Error('the movie: bad code'); } }
        let run, lev;
        if (code === '000001') { run = get(6); lev = get(10); if (lev & 0x200) lev -= 0x400; }
        else { e = VLC[code]; run = e[0]; lev = get(1) ? -e[1] : e[1]; }
        i += run + 1; if (i > 63) throw new Error('the movie: bad block');
        const z = ZZ[i], v = lev * QT[z] * q; blk[z] = v >= 0 ? Math.floor((v + 4) / 8) : -Math.floor((-v + 4) / 8);
      }
      idct(blk, px[k]);
    }
    const cr = px[0], cb = px[1];
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const X = mx * 16 + x, Y = my * 16 + y; if (X >= w || Y >= h) continue;
      const yy = px[2 + (y >> 3) * 2 + (x >> 3)][(y & 7) * 8 + (x & 7)] + 128, c = (y >> 1) * 8 + (x >> 1), r = cr[c], b = cb[c];
      const o = (Y * w + X) * 3, cl = v => { v = Math.floor(v + 0.5); return v < 0 ? 0 : v > 255 ? 255 : v; };
      out[o] = cl(yy + 1.402 * r); out[o + 1] = cl(yy - 0.3437 * b - 0.7143 * r); out[o + 2] = cl(yy + 1.772 * b);
    }
  }
  return out;
}
/* the STR file: raw = its sectors (2352 bytes each) -> { w, h, frames: [Uint8Array rgb], audio: { rate, l, r } } */
const XK0 = [0, 60, 115, 98], XK1 = [0, 0, -52, -55];
function strDecode(raw, progress) {
  const n = Math.floor(raw.length / SEC), frames = []; let cur = null, w = 0, h = 0, rate = 0;
  const L = [], R = [], hs = [[0, 0], [0, 0]];
  for (let k = 0; k < n; k++) {
    const s = k * SEC, sm = raw[s + 18];
    if (sm & 4) {                                       // sound: XA ADPCM
      const ci = raw[s + 19], stereo = ci & 1; rate = ci & 4 ? 18900 : 37800;
      for (let g = 0; g < 18; g++) { const G = s + 24 + g * 128;
        for (let b = 0; b < 8; b++) { const p = raw[G + 4 + b], fl = (p >> 4) & 3, hc = hs[stereo ? b & 1 : 0], dst = stereo && (b & 1) ? R : L; let sh = p & 15; if (sh > 12) sh = 9;
          for (let j = 0; j < 28; j++) { const nib = (raw[G + 16 + j * 4 + (b >> 1)] >> ((b & 1) * 4)) & 15; let v = ((nib << 28) >> 16) >> sh; v += (hc[0] * XK0[fl] + hc[1] * XK1[fl] + 32) >> 6;
            if (v > 32767) v = 32767; if (v < -32768) v = -32768; hc[1] = hc[0]; hc[0] = v; dst.push(v); if (!stereo) R.push(v); } } }
      continue;
    }
    if (raw[s + 24] !== 0x60 || raw[s + 25] !== 0x01 || raw[s + 26] !== 0x01 || raw[s + 27] !== 0x80) continue;
    const idx = raw[s + 28] | raw[s + 29] << 8, cnt = raw[s + 30] | raw[s + 31] << 8;
    if (idx === 0) { cur = new Uint8Array(cnt * 2016 + 64); w = raw[s + 40] | raw[s + 41] << 8; h = raw[s + 42] | raw[s + 43] << 8; }
    if (!cur) continue;
    cur.set(raw.subarray(s + 56, s + 56 + 2016), idx * 2016);
    if (idx === cnt - 1) { frames.push(mdecFrame(cur, w, h)); cur = null; if (progress) progress(k / n); }
  }
  return { w, h, frames, audio: { rate, l: Int16Array.from(L), r: Int16Array.from(R) } };
}

/* ---------------- Cinepak ----------------
   A picture is cut in blocks of 4x4 dots. Each is drawn from one entry of a table of 256 (four brightnesses, each for
   2x2 dots, and one colour: "V1") or from four entries of another table of 256 (four brightnesses, a dot each, and
   one colour, for each quarter: "V4"), or left as it was in the picture before. Both tables are sent whole with
   every picture. The player's colours: red = y + 2v, green = y - u/2 - v, blue = y + 2u. */
const W = 352, H = 240, BW = W / 4, BH = H / 4, NBLK = BW * BH;
const WY = 3, WU = 4.25, WV = 5;                         // what an error in y, u or v costs in red + green + blue
/* 256 entries for the vectors v (n of them, 6 numbers each: 4 y, u, v): split the worst group in two until there are
   256, then move every entry to the middle of the vectors nearest to it, three times */
function codebook(v, n) {
  const K = 256, cb = new Float64Array(K * 6), asg = new Int32Array(n), wt = [WY, WY, WY, WY, WU * 4, WV * 4];
  if (n === 0) return cb;
  let k = 1; const cnt = new Float64Array(K), sum = new Float64Array(K * 6), err = new Float64Array(K), sq = new Float64Array(K * 6);
  const stats = () => { cnt.fill(0); sum.fill(0); sq.fill(0); err.fill(0);
    for (let i = 0; i < n; i++) { const a = asg[i]; cnt[a]++; for (let d = 0; d < 6; d++) { const x = v[i * 6 + d]; sum[a * 6 + d] += x; sq[a * 6 + d] += x * x; } }
    for (let a = 0; a < k; a++) if (cnt[a]) for (let d = 0; d < 6; d++) { const m = sum[a * 6 + d] / cnt[a]; cb[a * 6 + d] = m; err[a] += wt[d] * (sq[a * 6 + d] - m * sum[a * 6 + d]); } };
  stats();
  while (k < K) {
    const kk = k; let any = false;
    for (let a = 0; a < kk && k < K; a++) {
      if (cnt[a] < 2 || err[a] <= 1e-6) continue;
      let bd = 0, bv = -1; for (let d = 0; d < 6; d++) { const m = sum[a * 6 + d] / cnt[a], va = wt[d] * (sq[a * 6 + d] - m * sum[a * 6 + d]); if (va > bv) { bv = va; bd = d; } }
      const m = cb[a * 6 + bd]; let moved = 0;
      for (let i = 0; i < n; i++) if (asg[i] === a && v[i * 6 + bd] > m) { asg[i] = k; moved++; }
      if (moved && moved < cnt[a]) { k++; any = true; } else for (let i = 0; i < n; i++) if (asg[i] === k) asg[i] = a;
    }
    stats();
    if (!any) break;
  }
  for (let it = 0; it < 3; it++) {
    for (let i = 0; i < n; i++) { const o = i * 6, a0 = v[o], a1 = v[o + 1], a2 = v[o + 2], a3 = v[o + 3], a4 = v[o + 4], a5 = v[o + 5]; let be = 1e30, bi = 0;
      for (let a = 0, c = 0; a < k; a++, c += 6) { let e = a0 - cb[c]; let t = e * e * WY; e = a1 - cb[c + 1]; t += e * e * WY; if (t >= be) continue; e = a2 - cb[c + 2]; t += e * e * WY; e = a3 - cb[c + 3]; t += e * e * WY; if (t >= be) continue;
        e = a4 - cb[c + 4]; t += e * e * WU * 4; e = a5 - cb[c + 5]; t += e * e * WV * 4; if (t < be) { be = t; bi = a; } }
      asg[i] = bi; }
    stats();
  }
  for (let i = 0; i < K * 6; i++) { let x = Math.floor(cb[i] + 0.5); const d = i % 6; if (d < 4) { if (x < 0) x = 0; if (x > 255) x = 255; } else { if (x < -128) x = -128; if (x > 127) x = 127; } cb[i] = x; }
  return cb;
}
function nearest(cb, v, o) {                             // -> [entry, error]
  const a0 = v[o], a1 = v[o + 1], a2 = v[o + 2], a3 = v[o + 3], a4 = v[o + 4], a5 = v[o + 5]; let be = 1e30, bi = 0;
  for (let a = 0, c = 0; a < 256; a++, c += 6) { let e = a0 - cb[c]; let t = e * e * WY; e = a1 - cb[c + 1]; t += e * e * WY; if (t >= be) continue; e = a2 - cb[c + 2]; t += e * e * WY; e = a3 - cb[c + 3]; t += e * e * WY; if (t >= be) continue;
    e = a4 - cb[c + 4]; t += e * e * WU * 4; e = a5 - cb[c + 5]; t += e * e * WV * 4; if (t < be) { be = t; bi = a; } }
  return [bi, be];
}
const clip8 = x => x < 0 ? 0 : x > 255 ? 255 : x;
/* frames: [Uint8Array 320x240 rgb]; budget: bytes a picture -> [{ bytes: Uint8Array, inter: 0 or 1 }] */
function cinepak(frames, w0, budget, progress) {
  const out = [], prev = new Uint8Array(W * H * 3), cur = new Uint8Array(W * H * 3); let bank = 100000;                      // the hard pictures come first and the still logo after them pays for them
  const v4 = new Float64Array(NBLK * 4 * 6), v1 = new Float64Array(NBLK * 6), yuv = new Float64Array(W * H * 3);
  frames.forEach((f, fi) => {
    if (progress) progress(fi / frames.length);
    /* 320 dots across to 352, each between its two nearest (weights in 22nds) */
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (2 * x + 1) * 10 - 11; let i0 = Math.floor(p / 22), fr = p - 22 * i0; if (i0 < 0) { i0 = 0; fr = 0; } const i1 = i0 + 1 < w0 ? i0 + 1 : i0;
      for (let c = 0; c < 3; c++) cur[(y * W + x) * 3 + c] = Math.floor((f[(y * w0 + i0) * 3 + c] * (22 - fr) + f[(y * w0 + i1) * 3 + c] * fr + 11) / 22);
    }
    for (let i = 0; i < W * H; i++) { const r = cur[i * 3], g = cur[i * 3 + 1], b = cur[i * 3 + 2], y = (2 * r + 4 * g + b) / 7; yuv[i * 3] = y; yuv[i * 3 + 1] = (b - y) / 2; yuv[i * 3 + 2] = (r - y) / 2; }
    /* the blocks that have changed since the last picture shown */
    const coded = []; 
    for (let b = 0; b < NBLK; b++) {
      const bx = (b % BW) * 4, by = Math.floor(b / BW) * 4; let e = 0;
      if (fi) for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const o = ((by + y) * W + bx + x) * 3; for (let c = 0; c < 3; c++) { const d = cur[o + c] - prev[o + c]; e += d * d; } }
      if (!fi || e > 300) coded.push(b);
      for (let q = 0; q < 4; q++) { const qx = bx + (q & 1) * 2, qy = by + (q >> 1) * 2, o = (b * 4 + q) * 6; let u = 0, vv = 0;
        for (let k = 0; k < 4; k++) { const i = ((qy + (k >> 1)) * W + qx + (k & 1)) * 3; v4[o + k] = yuv[i]; u += yuv[i + 1]; vv += yuv[i + 2]; }
        v4[o + 4] = u / 4; v4[o + 5] = vv / 4; }
      for (let q = 0; q < 4; q++) v1[b * 6 + q] = (v4[(b * 4 + q) * 6] + v4[(b * 4 + q) * 6 + 1] + v4[(b * 4 + q) * 6 + 2] + v4[(b * 4 + q) * 6 + 3]) / 4;
      v1[b * 6 + 4] = (v4[b * 24 + 4] + v4[b * 24 + 10] + v4[b * 24 + 16] + v4[b * 24 + 22]) / 4; v1[b * 6 + 5] = (v4[b * 24 + 5] + v4[b * 24 + 11] + v4[b * 24 + 17] + v4[b * 24 + 23]) / 4;
    }
    const n = coded.length, inter = fi ? 1 : 0;
    /* how many blocks can have four entries: what is left of the budget, three bytes more each */
    const fixed = 12 + 12 + 2 * (4 + 1536) + 4 + Math.ceil(NBLK * (inter ? 2 : 1) / 32) * 4 + 8;
    /* a picture may use what the ones before it left, up to 19000 bytes, as long as no second of pictures goes over
       285 KB (as the movie made with ffmpeg until v64: the player reads ahead about 120 KB) */
    let last14 = 0; for (let i = Math.max(0, out.length - 14); i < out.length; i++) last14 += out[i].bytes.length;
    const allow = Math.max(4000, Math.min(19000, budget + bank, 285000 - last14));
    let room = Math.floor((allow - fixed - n) / 3); if (room < 0) room = 0; if (room > n) room = n;
    const pick = (ids, src, per) => { const a = new Float64Array(ids.length * per * 6); ids.forEach((b, i) => { for (let k = 0; k < per * 6; k++) a[i * per * 6 + k] = src[b * per * 6 + k]; }); return a; };
    /* the 1-entry error of a block counts each brightness four times (it covers 2x2 dots) plus what the dots differ from it */
    const e1of = (cb, b) => { const [i] = nearest(cb, v1, b * 6); let e = 0;
      for (let q = 0; q < 4; q++) { const o = (b * 4 + q) * 6; for (let k = 0; k < 4; k++) { const d = v4[o + k] - cb[i * 6 + q]; e += d * d * WY; } let d = v4[o + 4] - cb[i * 6 + 4]; e += d * d * WU * 4; d = v4[o + 5] - cb[i * 6 + 5]; e += d * d * WV * 4; }
      return [i, e]; };
    let cb1 = codebook(pick(coded, v1, 1), n), cb4 = codebook(pick(coded, v4, 4), n * 4), use4 = new Uint8Array(NBLK);
    for (let round = 0; round < 2; round++) {
      const gain = coded.map(b => { let e4 = 0; for (let q = 0; q < 4; q++) e4 += nearest(cb4, v4, (b * 4 + q) * 6)[1]; return [e1of(cb1, b)[1] - e4, b]; });
      gain.sort((a, b) => b[0] - a[0] || a[1] - b[1]); use4.fill(0);
      for (let i = 0; i < room; i++) if (gain[i][0] > 0) use4[gain[i][1]] = 1;
      if (round === 0) { const a = coded.filter(b => use4[b]), c = coded.filter(b => !use4[b]);
        if (a.length) cb4 = codebook(pick(a, v4, 4), a.length * 4); if (c.length) cb1 = codebook(pick(c, v1, 1), c.length); }
    }
    /* the bytes */
    const o = []; const p16 = v => o.push(v >> 8 & 255, v & 255), p24 = v => o.push(v >> 16 & 255, v >> 8 & 255, v & 255);
    o.push(inter); p24(0); p16(W); p16(H); p16(1); p16(0);                       // (two more bytes, as in Sega's FILM files)
    const strip = o.length; o.push(inter ? 0x11 : 0x10); p24(0); p16(0); p16(0); p16(H); p16(W);
    for (const [id, cb] of [[0x20, cb4], [0x22, cb1]]) { o.push(id); p24(4 + 1536); for (let i = 0; i < 1536; i++) o.push(cb[i] & 255); }
    const vec = o.length; o.push(inter ? 0x31 : 0x30); p24(0);
    let fpos = -1, mask = 0, word = 0; const bit = b => { if (!(mask >>>= 1)) { if (fpos >= 0) { o[fpos] = word >>> 24; o[fpos + 1] = word >> 16 & 255; o[fpos + 2] = word >> 8 & 255; o[fpos + 3] = word & 255; } fpos = o.length; o.push(0, 0, 0, 0); mask = 0x80000000; word = 0; } if (b) word = (word | mask) >>> 0; };
    const isCoded = new Uint8Array(NBLK); for (const b of coded) isCoded[b] = 1;
    for (let b = 0; b < NBLK; b++) {
      if (inter) { bit(isCoded[b]); if (!isCoded[b]) continue; }
      bit(use4[b]);
      const bx = (b % BW) * 4, by = Math.floor(b / BW) * 4;
      const put = (x, y, e, cbk, k, half) => { const yy = cbk[e * 6 + k], u = cbk[e * 6 + 4], v = cbk[e * 6 + 5], i = (y * W + x) * 3; prev[i] = clip8(yy + v * 2); prev[i + 1] = clip8(yy - (u >> 1) - v); prev[i + 2] = clip8(yy + u * 2); };
      if (use4[b]) for (let q = 0; q < 4; q++) { const e = nearest(cb4, v4, (b * 4 + q) * 6)[0]; o.push(e); for (let k = 0; k < 4; k++) put(bx + (q & 1) * 2 + (k & 1), by + (q >> 1) * 2 + (k >> 1), e, cb4, k); }
      else { const e = e1of(cb1, b)[0]; o.push(e); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) put(bx + x, by + y, e, cb1, (y >> 1) * 2 + (x >> 1)); }
    }
    if (fpos >= 0) { o[fpos] = word >>> 24; o[fpos + 1] = word >> 16 & 255; o[fpos + 2] = word >> 8 & 255; o[fpos + 3] = word & 255; }
    const set24 = (at, v) => { o[at + 1] = v >> 16 & 255; o[at + 2] = v >> 8 & 255; o[at + 3] = v & 255; };
    set24(vec, o.length - vec); set24(strip, o.length - strip); set24(0, o.length - 2);   // (the picture's size as Cinepak counts it, without Sega's two bytes)
    while (o.length & 3) o.push(0);
    out.push({ bytes: Uint8Array.from(o), inter });
    bank += budget - o.length; if (bank > 100000) bank = 100000;
  });
  return out;
}

/* ---------------- the file ---------------- */
const FPS = 15, RATE = 22050, LEAD = 0.75, BUDGET = 14000;   // 210 KB of pictures + 86 of sound a second, of the 300 the drive gives
function movie(raw, progress) {
  const s = strDecode(raw, f => progress && progress(0.1 * f));
  if (s.w !== 320 || s.h !== 240) throw new Error('the movie: unexpected size');
  const video = cinepak(s.frames, s.w, BUDGET, f => progress && progress(0.1 + 0.9 * f));
  const per = Math.floor(RATE / FPS) * 2, lead = Math.floor(Math.floor(LEAD * RATE * 2) / per) * per, need = lead + per * video.length;
  const side = x => { const y = M.resample(Float64Array.from(x), Math.floor(x.length * RATE / s.audio.rate), RATE / s.audio.rate), b = new Uint8Array(need);
    for (let i = 0; i < y.length && i * 2 + 1 < need; i++) { let v = Math.floor(y[i] + 0.5); if (v > 32767) v = 32767; if (v < -32768) v = -32768; b[i * 2] = v >> 8 & 255; b[i * 2 + 1] = v & 255; } return b; };
  const L = side(s.audio.l), R = side(s.audio.r), chunks = []; let pos = 0;
  const audio = () => { const c = new Uint8Array(per * 2); c.set(L.subarray(pos, pos + per)); c.set(R.subarray(pos, pos + per), per); chunks.push([c, 0xFFFFFFFF, 1]); pos += per; };
  for (let i = 0; i < lead / per; i++) audio();
  video.forEach((v, k) => { audio(); chunks.push([v.bytes, ((k * 2) | (v.inter ? 0x80000000 : 0)) >>> 0, 2]); });
  let body = 0; for (const c of chunks) body += c[0].length;
  const headLen = 16 + 32 + 16 + chunks.length * 16, pad = (2048 - headLen % 2048) % 2048, total = headLen + pad + body, out = new Uint8Array(total + (2048 - body % 2048) % 2048), dv = new DataView(out.buffer);
  const tag = (o, t) => { for (let i = 0; i < 4; i++) out[o + i] = t.charCodeAt(i); };
  tag(0, 'FILM'); dv.setUint32(4, headLen + pad); tag(8, '1.06');
  tag(16, 'FDSC'); dv.setUint32(20, 32); tag(24, 'cvid'); dv.setUint32(28, H); dv.setUint32(32, W); out[36] = 24; out[37] = 2; out[38] = 16; out[39] = 0; dv.setUint16(40, RATE);
  tag(48, 'STAB'); dv.setUint32(52, 16 + chunks.length * 16); dv.setUint32(56, 30); dv.setUint32(60, chunks.length);
  let off = 0, p = 64, q = headLen + pad;
  for (const [c, a, b] of chunks) { dv.setUint32(p, off); dv.setUint32(p + 4, c.length); dv.setUint32(p + 8, a); dv.setUint32(p + 12, b); p += 16; out.set(c, q); q += c.length; off += c.length; }
  return out;
}
const api = { strDecode, mdecFrame, cinepak, movie };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StriderMovie = api;
})(typeof self !== 'undefined' ? self : this);
