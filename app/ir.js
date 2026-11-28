// Janela "Importar IRs": envia ficheiros .syx (IR da Fractal) para slots de User Cab.
import { IR } from './protocol.js';
import { t } from './i18n.js';

export class IrImporter {
  constructor(dialog, getDevice) {
    this.d = dialog;
    this.getDevice = getDevice;
    this.q = (sel) => dialog.querySelector(sel);
    this.armed = null;
    this.q('[data-files]').onchange = () => this.updateFiles();
    this.q('[data-slot]').oninput = () => { this.armed = null; this.lookup(); };
    this.q('[data-free]').onclick = () => this.findFree();
    this.q('[data-import]').onclick = () => this.run();
  }

  open() {
    const dev = this.getDevice();
    this.q('[data-log]').innerHTML = '';
    this.setProgress(0, false);
    if (!dev?.state.connected) {
      this.q('[data-status]').textContent = t('Connect the FM9 first.');
    } else {
      this.q('[data-status]').textContent = '';
      this.lookup();
    }
    this.d.showModal();
  }

  files() {
    return [...this.q('[data-files]').files];
  }

  updateFiles() {
    const n = this.files().length;
    this.q('[data-count]').textContent = n > 1 ? t('{n} files: they go into consecutive empty slots, starting from the chosen one.', { n }) : '';
    this.armed = null;
  }

  slot() {
    return Number(this.q('[data-slot]').value);
  }

  async lookup() {
    const n = this.slot();
    const info = this.q('[data-slotname]');
    if (!(n >= 1 && n <= IR.SLOTS)) { info.textContent = ''; return; }
    info.textContent = t('reading…');
    const name = await this.getDevice()?.cabName(n);
    if (this.slot() !== n) return;
    info.textContent = name === null ? t('(no answer)') : isEmpty(name) ? t('empty') : t('in use: “{name}”', { name });
    info.className = isEmpty(name) ? 'ok' : 'warn';
  }

  async findFree() {
    const dev = this.getDevice();
    if (!dev?.state.connected) return;
    this.q('[data-slotname]').textContent = t('searching…');
    const n = await dev.findFreeCab(Math.max(1, this.slot() || 1));
    if (n === null) { this.q('[data-slotname]').textContent = t('no empty slots from here on'); return; }
    this.q('[data-slot]').value = n;
    this.lookup();
  }

  setProgress(p, show = true) {
    const bar = this.q('[data-progress]');
    bar.classList.toggle('hidden', !show);
    bar.firstElementChild.style.width = `${Math.round(p * 100)}%`;
  }

  log(text, kind = '') {
    const li = document.createElement('li');
    li.className = kind;
    li.textContent = text;
    this.q('[data-log]').append(li);
  }

  async run() {
    const dev = this.getDevice();
    const files = this.files();
    const status = this.q('[data-status]');
    if (!dev?.state.connected) { status.textContent = t('Connect the FM9 first.'); return; }
    if (!files.length) { status.textContent = t('Choose at least one .syx file.'); return; }
    let slot = this.slot();
    if (!(slot >= 1 && slot <= IR.SLOTS)) { status.textContent = t('Choose a slot between 1 and 1024.'); return; }

    // um só ficheiro num slot ocupado: pedir confirmação (segundo clique)
    if (files.length === 1) {
      const name = await dev.cabName(slot);
      if (!isEmpty(name) && this.armed !== slot) {
        this.armed = slot;
        status.textContent = t('Slot {n} has “{name}”. Click Import again to replace it.', { n: slot, name });
        return;
      }
    }
    this.armed = null;
    const btn = this.q('[data-import]');
    btn.disabled = true;
    status.textContent = '';
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (files.length > 1) {
          // vários ficheiros: só slots vazios
          const free = await dev.findFreeCab(slot);
          if (free === null) { this.log(`${f.name}: ${t('no more empty slots.')}`, 'error'); break; }
          slot = free;
        }
        status.textContent = t('Sending {file} to slot {n}…', { file: f.name, n: slot });
        const bytes = new Uint8Array(await f.arrayBuffer());
        const r = await dev.importIR(bytes, slot, (p) => this.setProgress((i + p) / files.length));
        if (r.error) this.log(`${f.name}: ${r.error}`, 'error');
        else this.log(`${f.name} → User Cab ${slot} ("${r.name || t('no name')}")`, 'ok');
        slot++;
      }
      status.textContent = t('Done. The IRs are available right away in the Cab block (User bank).');
    } finally {
      btn.disabled = false;
      this.q('[data-slot]').value = Math.min(slot, IR.SLOTS);
      this.lookup();
    }
  }
}

function isEmpty(name) {
  return name === '' || name === '<EMPTY>';
}
