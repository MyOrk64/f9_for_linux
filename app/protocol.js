import { t } from './i18n.js';
// Protocolo SysEx da Fractal Audio (família Axe-Fx III / FM3 / FM9).
// Baseado na especificação pública "Axe-Fx III MIDI for Third-Party Devices".
//
// Formato de todas as mensagens:
//   F0 00 01 74 <modelo> <função> <dados...> <checksum> F7
// checksum = XOR de todos os bytes desde F0 até ao último byte de dados, & 0x7F.

export const MANUFACTURER = [0x00, 0x01, 0x74];

export const MODELS = {
  0x10: 'Axe-Fx III',
  0x11: 'FM3',
  0x12: 'FM9',
};
export const DEFAULT_MODEL = 0x12; // FM9

export const FN = {
  FIRMWARE: 0x08,
  BYPASS: 0x0a,
  CHANNEL: 0x0b,
  SCENE: 0x0c,
  PRESET_INFO: 0x0d,
  SCENE_INFO: 0x0e,
  LOOPER: 0x0f,
  TAP: 0x10,
  TUNER: 0x11,
  STATUS_DUMP: 0x13,
  TEMPO: 0x14,
  MULTI_RESPONSE: 0x64,
};

export const QUERY = 0x7f;
export const NUM_SCENES = 8;
export const NUM_PRESETS = 512; // FM9: 512 presets (4 bancos de 128)
export const CHANNEL_NAMES = ['A', 'B', 'C', 'D'];
export const NOTE_NAMES = ['A', 'B♭', 'B', 'C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭'];
export const LOOPER_BUTTONS = { record: 0, play: 1, undo: 2, once: 3, reverse: 4, half: 5 };
export const LOOPER_BITS = { record: 1, play: 2, overdub: 4, once: 8, reverse: 16, half: 32 };

// ---------------------------------------------------------------------------
// Identificadores dos blocos (ordem da especificação). Na nomenclatura interna
// da Fractal, o bloco "Amp" chama-se DISTORT e o "Drive" chama-se FUZZ.
// ---------------------------------------------------------------------------
const FAMILIES = [
  ['COMP', 'Compressor', 'Comp'],
  ['GEQ', 'Graphic EQ', 'GEQ'],
  ['PEQ', 'Parametric EQ', 'PEQ'],
  ['AMP', 'Amp', 'Amp'],
  ['CAB', 'Cab', 'Cab'],
  ['REVERB', 'Reverb', 'Rev'],
  ['DELAY', 'Delay', 'Dly'],
  ['MULTITAP', 'Multitap Delay', 'MTD'],
  ['CHORUS', 'Chorus', 'Cho'],
  ['FLANGER', 'Flanger', 'Flg'],
  ['ROTARY', 'Rotary', 'Rot'],
  ['PHASER', 'Phaser', 'Pha'],
  ['WAH', 'Wah', 'Wah'],
  ['FORMANT', 'Formant', 'For'],
  ['VOLUME', 'Volume/Pan', 'Vol'],
  ['TREMOLO', 'Tremolo/Panner', 'Trm'],
  ['PITCH', 'Pitch', 'Pit'],
  ['FILTER', 'Filter', 'Fil'],
  ['DRIVE', 'Drive', 'Drv'],
  ['ENHANCER', 'Enhancer', 'Enh'],
  ['MIXER', 'Mixer', 'Mix'],
  ['SYNTH', 'Synth', 'Syn'],
  ['VOCODER', 'Vocoder', 'Voc'],
  ['MEGATAP', 'Megatap Delay', 'Meg'],
  ['CROSSOVER', 'Crossover', 'Xov'],
  ['GATE', 'Gate/Expander', 'Gte'],
  ['RINGMOD', 'Ring Modulator', 'Rng'],
  ['MULTICOMP', 'Multiband Comp', 'MBC'],
  ['TENTAP', 'Ten-Tap Delay', 'TTD'],
  ['RESONATOR', 'Resonator', 'Res'],
  ['LOOPER', 'Looper', 'Lpr'],
  ['TONEMATCH', 'Tone Match', 'TMa'],
  ['RTA', 'RTA', 'RTA'],
  ['PLEX', 'Plex Delay', 'Plx'],
  ['FBSEND', 'Feedback Send', 'Snd'],
  ['FBRETURN', 'Feedback Return', 'Rtn'],
];

function buildBlockTable() {
  const t = new Map();
  const add = (id, key, name, short, category) => t.set(id, { id, key, name, short, category });
  add(1, 'GLOBAL', 'Global', 'Glb', 'system');
  for (let i = 0; i < 32; i++) add(3 + i, `MODIFIER${i + 1}`, `Modifier ${i + 1}`, `Mod${i + 1}`, 'modifier');
  add(2, 'CONTROL', 'Controllers', 'Ctl', 'system');
  add(35, 'TUNER', 'Tuner', 'Tun', 'system');
  add(36, 'IRCAPTURE', 'IR Capture', 'IRC', 'system');
  for (let i = 0; i < 4; i++) add(37 + i, `INPUT${i + 1}`, `Input ${i + 1}`, `In${i + 1}`, 'io');
  add(41, 'INPUT5', 'Input USB', 'InU', 'io');
  for (let i = 0; i < 4; i++) add(42 + i, `OUTPUT${i + 1}`, `Output ${i + 1}`, `Out${i + 1}`, 'io');
  let id = 46;
  for (const [key, name, short] of FAMILIES) {
    for (let i = 1; i <= 4; i++) add(id++, `${key}${i}`, `${name} ${i}`, `${short}${i}`, key.toLowerCase());
  }
  add(id++, 'MIDIBLOCK', 'Scene MIDI', 'MID', 'system');
  for (let i = 1; i <= 4; i++) add(id++, `MULTIPLEXER${i}`, `Multiplexer ${i}`, `Mux${i}`, 'multiplexer');
  for (let i = 1; i <= 4; i++) add(id++, `IRPLAYER${i}`, `IR Player ${i}`, `IRP${i}`, 'irplayer');
  add(id++, 'FOOTCONTROLLER', 'Foot Controller', 'FC', 'system');
  add(id++, 'PRESET_FC', 'Preset FC', 'PFC', 'system');
  return t;
}
export const BLOCKS = buildBlockTable();

export function blockInfo(id) {
  return BLOCKS.get(id) || { id, key: `ID${id}`, name: `Block #${id}`, short: `#${id}`, category: 'unknown' };
}

// ---------------------------------------------------------------------------
// Codificação
// ---------------------------------------------------------------------------
export function checksum(bytes) {
  let sum = 0;
  for (const b of bytes) sum ^= b;
  return sum & 0x7f;
}

export function to14(n) {
  return [n & 0x7f, (n >> 7) & 0x7f];
}

export function from14(lsb, msb) {
  return (lsb & 0x7f) | ((msb & 0x7f) << 7);
}

export function buildSysex(model, fn, data = []) {
  const body = [0xf0, ...MANUFACTURER, model & 0x7f, fn & 0x7f, ...data.map((b) => b & 0x7f)];
  return [...body, checksum(body), 0xf7];
}

export const cmd = {
  firmware: (m) => buildSysex(m, FN.FIRMWARE),
  presetInfo: (m, n = null) => buildSysex(m, FN.PRESET_INFO, n === null ? [QUERY, QUERY] : to14(n)),
  sceneInfo: (m, s = null) => buildSysex(m, FN.SCENE_INFO, [s === null ? QUERY : s]),
  getScene: (m) => buildSysex(m, FN.SCENE, [QUERY]),
  setScene: (m, s) => buildSysex(m, FN.SCENE, [s]),
  statusDump: (m) => buildSysex(m, FN.STATUS_DUMP),
  setBypass: (m, id, bypassed) => buildSysex(m, FN.BYPASS, [...to14(id), bypassed ? 1 : 0]),
  setChannel: (m, id, ch) => buildSysex(m, FN.CHANNEL, [...to14(id), ch]),
  getTempo: (m) => buildSysex(m, FN.TEMPO, [QUERY, QUERY]),
  setTempo: (m, bpm) => buildSysex(m, FN.TEMPO, to14(bpm)),
  tap: (m) => buildSysex(m, FN.TAP),
  tuner: (m, on) => buildSysex(m, FN.TUNER, [on ? 1 : 0]),
  getLooper: (m) => buildSysex(m, FN.LOOPER, [QUERY]),
  looperButton: (m, b) => buildSysex(m, FN.LOOPER, [b]),
};

// Mudança de preset por MIDI normal: CC0 (banco) + Program Change.
export function presetChangeMessages(number, midiChannel = 1) {
  const ch = (midiChannel - 1) & 0x0f;
  return [
    [0xb0 | ch, 0x00, Math.floor(number / 128) & 0x7f],
    [0xc0 | ch, number % 128],
  ];
}

// ---------------------------------------------------------------------------
// Descodificação
// ---------------------------------------------------------------------------
function readName(bytes, start, end) {
  let s = '';
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if (b === 0) break;
    s += String.fromCharCode(b);
  }
  return s.trimEnd();
}

export function isFractalSysex(bytes) {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xf0 &&
    bytes[1] === MANUFACTURER[0] &&
    bytes[2] === MANUFACTURER[1] &&
    bytes[3] === MANUFACTURER[2] &&
    bytes[bytes.length - 1] === 0xf7
  );
}

// Devolve um objeto {type, model, ...} ou null se a mensagem não for da Fractal.
export function parseSysex(input) {
  const bytes = Array.from(input);
  if (!isFractalSysex(bytes)) return null;
  const model = bytes[4];
  const fn = bytes[5];
  const end = bytes.length - 2; // índice do checksum
  const cs = bytes[end];
  const checksumOk = checksum(bytes.slice(0, end)) === cs;
  const base = { model, fn, checksumOk };

  switch (fn) {
    case FN.FIRMWARE:
      return { ...base, type: 'firmware', major: bytes[6], minor: bytes[7] };
    case FN.PRESET_INFO:
      return { ...base, type: 'presetInfo', number: from14(bytes[6], bytes[7]), name: readName(bytes, 8, end) };
    case FN.SCENE_INFO:
      return { ...base, type: 'sceneInfo', scene: bytes[6], name: readName(bytes, 7, end) };
    case FN.SCENE:
      return { ...base, type: 'scene', scene: bytes[6] };
    case FN.STATUS_DUMP: {
      const blocks = [];
      for (let i = 6; i + 2 < end; i += 3) {
        const id = from14(bytes[i], bytes[i + 1]);
        const st = bytes[i + 2];
        blocks.push({
          id,
          bypassed: !!(st & 0x01),
          channel: (st >> 1) & 0x03,
          numChannels: (st >> 4) & 0x07,
        });
      }
      return { ...base, type: 'statusDump', blocks };
    }
    case FN.BYPASS:
      return { ...base, type: 'bypass', id: from14(bytes[6], bytes[7]), bypassed: !!bytes[8] };
    case FN.CHANNEL:
      return { ...base, type: 'channel', id: from14(bytes[6], bytes[7]), channel: bytes[8] };
    case FN.TEMPO:
      return { ...base, type: 'tempo', bpm: from14(bytes[6], bytes[7]) };
    case FN.TAP:
      return { ...base, type: 'tap' };
    case FN.TUNER:
      return { ...base, type: 'tuner', note: bytes[6], string: bytes[7], fine: bytes[8] };
    case FN.LOOPER:
      return { ...base, type: 'looper', status: bytes[6] };
    case FN_DUMP.START:
      return { ...base, type: 'dump', part: 'start', block: from14(bytes[6], bytes[7]), bytes };
    case FN_DUMP.DATA:
      return { ...base, type: 'dump', part: 'data', bytes };
    case FN_DUMP.END:
      return { ...base, type: 'dump', part: 'end', bytes };
    case FN_EDIT:
      return bytes.length >= 23 ? parseEdit(bytes, base, end) : { ...base, type: 'unknown', data: bytes.slice(6, end) };
    case FN.MULTI_RESPONSE:
      return { ...base, type: 'multiResponse', forFn: bytes[6], code: bytes[7] };
    default:
      return { ...base, type: 'unknown', data: bytes.slice(6, end) };
  }
}

// ---------------------------------------------------------------------------
// Edição de parâmetros (função 0x01; descoberto a partir de capturas USB — ver docs/PROTOCOLO.md)
//   F0 00 01 74 <m> 01  cmd(14b) bloco(14b) param(14b) valor(5×7 bits, LSB primeiro) 00 00 00 00  cs F7
// ---------------------------------------------------------------------------
export const FN_EDIT = 0x01;
export const EDIT = { GET: 0x1a, SET_NORM: 0x52, SET_RAW: 0x09 };

const f32buf = new DataView(new ArrayBuffer(4));
export function floatToU32(f) { f32buf.setFloat32(0, f, true); return f32buf.getUint32(0, true); }
export function u32ToFloat(u) { f32buf.setUint32(0, u >>> 0, true); return f32buf.getFloat32(0, true); }

export function pack35(u) {
  u >>>= 0;
  return [u & 0x7f, (u >>> 7) & 0x7f, (u >>> 14) & 0x7f, (u >>> 21) & 0x7f, (u >>> 28) & 0x0f];
}
export function unpack35(b) {
  return ((b[0] & 0x7f) | ((b[1] & 0x7f) << 7) | ((b[2] & 0x7f) << 14) | ((b[3] & 0x7f) << 21) | ((b[4] & 0x0f) << 28)) >>> 0;
}

// Texto empacotado em 7 bits, MSB primeiro (8 bits por carácter), terminado em 0.
export function unpackText(bytes) {
  let acc = 0, n = 0, s = '';
  for (const b of bytes) {
    acc = ((acc << 7) | (b & 0x7f)) & 0x7fff;
    n += 7;
    if (n >= 8) {
      n -= 8;
      const c = (acc >> n) & 0xff;
      if (c === 0) return s;
      s += String.fromCharCode(c);
    }
  }
  return s;
}
export function packText(str, nbytes = 37) {
  const bits = [];
  for (const ch of str + '\0') { const c = ch.charCodeAt(0) & 0xff; for (let i = 7; i >= 0; i--) bits.push((c >> i) & 1); }
  const out = [];
  for (let i = 0; i < bits.length; i += 7) {
    let v = 0;
    for (let j = 0; j < 7; j++) v = (v << 1) | (bits[i + j] || 0);
    out.push(v);
  }
  while (out.length < nbytes) out.push(0);
  return out.slice(0, nbytes);
}

export function buildEdit(model, command, block, param, valueU32 = 0) {
  return buildSysex(model, FN_EDIT, [...to14(command), ...to14(block), ...to14(param), ...pack35(valueU32), 0, 0, 0, 0]);
}

export const editCmd = {
  get: (m, block, param) => buildEdit(m, EDIT.GET, block, param, 0),
  setNorm: (m, block, param, v) => buildEdit(m, EDIT.SET_NORM, block, param, floatToU32(Math.max(0, Math.min(1, v)))),
  setRaw: (m, block, param, v) => buildEdit(m, EDIT.SET_RAW, block, param, floatToU32(v)),
};

// ---------------------------------------------------------------------------
// Grelha (14 colunas × 6 linhas). Células numeradas por coluna: célula = coluna*6 + linha.
// ---------------------------------------------------------------------------
export const GRID_COLS = 14;
export const GRID_ROWS = 6;
export const SHUNT_BASE = 1024; // IDs dos blocos "shunt" (passagem de cabo)
export const GRID = {
  PRESET_DATA: 0x2e, SELECT: 0x30, PLACE: 0x32, DELETE: 0x33, CABLE: 0x35, MOVE: 0x36, SAVE: 0x26,
};

// Valores do comando MOVE (0x36), aplicados à célula escolhida com SELECT.
// 0 e 4–7 confirmados em capturas; 1–3 deduzidos pela mesma ordem (esq., dir., cima, baixo).
export const MOVE = {
  left: 0, right: 1, up: 2, down: 3,                 // só o bloco
  colLeft: 4, colRight: 5, rowUp: 6, rowDown: 7,     // coluna/linha inteira
};
export const MOVE_STEP = { left: -6, right: 6, up: -1, down: 1 };
export const cellOf = (col, row) => col * GRID_ROWS + row;
export const colOf = (cell) => Math.floor(cell / GRID_ROWS);
export const rowOf = (cell) => cell % GRID_ROWS;

// 8 bits -> 7 bits, MSB primeiro (o mesmo empacotamento dos textos)
export function pack7(bytes) {
  const out = [];
  let acc = 0, n = 0;
  for (const b of bytes) {
    acc = (acc << 8) | (b & 0xff);
    n += 8;
    while (n >= 7) { n -= 7; out.push((acc >> n) & 0x7f); }
    acc &= (1 << n) - 1;
  }
  if (n > 0) out.push((acc << (7 - n)) & 0x7f);
  return out;
}
export function unpack7(bytes) {
  const out = [];
  let acc = 0, n = 0;
  for (const b of bytes) {
    acc = ((acc << 7) | (b & 0x7f)) & 0x7fff;
    n += 7;
    if (n >= 8) { n -= 8; out.push((acc >> n) & 0xff); }
  }
  return out;
}

// Mensagem de edição com dados extra: os 4 bytes depois do valor levam o tamanho dos dados (14 bits em [2..3]).
export function buildEditData(model, command, block, param, valueU32, data) {
  const packed = pack7(data);
  return buildSysex(model, FN_EDIT, [...to14(command), ...to14(block), ...to14(param), ...pack35(valueU32), 0, 0, ...to14(data.length), ...packed]);
}

export const gridCmd = {
  read: (m) => buildEdit(m, GRID.PRESET_DATA, 0, 0, 0),
  select: (m, cell) => buildEdit(m, GRID.SELECT, 0, 0, cell),
  place: (m, block, cell) => buildEdit(m, GRID.PLACE, block, 0, cell),
  remove: (m, cell) => buildEdit(m, GRID.DELETE, 0, 0, cell),
  connect: (m, from, to) => buildEditData(m, GRID.CABLE, 0, 0, 1, [from, to]),
  disconnect: (m, from, to) => buildEditData(m, GRID.CABLE, 0, 0, 2, [from, to]),
  move: (m, dir) => buildEdit(m, GRID.MOVE, 0, 0, dir),
  moveBlock: (m, d) => buildEdit(m, GRID.MOVE, 0, 0, MOVE[d]),
  save: (m, preset) => buildEdit(m, GRID.SAVE, 0, 0, preset),
};

// Dados do preset (resposta a 0x2E): nome em [16..48), grelha em [304..640).
export function parsePresetData(data) {
  let name = '';
  for (let i = 16; i < 48 && data[i]; i++) name += String.fromCharCode(data[i]);
  const cells = [];
  for (let cell = 0; cell < GRID_COLS * GRID_ROWS; cell++) {
    const o = 304 + cell * 4;
    const block = (data[o] | (data[o + 1] << 8)) || 0;
    const mask = data[o + 2] || 0;
    cells.push({ cell, block, inputs: block ? mask : 0 });
  }
  return { name: name.trimEnd(), cells };
}

function parseEdit(bytes, base, end) {
  const command = from14(bytes[6], bytes[7]);
  const block = from14(bytes[8], bytes[9]);
  const param = from14(bytes[10], bytes[11]);
  const u32 = unpack35(bytes.slice(12, 17));
  if (command === GRID.PRESET_DATA && end > 21) {
    return { ...base, type: 'presetData', ...parsePresetData(unpack7(bytes.slice(21, end))) };
  }
  if (command === GRID.SELECT || command === GRID.PLACE || command === GRID.DELETE || command === GRID.CABLE
      || command === GRID.MOVE || command === GRID.SAVE) {
    return { ...base, type: 'gridAck', command, block, code: u32 };
  }
  const text = end > 21 ? unpackText(bytes.slice(21, end)).trimEnd() : '';
  const msg = { ...base, type: 'edit', command, block, param, u32, value: u32ToFloat(u32), text };
  if (end > 21 && (command === DEFS.BLOCK_INFO || command === DEFS.PARAM_DEF)) {
    msg.data = unpack7(bytes.slice(21, end)).slice(0, from14(bytes[19], bytes[20]));
  }
  return msg;
}

// Afinador: fine 0..127 com 63 no centro. Converte para cêntimos (aprox. ±50).
export function tunerCents(fine) {
  return Math.round(((fine - 63) / 63) * 50);
}

export function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

// O FM9-Edit (e a pedaleira, conforme o Setup) pode numerar os presets a partir de 1.
let presetOffset = 1;
export function setPresetOffset(o) { presetOffset = o ? 1 : 0; }
export function getPresetOffset() { return presetOffset; }
export function presetLabel(n) {
  return String(n + presetOffset).padStart(3, '0');
}

// ---------------------------------------------------------------------------
// Nomes, guardar cópia e cópia de blocos (capturas de 26-11-2026)
// ---------------------------------------------------------------------------
export const NAME = { PRESET: 0x28, SCENE: 0x2b };
export const FN_BLOCK_READ = 0x1f;   // pedir o conteúdo de um bloco
export const FN_DUMP = { START: 0x74, DATA: 0x75, END: 0x76 };

function name32(name) {
  const out = [];
  for (let i = 0; i < 32; i++) out.push(i < name.length ? name.charCodeAt(i) & 0x7f : 0x20);
  return out;
}

export const presetCmd = {
  renamePreset: (m, name) => buildEditData(m, NAME.PRESET, 0, 0, 0, name32(name)),
  renameScene: (m, presetNumber, scene, name) => buildEditData(m, NAME.SCENE, 0, scene, presetNumber, name32(name)),
  readBlock: (m, blockId) => buildSysex(m, FN_BLOCK_READ, to14(blockId)),
  // reescreve o cabeçalho de um bloco copiado com o ID do bloco de destino
  dumpHeaderFor: (m, header, blockId) => buildSysex(m, FN_DUMP.START, [...to14(blockId), ...header.slice(8, header.length - 2)]),
};

// ---------------------------------------------------------------------------
// IRs (User Cabs) a partir de ficheiros .syx — captura de 26-11-2026 (U1.0154)
//   0x7A  cabeçalho: slot (14 bits; User Cab n = 2048 + n - 1) + 2 bytes (nº de amostras)
//   0x7B  dados (vários)      0x7C  fim/verificação
// A FM9 confirma cada mensagem com 0x64 [função, 0]. Os dados vão tal como estão no ficheiro.
// ---------------------------------------------------------------------------
export const IR = { HEADER: 0x7a, DATA: 0x7b, END: 0x7c, CAB_NAME: 0x4b, USER_BASE: 2048, SLOTS: 1024 };
export const userCabId = (n) => IR.USER_BASE + n - 1;

export function splitSysex(bytes) {
  const out = [];
  let start = -1;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0xf0) start = i;
    else if (bytes[i] === 0xf7 && start >= 0) { out.push(Array.from(bytes.slice(start, i + 1))); start = -1; }
  }
  return out;
}

// Valida um .syx de IR e devolve {model, messages} ou lança um erro com uma explicação.
export function parseIrSyx(bytes) {
  const msgs = splitSysex(bytes).filter((m) => m.length >= 8 && m[1] === 0 && m[2] === 1 && m[3] === 0x74);
  const head = msgs.filter((m) => m[5] === IR.HEADER);
  const data = msgs.filter((m) => m[5] === IR.DATA);
  const end = msgs.filter((m) => m[5] === IR.END);
  if (head.length !== 1 || end.length !== 1 || !data.length) {
    throw new Error(t('This file does not look like a Fractal IR (User Cab .syx). If it is a .wav, import it through FM9-Edit or convert it with Cab-Lab first.'));
  }
  for (const m of msgs) if (checksum(m.slice(0, -2)) !== m[m.length - 2]) throw new Error(t('The file is damaged (bad checksum).'));
  const ordered = [head[0], ...data, end[0]];
  return { model: head[0][4], messages: ordered, samples: from14(head[0][8], head[0][9]) };
}

export const irCmd = {
  header: (m, original, slotId) => buildSysex(m, IR.HEADER, [...to14(slotId), ...original.slice(8, original.length - 2)]),
  cabName: (m, slotId) => buildEdit(m, IR.CAB_NAME, 0, 0, slotId),
};

// ---------------------------------------------------------------------------
// Definições dos parâmetros, lidas da própria FM9 (captura de 27-11-2026, 1.º arranque do FM9-Edit)
//   0x01  info do bloco     -> 80 bytes: u32 id, u32 tipo, ..., u32[7] nº de parâmetros, nome em [32..64)
//   0x1C  definição         -> 36 bytes: u32 ?, u8 kind, u8 unit, u16 0, f32 min, max, default, scale, step,
//                              u32 tabela de textos (0 = sem lista), u32 ?
//   0x1F  texto da opção    -> valor = índice (min..max), resposta = texto
//   0x4B  nomes das IRs     -> valor = 0..1023 Factory 1, 1024..2047 Factory 2, 2048..3071 User, 3072.. Legacy
// ---------------------------------------------------------------------------
export const DEFS = { BLOCK_INFO: 0x01, PARAM_DEF: 0x1c, VALUE_TEXT: 0x1f };

// Blocos que o FM9-Edit lê (o primeiro de cada tipo, entradas/saídas e blocos de sistema).
export const DEF_BLOCKS = [1, 2, 3, 35, 46, 50, 54, 58, 62, 66, 70, 74, 178, 78, 82, 86, 90, 94, 98, 106, 110, 114, 118,
  122, 126, 182, 186, 130, 138, 142, 146, 150, 154, 158, 162, 102, 37, 38, 39, 40, 42, 43, 44, 166, 190, 191, 199, 200, 201];

// O bloco Global (1) tem números de parâmetro espalhados até 14908: estes são os que existem.
const GLOBAL_RANGES = [[1, 47], [50, 53], [55, 57], [59, 61], [63, 65], [67, 69], [71, 75], [77, 84], [94, 109], [111, 111],
  [113, 114], [116, 116], [118, 127], [129, 140], [145, 146], [3612, 3614], [3616, 3618], [3620, 3622], [3624, 3632],
  [6009, 6009], [6127, 6127], [6993, 6993], [6999, 7000], [7024, 7024], [7121, 7128], [7403, 7403], [7436, 7436],
  [7439, 7439], [7441, 7441], [8306, 8308], [8659, 8715], [8717, 8719], [14902, 14904], [14907, 14908]];
export const GLOBAL_PARAMS = GLOBAL_RANGES.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i));

// listas de IRs: [id do parâmetro nas definições, primeiro id, quantos no máximo]
export const CAB_LISTS = [['65520', 0, 1024], ['65521', 1024, 1024], ['65523', 2048, 1024], ['65522', 3072, 1024]];

export const defsCmd = {
  blockInfo: (m, block) => buildEdit(m, DEFS.BLOCK_INFO, block, 0, 0),
  paramDef: (m, block, param) => buildEdit(m, DEFS.PARAM_DEF, block, param, 0),
  valueText: (m, block, param, index) => buildEdit(m, DEFS.VALUE_TEXT, block, param, index),
};

function cstr(bytes, from, to) {
  let s = '';
  for (let i = from; i < to && bytes[i]; i++) s += String.fromCharCode(bytes[i]);
  return s.trim();
}

export function parseBlockInfo(data) {
  if (!data || data.length < 64) return null;
  const dv = new DataView(Uint8Array.from(data).buffer);
  return { id: dv.getUint32(0, true), type: dv.getUint32(4, true), count: dv.getUint32(28, true), name: cstr(data, 32, 64) };
}

export function parseParamDef(data) {
  if (!data || data.length < 32) return null;
  const dv = new DataView(Uint8Array.from(data).buffer);
  const f = (o) => Math.round(dv.getFloat32(o, true) * 1e6) / 1e6;
  // flags: bit 0 = o parâmetro aceita um modifier (no FM9-Edit tem a luz amarela)
  return { kind: data[4], unit: data[5], min: f(8), max: f(12), def: f(16), scale: f(20), step: f(24), table: dv.getUint32(28, true),
    flags: data.length >= 36 ? dv.getUint32(32, true) : 0 };
}

// ---------------------------------------------------------------------------
// Modifiers (captura de 28-11-2026: Wah 2 → Control com Pedal 1)
//   0x39 (bloco, parâmetro)  -> valor = nº do bloco do modifier ligado a esse parâmetro (0 = nenhum)
//   0x3A (bloco, parâmetro)  -> cria um modifier para o parâmetro e devolve o nº do bloco (3..34)
// O modifier edita-se como um bloco normal (Source = parâmetro 0, Min 1, Max 2, …, Damping 24).
// Para o tirar, Source = 0 (NONE).
// ---------------------------------------------------------------------------
export const MOD = { GET: 0x39, ADD: 0x3a, FIRST: 3, COUNT: 32, SOURCE: 0, DAMPING: 24,
  START: 3, MID: 4, END: 5, SLOPE: 6, SCALE: 13, OFFSET: 14, XMARK: 18 };
export const modCmd = {
  get: (m, block, param) => buildEdit(m, MOD.GET, block, param, 0),
  add: (m, block, param) => buildEdit(m, MOD.ADD, block, param, 0),
};

// ---------------------------------------------------------------------------
// Backups (factos documentados pelos projetos ForgeFX / forgefx-midi — ver NOTICE)
//   Preset:  pedido fn 0x03 [nº do preset, 14 bits, byte alto primeiro]
//            resposta 0x77 (cabeçalho) + 0x78 × N (8 na FM9, 3082 bytes cada) + 0x79 (rodapé)
//            Confirmado numa FM9 (firmware 11) pelo ForgeFX.
//   Sistema: pedido fn 0x43 sem dados
//            resposta 0x51 (cabeçalho) + 0x52 × N + 0x53 (rodapé): definições globais e foot controller
// ---------------------------------------------------------------------------
// PRESET: um preset guardado (0x77 + N×0x78 + 0x79, ~24,7 KB).
// SYSTEM: 0x51 + N×0x52 (+ 0x53). Há capturas com e sem o rodapé 0x53, por isso o fim também se
// deteta pelo silêncio (quiet ms sem mensagens novas depois de pelo menos uma parte).
export const DUMP = {
  PRESET: { request: 0x03, head: 0x77, chunk: 0x78, foot: 0x79 },
  SYSTEM: { request: 0x43, head: 0x51, chunk: 0x52, foot: 0x53, quiet: 1500 },
};

export const dumpCmd = {
  // F0 00 01 74 12 03 [nº alto] [nº baixo] 00 cs F7 — o terceiro byte (0) faz parte do pedido (issue #4)
  preset: (m, n) => buildSysex(m, DUMP.PRESET.request, [(n >> 7) & 0x7f, n & 0x7f, 0x00]),
  system: (m) => buildSysex(m, DUMP.SYSTEM.request, []),
};

// uma mensagem SysEx completa e com checksum certo?
export function frameOk(bytes) {
  const n = bytes.length;
  return n >= 7 && bytes[0] === 0xf0 && bytes[n - 1] === 0xf7 && checksum(bytes.slice(0, n - 2)) === bytes[n - 2];
}

// Divide um ficheiro .syx de backup em presets (cada um: 0x77 … 0x79). Devolve [{frames, bytes}]
export function splitPresetDumps(bytes, model = DEFAULT_MODEL) {
  const out = [];
  let cur = null;
  for (const f of splitSysex(bytes)) {
    if (f[4] !== model) continue;
    if (f[5] === DUMP.PRESET.head) cur = [f];
    else if (cur && f[5] === DUMP.PRESET.chunk) cur.push(f);
    else if (cur && f[5] === DUMP.PRESET.foot) { cur.push(f); out.push(cur); cur = null; }
  }
  return out.map((frames) => ({ frames, bytes: frames.flat() }));
}
