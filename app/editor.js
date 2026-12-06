// Editor de parâmetros de um bloco: páginas, knobs, listas e interruptores.
// A descrição dos parâmetros vem de f9-params.json, gerado no computador do utilizador
// pelo importador (tools/import-fm9edit.py) a partir da sua cópia do FM9-Edit.
import { blockInfo, buildEdit } from './protocol.js';
import { t as tr } from './i18n.js';
import { PeqGraph, fmtFreq } from './peqgraph.js';
import { BlockGraph, graphKind, LIVE, ADSR_MARK } from './blockgraphs.js';
import { cabListName, irNumber } from './irpicker.js';

// categoria do bloco (protocol.js) -> prefixo usado no FM9-Edit
export const FAMILY = {
  amp: 'DISTORT', drive: 'FUZZ', cab: 'CABINET', comp: 'COMP', geq: 'GEQ', peq: 'PEQ', reverb: 'REVERB',
  delay: 'DELAY', multitap: 'MULTITAP', chorus: 'CHORUS', flanger: 'FLANGER', rotary: 'ROTARY', phaser: 'PHASER',
  wah: 'WAH', formant: 'FORMANT', volume: 'VOLUME', tremolo: 'TREMOLO', pitch: 'PITCH', filter: 'FILTER',
  enhancer: 'ENHANCER', mixer: 'MIXER', synth: 'SYNTH', vocoder: 'VOCODER', megatap: 'MEGATAP',
  crossover: 'CROSSOVER', gate: 'GATE', ringmod: 'RINGMOD', multicomp: 'MULTICOMP', tentap: 'TENTAP',
  resonator: 'RESONATOR', plex: 'PLEX', fbreturn: 'FDBKRET', multiplexer: 'MULTIPLEXER', irplayer: 'IRPLAYER',
  looper: 'LOOPER',
};

// nomes das bandas de um EQ gráfico: frequências (31, 1k, 1.6K, 10k…) ou Low/Mid/High/Bass/Treble/Presence
const GEQ_LABEL = /^(\d+(\.\d+)?\s*[kK]?|Low|Low Mid|Mid|High Mid|High|Bass|Treble|Presence)$/;

function familyKey(info) {
  if (info.category === 'modifier') return 'MODIFIER';
  if (info.key === 'GLOBAL') return 'GLOBAL';
  if (info.key === 'CONTROL') return 'CONTROLLERS';
  if (info.category === 'io') return info.key.startsWith('OUTPUT') ? 'OUTPUT' : 'INPUT';
  return FAMILY[info.category];
}
const STORAGE_KEY = 'f9-params';

// Aceita também ficheiros das versões de teste (chaves em português).
function normalize(data) {
  if (!data || typeof data !== 'object') return false;
  if (!data.families && data.familias) data.families = data.familias;
  return !!data.families;
}

export class BlockEditor {
  constructor(root, getDevice, irPicker) {
    this.irPicker = irPicker;
    this.root = root;
    this.getDevice = getDevice;
    this.defs = null;
    this.block = null;
    this.pageName = null;
    this.controls = new Map(); // param -> {el, def, ctl}
    this.dragging = null;
    this.manualValueText = new Map(); // valores escritos à mão: {text, norm} (a FM9 devolve-os arredondados)
    this.condTexts = new Map(); // param -> texto atual (para condições)
  }

  // Usa o que foi preparado na própria app (lido da FM9 ou escolhido nas definições);
  // senão, o f9-params.json instalado ao lado da app.
  async loadDefs() {
    try {
      const s = localStorage.getItem(STORAGE_KEY);
      const d = s && JSON.parse(s);
      if (normalize(d) && d.created) { this.defs = d; return true; }
    } catch { /* sem armazenamento */ }
    try {
      const r = await fetch('f9-params.json', { cache: 'no-store' });
      if (r.ok) {
        const data = await r.json();
        if (normalize(data)) { this.defs = data; return true; }
      }
    } catch { /* sem ficheiro */ }
    return false;
  }

  // descrição lida por uma versão antiga (antes da 0.14.1): não sabe que parâmetros aceitam modifiers
  defsOutdated() {
    const f = this.defs?.families;
    if (!f) return false;
    return !Object.values(f).some((fam) => Object.values(fam.params).some((p) => p.mod)) || !f.MODIFIER;
  }

  setDefs(data) {
    data.created = Date.now();
    this.defs = data;
    this.saveFailed = false;
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch { this.saveFailed = true; /* fica só nesta sessão */ }
    if (this.block !== null) this.open(this.block);
  }

  async loadFromFile(file) {
    const data = JSON.parse(await file.text());
    if (!normalize(data)) throw new Error(tr('This file is not a valid f9-params.json.'));
    this.setDefs(data);
  }

  family(blockId) {
    const fam = familyKey(blockInfo(blockId));
    return fam && this.defs?.families?.[fam] ? this.defs.families[fam] : null;
  }

  canEdit(blockId) {
    return !!familyKey(blockInfo(blockId));
  }

  close() {
    this.dropGraph();
    this.block = null;
    this.root.classList.add('hidden');
    this.root.innerHTML = '';
    this.controls.clear();
  }

  // ------------------------------------------------------------------ abrir um bloco
  open(blockId) {
    const dev = this.getDevice();
    this.block = blockId;
    this.controls.clear();
    this.manualValueText.clear();
    this.condTexts.clear();
    this.root.classList.remove('hidden');
    const info = blockInfo(blockId);
    const fam = this.family(blockId);
    if (!this.defs || !fam) {
      this.renderMissing(info, !!this.defs);
      return;
    }
    this.fam = fam;
    this.famKey = familyKey(info);
    this.peq = null;
    this.peqBands = null;
    this.root.innerHTML = `
      <div class="ed-head">
        <div class="ed-headinfo"><div class="ed-title">${info.name}</div><div class="ed-type dim" id="edType">${tr('reading…')}</div></div>
        <select id="edTypeSel" class="ed-typesel hidden" title="${tr('Type')}"></select>
        <button class="btn small ghost" data-close title="${tr('Close (Esc)')}">✕</button>
      </div>
      <div class="ed-tabs" id="edTabs"></div>
      ${this.defsOutdated() && info.category !== 'modifier' ? `<div class="notice ed-outdated">${tr('These block parameters were read by an older version: modifiers, Setup and Controllers need them to be read again.')}
        <button type="button" class="btn small primary" data-setup>${tr('Set up block editing…')}</button></div>` : ''}
      <div class="ed-body"><div class="ed-controls" id="edControls"></div><div class="ed-mixer" id="edMixer"></div></div>`;
    const upd = this.root.querySelector('.ed-outdated [data-setup]');
    if (upd) upd.onclick = () => this.onSetup?.();
    this.root.querySelector('[data-close]').onclick = () => this.close();
    const tdef = fam.typeParam !== null ? fam.params[fam.typeParam] : null;
    // "Type 1" de um EQ é o tipo de uma banda, não do bloco: fica só na página
    const bandType = fam.variants.some((v) => v.pages.some((pg) => pg.controls.some((c) => c.param === fam.typeParam && /\d$/.test(c.label))));
    if (bandType) this.root.querySelector('#edType').classList.add('hidden');
    if (tdef && tdef.values.length > 1 && !bandType) {
      const sel = this.root.querySelector('#edTypeSel');
      sel.innerHTML = tdef.values.map((v, i) => `<option value="${i}">${v}</option>`).join('');
      sel.classList.remove('hidden');
      sel.onchange = () => this.setList(fam.typeParam, tdef, Number(sel.value));
    }
    this.root.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    // ler primeiro o tipo e os parâmetros que decidem que páginas/controlos aparecem
    const condParams = new Set();
    if (fam.typeParam !== null) condParams.add(fam.typeParam);
    for (const v of fam.variants) for (const pg of v.pages) {
      if (pg.when) condParams.add(pg.when.param);
      for (const c of pg.controls) if (c.if) condParams.add(c.if.param);
    }
    this.condParams = condParams;
    dev.getParams(blockId, [...condParams]);
    this.renderPages();
    setTimeout(() => this.block === blockId && this.renderPages(), 250);
  }

  renderMissing(info, haveDefs) {
    this.root.innerHTML = `
      <div class="ed-head"><div class="ed-title">${info.name}</div><button class="btn small ghost" data-close>✕</button></div>
      <div class="ed-missing">
        ${haveDefs
          ? `<p>${tr('This block type has no edit pages yet.')}</p>
             ${info.key === 'GLOBAL' || info.key === 'CONTROL' ? `<p class="dim">${tr('Read the block parameters again to edit it (this version reads more from the FM9):')}</p>
             <p><button type="button" class="btn primary" data-setup>${tr('Set up block editing…')}</button></p>` : ''}`
          : `<p>${tr('<b>The parameter descriptions are missing.</b> The app reads them from your FM9 and from the FM9-Edit installer (no need to install it).')}</p>
             <p><button type="button" class="btn primary" data-setup>${tr('Set up block editing…')}</button></p>
             <p class="dim">${tr('You can also choose an f9-params.json file you already generated:')}</p>
             <input type="file" accept=".json,application/json" data-file>`}
        <p class="error" data-err></p>
      </div>`;
    this.root.querySelector('[data-close]').onclick = () => this.close();
    const su = this.root.querySelector('[data-setup]');
    if (su) su.onclick = () => this.onSetup?.();
    const fi = this.root.querySelector('[data-file]');
    if (fi) fi.onchange = async () => {
      try { await this.loadFromFile(fi.files[0]); } catch (e) { this.root.querySelector('[data-err]').textContent = e.message; }
    };
  }

  // índice atual de um parâmetro de lista (a partir do valor normalizado)
  enumIndex(param) {
    const p = this.fam.params[param];
    const st = this.getDevice().paramState(this.block, param);
    if (!p || !st || st.value === undefined) return null;
    const n = p.values.length || Math.round(p.max - p.min) + 1;
    return Math.round(st.value * (n - 1));
  }

  currentPages() {
    const fam = this.fam;
    const typeIdx = fam.typeParam !== null ? this.enumIndex(fam.typeParam) : null;
    const variant = fam.variants.find((v) => !v.types || (typeIdx !== null && v.types.includes(typeIdx))) || fam.variants[0];
    const seen = new Set();
    const pages = [];
    for (const pg of variant.pages) {
      if (pg.when) {
        const idx = this.enumIndex(pg.when.param);
        if (idx === null || !pg.when.values.includes(idx)) continue;
      }
      if (seen.has(pg.name)) continue;
      seen.add(pg.name);
      pages.push(pg);
    }
    // páginas condicionais sem correspondência ainda: mostrar a primeira de cada nome
    if (!pages.length) for (const pg of variant.pages) if (!seen.has(pg.name)) { seen.add(pg.name); pages.push(pg); }
    return pages;
  }

  renderPages() {
    if (this.block === null || !this.fam) return;
    const dev = this.getDevice();
    const pages = this.currentPages();
    const typeSt = this.fam.typeParam !== null ? dev.paramState(this.block, this.fam.typeParam) : null;
    const t = this.root.querySelector('#edType');
    if (t) t.textContent = typeSt?.text || (this.fam.typeParam !== null ? tr('reading…') : '');
    const tsel = this.root.querySelector('#edTypeSel');
    const tidx = this.fam.typeParam !== null ? this.enumIndex(this.fam.typeParam) : null;
    if (tsel && tidx !== null && document.activeElement !== tsel) tsel.value = String(tidx);
    if (!pages.some((p) => p.name === this.pageName)) this.pageName = pages[0]?.name;
    const tabs = this.root.querySelector('#edTabs');
    tabs.innerHTML = pages.map((p) => `<button class="tab ${p.name === this.pageName ? 'sel' : ''}" data-page="${p.name}">${p.name}</button>`).join('');
    tabs.onclick = (e) => {
      const b = e.target.closest('[data-page]');
      if (b) { this.pageName = b.dataset.page; this.renderPages(); }
    };
    this.renderControls(pages.find((p) => p.name === this.pageName));
  }

  visible(ctl) {
    if (!ctl.if) return true;
    const st = this.getDevice().paramState(this.block, ctl.if.param);
    if (!st?.text) return true;
    return st.text.toUpperCase().includes(ctl.if.contains.toUpperCase());
  }

  renderControls(page) {
    const dev = this.getDevice();
    const main = this.root.querySelector('#edControls');
    const mix = this.root.querySelector('#edMixer');
    main.innerHTML = '';
    mix.innerHTML = '';
    main.classList.remove('ed-peq', 'ed-geq');
    this.dropGraph();
    this.controls.clear();
    this.peq = null;
    this.peqBands = null;
    if (!page) return;
    const toRead = new Set();
    const used = new Set();
    for (const ctl of page.controls) {
      if (used.has(ctl.param) || !this.visible(ctl)) continue;
      used.add(ctl.param);
      const def = this.fam.params[ctl.param];
      if (!def) continue;
      const el = this.makeControl(ctl, def);
      (ctl.mixer ? mix : main).append(el);
      this.controls.set(ctl.param, { el, def, ctl });
      this.updateControl(ctl.param);
      toRead.add(ctl.param);
      // bloco Cab: depois do Bank, o número/nome da IR com o botão para escolher
      if (def.values[0] === 'FACTORY 1' && this.fam.params[ctl.param + 4]) {
        const num = ctl.param + 4;
        const pick = this.makeIrPick(ctl, num);
        (ctl.mixer ? mix : main).append(pick);
        this.controls.set(num, { el: pick, def: this.fam.params[num], ctl: { param: num, widget: 'irpick', bank: ctl.param } });
        this.updateControl(num);
        toRead.add(num);
      }
    }
    clearTimeout(this._modScan);
    this._modScan = setTimeout(() => this.scanModifiers(), 300);
    if (this.isGeqPage(page)) this.layoutGeq(page, main, mix);
    if (this.famKey === 'PEQ' || (this.famKey === 'GLOBAL' && page.controls.some((c) => /^Frequency \d$/.test(c.label)))) this.layoutPeq(page, main, mix);
    for (const p of this.setupGraph(page, main)) toRead.add(p);
    dev.getParams(this.block, [...toRead]);
  }

  // ------------------------------------------------------------------ gráficos ao vivo (compressor, LFO, ADSR, delay, reverb, filtro)
  dropGraph() {
    clearInterval(this._livePoll);
    this._livePoll = null;
    this.bgraph?.destroy();
    this.bgraph = null;
    this.graphParams = null;
  }

  // devolve os parâmetros que o gráfico precisa (alguns estão noutras páginas)
  setupGraph(page, main) {
    if (!this.fam || this.famKey === 'MODIFIER') return [];
    // nome → parâmetros (pela ordem em que aparecem; a página atual primeiro)
    const idx = new Map();
    const addPage = (pg, only) => {
      const local = new Map();
      for (const c of pg.controls) {
        if (!this.fam.params[c.param]) continue;
        if (only && idx.has(c.label)) continue;
        if (!local.has(c.label)) local.set(c.label, []);
        if (!local.get(c.label).includes(c.param)) local.get(c.label).push(c.param);
      }
      for (const [k, v] of local) if (!idx.has(k)) idx.set(k, v);
    };
    addPage(page, false);
    for (const pg of this.currentPages()) if (pg !== page) addPage(pg, true);
    const param = (label, n = 0) => idx.get(label)?.[n];
    const has = (label, n = 0) => param(label, n) !== undefined;
    const onPage = (label) => page.controls.some((c) => c.label === label && this.fam.params[c.param]);
    const kind = graphKind(this.famKey, page.name, has, onPage);
    if (!kind) return [];
    const used = new Set();
    const ed = this;
    const ctx = {
      has,
      num(label, n = 0) { const p = param(label, n); if (p === undefined) return null; used.add(p); return ed.numValue(p); },
      text(label, n = 0) { const p = param(label, n); if (p === undefined) return null; used.add(p); return ed.textValue(p); },
      get type() { return ed.fam.typeParam !== null ? ed.textValue(ed.fam.typeParam) : ''; },
    };
    this.bgraph = new BlockGraph(main, kind, ctx, { famKey: this.famKey });
    this.bgraph.draw(); // marca os parâmetros usados
    this.graphParams = used;
    if (this.fam.typeParam !== null) used.add(this.fam.typeParam);
    this.startLive(page);
    return [...used];
  }

  // meters da FM9 (redução de ganho) e posição da ADSR, perguntados continuamente como no FM9-Edit
  startLive(page) {
    const dev = this.getDevice();
    const meters = LIVE[this.famKey];
    const mark = this.famKey === 'CONTROLLERS' ? ADSR_MARK[page.name] : undefined;
    if (!dev?.state.connected || (!meters && mark === undefined)) return;
    const block = this.block;
    const graph = this.bgraph;
    let misses = 0, busy = false;
    const ask = (pid) => dev.query(0x19, block, pid, buildEdit(dev.model, 0x19, block, pid, 0), 400);
    this._livePoll = setInterval(async () => {
      if (busy || this.bgraph !== graph || document.hidden) return;
      busy = true;
      try {
        if (meters) {
          const out = [];
          for (const m of meters) {
            const r = await ask(m.pid);
            if (!r || !Number.isFinite(r.value)) { out.length = 0; break; }
            out.push({ db: m.minDb + clamp01(r.value) * (m.maxDb - m.minDb) - m.maxDb, minDb: m.minDb - m.maxDb });
          }
          misses = out.length ? 0 : misses + 1;
          if (this.bgraph === graph) graph.setLive(out.length ? out : null);
        } else {
          const r = await ask(mark);
          misses = r && Number.isFinite(r.value) ? 0 : misses + 1;
          if (this.bgraph === graph) graph.setLive(r && Number.isFinite(r.value) ? { pos: clamp01(r.value) } : null);
        }
      } finally { busy = false; }
      // a FM9 não responde (outro firmware?): deixa de perguntar
      if (misses >= 5 && this.bgraph === graph) { clearInterval(this._livePoll); this._livePoll = null; }
    }, 150);
  }

  // valor numérico nas unidades que a FM9 mostra (ms, Hz, dB, %); enquanto se arrasta, pela escala
  numValue(param) {
    const def = this.fam.params[param];
    const st = this.getDevice().paramState(this.block, param);
    if (!def) return null;
    let scaled = null;
    if (st?.value !== undefined) {
      scaled = (def.kind & 0xf0) === 0x40 && def.min > 0 ? def.min * (def.max / def.min) ** st.value : def.min + st.value * (def.max - def.min);
    }
    this._unitF = this._unitF || new Map();
    const key = `${this.famKey}:${param}`;
    const m = this.dragging !== param && st?.text && /(-?\d+(?:\.\d+)?)\s*(k)?\s*(hz|db|ms|s\b|%)?/i.exec(st.text);
    // texto sem unidades: a escala da própria descrição é mais fiável (o texto pode ser outra coisa)
    if (m && (m[3] || scaled === null)) {
      let v = parseFloat(m[1]);
      const unit = (m[3] || '').toLowerCase();
      if (m[2] && unit === 'hz') v *= 1000;
      if (unit === 's') v *= 1000; // tempos sempre em ms
      if (scaled) this._unitF.set(key, v / scaled);
      return v;
    }
    if (scaled === null) return null;
    const f = this._unitF.get(key);
    return f ? scaled * f : scaled;
  }

  textValue(param) {
    const def = this.fam.params[param];
    const i = this.enumIndex(param);
    if (def?.values?.length && i !== null) return def.values[i] ?? null;
    return this.getDevice().paramState(this.block, param)?.text ?? null;
  }

  // ------------------------------------------------------------------ EQ gráfico: faders verticais, como no FM9-Edit
  isGeqPage(page) {
    // o bloco GEQ, os EQs do Setup e as páginas "Graphic EQ" de outros blocos (Wah, Drive, Amp…)
    const bands = page.controls.filter((c) => !c.mixer && c.widget === 'knob' && GEQ_LABEL.test(c.label));
    if (this.famKey === 'GEQ' || this.famKey === 'GLOBAL') return bands.length >= 3;
    return bands.length >= 5 && bands.filter((c) => /^\d/.test(c.label)).length >= 5;
  }

  layoutGeq(page, main, mix) {
    const wrap = document.createElement('div');
    wrap.className = 'geq';
    for (const c of page.controls) {
      const ctl = this.controls.get(c.param);
      if (!ctl) continue;
      if (!c.mixer && c.widget === 'knob' && GEQ_LABEL.test(c.label)) wrap.append(ctl.el);
    }
    for (const el of [...main.children]) mix.append(el);
    main.replaceChildren(wrap);
    main.classList.add('ed-geq');
  }

  // ------------------------------------------------------------------ EQ paramétrico: gráfico + bandas em colunas
  layoutPeq(page, main, mix) {
    const bands = [];
    const roles = { Frequency: 'freq', Gain: 'gain', Q: 'q', Type: 'type', Slope: 'slope' };
    for (const ctl of page.controls) {
      const m = /^(Frequency|Gain|Q|Type|Slope|S)\s*(\d)$/.exec(ctl.label);
      if (!m) continue;
      const i = Number(m[2]) - 1;
      bands[i] = bands[i] || { label: `${tr('Band')} ${i + 1}` };
      bands[i][m[1] === 'S' ? 'solo' : roles[m[1]]] = ctl.param;
    }
    if (!bands.length) return;
    this.peqBands = bands;
    const wrap = document.createElement('div');
    wrap.className = 'peq';
    const cols = document.createElement('div');
    cols.className = 'peq-bands';
    bands.forEach((b, i) => {
      const col = document.createElement('div');
      col.className = 'peq-band';
      col.innerHTML = `<div class="peq-band-n">${i + 1}</div>`;
      for (const role of ['freq', 'gain', 'slope', 'type', 'q', 'solo']) {
        const c = this.controls.get(b[role]);
        if (c) col.append(c.el);
      }
      col.addEventListener('pointerdown', () => this.peq?.select(i));
      col.addEventListener('focusin', () => this.peq?.select(i));
      cols.append(col);
    });
    // o que sobra (nível, balanço, bypass) vai para a coluna da direita
    for (const el of [...main.children]) mix.append(el);
    main.replaceChildren(wrap);
    this.peq = new PeqGraph(wrap, () => this.peqState(), (i, ch) => this.peqChange(i, ch));
    wrap.append(cols);
    main.classList.add('ed-peq');
    this.peqVisibility();
    for (const b of bands) for (const p of [b.freq, b.gain, b.q]) if (p !== undefined) this.updateControl(p);
  }

  // como no FM9-Edit: com o tipo "Blocking" (corte), a banda mostra a inclinação em vez do ganho
  peqVisibility() {
    for (const b of this.peqBands || []) {
      if (b.slope === undefined || b.type === undefined) continue;
      const idx = this.enumIndex(b.type);
      const blocking = idx !== null && /block/i.test(this.fam.params[b.type].values[idx] || '');
      this.controls.get(b.gain)?.el.classList.toggle('hidden', blocking);
      this.controls.get(b.slope)?.el.classList.toggle('hidden', !blocking);
    }
  }

  // no EQ paramétrico, frequência/ganho/Q sempre com unidades (também enquanto se arrasta)
  peqText(param) {
    if (!this.peqBands) return null;
    const b = this.peqBands.find((x) => x.freq === param || x.gain === param || x.q === param);
    if (!b) return null;
    const v = this.realValue(param, this.peqLocal);
    if (v === null || Number.isNaN(v)) return null;
    if (param === b.freq) return fmtFreq(v);
    if (param === b.gain) return `${v > 0 ? '+' : ''}${v.toFixed(2)} dB`;
    return `Q ${v.toFixed(3)}`;
  }

  // valor real de um parâmetro (Hz, dB, Q): pelo texto da FM9 se tiver unidades, senão pela escala
  realValue(param, local) {
    const def = this.fam.params[param];
    const st = this.getDevice().paramState(this.block, param);
    if (!def) return null;
    if (local?.has(param)) return local.get(param);
    const m = this.dragging !== param && st?.text && /(-?[\d.]+)\s*(k?)(hz|db)?/i.exec(st.text);
    if (m && m[3]) return parseFloat(m[1]) * (m[2] ? 1000 : 1);
    if (!st || st.value === undefined) return null;
    if ((def.kind & 0xf0) === 0x40) return def.min * (def.max / def.min) ** st.value;
    return def.min + st.value * (def.max - def.min);
  }

  normOf(param, real) {
    const def = this.fam.params[param];
    const v = (def.kind & 0xf0) === 0x40
      ? Math.log(real / def.min) / Math.log(def.max / def.min)
      : (real - def.min) / (def.max - def.min);
    return Math.max(0, Math.min(1, v));
  }

  peqState() {
    const local = this.peqLocal || new Map();
    return (this.peqBands || []).map((b, i) => {
      const freq = this.realValue(b.freq, local);
      if (freq === null) return null;
      const gain = b.gain !== undefined ? this.realValue(b.gain, local) ?? 0 : 0;
      const q = b.q !== undefined ? this.realValue(b.q, local) ?? 0.707 : 0.707;
      const tIdx = b.type !== undefined ? this.enumIndex(b.type) : null;
      const typeText = tIdx !== null ? this.fam.params[b.type].values[tIdx] || '' : 'Peaking';
      const last = i === this.peqBands.length - 1;
      let shape = 'peak';
      if (/block/i.test(typeText)) shape = i === 0 ? 'highpass' : 'lowpass';
      else if (/shelv/i.test(typeText)) shape = i < this.peqBands.length / 2 ? 'lowshelf' : last || i > this.peqBands.length / 2 ? 'highshelf' : 'peak';
      const sIdx = b.slope !== undefined ? this.enumIndex(b.slope) : null;
      const slopeText = sIdx !== null ? this.fam.params[b.slope].values[sIdx] : '';
      return { label: b.label, freq, gain, q, shape, on: true, typeText, slopeText, order: sIdx !== null ? sIdx + 1 : 2 };
    });
  }

  // arrastar um ponto no gráfico ou usar a roda: envia para a FM9 e mostra logo
  peqChange(i, ch) {
    const b = this.peqBands[i];
    this.peqLocal = this.peqLocal || new Map();
    const dev = this.getDevice();
    for (const [role, real] of Object.entries(ch)) {
      const param = b[role];
      if (param === undefined) continue;
      const def = this.fam.params[param];
      const clamped = Math.max(def.min, Math.min(def.max, real));
      this.peqLocal.set(param, clamped);
      dev.setParamNorm(this.block, param, this.normOf(param, clamped));
      this.updateControl(param);
    }
    clearTimeout(this._peqT);
    this._peqT = setTimeout(() => {
      this.peqLocal = null;
      dev.getParams(this.block, Object.keys(ch).map((r) => b[r]).filter((p) => p !== undefined));
    }, 400);
    this.peq.draw();
  }

  makeControl(ctl, def) {
    const el = document.createElement('div');
    el.className = `ctl ctl-${ctl.widget}`;
    el.dataset.param = ctl.param;
    // parâmetros que aceitam um modifier têm uma luz (acesa quando já têm um), como no FM9-Edit
    const dot = def.mod && this.famKey !== 'MODIFIER' ? `<button type="button" class="mod-dot" title="${tr('Modifier')}"></button>` : '';
    const label = `<div class="ctl-label" title="${ctl.label}">${dot}${ctl.label}</div>`;
    const isList = ctl.widget === 'select' || (ctl.widget === 'toggle' && def.values.length > 2);
    if (ctl.widget === 'bypass') {
      // o mesmo que o círculo do bloco: liga/desliga o bloco inteiro
      el.innerHTML = `<button type="button" class="btn small bypass-btn">${tr('Bypass')}</button>`;
      el.querySelector('button').onclick = () => {
        const dev = this.getDevice();
        const b = dev.state.blocks.find((x) => x.id === this.block);
        dev.setBypass(this.block, !b?.bypassed);
        this.syncBypass();
      };
    } else if (isList) {
      let list = (def.values.length ? def.values : rangeLabels(def)).map((v, i) => [v, i]);
      // tipos das bandas do EQ por ordem alfabética, como no FM9-Edit
      if (this.famKey === 'PEQ' && /^Type \d$/.test(ctl.label)) list = list.sort((a, b) => a[0].localeCompare(b[0]));
      const opts = list.map(([v, i]) => `<option value="${i}">${v}</option>`).join('');
      el.innerHTML = `${label}<select>${opts}</select>`;
      el.querySelector('select').onchange = (e) => this.setList(ctl.param, def, Number(e.target.value));
    } else if (ctl.widget === 'toggle') {
      el.innerHTML = `${label}<button class="switch"><span></span></button><div class="ctl-text"></div>`;
      el.querySelector('.switch').onclick = () => {
        const on = !el.querySelector('.switch').classList.contains('on');
        this.setList(ctl.param, def, on ? 1 : 0);
      };
    } else {
      el.innerHTML = `${label}<div class="ctl-text">–</div><input type="range" min="0" max="1000" step="1">`;
      const r = el.querySelector('input');
      r.onpointerdown = () => (this.dragging = ctl.param);
      r.onpointerup = r.onblur = () => (this.dragging = null);
      r.oninput = () => {
        this.manualValueText.delete(ctl.param);
        this.getDevice().setParamNorm(this.block, ctl.param, Number(r.value) / 1000);
        if (this.bgraph && this.graphParams?.has(ctl.param)) this.bgraph.draw();
        if (this.peq) {
          const tx = this.peqText(ctl.param);
          if (tx) el.querySelector('.ctl-text').textContent = tx;
          const i = this.peqBands.findIndex((b) => Object.values(b).includes(ctl.param));
          if (i >= 0) this.peq.active = i;
          this.peq.draw();
        }
      };
      // clicar no valor permite escrevê-lo (contribuição de MyOrk64)
      const value = el.querySelector('.ctl-text');
      value.title = tr('Click to edit');
      value.style.cursor = 'text';
      value.onclick = (e) => {
        e.stopPropagation();
        this.editControlValue(ctl.param, def, value, r);
      };
      r.ondblclick = () => this.getDevice().getParam(this.block, ctl.param);
    }
    const md = el.querySelector('.mod-dot');
    if (md) md.onclick = (e) => { e.stopPropagation(); this.onModifier?.(this.block, ctl.param, ctl.label); };
    return el;
  }

  // ------------------------------------------------------------------ escrever o valor à mão
  editControlValue(param, def, text, range) {
    if (text.querySelector('.ctl-value-edit')) return;
    const oldText = text.textContent;
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.className = 'ctl-value-edit';
    input.value = oldText;
    input.style.width = '100%';
    text.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      let real = NaN;
      let match = null;
      if (save) {
        match = /^\s*(?:Q\s*)?([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?)\s*(kHz|Hz|dB|%|ms|s|deg|°)?\s*$/i.exec(input.value);
        if (match) {
          const number = Number(match[1].replace(',', '.'));
          const suffix = (match[2] || '').toLowerCase();
          const factor = Number(def.scale) || 1;
          const displayFactor = suffix === 'khz' ? 1000
            : suffix === 's' && Number(def.unit) === 4 ? 1000
              : 1;
          // Scale maps the displayed unit to the stored real value.
          real = number * displayFactor / factor;
          if (!Number.isFinite(real)) real = NaN;
        }
      }
      text.textContent = oldText;
      if (!save) return;
      if (!Number.isFinite(real)) {
        const color = text.style.color;
        text.style.color = '#e5484d';
        setTimeout(() => { text.style.color = color; }, 350);
        return;
      }
      const min = Number(def.min);
      const max = Number(def.max);
      real = Math.max(min, Math.min(max, real));
      // Keep parameter precision: the slider is only a coarse visual indicator.
      const norm = this.normOf(param, real);
      const sliderValue = String(Math.round(norm * 1000));
      range.value = sliderValue;

      // Match the normal label's precision and unit, but show the exact entered
      // value (formatted only, never quantized to the slider step).
      const oldUnit = (oldText.match(/(kHz|Hz|dB|%|ms|s|deg|°)\s*$/i) || [])[1] || '';
      const numericDisplay = oldText.match(/[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)/);
      let decimals;
      if (numericDisplay && /[.,]/.test(numericDisplay[0])) {
        decimals = numericDisplay[0].split(/[.,]/)[1].length;
      } else {
        // If the label is not yet populated, use the precision implied by step.
        const step = Math.abs(Number(def.step));
        decimals = 0;
        if (step > 0 && Number.isFinite(step)) {
          for (let places = 0; places <= 10; places++) {
            if (Math.abs(step - Number(step.toFixed(places))) <= 1e-9 * Math.max(1, step)) {
              decimals = places;
              break;
            }
          }
        }
      }
      const prefix = /^\s*Q\s*/i.test(oldText) ? 'Q ' : '';
      const factor = Number(def.scale) || 1;
      const oldDisplayFactor = oldUnit.toLowerCase() === 'khz' ? 1000
        : oldUnit.toLowerCase() === 's' && Number(def.unit) === 4 ? 1000
          : 1;
      const displayValue = real * factor / oldDisplayFactor;
      const signPrefix = displayValue > 0 && numericDisplay?.[0].startsWith('+') ? '+' : '';
      const displayText = `${prefix}${signPrefix}${displayValue.toFixed(decimals)}${oldUnit ? ` ${oldUnit}` : ''}`;
      this.manualValueText.set(param, { text: displayText, norm });
      text.textContent = displayText;

      // Send the exact normalized float once through the established device path.
      this.getDevice().setParamNorm(this.block, param, norm);
      if (this.peq) {
        this.peqLocal = this.peqLocal || new Map();
        this.peqLocal.set(param, real);
        const i = this.peqBands.findIndex((b) => Object.values(b).includes(param));
        if (i >= 0) this.peq.active = i;
        this.peq.draw();
      }
      if (this.bgraph && this.graphParams?.has(param)) this.bgraph.draw();
    };
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    };
    input.onblur = () => finish(true);
    input.onclick = (e) => e.stopPropagation();
  }

  // acende as luzes dos parâmetros que já têm modifier (pergunta à FM9 um a um)
  async scanModifiers() {
    const dev = this.getDevice();
    const block = this.block;
    if (!dev?.state.connected || block === null) return;
    for (const [param, c] of [...this.controls]) {
      const dot = c.el.querySelector('.mod-dot');
      if (!dot) continue;
      const slot = await dev.modifierOf(block, param);
      if (this.block !== block) return;
      if (slot === null) continue;
      dot.classList.toggle('on', slot > 0);
      dot.dataset.slot = slot || '';
    }
  }

  // número da IR atual (como aparece na lista), a partir do valor do parâmetro
  irNum(bankParam, num) {
    const st = this.getDevice().paramState(this.block, num);
    const bank = this.enumIndex(bankParam);
    if (!st || st.value === undefined || bank === null) return null;
    const def = this.fam.params[num];
    const raw = Math.round(st.value * (def.max - def.min) + def.min);
    return irNumber(bank, raw);
  }

  makeIrPick(bankCtl, num) {
    const el = document.createElement('div');
    el.className = 'ctl ctl-irpick';
    el.dataset.param = num;
    const which = bankCtl.param === 0 ? 'IR 1' : bankCtl.param === 1 ? 'IR 2' : 'IR';
    el.innerHTML = `<div class="ctl-label">${which}</div>
      <button type="button" class="btn small ir-pick-btn">${tr('Choose IR…')}</button>
      <div class="ctl-text ir-name">…</div>`;
    el.querySelector('button').onclick = () => {
      const dev = this.getDevice();
      this.irPicker.open({
        title: `${blockInfo(this.block).name} — ${which}`,
        block: this.block,
        bankParam: bankCtl.param,
        numParam: num,
        params: this.fam.params,
        bank: this.enumIndex(bankCtl.param),
        number: this.irNum(bankCtl.param, num),
        onChosen: (bank, n, name) => {
          el.querySelector('.ir-name').textContent = `#${n} ${name || ''}`;
          setTimeout(() => dev.getParams(this.block, [bankCtl.param, num]), 250);
        },
      });
    };
    return el;
  }

  setList(param, def, index) {
    const dev = this.getDevice();
    dev.setParamRaw(this.block, param, def.values.length ? def.min + index : index);
    if (param === this.fam.typeParam || this.condParams.has(param)) {
      setTimeout(() => this.block !== null && (dev.getParams(this.block, [...this.condParams]), setTimeout(() => this.renderPages(), 150)), 120);
    }
  }

  // estado do botão Bypass do editor (vem do estado dos blocos, não de um parâmetro)
  syncBypass() {
    if (this.block === null) return;
    const b = this.getDevice()?.state.blocks.find((x) => x.id === this.block);
    for (const btn of this.root.querySelectorAll('.bypass-btn')) btn.classList.toggle('on', !!b?.bypassed);
  }

  updateControl(param) {
    const c = this.controls.get(param);
    if (!c) return;
    if (c.ctl.widget === 'bypass') { this.syncBypass(); return; }
    const st = this.getDevice().paramState(this.block, param);
    const { el, def } = c;
    if (c.ctl.widget === 'irpick') {
      const n = this.irNum(c.ctl.bank, param);
      const bank = this.enumIndex(c.ctl.bank);
      const name = cabListName(this.fam.params, bank, n, this.getDevice().userCabs);
      el.querySelector('.ir-name').textContent = n ? `#${n} ${name}` : '…';
      return;
    }
    const txt = el.querySelector('.ctl-text');
    // o valor escrito à mão fica visível enquanto a FM9 não mudar o parâmetro (cena, preset, pedal…)
    const manual = this.manualValueText.get(param);
    if (manual && !(st && Math.abs(st.value - manual.norm) < 2e-3)) this.manualValueText.delete(param);
    if (txt && !txt.querySelector('.ctl-value-edit')) txt.textContent = this.manualValueText.get(param)?.text || this.peqText(param) || st?.text || (st ? '' : '…');
    if (!st || st.value === undefined) return;
    const sel = el.querySelector('select');
    if (sel) {
      const n = sel.options.length;
      sel.value = String(Math.round(st.value * (n - 1)));
    }
    const sw = el.querySelector('.switch');
    if (sw) sw.classList.toggle('on', st.value >= 0.5);
    const r = el.querySelector('input[type=range]');
    if (r && this.dragging !== param) r.value = String(Math.round(st.value * 1000));
  }
/**
  // Übersetzt eine geparste Edit-Nachricht (beide Richtungen) in lesbaren Text.
  // Gibt bei jedem Problem null zurück, wirft nie.
  describeEdit(msg, dir) {
    try {
      if (!this.defs || msg?.type !== 'edit') return null;
      if (!Number.isFinite(msg.block) || !Number.isFinite(msg.param)) return null;
      const info = blockInfo(msg.block);
      if (!info) return null;
      const keys = Object.keys(this.defs.families || {});
      const famKey = [FAMILY[info.category], info.key, String(info.category || '').toUpperCase()]
        .find((k) => k && keys.includes(k));
      const fam = famKey && this.defs.families[famKey];
      const def = fam?.params?.[msg.param];
      if (!def) return null; // unbekannt: normale Zeile zeigen
      const arrow = dir === 'out' ? '->' : '<-';

      let label = null;
      for (const v of fam.variants || []) {
        for (const pg of v.pages || []) {
          const c = (pg.controls || []).find((x) => x.param === msg.param);
          if (c) { label = c.label; break; }
        }
        if (label) break;
      }
      label = label || `Param ${msg.param}`;

      let shown;
      if (msg.text) {
        shown = msg.text;
      } else if (Number.isFinite(msg.value)) {
        if (def.values && def.values.length) {
          const idx = Math.round(msg.value * (def.values.length - 1));
          shown = def.values[idx] ?? String(idx);
        } else {
          const real = (def.kind & 0xf0) === 0x40
            ? def.min * (def.max / def.min) ** msg.value
            : def.min + msg.value * (def.max - def.min);
          const factor = Number(def.scale) || 1;
          const step = Math.abs(Number(def.step)) || 0;
          let dec = 0;
          for (let p = 0; p <= 6 && step; p++) {
            if (Math.abs(step - Number(step.toFixed(p))) <= 1e-9 * Math.max(1, step)) { dec = p; break; }
          }
          shown = (real * factor).toFixed(dec);
        }
      } else {
        return null;
      }
      return `${arrow} ${info.name || 'Block ' + msg.block} · ${label} = ${shown}`;
    } catch {
      return null;
    }
  }
  **/
  // chamado pela app quando chega um valor da pedaleira
  onParam({ block, param }) {
    if (block !== this.block) return;
    if (this.condParams?.has(param) && !this.controls.has(param)) {
      clearTimeout(this._rp);
      this._rp = setTimeout(() => this.renderPages(), 80);
      return;
    }
    this.updateControl(param);
    if (this.bgraph && this.graphParams?.has(param)) {
      clearTimeout(this._gDraw);
      this._gDraw = setTimeout(() => this.bgraph?.draw(), 30);
    }
    if (this.peq) {
      const i = (this.peqBands || []).findIndex((b) => Object.values(b).includes(param));
      if (i >= 0 && this.dragging === param) this.peq.active = i;
      clearTimeout(this._peqDraw);
      this._peqDraw = setTimeout(() => { this.peqVisibility(); this.peq?.draw(); }, 30);
    }
    const pick = this.controls.get(param + 4);
    if (pick?.ctl.widget === 'irpick') this.updateControl(param + 4);
    if (param === this.fam?.typeParam) {
      const t = this.root.querySelector('#edType');
      if (t) t.textContent = this.getDevice().paramState(block, param)?.text || '';
    }
  }

  onReset() {
    if (this.block === null || !this.fam) return;
    this.getDevice().getParams(this.block, [...this.condParams]);
    setTimeout(() => this.renderPages(), 200);
  }
}

function rangeLabels(def) {
  const out = [];
  for (let v = def.min; v <= def.max && out.length < 512; v++) out.push(String(v));
  return out;
}

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
