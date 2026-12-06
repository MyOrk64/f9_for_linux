// Janela "Backup": guarda presets e as definições do sistema em ficheiros .syx, como o FM9-Edit.
// Só lê da FM9 (não altera nada). Protocolo documentado pelo projeto ForgeFX (ver NOTICE).
import { t } from './i18n.js';
import { presetLabel, NUM_PRESETS } from './protocol.js';

function download(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]+/g, '_');
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export class BackupDialog {
  constructor(dialog, getDevice) {
    this.dlg = dialog;
    this.getDevice = getDevice;
    this.busy = false;
    this.cancelled = false;
    this.q('[data-current]').onclick = () => this.saveCurrent();
    this.q('[data-range]').onclick = () => this.saveRange();
    this.q('[data-system]').onclick = () => this.saveSystem();
    this.q('[data-cancel]').onclick = () => { this.cancelled = true; };
    this.dlg.addEventListener('close', () => { this.cancelled = true; });
  }

  q(sel) { return this.dlg.querySelector(sel); }

  status(text, cls = '') {
    const el = this.q('[data-status]');
    el.textContent = text;
    el.className = `ir-status ${cls}`;
  }

  progress(p) {
    const bar = this.q('[data-progress]');
    bar.classList.toggle('hidden', p === null);
    if (p !== null) bar.firstElementChild.style.width = `${Math.round(p * 100)}%`;
  }

  open() {
    const dev = this.getDevice();
    if (!this.busy) {
      this.progress(null);
      this.status(dev?.state.connected ? '' : t('Connect the FM9 first.'));
      const from = this.q('[data-from]'), to = this.q('[data-to]');
      if (!from.value) { from.value = presetLabel(0); to.value = presetLabel(NUM_PRESETS - 1); }
    }
    this.dlg.showModal();
  }

  async run(fn) {
    const dev = this.getDevice();
    if (this.busy) return;
    if (!dev?.state.connected) { this.status(t('Connect the FM9 first.'), 'error'); return; }
    this.busy = true;
    this.cancelled = false;
    this.dlg.classList.add('busy');
    try { await fn(dev); } catch (e) { this.status(e.message, 'error'); }
    this.busy = false;
    this.dlg.classList.remove('busy');
  }

  fileName(dev, n) {
    const name = dev.state.presetNames.get(n) || '';
    return `FM9 ${presetLabel(n)}${name ? ' ' + name.trim() : ''}.syx`;
  }

  saveCurrent() {
    return this.run(async (dev) => {
      const n = dev.state.preset.number ?? 0;
      this.status(t('Reading preset {n}…', { n: presetLabel(n) }));
      const bytes = await dev.backupPreset(n);
      if (!bytes) { this.status(t('The FM9 did not send the preset.'), 'error'); return; }
      download(bytes, this.fileName(dev, n));
      this.status(t('Saved: {file}. The preset as stored on the FM9 (unsaved edits are not included).', { file: this.fileName(dev, n) }), 'ok');
    });
  }

  saveRange() {
    return this.run(async (dev) => {
      const off = presetLabel(0) === '001' || presetLabel(0) === '1' ? 1 : 0;
      const a = parseInt(this.q('[data-from]').value, 10) - off;
      const b = parseInt(this.q('[data-to]').value, 10) - off;
      if (!(a >= 0 && b >= a && b < NUM_PRESETS)) { this.status(t('Invalid number.'), 'error'); return; }
      const parts = [];
      const failed = [];
      for (let n = a; n <= b; n++) {
        if (this.cancelled) { this.status(t('Cancelled.')); this.progress(null); return; }
        this.progress((n - a) / (b - a + 1));
        this.status(t('Reading preset {n}…', { n: presetLabel(n) }) + ` (${n - a + 1}/${b - a + 1})`);
        const bytes = await dev.backupPreset(n);
        if (bytes) parts.push(bytes); else failed.push(presetLabel(n));
        // a FM9 deixou de responder: pára, em vez de continuar a pedir os restantes
        if (failed.length >= 3 && !parts.length) break;
        if (!dev.state.connected) break;
      }
      this.progress(1);
      if (!parts.length) { this.status(t('The FM9 did not send the preset.'), 'error'); return; }
      const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
      let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      const file = `FM9 presets ${presetLabel(a)}-${presetLabel(b)}.syx`;
      download(all, file);
      this.status(t('Saved: {file} ({n} presets).', { file, n: parts.length })
        + (failed.length ? ' ' + t('Not read: {list}.', { list: failed.join(', ') }) : ''), failed.length ? 'error' : 'ok');
    });
  }

  saveSystem() {
    return this.run(async (dev) => {
      this.status(t('Reading the system settings…'));
      const bytes = await dev.backupSystem();
      if (!bytes) { this.status(t('The FM9 did not send the system backup.'), 'error'); return; }
      const d = new Date();
      const file = `FM9 system ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.syx`;
      download(bytes, file);
      this.status(t('Saved: {file}.', { file }), 'ok');
    });
  }
}
