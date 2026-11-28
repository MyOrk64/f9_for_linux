// Constrói a descrição dos parâmetros dos blocos (o mesmo formato do f9-params.json) a partir de:
//   1. FM9-Edit.exe (ou um .zip que o contenha): nomes dos parâmetros e páginas de cada bloco;
//   2. as definições lidas da própria FM9 (FM9Device.readDefinitions): limites, tipos e listas de opções.
// É a mesma lógica de tools/import-fm9edit.py, mas corre na app, sem Python nem Wine.
// Nada disto é distribuído com a app: é gerado no computador de quem a usa, a partir dos seus ficheiros.

import { lzmaDecodeRaw } from './lzma.js';

// ----------------------------------------------------------------------------- zip

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const u16 = (d, o) => d[o] | (d[o + 1] << 8);
const u32 = (d, o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;

// Entradas de um zip cujo "fim do diretório central" está em eocd. filter(nome) escolhe as que interessam.
async function zipEntries(d, eocd, filter) {
  const cdSize = u32(d, eocd + 12);
  const cdOff = u32(d, eocd + 16);
  const start = eocd - cdSize - cdOff;
  if (start < 0) return [];
  const out = [];
  let p = start + cdOff;
  const dec = new TextDecoder();
  while (p + 46 <= eocd && u32(d, p) === 0x02014b50) {
    const method = u16(d, p + 10);
    const csize = u32(d, p + 20);
    const nlen = u16(d, p + 28), xlen = u16(d, p + 30), clen = u16(d, p + 32);
    const lho = u32(d, p + 42);
    const name = dec.decode(d.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!filter(name)) continue;
    const lh = start + lho;
    if (u32(d, lh) !== 0x04034b50) continue;
    const dataStart = lh + 30 + u16(d, lh + 26) + u16(d, lh + 28);
    const raw = d.subarray(dataStart, dataStart + csize);
    if (method === 0) out.push({ name, data: raw });
    else if (method === 8) out.push({ name, data: await inflateRaw(raw) });
  }
  return out;
}

function findAll(d, sig) {
  const res = [];
  const [a, b, c, e] = sig;
  for (let i = 0; i + 3 < d.length; i++) {
    if (d[i] === a && d[i + 1] === b && d[i + 2] === c && d[i + 3] === e) res.push(i);
  }
  return res;
}

// todos os .xml dos zips embutidos no executável
async function embeddedXml(d) {
  const files = {};
  for (const e of findAll(d, [0x50, 0x4b, 0x05, 0x06])) {
    try {
      for (const f of await zipEntries(d, e, (n) => n.endsWith('.xml'))) files[f.name] = f.data;
    } catch { /* zip falso ou danificado */ }
  }
  return files;
}

// ----------------------------------------------------------------------------- instalador (Inno Setup)
// O instalador oficial guarda os ficheiros num bloco "zlb\x1a" comprimido com LZMA. Os .exe levam ainda o filtro
// de instruções CALL/JMP do Inno (endereços relativos passados a absolutos), que se desfaz aqui.

const INNO_TABLE = [0x72, 0x44, 0x6c, 0x50, 0x74, 0x53, 0xcd, 0xe6, 0xd7, 0x7b, 0x0b, 0x2a]; // "rDlPtS" + assinatura

function findSeq(d, seq, from = 0, to = d.length) {
  outer: for (let i = from; i + seq.length <= to; i++) {
    for (let j = 0; j < seq.length; j++) if (d[i + j] !== seq[j]) continue outer;
    return i;
  }
  return -1;
}

function undoCallFilter(p) {
  const size = p.length - 4;
  let i = 0;
  while (i < size) {
    if (p[i] === 0xe8 || p[i] === 0xe9) {
      if (0x10000 - (i % 0x10000) < 5) { i++; continue; }
      i++;
      if (p[i + 3] === 0 || p[i + 3] === 0xff) {
        const addr = (i + 4) & 0xffffff;
        const rel = ((p[i] | (p[i + 1] << 8) | (p[i + 2] << 16)) - addr) >>> 0;
        if (rel & 0x800000) p[i + 3] ^= 0xff;
        p[i] = rel & 0xff;
        p[i + 1] = (rel >>> 8) & 0xff;
        p[i + 2] = (rel >>> 16) & 0xff;
      }
      i += 4;
    } else i++;
  }
  return p;
}

function peStarts(d) {
  const res = [];
  for (let i = 0; i + 0x40 < d.length; i++) {
    if (d[i] !== 0x4d || d[i + 1] !== 0x5a) continue;
    const pe = u32(d, i + 0x3c);
    if (pe > 0 && pe < 0x1000 && u32(d, i + pe) === 0x00004550) res.push(i);
  }
  return res;
}

function isInstaller(d) {
  return findSeq(d, INNO_TABLE, 0, Math.min(d.length, 4 << 20)) >= 0;
}

async function exeFromInstaller(d) {
  const t = findSeq(d, INNO_TABLE, 0, Math.min(d.length, 4 << 20));
  if (t < 0 || u32(d, t + 12) !== 1) throw new BuildError('installer');
  const off0 = u32(d, t + 32), off1 = u32(d, t + 36);
  const end = off0 > off1 ? off0 : d.length;
  for (let c = off1; c >= 0 && c < end; c = findSeq(d, [0x7a, 0x6c, 0x62, 0x1a], c + 4, end)) {
    if (u32(d, c) !== 0x1a626c7a) continue; // "zlb\x1a"
    const props = d[c + 4];
    if (props >= 9 * 5 * 5) continue; // não é LZMA1 (p.ex. LZMA2): não suportado
    let data;
    try { data = lzmaDecodeRaw(d, c + 9, end, props); } catch { continue; }
    const starts = peStarts(data);
    for (const s of starts) {
      for (const filtered of [true, false]) {
        const exe = data.slice(s);
        if (filtered) undoCallFilter(exe);
        const xmls = await embeddedXml(exe);
        if (xmls['__block_layout.xml']) return exe;
      }
    }
  }
  throw new BuildError('installer');
}

// Aceita o FM9-Edit.exe, o instalador oficial ou um .zip com um deles. Devolve os bytes do FM9-Edit.exe.
export async function extractExe(bytes) {
  const d = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (d[0] === 0x4d && d[1] === 0x5a) return isInstaller(d) ? exeFromInstaller(d) : d; // "MZ"
  if (d[0] === 0x50 && d[1] === 0x4b) {
    const eocds = findAll(d.subarray(Math.max(0, d.length - 70000)), [0x50, 0x4b, 0x05, 0x06]);
    if (eocds.length) {
      const e = Math.max(0, d.length - 70000) + eocds[eocds.length - 1];
      const found = await zipEntries(d, e, (n) => /(^|\/)FM9-Edit\.exe$/i.test(n));
      if (found.length) return found[0].data;
      const inst = await zipEntries(d, e, (n) => /FM9-Edit.*\.exe$/i.test(n));
      for (const f of inst) if (isInstaller(f.data)) return exeFromInstaller(f.data);
    }
    throw new BuildError('noExeInZip');
  }
  throw new BuildError('notExe');
}

export class BuildError extends Error {
  constructor(code) { super(code); this.code = code; }
}

// ----------------------------------------------------------------------------- executável (PE)

function readPE(d) {
  const pe = u32(d, 0x3c);
  if (u32(d, pe) !== 0x00004550) throw new BuildError('notExe');
  const nsec = u16(d, pe + 6);
  const optsz = u16(d, pe + 20);
  const base = u32(d, pe + 48) + u32(d, pe + 52) * 2 ** 32;
  const secs = [];
  let so = pe + 24 + optsz;
  for (let i = 0; i < nsec; i++) {
    let name = '';
    for (let j = 0; j < 8 && d[so + j]; j++) name += String.fromCharCode(d[so + j]);
    secs.push({ name, vsz: u32(d, so + 8), va: u32(d, so + 12), rsz: u32(d, so + 16), raw: u32(d, so + 20) });
    so += 40;
  }
  const va2off = (v) => {
    for (const s of secs) if (base + s.va <= v && v < base + s.va + s.rsz) return s.raw + (v - base - s.va);
    return null;
  };
  return { d, base, secs, va2off };
}

const NAME_RE = /^[A-Z][A-Z0-9_]{2,60}$/;

// tabelas {ponteiro para "PREFIXO_NOME", id} do editor -> {PREFIXO: {NOME: id}}
function nameTables(pe) {
  const { d } = pe;
  const out = {};
  for (const s of pe.secs) {
    if (s.name !== '.rdata' && s.name !== '.data') continue;
    for (let p = s.raw; p < s.raw + s.rsz - 16; p += 8) {
      if (u32(d, p + 12) !== 0) continue;
      const idv = u32(d, p + 8);
      if (idv > 8192) continue;
      const q = u32(d, p) + u32(d, p + 4) * 2 ** 32;
      if (q < pe.base) continue;
      const so = pe.va2off(q);
      if (!so) continue;
      let e = so;
      while (e < so + 64 && d[e] !== 0) e++;
      if (e >= so + 64 || e === so) continue;
      let str = '';
      for (let i = so; i < e; i++) str += String.fromCharCode(d[i]);
      if (!NAME_RE.test(str) || !str.includes('_')) continue;
      const k = str.indexOf('_');
      const pre = str.slice(0, k), suf = str.slice(k + 1);
      out[pre] = out[pre] || {};
      if (!(suf in out[pre])) out[pre][suf] = idv;
    }
  }
  return out;
}

// ----------------------------------------------------------------------------- XML (só elementos e atributos)

function decodeEntities(s) {
  return s.replace(/[\t\n\r]/g, ' ').replace(/&(#x[0-9a-f]+|#\d+|quot|apos|lt|gt|amp);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' }[e.toLowerCase()];
  });
}

export function parseXml(text) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const attrRe = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(text))) {
    if (!m[2]) continue; // comentário, declaração, etc.
    if (m[1]) { // fecho
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === m[2]) { stack.length = i; break; }
      }
      continue;
    }
    const attrs = {};
    let a;
    attrRe.lastIndex = 0;
    while ((a = attrRe.exec(m[3]))) attrs[a[1]] = decodeEntities(a[2] !== undefined ? a[2] : a[3]);
    const el = { tag: m[2], attrs, children: [] };
    stack[stack.length - 1].children.push(el);
    if (!m[4]) stack.push(el);
  }
  return root;
}

function* iter(el, tag) {
  for (const c of el.children) {
    if (c.tag === tag) yield c;
    yield* iter(c, tag);
  }
}

// ----------------------------------------------------------------------------- layouts

function ver(s) {
  const parts = (s.match(/\d+/g) || []).map(Number).concat([0, 0]);
  return [parts[0], parts[1]];
}
const cmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);

function versionOk(el, fw) {
  const a = el.attrs;
  if ('version_lt' in a && !(cmp(fw, ver(a.version_lt)) < 0)) return false;
  if ('version_lte' in a && !(cmp(fw, ver(a.version_lte)) <= 0)) return false;
  if ('version_gtet' in a && !(cmp(fw, ver(a.version_gtet)) >= 0)) return false;
  if ('version_gt' in a && !(cmp(fw, ver(a.version_gt)) > 0)) return false;
  return true;
}

function widget(t) {
  t = t || '';
  if (t === 'btnBypass') return 'bypass';
  if (t === 'btnIgnoreScene' || t.startsWith('btnSquare')) return 'toggle';
  if (t.startsWith('knob') || t.startsWith('slider')) return 'knob';
  if (t.startsWith('dropdown') || t.startsWith('combo')) return 'select';
  if (t.startsWith('toggle')) return 'toggle';
  return null;
}

const ints = (s) => ((s || '').match(/-?\d+/g) || []).map(Number);
const clean = (s) => (s || '').replace(/\n/g, ' ');

function parseLayouts(xmlFiles, fw) {
  const layouts = new Map();
  const order = Object.keys(xmlFiles).sort((a, b) => {
    const ka = a !== '__block_layout.xml', kb = b !== '__block_layout.xml';
    if (ka !== kb) return ka ? 1 : -1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const dec = new TextDecoder();
  for (const fname of order) {
    if (!(fname === '__block_layout.xml' || fname.startsWith('__amp_layout'))) continue;
    const root = parseXml(dec.decode(xmlFiles[fname]));
    for (const ec of iter(root, 'EditorControls')) {
      const name = ec.attrs.name;
      const variants = [];
      for (const v of iter(ec, 'EffectVariant')) {
        if (!versionOk(v, fw)) continue;
        const pages = [];
        for (const pg of iter(v, 'Page')) {
          if (!versionOk(pg, fw)) continue;
          const page = { name: clean(pg.attrs.name), controls: [], graphs: [] };
          // gráficos da página: a FM9 envia a curva já calculada (0x23, bloco, graphIndex)
          for (const g of iter(pg, 'EditorControl')) {
            const gt = g.attrs.type || '';
            if (gt.startsWith('graph') && g.attrs.graphIndex !== undefined && versionOk(g, fw)) {
              const index = Number(g.attrs.graphIndex);
              if (!page.graphs.some((x) => x.index === index)) page.graphs.push({ type: gt, index });
            }
          }
          if (pg.attrs.parameterName && pg.attrs.value !== undefined) {
            page.when = { param: pg.attrs.parameterName, values: ints(pg.attrs.value) };
          }
          for (const sect of ['Parameters', 'Mixer']) {
            for (const s of pg.children.filter((c) => c.tag === sect)) {
              for (const c of iter(s, 'EditorControl')) {
                const w = widget(c.attrs.type);
                const pn = c.attrs.parameterName;
                if (!w || !pn || !versionOk(c, fw) || c.attrs.bit !== undefined) continue;
                const ctl = { label: clean(c.attrs.name).trim(), name: pn, widget: w, mixer: sect === 'Mixer' };
                if (c.attrs.controllingParamName) {
                  ctl.if = { param: c.attrs.controllingParamName, contains: c.attrs.controllingParamStrValue || '' };
                }
                page.controls.push(ctl);
              }
            }
          }
          if (page.controls.length || page.graphs.length) pages.push(page);
        }
        if (pages.length) variants.push({ name: v.attrs.name || '', types: v.attrs.value ? ints(v.attrs.value) : null, pages });
      }
      if (variants.length) {
        if (fname.startsWith('__amp_layout') && layouts.has(name) && fname < '__amp_layout_v') continue;
        layouts.set(name, variants);
      }
    }
  }
  return layouts;
}

// ----------------------------------------------------------------------------- correspondências

const COMMON_KIND = { MIX: 0x70, LEVEL: 0x80, PAN: 0x90, BALANCE: 0x90, BYPASSMODE: [0xa0, 0xb0], GLOBALMIX: 0xd0, BYPASS: 0xe0 };
const NOT_EFFECTS = new Set(['ID', 'LAYOUT', 'PROMPT', 'GLOBAL', 'FC', 'PRESET', 'MOD', 'MIDIBLOCK', 'BROWSER', 'CPU',
  'MODIFIER', 'PREFS', 'TITLEBAR', 'TOOLTIP', 'CONTROLLERS', 'RTA']);

function kindOk(p, exp) {
  const hi = p.kind & 0xf0;
  return Array.isArray(exp) ? exp.includes(hi) : hi === exp;
}

function score(table, params) {
  let s = 0;
  for (const [suf, eid] of Object.entries(table)) {
    const p = params[eid - 1];
    if (!p) { s -= 0.5; continue; }
    s += 0.2;
    const exp = COMMON_KIND[suf];
    if (exp !== undefined) s += kindOk(p, exp) ? 3 : -1;
    if (suf.endsWith('TYPE') && p.values.length) s += 1;
  }
  return s;
}

function matchTypes(tables, types) {
  const cands = [];
  for (const [pre, tab] of Object.entries(tables)) {
    if (NOT_EFFECTS.has(pre) || Object.keys(tab).length < 4) continue;
    for (const [tid, params] of Object.entries(types)) cands.push([score(tab, params), pre, Number(tid)]);
  }
  cands.sort((a, b) => (b[0] - a[0]) || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0) || (b[2] - a[2]));
  const usedP = new Set(), usedT = new Set(), out = {};
  for (const [sc, pre, tid] of cands) {
    if (usedP.has(pre) || usedT.has(tid) || sc < 3) continue;
    out[pre] = tid;
    usedP.add(pre);
    usedT.add(tid);
  }
  return out;
}

function deviceIds(table, params) {
  const m = {};
  for (const [suf, eid] of Object.entries(table)) m[suf] = eid - 1;
  const freed = [];
  for (const [suf, exp] of Object.entries(COMMON_KIND)) {
    if (!(suf in m)) continue;
    const p = params[m[suf]];
    if (p && kindOk(p, exp)) continue;
    freed.push(m[suf]);
    const hits = Object.keys(params).map(Number).filter((pid) => kindOk(params[pid], exp) && pid < 64);
    m[suf] = hits.length ? hits[0] : null;
  }
  for (const suf of Object.keys(m)) {
    const did = m[suf];
    const p = did !== null ? params[did] : undefined;
    if (p && p.kind === 0 && p.max === 0 && freed.length) m[suf] = freed.shift();
  }
  // Scene Ignore foi acrescentado depois a alguns blocos e não está na tabela principal do editor;
  // nesses blocos é o último parâmetro (OFF/ON), como confirma a outra tabela do FM9-Edit (p.ex. PEQ 32, Wah 24).
  if (!('SCENEIGNORE' in m)) {
    const last = Math.max(...Object.keys(params).map(Number).filter((n) => n < 60000));
    const p = params[last];
    if (p && p.values.length === 2 && p.values[0] === 'OFF' && p.values[1] === 'ON' && !Object.values(m).includes(last)) m.SCENEIGNORE = last;
  }
  return m;
}

const title = (s) => s.toLowerCase().replace(/[a-z]+/g, (w) => w[0].toUpperCase() + w.slice(1));


function makeFamily(pre, tid, params, ids, layoutVariants, layoutName, typeParam, labels = {}) {
  const resolve = (pname) => {
    if (!pname.startsWith(pre + '_')) return null;
    const v = ids[pname.slice(pre.length + 1)];
    return v === undefined ? null : v;
  };
  const variants = [];
  for (const v of layoutVariants || []) {
    const pages = [];
    for (const pg of v.pages) {
      const ctrls = [];
      for (const c of pg.controls) {
        const pid = resolve(c.name);
        if (pid === null || !params[pid]) continue;
        const suf = c.name.split('_').slice(1).join('_');
        const cc = { label: labels[suf] || c.label || title(suf), param: pid, widget: c.widget, mixer: c.mixer };
        if (c.if) {
          const ip = resolve(c.if.param);
          if (ip !== null) cc.if = { param: ip, contains: c.if.contains };
        }
        ctrls.push(cc);
      }
      if (!ctrls.length && !(pg.graphs || []).length) continue;
      const page = { name: pg.name, controls: ctrls };
      if ((pg.graphs || []).length) page.graphs = pg.graphs;
      if (pg.when) {
        const wp = resolve(pg.when.param);
        if (wp !== null) page.when = { param: wp, values: pg.when.values };
      }
      pages.push(page);
    }
    if (pages.length) variants.push({ name: v.name, types: v.types, pages });
  }
  const outParams = {};
  for (const [k, p] of Object.entries(params)) outParams[String(k)] = { ...p };
  return { defType: tid, layout: layoutName, typeParam, params: outParams, variants };
}

// Bloco Global da FM9 (firmware 12): nome do parâmetro no FM9-Edit -> número na FM9.
// Tirado da ordem dos pedidos do FM9-Edit em cada separador do Setup (captura de 27-11-2026)
// e confirmado com alterações de Spillover (7), Tap Tempo (51) e Scene Revert (107).
const range = (pfx, from, n, first = 1) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${pfx}${i + first}`, from + i]));
const GLOBAL_IDS = {
  // Config
  PWRAMPBYP: 4, CABINETBYP: 3, SPRK_MODEL: 8715, DELAYSPILL: 7, GAP_FILL: 14902, REVERBMIX: 1, EFFECTSMIX: 2,
  GATE_OFFSET: 50, PRESET_PROMPT: 120, EDIT_ON_SCENE_CHANGE: 8713, DISPLAY_OFFSET: 83, DEFAULT_SCENE: 119,
  TAP_TEMPO_MODE: 51, VALUE_PUSH_FUNC: 121, LINEFREQ: 126, EQ1_TYPE: 8661, EQ2_TYPE: 8662, EQ3_TYPE: 8663,
  // Audio
  IN1_SOURCE: 72, IN2_SOURCE: 8710, IN3_SOURCE: 8711, IN2_CONFIG: 52, IN3_CONFIG: 53,
  OUT1_CONFIG: 59, OUT1_PAD: 67, OUT1_PHASE: 63, OUT2_CONFIG: 60, OUT2_PAD: 68, OUT2_PHASE: 64, COPY_OUTPUT: 71,
  OUT3_CONFIG: 61, OUT3_PAD: 69, OUT3_PHASE: 65, OUT3_COPY_IN1: 116,
  CLOCK_SOURCE: 75, DIGITAL_SOURCE: 73, AES_SOURCE: 74, USB78_SOURCE: 136, USB_MAPPING: 146,
  // Input Levels
  USBLEVEL1: 137, USBLEVEL2: 138, USBLEVEL3: 139, USBLEVEL4: 140, AESLEVEL: 145,
  IN1_TRIM: 55, IN2_TRIM: 56, IN3_TRIM: 57, INPUT_GAIN: 8709,
  // EQ gráficos e paramétricos das saídas
  ...range('OUT1EQ', 15, 10), LEVEL1: 25, ...range('OUT2EQ', 26, 10), LEVEL2: 36, ...range('OUT3EQ', 37, 10), LEVEL3: 47,
  ...range('EQ1_FREQ', 8664, 5), ...range('EQ1_Q', 8669, 5), ...range('EQ1_GAIN', 8674, 5),
  ...range('EQ2_FREQ', 8679, 5), ...range('EQ2_Q', 8684, 5), ...range('EQ2_GAIN', 8689, 5),
  ...range('EQ3_FREQ', 8694, 5), ...range('EQ3_Q', 8699, 5), ...range('EQ3_GAIN', 8704, 5),
  // MIDI/Remote
  MIDI_CHAN: 79, SCENE_REVERT: 107, CC_BYPASS_TYPE: 118, SEND_REALTIME_SYSEX: 127, RCV_MIDI_CLOCK: 14903,
  SEND_MIDI_CLOCK: 14904, MIDI_PROG_CHANGE: 80, NO_REDUNDANT_PC: 81, SEND_MIDIPC: 84, PC_OFFSET: 82,
};
// no FM9-Edit estes nomes estão junto a um título (INPUT 1, OUTPUT 2…); aqui ficam completos
const GLOBAL_LABELS = {
  IN1_SOURCE: 'Input 1 Source', IN2_SOURCE: 'Input 2 Source', IN3_SOURCE: 'Input 3 Source',
  IN2_CONFIG: 'Input 2 Mode', IN3_CONFIG: 'Input 3 Mode',
  OUT1_CONFIG: 'Output 1 Mode', OUT1_PAD: 'Output 1 Level', OUT1_PHASE: 'Output 1 Phase',
  OUT2_CONFIG: 'Output 2 Mode', OUT2_PAD: 'Output 2 Level', OUT2_PHASE: 'Output 2 Phase', COPY_OUTPUT: 'Output 2: Copy Output 1',
  OUT3_CONFIG: 'Output 3 Mode', OUT3_PAD: 'Output 3 Boost/Pad', OUT3_PHASE: 'Output 3 Phase', OUT3_COPY_IN1: 'Output 3: Copy Input 1',
  EQ1_TYPE: 'Output 1 EQ', EQ2_TYPE: 'Output 2 EQ', EQ3_TYPE: 'Output 3 EQ',
};

// ----------------------------------------------------------------------------- principal

// Lê o que interessa do FM9-Edit.exe (páginas e tabelas de nomes). Falha logo se não for o ficheiro certo.
export async function loadEditorFile(exeBytes) {
  const d = exeBytes;
  const xmls = await embeddedXml(d);
  if (!xmls['__block_layout.xml']) {
    const inno = findAll(d.subarray(0, Math.min(d.length, 4 << 20)), [0x49, 0x6e, 0x6e, 0x6f]).length > 0; // "Inno"
    throw new BuildError(inno ? 'installer' : 'noLayouts');
  }
  return { xmls, tables: nameTables(readPE(d)) };
}

// edit: resultado de loadEditorFile(); device: resultado de FM9Device.readDefinitions(); firmware: "12.00"
export async function buildDefs(edit, device, firmware) {
  const { xmls, tables } = edit;
  const fw = ver(firmware || '99.0');
  const layouts = parseLayouts(xmls, fw);
  const types = {};
  for (const [id, b] of Object.entries(device.blocks)) types[id] = b.params;
  const famType = matchTypes(tables, types);

  const families = {};
  for (const [pre, tid] of Object.entries(famType)) {
    const params = types[tid];
    const ids = deviceIds(tables[pre], params);
    let best = null, bestN = 0;
    for (const [lname, variants] of layouts) {
      let n = 0;
      for (const v of variants) for (const pg of v.pages) for (const c of pg.controls) if (c.name.startsWith(pre + '_')) n++;
      if (n > bestN) { best = lname; bestN = n; }
    }
    let typeParam = null;
    for (const k of ['TYPE', 'MODEL', 'BASETYPE', 'MODE', 'TYPE1']) {
      if (ids[k] !== undefined && ids[k] !== null) { typeParam = ids[k]; break; }
    }
    families[pre] = makeFamily(pre, tid, params, ids, layouts.get(best), best, typeParam);
  }
  // Controladores (bloco 2): os números seguem as tabelas do editor, como os efeitos
  if (types[2] && tables.CONTROLLERS && layouts.get('Controllers')) {
    families.CONTROLLERS = makeFamily('CONTROLLERS', 2, types[2], deviceIds(tables.CONTROLLERS, types[2]), layouts.get('Controllers'), 'Controllers', null);
  }
  // Modifiers (blocos 3..34, todos iguais): descrição a partir do primeiro, para o editor de modifiers
  if (types[3] && tables.MOD && layouts.get('Modifier')) {
    families.MODIFIER = makeFamily('MOD', 3, types[3], deviceIds(tables.MOD, types[3]), layouts.get('Modifier'), 'Modifier', null);
  }
  // Definições globais (bloco 1): números próprios da FM9, confirmados com capturas do FM9-Edit
  if (types[1] && layouts.get('Global')) {
    families.GLOBAL = makeFamily('GLOBAL', 1, types[1], GLOBAL_IDS, layouts.get('Global'), 'Global', null, GLOBAL_LABELS);
  }
  // listas de IRs para o bloco Cab
  if (families.CABINET && device.cabLists) {
    for (const [key, names] of Object.entries(device.cabLists)) {
      if (names.length) families.CABINET.params[key] = { kind: 0, unit: 0, min: 0, max: 0, scale: 0, step: 0, values: names };
    }
  }
  // layoutVersion 2: as páginas trazem os gráficos (versões antigas da app não os guardavam)
  return { format: 1, layoutVersion: 2, firmware: firmware || '', source: 'device', families };
}
