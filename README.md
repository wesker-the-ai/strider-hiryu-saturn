# Strider Hiryu for Sega Saturn

An unofficial port of **Strider** (Capcom, 1989) to the Sega Saturn, made from the PlayStation release
that comes with *Strider 2* / *Strider Hiryu 2* (the disc **Strider (USA)**, SLUS-01142). Version 1.0.5.

Nothing of the game is distributed here. The repository holds a **web patcher**: it builds the Saturn disc
from your own PlayStation disc image, in your browser, and nothing is uploaded anywhere.

**Patcher: <https://wesker-the-ai.github.io/strider-hiryu-saturn/>**

## What you need

| | File | Size | CRC-32 |
|---|---|---|---|
| Required | `Strider (USA).bin`, the PlayStation disc with the first game (Redump: *Strider 2 (USA)*, disc *Strider*) | 74,109,168 | `DC6B772B` |
| Optional | Arcade sound program, second revision: `sth_09.12a` (MAME set `striderjr`) | 65,536 | `08D63519` |
| Optional | Arcade voice ROMs: `18.11c` and `19.12c` | 131,072 each | `4386BC80`, `444536D7` |
| Optional | The three disks of the Sharp X68000 version (`.dim`): System, Disk A, Disk B | 1,261,824 each | `60B25FD3`, `DCD43808`, `3289BDB4` |

The arcade ROMs can be given loose or inside a MAME `.zip` (a merged `strider.zip` works). The first
revision of the sound program (`09.12b`) is not used.

To play: a Sega Saturn with a **4 MB RAM cartridge** (without it the game tells you so and does not start), or an
emulator that provides one.

## Music

The PlayStation version's music is a recording of sampled instruments. With the optional files the patcher
replaces it; the "Sound Remix" music of the PlayStation version is never touched.

| You add | You get |
|---|---|
| Nothing | The game as it is on the PlayStation. |
| Arcade ROMs | The levels' music and TIME OVER played from the arcade's own data, and the two cinematics whose voices the PlayStation version cuts short (after stages 1 and 4) with the arcade's music and voices. |
| X68000 disks | All the music is the X68000 version's: levels, cinematics, game over, continue, ending and ranking. |
| Both | The X68000's music, with the arcade's voices in those two cinematics. |

## How to use it

1. Open the patcher and choose `Strider (USA).bin`.
2. Optionally add the arcade ROMs and/or the X68000 disks.
3. Choose where to save and press **Build**. It takes from half a minute to about two minutes, and every
   file is checked against its expected CRC-32 when it is done.

The result is laid out as Redump does: `Strider (v1.0.5).cue` with `Strider (v1.0.5) (Track 01).bin`
(MODE1/2352) and the audio tracks. Burn it as a CD, or use it with an optical drive emulator or an emulator.

The patcher also runs from a copy of the `docs` folder on your computer: open `index.html` and, if it
asks for it, choose `strider-hiryu-saturn-v1.0.5.patch`, which is next to it.

## Controls

| Button | Action |
|---|---|
| B | Attack |
| C | Jump |
| A | Slide (confirm in the menus) |
| Y | Rapid fire |
| Start + A + B + C | Back to the title |

Options and scores are saved in the console's own memory ("STRIDER", comment "SETTINGS"). The
PlayStation's vibration option is replaced by **ATTACK VOICE ON/OFF**.

## Known issues

- **SAROO**: not confirmed yet. It has been reported to run slowly, with black frames; see issue #1.
- In the busiest scenes some sprites flicker or the screen flashes black for a moment.
- A few instruments of the arcade and X68000 music are not as close to the original chip as the rest.

## Changes

- **1.0.5**: no change to the game. The timing screen also times writes to the video chip's memory, and the frame
  meter counts the graphics converted each second.
- **1.0.4**: no change to the game. The memory timing screen (**Z** held at start-up) also times the second CPU and
  both CPUs together, and on a SAROO holding **Y** at start-up tries the bus timing of the official firmware.
- **1.0.3**: no change to the game. **L+R** switches a frame meter on and off (frames per second and where the
  time goes), for the reports of slow play on SAROO.
- **1.0.2**: SAROO with the official firmware: the game no longer stops at start-up with `ERROR 8787` (it set the
  cartridge bus to Sega's timing, which that firmware's memory cannot follow; on a SAROO the timing is now left as
  the firmware set it). Holding **Z** while the game starts shows a memory timing screen, for reports.
- **1.0.1**: starts on SAROO (1.0 stopped with `ERROR 11BC`, "CD init failed"); the patcher's last message named
  the wrong `.cue` file in browsers that download a ZIP.
- **1.0**: first release.

## How it works

The game's PlayStation program is translated ahead of time into Saturn code (static recompilation), with
a small runtime that stands in for the PlayStation's hardware and libraries. The patch file contains only
that program and the port's own data; the graphics, sound and music are taken from your disc and
converted by the patcher (sound banks, voice tracks, the Capcom logo video, and the music of the arcade
and X68000 versions, played by an emulation of the Yamaha YM2151 and sampled into instruments).

## Credits and licences

- The patcher's FM synthesis follows [ymfm](https://github.com/aaronsgiles/ymfm) by Aaron Giles
  (BSD 3-Clause); the notice is in `docs/stfm_tables.js` and in `THIRD-PARTY-NOTICES.md`.
- The Saturn program is built with [libyaul](https://github.com/yaul-org/libyaul).
- The patcher's own code is under the MIT licence (`LICENSE`).

*Strider* is © Capcom and Moto Kikaku. This is a fan project, not affiliated with or endorsed by Capcom, Moto Kikaku or Sega.
