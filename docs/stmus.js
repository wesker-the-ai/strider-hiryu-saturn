/* Strider Hiryu for Saturn - patcher. The levels' music for the Saturn's own driver (src/runtime/capm.h), built from
   the X68000 game or from the arcade board's sound program: MUSn.BIN, one for each music file of the PS1 game.
   The Saturn plays the song's own notes (the driver is Capcom's, in C) with sampled instruments made here: for each
   instrument, pitch zone and sounding operator of the FM chip, a short recording of its colour with the level held
   still (stfm.js plays it), its attack and a loop of whole cycles; the level is worked out by the console as the
   song plays. The method and its numbers are those of patcher/tools/mkmus.py, which this replaces (CLAUDE_X68.md).
   Same bytes in any browser: sums, products, divisions and square roots of doubles are exact by the standard, and
   sines, logarithms and powers are worked out here. */
'use strict';
(function (root) {
const F = (typeof require !== 'undefined') ? require('./stfm.js') : root.StriderFM;

/* ---------------- arithmetic of our own ---------------- */
const PI = 3.141592653589793, LN2 = 0.6931471805599453;
function dsin(x) {
  const k = Math.floor(x / (2 * PI) + 0.5); x -= k * 2 * PI;
  let s = 1; if (x < 0) { x = -x; s = -1; }
  if (x > PI / 2) x = PI - x;
  const x2 = x * x; let term = x, sum = x;
  for (let n = 1; n <= 12; n++) { term = -term * x2 / ((2 * n) * (2 * n + 1)); sum += term; }
  return s * sum;
}
const dcos = x => dsin(x + PI / 2);
function dlog2(x) {                                   // x > 0
  let e = 0; while (x >= 2) { x /= 2; e++; } while (x < 1) { x *= 2; e--; }
  const y = (x - 1) / (x + 1), y2 = y * y; let term = y, sum = y;
  for (let n = 1; n <= 30; n++) { term *= y2; sum += term / (2 * n + 1); }
  return e + 2 * sum / LN2;
}
function dexp2(y) {                                   // 2^y
  const e = Math.floor(y), f = (y - e) * LN2; let term = 1, sum = 1;
  for (let n = 1; n <= 22; n++) { term = term * f / n; sum += term; }
  let r = sum; if (e >= 0) for (let i = 0; i < e; i++) r *= 2; else for (let i = 0; i < -e; i++) r /= 2;
  return r;
}
const LOG2_10 = 3.321928094887362;
const dlog10 = x => dlog2(x) / LOG2_10;
const LIN = new Float64Array(1024); for (let a = 0; a < 1024; a++) LIN[a] = dexp2(-a * 0.09375 / 20 * LOG2_10);   // the chip's level, in 3/32 dB
const rnd = x => Math.floor(x + 0.5);

/* Fourier transform, in place, n a power of two (re, im: Float64Array) */
const twid = {};
function fft(re, im) {
  const n = re.length; let t = twid[n];
  if (!t) { t = twid[n] = { c: new Float64Array(n / 2), s: new Float64Array(n / 2) }; for (let i = 0; i < n / 2; i++) { t.c[i] = dcos(2 * PI * i / n); t.s[i] = -dsin(2 * PI * i / n); } }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { const a = re[i]; re[i] = re[j]; re[j] = a; const b = im[i]; im[i] = im[j]; im[j] = b; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, st = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) {
      const c = t.c[k * st], s = t.s[k * st], a = i + k, b = a + h;
      const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
const pow2 = n => { let p = 1; while (p < n) p <<= 1; return p; };
/* the power spectrum of x[a..b) under a window, zero-padded: -> { p: Float64Array(N/2+1), hz: frequency of a bin } */
function power(x, a, b, rate, half) {
  const n = b - a, N = pow2(n), re = new Float64Array(N), im = new Float64Array(N);
  if (half) for (let i = 0; i < n; i++) re[i] = x[a + i] * (0.5 + 0.5 * dcos(PI * (i + 0.5) / n));           // the falling half of a Hann window (an attack)
  else for (let i = 0; i < n; i++) re[i] = x[a + i] * (0.5 - 0.5 * dcos(2 * PI * i / (n - 1)));
  fft(re, im);
  const p = new Float64Array(N / 2 + 1); for (let i = 0; i <= N / 2; i++) p[i] = re[i] * re[i] + im[i] * im[i];
  return { p, hz: rate / N };
}

/* a windowed sinc: x resampled to n points, out[j] = x at j / ratio. 16 lobes each side, Blackman, 256 positions */
const TAPS = 16, PH = 256, kernels = {};
function kernel(cut) {
  if (kernels[cut]) return kernels[cut];
  const c = cut / 1024, half = Math.ceil(TAPS / c), W = 2 * half + 1, k = new Float64Array(PH * W);
  for (let p = 0; p < PH; p++) {
    let sum = 0;
    for (let i = -half; i <= half; i++) {
      const t = i - p / PH, a = t * c * PI, w = t / (half + 1);
      const sinc = a === 0 ? 1 : dsin(a) / a, win = w <= -1 || w >= 1 ? 0 : 0.42 + 0.5 * dcos(PI * w) + 0.08 * dcos(2 * PI * w);
      const v = sinc * win * c; k[p * W + i + half] = v; sum += v;
    }
    for (let i = 0; i < W; i++) k[p * W + i] /= sum;
  }
  return (kernels[cut] = { k, half });
}
function resample(x, n, ratio) {
  const cut = ratio >= 1 ? 1024 : Math.max(64, Math.floor(1024 * ratio * 0.98)), { k, half } = kernel(cut), W = 2 * half + 1, out = new Float64Array(n), L = x.length;
  for (let j = 0; j < n; j++) {
    const pos = j / ratio; let whole = Math.floor(pos), p = Math.floor((pos - whole) * PH + 0.5);
    if (p >= PH) { p = 0; whole++; }
    const base = p * W; let acc = 0, i0 = whole - half, i1 = whole + half;
    if (i0 < 0) i0 = 0; if (i1 >= L) i1 = L - 1;
    for (let q = i0; q <= i1; q++) acc += x[q] * k[base + q - whole + half];
    out[j] = acc;
  }
  return out;
}

/* ---------------- 1. the song's notes, and a recording of every instrument it uses ---------------- */
const CARR = [[24], [24], [24], [24], [16, 24], [16, 8, 24], [16, 8, 24], [0, 16, 8, 24]];   // the operators that sound, by algorithm
const attOf = (chip, op) => { const ch = op & 7; let a = chip.envAtt[op] + chip.cTotalLevel[op];
  if (chip.reg[0xa0 + op] & 0x80) { const ams = chip.reg[0x38 + ch] & 3; if (ams) a += chip.lfoAm << (ams - 1); } return Math.min(a, 0x3ff); };
function scan(x, V, song, seconds) {
  const ZONE = 8, RATE = V.clock / 64;
  let now = 0, drv = null, inEvent = false; const ev = [];
  const log = { write(r, v) {
    if (!drv) return;
    if (r === 0x08) { const ch = v & 7, t = drv.t[ch];
      if (v >> 3) { if (drv.playing) ev.push({ k: 'on', t: now, ch, instr: t.instr, level: t.level, note: t.note }); }
      else ev.push({ k: 'off', t: now, ch }); }
    else if (r >= 0x30 && r < 0x38) { const ch = r & 7, t = drv.t[ch]; ev.push({ k: 'pitch', t: now, ch, note: t.note, instr: t.instr, level: t.level }); }
  } };
  const d0 = new F.Driver(x.snd, log, V); drv = d0;
  d0.start(x.songs[song]);
  const total = Math.floor(seconds * RATE), STEP = Math.round(RATE / 500);
  let acc = 0;
  while (now < total && !d0.ended) { d0.step(); acc += V.tick[0]; const n = Math.floor(acc / V.tick[1]); acc -= n * V.tick[1]; now += n; }
  const keys = new Map();
  for (const e of ev) if (e.k === 'on' || e.k === 'pitch') { const z = Math.round(e.note / ZONE) * ZONE; e.zone = z; keys.set(e.instr + ',' + e.level + ',' + z, { instr: e.instr, level: e.level, zone: z }); }
  const snd2 = new Uint8Array(x.snd.length + 8); snd2.set(x.snd); const SCR = x.snd.length;
  const HOLD = Math.floor(1.6 * RATE), REL = Math.floor(0.8 * RATE), samples = [];
  for (const [, k] of keys) {
    const ins = V.instr + k.instr * 40, alg = x.snd[ins + 5] & 7, branches = [];
    for (const car of CARR[alg]) {
      /* twice: as the instrument is (its level curve: how long it lasts, whether it holds), and with the sounding
         operator at a level that does not move (the colour alone) */
      let ia = null, raw = null, flatAtt = 0, period = 0;
      for (const flat of [0, 1]) {
        const chip = new F.YM2151(), d = new F.Driver(snd2, chip, V), t = d.t[0];
        snd2[SCR] = k.instr; t.pos = SCR; d.command(0, 12);
        chip.write(0x19, 0x80); chip.write(0x19, 0x00);
        t.level = k.level; t.volume = 0; t.note = k.zone; t.noteFrac = 0;
        d.levels(0, ins);
        for (const other of CARR[alg]) if (other !== car) chip.write(0x60 + other, 0x7f);
        if (flat) { chip.write(0x80 + car, chip.reg[0x80 + car] | 31); chip.write(0xa0 + car, 0); chip.write(0xc0 + car, chip.reg[0xc0 + car] & 0xc0); chip.write(0xe0 + car, 15); }
        chip.write(0x28, snd2[V.kc + k.zone]); chip.write(0x30, 0);
        chip.write(0x08, 0 | x.snd[ins + 7]);
        const out = new Int16Array(2), a = []; const len = flat ? HOLD : HOLD + REL;
        if (flat) raw = new Float64Array(HOLD);
        for (let i = 0; i < len; i++) { if (i === HOLD && !flat) chip.write(0x08, 0); chip.sample(out, 0); if (flat) raw[i] = out[0]; if (i % STEP === STEP - 1) a.push(attOf(chip, car)); }
        if (!flat) ia = a; else { flatAtt = a[a.length >> 1]; period = 2097152 / chip.phaseStepOf(0, car, 0); }
      }
      branches.push({ op: car, raw, att: ia, flat: flatAtt, period });
    }
    samples.push({ instr: k.instr, level: k.level, zone: k.zone, branches });
  }
  return { rate: RATE, hold: HOLD, step: STEP, events: ev, samples };
}

/* ---------------- 2. the samples of a song ---------------- */
const ATT = 0.12, LOOP = 0.08, KEEP = 0.99, KEEPHIT = 0.97, SHOT = 0.4, ROOM = 0x3B000;
const FLOOR = dexp2(-0x3ff * 0.45 * 0.09375 / 20 * LOG2_10);
function aw(f) {                                       // how loud the ear takes a frequency (A weighting, as power)
  const f2 = f * f, v = (148693636 * f2 * f2) / ((f2 + 424.36) * Math.sqrt((f2 + 11599.29) * (f2 + 544496.41)) * (f2 + 148693636) + 1e-9);
  return v * v;
}
const RATES = [8000, 11025, 16000, 22050, 32000];
function bankOf(S) {
  const RATE = S.rate, HOLD = S.hold, STEP = S.step, out = [];
  const LEN = {}, last = {};                           // how long each instrument's notes are held, by zone
  for (const e of S.events) {
    if ((e.k === 'on' || e.k === 'off') && last[e.ch]) { const l = last[e.ch]; delete last[e.ch]; (LEN[l.key] || (LEN[l.key] = [])).push((e.t - l.t) / RATE); }
    if (e.k === 'on') last[e.ch] = { t: e.t, key: e.instr + ',' + e.zone };
  }
  for (const m of S.samples) for (const br of m.branches) {
    const held = br.raw, na = br.att.length;
    /* the real instrument's level at sample i: straight lines between the points taken every STEP samples */
    const gi = i => { const u = (i - (STEP - 1)) / STEP; if (u <= 0) return LIN[br.att[0]]; if (u >= na - 1) return LIN[br.att[na - 1]]; const k = Math.floor(u), f = u - k; return LIN[br.att[k]] * (1 - f) + LIN[br.att[k + 1]] * f; };
    let lastLoud = -1; for (let i = HOLD - 1; i >= 0; i--) if (gi(i) > FLOOR) { lastLoud = i; break; }
    if (lastLoud < 0) continue;
    const sustained = gi(Math.floor(1.5 * RATE)) > FLOOR;
    let n = sustained ? Math.floor((ATT + 1.6 * LOOP) * RATE) : Math.min(lastLoud, Math.floor(SHOT * RATE));
    if (n > HOLD) n = HOLD;
    const fl = LIN[br.flat], seg = new Float64Array(n); for (let i = 0; i < n; i++) seg[i] = held[i] / fl;
    if (sustained) {
      /* an instrument whose colour goes on changing after the attack (a slow operator): the loop is taken where
         the song's notes of this instrument spend their time, not always from the 80 ms after the attack */
      const W = Math.floor(0.08 * RATE), NB = 18, edges = []; for (let i = 0; i <= NB; i++) edges.push(100 * dexp2(dlog2(RATE / 2 / 100) * i / NB));
      const colour = t => { const a = Math.floor(t * RATE), sp = power(held, a, a + W, RATE), v = new Float64Array(NB); let tot = 0;
        for (let i = 0; i < sp.p.length; i++) { const f = i * sp.hz; for (let b = 0; b < NB; b++) if (f >= edges[b] && f < edges[b + 1]) { v[b] += sp.p[i]; break; } }
        for (let b = 0; b < NB; b++) tot += v[b]; for (let b = 0; b < NB; b++) v[b] /= tot + 1e-9; return v; };
      const apart = (u, v) => { let s = 0, c = 0; for (let b = 0; b < NB; b++) if (u[b] > 1e-4 || v[b] > 1e-4) { let d = 10 * dlog10((u[b] + 1e-6) / (v[b] + 1e-6)); if (d < 0) d = -d; s += d; c++; } return c ? s / c : 0; };
      const ds = (LEN[m.instr + ',' + m.zone] || []).filter(d => d > ATT + 0.1).map(d => d - ATT).sort((a, b) => a - b);
      if (ds.length) {
        let tot = 0; for (const d of ds) tot += d;
        let acc = 0, tm = 0;                              // the time into the note under which half of the sounding time lies
        for (let k = 0; k < ds.length; k++) { const rest = ds.length - k, prev = k ? ds[k - 1] : 0; if (acc + (ds[k] - prev) * rest >= tot / 2) { tm = prev + (tot / 2 - acc) / rest; break; } acc += (ds[k] - prev) * rest; }
        tm = Math.min(ATT + tm, HOLD / RATE - 0.3);
        if (tm > ATT + 0.1 && apart(colour(ATT), colour(tm)) > 8.0) {
          const per = br.period, a0 = Math.floor(ATT * RATE) - Math.floor(0.012 * RATE), xf = Math.floor(0.004 * RATE), shift = rnd(rnd((tm - ATT) * RATE / per) * per);
          for (let i = 0; i < xf; i++) { const w = i / (xf - 1); seg[a0 + i] = seg[a0 + i] * (1 - w) + held[a0 + shift + i] / fl * w; }
          for (let i = a0 + xf; i < n; i++) seg[i] = held[i + shift] / fl;
        }
      }
    }
    /* the rate: what keeps 99 % of the energy, and 97 % of what the ear takes of the first 16 ms */
    let sp = power(seg, 0, n, RATE), tot = 0, cum = 0, fmax = RATE / 2;
    for (let i = 0; i < sp.p.length; i++) tot += sp.p[i];
    for (let i = 0; i < sp.p.length; i++) { cum += sp.p[i]; if (cum >= KEEP * tot) { fmax = i * sp.hz; break; } }
    const hn = Math.min(n, Math.floor(0.016 * RATE)); sp = power(seg, 0, hn, RATE, true); tot = 0; cum = 0;
    for (let i = 0; i < sp.p.length; i++) { sp.p[i] *= aw(i * sp.hz); tot += sp.p[i]; }
    for (let i = 0; i < sp.p.length; i++) { cum += sp.p[i]; if (cum >= KEEPHIT * tot) { if (i * sp.hz > fmax) fmax = i * sp.hz; break; } }
    let sr = 32000; for (const r of RATES) if (r / 2 * 0.9 >= fmax) { sr = r; break; }
    let st0 = resample(seg, Math.floor(n * sr / RATE), sr / RATE);
    /* the Saturn joins the stored points with straight lines, which dulls the top of the band: lift it first (6 dB at most) */
    { const L0 = st0.length, N = pow2(L0 + 64), re = new Float64Array(N), im = new Float64Array(N); re.set(st0); fft(re, im);
      for (let i = 0; i <= N / 2; i++) { const xx = PI * i / N; let g = 1; if (i) { const sc = dsin(xx) / xx; g = 1 / (sc * sc); if (g > 2) g = 2; }
        re[i] *= g; im[i] *= g; if (i && i < N / 2) { re[N - i] *= g; im[N - i] *= g; } }
      for (let i = 0; i < N; i++) im[i] = -im[i]; fft(re, im); st0 = new Float64Array(L0); for (let i = 0; i < L0; i++) st0[i] = re[i] / N; }
    let lp = null, st = st0, sre = sr;
    if (sustained) {
      const P = br.period * sr / RATE, X = Math.max(8, Math.floor(0.004 * sr)); let best = null;
      const k0 = Math.max(1, Math.ceil(0.7 * LOOP * sr / P)), k1 = Math.max(1, Math.floor(1.5 * LOOP * sr / P));
      for (let k = k0; k <= k1; k++) {
        const Lf = k * P, Li = rnd(Lf), n2 = rnd(st0.length * Li / Lf);
        if (Li < 16 || Li + X + 4 > n2) continue;
        const c = resample(st0, n2, n2 / st0.length), le = Math.min(n2 - 4, Math.floor(ATT * sr) + Li);
        let e = 0, d = 0; for (let i = 0; i < X; i++) { const a = c[le - Li - X + i] - c[le - X + i]; e += a * a; d += c[le - X + i] * c[le - X + i]; }
        e /= d + 1e-9;
        if (!best || e < best.e) best = { e, c, le, Li, sre: sr * n2 / st0.length };
      }
      if (best) {
        const { c, le, Li } = best; st = c.slice(0, le); sre = best.sre;
        for (let i = 0; i < X; i++) { const w = i / (X - 1); st[le - X + i] = st[le - X + i] * (1 - w) + st[le - Li - X + i] * w; }
        lp = le - Li;
      }
    }
    let peak = 1; for (let i = 0; i < st.length; i++) { const a = st[i] < 0 ? -st[i] : st[i]; if (a > peak) peak = a; }
    const b = new Uint8Array(st.length); for (let i = 0; i < st.length; i++) b[i] = rnd(st[i] / peak * 127) & 255;
    out.push({ instr: m.instr, level: m.level, zone: m.zone, op: br.op, b, lp, sre, peak });
  }
  return out;
}

/* ---------------- 3. the file ----------------
   src: S.x68Open(...) or S.arcadeOpen(...) (stsrc.js); V: F.X68 or F.ARCADE; file: 1..5 (the PS1's BGM_STn); gain:
   1.35 gives the PS1 music's loudness at the game's volume. -> { bytes: Uint8Array, log: [text] } */
const SEQS = { 1: [null, 0, 1, 2, 3, 4, 5, 17], 2: [null, 6, 7, 8, 9, 16], 3: [null, 10, 11, 12, 13, 22], 4: [null, 24, 25, 26], 5: [null, 27, 28, 29] };
const crcT = new Int32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[i] = c; }
const crc = b => { let c = -1; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function build(src, V, file, gain, progress) {
  /* song 35 (TIME OVER, when 20 seconds are left) is sequence 0 of every one of the PS1's music files */
  const seqs = [35].concat(SEQS[file].slice(1)), codes = seqs.slice(1).concat([35]);
  const rows = {}, pool = new Map(), pcm = [], log = []; let pcmLen = 0;
  codes.forEach((code, ci) => {
    if (progress) progress(ci / codes.length);
    const bank = bankOf(scan(src, V, code, code === 35 ? 30 : 150)), ent = []; let size = 0;
    for (const s of bank) {
      const end = s.b.length; if (end > 65535) throw new Error('sample too long');
      let tl = rnd((20 / 0.375) * dlog10(256 * 127 / (s.peak * gain))); if (tl < 0) tl = 0; if (tl > 255) tl = 255;
      const pb = rnd(768 * dlog2(s.sre / 44100)) & 0xFFFF;
      const key = s.instr + ',' + s.level + ',' + s.zone + ',' + s.op + ',' + end + ',' + crc(s.b);      // the songs of a file share their samples
      if (!pool.has(key)) { pool.set(key, pcmLen); pcm.push(s.b); pcmLen += (end + 3) & ~3; }
      const o = pool.get(key), l = s.lp || 0;
      ent.push(s.instr, s.level, s.zone, s.op, o >>> 24, (o >> 16) & 255, (o >> 8) & 255, o & 255, l >> 8, l & 255, end >> 8, end & 255, pb >> 8, pb & 255, tl, s.lp !== null ? 1 : 0);
      size += (end + 3) & ~3;
    }
    if (size > ROOM) throw new Error('song ' + code + ': ' + size + ' bytes of samples, the sound RAM has room for ' + ROOM);
    if (bank.length > 96) throw new Error('song ' + code + ': ' + bank.length + ' samples, the driver keeps 96');
    rows[code] = { addr: src.songs[code], n: bank.length, ent, size }; log.push('song ' + code + ': ' + bank.length + ' samples, ' + (size >> 10) + ' KB');
  });
  const head = 44 + 36 * 12; let entLen = 0; for (const c of codes) entLen += rows[c].ent.length;
  const sndoff = head + entLen, metaSize = (sndoff + src.snd.length + 3) & ~3, out = new Uint8Array(metaSize + pcmLen), dv = new DataView(out.buffer);
  out.set([0x53, 0x4D, 0x55, 0x31]); dv.setUint32(4, metaSize); dv.setUint32(8, pcmLen);
  dv.setUint32(12, rnd(V.tick[0] / V.tick[1] * 65536)); dv.setUint32(16, rnd(V.tick[0] / V.tick[1] / (V.clock / 64) * 1e9));
  dv.setUint16(20, V.tab0); dv.setUint16(22, V.prod); dv.setUint16(24, V.kc); dv.setUint16(26, V.instr); dv.setUint16(28, V.master);
  out[30] = V.tempoShift; out[31] = V.octMask; dv.setUint32(32, sndoff);
  for (let i = 0; i < 8; i++) out[36 + i] = i < seqs.length && seqs[i] !== null ? seqs[i] : 0xFF;
  let doff = head;
  for (let code = 0; code < 36; code++) if (rows[code]) { const r = rows[code]; dv.setUint16(44 + code * 12, r.addr); dv.setUint16(46 + code * 12, r.n); dv.setUint32(48 + code * 12, doff); dv.setUint32(52 + code * 12, r.size); doff += r.ent.length; }
  let p = head; for (let code = 0; code < 36; code++) if (rows[code]) { out.set(rows[code].ent, p); p += rows[code].ent.length; }
  out.set(src.snd, sndoff);
  p = metaSize; for (const b of pcm) { out.set(b, p); p += (b.length + 3) & ~3; }
  log.push('MUS' + file + '.BIN: ' + metaSize + ' bytes before the samples, ' + pcmLen + ' of samples');
  return { bytes: out, log };
}

const api = { build, scan, bankOf, dsin, dcos, dlog2, dexp2, fft, resample };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StriderMus = api;
})(typeof self !== 'undefined' ? self : this);
