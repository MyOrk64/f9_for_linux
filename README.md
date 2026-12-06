# F9 for Linux

Open-source, vibe-coded Linux editor for the Fractal Audio FM9 over USB MIDI (SysEx). Edit presets, scenes, blocks, modifiers, setup, and IRs (only .syx for now) natively without Wine. Still a work in progress and far from perfect — PRs, bug reports, and code improvements are very welcome!

It talks to the unit the same way FM9-Edit does.

Interface in English, Português, Español and Français (⚙ Settings → Language).

> Not affiliated with or endorsed by Fractal Audio Systems. "FM9", "FM9-Edit", "Axe-Fx" and "Cab-Lab" are trademarks of their owners.

[Leia em português](README.pt.md)

## What it does (version 0.17.3)

What changed in each version: [CHANGELOG.md](CHANGELOG.md).


- **Presets**: list with names, search, change preset, rename, save, save a copy to another number.
- **Scenes**: switch (keys 1–8), rename.
- **Grid**: right-click menu like FM9-Edit (edit, move, bypass, channel, shunt, every block type), add and delete blocks, connect and remove cables (shunts are added automatically), move blocks anywhere, move whole rows and columns, drag and drop, copy and paste blocks with all their parameters.
- **Modifiers**: every parameter that accepts one has a light (lit when a modifier is attached); click it to attach, edit or remove a modifier (source, min/max, start/mid/end, slope, scale, offset, attack/release, damping, auto engage…).
- **Blocks**: bypass, channels A–D, full parameter editing with the same pages as FM9-Edit. The Parametric EQ has a response graph with draggable bands (drag = frequency/gain, mouse wheel = Q). Graphic EQ pages use vertical faders. Click the value next to a slider to type it (Enter applies, Esc cancels).
- **Live graphs** (inspired by Axis): compressor / gate / multiband transfer curves with the unit's live gain-reduction meters, LFO shapes (Chorus, Flanger, Phaser, Tremolo/Panner, Controllers LFO 1 + 2), ADSR envelopes with the live position, delay echo taps (mono, stereo, ping-pong, dual), reverb decay, Filter and Wah responses, and the modifier curve with the live source position. They redraw while you turn the knobs.
- **Big tuner**: full-screen tuner (⤢ in the tuner panel, Esc to close).
- **Cab block**: one-click IR picker for Factory, Legacy and User banks.
- **Setup** (global settings: Config, Audio/I/O, input levels, output EQs, MIDI/Remote) and **Controllers** (LFOs, ADSR, sequencer, envelope, scene controllers).
- **Backup**: save the current preset, a range of presets or all of them, and the system settings (global + foot controller) to `.syx` files.
- **IRs**: import User Cab `.syx` files directly to the unit (one or many, into empty slots).
- **Tempo**, **tuner**, **looper**, and a **MIDI monitor** (copy the log, or decode parameter messages into block · parameter = value).
- **Demo mode** with a simulated FM9, to try it without the unit.

### Block parameters, without Wine

The parameter descriptions are not shipped with the app (they belong to Fractal Audio). The app builds them on your computer:

1. Download the **FM9-Edit installer for Windows** from fractalaudio.com (the version that matches your firmware). It is never run.
2. Connect the FM9 and open **⚙ Settings → Set up block editing…** (or click any block).
3. Choose the installer and click **Read from the FM9**. The app unpacks FM9-Edit.exe from the installer by itself (LZMA, in the app), reads the page layouts from it, and reads the parameter ranges and option lists from the unit (about a minute). An installed FM9-Edit.exe or a .zip with it also works.

Repeat it after a firmware update. Users who already run FM9-Edit in Wine/Bottles can instead run `f9-linux-import`.

### What still needs FM9-Edit

- **`.wav` IRs**: Fractal converts `.wav` files with its own encoder inside FM9-Edit. The `f9-linux-wav` helper copies the files into the FM9-Edit bottle (Bottles) and opens the Wine Explorer so you can drag them into *Manage Cabs*. `.syx` IRs need no Wine at all.

## Download

Ready-made packages are on the [Releases](https://github.com/cp1975-byte/f9_for_linux/releases) page:

- **AppImage** — any distro: make it executable (`chmod +x F9-for-Linux-*.AppImage`) and run it.
- **.deb** — Debian, Ubuntu, Linux Mint: `sudo apt install ./F9-for-Linux-*.deb`
- **.rpm** — Fedora, openSUSE: `sudo dnf install ./F9-for-Linux-*.rpm`
- **.pacman** — Arch, Manjaro, EndeavourOS: `sudo pacman -U ./F9-for-Linux-*.pacman`

These include their own Chromium (Electron), so no browser is needed. You can also install from source:

## Install

Requirements: `python3` and any Chromium-based browser (Chromium, Chrome, Brave, Edge, Vivaldi — native, Snap or Flatpak). Web MIDI with SysEx is only available in Chromium.

```bash
git clone https://github.com/cp1975-byte/f9_for_linux.git
cd f9_for_linux
bash install.sh              # install or update (per user, no root)
bash install.sh --uninstall  # remove
```

This adds **F9 for Linux** to the applications menu and these commands to `~/.local/bin`:

| Command | What it does |
|---|---|
| `f9-linux` | opens the app |
| `f9-linux-import` | builds the block parameter descriptions from FM9-Edit running in Wine/Bottles (optional) |
| `f9-linux-wav file.wav …` | sends `.wav` IRs to FM9-Edit in Bottles (also in the file manager's *Open with* menu) |

## Settings on the FM9

- *Setup → MIDI/Remote → MIDI Channel*: must match the channel in the app's settings (1 by default).
- *Setup → MIDI/Remote → Send Realtime Sysex*: set to **All** so the tuner and tempo update in real time.

## Troubleshooting

- **No MIDI port found**: check the cable, then run `aconnect -l`; the FM9 should be listed.
- **MIDI access denied**: allow "MIDI devices" in the site permissions of the app window.
- **Port busy**: close FM9-Edit (Wine/Bottles) and any other app using the FM9.

## For developers

```
app/        the app (plain ES modules, no build step)
  protocol.js   SysEx framing and parsing
  device.js     FM9 connection and commands
  simulator.js  fake FM9 for demo mode and tests
  i18n.js       translations (generated from tools/translations.py)
  defsbuilder.js  builds the parameter descriptions from FM9-Edit (installer or .exe) + the unit
  lzma.js       LZMA decoder used to open the FM9-Edit installer
  menu.js       right-click menus
  backup.js     preset and system backups (.syx)
  blockgraphs.js  live block graphs (compressor, LFO, ADSR, delay, reverb, filter)
electron/     desktop window for the AppImage / deb / rpm packages
tools/      importer, .wav helper, translation source
tests/      node tests (core) and a Playwright UI test
docs/       protocol notes (Portuguese)
```

```bash
node tests/test_core.mjs
python3 -m http.server 17910 --directory app &
python3 tests/ui_test.py http://127.0.0.1:17910/ /tmp/shots
```

To add or fix a translation, edit `tools/translations.py` and run it to regenerate `app/i18n.js`.

Releases: bump `version` in `package.json`, add a `## X.Y.Z` section to `CHANGELOG.md` and the version to both READMEs, then run *Actions → release → Run workflow*. The packages are built and the release is published with the CHANGELOG section as its description.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).

The app ships no Fractal Audio data: block descriptions are built on each user's computer from their own FM9 and their own copy of FM9-Edit.
