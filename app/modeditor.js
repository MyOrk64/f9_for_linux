// Janela "Edit Modifier": liga um modifier a um parâmetro (Source), e edita-o como um bloco
// (o modifier é um bloco próprio da FM9, 3..34). Usa o mesmo editor dos blocos, dentro da janela.
import { t } from './i18n.js';
import { BlockEditor } from './editor.js';
import { blockInfo, MOD } from './protocol.js';

export class ModifierDialog {
  constructor(dialog, getDevice, mainEditor) {
    this.dlg = dialog;
    this.getDevice = getDevice;
    this.main = mainEditor;
    this.body = dialog.querySelector('[data-body]');
    this.editor = new BlockEditor(this.body, getDevice, null);
    this.editor.close = () => this.dlg.close();
    this.slot = 0;
    this.dlg.querySelector('[data-source]').onchange = (e) => this.setSource(Number(e.target.value));
    this.dlg.querySelector('[data-remove]').onclick = () => this.setSource(0);
    this.dlg.addEventListener('close', () => {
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

  onParam(p) {
    if (this.dlg.open && p.block === this.slot) {
      this.editor.onParam(p);
      if (p.param === MOD.SOURCE) {
        const src = this.dlg.querySelector('[data-source]');
        const st = this.getDevice().paramState(this.slot, MOD.SOURCE);
        if (st?.value !== undefined && document.activeElement !== src) src.value = String(Math.round(st.value * (src.options.length - 1)));
      }
    }
  }
}
