# Changelog

Each `## X.Y.Z` section becomes the description of the GitHub release vX.Y.Z (the release workflow copies it).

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
