/* Strider for the Sega Saturn: the patcher's music player.
   1. The Yamaha YM2151 (OPM). The algorithm is ymfm's (https://github.com/aaronsgiles/ymfm, BSD 3-Clause,
      Copyright (c) 2021 Aaron Giles; see stfm_tables.js for the notice), rewritten here for this one chip.
   2. Capcom's sound driver, as it is in the X68000 game (a 68000 port of the arcade's Z80 driver), read from the
      game's program: it turns a song's sequences into writes to the chip, one step every timer period.
   Integer arithmetic only: the same samples on every machine. Runs in the browser and in Node. */
(function (root) {
'use strict';
const T = (typeof module !== 'undefined' && module.exports) ? require('./stfm_tables.js') : root.StriderFMTables;

/* =============================== YM2151 =============================== */
const EG_ATTACK = 1, EG_DECAY = 2, EG_SUSTAIN = 3, EG_RELEASE = 4, EG_QUIET = 0x380;
const DT2_DELTA = [0, 384, 500, 608];              // (600*64+50)/100, (781*64+50)/100, (950*64+50)/100
const ALG = [                                       // op2in | op3in<<1 | op4in<<4 | op1out<<7 | op2out<<8 | op3out<<9
  1 | 2 << 1 | 3 << 4, 0 | 5 << 1 | 3 << 4, 0 | 2 << 1 | 6 << 4, 1 | 0 << 1 | 7 << 4,
  1 | 0 << 1 | 3 << 4 | 1 << 8, 1 | 1 << 1 | 1 << 4 | 1 << 8 | 1 << 9, 1 | 0 << 1 | 0 << 4 | 1 << 8 | 1 << 9, 1 << 7 | 1 << 8 | 1 << 9];

function YM2151() {
  this.reg = new Uint8Array(256);
  this.wave = new Uint16Array(1024);
  for (let i = 0; i < 1024; i++) { let x = i; if (x & 0x100) x = ~x; this.wave[i] = T.sin[x & 0xff] | (i >> 9 & 1) << 15; }
  this.lfoWave = [new Int16Array(256), new Int16Array(256), new Int16Array(256), new Int16Array(256)];
  for (let i = 0; i < 256; i++) {
    let am = i ^ 0xff, pm = i;
    this.lfoWave[0][i] = am | pm << 8;
    am = i & 0x80 ? 0 : 0xff; pm = am ^ 0x80;
    this.lfoWave[1][i] = am | pm << 8;
    am = (i & 0x80 ? i << 1 : (i ^ 0xff) << 1) & 0xff; pm = (i & 0x40 ? am : ~am) & 0xff;
    this.lfoWave[2][i] = am | pm << 8;
  }
  // per operator (32): index = the register offset, as in the chip
  this.phase = new Uint32Array(32); this.envAtt = new Uint16Array(32); this.envState = new Uint8Array(32);
  this.keyState = new Uint8Array(32); this.keyLive = new Uint8Array(32);
  this.cBlockFreq = new Uint16Array(32); this.cDetune = new Int32Array(32); this.cMultiple = new Uint8Array(32);
  this.cPhaseStep = new Int32Array(32); this.cTotalLevel = new Uint16Array(32); this.cSustain = new Uint16Array(32);
  this.cRate = new Uint8Array(32 * 5);
  this.fb0 = new Int32Array(8); this.fb1 = new Int32Array(8); this.fbIn = new Int32Array(8);
  this.opout = new Int32Array(8);
  this.reset();
}
YM2151.prototype.reset = function () {
  this.reg.fill(0); for (let i = 0x20; i < 0x28; i++) this.reg[i] = 0xc0;
  this.phase.fill(0); this.envAtt.fill(0x3ff); this.envState.fill(EG_RELEASE); this.keyState.fill(0); this.keyLive.fill(0);
  this.fb0.fill(0); this.fb1.fill(0); this.fbIn.fill(0);
  this.envCounter = 0; this.lfoCounter = 0; this.noiseLfsr = 1; this.noiseCounter = 0; this.noiseState = 0; this.lfoAm = 0;
  this.modified = true; this.prepareCount = 0; this.active = 0xff;
};
YM2151.prototype.write = function (r, v) {
  r &= 255; v &= 255;
  if (r === 0x14) return;                             // timers: the driver here is stepped from outside
  this.modified = true;
  if (r === 0x01 && (v & 2)) this.lfoCounter = 0;       // the vibrato generator restarts at once (the driver sets and clears the bit in a row)
  if (r === 0x19) this.reg[0x19 + (v >> 7)] = v; else if (r !== 0x1a) this.reg[r] = v;
  if (r === 0x08) {
    const ch = v & 7, mask = v >> 3 & 15;             // operators in the order of the chip: +0, +16, +8, +24
    this.keyLive[ch] = mask & 1; this.keyLive[ch + 16] = mask >> 1 & 1; this.keyLive[ch + 8] = mask >> 2 & 1; this.keyLive[ch + 24] = mask >> 3 & 1;
  }
};
function keyCodeToPhaseStep(blockFreq, delta) {
  let block = blockFreq >> 10 & 7;
  const adjusted = (blockFreq >> 6 & 15) - (blockFreq >> 8 & 3);
  let eff = (adjusted << 6 | blockFreq & 63) + delta;
  if (eff < 0 || eff >= 768) {
    if (eff < 0) { eff += 768; if (block-- === 0) return T.phaseStep[0] >>> 7; }
    else { eff -= 768; if (eff >= 768) { block++; eff -= 768; } if (block++ >= 7) return T.phaseStep[767]; }
  }
  return T.phaseStep[eff] >>> (block ^ 7);
}
YM2151.prototype.phaseStepOf = function (ch, op, lfoRawPm) {
  let delta = DT2_DELTA[this.reg[0xc0 + op] >> 6];
  const pms = this.reg[0x38 + ch] >> 4 & 7;
  if (pms !== 0) delta += pms < 6 ? lfoRawPm >> (6 - pms) : lfoRawPm << (pms - 5);
  const step = keyCodeToPhaseStep(this.cBlockFreq[op], delta) + this.cDetune[op];
  return Math.imul(step, this.cMultiple[op]) >>> 1;
};
YM2151.prototype.prepare = function () {
  const reg = this.reg; let active = 0;
  for (let op = 0; op < 32; op++) {
    const ch = op & 7;
    const bf = this.cBlockFreq[op] = (reg[0x28 + ch] & 0x7f) << 6 | reg[0x30 + ch] >> 2;
    const keycode = bf >> 8 & 31;
    const dt = reg[0x40 + op] >> 4 & 7, d = T.detune[keycode * 4 + (dt & 3)];
    this.cDetune[op] = dt & 4 ? -d : d;
    const mul = reg[0x40 + op] & 15; this.cMultiple[op] = mul ? mul * 2 : 1;
    this.cPhaseStep[op] = (reg[0x1a] & 0x7f) === 0 || (reg[0x38 + ch] >> 4 & 7) === 0 ? this.phaseStepOf(ch, op, 0) : -1;
    this.cTotalLevel[op] = (reg[0x60 + op] & 0x7f) << 3;
    let sl = reg[0xe0 + op] >> 4; sl |= (sl + 1) & 0x10; this.cSustain[op] = sl << 5;
    const ksr = keycode >> ((reg[0x80 + op] >> 6) ^ 3);
    const eff = (raw) => raw === 0 ? 0 : Math.min(raw + ksr, 63);
    this.cRate[op * 5 + EG_ATTACK] = eff((reg[0x80 + op] & 31) * 2);
    this.cRate[op * 5 + EG_DECAY] = eff((reg[0xa0 + op] & 31) * 2);
    this.cRate[op * 5 + EG_SUSTAIN] = eff((reg[0xc0 + op] & 31) * 2);
    this.cRate[op * 5 + EG_RELEASE] = eff((reg[0xe0 + op] & 15) * 4 + 2);
    // key state
    const k = this.keyLive[op];
    if (k !== this.keyState[op]) {
      this.keyState[op] = k;
      if (k) { if (this.envState[op] !== EG_ATTACK) { this.envState[op] = EG_ATTACK; this.phase[op] = 0; if (this.cRate[op * 5 + EG_ATTACK] >= 62) this.envAtt[op] = 0; } }
      else if (this.envState[op] < EG_RELEASE) this.envState[op] = EG_RELEASE;
    }
    if (this.envState[op] !== EG_RELEASE || this.envAtt[op] < EG_QUIET) active |= 1 << ch;
  }
  this.active = active;
};
YM2151.prototype.opVolume = function (op, phase, amOffset) {
  const env = this.envAtt[op];
  if (env > EG_QUIET) return 0;
  const s = this.wave[phase & 0x3ff];
  let att = env + this.cTotalLevel[op]; if (this.reg[0xa0 + op] & 0x80) att += amOffset; if (att > 0x3ff) att = 0x3ff;
  const x = (s & 0x7fff) + (att << 2), r = T.power[x & 0xff] >> (x >> 8);
  return s & 0x8000 ? -r : r;
};
const clamp16 = v => v < -32768 ? -32768 : v > 32767 ? 32767 : v;
function roundtripFp(v) {                             // what the chip's floating point DAC keeps
  if (v < -32768) return -32768; if (v > 32767) return 32767;
  const scan = v ^ (v >> 31);
  let exponent = 7 - Math.clz32((scan << 17) | 0);
  if (exponent < 1) exponent = 1;
  return v & ~((1 << (exponent - 1)) - 1);
}
/* One output sample (the chip's clock divided by 64) into out[at], out[at+1] (left, right). */
YM2151.prototype.sample = function (out, at) {
  const reg = this.reg;
  if (this.modified || this.prepareCount++ >= 4096) { this.prepare(); this.modified = false; this.prepareCount = 0; }
  this.envCounter = (this.envCounter + 1) >>> 0;
  if ((this.envCounter & 3) === 3) this.envCounter = (this.envCounter + 1) >>> 0;
  // noise and LFO
  const nfreq = (reg[0x0f] & 31) ^ 31;
  for (let rep = 0; rep < 2; rep++) {
    this.noiseLfsr = (this.noiseLfsr << 1 | ((this.noiseLfsr >>> 17 ^ this.noiseLfsr >>> 14 ^ 1) & 1)) >>> 0;
    if (this.noiseCounter++ >= nfreq) { this.noiseCounter = 0; this.noiseState = this.noiseLfsr >>> 17 & 1; }
    this.noiseCounter &= 255;
  }
  const rate = reg[0x18];
  this.lfoCounter = (this.lfoCounter + ((0x10 | rate & 15) << (rate >> 4))) >>> 0;
  if (reg[0x01] & 2) this.lfoCounter = 0;
  const lfo = this.lfoCounter >>> 22 & 255, ln = this.noiseLfsr >>> 17 & 255;
  this.lfoWave[3][(lfo + 1) & 255] = ln | ln << 8;
  const ampm = this.lfoWave[reg[0x1b] & 3][lfo];
  this.lfoAm = ((ampm & 255) * (reg[0x19] & 0x7f)) >> 7;
  const lfoRawPm = ((ampm >> 8) * (reg[0x1a] & 0x7f)) >> 7;
  // clock the operators
  const envStep = (this.envCounter & 3) === 0, ec = this.envCounter >>> 2;
  for (let ch = 0; ch < 8; ch++) { this.fb0[ch] = this.fb1[ch]; this.fb1[ch] = this.fbIn[ch]; }
  for (let op = 0; op < 32; op++) {
    if (envStep) {
      let st = this.envState[op], att = this.envAtt[op];
      if (st === EG_ATTACK && att === 0) st = EG_DECAY;
      if (st === EG_DECAY && att >= this.cSustain[op]) st = EG_SUSTAIN;
      this.envState[op] = st;
      const r = this.cRate[op * 5 + st], shift = r >> 2;
      // (counter << shift), 32 bits; the low 11 bits must be zero
      if (shift < 32 && ((ec << shift) & 0x7ff) === 0) {
        const sh = shift <= 11 ? 11 : shift, rel = shift < 32 ? ((ec << shift) >>> sh) & 7 : 0;
        const inc = T.increment[r] >>> (4 * rel) & 15;
        if (st === EG_ATTACK) { if (r < 62) att = (att + ((~att * inc) >> 4)) & 0xffff; }
        else { att += inc; if (att >= 0x400) att = 0x3ff; }
        this.envAtt[op] = att;
      }
    }
    const ps = this.cPhaseStep[op];
    this.phase[op] = (this.phase[op] + (ps < 0 ? this.phaseStepOf(op & 7, op, lfoRawPm) : ps)) >>> 0;
  }
  // output
  let left = 0, right = 0; const o = this.opout;
  for (let ch = 0; ch < 8; ch++) {
    if (!(this.active >> ch & 1)) continue;
    const ams = reg[0x38 + ch] & 3, am = ams ? this.lfoAm << (ams - 1) : 0;
    const fb = reg[0x20 + ch] >> 3 & 7;
    const opmod0 = fb ? (this.fb0[ch] + this.fb1[ch]) >> (10 - fb) : 0;
    const op1 = this.fbIn[ch] = this.opVolume(ch, (this.phase[ch] >>> 10) + opmod0, am);
    if ((reg[0x20 + ch] & 0xc0) === 0) continue;
    const a = ALG[reg[0x20 + ch] & 7];
    o[0] = 0; o[1] = op1;
    o[2] = this.opVolume(ch + 16, (this.phase[ch + 16] >>> 10) + (o[a & 1] >> 1), am);
    o[5] = clamp16i(o[1] + o[2]);
    o[3] = this.opVolume(ch + 8, (this.phase[ch + 8] >>> 10) + (o[a >> 1 & 7] >> 1), am);
    o[6] = clamp16i(o[1] + o[3]); o[7] = clamp16i(o[2] + o[3]);
    let res;
    if ((reg[0x0f] & 0x80) && ch === 7) {
      let att = this.envAtt[31] + this.cTotalLevel[31]; if (reg[0xa0 + 31] & 0x80) att += am; if (att > 0x3ff) att = 0x3ff;
      res = (att ^ 0x3ff) << 1; if (this.noiseState & 1) res = -res;
    } else res = this.opVolume(ch + 24, (this.phase[ch + 24] >>> 10) + (o[a >> 4 & 7] >> 1), am);
    if (a & 0x80) res = clamp16(res + o[1]);
    if (a & 0x100) res = clamp16(res + o[2]);
    if (a & 0x200) res = clamp16(res + o[3]);
    if (reg[0x20 + ch] & 0x40) left += res;
    if (reg[0x20 + ch] & 0x80) right += res;
  }
  out[at] = roundtripFp(left); out[at + 1] = roundtripFp(right);
};
function clamp16i(v) { return (v << 16) >> 16; }      // the reference keeps these sums in 16 bits

/* =============================== Capcom's driver (X68000) =============================== */
/* snd: the unpacked SHSOUND data. Offsets inside it (the driver's a6): 000 level table (2 x 64), 080 a 16 x 16
   product table, 17E key codes for the music, 1E2 master attenuation, 1E4 the songs, 2E8 the instruments (40 bytes). */
const X68 = { clock: 4000000, tick: [500, 1], tab0: 0, prod: 0x80, kc: 0x17e, instr: 0x2e8, master: 0x1e2, tempoShift: 4, octMask: 15 };
/* The arcade's Z80 driver (second revision of the sound program) is the same program with these differences: the
   chip's clock, a timer period of half the length with durations twice as long, key codes two semitones up (the X68000
   compensates its faster clock), and 3 bits instead of 4 in one field. The tables are in the ROM.
   The timer period is 224 samples, but the Z80 program stops the timer and starts it again at every step, which adds
   its own running time: measured against MAME with this revision of the program, a step takes 226.9 samples (the
   same in the two songs measured, 27 and 31). */
const ARCADE = { clock: 3579545, tick: [2269, 10], tab0: 0x705, prod: 0x791, kc: 0xb26, instr: 0xeb3, master: 0xe51, tempoShift: 3, octMask: 7 };

function Driver(snd, chip, variant) {
  this.d = snd; this.chip = chip; this.v = variant || X68;
  this.t = []; for (let i = 0; i < 8; i++) this.t.push(this.newTrack());
  this.master = (-snd[this.v.master]) & 255;
  this.tempoHi = 0; this.tempoLo = 0; this.counter = 0; this.playing = false; this.ended = false; this.kf87 = 0;
  // as the driver does when it starts: noise off, every channel silent
  chip.write(0x0f, 0); for (let ch = 0; ch < 8; ch++) this.channelOff(ch);
}
Driver.prototype.newTrack = function () {
  return { pos: 0, dur: 0, frac: 0, gate: 0, gateRatio: 0, flags: 0, triplet: 0, tie: 0, loop: [0, 0, 0], transpose: 0,
    note: 0, noteFrac: 0, slide: 0, level: 0, instr: 0, reg20: 0, volume: 0 };
};
Driver.prototype.channelOff = function (ch) {
  const c = this.chip;
  for (let k = 0; k < 4; k++) { c.write(0x60 + ch + 8 * k, 0x7f); c.write(0xe0 + ch + 8 * k, 0xff); }
  c.write(0x08, 0x78 | ch); c.write(0x08, ch);
};
Driver.prototype.start = function (songAddr) {
  const d = this.d;
  for (let i = 0; i < 8; i++) {
    const t = this.t[i] = this.newTrack();
    t.pos = d[songAddr + 1 + 2 * i] | d[songAddr + 2 + 2 * i] << 8;
    if (t.pos) { if (i === 7) this.chip.write(0x0f, 0); this.channelOff(i); }
  }
  this.playing = true; this.ended = false;
};
/* one timer period */
Driver.prototype.step = function () {
  if (!this.playing) return;
  this.counter = (this.counter + 1) & 255;
  for (let ch = 0; ch < 8 && this.playing; ch++) if (this.t[ch].pos) this.track(ch);
};
Driver.prototype.track = function (ch) {
  const t = this.t[ch], d = this.d, c = this.chip;
  if (t.slide) {
    const s = t.slide & 0x80 ? t.slide - 256 : t.slide, v = ((t.note << 8 | t.noteFrac) + s) & 0xffff;
    t.note = v >> 8; t.noteFrac = v & 255;
    c.write(0x28 + ch, d[this.v.kc + t.note]); c.write(0x30 + ch, t.noteFrac);
  }
  if (t.triplet && (this.counter & 1)) { if (this.tickTrack(ch)) return; }
  this.tickTrack(ch);
};
/* -> true when the song ended inside */
Driver.prototype.tickTrack = function (ch) {
  const t = this.t[ch], c = this.chip;
  if (t.dur !== 0 && t.dur !== 1) {
    t.dur--;
    if (t.gate !== 0) { t.gate = (t.gate - 1) & 0xffff; if (t.gate === 0) c.write(0x08, ch); }
    return false;
  }
  if (t.triplet) t.triplet--;
  if (t.tie) { t.tie--; if (t.tie === 0) c.write(0x08, ch); }
  return this.event(ch);
};
Driver.prototype.event = function (ch) {
  const t = this.t[ch], d = this.d, c = this.chip;
  for (;;) {
    const b = d[t.pos]; t.pos = (t.pos + 1) & 0xffff;
    if (b < 0x20) { if (this.command(ch, b)) return true; continue; }
    if (b < 0x40) { if ((b & 0xf0) === 0x20) { t.tie = (b & 15) + 1; t.flags |= 2; } else t.triplet = b & 15; continue; }
    this.duration(t, b);
    let n = b & 0x1f;
    if (n === 0) { t.flags |= 4; return false; }
    const ins = this.v.instr + t.instr * 40;
    t.flags &= ~4;
    n = (n + t.transpose + d[ins]) & 255;
    if (n & 0x80) { do n = (n + 12) & 255; while (n & 0x80); }
    while (n >= 0x61) n -= 12;
    if (!(t.tie && !(t.flags & 2) && t.slide)) { t.note = n; t.noteFrac = 0; }
    this.levels(ch, ins);
    c.write(0x28 + ch, d[this.v.kc + t.note]); c.write(0x30 + ch, t.noteFrac);
    if (t.tie) { const was = t.flags & 2; t.flags &= ~2; if (!was) return false; }
    c.write(0x08, ch | d[ins + 7]);
    if (d[ins + 1] & 2) { c.write(0x01, 2); c.write(0x01, 0); }
    return false;
  }
};
Driver.prototype.duration = function (t, b) {
  let d3 = this.tempoHi, d4 = this.tempoLo, x = 0;
  for (let n = (b >> 5) - 3; n >= 0; n--) { d4 <<= 1; x = d4 >> 8; d4 &= 255; d3 = (d3 * 2 + x) & 0xffff; }
  let d5 = 0;
  if (t.flags & 1) { t.flags &= ~1; d5 = d3 >> 1; d4 = (d3 & 1) << 7 | d4 >> 1; }
  d4 += t.frac; x = d4 >> 8; d4 &= 255;
  d3 = (d3 + d5 + x) & 0xffff;
  t.dur = d3; t.frac = d4;
  if (t.tie) { t.gate = 0xffff; return; }
  if ((b & 0x1f) === 0) { t.gate = 0; return; }
  d5 = 0;
  for (let k = 7; k >= 0; k--) { d3 >>= 1; if (t.gateRatio >> k & 1) d5 = (d5 + d3) & 0xffff; }
  d3 >>= 1;
  while (d3) { d5 = (d5 + d3) & 0xffff; d3 >>= 1; }
  t.gate = d5 || 1;
};
/* the four total levels of a note */
Driver.prototype.prod = function (hi, lo) { return this.d[this.v.prod + ((hi & 0xf0) | (lo & 15))]; };
Driver.prototype.scale = function (t, p, ks) {       // 67CF0: p = the operator's first byte, ks its second
  let d6 = ks & 15, d4 = ks >> 4 & this.v.octMask;
  // 67D34
  let a = this.d[this.v.tab0 + this.kf87 + (p & 0x80 ? 0x40 : 0)];
  const d1 = this.prod(a, p);
  a = this.prod((a << 4 | a >> 4) & 255, p) >> 4;
  a = ((a + d1) & 255) >> 3;
  d6 = (d6 + a) & 255;
  d4 = (d4 * 2) & 255;
  let v = t.level, r;
  if (v & 0x80) { v = (v << 1 | v >> 7) & 255; r = (-(this.prod(v, d4) >> 4)) & 255; }
  else { v = (~v) & 255; const d3 = (0xf - d4) & 255; v = (v << 1 | v >> 7) & 255; r = this.prod(v, d3) >> 4; }
  let s = (r + 0x10) & 255;
  const sum = s + d6; s = sum & 255;
  return sum > 255 || (s & 0x80) ? 0x7f : s;
};
Driver.prototype.levels = function (ch, ins) {
  const t = this.t[ch], d = this.d, c = this.chip, alg = t.reg20 & 7;
  const kc = d[this.v.kc + t.note]; this.kf87 = kc >> 1 & 0x3f;
  const ops = [[8, 0, 7], [11, 8, 5], [14, 0x10, 4], [17, 0x18, 0]];
  for (const [o, regOff, lim] of ops) {
    const base = this.scale(t, d[ins + o + 1], d[ins + o + 2]);
    let v;
    if (alg >= lim) {                                 // a carrier: the master and the track's volume apply
      const a1 = addS8(this.master, base); if (a1 === null) { c.write(0x60 + ch + regOff, 0x7f); continue; }
      const a2 = addS8(t.volume, a1); if (a2 === null) { c.write(0x60 + ch + regOff, 0x7f); continue; }
      v = a2;
    } else v = base;
    const s = v + d[ins + o]; v = s & 255;
    c.write(0x60 + ch + regOff, s > 255 || (v & 0x80) ? 0x7f : v);
  }
};
function addS8(a, b) {                                // add.b ; blt -> null (signed result below zero)
  const sa = a & 0x80 ? a - 256 : a, sb = b & 0x80 ? b - 256 : b;
  return sa + sb < 0 ? null : (a + b) & 255;
}
/* -> true when the song ended */
Driver.prototype.command = function (ch, b) {
  const t = this.t[ch], d = this.d, c = this.chip;
  const arg = () => { const v = d[t.pos]; t.pos = (t.pos + 1) & 0xffff; return v; };
  const jump = () => { t.pos = d[t.pos] | d[t.pos + 1] << 8; };
  const skip = () => { t.pos = (t.pos + 2) & 0xffff; };
  switch (b) {
    case 0: { const v = (0x80 + arg()) & 255;
      if (this.v.tempoShift === 4) { this.tempoHi = v >> 4; this.tempoLo = (v >> 3 & 1) << 7 | (v >> 2 & 1) << 6; }
      else { this.tempoHi = v >> 3; this.tempoLo = (v >> 2 & 1) << 7; }
      break; }
    case 1: t.gateRatio = arg(); break;
    case 2: if (t.loop[0] === 1) { t.loop[0] = 0; jump(); } else skip(); break;
    case 3: case 4: case 5: { const k = b - 3, n = arg();
      if (n === 0) jump();
      else if (t.loop[k] === 0) { t.loop[k] = n; jump(); }
      else { t.loop[k]--; if (t.loop[k] === 0) skip(); else jump(); }
      break; }
    case 6: t.flags |= 1; break;
    case 7: t.transpose = arg(); break;
    case 8: t.slide = arg(); break;
    case 9: t.level = arg(); break;
    case 10: arg(); break;
    case 11: arg(); arg(); break;
    case 12: { t.instr = arg(); let a = this.v.instr + t.instr * 40 + 1;
      if (d[a] & 0x80) { c.write(0x1b, ((d[a] << 3 | d[a] >> 5) & 255) & 3); c.write(0x18, d[a + 1]); c.write(0x19, 0x80 | d[a + 2]); c.write(0x19, d[a + 3]); }
      a += 4;
      t.reg20 = 0xc0 | d[a]; c.write(0x20 + ch, t.reg20); c.write(0x38 + ch, d[a + 1]);
      a += 2 + 13;
      let r = 0x40 + ch;
      for (let k = 0; k < 20; k++) { c.write(r, d[a++]); r = (r + 8) & 255; if ((r & 0xf0) === 0x60) r += 0x20; }
      break; }
    case 13: t.volume = (-arg()) & 255; break;
    case 14: arg(); break;
    case 15:                                          // end: every channel off, the song is over
      for (let k = 0; k < 8; k++) if (this.t[k].pos) c.write(0x08, k);
      for (let k = 0; k < 8; k++) this.t[k].pos = 0;
      this.playing = false; this.ended = true; return true;
  }
  return false;
};

/* Renders a song: -> { rate: [numerator, denominator] in Hz, samples: Int16Array (left, right interleaved), ended }.
   variant: X68 (snd = the unpacked SHSOUND data) or ARCADE (snd = the sound ROM, second revision).
   seconds: how long to render at most (a song that loops never ends by itself). tail: seconds kept after the end. */
function render(snd, songAddr, variant, seconds, tail) {
  const chip = new YM2151(), drv = new Driver(snd, chip, variant);
  const total = Math.floor(seconds * variant.clock / 64), out = new Int16Array(total * 2);
  let n = 0, left = -1;
  drv.start(songAddr);
  let acc = 0;                                        // samples to the next step, in 1/tick[1] of a sample
  while (n < total) {
    drv.step();
    if (drv.ended && left < 0) left = Math.floor((tail === undefined ? 2 : tail) * variant.clock / 64);
    acc += variant.tick[0];
    for (; acc >= variant.tick[1] && n < total; acc -= variant.tick[1], n++) {
      chip.sample(out, n * 2);
      if (left >= 0 && left-- === 0) return { rate: [variant.clock, 64], samples: out.subarray(0, n * 2), ended: true };
    }
  }
  return { rate: [variant.clock, 64], samples: out, ended: drv.ended };
}

const api = { YM2151, Driver, render, X68, ARCADE };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StriderFM = api;
})(typeof self !== 'undefined' ? self : this);
