// Gráficos dos blocos (só leitura, atualizados ao vivo): curva do compressor/gate, forma do LFO,
// envolvente ADSR, ecos do delay, decaimento do reverb e resposta do filtro/wah.
//
// As fórmulas de dinâmica (compressor/gate com joelho suave, mistura dry/wet), das formas de LFO,
// da envolvente ADSR, dos ecos e do decaimento foram portadas do projeto Axis
// (https://github.com/sKuhLight/Axis, src/lib/blockEditor/visuals/*.ts):
//
//   MIT License — Copyright (c) 2026 sKuhLight
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software
//   and associated documentation files (the "Software"), to deal in the Software without
//   restriction, including without limitation the rights to use, copy, modify, merge, publish,
//   distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
//   Software is furnished to do so, subject to the following conditions: The above copyright
//   notice and this permission notice shall be included in all copies or substantial portions of
//   the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
//   PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
//   LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
//   DEALINGS IN THE SOFTWARE.
//
// O desenho (canvas) e a ligação aos parâmetros do F9 for Linux são deste projeto (GPL-3.0).
// Nada aqui é uma curva medida da FM9: são as fórmulas de livro, para dar uma ideia do efeito.

import { fmtFreq } from './peqgraph.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const fin = (v) => typeof v === 'number' && Number.isFinite(v);

// ============================================================== dinâmica (Axis dynamics.ts)
export const KNEE_DB = { HARD: 0, 'MED-HARD': 3, MEDIUM: 6, 'MED-SOFT': 12, SOFT: 18 };
const KNEE_BY_KEY = { HARD: 'HARD', MEDHARD: 'MED-HARD', MEDIUMHARD: 'MED-HARD', MEDIUM: 'MEDIUM', MED: 'MEDIUM', MEDSOFT: 'MED-SOFT', MEDIUMSOFT: 'MED-SOFT', SOFT: 'SOFT' };
const GATE_FLOOR_DB = -200;

export function kneeWidth(label) {
  const key = typeof label === 'string' ? label.toUpperCase().replace(/[^A-Z]/g, '') : '';
  return KNEE_BY_KEY[key] ? KNEE_DB[KNEE_BY_KEY[key]] : KNEE_DB.MEDIUM;
}

const floorDb = (y) => (Number.isNaN(y) ? y : Math.max(y, GATE_FLOOR_DB));

export function compCurve(x, T, R, W) {
  if (!fin(x) || !fin(T)) return x;
  const inv = R === Infinity ? 0 : fin(R) && R > 1 ? 1 / R : 1;
  const w = fin(W) && W > 0 ? W : 0;
  const d2 = 2 * (x - T);
  if (d2 < -w) return x;
  if (w > 0 && Math.abs(d2) <= w) return x + ((inv - 1) * (x - T + w / 2) ** 2) / (2 * w);
  return T + (x - T) * inv;
}

export function gateCurve(x, T, R, W, rangeDb) {
  if (!fin(x) || !fin(T)) return x;
  const r = R === Infinity ? Infinity : fin(R) && R > 1 ? R : 1;
  const w = r === Infinity ? 0 : fin(W) && W > 0 ? W : 0;
  let y;
  if (x >= T + w / 2) y = x;
  else if (w > 0 && Math.abs(x - T) < w / 2) y = x - ((r - 1) * (T + w / 2 - x) ** 2) / (2 * w);
  else y = r === Infinity ? -Infinity : T + r * (x - T);
  if (fin(rangeDb)) y = Math.max(y, x - Math.abs(rangeDb));
  return floorDb(y);
}

export function mixBlend(wetDb, dryDb, mix01) {
  if (!fin(mix01) || mix01 >= 1) return wetDb;
  if (mix01 <= 0) return dryDb;
  const lin = mix01 * 10 ** (wetDb / 20) + (1 - mix01) * 10 ** (dryDb / 20);
  return floorDb(20 * Math.log10(lin));
}

export function dynamicsTrace(spec, [w0, w1], n = 160) {
  const xs = [], ys = [];
  const level = fin(spec.levelDb) ? spec.levelDb : 0;
  const mix = fin(spec.mix01) && spec.mix01 < 1 ? spec.mix01 : null;
  for (let i = 0; i < n; i++) {
    const x = w0 + ((w1 - w0) * i) / (n - 1);
    let y = spec.mode === 'gate'
      ? gateCurve(x, spec.threshold, spec.ratio, spec.kneeDb, spec.rangeDb)
      : compCurve(x, spec.threshold, spec.ratio, spec.kneeDb);
    if (mix !== null) y = mixBlend(y, x, mix);
    xs.push(x);
    ys.push(y + level);
  }
  return { x: xs, y: ys };
}

// ============================================================== LFO (Axis lfo.ts)
const SHAPE_BY_KEY = { SINE: 'sine', TRIANGLE: 'triangle', SQUARE: 'square', SAWUP: 'sawUp', SAWDOWN: 'sawDown', RANDOM: 'random', LOG: 'log', EXP: 'exp', TRAPEZOID: 'trapezoid', ASTABLE: 'astable' };
const LFO_CURVE_K = 4;
const LFO_ASTABLE_TAU = 0.3;

export function lfoShapeFromLabel(label) {
  if (typeof label !== 'string') return null;
  return SHAPE_BY_KEY[label.toUpperCase().replace(/[\s_-]+/g, '')] || null;
}

const shapeParam = (v, d) => (fin(v) ? clamp(v, 0.01, 0.99) : d);
const wrap = (p) => { if (!fin(p)) return 0; const w = p - Math.floor(p); return w >= 1 ? 0 : w; };
const tri = (p, s) => (p < s ? -1 + (2 * p) / s : 1 - (2 * (p - s)) / (1 - s));

function hash01(seed, cycle) {
  let h = Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul((cycle | 0) + 0x632be5ab, 0x85ebca6b);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function lfoValue(shape, p, opts = {}) {
  const s = shapeParam(opts.skew, 0.5);
  const w = wrap(p);
  switch (shape) {
    case 'triangle': return tri(w, s);
    case 'sine': return w < s ? -Math.cos((Math.PI * w) / s) : Math.cos((Math.PI * (w - s)) / (1 - s));
    case 'square': return w < shapeParam(opts.duty, 0.5) ? 1 : -1;
    case 'sawUp': return 2 * w - 1;
    case 'sawDown': return 1 - 2 * w;
    case 'trapezoid': return clamp(2 * tri(w, s), -1, 1);
    case 'log': { const u = (tri(w, s) + 1) / 2; return (2 * Math.log(1 + LFO_CURVE_K * u)) / Math.log(1 + LFO_CURVE_K) - 1; }
    case 'exp': { const u = (tri(w, s) + 1) / 2; return (2 * (Math.exp(LFO_CURVE_K * u) - 1)) / (Math.exp(LFO_CURVE_K) - 1) - 1; }
    case 'astable': {
      const full = 1 - Math.exp(-1 / LFO_ASTABLE_TAU);
      const y = w < s
        ? (1 - Math.exp(-w / s / LFO_ASTABLE_TAU)) / full
        : (Math.exp(-(w - s) / (1 - s) / LFO_ASTABLE_TAU) - Math.exp(-1 / LFO_ASTABLE_TAU)) / full;
      return clamp(2 * y - 1, -1, 1);
    }
    case 'random': return 2 * hash01(opts.seed || 0, (opts.cycle || 0) + (fin(p) ? Math.floor(p) : 0)) - 1;
    default: return 0;
  }
}

export function quantize(v, levels) {
  if (!fin(v)) return 0;
  if (!fin(levels) || levels < 2) return v;
  const steps = Math.floor(levels) - 1;
  return -1 + (2 * Math.round(((clamp(v, -1, 1) + 1) / 2) * steps)) / steps;
}

function onePoleLowpass(samples, cutoffHz, dt) {
  const out = samples.slice();
  if (!(cutoffHz > 0) || !(dt > 0) || !out.length) return out;
  const a = 1 - Math.exp(-2 * Math.PI * cutoffHz * dt);
  let y = out[0];
  for (let i = 0; i < out.length; i++) { y += a * (out[i] - y); out[i] = y; }
  return out;
}

export function lfoTrace(spec, n = 240) {
  const cycles = spec.cycles || 2;
  const offset = fin(spec.phaseDeg) && spec.phaseDeg !== 0 ? spec.phaseDeg / 360 : null;
  const step = cycles / (n - 1);
  const rate = spec.rateHz;
  const hicut = fin(spec.hicutHz) ? spec.hicutHz : 0;
  const filter = hicut > 0 && fin(rate) && rate > 0 && hicut < 50 * rate;
  const pre = filter ? Math.min(Math.ceil(2 / step), 100000) : 0;
  const opts = { skew: spec.skew, duty: spec.duty };
  const run = (shift) => {
    const raw = [];
    for (let i = -pre; i < n; i++) raw.push(quantize(lfoValue(spec.shape, i * step + shift, opts), spec.quantize));
    return filter ? onePoleLowpass(raw, hicut, step / rate).slice(pre) : raw;
  };
  return { l: run(0), r: offset === null ? null : run(offset) };
}

// ============================================================== ADSR (Axis adsr.ts)
const ADSR_EXP_K = 4;
function limb(u, curve) {
  return curve === 'linear' ? u : (1 - Math.exp(-ADSR_EXP_K * u)) / (1 - Math.exp(-ADSR_EXP_K));
}

export function adsrTrace(spec, per = 24) {
  const ms = (v) => (fin(v) && v > 0 ? v : 0);
  const level = fin(spec.level01) ? clamp(spec.level01, 0, 1) : 1;
  const plan = [
    { name: 'A', dur: ms(spec.attackMs), from: 0, to: 1 },
    { name: 'D', dur: ms(spec.decayMs), from: 1, to: level },
    { name: 'S', dur: ms(spec.sustainMs), from: level, to: level },
    { name: 'R', dur: ms(spec.releaseMs), from: level, to: 0 },
  ];
  const t = [0], v = [0], segments = [];
  let t0 = 0;
  for (const seg of plan) {
    const t1 = t0 + seg.dur;
    segments.push({ name: seg.name, t0, t1 });
    const steps = seg.dur > 0 && seg.from !== seg.to ? per : 1;
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      t.push(i === steps ? t1 : t0 + seg.dur * u);
      v.push(i === steps ? seg.to : seg.from + (seg.to - seg.from) * limb(u, spec.curve));
    }
    t0 = t1;
  }
  return { t, v, segments };
}

// ============================================================== ecos (Axis echo.ts)
const ECHO_FLOOR = 10 ** (-60 / 20);
function echoLine(timeSec, gain, ch) {
  const taps = [];
  if (!(timeSec > 0) || !fin(timeSec)) return taps;
  let amp = 1;
  for (let n = 1; n <= 64; n++) {
    if (Math.abs(amp) < ECHO_FLOOR) break;
    taps.push({ t: n * timeSec, amp, ch: ch(n) });
    amp *= gain;
    if (Math.abs(amp) > 1) amp = Math.sign(amp);
  }
  return taps;
}

export function echoTaps(spec) {
  const master = clamp(fin(spec.masterPct) ? spec.masterPct : 100, 0, 200) / 100;
  const feedL = clamp(fin(spec.feedbackPct) ? spec.feedbackPct : 0, -100, 100) / 100;
  const tL = (fin(spec.timeMs) ? spec.timeMs : 0) / 1000;
  const fL = feedL * master;
  let taps, gains;
  if (spec.routing === 'pingpong') {
    taps = echoLine(tL, fL, (n) => (n % 2 ? 'L' : 'R')); gains = [fL];
  } else if (spec.routing === 'stereo') {
    const tR = tL * ((spec.ratioPct > 0 ? spec.ratioPct : 100) / 100);
    taps = [...echoLine(tL, fL, () => 'L'), ...echoLine(tR, fL, () => 'R')]; gains = [fL];
  } else if (spec.routing === 'dual') {
    const tR = spec.timeRMs > 0 ? spec.timeRMs / 1000 : tL;
    const fR = (fin(spec.feedbackRPct) ? clamp(spec.feedbackRPct, -100, 100) / 100 : feedL) * master;
    taps = [...echoLine(tL, fL, () => 'L'), ...echoLine(tR, fR, () => 'R')]; gains = [fL, fR];
  } else {
    taps = echoLine(tL, fL, () => 'C'); gains = [fL];
  }
  taps.sort((a, b) => a.t - b.t || (a.ch === 'L' ? -1 : 1));
  return { taps, infinite: gains.some((g) => Math.abs(g) >= 1) };
}

// ============================================================== decaimento (Axis decay.ts)
export function decayDbAt(t, rt60Sec, predelayMs) {
  const pd = predelayMs > 0 ? predelayMs / 1000 : 0;
  if (!(rt60Sec > 0) || t < pd) return -60;
  return Math.max((-60 * (t - pd)) / rt60Sec, -60);
}

// ============================================================== resposta de um filtro (protótipos analógicos)
// H(s) = (b2 s² + b1 s + b0) / (a2 s² + a1 s + a0), s = j·f/fc
function polyMag(b, a, w) {
  const nr = b[2] - b[0] * w * w, ni = b[1] * w;
  const dr = a[2] - a[0] * w * w, di = a[1] * w;
  return Math.sqrt((nr * nr + ni * ni) / Math.max(dr * dr + di * di, 1e-30));
}

// coeficientes [s², s, 1]
function sections(kind, q, gainDb) {
  const A = 10 ** (gainDb / 40);
  const Q = Math.max(q, 0.05);
  const den = [1, 1 / Q, 1];
  switch (kind) {
    case 'lowpass': return [[0, 0, 1], den];
    case 'highpass': return [[1, 0, 0], den];
    case 'bandpass': return [[0, 1 / Q, 0], den];
    case 'notch': return [[1, 0, 1], den];
    case 'allpass': return [[1, -1 / Q, 1], den];
    case 'peak': return [[1, A / Q, 1], [1, 1 / (A * Q), 1]];
    case 'lowshelf': return [[A, (A * Math.sqrt(A)) / Q, A * A], [A, Math.sqrt(A) / Q, 1]];
    case 'highshelf': return [[A * A, (A * Math.sqrt(A)) / Q, A], [1, Math.sqrt(A) / Q, A]];
    default: return [[0, 0, 1], [0, 0, 1]];
  }
}

export function filterKind(typeText) {
  const t = (typeText || '').toUpperCase();
  if (/LOW.?PASS/.test(t)) return 'lowpass';
  if (/HIGH.?PASS/.test(t)) return 'highpass';
  if (/BAND.?PASS|WAH/.test(t)) return 'bandpass';
  if (/NOTCH/.test(t)) return 'notch';
  if (/LOW.?SHELF/.test(t)) return 'lowshelf';
  if (/HIGH.?SHELF/.test(t)) return 'highshelf';
  if (/PEAK/.test(t)) return 'peak';
  if (/TILT/.test(t)) return 'tilt';
  if (/ALL.?PASS/.test(t)) return 'allpass';
  return null;
}

// resposta em dB à frequência f
export function filterDb(spec, f) {
  let mag = 1;
  const w = f / spec.freq;
  if (spec.kind === 'tilt') {
    // inclinação: prateleira grave −g/2 e aguda +g/2 com a mesma frequência
    const lo = sections('lowshelf', 0.5, -spec.gain / 2), hi = sections('highshelf', 0.5, spec.gain / 2);
    mag = polyMag(lo[0], lo[1], w) * polyMag(hi[0], hi[1], w);
  } else if (spec.kind) {
    const [b, a] = sections(spec.kind, spec.q, spec.gain || 0);
    const stages = /pass/.test(spec.kind) ? Math.max(1, Math.round((spec.order || 2) / 2)) : 1;
    if (/pass/.test(spec.kind) && spec.order === 1 && spec.kind !== 'bandpass') {
      mag = spec.kind === 'lowpass' ? 1 / Math.sqrt(1 + w * w) : spec.kind === 'highpass' ? w / Math.sqrt(1 + w * w) : 1;
    } else mag = polyMag(b, a, w) ** stages;
  }
  // corte de graves / agudos (2.ª ordem, Butterworth)
  if (spec.lowCut > 0) mag *= polyMag([1, 0, 0], [1, Math.SQRT2, 1], f / spec.lowCut);
  if (spec.highCut > 0) mag *= polyMag([0, 0, 1], [1, Math.SQRT2, 1], f / spec.highCut);
  return 20 * Math.log10(Math.max(mag, 1e-9));
}

// ============================================================== que gráfico tem cada bloco
// `ctx` dá acesso aos parâmetros da página/variante atual pelo nome:
//   ctx.num(label, n)  → valor numérico (unidades da FM9: dB, Hz, ms, s, %), ou null
//   ctx.text(label, n) → texto do valor (listas), ou null
//   ctx.has(label, n)  → se o parâmetro existe
//   ctx.type           → texto do tipo do bloco
const lc = (s) => (s || '').toLowerCase();
const pct01 = (v) => (v === null ? null : v > 1.0001 ? v / 100 : v);

const GRAPH_FAMILIES = {
  COMP: 'dynamics', GATE: 'dynamics', MULTICOMP: 'dynamics',
  CHORUS: 'lfo', FLANGER: 'lfo', PHASER: 'lfo', TREMOLO: 'lfo', CONTROLLERS: null,
  DELAY: 'echo', REVERB: 'decay', FILTER: 'response', WAH: 'response',
};

// meters ao vivo da FM9 (parâmetros de monitorização lidos com 0x19, 0..1 → dB)
export const LIVE = {
  COMP: [{ pid: 25, minDb: -40, maxDb: 0 }],
  GATE: [{ pid: 13, minDb: -60, maxDb: 0 }],
  MULTICOMP: [{ pid: 28, minDb: -30, maxDb: 0 }, { pid: 29, minDb: -30, maxDb: 0 }, { pid: 30, minDb: -30, maxDb: 0 }],
};
// posição atual da envolvente ADSR (0..1 ao longo do tempo)
export const ADSR_MARK = { 'ADSR 1': 123, 'ADSR 2': 125 };

// `has` procura em todas as páginas do bloco; `onPage` só na página aberta (o gráfico só aparece
// na página dos controlos principais, como no FM9-Edit)
export function graphKind(famKey, pageName, has, onPage = has) {
  const page = lc(pageName);
  if (famKey === 'CONTROLLERS') {
    if (/^adsr/.test(page) && onPage('Attack')) return 'adsr';
    if (/lfo/.test(page) && onPage('Rate')) return 'lfo2';
    return null;
  }
  const kind = GRAPH_FAMILIES[famKey];
  if (!kind || /eq|sidechain/.test(page)) return null;
  if (kind === 'dynamics') return onPage('Threshold') && (has('Ratio') || has('Attenuation')) ? kind : null;
  if (kind === 'lfo') return onPage('Rate') ? kind : null;
  if (kind === 'echo') return (onPage('Time') || onPage('Feedback')) && (has('Feedback') || has('Feedback L')) ? kind : null;
  if (kind === 'decay') return onPage('Time') && has('Pre-Delay') ? kind : null;
  if (kind === 'response') {
    if (famKey === 'WAH') return onPage('Frequency Min') && has('Frequency Max') ? 'wah' : null;
    return onPage('Frequency') ? kind : null;
  }
  return null;
}

// ============================================================== desenho
const COL = { bg: '#07080a', grid: '#1c2028', axis: '#5b6472', text: '#8b949e', ref: '#3a4250', l: '#58a6ff', r: '#f0883e', fill: 'rgba(88,166,255,.12)', bands: ['#58a6ff', '#3fb950', '#f0883e'] };

function accent() {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  return v || COL.l;
}

export class BlockGraph {
  constructor(container, kind, ctx, opts = {}) {
    this.kind = kind;
    this.ctx = ctx;
    this.opts = opts;
    this.live = null; // valores dos meters (dB) / posição da ADSR
    this.el = document.createElement('div');
    this.el.className = `bgraph bgraph-${kind}`;
    this.canvas = document.createElement('canvas');
    this.cap = document.createElement('div');
    this.cap.className = 'bgraph-cap';
    this.el.append(this.canvas, this.cap);
    container.prepend(this.el);
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.el);
  }

  destroy() { this.ro.disconnect(); this.el.remove(); }

  setLive(v) { this.live = v; this.draw(); }

  frame() {
    const dpr = window.devicePixelRatio || 1;
    // ainda sem tamanho (acabou de ser criado): desenha à mesma, para saber que parâmetros usa
    const w = this.el.clientWidth || 320, h = this.el.clientHeight || 180;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    const g = this.canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = COL.bg;
    g.fillRect(0, 0, w, h);
    g.font = '10px ui-monospace, monospace';
    g.lineJoin = 'round';
    return { g, w, h };
  }

  draw() {
    const f = this.frame();
    if (!f) return;
    try {
      const m = { dynamics: this.drawDynamics, lfo: this.drawLfo, lfo2: this.drawLfo2, adsr: this.drawAdsr, echo: this.drawEcho, decay: this.drawDecay, response: this.drawResponse, wah: this.drawResponse }[this.kind];
      m?.call(this, f);
    } catch (e) { console.warn('graph', e); }
  }

  // eixos genéricos: devolve funções de mapeamento
  axes({ g, w, h }, x0, x1, y0, y1, { xTicks = [], yTicks = [], xFmt = String, yFmt = String, logX = false, left = 34, bottom = 16, right = 8, top = 8, plotW } = {}) {
    const pw = (plotW ?? w) - left - right, ph = h - top - bottom;
    const lx = logX ? Math.log(x0) : x0, ux = logX ? Math.log(x1) : x1;
    const X = (x) => left + (((logX ? Math.log(Math.max(x, 1e-9)) : x) - lx) / (ux - lx)) * pw;
    const Y = (y) => top + ((y1 - y) / (y1 - y0)) * ph;
    g.strokeStyle = COL.grid;
    g.lineWidth = 1;
    g.fillStyle = COL.text;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    let lastX = -1e9;
    for (const t of xTicks) {
      const x = Math.round(X(t)) + 0.5;
      g.beginPath(); g.moveTo(x, top); g.lineTo(x, top + ph); g.stroke();
      // sem rótulos sobrepostos nem a sair da área do gráfico
      const label = xFmt(t);
      const half = g.measureText(label).width / 2;
      if (x - half - 6 < lastX || x + half > left + pw + right || x - half < left - 30) continue;
      g.fillText(label, x, top + ph + 3);
      lastX = x + half;
    }
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (const t of yTicks) {
      const y = Math.round(Y(t)) + 0.5;
      g.beginPath(); g.moveTo(left, y); g.lineTo(left + pw, y); g.stroke();
      g.fillText(yFmt(t), left - 4, y);
    }
    return { X, Y, left, top, pw, ph };
  }

  path(g, xs, ys, X, Y, color, width = 2) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    let started = false;
    for (let i = 0; i < xs.length; i++) {
      if (!fin(ys[i])) { started = false; continue; }
      const px = X(xs[i]), py = Y(ys[i]);
      if (started) g.lineTo(px, py); else { g.moveTo(px, py); started = true; }
    }
    g.stroke();
  }

  caption(html) { if (this.cap.innerHTML !== html) this.cap.innerHTML = html; }

  // ------------------------------------------------------------ compressor / gate / multibanda
  dynSpecs() {
    const c = this.ctx;
    const gate = this.opts.famKey === 'GATE';
    const n = this.opts.famKey === 'MULTICOMP' ? 3 : 1;
    const knee = c.text('Knee Type') ?? c.text('Knee');
    const mix = pct01(c.num('Mix'));
    const out = [];
    for (let i = 0; i < n; i++) {
      const T = c.num('Threshold', i);
      if (T === null) continue;
      const ratio = c.num('Ratio', i);
      const att = c.num('Attenuation', i);
      // nível do bloco (só o compressor normal); no multibanda cada banda tem o seu "Level"
      const level = c.num('Level', n > 1 ? i : 0);
      out.push({
        mode: gate ? 'gate' : 'compressor',
        threshold: T,
        ratio: ratio === null ? (gate ? Infinity : 4) : ratio >= 99 ? Infinity : ratio,
        kneeDb: gate ? 0 : kneeWidth(knee),
        levelDb: level ?? 0,
        mix01: n > 1 ? mix : null,
        rangeDb: att,
      });
    }
    return out;
  }

  drawDynamics(f) {
    const specs = this.dynSpecs();
    const meterW = this.live ? 22 * this.live.length + 6 : 0;
    const { g, w, h } = f;
    const plotW = w - meterW;
    const lo = this.opts.famKey === 'GATE' ? -84 : -60, hi = 6;
    const ticks = []; for (let t = lo; t <= hi; t += 12) ticks.push(t);
    const side = Math.min(plotW - 42, h - 24);
    const left = Math.max(34, (plotW - side) / 2);
    const A = this.axes(f, lo, hi, lo, hi, { xTicks: ticks, yTicks: ticks, left, plotW: left + side + 8 });
    // diagonal 1:1 (sem compressão)
    g.setLineDash([3, 3]);
    this.path(g, [lo, hi], [lo, hi], A.X, A.Y, COL.ref, 1);
    g.setLineDash([]);
    g.save();
    g.beginPath(); g.rect(A.left, A.top, A.pw, A.ph); g.clip();
    specs.forEach((s, i) => {
      const tr = dynamicsTrace(s, [lo, hi]);
      const col = specs.length > 1 ? COL.bands[i] : accent();
      this.path(g, tr.x, tr.y, A.X, A.Y, col, 2);
      // limiar
      const tx = A.X(s.threshold);
      g.fillStyle = col;
      g.beginPath(); g.arc(tx, A.Y(compOrGate(s, s.threshold)), 3.5, 0, Math.PI * 2); g.fill();
    });
    g.restore();
    g.fillStyle = COL.text;
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillText('OUT', A.left + 4, A.top + 2);
    g.textAlign = 'right'; g.textBaseline = 'bottom';
    g.fillText('IN', A.left + A.pw - 2, A.top + A.ph - 2);
    // redução de ganho ao vivo (meters da FM9)
    if (this.live) {
      const x0 = w - meterW + 2;
      this.live.forEach((m, i) => {
        const x = x0 + i * 22;
        const top = 8, bot = h - 16;
        g.fillStyle = '#11151b';
        g.fillRect(x, top, 14, bot - top);
        const frac = clamp(m.db / m.minDb, 0, 1); // 0 dB em cima, mínimo em baixo
        g.fillStyle = specs.length > 1 ? COL.bands[i] : '#f85149';
        g.fillRect(x, top, 14, (bot - top) * frac);
        g.fillStyle = COL.text; g.textAlign = 'center'; g.textBaseline = 'top';
        g.fillText(m.db > -0.05 ? '0' : m.db.toFixed(0), x + 7, bot + 3);
      });
    }
    const s = specs[0];
    if (s) {
      const r = s.ratio === Infinity ? '∞' : s.ratio.toFixed(1);
      this.caption(specs.length > 1
        ? specs.map((x, i) => `<b style="color:${COL.bands[i]}">${i + 1}</b> ${x.threshold.toFixed(1)} dB · ${x.ratio === Infinity ? '∞' : x.ratio.toFixed(1)}:1`).join('  ')
        : `${s.threshold.toFixed(1)} dB · ${s.mode === 'gate' && fin(s.rangeDb) && !this.ctx.has('Ratio') ? `−${Math.abs(s.rangeDb).toFixed(0)} dB` : `${r}:1`}`);
    } else this.caption('');
  }

  // ------------------------------------------------------------ LFO
  lfoSpec(i = 0) {
    const c = this.ctx;
    const typeText = c.text('LFO Type', i) ?? c.text('Type', i) ?? c.text('LFO Waveform', i) ?? c.text('Waveform', i);
    const fam = this.opts.famKey;
    const shape = lfoShapeFromLabel(typeText) || (fam === 'FLANGER' || fam === 'PHASER' ? 'triangle' : 'sine');
    const q = c.text('Quantize', i);
    const run = c.text('Run/Stop', i);
    return {
      shape,
      rateHz: c.num('Rate', i) ?? 1,
      duty: pct01(c.num('LFO Duty Cycle', i) ?? c.num('Duty Cycle', i)),
      skew: pct01(c.num('Shape', i)),
      phaseDeg: c.num('LFO Phase', i) ?? c.num('Output B Phase', i) ?? null,
      hicutHz: c.num('High Cut', i),
      quantize: q && /^\d+$/.test(q) ? Number(q) : null,
      depth: pct01(c.num('Depth', i) ?? c.num('Master Depth', i)),
      tempo: c.text('Tempo', i),
      stopped: !!run && /stop|off/i.test(run),
      label: typeText || shape,
    };
  }

  drawLfoInto(f, s, title) {
    const A = this.axes(f, 0, 2, -1.15, 1.15, { xTicks: [0, 0.5, 1, 1.5, 2], yTicks: [-1, 0, 1], xFmt: (t) => (s.rateHz > 0 ? fmtTime(t / s.rateHz) : `${t}`), yFmt: () => '', left: 10 + (f.x || 0), plotW: (f.x || 0) + f.pw });
    const tr = lfoTrace(s);
    const xs = tr.l.map((_, i) => (2 * i) / (tr.l.length - 1));
    const d = s.depth === null ? 1 : Math.max(0.12, s.depth);
    const { g } = f;
    g.globalAlpha = s.stopped ? 0.35 : 1;
    if (tr.r) this.path(g, xs, tr.r.map((v) => v * d), A.X, A.Y, COL.r, 1.5);
    this.path(g, xs, tr.l.map((v) => v * d), A.X, A.Y, accent(), 2);
    g.globalAlpha = 1;
    g.fillStyle = COL.text; g.textAlign = 'left'; g.textBaseline = 'top';
    const tempo = s.tempo && !/none/i.test(s.tempo) ? ` · ${s.tempo}` : '';
    g.fillText(`${title ? `${title}  ` : ''}${s.label}  ${s.rateHz.toFixed(2)} Hz${tempo}${s.stopped ? ' · STOP' : ''}`, A.left + 4, A.top + 2);
  }

  drawLfo(f) {
    const s = this.lfoSpec(0);
    this.drawLfoInto({ ...f, pw: f.w }, s);
    this.caption(s.phaseDeg ? `<span style="color:${accent()}">L</span> · <span style="color:${COL.r}">R</span> ${s.phaseDeg.toFixed(0)}°` : '');
  }

  drawLfo2(f) {
    const half = f.w / 2;
    this.drawLfoInto({ ...f, x: 0, pw: half }, this.lfoSpec(0), 'LFO 1');
    if (this.ctx.has('Rate', 1)) this.drawLfoInto({ ...f, x: half, pw: half }, this.lfoSpec(1), 'LFO 2');
    this.caption('');
  }

  // ------------------------------------------------------------ ADSR
  drawAdsr(f) {
    const c = this.ctx;
    const spec = {
      attackMs: c.num('Attack'), decayMs: c.num('Decay'), sustainMs: c.num('Sustain'), releaseMs: c.num('Release'),
      level01: pct01(c.num('Sustain Level')), curve: /^lin/i.test(c.text('Type') || '') ? 'linear' : 'exponential',
    };
    const tr = adsrTrace(spec);
    const total = tr.t[tr.t.length - 1] || 1;
    const A = this.axes(f, 0, total, 0, 1.08, { xTicks: tr.segments.map((s) => s.t1).filter((t, i, a) => t > 0 && a.indexOf(t) === i), yTicks: [0, 0.5, 1], xFmt: (t) => fmtTime(t / 1000), yFmt: (v) => `${Math.round(v * 100)}%` });
    const { g } = f;
    // área por baixo
    g.fillStyle = COL.fill;
    g.beginPath(); g.moveTo(A.X(0), A.Y(0));
    tr.t.forEach((t, i) => g.lineTo(A.X(t), A.Y(tr.v[i])));
    g.lineTo(A.X(total), A.Y(0)); g.fill();
    this.path(g, tr.t, tr.v, A.X, A.Y, accent(), 2);
    g.fillStyle = COL.text; g.textAlign = 'center'; g.textBaseline = 'top';
    for (const s of tr.segments) if (A.X(s.t1) - A.X(s.t0) > 14) g.fillText(s.name, A.X((s.t0 + s.t1) / 2), A.top + 2);
    if (this.live && fin(this.live.pos) && this.live.pos > 0 && this.live.pos < 1) {
      const x = A.X(this.live.pos * total);
      g.strokeStyle = '#f85149'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(x, A.top); g.lineTo(x, A.top + A.ph); g.stroke();
    }
    this.caption('');
  }

  // ------------------------------------------------------------ delay
  drawEcho(f) {
    const c = this.ctx;
    const t = (c.type || '').toUpperCase();
    let routing = /PING/.test(t) ? 'pingpong' : /DUAL/.test(t) ? 'dual' : /STEREO/.test(t) ? 'stereo' : /MONO/.test(t) ? 'mono' : null;
    if (!routing) routing = c.has('Feedback R') ? 'dual' : c.has('L/R Time Ratio') ? 'stereo' : 'mono';
    const spec = {
      timeMs: c.num('Time'), feedbackPct: c.num('Feedback') ?? c.num('Feedback L'), masterPct: c.num('Master Feedback'),
      routing, ratioPct: c.num('L/R Time Ratio'), feedbackRPct: c.num('Feedback R'), timeRMs: c.num('Time R'),
    };
    const { taps, infinite } = echoTaps(spec);
    const last = taps.length ? taps[taps.length - 1].t : 1;
    const span = Math.min(Math.max(last * 1.05, (spec.timeMs || 500) / 1000 * 2), 30);
    const ticks = niceTicks(0, span, 6);
    const A = this.axes(f, 0, span, -1.1, 1.1, { xTicks: ticks, yTicks: [0], xFmt: (s) => fmtTime(s), yFmt: () => '' });
    const { g } = f;
    // sinal original (t = 0)
    g.strokeStyle = COL.axis; g.lineWidth = 3;
    g.beginPath(); g.moveTo(A.X(0), A.Y(0)); g.lineTo(A.X(0), A.Y(1)); g.stroke();
    for (const tp of taps) {
      if (tp.t > span) break;
      const x = A.X(tp.t);
      // L para cima, R para baixo, mono/central para cima
      const up = tp.ch !== 'R';
      const amp = Math.abs(tp.amp);
      g.strokeStyle = tp.ch === 'R' ? COL.r : accent();
      g.globalAlpha = tp.amp < 0 ? 0.55 : 1;
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(x, A.Y(0)); g.lineTo(x, A.Y(up ? amp : -amp)); g.stroke();
      g.globalAlpha = 1;
    }
    this.caption(`${routing.toUpperCase()}${infinite ? ' · ∞' : ''}${routing !== 'mono' ? `  <span style="color:${accent()}">L</span> <span style="color:${COL.r}">R</span>` : ''}`);
  }

  // ------------------------------------------------------------ reverb
  drawDecay(f) {
    const c = this.ctx;
    let rt = c.num('Time');
    if (rt !== null && rt > 100) rt /= 1000; // em ms
    const pd = c.num('Pre-Delay') ?? 0;
    const win = (pd > 0 ? pd / 1000 : 0) + 1.2 * (rt > 0 ? rt : 1);
    const A = this.axes(f, 0, win, -60, 3, { xTicks: niceTicks(0, win, 6), yTicks: [-60, -40, -20, 0], xFmt: (s) => fmtTime(s), yFmt: (v) => `${v}` });
    const { g } = f;
    const xs = [], ys = [];
    for (let i = 0; i <= 200; i++) { const t = (win * i) / 200; xs.push(t); ys.push(decayDbAt(t, rt, pd)); }
    // passo vertical no fim do pre-delay
    g.fillStyle = COL.fill;
    g.beginPath(); g.moveTo(A.X(0), A.Y(-60));
    xs.forEach((x, i) => g.lineTo(A.X(x), A.Y(ys[i])));
    g.lineTo(A.X(win), A.Y(-60)); g.fill();
    this.path(g, xs, ys, A.X, A.Y, accent(), 2);
    this.caption(`RT60 ${rt !== null ? fmtTime(rt) : '–'}${pd > 0 ? ` · pre-delay ${pd.toFixed(0)} ms` : ''}`);
  }

  // ------------------------------------------------------------ filtro / wah
  filterSpec() {
    const c = this.ctx;
    if (this.kind === 'wah') {
      const fmin = c.num('Frequency Min') ?? 400, fmax = c.num('Frequency Max') ?? 2000;
      const ctl = clamp((c.num('Control') ?? 5) / 10, 0, 1);
      return { kind: 'bandpass', freq: fmin * (fmax / fmin) ** ctl, q: c.num('Resonance Q') ?? c.num('Q') ?? 4, gain: 0, lowCut: c.num('Low Cut Frequency'), fmin, fmax, label: `${Math.round(ctl * 100)}%` };
    }
    const kind = filterKind(c.type);
    const order = c.text('Order');
    const om = order && /(\d+)/.exec(order);
    let ord = om ? Number(om[1]) : 2;
    if (order && /db/i.test(order)) ord = Math.max(1, Math.round(ord / 6));
    return { kind, freq: c.num('Frequency') ?? 1000, q: c.num('Q') ?? 0.707, gain: c.num('Gain') ?? 0, order: ord, lowCut: c.num('Low Cut'), highCut: c.num('High Cut'), label: c.type || '' };
  }

  drawResponse(f) {
    const s = this.filterSpec();
    const top = this.kind === 'wah' ? 24 : 18;
    const A = this.axes(f, 20, 20000, -36, top, { logX: true, xTicks: [50, 100, 200, 500, 1000, 2000, 5000, 10000], yTicks: [-24, -12, 0, 12], xFmt: (x) => (x >= 1000 ? `${x / 1000}k` : `${x}`), yFmt: (v) => `${v}` });
    const { g } = f;
    if (this.kind === 'wah' && s.fmin && s.fmax) {
      g.fillStyle = 'rgba(88,166,255,.07)';
      g.fillRect(A.X(s.fmin), A.top, A.X(s.fmax) - A.X(s.fmin), A.ph);
    }
    if (!s.kind) { this.caption(s.label); return; }
    const xs = [], ys = [];
    for (let i = 0; i <= 240; i++) { const fr = 20 * 1000 ** (i / 240); xs.push(fr); ys.push(clamp(filterDb(s, fr), -40, top)); }
    g.save(); g.beginPath(); g.rect(A.left, A.top, A.pw, A.ph); g.clip();
    g.fillStyle = COL.fill;
    g.beginPath(); g.moveTo(A.X(20), A.Y(0));
    xs.forEach((x, i) => g.lineTo(A.X(x), A.Y(ys[i])));
    g.lineTo(A.X(20000), A.Y(0)); g.fill();
    this.path(g, xs, ys, A.X, A.Y, accent(), 2);
    g.restore();
    g.strokeStyle = COL.axis; g.setLineDash([2, 3]); g.lineWidth = 1;
    const fx = A.X(s.freq);
    g.beginPath(); g.moveTo(fx, A.top); g.lineTo(fx, A.top + A.ph); g.stroke();
    g.setLineDash([]);
    this.caption(`${s.label} · ${fmtFreq(s.freq)}${this.kind === 'wah' || /pass|notch|peak/.test(s.kind) ? ` · Q ${s.q.toFixed(2)}` : ''}`);
  }
}

function compOrGate(s, x) {
  const y = s.mode === 'gate' ? gateCurve(x, s.threshold, s.ratio, s.kneeDb, s.rangeDb) : compCurve(x, s.threshold, s.ratio, s.kneeDb);
  return (s.mix01 !== null && fin(s.mix01) ? mixBlend(y, x, s.mix01) : y) + (s.levelDb || 0);
}

export function fmtTime(sec) {
  if (!fin(sec)) return '';
  if (sec < 1) return `${Math.round(sec * 1000)} ms`;
  return `${sec.toFixed(sec < 10 ? 1 : 0)} s`;
}

function niceTicks(a, b, n) {
  const raw = (b - a) / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) || raw;
  const out = [];
  for (let t = Math.ceil(a / step) * step; t <= b + 1e-9; t += step) out.push(+t.toFixed(6));
  return out;
}
