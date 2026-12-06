# Changelog

Each `## X.Y.Z` section becomes the description of the GitHub release vX.Y.Z (the release workflow copies it).

## 0.17.3

- **Fix: backups failed and could block MIDI until the FM9 was restarted** (#4). The request for a stored preset was missing a byte, so the FM9 never sent it, and a range backup kept sending bad requests. Now:
  - the request is complete, so current-preset and range backups work;
  - nothing else is sent to the FM9 while a backup is arriving, and each request waits until the FM9 is quiet;
  - the system backup also finishes when the FM9 stops sending (some firmwares send no end marker);
  - a range backup stops if 3 presets in a row don't arrive.
  Thanks to @MyOrk64 for the report.
- **MIDI monitor: "decode parameters"** shows parameter messages, sent and received, as *block · parameter = value* (for example `Compressor 1 · Threshold = -20.0 dB`). Thanks to @MyOrk64 (PR #5).

## 0.17.2

- **Fix: User cab numbers were one lower than on the FM9** (#3). The Cab block showed User 3 when the FM9 and FM9-Edit showed User 4 (with the name of the wrong slot), and picking a User cab selected a neighbouring slot. User cabs now count from the same base as Factory and Legacy, so the number, the name and the slot picked match the FM9. Thanks to @MyOrk64 for the report.
- **MIDI monitor**: Copy button to copy the log to the clipboard. Thanks to @MyOrk64 (PR #2).

## 0.17.1

- **Type parameter values directly**: click the value next to a slider and type it. Enter (or leaving the field) applies it, Esc cancels. A decimal comma is accepted, values are kept within min/max, and the exact value is sent to the FM9. Invalid input flashes red and changes nothing. Thanks to @MyOrk64 (PR #1).
- A typed value gives way to the FM9's value when the parameter changes on the unit (scene, preset, pedal).
- The block graph redraws right after you type a value.

## 0.17.0

- **Live block graphs** that redraw while you turn the knobs (formulas ported from [Axis](https://github.com/sKuhLight/Axis), MIT):
  - Compressor, Gate and Multiband Comp transfer curves, with the FM9's live gain-reduction meters
  - LFO shapes: Chorus, Flanger, Phaser, Tremolo/Panner, Controllers LFO 1 + 2
  - Controllers ADSR envelopes, with the live position
  - Delay echo taps (mono, stereo, ping-pong, dual)
  - Reverb decay (Time and Pre-Delay)
  - Filter and Wah frequency response
- **Modifier editor**: curve graph with the live position of the source.
- **Graphic EQ** pages (GEQ block, Setup output EQs, Wah/Drive/Amp Graphic EQ pages) use vertical faders.
- **Big tuner**: full-screen tuner (⤢ in the tuner panel, Esc to close).
- Releases are now published automatically when the build finishes.

## 0.16.1

- Arch Linux package (`.pacman`) alongside the AppImage, `.deb` and `.rpm`.

## 0.16.0

- Preset and system backups (`.syx`): current preset, a range of presets, or the system settings.
- Linux packages: AppImage, `.deb` (Debian/Ubuntu/Mint) and `.rpm` (Fedora/openSUSE).
