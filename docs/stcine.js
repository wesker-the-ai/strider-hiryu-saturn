/* Strider Hiryu for Saturn - patcher. The cinematics' sound tracks, built from the X68000 game and/or the arcade
   board: the scene's tune (played by stfm.js) with the spoken lines laid over it where the scene will reach them,
   and the table that tells the game where each line ends (XALINES.BIN; src/runtime/core.c holds a picture until
   its line has been said).

   What each source gives (CLAUDE_X68.md):
     arcade only   : stage 1->2 and 4->5 with the arcade's tune and its lines, one by one
     X68000 only   : the four scenes with the X68000's tunes; 2->3 and 3->4 line by line, 1->2 and 4->5 with the
                     X68000's lines, which it has in one piece each (MIX12, MIX22)
     both          : the X68000's tunes; 1->2 and 4->5 with the arcade's lines, one by one

   Everything here gives the same bytes in any browser: additions, multiplications and divisions of doubles are
   exact by the standard, and the only transcendental function (the sine of the filter) is worked out here. */
'use strict';
(function (root) {
const F = (typeof require !== 'undefined') ? require('./stfm.js') : root.StriderFM;

/* sine and cosine with our own arithmetic (Math.sin may differ in the last bit between browsers) */
const PI = 3.141592653589793;
function dsin(x) {
  let k = Math.floor(x / (2 * PI) + 0.5); x -= k * 2 * PI;                 // -pi..pi
  let s = 1; if (x < 0) { x = -x; s = -1; }
  if (x > PI / 2) x = PI - x;
  const x2 = x * x; let term = x, sum = x;
  for (let n = 1; n <= 12; n++) { term = -term * x2 / ((2 * n) * (2 * n + 1)); sum += term; }
  return s * sum;
}
const dcos = x => dsin(x + PI / 2);

/* mono samples at num/den Hz -> 44 100 Hz. A sinc of 16 lobes each side with a Blackman window, 256 positions
   between samples, the nearest position taken. */
const TAPS = 16, PH = 256;
const kernels = {};
function kernel(cut) {                                                       // cut: pass band as a fraction of the input's (<= 1), in 1/1024
  if (kernels[cut]) return kernels[cut];
  const c = cut / 1024, half = Math.ceil(TAPS / c), k = new Float64Array(PH * (2 * half + 1));
  for (let p = 0; p < PH; p++) {
    let sum = 0;
    for (let i = -half; i <= half; i++) {
      const t = i - p / PH, a = t * c * PI, w = t / (half + 1);
      const sinc = a === 0 ? 1 : dsin(a) / a, win = w <= -1 || w >= 1 ? 0 : 0.42 + 0.5 * dcos(PI * w) + 0.08 * dcos(2 * PI * w);
      const v = sinc * win * c; k[p * (2 * half + 1) + i + half] = v; sum += v;
    }
    for (let i = 0; i < 2 * half + 1; i++) k[p * (2 * half + 1) + i] /= sum;
  }
  return (kernels[cut] = { k, half });
}
function resample(x, num, den) {                                             // -> Float64Array
  const OUT = 44100, n = Math.floor(x.length * OUT * den / num);
  const cut = OUT * den >= num ? 1024 : Math.floor(1024 * OUT * den / num * 0.98);
  const { k, half } = kernel(cut), W = 2 * half + 1, out = new Float64Array(n);
  // position of output sample j in the input: j * num / (den * OUT), kept as whole part and remainder
  const D = den * OUT; let whole = 0, rem = 0; const stepW = Math.floor(num / D), stepR = num - stepW * D;
  for (let j = 0; j < n; j++) {
    const p = Math.floor(rem * PH / D), base = p * W; let acc = 0;
    for (let i = -half; i <= half; i++) { const q = whole + i; if (q >= 0 && q < x.length) acc += x[q] * k[base + i + half]; }
    out[j] = acc;
    whole += stepW; rem += stepR; if (rem >= D) { rem -= D; whole++; }
  }
  return out;
}

function peakOf(x) { let m = 1; for (let i = 0; i < x.length; i++) { const a = x[i] < 0 ? -x[i] : x[i]; if (a > m) m = a; } return m; }
/* a spoken line ready to be laid down: 44.1 kHz, its loudest point at VOICE, 5 ms ramps, the silence after it cut */
const VOICE = 20000, MUSIC = 14000, MARGIN = 8, FIELD = 735;
function line(samples, num, den) {
  const x = resample(Float64Array.from(samples), num, den), g = VOICE / peakOf(x), R = 220;
  let last = 0;
  for (let i = 0; i < x.length; i++) { x[i] *= g; if (x[i] > 400 || x[i] < -400) last = i; }
  const y = x.subarray(0, Math.min(x.length, last + 441));
  for (let i = 0; i < R && i < y.length; i++) { y[i] *= i / R; y[y.length - 1 - i] *= i / R; }
  return y;
}
/* the tune of a scene: mono at 44.1 kHz, its loudest point at MUSIC; ended: it stops by itself */
function tune(src, variant, song, seconds) {
  const r = F.render(src.snd, src.songs[song], variant, seconds, 1), n = r.samples.length >> 1, m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = (r.samples[2 * i] + r.samples[2 * i + 1]) / 2;
  const x = resample(m, r.rate[0], r.rate[1]), g = MUSIC / peakOf(x);
  for (let i = 0; i < x.length; i++) x[i] *= g;
  return { x, ended: r.ended };
}

/* The scenes (module CLRDEMO): the voice clip of the PS1 game they replace, the tune's song code, and for each
   picture the frame (counted from the order to play the clip) at which it starts to come up, the frame at which
   the game would leave it and the scene's waiting step there; measured with the PC reference (CLAUDE_V56.md).
   lines: the arcade's phrase numbers, which the X68000 names SHnn.ADP; glued: the X68000's single file. */
const SCENES = [
  { clip: 2, song: 18, lines: [12, 13, 14], glued: 'MIX12', start: [0, 128, 433], leave: [74, 404, 0xFFFF], step: [3, 4, 0] },
  { clip: 3, song: 30, lines: [16, 17, 18], x68only: true, start: [17, 243, 528], leave: [215, 500, 0xFFFF], step: [4, 4, 0] },
  { clip: 4, song: 19, lines: [15, 27], x68only: true, start: [2, 228], leave: [200, 0xFFFF], step: [4, 0] },
  { clip: 5, song: 31, lines: [22, 23, 24, 25], glued: 'MIX22', start: [52, 218, 403, 628], leave: [190, 375, 600, 0xFFFF], step: [4, 4, 4, 0] },
];
/* seconds: the PS1 clip's length, for a tune that goes round; voice: a line said over the tune, as in the PS1 clip */
const PLAIN = [{ clip: 7, song: 14, seconds: 7.9, voice: 28, at: 4.33 }, { clip: 9, song: 21, seconds: 11.4 }, { clip: 10, song: 15, seconds: 6.8 },
  { clip: 11, song: 32, seconds: 10.2 }, { clip: 12, song: 33, seconds: 54.5 }, { clip: 13, song: 34, seconds: 33.5 }];
const two = n => (n < 10 ? '0' : '') + n;

/* x68: S.x68Open(...) or null; arcade: S.arcadeOpen(...) or null; firstTrack: the CD track of the first one made.
   -> { tracks: [{ track, pcm: Int16Array (stereo, whole sectors) }], table: Uint8Array (XALINES.BIN), log: [text] } */
function build(x68, arcade, firstTrack) {
  const tracks = [], rows = [], log = []; let track = firstTrack;
  for (const sc of SCENES) {
    if (sc.x68only && !x68) continue;
    const music = x68 ? tune(x68, F.X68, sc.song, 60) : tune(arcade, F.ARCADE, sc.song, 60);
    let voices, start = sc.start, leave = sc.leave, step = sc.step;
    if (sc.glued && !arcade) {                         // the X68000 alone: its lines of this scene come in one piece
      voices = [line(x68.voice(sc.glued), 31250, 3)]; start = [sc.start[0]]; leave = [0xFFFF]; step = [0];
    } else if (sc.glued) voices = sc.lines.map(k => line(arcade.voice(k), 1000000, 132));
    else voices = sc.lines.map(k => line(x68.voice('SH' + two(k)), 31250, 3));
    /* the scene runs a frame a field and is held on the frame it would leave a picture until that picture's line
       has been said, so the moment each line begins is known */
    const at = []; let t = start[0];
    voices.forEach((v, k) => {
      const end = t + Math.floor(v.length * 60 / 44100) + 4; at.push([t, end]);
      if (k + 1 < voices.length) t = Math.max(end, t + leave[k] - start[k] + 4) + start[k + 1] - leave[k] + MARGIN;
    });
    /* the scene does not end, nor the drive stop, before the last line's end in the table: a tune that outlasts the
       lines is left to finish (it is cut there otherwise) */
    if (music.ended) at[at.length - 1][1] = Math.max(at[at.length - 1][1], Math.floor(music.x.length / FIELD) - 6);
    const said = at[at.length - 1][1] * FIELD + 44100;
    const total = music.ended ? Math.max(said, music.x.length) : said + 44100, mix = new Float64Array(total);
    const mlen = Math.min(music.x.length, total);
    for (let i = 0; i < mlen; i++) mix[i] = music.x[i];
    if (!music.ended) for (let i = 0; i < 22050; i++) mix[total - 1 - i] *= i / 22050;      // a tune that goes round: let it fade
    voices.forEach((v, k) => { const o = at[k][0] * FIELD; for (let i = 0; i < v.length; i++) mix[o + i] += v[i]; });
    const sectors = Math.ceil(total * 4 / 2352) + 30, pcm = new Int16Array(sectors * 588 * 2);
    for (let i = 0; i < total; i++) { let s = Math.floor(mix[i] + 0.5); s = s > 32000 ? 32000 : s < -32000 ? -32000 : s; pcm[2 * i] = pcm[2 * i + 1] = s; }
    tracks.push({ track, pcm });
    at.forEach(([t0, end], k) => rows.push([sc.clip, track, end, start[k], leave[k], step[k]]));
    log.push('clip ' + sc.clip + ' -> track ' + track + ': tune ' + sc.song + ' ' + (music.x.length / 44100).toFixed(1) + ' s' + (music.ended ? '' : ' (goes round)') +
      ', lines at ' + at.map(a => (a[0] / 60).toFixed(2) + '-' + (a[1] / 60).toFixed(2)).join(' ') + ' s, ' + (total / 44100).toFixed(1) + ' s in all');
    track++;
  }
  /* the clips that are only music (the last scene of the game, the ending, the ranking): the X68000's own tunes.
     A row whose start is 0xFFFF: the track is played in the clip's place (core.c) */
  if (x68) for (const p of PLAIN) {
    let music = tune(x68, F.X68, p.song, 120);
    if (!music.ended) music = tune(x68, F.X68, p.song, p.seconds);
    const n = music.x.length;
    let voice = null;
    if (p.voice) {
      let v = null; try { v = arcade ? line(arcade.voice(p.voice), 1000000, 132) : null; } catch (e) { v = null; }
      voice = v && v.length > 4410 ? v : line(x68.voice('SH' + two(p.voice)), 31250, 3);
    }
    const o = voice ? Math.floor(p.at * 44100) : 0;
    const total = Math.max(n + (music.ended ? 22050 : 0), voice ? o + voice.length + 22050 : 0), sectors = Math.ceil(total * 4 / 2352) + 30, pcm = new Int16Array(sectors * 588 * 2);
    if (!music.ended) for (let i = 0; i < 66150; i++) music.x[n - 1 - i] *= i / 66150;
    const mix = new Float64Array(total); mix.set(music.x);
    if (voice) for (let i = 0; i < voice.length; i++) mix[o + i] += voice[i];
    for (let i = 0; i < total; i++) { let v = Math.floor(mix[i] + 0.5); v = v > 32000 ? 32000 : v < -32000 ? -32000 : v; pcm[2 * i] = pcm[2 * i + 1] = v; }
    tracks.push({ track, pcm }); rows.push([p.clip, track, Math.floor(total / FIELD), 0xFFFF, 0xFFFF, 0xFFFF]);
    log.push('clip ' + p.clip + ' -> track ' + track + ': tune ' + p.song + ' ' + (n / 44100).toFixed(1) + ' s' + (music.ended ? '' : ' (goes round, faded)'));
    track++;
  }
  const table = new Uint8Array((rows.length + 1) * 10);
  rows.forEach((r, i) => { const o = i * 10; table[o] = r[0]; table[o + 1] = r[1]; for (let k = 0; k < 4; k++) { table[o + 2 + 2 * k] = r[2 + k] >> 8; table[o + 3 + 2 * k] = r[2 + k] & 255; } });
  table[rows.length * 10] = 255;
  return { tracks, table, log };
}
const api = { build, resample, dsin, SCENES };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StriderCine = api;
})(typeof self !== 'undefined' ? self : this);
