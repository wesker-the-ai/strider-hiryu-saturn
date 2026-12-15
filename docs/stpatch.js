/* Strider for the Sega Saturn: the patcher's core.
   Rebuilds the Saturn disc from the user's own PlayStation disc image and the patch (our program plus a recipe).
   Everything that comes from the PlayStation disc (graphics, sounds, voices) is read or converted here, on the
   user's machine; the arcade board's sound ROMs and the X68000 game's disks, if given, replace the music.
   All conversions use integer arithmetic (or sums and products of doubles, never the engine's sin/log/pow), so
   the result is the same, byte for byte, on every machine.
   Runs in the browser (index.html) and in Node (patcher/tools). No dependencies. */
(function (root) {
'use strict';

/* ---------------- CRC-32 (zlib) ---------------- */
const CRC_T = new Int32Array(256);
for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T[i] = c; }
function crc32(buf, crc) {
  let c = (crc === undefined ? 0 : crc) ^ -1;
  for (let i = 0, n = buf.length; i < n; i++) c = CRC_T[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
const hex8 = v => (v >>> 0).toString(16).padStart(8, '0');

/* ---------------- the PlayStation disc (one MODE2/2352 .bin) ----------------
   src: { size, read(offset, length) -> Promise<Uint8Array> } */
const SEC = 2352;
async function readSectors(src, lba, count) { return src.read(lba * SEC, count * SEC); }
async function readFile(src, lba, size) {   // a Form 1 file: 2048 bytes of user data at +24 in each sector
  const ns = Math.ceil(size / 2048), out = new Uint8Array(ns * 2048), CH = 1024;
  for (let s0 = 0; s0 < ns; s0 += CH) {
    const c = Math.min(CH, ns - s0), raw = await readSectors(src, lba + s0, c);
    for (let k = 0; k < c; k++) out.set(raw.subarray(k * SEC + 24, k * SEC + 24 + 2048), (s0 + k) * 2048);
  }
  return out.subarray(0, size);
}
const le32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
/* the disc's files: { 'DIR/NAME.EXT': [lba, size] } */
async function ps1Files(src) {
  const out = {}, pvd = await readFile(src, 16, 2048);
  async function dir(lba, size, path) {
    const d = await readFile(src, lba, size);
    for (let i = 0; i < size;) {
      const n = d[i];
      if (n === 0) { i = (Math.floor(i / 2048) + 1) * 2048; continue; }
      const fl = le32(d, i + 2), fs = le32(d, i + 10), nl = d[i + 32];
      if (!(nl === 1 && d[i + 33] < 2)) {
        let nm = ''; for (let k = 0; k < nl; k++) nm += String.fromCharCode(d[i + 33 + k]);
        nm = nm.split(';')[0];
        if (d[i + 25] & 2) await dir(fl, fs, path + nm + '/'); else out[path + nm] = [fl, fs];
      }
      i += n;
    }
  }
  await dir(le32(pvd, 158), le32(pvd, 166), '');
  return out;
}
async function checkSource(src, ps1, progress) {
  if (src.size !== ps1.size) return { ok: false, why: 'size', size: src.size };
  const CH = 16 << 20; let c = 0;
  for (let o = 0; o < src.size; o += CH) {
    c = crc32(await src.read(o, Math.min(CH, src.size - o)), c);
    if (progress) progress(o / src.size);
  }
  return { ok: hex8(c) === ps1.crc32, why: 'crc', crc: hex8(c) };
}

/* ---------------- the voice clips: XA ADPCM -> CD audio tracks ----------------
   SOUND/XA/37XA16.XAP: 14 clips, one a channel, mono, 37800 Hz, their sectors taking turns. Each becomes a CD
   track (track = channel + 2): 44100 Hz by joining the points with straight lines (7 points out for 6 in, so the
   weights are sevenths: whole numbers), the same on both sides, whole sectors, and 30 sectors of silence. */
const XK0 = [0, 60, 115, 98], XK1 = [0, 0, -52, -55];
async function xaClips(src, lba, nsec, progress) {
  const ch = [], CH = 512;
  for (let s0 = 0; s0 < nsec; s0 += CH) {
    const cnt = Math.min(CH, nsec - s0), raw = await readSectors(src, lba + s0, cnt);
    for (let k = 0; k < cnt; k++) {
      const s = k * SEC, c = raw[s + 17], sm = raw[s + 18], ci = raw[s + 19];
      if (!(sm & 4)) continue;
      if (ci & 1 || (ci >> 4) & 3) throw new Error('XA: unexpected format');
      const st = ch[c] || (ch[c] = { h0: 0, h1: 0, parts: [], n: 0, rate: ci & 4 ? 18900 : 37800 });
      const o = new Int16Array(18 * 224); let n = 0, h0 = st.h0, h1 = st.h1;
      for (let g = 0; g < 18; g++) {
        const G = s + 24 + g * 128;
        for (let b = 0; b < 8; b++) {
          const p = raw[G + 4 + b], fl = (p >> 4) & 3; let sh = p & 15; if (sh > 12) sh = 9;
          for (let j = 0; j < 28; j++) {
            const nib = (raw[G + 16 + j * 4 + (b >> 1)] >> ((b & 1) * 4)) & 15;
            let v = ((nib << 28) >> 16) >> sh;
            v += (h0 * XK0[fl] + h1 * XK1[fl] + 32) >> 6;
            if (v > 32767) v = 32767; if (v < -32768) v = -32768;
            h1 = h0; h0 = v; o[n++] = v;
          }
        }
      }
      st.h0 = h0; st.h1 = h1; st.parts.push(o); st.n += n;
    }
    if (progress) progress(s0 / nsec);
  }
  return ch.map(st => {
    if (!st) return null;
    const a = new Int16Array(st.n + 2); let o = 0;
    for (const p of st.parts) { a.set(p, o); o += p.length; }
    a[o] = a[o + 1] = o ? a[o - 1] : 0;
    return { rate: st.rate, n: st.n, pcm: a };
  });
}
/* one clip -> the bytes of its track (without pregap) */
function xaTrack(clip) {
  const num = clip.rate === 37800 ? 6 : 3, a = clip.pcm, n = Math.floor(clip.n * 7 / num);
  const bytes = n * 4, pad = (SEC - bytes % SEC) % SEC + 30 * SEC, out = new Uint8Array(bytes + pad);
  for (let i = 0; i < n; i++) {
    const p = i * num, i0 = Math.floor(p / 7), m = p - i0 * 7, v = Math.trunc((a[i0] * (7 - m) + a[i0 + 1] * m) / 7);
    const lo = v & 255, hi = (v >> 8) & 255, q = i * 4;
    out[q] = lo; out[q + 1] = hi; out[q + 2] = lo; out[q + 3] = hi;
  }
  return out;
}

/* ---------------- the game's packed data ("Miyo E6": the routine at 80015ab8 of MAIN.EXE) ----------------
   At d[o]: the name (8 bytes), packed size, unpacked size, size of the flags, 12 more bytes, the flags (32-bit
   words, lowest bit first) and then the bytes. A flag of 0: one byte as it is. Of 1: two bytes, a distance back and
   a length (3 bits + 8 and 5 bits in the first 2048 bytes unpacked, 4 + 8 and 4 after them). */
function miyo(d, o) {
  const u32 = p => (d[p] | d[p + 1] << 8 | d[p + 2] << 16 | d[p + 3] << 24) >>> 0;
  const n = u32(o + 12), out = new Uint8Array(n), first = Math.min(n, 0x800);
  let fp = o + 0x20, sp = fp + u32(o + 0x10), q = 0, mask = 1, word = u32(fp); fp += 4;
  while (q < n) {
    if (word & mask) {
      const b0 = d[sp], b1 = d[sp + 1], early = q < first; sp += 2;
      const off = (early ? ((b0 & 0xe0) << 3 | b1) : ((b0 & 0xf0) << 4 | b1)) + 1; let len = (early ? b0 & 0x1f : b0 & 0xf) + 3;
      while (len-- && q < n) { out[q] = out[q - off]; q++; }
    } else out[q++] = d[sp++];
    mask = (mask << 1) >>> 0; if (!mask) { mask = 1; word = u32(fp); fp += 4; }
  }
  return out;
}
/* the checksum our program's files end with: over 32-bit big-endian words */
function sum32(b, n) {
  let c = 2166136261 | 0;
  for (let i = 0; i < n; i += 4) c = Math.imul(c ^ (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]), 16777619);
  return c >>> 0;
}
/* LOADING.BIN: the picture shown while the program is read at start-up, the game's own NOW LOADING screen
   (BIN/LOAD02.BIN: 256 colours of 15 bits, then 384x240 dots packed) as the port shows it: 352x224, each dot the
   nearest one of the picture, with 8 black lines above and below. 256 colours (big endian, top bit set), 352x240
   bytes, checksum. */
function loadingBin(load02) {
  const px = miyo(load02, 512), out = new Uint8Array(512 + 352 * 240 + 4);
  if (px.length !== 384 * 240) throw new Error('LOAD02.BIN: unexpected picture');
  for (let i = 0; i < 256; i++) { out[i * 2] = load02[i * 2 + 1] | 0x80; out[i * 2 + 1] = load02[i * 2]; }
  let black = 0; for (let i = 0; i < 256; i++) if (!((load02[i * 2] | load02[i * 2 + 1] << 8) & 0x7FFF)) { black = i; break; }
  out.fill(black, 512, 512 + 352 * 240);
  for (let y = 0; y < 224; y++) { const sy = Math.floor((2 * y + 1) * 240 / 448);
    for (let x = 0; x < 352; x++) out[512 + (y + 8) * 352 + x] = px[sy * 384 + Math.floor((2 * x + 1) * 384 / 704)]; }
  const c = sum32(out, 512 + 352 * 240), e = 512 + 352 * 240; out[e] = c >>> 24; out[e + 1] = (c >> 16) & 255; out[e + 2] = (c >> 8) & 255; out[e + 3] = c & 255;
  return out;
}

/* ---------------- MODE1/2352 sectors (Redump style): sync, header, EDC, ECC ---------------- */
const EDC_T = new Uint32Array(256), ECC_F = new Uint8Array(256), ECC_B = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let e = i; for (let k = 0; k < 8; k++) e = (e >>> 1) ^ (e & 1 ? 0xD8018001 : 0); EDC_T[i] = e >>> 0;
  const j = (i << 1) ^ (i & 0x80 ? 0x11D : 0); ECC_F[i] = j & 255; ECC_B[i ^ (j & 255)] = i;
}
function eccPart(s, o, major, minor, mmult, minc, out) {
  const size = major * minor;
  for (let mj = 0; mj < major; mj++) {
    let idx = (mj >> 1) * mmult + (mj & 1), a = 0, b = 0;
    for (let mn = 0; mn < minor; mn++) { const t = s[o + 12 + idx]; idx += minc; if (idx >= size) idx -= size; a ^= t; b ^= t; a = ECC_F[a]; }
    a = ECC_B[ECC_F[a] ^ b]; s[o + out + mj] = a; s[o + out + mj + major] = a ^ b;
  }
}
const bcd = v => ((v / 10 | 0) << 4) | (v % 10);
function mode1Sector(s, o, lba, data, d0) {   // writes 2352 bytes at s[o], from data[d0..d0+2048]
  s[o] = 0; for (let i = 1; i < 11; i++) s[o + i] = 255; s[o + 11] = 0;
  const a = lba + 150, m = Math.floor(a / 4500), r = a % 4500;
  s[o + 12] = bcd(m); s[o + 13] = bcd(Math.floor(r / 75)); s[o + 14] = bcd(r % 75); s[o + 15] = 1;
  s.set(data.subarray(d0, d0 + 2048), o + 16);
  let e = 0; for (let i = 0; i < 2064; i++) e = EDC_T[(e ^ s[o + i]) & 255] ^ (e >>> 8);
  s[o + 2064] = e & 255; s[o + 2065] = (e >>> 8) & 255; s[o + 2066] = (e >>> 16) & 255; s[o + 2067] = e >>> 24;
  for (let i = 2068; i < 2076; i++) s[o + i] = 0;
  eccPart(s, o, 86, 24, 2, 86, 0x81C); eccPart(s, o, 52, 43, 86, 88, 0x8C8);
}

/* ---------------- the patch file ----------------
   'STSATPATCH1\n', u32 (little endian) length of the manifest, the manifest (JSON), the skeleton (deflate, raw):
   the Saturn disc's data track with every byte that comes from the PS1 disc, the arcade board or the X68000 game
   at zero. The manifest says how to make those bytes again, and what every file made must add up to. */
const MAGIC = 'STSATPATCH1\n';
function parsePatch(u8) {
  for (let i = 0; i < MAGIC.length; i++) if (u8[i] !== MAGIC.charCodeAt(i)) throw new Error('This is not a Strider patch file.');
  const p = MAGIC.length, n = le32(u8, p), man = JSON.parse(new TextDecoder().decode(u8.subarray(p + 4, p + 4 + n)));
  if (man.format !== 1) throw new Error('This patch needs a newer patcher.');
  return { man, skeleton: u8.subarray(p + 4 + n) };
}
const need = (name, where) => { const m = (typeof require !== 'undefined') ? require(where) : root[name]; if (!m) throw new Error(name + ' is not loaded'); return m; };
const Bank = () => need('StriderBank', './stbank.js'), Movie = () => need('StriderMovie', './stmovie.js'), Mus = () => need('StriderMus', './stmus.js');
const Cine = () => need('StriderCine', './stcine.js'), Src = () => need('StriderSources', './stsrc.js'), FM = () => need('StriderFM', './stfm.js');

/* what the user gave besides the PS1 disc: files = [Uint8Array] (the arcade board's ROMs and/or the X68000 game's three
   disk images, told apart by what they hold) -> { mode: 'p' | 'a' | 'x' | 'xa', arcade, x68 } */
function openExtras(files, man) {
  const S = Src(), by = {}; for (const f of files || []) by[hex8(crc32(f))] = f;
  const A = man.sources.arcade, X = man.sources.x68000; let arcade = null, x68 = null;
  for (const c of A.first || []) if (by[c] && !by[A.sound.crc32]) throw new Error('This is the sound program of the arcade board\'s first revision (09.12b). The patch needs the second one: ' + A.sound.name + ' (CRC-32 ' + A.sound.crc32 + '), which MAME keeps in the set "striderjr".');
  const got = [A.sound, A.voice1, A.voice2].map(e => by[e.crc32]);
  if (got[0] || got[1] || got[2]) {
    if (!got[0] || !got[1] || !got[2]) throw new Error('The arcade board\'s sound needs three files: ' + [A.sound, A.voice1, A.voice2].map(e => e.name + ' (CRC-32 ' + e.crc32 + ')').join(', ') + '.');
    arcade = S.arcadeOpen(got[0], [got[1], got[2]]);
  }
  const dims = X.disks.map(e => by[e.crc32]);
  if (dims[0] || dims[1] || dims[2]) {
    if (!dims[0] || !dims[1] || !dims[2]) throw new Error('The X68000 game needs its three disk images (CRC-32 ' + X.disks.map(e => e.crc32).join(', ') + ').');
    x68 = S.x68Open(dims);
  }
  return { mode: x68 ? (arcade ? 'xa' : 'x') : arcade ? 'a' : 'p', arcade, x68 };
}
/* the music and the cinematics for a mode: -> { slots: { name: Uint8Array }, tracks: [{ track, bytes }] } */
function modeData(ex, progress) {
  const slots = {}, tracks = [];
  if (ex.mode === 'p') return { slots, tracks };
  const M = Mus(), F = FM(), src = ex.x68 || ex.arcade, V = ex.x68 ? F.X68 : F.ARCADE;
  for (let f = 1; f <= 5; f++) { slots['MUS' + f + '.BIN'] = M.build(src, V, f, 1.35, p => progress && progress((f - 1 + p) / 6)).bytes; }
  const c = Cine().build(ex.x68, ex.arcade, 16); slots['XALINES.BIN'] = c.table;
  for (const t of c.tracks) { const b = new Uint8Array(t.pcm.length * 2); for (let i = 0; i < t.pcm.length; i++) { b[i * 2] = t.pcm[i] & 255; b[i * 2 + 1] = (t.pcm[i] >> 8) & 255; } tracks.push({ track: t.track, bytes: b }); }
  if (progress) progress(1);
  return { slots, tracks };
}
/* the sum of a sector as SECSUM.BIN keeps it (512 big-endian words, turned one bit left before each is added) */
function wsum(b, o, n) { let s = 0; for (let i = o; i < o + n; i += 4) s = (((s << 1) | (s >>> 31)) + (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3])) | 0; return s >>> 0; }
const be32 = (b, o, v) => { b[o] = v >>> 24; b[o + 1] = (v >> 16) & 255; b[o + 2] = (v >> 8) & 255; b[o + 3] = v & 255; };
/* the data track: the skeleton (inflated) filled from the PS1 disc and with the mode's files */
async function buildIso(man, iso, src, md, step) {
  const fills = man.fill, B = Bank();
  for (let i = 0; i < fills.length; i++) {
    const f = fills[i]; if (step) step(i / fills.length);
    if (f.op === 'copy') iso.set(await readFile(src, f.lba, f.len), f.dst);
    else if (f.op === 'copyat') { const a = await readFile(src, f.lba, f.off + f.len); iso.set(a.subarray(f.off), f.dst); }
    else if (f.op === 'ssb') { const a = B.convert(await readFile(src, f.vab[0], f.vab[1]), f.kind); if (a.length !== f.len) throw new Error('A sound bank came out of the wrong size. Please report this.'); iso.set(a, f.dst); }
    else if (f.op === 'loading') { const a = loadingBin(await readFile(src, f.src[0], f.src[1])); if (a.length !== f.len) throw new Error('The loading picture came out of the wrong size.'); iso.set(a, f.dst); }
    else if (f.op === 'movie') { const a = Movie().movie(await readSectors(src, f.str[0], f.str[1])); if (a.length !== f.len) throw new Error('The movie came out of the wrong size. Please report this.'); iso.set(a, f.dst); }
    else throw new Error('Unknown operation ' + f.op + ': this patch needs a newer patcher.');
  }
  const ss = man.secsum, base = ss.dst + 12 + ss.files * 20;
  for (const name in man.slots) {
    const sl = man.slots[name], d = md.slots[name];
    if (d) { if (d.length > sl.room) throw new Error(name + ' does not fit. Please report this.'); iso.set(d, sl.dst); }
    for (let k = 0; k < sl.sectors; k++) be32(iso, base + (sl.sum + k) * 4, wsum(iso, sl.dst + k * 2048, 2048));
  }
  be32(iso, ss.dst + 8, wsum(iso, ss.dst + 12, ss.files * 20 + ss.sums * 4));
  return iso;
}
/* the files of a ZIP (stored or deflated): -> [{ name, data }] */
async function unzip(z, inflateRaw) {
  const u16 = o => z[o] | z[o + 1] << 8, out = []; let e = z.length - 22;
  while (e >= 0 && !(z[e] === 0x50 && z[e + 1] === 0x4B && z[e + 2] === 5 && z[e + 3] === 6)) e--;
  if (e < 0) throw new Error('A ZIP file could not be read.');
  let p = le32(z, e + 16); const n = u16(e + 10);
  for (let i = 0; i < n; i++) {
    if (le32(z, p) !== 0x02014b50) break;
    const method = u16(p + 10), csize = le32(z, p + 20), nl = u16(p + 28), xl = u16(p + 30), cl = u16(p + 32), lh = le32(z, p + 42);
    let name = ''; for (let k = 0; k < nl; k++) name += String.fromCharCode(z[p + 46 + k]);
    const d0 = lh + 30 + u16(lh + 26) + u16(lh + 28), body = z.subarray(d0, d0 + csize);
    if (method === 0) out.push({ name, data: body.slice() }); else if (method === 8) out.push({ name, data: await inflateRaw(body) });
    p += 46 + nl + xl + cl;
  }
  return out;
}
/* ---------------- the whole job ----------------
   patchU8: the patch; src: the PS1 disc image; extras: [Uint8Array] (arcade ROMs, X68000 disks; may be empty);
   inflateRaw(u8) -> Promise<Uint8Array>; sink: { open(name, size) -> Promise<{ write(u8), close() }> };
   log(text), progress(fraction, text). Every file made is checked against the patch's CRC-32. */
async function run(patchU8, src, extras, inflateRaw, sink, log, progress, opts) {
  opts = opts || {};
  const { man, skeleton } = parsePatch(patchU8), title = man.title, step = (f, t) => progress && progress(f, t);
  /* a ZIP among the extra files (a MAME set, the three disks together) is opened and its files taken */
  const given = [];
  for (const f of extras || []) { if (f.length > 4 && f[0] === 0x50 && f[1] === 0x4B && f[2] === 3 && f[3] === 4) for (const e of await unzip(f, inflateRaw)) given.push(e.data); else given.push(f); }
  const ex = openExtras(given, man), exp = man.out[ex.mode];
  log({ p: 'Only the PlayStation disc: the game as it is on the PlayStation.', a: 'With the arcade board\'s sound: its music in the levels and its voices in the cinematics.',
        x: 'With the X68000 game: its music everywhere.', xa: 'With the X68000 game and the arcade board: the X68000\'s music and the arcade\'s voices.' }[ex.mode]);
  if (!opts.skipSourceCheck) {
    log('Checking your disc image...');
    const c = await checkSource(src, man.ps1, f => step(0.05 * f, 'Checking your disc image'));
    if (!c.ok) throw new Error(c.why === 'size' ? 'This file is ' + c.size + ' bytes; the patch needs ' + man.ps1.name + ' as one .bin of ' + man.ps1.size + ' bytes.'
      : 'This is not the expected dump (CRC-32 ' + c.crc + ', expected ' + man.ps1.crc32 + '). The patch needs ' + man.ps1.name + '.');
    log('Disc image OK (CRC-32 ' + c.crc + ').');
  }
  let md = { slots: {}, tracks: [] };
  if (ex.mode !== 'p') { log('Making the music...'); md = modeData(ex, f => step(0.05 + 0.25 * f, 'Making the music')); }
  log('Building the data track...');
  const iso = await inflateRaw(skeleton); if (iso.length !== man.iso.size) throw new Error('The patch file is damaged.');
  await buildIso(man, iso, src, md, f => step(0.3 + 0.4 * f, 'Building the data track'));
  const files = [], name = t => title + ' (Track ' + t + ').bin';
  /* The files, as Redump names and lays out a disc: the data track as raw sectors (MODE1/2352, with their
     checks), every audio track with its two seconds of silence in front, and the cue sheet for them. Each is
     checked against the patch before it is laid out (the patch keeps the sums of the contents). */
  const put = async (fname, bytes, want, what, make) => {
    if (bytes.length !== want.size || hex8(crc32(bytes)) !== want.crc32) throw new Error(what + ' does not match (CRC-32). Please report this.');
    const body = make(bytes), w = await sink.open(fname, body.length, hex8(crc32(body)));
    for (let o = 0; o < body.length; o += 1 << 22) await w.write(body.subarray(o, Math.min(body.length, o + (1 << 22)))); await w.close(); log(what + ' OK.');
  };
  await put(name('01'), iso, exp.iso, 'Track 01', d => { const n = d.length / 2048, r = new Uint8Array(n * SEC); for (let k = 0; k < n; k++) mode1Sector(r, k * SEC, k, d, k * 2048); return r; });
  let cue = 'FILE "' + name('01') + '" BINARY\r\n  TRACK 01 MODE1/2352\r\n    INDEX 01 00:00:00\r\n';
  const gap = d => { const r = new Uint8Array(150 * SEC + d.length); r.set(d, 150 * SEC); return r; };
  const audio = async (n, bytes) => { const t = String(n).padStart(2, '0'); await put(name(t), bytes, exp.tracks[t], 'Track ' + t, gap); cue += 'FILE "' + name(t) + '" BINARY\r\n  TRACK ' + t + ' AUDIO\r\n    INDEX 00 00:00:00\r\n    INDEX 01 00:02:00\r\n'; };
  const clips = await xaClips(src, man.xa.lba, man.xa.sectors, f => step(0.7 + 0.1 * f, 'Converting the voices'));
  for (let c = 0; c < clips.length; c++) { if (!clips[c]) throw new Error('A voice clip is missing from the disc image.'); step(0.8 + 0.15 * c / clips.length, 'Writing the voices'); await audio(c + 2, xaTrack(clips[c])); }
  for (const t of md.tracks) await audio(t.track, t.bytes);
  const cb = new TextEncoder().encode(cue), cw = await sink.open(title + '.cue', cb.length, hex8(crc32(cb))); await cw.write(cb); await cw.close();
  step(1, 'Done');
  return { mode: ex.mode, title };
}

const api = { crc32, hex8, readSectors, readFile, ps1Files, checkSource, xaClips, xaTrack, miyo, sum32, loadingBin, mode1Sector, parsePatch, openExtras, modeData, buildIso, wsum, unzip, run, MAGIC };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StriderPatch = api;
})(typeof self !== 'undefined' ? self : this);
