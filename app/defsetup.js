// Janela "Preparar a edição dos blocos": lê as definições da FM9 e as páginas do FM9-Edit.exe,
// constrói a descrição dos parâmetros e guarda-a no editor.
import { t } from './i18n.js';
import { extractExe, loadEditorFile, buildDefs } from './defsbuilder.js';

const ERRORS = {
  notExe: 'This is not FM9-Edit. Choose the FM9-Edit installer downloaded from fractalaudio.com.',
  noExeInZip: 'There is no FM9-Edit.exe inside this .zip.',
  installer: 'This FM9-Edit installer could not be opened. Extract it with “innoextract” and choose the FM9-Edit.exe it creates.',
  noLayouts: 'This FM9-Edit.exe has no block pages. Is it really FM9-Edit?',
};

export class DefsSetup {
  constructor(dialog, getDevice, editor, onDone) {
    this.dlg = dialog;
    this.getDevice = getDevice;
    this.editor = editor;
    this.onDone = onDone;
    this.running = false;
    this.cancelled = false;
    this.q('[data-start]').onclick = () => this.start();
    this.dlg.addEventListener('close', () => { this.cancelled = true; });
  }

  q(sel) { return this.dlg.querySelector(sel); }

  status(text, cls = '') {
    const el = this.q('[data-status]');
    el.textContent = text;
    el.className = `ir-status ${cls}`;
  }

  setProgress(p, show = true) {
    const bar = this.q('[data-progress]');
    bar.classList.toggle('hidden', !show);
    bar.firstElementChild.style.width = `${Math.round(p * 100)}%`;
  }

  // first = aberta sozinha ao ligar a FM9 pela primeira vez
  open(first = false) {
    this.q('[data-first]').classList.toggle('hidden', !first);
    if (!this.running) {
      this.setProgress(0, false);
      this.status(this.getDevice()?.state.connected ? '' : t('Connect the FM9 first.'));
    }
    this.dlg.showModal();
  }

  async start() {
    if (this.running) return;
    const dev = this.getDevice();
    if (!dev?.state.connected) { this.status(t('Connect the FM9 first.'), 'error'); return; }
    const file = this.q('[data-exe]').files[0];
    if (!file) { this.status(t('Choose the FM9-Edit installer first.'), 'error'); return; }
    this.running = true;
    this.cancelled = false;
    const btn = this.q('[data-start]');
    btn.disabled = true;
    try {
      this.status(t('Opening FM9-Edit… (this takes a few seconds)'));
      let edit;
      try {
        edit = await loadEditorFile(await extractExe(new Uint8Array(await file.arrayBuffer())));
      } catch (e) {
        this.status(e.code ? t(ERRORS[e.code]) : e.message, 'error');
        return;
      }
      this.setProgress(0);
      const defs = await dev.readDefinitions((p, what) => {
        this.setProgress(p);
        this.status(t('Reading from the FM9… {p}%', { p: Math.round(p * 100) }) + (what ? ` (${what})` : ''));
      }, () => this.cancelled);
      if (!defs) { this.status(t('Cancelled.')); return; }
      const data = await buildDefs(edit, defs, dev.state.firmware);
      const n = Object.keys(data.families).length;
      if (!n) { this.status(t('Nothing could be matched. Use the FM9-Edit version that matches your firmware.'), 'error'); return; }
      this.editor.setDefs(data);
      if (this.editor.saveFailed) { this.status(t('Read, but it could not be saved in the app: it will be lost when you close it.'), 'error'); this.onDone?.(); return; }
      this.status(t('Done: {n} block types can be edited (firmware {fw}).', { n, fw: data.firmware }) + ' '
        + t('Saved in the app: you only need to read them again after updating the FM9 firmware.'), 'ok');
      this.onDone?.();
    } catch (e) {
      this.status(e.message, 'error');
    } finally {
      this.running = false;
      btn.disabled = false;
    }
  }
}
