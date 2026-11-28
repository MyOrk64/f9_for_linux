// Janela "Edit Modifier": liga um modifier a um parâmetro (Source), e edita-o como um bloco
// (o modifier é um bloco próprio da FM9, 3..34). Usa o mesmo editor dos blocos, dentro da janela.
import { t } from './i18n.js';
import { BlockEditor } from './editor.js';
import { blockInfo, MOD, buildEdit } from './protocol.js';

export class ModifierDialog {
  constructor(dialog, getDevice, mainEditor) {
    this.dlg = dialog;
    this.getDevice = getDevice;
    this.main = mainEditor;
    this.body = dialog.querySelector('[data-body]');
    this.editor = new BlockEditor(this.body, getDevice, null);
    this.editor.close = () => this.dlg.close();
    this.slot = 0;
    this.canvas = dialog.querySelector('[data-graph]');
    this.dlg.querySelector('[data-source]').onchange = (e) => this.setSource(Number(e.target.value));
    this.dlg.querySelector('[data-remove]').onclick = () => this.setSource(0);
    this.dlg.addEventListener('close', () => {
      clearInterval(this.poll);
      this.editor.block = null;
      this.main.scanModifiers();
    });
  }

  family() {
    const fam = this.main.defs?.families?.MODIFIER;
    if (!fam) return null;
    // Damping não está na página do FM9-Edit (é um controlo à parte): juntá-lo se a FM9 o descreveu
    const page = fam.variants[0]?.pages[0];
    if (page && fam.params[MOD.DAMPING]?.values.length && !page.controls.some((c) => c.param === MOD.DAMPING)) {
      page.controls.push({ label: 'Damping', param: MOD.DAMPING, widget: 'select', mixer: false });
    }
    return fam;
  }

  async open(block, param, label) {
    const dev = this.getDevice();
    if (!dev?.state.connected) return;
    this.target = { block, param };
    this.dlg.querySelector('[data-title]').textContent = `${t('Edit Modifier')}: ${blockInfo(block).name} – ${label}`;
    const fam = this.family();
    const src = this.dlg.querySelector('[data-source]');
    const list = fam?.params[MOD.SOURCE]?.values || ['NONE'];
    src.innerHTML = list.map((v, i) => `<option value="${i}">${v}</option>`).join('');
    this.dlg.querySelector('[data-missing]').classList.toggle('hidden', !!fam);
    if (!this.dlg.open) this.dlg.showModal();
    this.slot = (await dev.modifierOf(block, param)) || 0;
    this.show();
  }

  show() {
    const has = this.slot > 0;
    this.dlg.querySelector('[data-remove]').classList.toggle('hidden', !has);
    this.dlg.querySelector('[data-hint]').classList.toggle('hidden', has);
    this.body.classList.toggle('hidden', !has);
    const src = this.dlg.querySelector('[data-source]');
    if (!has) { src.value = '0'; this.editor.block = null; this.body.innerHTML = ''; return; }
    this.editor.defs = this.main.defs;
    this.editor.open(this.slot);
    // posição atual da fonte (o ponto no gráfico): o FM9-Edit pergunta-a continuamente com 0x19
    clearInterval(this.poll);
    this.pos = null;
    this.poll = setInterval(async () => {
      if (!this.dlg.open || !this.slot) return;
      const dev = this.getDevice();
      const r = await dev.query(0x19, this.slot, MOD.XMARK, buildEdit(dev.model, 0x19, this.slot, MOD.XMARK, 0), 500);
      if (r && Number.isFinite(r.value)) { this.pos = Math.max(0, Math.min(1, r.value)); this.drawGraph(); }
    }, 200);
    setTimeout(() => this.drawGraph(), 500);
    const st = this.getDevice().paramState(this.slot, MOD.SOURCE);
    if (st?.value !== undefined) src.value = String(Math.round(st.value * (src.options.length - 1)));
    setTimeout(() => {
      const s2 = this.getDevice().paramState(this.slot, MOD.SOURCE);
      if (s2?.value !== undefined) src.value = String(Math.round(s2.value * (src.options.length - 1)));
    }, 400);
  }

  async setSource(index) {
    const dev = this.getDevice();
    const { block, param } = this.target;
    if (!index) {
      if (this.slot) dev.removeModifier(this.slot);
      this.slot = 0;
      this.show();
      return;
    }
    if (!this.slot) {
      const slot = await dev.addModifier(block, param);
      if (!slot) {
        this.dlg.querySelector('[data-hint]').textContent = t('The FM9 did not create the modifier (all 32 may be in use in this preset).');
        return;
      }
      this.slot = slot;
    }
    dev.setParamRaw(this.slot, MOD.SOURCE, index);
    this.show();
  }

  // Curva do modifier (aproximada, segundo o manual da FM9): Start, Mid e End são a saída com a fonte
  // a 0 %, 50 % e 100 %; Slope dá a forma em "S"; Scale estica na vertical e Offset sobe ou desce.
  curve(x) {
    const v = (p, d) => { const r = this.editor.realValue(p); return r === null || Number.isNaN(r) ? d : r; };
    const S = v(MOD.START, 0), M = v(MOD.MID, 0.5), E = v(MOD.END, 1), slope = v(MOD.SLOPE, 0.5);
    const scale = v(MOD.SCALE, 1), offset = v(MOD.OFFSET, 0);
    const s = (slope - 0.5) * 2;
    const xs = x - (s * 0.9 * Math.sin(2 * Math.PI * x)) / (2 * Math.PI);
    const y = S + (4 * M - 3 * S - E) * xs + (2 * S + 2 * E - 4 * M) * xs * xs;
    return Math.max(0, Math.min(1, y * scale + offset));
  }

  drawGraph() {
    const c = this.canvas;
    if (!c || !this.slot) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w || !h) return;
    c.width = w * dpr; c.height = h * dpr;
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#07080a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#23272e'; g.lineWidth = 1;
    for (let i = 1; i < 3; i++) {
      g.beginPath(); g.moveTo((w * i) / 3, 0); g.lineTo((w * i) / 3, h); g.stroke();
      g.beginPath(); g.moveTo(0, (h * i) / 3); g.lineTo(w, (h * i) / 3); g.stroke();
    }
    g.beginPath();
    for (let i = 0; i <= w; i++) {
      const y = h - 3 - this.curve(i / w) * (h - 6);
      i ? g.lineTo(i, y) : g.moveTo(i, y);
    }
    g.strokeStyle = '#2fd3f5'; g.lineWidth = 2; g.stroke();
    if (this.pos !== null) {
      g.beginPath();
      g.arc(this.pos * w, h - 3 - this.curve(this.pos) * (h - 6), 5, 0, Math.PI * 2);
      g.fillStyle = '#f2a33a'; g.fill();
    }
  }

  onParam(p) {
    if (this.dlg.open && p.block === this.slot) {
      this.editor.onParam(p);
      this.drawGraph();
      if (p.param === MOD.SOURCE) {
        const src = this.dlg.querySelector('[data-source]');
        const st = this.getDevice().paramState(this.slot, MOD.SOURCE);
        if (st?.value !== undefined && document.activeElement !== src) src.value = String(Math.round(st.value * (src.options.length - 1)));
      }
    }
  }
}
