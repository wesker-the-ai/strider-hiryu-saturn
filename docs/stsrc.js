/* Strider for the Sega Saturn: the patcher's readers for the optional sources.
   - the X68000 game (three .dim floppy images): file system, unpacker, voices, sound data
   - the arcade game (the MAME set): which revision, voices, sound data
   - Capcom's sequence format, shared by both (read from the two sound drivers)
   Everything here is integer arithmetic on bytes: the same result on every machine.
   Runs in the browser and in Node. No dependencies. */
(function (root) {
'use strict';

/* ---------------- CRC-32 (zlib) ---------------- */
const CRC_T = new Int32Array(256);
for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T[i] = c; }
function crc32(buf) {
  let c = -1;
  for (let i = 0, n = buf.length; i < n; i++) c = CRC_T[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/* ---------------- X68000 floppy image (.dim): 256-byte header + a Human68k FAT12 disk ----------------
   1024-byte sectors, 1 reserved, 2 FATs of 2 sectors, 192 root entries, 1 sector per cluster. */
const DIM_HEADER = 256, DIM_SIZE = 256 + 1261568;
function dimFiles(dim) {
  if (dim.length !== DIM_SIZE) throw new Error('Not a 2HD .dim image (wrong size).');
  const img = dim.subarray(DIM_HEADER), BPS = 1024, fat = img.subarray(BPS, 3 * BPS);
  const rootAt = 5 * BPS, dataAt = rootAt + 192 * 32, files = {};
  const next = c => { const o = c * 3 >> 1, v = fat[o] | fat[o + 1] << 8; return c & 1 ? v >> 4 : v & 0xFFF; };
  for (let e = rootAt; e < dataAt; e += 32) {
    if (img[e] === 0) break;
    if (img[e] === 0xE5 || img[e + 11] & 0x18) continue;          // deleted, volume label, directory
    let name = '';
    for (let i = 0; i < 8; i++) if (img[e + i] !== 0x20) name += String.fromCharCode(img[e + i]);
    let ext = '';
    for (let i = 8; i < 11; i++) if (img[e + i] !== 0x20) ext += String.fromCharCode(img[e + i]);
    const size = img[e + 28] | img[e + 29] << 8 | img[e + 30] << 16 | img[e + 31] << 24;
    const out = new Uint8Array(size);
    let c = img[e + 26] | img[e + 27] << 8, at = 0, guard = 0;
    while (c >= 2 && c < 0xFF0 && at < size && guard++ < 1300) {
      const n = Math.min(BPS, size - at);
      out.set(img.subarray(dataAt + (c - 2) * BPS, dataAt + (c - 2) * BPS + n), at);
      at += n; c = next(c);
    }
    if (at !== size) throw new Error('Damaged floppy image: ' + name + '.' + ext);
    files[(ext ? name + '.' + ext : name).toUpperCase()] = out;
  }
  return files;
}

/* ---------------- the X68000 game's packing (STR.X and every .SLD) ----------------
   Flag byte, most significant bit first: 1 = literal byte; 0 = two bytes b0 b1: copy (b0 & 15) + 3 bytes from
   ((b0 >> 4) << 8 | b1) back. (Read from the unpacker at the end of STR.X.) */
function unpackSLD(d) {
  let cap = d.length * 4 + 4096, out = new Uint8Array(cap), o = 0, i = 0;
  const need = n => { if (o + n > cap) { cap = cap * 2 + n; const t = new Uint8Array(cap); t.set(out.subarray(0, o)); out = t; } };
  while (i < d.length) {
    const f = d[i++];
    for (let b = 7; b >= 0 && i < d.length; b--) {
      if (f >> b & 1) { need(1); out[o++] = d[i++]; }
      else {
        if (i + 1 >= d.length) { i = d.length; break; }
        const b0 = d[i], b1 = d[i + 1]; i += 2;
        const n = (b0 & 15) + 3; let p = o - ((b0 >> 4) << 8 | b1);
        need(n);
        for (let k = 0; k < n; k++, p++) out[o++] = p >= 0 ? out[p] : 0;
      }
    }
  }
  return out.slice(0, o);
}

/* ---------------- OKI 4-bit ADPCM (the arcade's MSM6295 and the X68000's MSM6258) ----------------
   -> Int16Array of 12-bit samples (-2048..2047). The arcade stores the high nibble first, the X68000 the low. */
const OKI_STEP = [16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190,
  209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552];
const OKI_IDX = [-1, -1, -1, -1, 2, 4, 6, 8];
function okiDecode(d, lowFirst) {
  const out = new Int16Array(d.length * 2); let s = 0, st = 0, o = 0;
  for (let i = 0; i < d.length; i++) for (let h = 0; h < 2; h++) {
    const n = (h === 0) === !!lowFirst ? d[i] & 15 : d[i] >> 4, ss = OKI_STEP[st];
    let diff = ss >> 3;
    if (n & 1) diff += ss >> 2;
    if (n & 2) diff += ss >> 1;
    if (n & 4) diff += ss;
    s = n & 8 ? s - diff : s + diff;
    if (s > 2047) s = 2047; else if (s < -2048) s = -2048;
    st += OKI_IDX[n & 7]; if (st < 0) st = 0; else if (st > 48) st = 48;
    out[o++] = s;
  }
  return out;
}
/* The arcade's voice ROM (18.11c + 19.12c): phrase k has an 8-byte entry at 8k: start (3 bytes), end (3 bytes). */
function okiPhrase(rom, k) {
  const s = rom[k * 8] << 16 | rom[k * 8 + 1] << 8 | rom[k * 8 + 2], e = rom[k * 8 + 3] << 16 | rom[k * 8 + 4] << 8 | rom[k * 8 + 5];
  if (!(s > 0 && s < e && e < rom.length)) return null;
  return okiDecode(rom.subarray(s, e + 1), false);
}

/* ---------------- Capcom's sequences ----------------
   song  : 1 byte (priority and flags) + 8 little-endian track pointers (0 = no track)
   track : 00-0F command, 20-3F a one-byte setting, 40-FF a note
   command parameters: 00 tempo, 01 x, 02 ptr, 03/04/05 count ptr (loops; count 0 = jump), 06, 07 x, 08 x, 09 x, 0A x,
                       0B x x, 0C instrument, 0D x, 0E x, 0F end of track */
const SEQ_PARAMS = [1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 2, 1, 1, 1, 0];
function parseSong(d, start) {
  const ptrs = [], instr = [], seen = new Uint8Array(d.length), todo = [];
  let end = start + 17, bad = 0;
  for (let k = 0; k < 8; k++) { const p = start + 1 + 2 * k, t = d[p] | d[p + 1] << 8; if (t) { ptrs.push(p); todo.push(t); } }
  while (todo.length) {
    let a = todo.pop();
    while (a < d.length && !seen[a]) {
      seen[a] = 1; const b = d[a];
      if (b >= 0x20) { a++; if (a > end) end = a; continue; }
      if (b >= 0x10) { bad++; a++; continue; }
      const n = SEQ_PARAMS[b];
      for (let q = a + 1; q <= a + n; q++) seen[q] = 1;
      if (b === 12) instr.push(a + 1);
      let a2 = a + 1 + n;
      if (b >= 2 && b <= 5) {
        ptrs.push(a2); seen[a2] = seen[a2 + 1] = 1; todo.push(d[a2] | d[a2 + 1] << 8); a2 += 2;
        if (b === 2 || d[a + 1] === 0) { if (a2 > end) end = a2; break; }
      }
      if (a2 > end) end = a2;
      if (b === 15) break;
      a = a2;
    }
  }
  ptrs.sort((x, y) => x - y);
  return { start, end, ptrs: ptrs.filter((p, i) => i === 0 || p !== ptrs[i - 1]), instr, bad };
}

/* ---------------- the X68000 game ---------------- */
const X68_SONGS = 0x1E4, X68_NSONGS = 0x1E1, X68_INSTR = 0x2E8;
function x68Open(dims) {                                     // dims: the three images, in any order
  const files = {};
  for (const d of dims) Object.assign(files, dimFiles(d));
  for (const n of ['STR.X', 'SHSOUND.SLD', 'MIX12.ADP', 'MIX22.ADP', 'SH15.ADP', 'SH26.ADP'])
    if (!files[n]) throw new Error('These are not the three disks of Strider Hiryu for the X68000 (' + n + ' is missing).');
  const snd = unpackSLD(files['SHSOUND.SLD']);
  const count = snd[X68_NSONGS] + 1, songs = [];
  for (let i = 0; i < count; i++) songs.push(snd[X68_SONGS + 2 * i] | snd[X68_SONGS + 2 * i + 1] << 8);
  return { files, snd, songs,
    song: i => songs[i] === songs[0] && i ? null : parseSong(snd, songs[i]),
    voice: name => { const f = files[name.toUpperCase() + '.ADP']; return f ? okiDecode(f, true) : null; } };
}

/* ---------------- the arcade game ----------------
   The sound program is one 64 KB ROM. Second revision (all the music): sth_09.12a of the Japanese sets.
   First revision (stages 3 and 5 play stage 1's music): 09.12b. Only the second is accepted. */
const ARC_SOUND = { 0x08D63519: 2, 0x2ED403BC: 1 };
function arcadeSoundRevision(rom) { return rom.length === 65536 ? ARC_SOUND[crc32(rom)] || 0 : 0; }
function arcadeOpen(soundRom, voiceRoms) {                   // voiceRoms: [18.11c, 19.12c]
  const rev = arcadeSoundRevision(soundRom);
  if (rev === 1) throw new Error('This is the first revision of the arcade sound program, which lacks part of the music. ' +
    'The second revision is needed (sth_09.12a, from the sets striderjr or striderua).');
  if (rev !== 2) throw new Error('This is not the sound program of Strider (arcade).');
  // LD HL,count ; LD DE,table ; LD B,A ; LD A,0 ; LD (F004),A
  let at = -1;
  for (let i = 0x100; i < 0x400; i++) if (soundRom[i] === 0x21 && soundRom[i + 3] === 0x11 && soundRom[i + 6] === 0x47 && soundRom[i + 7] === 0x3E &&
    soundRom[i + 9] === 0x32 && soundRom[i + 10] === 0x04 && soundRom[i + 11] === 0xF0) { at = i; break; }
  if (at < 0) throw new Error('Unexpected arcade sound program.');
  const cnt = soundRom[at + 1] | soundRom[at + 2] << 8, tab = soundRom[at + 4] | soundRom[at + 5] << 8, songs = [];
  for (let i = 0; i <= soundRom[cnt]; i++) songs.push(soundRom[tab + 2 * i] | soundRom[tab + 2 * i + 1] << 8);
  const oki = new Uint8Array(voiceRoms[0].length + voiceRoms[1].length);
  oki.set(voiceRoms[0]); oki.set(voiceRoms[1], voiceRoms[0].length);
  return { snd: soundRom, songs, song: i => songs[i] === songs[0] && i ? null : parseSong(soundRom, songs[i]), voice: k => okiPhrase(oki, k) };
}

const api = { crc32, dimFiles, unpackSLD, okiDecode, okiPhrase, parseSong, x68Open, arcadeOpen, arcadeSoundRevision };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StriderSources = api;
})(typeof self !== 'undefined' ? self : this);
