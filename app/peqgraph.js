// Gráfico do EQ paramétrico: curva de resposta das 5 bandas, com pontos que se arrastam
// (horizontal = frequência, vertical = ganho, roda do rato = Q) e uma leitura de frequência/ganho/Q.

const FS = 48000;
const F_MIN = 20, F_MAX = 20000;
const DB = 24; // escala vertical: ±24 dB
const TICKS = [20, 40, 80, 160, 320, 640, 1200, 2500, 5000, 10000, 20000];

export function fmtFreq(f) {
  if (f >= 1000) return `${(f / 1000).toFixed(f >= 10000 ? 1 : 2)} kHz`;
  return `${f.toFixed(f >= 100 ? 0 : 1)} Hz`;
}
const fmtDb = (g) => `${g > 0 ? '+' : ''}${g.toFixed(1)} dB`;
const fmtTick = (f) => (f >= 1000 ? `${f / 1000}K` : String(f));

// coeficientes RBJ ("Audio EQ Cookbook")
function biquad(kind, f, gainDb, q) {
  const A = 10 ** (gainDb / 40);
  const w = (2 * Math.PI * Math.min(f, FS * 0.49)) / FS;
  const cw = Math.cos(w), sw = Math.sin(w);
  const alpha = sw / (2 * Math.max(q, 0.05));
  let b0, b1, b2, a0, a1, a2;
  if (kind === 'peak') {
    b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
  } else if (kind === 'lowshelf' || kind === 'highshelf') {
    const sa = 2 * Math.sqrt(A) * alpha;
    const s = kind === 'lowshelf' ? 1 : -1;
    b0 = A * ((A + 1) - s * (A - 1) * cw + sa);
    b1 = 2 * s * A * ((A - 1) - s * (A + 1) * cw);
    b2 = A * ((A + 1) - s * (A - 1) * cw - sa);
    a0 = (A + 1) + s * (A - 1) * cw + sa;
    a1 = -2 * s * ((A - 1) + s * (A + 1) * cw);
    a2 = (A + 1) + s * (A - 1) * cw - sa;
  } else return null;
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

function biquadDb(c, f) {
  const w = (2 * Math.PI * f) / FS;
  const cr = Math.cos(w), ci = -Math.sin(w), c2r = Math.cos(2 * w), c2i = -Math.sin(2 * w);
  const nr = c[0] + c[1] * cr + c[2] * c2r, ni = c[1] * ci + c[2] * c2i;
  const dr = 1 + c[3] * cr + c[4] * c2r, di = c[3] * ci + c[4] * c2i;
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

// resposta de uma banda em dB na frequência f
export function bandDb(band, f) {
  if (!band || !band.on) return 0;
  if (band.shape === 'highpass' || band.shape === 'lowpass') {
    const n = band.order || 2;
    const r = band.shape === 'highpass' ? band.freq / f : f / band.freq;
    return -10 * Math.log10(1 + r ** (2 * n));
  }
  if (!band.coef) band.coef = biquad(band.shape, band.freq, band.gain, band.q);
  return band.coef ? biquadDb(band.coef, f) : 0;
}

export class PeqGraph {
  // getBands(): [{freq, gain, q, shape, order, on, label}], onChange(i, {freq|gain|q}): pedido de alteração
  constructor(container, getBands, onChange) {
    this.getBands = getBands;
    this.onChange = onChange;
    this.el = document.createElement('div');
    this.el.className = 'peq-graph';
    this.canvas = document.createElement('canvas');
    this.readout = document.createElement('div');
    this.readout.className = 'peq-readout';
    this.el.append(this.canvas, this.readout);
    container.append(this.el);
    this.active = null; // banda selecionada (arrastada ou mexida nos controlos)
    this.hoverF = null;
    this.drag = null;
    new ResizeObserver(() => this.draw()).observe(this.el);
    this.bind();
  }

  // posições
  x(f) { return ((Math.log(f) - Math.log(F_MIN)) / (Math.log(F_MAX) - Math.log(F_MIN))) * this.w; }
  f(x) { return Math.exp(Math.log(F_MIN) + (x / this.w) * (Math.log(F_MAX) - Math.log(F_MIN))); }
  y(db) { return this.h / 2 - (db / DB) * (this.h / 2 - 6); }
  db(y) { return ((this.h / 2 - y) / (this.h / 2 - 6)) * DB; }

  pointDb(b) { return b.shape === 'highpass' || b.shape === 'lowpass' ? 0 : b.gain; }

  bind() {
    const pos = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const hit = (p) => {
      const bands = this.getBands();
      let best = null, bd = 14;
      bands.forEach((b, i) => {
        if (!b) return;
        const d = Math.hypot(this.x(b.freq) - p.x, this.y(this.pointDb(b)) - p.y);
        if (d < bd) { bd = d; best = i; }
      });
      return best;
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      const p = pos(e);
      const i = hit(p);
      if (i === null) return;
      this.canvas.setPointerCapture(e.pointerId);
      this.drag = i;
      this.select(i);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const p = pos(e);
      this.hoverF = this.f(Math.max(0, Math.min(this.w, p.x)));
      if (this.drag !== null) {
        const b = this.getBands()[this.drag];
        const change = { freq: this.f(Math.max(0, Math.min(this.w, p.x))) };
        if (b.shape !== 'highpass' && b.shape !== 'lowpass') change.gain = Math.max(-DB, Math.min(DB, this.db(p.y)));
        this.onChange(this.drag, change);
      } else {
        this.canvas.style.cursor = hit(p) !== null ? 'grab' : 'crosshair';
      }
      this.draw();
    });
    const end = () => { this.drag = null; };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
    this.canvas.addEventListener('pointerleave', () => { this.hoverF = null; this.draw(); });
    this.canvas.addEventListener('wheel', (e) => {
      const i = hit(pos(e)) ?? this.active;
      if (i === null) return;
      e.preventDefault();
      const b = this.getBands()[i];
      this.select(i);
      this.onChange(i, { q: Math.max(0.1, Math.min(10, b.q * (e.deltaY < 0 ? 1.1 : 1 / 1.1))) });
    }, { passive: false });
  }

  select(i) {
    this.active = i;
    this.draw();
  }

  draw() {
    const dpr = window.devicePixelRatio || 1;
    this.w = Math.max(100, this.el.clientWidth);
    this.h = Math.max(80, this.el.clientHeight - 18);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round((this.h + 18) * dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h + 18}px`;
    const g = this.canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h + 18);
    g.fillStyle = '#07080a';
    g.fillRect(0, 0, this.w, this.h);

    // grelha
    g.strokeStyle = '#23272e';
    g.lineWidth = 1;
    g.font = '10px system-ui, sans-serif';
    g.fillStyle = '#7d8590';
    g.textAlign = 'center';
    for (const f of TICKS) {
      const x = Math.round(this.x(f)) + 0.5;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, this.h); g.stroke();
      g.fillText(fmtTick(f), Math.min(this.w - 12, Math.max(10, x)), this.h + 13);
    }
    g.textAlign = 'right';
    for (let d = -DB; d <= DB; d += 6) {
      const y = Math.round(this.y(d)) + 0.5;
      g.strokeStyle = d === 0 ? '#3a404a' : '#1a1d22';
      g.beginPath(); g.moveTo(0, y); g.lineTo(this.w, y); g.stroke();
      if (d !== 0 && d % 12 === 0) { g.fillStyle = '#5d636c'; g.fillText(`${d > 0 ? '+' : ''}${d}`, this.w - 4, y - 3); }
    }

    const bands = this.getBands();
    for (const b of bands) if (b) b.coef = null;
    const total = (f) => bands.reduce((s, b) => s + bandDb(b, f), 0);

    // banda selecionada, por baixo
    if (this.active !== null && bands[this.active]?.on) {
      const b = bands[this.active];
      g.beginPath();
      for (let x = 0; x <= this.w; x += 2) {
        const yy = this.y(Math.max(-DB - 2, Math.min(DB + 2, bandDb(b, this.f(x)))));
        x ? g.lineTo(x, yy) : g.moveTo(x, yy);
      }
      g.lineTo(this.w, this.y(0)); g.lineTo(0, this.y(0)); g.closePath();
      g.fillStyle = 'rgba(242, 163, 58, .18)';
      g.fill();
    }

    // curva total
    g.beginPath();
    for (let x = 0; x <= this.w; x += 1) {
      const yy = this.y(Math.max(-DB - 2, Math.min(DB + 2, total(this.f(x)))));
      x ? g.lineTo(x, yy) : g.moveTo(x, yy);
    }
    g.strokeStyle = '#2fd3f5';
    g.lineWidth = 2;
    g.stroke();

    // pontos das bandas
    g.textAlign = 'center';
    g.font = 'bold 10px system-ui, sans-serif';
    bands.forEach((b, i) => {
      if (!b) return;
      const x = this.x(b.freq), y = this.y(Math.max(-DB, Math.min(DB, this.pointDb(b))));
      g.beginPath();
      g.arc(x, y, 8, 0, Math.PI * 2);
      g.fillStyle = i === this.active ? '#f2a33a' : b.on ? '#1d2026' : '#14161a';
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = b.on ? '#f2a33a' : '#5d636c';
      g.stroke();
      g.fillStyle = i === this.active ? '#111' : '#e6edf3';
      g.fillText(String(i + 1), x, y + 3.5);
    });

    // leitura
    const parts = [];
    if (this.active !== null && bands[this.active]) {
      const b = bands[this.active];
      parts.push(`<b>${b.label}</b>`, fmtFreq(b.freq));
      if (b.shape === 'highpass' || b.shape === 'lowpass') parts.push(b.slopeText || '');
      else parts.push(fmtDb(b.gain), `Q ${b.q.toFixed(2)}`);
      if (b.typeText) parts.push(b.typeText);
    }
    if (this.hoverF) parts.push(`<span class="dim">${fmtFreq(this.hoverF)} · ${fmtDb(total(this.hoverF))}</span>`);
    this.readout.innerHTML = parts.filter(Boolean).join(' · ') || '<span class="dim">20 Hz – 20 kHz</span>';
  }
}
