// FM9 simulada: imita as respostas da pedaleira para o modo de demonstração e para os testes.
import { buildSysex, FN, QUERY, from14, to14, NUM_PRESETS, NUM_SCENES, checksum, FN_EDIT, EDIT, unpack35, pack35, u32ToFloat, floatToU32, packText, GRID, pack7, unpack7, colOf, rowOf, blockInfo } from './protocol.js';

const MODEL = 0x12;
const NAMES = [
  'Clean Machine', 'Plexi Crunch', 'Brown Sound', 'Glass Clean', 'Edge of Breakup', 'Modern Hi-Gain',
  'Tweed Blues', 'AC Chime', 'Ambient Swells', 'Funk Rhythm', 'Lead Singing', 'Doom Fuzz',
  'Country Twang', 'Shoegaze Wall', 'Jazz Box', 'Acoustic Sim', 'Dumble-ish Lead', 'Metal Rhythm',
];
const SCENES = ['Clean', 'Crunch', 'Rhythm', 'Lead', 'Ambient', 'Solo', 'Verse', 'Chorus'];
// in1, comp1, drive1, amp1, cab1, delay1, reverb1, chorus1, out1, wah1, volume1
const BASE_BLOCKS = [37, 46, 118, 58, 62, 70, 66, 78, 42, 94, 102];

class FakeFM9 {
  constructor(reply) {
    this.reply = reply;
    this.preset = 0;
    this.scene = 0;
    this.tempo = 120;
    this.looper = 0;
    this.bank = 0;
    this.tunerTimer = null;
    this.beatTimer = null;
    this.presets = Array.from({ length: NUM_PRESETS }, (_, n) => this.makePreset(n));
    this.startBeats();
  }

  makePreset(n) {
    const named = n < 60 || n % 7 === 0;
    const name = named ? `${NAMES[n % NAMES.length]}${n >= NAMES.length ? ' ' + (Math.floor(n / NAMES.length) + 1) : ''}` : '<EMPTY>';
    const blocks = BASE_BLOCKS.filter((id, i) => i < 9 || (n + i) % 3 === 0).map((id) => ({
      id,
      numChannels: id === 37 || id === 42 ? 1 : 4,
      channels: Array(NUM_SCENES).fill(0).map((_, s) => (id === 58 ? Math.min(3, Math.floor(s / 2)) : 0)),
      bypass: Array(NUM_SCENES).fill(false).map((_, s) => {
        if (id === 37 || id === 42 || id === 58 || id === 62) return false;
        if (id === 118) return s === 0 || s === 4;
        if (id === 70) return s < 3;
        if (id === 78) return s !== 4;
        return (s + id) % 4 === 0;
      }),
    }));
    return { name, blocks, sceneNames: SCENES.slice() };
  }

  // Definições de parâmetros simuladas: cada bloco tem 3 parâmetros (lista, knob e bypass).
  definition(command, block, param, value, d) {
    const head = [...d.slice(0, 6), ...pack35(0x1234), 0, 0];
    const bytes = (n) => new Uint8Array(n);
    if (command === 0x01) {
      const b = bytes(80);
      const dv = new DataView(b.buffer);
      dv.setUint32(0, block, true);
      dv.setUint32(28, block === 199 ? 0 : 3, true);
      const name = blockInfo(block).name;
      for (let i = 0; i < name.length && i < 31; i++) b[32 + i] = name.charCodeAt(i);
      return this.sx(FN_EDIT, [...head, ...to14(80), ...pack7(Array.from(b))]);
    }
    if (command === 0x1c) {
      const b = bytes(36);
      const dv = new DataView(b.buffer);
      const spec = [[16, 0, 2, 0x8000_0100], [49, 0, 10, 0], [224, 0, 1, 0x8000_0200]][param % 3];
      b[4] = spec[0];
      dv.setFloat32(8, spec[1], true);
      dv.setFloat32(12, spec[2], true);
      dv.setFloat32(20, 1, true);
      dv.setUint32(28, spec[3], true);
      return this.sx(FN_EDIT, [...head, ...to14(36), ...pack7(Array.from(b))]);
    }
    const text = ['TYPE A', 'TYPE B', 'TYPE C'][value] || `#${value}`;
    return this.sx(FN_EDIT, [...head, 0x20, 0, ...packText(text)]);
  }

  sx(fn, data) {
    this.reply(buildSysex(MODEL, fn, data));
  }

  nameBytes(name, len = 32) {
    const out = Array(len).fill(0x20);
    for (let i = 0; i < Math.min(len, name.length); i++) out[i] = name.charCodeAt(i) & 0x7f;
    return [...out, 0];
  }

  receive(bytes) {
    const st = bytes[0];
    if ((st & 0xf0) === 0xb0 && bytes[1] === 0) { this.bank = bytes[2]; return; }
    if ((st & 0xf0) === 0xc0) { this.preset = Math.min(NUM_PRESETS - 1, this.bank * 128 + bytes[1]); this.scene = 0; return; }
    if (st !== 0xf0 || bytes[4] !== MODEL) return; // outros modelos: sem resposta (como o aparelho real)
    const end = bytes.length - 2;
    if (checksum(bytes.slice(0, end)) !== bytes[end]) return;
    const fn = bytes[5];
    const d = bytes.slice(6, end);
    const p = this.presets[this.preset];
    switch (fn) {
      case 0x1f: { // conteúdo de um bloco: cabeçalho + 2 blocos de dados + fim
        const id = from14(d[0], d[1]);
        this.sx(0x74, [...to14(id), 0x6c, 0x02]);
        this.sx(0x75, Array.from({ length: 40 }, (_, i) => (id + i) & 0x7f));
        this.sx(0x75, Array.from({ length: 20 }, (_, i) => (i * 3) & 0x7f));
        return this.sx(0x76, [0x61]);
      }
      case 0x74: this.pasted = from14(d[0], d[1]); return;
      case 0x7a: this.irSlot = from14(d[0], d[1]); this.irChunks = 0; return this.sx(FN.MULTI_RESPONSE, [0x7a, 0]);
      case 0x7b: this.irChunks++; return this.sx(FN.MULTI_RESPONSE, [0x7b, 0]);
      case 0x7c:
        this.cabs = this.cabs || new Map();
        this.cabs.set(this.irSlot, `IR ${this.irChunks} blocks`);
        return this.sx(FN.MULTI_RESPONSE, [0x7c, 0]);
      case 0x75: case 0x76: return;
      case FN_EDIT: {
        const command = from14(d[0], d[1]), block = from14(d[2], d[3]), param = from14(d[4], d[5]);
        if (command === 0x4b) {
          const slot = unpack35(d.slice(6, 11));
          let name = (this.cabs && this.cabs.get(slot)) || (slot >= 2048 && slot < 2048 + 5 ? `Factory cab ${slot - 2047}` : '<EMPTY>');
          if (slot < 2048) name = `Cab ${slot < 1024 ? 'F1' : 'F2'} ${(slot % 1024) + 1}`;
          else if (slot >= 3072) name = slot < 3072 + 20 ? `Legacy cab ${slot - 3071}` : '';
          return this.sx(FN_EDIT, [...d.slice(0, 6), ...pack35(1), 0, 0, ...to14(32), ...pack7(Array.from({ length: 32 }, (_, i) => (i < name.length ? name.charCodeAt(i) : 0x20)))]);
        }
        if (command === 0x28 || command === 0x2b) {
          const name = String.fromCharCode(...unpack7(d.slice(15)).slice(0, 32)).trimEnd();
          if (command === 0x28) this.presets[this.preset].name = name;
          else if (param < 8) this.presets[this.preset].sceneNames[param] = name;
          return this.sx(FN_EDIT, [...d.slice(0, 6), ...pack35(0x3f48b2f2 >>> 0), 0, 0, 0, 0]);
        }
        if (command === 0x01 || command === 0x1c || command === 0x1f) return this.definition(command, block, param, unpack35(d.slice(6, 11)), d);
        if (command === 0x39 || command === 0x3a) { // modifiers: ver/criar o modifier de um parâmetro
          this.mods = this.mods || new Map();
          const key = `${this.preset}:${block}:${param}`;
          if (command === 0x3a && !this.mods.has(key)) {
            const used = new Set([...this.mods.entries()].filter(([k]) => k.startsWith(`${this.preset}:`)).map(([, v]) => v));
            let slot = 3;
            while (used.has(slot) && slot < 35) slot++;
            if (slot < 35) this.mods.set(key, slot);
          }
          return this.sx(FN_EDIT, [...d.slice(0, 6), ...pack35(this.mods.get(key) || 0), 0, 0, 0, 0]);
        }
        if (command === EDIT.SET_RAW && block >= 3 && block < 35 && param === 0 && u32ToFloat(unpack35(d.slice(6, 11))) === 0 && this.mods) {
          for (const [k, v] of this.mods) if (v === block && k.startsWith(`${this.preset}:`)) this.mods.delete(k); // Source = NONE
        }
        if (Object.values(GRID).includes(command)) return this.gridOp(command, block, unpack35(d.slice(6, 11)), unpack7(d.slice(15)));
        const key = `${this.preset}:${this.scene}:${block}:${param}`;
        this.edit = this.edit || new Map();
        let cur = this.edit.get(key) ?? { v: ((block * 7 + param * 13) % 100) / 100, raw: null };
        const f = u32ToFloat(unpack35(d.slice(6, 11)));
        if (command === EDIT.SET_NORM) cur = { v: Math.max(0, Math.min(1, f)), raw: null };
        else if (command === EDIT.SET_RAW) cur = { v: Math.min(1, block === 62 && param >= 4 ? f / 1023 : param <= 1 && block === 62 ? f / 4 : f / 10), raw: f };
        this.edit.set(key, cur);
        const text = cur.raw !== null ? String(cur.raw) : (cur.v * 10).toFixed(2);
        return this.sx(FN_EDIT, [...d.slice(0, 6), ...pack35(floatToU32(cur.v)), 0, 0, 0x20, 0, ...packText(text)]);
      }
      case 0x03: { // backup de um preset: 0x77 + 8 × 0x78 + 0x79 (conteúdo inventado, tamanhos reais)
        if (d.length !== 3 || d[2] !== 0) break; // o pedido tem 3 bytes: nº alto, nº baixo, 0
        const n = (d[0] << 7) | d[1];
        this.sx(0x77, [0, (n >> 7) & 0x7f, n & 0x7f, 0, 0]);
        for (let c = 0; c < 8; c++) this.sx(0x78, Array.from({ length: 3074 }, (_, i) => (i * 7 + c + n) & 0x7f));
        this.sx(0x79, [1, 2, 3]);
        break;
      }
      case 0x43: { // backup do sistema: 0x51 + 4 × 0x52 + 0x53 (encurtado)
        this.sx(0x51, [0, 0x20, 0]);
        for (let c = 0; c < 4; c++) this.sx(0x52, Array.from({ length: 3074 }, (_, i) => (i + c) & 0x7f));
        if (!this.noSystemFooter) this.sx(0x53, [0, 0, 0]);
        break;
      }
      case FN.FIRMWARE:
        return this.sx(FN.FIRMWARE, [12, 0, 0, 1, 4, 0, 0]);
      case FN.PRESET_INFO: {
        const n = d[0] === QUERY && d[1] === QUERY ? this.preset : from14(d[0], d[1]);
        return this.sx(FN.PRESET_INFO, [...to14(n), ...this.nameBytes(this.presets[n].name)]);
      }
      case FN.SCENE_INFO: {
        const s = d[0] === QUERY ? this.scene : d[0];
        return this.sx(FN.SCENE_INFO, [s, ...this.nameBytes(p.sceneNames[s])]);
      }
      case FN.SCENE:
        if (d[0] !== QUERY) this.scene = d[0] & 7;
        return this.sx(FN.SCENE, [this.scene]);
      case FN.STATUS_DUMP: {
        const out = [];
        for (const b of p.blocks) {
          const status = (b.bypass[this.scene] ? 1 : 0) | (b.channels[this.scene] << 1) | (b.numChannels << 4);
          out.push(...to14(b.id), status);
        }
        return this.sx(FN.STATUS_DUMP, out);
      }
      case FN.BYPASS: {
        const b = p.blocks.find((x) => x.id === from14(d[0], d[1]));
        if (b) b.bypass[this.scene] = !!d[2];
        return this.sx(FN.MULTI_RESPONSE, [FN.BYPASS, 0]);
      }
      case FN.CHANNEL: {
        const b = p.blocks.find((x) => x.id === from14(d[0], d[1]));
        if (b && d[2] < b.numChannels) b.channels[this.scene] = d[2];
        return this.sx(FN.MULTI_RESPONSE, [FN.CHANNEL, 0]);
      }
      case FN.TEMPO:
        if (!(d[0] === QUERY && d[1] === QUERY)) { this.tempo = from14(d[0], d[1]); this.startBeats(); }
        return this.sx(FN.TEMPO, to14(this.tempo));
      case FN.TAP:
        this.tempo = 100 + Math.floor(Math.random() * 40);
        this.startBeats();
        return;
      case FN.TUNER:
        clearInterval(this.tunerTimer);
        if (d[0] === 1) {
          let t = 0;
          this.tunerTimer = setInterval(() => {
            t += 1;
            const fine = Math.max(0, Math.min(127, Math.round(63 + 30 * Math.sin(t / 8))));
            this.sx(FN.TUNER, [7, 5, fine]); // E na 6.ª corda
          }, 100);
        }
        return;
      case FN.LOOPER: {
        if (d[0] !== QUERY) {
          const bits = [1, 2, 0, 8, 16, 32][d[0]] || 0;
          if (d[0] === 2) this.looper = 0; else this.looper ^= bits;
        }
        return this.sx(FN.LOOPER, [this.looper]);
      }
    }
  }

  // grelha: 84 células {block, inputs}; começa com In1 -> Amp1 -> Cab1 -> Out1 na linha 3
  gridOf(n) {
    const p = this.presets[n];
    if (!p.grid) {
      p.grid = Array.from({ length: 84 }, () => ({ block: 0, inputs: 0 }));
      const put = (col, row, block, inputs) => { p.grid[col * 6 + row] = { block, inputs }; };
      put(0, 2, 37, 0); put(2, 2, 58, 4); put(4, 2, 62, 4); put(6, 2, 70, 4); put(8, 2, 42, 4);
      put(1, 2, 1024, 4); put(3, 2, 1025, 4); put(5, 2, 1026, 4); put(7, 2, 1027, 4);
    }
    return p.grid;
  }

  gridOp(command, block, v, data) {
    const g = this.gridOf(this.preset);
    const ack = (code) => this.sx(FN_EDIT, [...to14(command), ...to14(block), 0, 0, ...pack35(code), 0, 0, 0, 0]);
    switch (command) {
      case GRID.PRESET_DATA: {
        const buf = new Array(640).fill(0);
        const name = this.presets[this.preset].name;
        for (let i = 0; i < 32; i++) buf[16 + i] = i < name.length ? name.charCodeAt(i) : 0x20;
        g.forEach((c, i) => { const o = 304 + i * 4; buf[o] = c.block & 0xff; buf[o + 1] = c.block >> 8; buf[o + 2] = c.inputs; });
        return this.sx(FN_EDIT, [...to14(command), 0, 0, 0, 0, ...pack35(0), 0, 0, ...to14(640), ...pack7(buf)]);
      }
      case GRID.SELECT: this.selected = v; return this.sx(FN_EDIT, [...to14(command), 0, 0, 0, 0, ...pack35(v), 0, 0, 0, 0]);
      case GRID.PLACE:
        if (g.some((c) => c.block === block)) return ack(1);
        g[v] = { block, inputs: g[v].block ? g[v].inputs : 0 };
        return ack(0);
      case GRID.DELETE: g[v] = { block: 0, inputs: 0 };
        if (colOf(v) < 13) for (let r = 0; r < 6; r++) g[v + 6 - rowOf(v) + r].inputs &= ~(1 << rowOf(v));
        return ack(0x6a);
      case GRID.CABLE: {
        const [from, to] = data;
        if (v === 1) g[to].inputs |= 1 << rowOf(from); else g[to].inputs &= ~(1 << rowOf(from));
        return ack(0x6a);
      }
      case GRID.MOVE: {
        const sel = this.selected;
        if (v <= 3) {
          const dest = [sel - 6, sel + 6, sel - 1, sel + 1][v];
          const ok = v === 0 ? colOf(sel) > 0 : v === 1 ? colOf(sel) < 13 : v === 2 ? rowOf(sel) > 0 : rowOf(sel) < 5;
          if (ok && !g[dest].block) { g[dest] = g[sel]; g[sel] = { block: 0, inputs: 0 }; }
        } else if (v <= 5) { // trocar a coluna com a vizinha
          const c = colOf(sel), d = v === 4 ? c - 1 : c + 1;
          if (d >= 0 && d < 14) for (let r = 0; r < 6; r++) { const a = c * 6 + r, b = d * 6 + r; [g[a], g[b]] = [g[b], g[a]]; }
        } else { // trocar a linha com a vizinha
          const r = rowOf(sel), d = v === 6 ? r - 1 : r + 1;
          if (d >= 0 && d < 6) for (let c = 0; c < 14; c++) { const a = c * 6 + r, b = c * 6 + d; [g[a], g[b]] = [g[b], g[a]]; }
        }
        return ack(0);
      }
      case GRID.SAVE: this.saved = v; return ack(0x6a);
    }
  }

  startBeats() {
    clearInterval(this.beatTimer);
    this.beatTimer = setInterval(() => this.sx(FN.TAP, []), 60000 / this.tempo);
  }

  stop() {
    clearInterval(this.beatTimer);
    clearInterval(this.tunerTimer);
  }
}

// Objeto com a mesma forma que o MIDIAccess do navegador.
export function createFakeMIDIAccess() {
  const input = { id: 'sim-in', name: 'FM9 (simulated)', onmidimessage: null };
  const fm9 = new FakeFM9((bytes) => {
    setTimeout(() => input.onmidimessage && input.onmidimessage({ data: Uint8Array.from(bytes) }), 3);
  });
  const output = { id: 'sim-out', name: 'FM9 (simulated)', send: (data) => fm9.receive(Array.from(data)) };
  return {
    inputs: new Map([[input.id, input]]),
    outputs: new Map([[output.id, output]]),
    onstatechange: null,
    sysexEnabled: true,
    _fm9: fm9,
  };
}
