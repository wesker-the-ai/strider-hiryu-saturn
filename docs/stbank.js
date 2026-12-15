/* Strider Hiryu for Saturn - patcher. The PS1 game's sound banks (VAB: programs, tones, ADPCM samples) as the Saturn
   port's banks (.SSB), which the console loads whole into its sound memory: the tables with the Saturn sound chip's
   register values worked out here (envelope, pitch, loop) and the samples in 8 bits, resampled as little as it
   takes for each kind of bank to fit its part of the 512 KB. As tools/snd/mkbank.py, which this replaces.
   Layout (big endian): 'SSB1', u16 tones, u16 samples, u32 size; 128 programs x 6; tones x 24; the samples.
   Same bytes in any browser (the arithmetic is stmus.js's). */
'use strict';
(function (root) {
const M = (typeof require !== 'undefined') ? require('./stmus.js') : root.StriderMus;
const { dsin, dcos, dlog2, fft } = M, PI = 3.141592653589793, LOG2_10 = 3.321928094887362;
const dlog10 = x => dlog2(x) / LOG2_10;
const roundHE = x => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };   // halves to the even number
const REGION = { SE: [0x00000, 0x24000], ST: [0x24000, 0x21000], BGM: [0x45000, 0x3B000] };
const AR_MS = [100000,100000,8100.0,6900.0,6000.0,4800.0,4000.0,3400.0,3000.0,2400.0,2000.0,1700.0,1500.0,1200.0,1000.0,860.0,760.0,600.0,500.0,430.0,380.0,300.0,250.0,220.0,190.0,150.0,130.0,110.0,95.0,76.0,63.0,55.0,47.0,38.0,31.0,27.0,24.0,19.0,15.0,13.0,12.0,9.4,7.9,6.8,6.0,4.7,3.8,3.4,3.0,2.4,2.0,1.8,1.6,1.3,1.1,0.93,0.85,0.65,0.53,0.44,0.40,0.35,0.0,0.0];
const DR_MS = [100000,100000,118200.0,101300.0,88600.0,70900.0,59100.0,50700.0,44300.0,35500.0,29600.0,25300.0,22200.0,17700.0,14800.0,12700.0,11100.0,8900.0,7400.0,6300.0,5500.0,4400.0,3700.0,3200.0,2800.0,2200.0,1800.0,1600.0,1400.0,1100.0,920.0,790.0,690.0,550.0,460.0,390.0,340.0,270.0,230.0,200.0,170.0,140.0,110.0,98.0,85.0,68.0,57.0,49.0,43.0,34.0,28.0,25.0,22.0,18.0,14.0,12.0,11.0,8.5,7.1,6.1,5.4,4.3,3.6,3.1];

/* ---------------- the VAB ---------------- */
const u16 = (d, o) => d[o] | d[o + 1] << 8, s16 = (d, o) => (u16(d, o) << 16) >> 16;
function vab(d) {
  if (d[0] !== 0x70 || d[1] !== 0x42 || d[2] !== 0x41 || d[3] !== 0x56) throw new Error('not a VAB');
  const ps = u16(d, 18), vs = u16(d, 22), mvol = d[24], progs = [];
  for (let i = 0; i < 128; i++) progs.push({ tones: d[32 + i * 16], mvol: d[33 + i * 16], mpan: d[36 + i * 16] });
  let off = 32 + 128 * 16; const tones = {}, used = []; for (let i = 0; i < 128; i++) if (progs[i].tones) used.push(i);
  for (let k = 0; k < ps; k++) {
    const rows = [];
    for (let t = 0; t < 16; t++) { const r = off + (k * 16 + t) * 32;
      rows.push({ vol: d[r + 2], pan: d[r + 3], center: d[r + 4], shift: d[r + 5], min: d[r + 6], max: d[r + 7], pbmin: d[r + 12], pbmax: d[r + 13],
        adsr1: u16(d, r + 16), adsr2: u16(d, r + 18), prog: s16(d, r + 20), vag: s16(d, r + 22) }); }
    const prog = k >= used.length ? rows[0].prog : used[k];
    tones[prog] = prog < 128 ? rows.slice(0, progs[prog].tones) : rows;
  }
  off += ps * 16 * 32;
  const vag = [null]; let p = off + 512;
  for (let i = 1; i <= vs; i++) { const n = u16(d, off + i * 2) << 3; vag.push(d.subarray(p, p + n)); p += n; }
  return { progs, tones, vag, vs, mvol };
}
const K0 = [0, 60, 115, 98, 122], K1 = [0, 0, -52, -55, -60];
function vagDecode(b) {                                // -> { s: Float64Array, loop: sample or null }
  const out = []; let s1 = 0, s2 = 0, loop = null, n = 0, looped = false;
  for (let o = 0; o + 16 <= b.length; o += 16) {
    const sh = b[o] & 15, fl = b[o + 1]; let f = b[o] >> 4;
    if (o === 0) { let any = 0; for (let i = 0; i < 16; i++) any |= b[i]; if (!any) continue; }
    if (fl & 4) loop = n;
    if (f > 4) f = 0;
    for (let i = 0; i < 28; i++) {
      let nib = (b[o + 2 + (i >> 1)] >> (4 * (i & 1))) & 15; if (nib & 8) nib -= 16;
      let s = (sh <= 12 ? (nib << 12) >> sh : 0) + ((s1 * K0[f] + s2 * K1[f] + 32) >> 6);
      if (s > 32767) s = 32767; if (s < -32768) s = -32768; s2 = s1; s1 = s; out.push(s);
    }
    n += 28;
    if (fl & 1) { looped = !!(fl & 2); break; }
  }
  return { s: Float64Array.from(out), loop: looped && loop !== null ? loop : null };
}

/* ---------------- the envelope: the PS1's rates as the Saturn chip's ---------------- */
function spuRate(rate, dec) { const sh = rate >> 2, st = dec ? 8 - (rate & 3) : 7 - (rate & 3); return [st * (1 << Math.max(0, 11 - sh)), 1 << Math.max(0, sh - 11)]; }
function dbPerSExp(rate) { const [st, cyc] = spuRate(rate, true), f = 1 - st / 32768; if (f <= 0) return 1e9; return -20 * dlog10(f) * 44100 / cyc; }
function scspDecay(dbs) {
  if (dbs <= 0.4) return 0;
  let best = 31, bd = 1e9;
  for (let r = 1; r < 32; r++) { let d = dlog2(96 / (DR_MS[2 * r] / 1000) / dbs); if (d < 0) d = -d; if (d < bd) { bd = d; best = r; } }
  return best;
}
function envelope(a1, a2) {
  const amode = a1 >> 15, ar = (a1 >> 8) & 127, dr = (a1 >> 4) & 15, sl = a1 & 15;
  const smode = a2 >> 15, sdir = (a2 >> 14) & 1, sr = (a2 >> 6) & 127, rmode = (a2 >> 5) & 1, rr = a2 & 31;
  let [st, cyc] = spuRate(ar, false);
  const ta = (amode ? 0x6000 + 4 * 0x1FFF : 0x7FFF) / st * cyc / 44.1;
  let AR = 31;
  if (ta > 0.5) { let bd = 1e9; for (let r = 1; r < 32; r++) { let d = dlog2(Math.max(AR_MS[2 * r], 0.2) / ta); if (d < 0) d = -d; if (d < bd) { bd = d; AR = r; } } }
  const level = (sl + 1) / 16;
  const DL = sl === 15 ? 0 : Math.max(0, Math.min(31, roundHE(-20 * dlog10(level) / 3)));
  const D1R = DL ? scspDecay(dbPerSExp(dr * 4)) : 0;
  let D2R, RR, t;
  if (!sdir) D2R = 0;
  else if (smode) D2R = scspDecay(dbPerSExp(sr));
  else { [st, cyc] = spuRate(sr, true); t = level * 32768 / st * cyc / 44100; D2R = scspDecay(30 / Math.max(t, 1e-4)); }
  if (rmode) RR = scspDecay(dbPerSExp(rr * 4));
  else { [st, cyc] = spuRate(rr * 4, true); t = 32768 / st * cyc / 44100; RR = scspDecay(30 / Math.max(t, 1e-4)); }
  RR = Math.max(RR, 1);
  return [(D2R << 11) | (D1R << 6) | AR, (0xF << 10) | (DL << 5) | RR];
}

/* ---------------- the samples ---------------- */
/* the power spectrum of s under a Hann window, at its own length (a chirp transform on a power of two) */
function spectrum(s) {
  const n = s.length; if (n <= 32) return new Float64Array(8).fill(1);
  const N = (() => { let p = 1; while (p < 2 * n) p <<= 1; return p; })();
  const wr = new Float64Array(n), wi = new Float64Array(n);
  for (let k = 0; k < n; k++) { const a = PI * ((k * k) % (2 * n)) / n; wr[k] = dcos(a); wi[k] = -dsin(a); }
  const ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
  for (let k = 0; k < n; k++) { const x = s[k] * (0.5 - 0.5 * dcos(2 * PI * k / (n - 1))); ar[k] = x * wr[k]; ai[k] = x * wi[k]; }
  br[0] = wr[0]; bi[0] = -wi[0];
  for (let k = 1; k < n; k++) { br[k] = br[N - k] = wr[k]; bi[k] = bi[N - k] = -wi[k]; }
  fft(ar, ai); fft(br, bi);
  for (let i = 0; i < N; i++) { const x = ar[i] * br[i] - ai[i] * bi[i], y = ar[i] * bi[i] + ai[i] * br[i]; ar[i] = x; ai[i] = -y; }
  fft(ar, ai);                                         // (the inverse, by conjugates; the scale does not matter to a ratio... but keep it)
  const m = Math.floor(n / 2) + 1, p = new Float64Array(m);
  for (let k = 0; k < m; k++) { const x = ar[k] / N, y = -ai[k] / N, re = x * wr[k] - y * wi[k], im = x * wi[k] + y * wr[k]; p[k] = re * re + im * im; }
  return p;
}
const STEPS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 8];
function lost(spec, r) { const k = Math.floor(spec.length / r); let a = 0, t = 0; for (let i = 0; i < spec.length; i++) { t += spec[i]; if (i >= k) a += spec[i]; } return a / Math.max(t, 1e-9); }
function resample(s, loop, r) {                        // -> { o: Float64Array, l2: new loop start or null, r: the real ratio }
  const n = s.length; let m, l2 = null, x0, src;
  if (loop !== null && n - loop >= 16) {
    const ln = Math.max(8, roundHE((n - loop) / r)); r = (n - loop) / ln;
    l2 = Math.ceil(loop / r); m = l2 + ln; x0 = loop - l2 * r;
    const reps = 2 + Math.floor(64 * Math.max(r, 1) / (n - loop)); src = new Float64Array(n + reps * (n - loop)); src.set(s);
    for (let k = 0; k < reps; k++) src.set(s.subarray(loop), n + k * (n - loop));
  } else { loop = null; m = Math.ceil(n / r); x0 = 0; src = new Float64Array(n + 80); src.set(s); }
  if (Math.abs(r - 1) < 1e-9) return { o: src.slice(0, m), l2, r: 1 };
  const cut = Math.min(1, 1 / r) * 0.94, half = 16 * Math.max(1, r), K = Math.floor(half) + 1, o = new Float64Array(m), L = src.length;
  const cw = dcos(PI / half), sw = dsin(PI / half), cs = dcos(PI * cut), ss = dsin(PI * cut);
  for (let j = 0; j < m; j++) {
    const x = x0 + j * r, base = Math.floor(x); let d = base - K - x;
    let wc = dcos(PI * d / half), ws = dsin(PI * d / half), sc = dcos(PI * cut * d), sn = dsin(PI * cut * d), acc = 0;   // turned a step at a time from here
    for (let k = -K; k <= K; k++, d += 1) {
      const idx = base + k;
      if (idx >= 0 && idx < L && d > -half && d < half) { const a = PI * cut * d, h = cut * (a === 0 ? 1 : sn / a) * (0.5 + 0.5 * wc); acc += h * src[idx]; }
      let t = wc * cw - ws * sw; ws = ws * cw + wc * sw; wc = t; t = sc * cs - sn * ss; sn = sn * cs + sc * ss; sc = t;
    }
    o[j] = acc;
  }
  return { o, l2, r };
}

/* a bank: d = the VAB file, kind = 'SE' (COMMON), 'ST' (STn) or 'BGM' (BGMn, BGM_STnR) -> Uint8Array */
function convert(d, kind) {
  const v = vab(d), [base, room] = REGION[kind], tones = [], progs = [];
  for (let p = 0; p < 128; p++) {
    const ts = (v.progs[p].tones ? v.tones[p] || [] : []).filter(T => T.vag > 0 && T.vag <= v.vs);
    progs.push([tones.length, ts.length, Math.floor(v.progs[p].mvol * v.mvol / 127), v.progs[p].mpan]);
    for (const T of ts) tones.push(T);
  }
  const head = (12 + 128 * 6 + tones.length * 24 + 3) & ~3;
  const used = [...new Set(tones.map(T => T.vag))].sort((a, b) => a - b), dec = {}, spec = {}, choice = {};
  for (const i of used) {
    const { s, loop } = vagDecode(v.vag[i]); dec[i] = { s, loop }; const sp = spec[i] = spectrum(s);
    let c = 0;
    while (c + 1 < STEPS.length && lost(sp, STEPS[c + 1]) < 0.00003) c++;
    while (s.length / STEPS[c] > 65000) c++;
    choice[i] = c;
  }
  const size = () => { let t = 0; for (const i of used) t += Math.ceil(dec[i].s.length / STEPS[choice[i]]) + 6; return t; };
  while (head + size() > room) {
    let bi = -1, bl = 0;
    for (const i of used) if (choice[i] + 1 < STEPS.length) { const l = lost(spec[i], STEPS[choice[i] + 1]); if (bi < 0 || l < bl) { bi = i; bl = l; } }
    if (bi < 0) throw new Error('a sound bank does not fit');
    choice[bi]++;
  }
  const pcm = [], info = {};
  for (const i of used) {
    const { o, l2, r } = resample(dec[i].s, dec[i].loop, STEPS[choice[i]]);
    let peak = 1; for (let k = 0; k < o.length; k++) { const a = o[k] < 0 ? -o[k] : o[k]; if (a > peak) peak = a; }
    const g = Math.min(127 / peak * 256, 8 * 256) / 256;                                   // at most +18 dB
    const gainTl = Math.max(0, roundHE(20 * dlog10(g * 256) / 0.375)), addr = base + head + pcm.length, n = o.length;
    for (let k = 0; k < n; k++) { let q = roundHE(o[k] * g); if (q > 127) q = 127; if (q < -127) q = -127; pcm.push(q & 255); }
    for (let k = 0; k < (n & 1 ? 5 : 6); k++) pcm.push(0);
    if (pcm.length & 1) pcm.push(0);
    info[i] = { addr, l2, n, r, gainTl };
  }
  const total = (head + pcm.length + 3) & ~3; if (total > room) throw new Error('a sound bank does not fit');
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  out.set([0x53, 0x53, 0x42, 0x31]); dv.setUint16(4, tones.length); dv.setUint16(6, used.length); dv.setUint32(8, head + pcm.length);
  let p = 12; for (const [f, n, mv, mp] of progs) { dv.setUint16(p, f); out[p + 2] = n; out[p + 3] = mv; out[p + 4] = mp; p += 6; }
  for (const T of tones) {
    const I = info[T.vag], [r08, r0a] = envelope(T.adsr1, T.adsr2), adj = roundHE(-384 * dlog2(I.r) + T.shift * 32 / 128);   // 1/32 semitone
    out[p] = T.min; out[p + 1] = T.max; out[p + 2] = T.vol; out[p + 3] = T.pan; out[p + 4] = T.center; out[p + 5] = T.pbmin; out[p + 6] = T.pbmax; out[p + 7] = I.l2 !== null ? 1 : 0;
    dv.setInt16(p + 8, adj); dv.setUint16(p + 10, r08); dv.setUint16(p + 12, r0a); out[p + 14] = Math.min(I.gainTl, 255); out[p + 15] = 0;
    dv.setUint32(p + 16, I.addr); dv.setUint16(p + 20, I.l2 || 0); dv.setUint16(p + 22, I.n); p += 24;
  }
  out.set(pcm, head);
  return out;
}
/* which bank a VAB of the disc is: path -> [kind, name on the Saturn disc] */
function bankName(path) {
  const n = path.replace(/^.*\//, '').replace(/\.VAB$/, '');
  if (n === 'COMMON') return ['SE', 'COMMON.SSB'];
  if (n.indexOf('BGM_ST') === 0) return ['BGM', 'BGMR' + n[6] + '.SSB'];
  if (n.indexOf('BGM') === 0) return ['BGM', n + '.SSB'];
  return ['ST', n + '.SSB'];
}
const api = { convert, bankName, vab, vagDecode };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StriderBank = api;
})(typeof self !== 'undefined' ? self : this);
