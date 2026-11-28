// Escolher a IR de um bloco Cab com um clique (como o "Picker" do FM9-Edit).
// Bancos: FACTORY 1, FACTORY 2, USER, LEGACY. Os nomes vêm das definições importadas do FM9-Edit;
// os de USER podem ser relidos da FM9.
import { IR } from './protocol.js';
import { t } from './i18n.js';

// índice do banco (parâmetro Bank) -> lista de nomes nas definições
const BANKS = [
  { idx: 0, label: 'Factory 1', prefix: 'F1', list: '65520' },
  { idx: 1, label: 'Factory 2', prefix: 'F2', list: '65521' },
  { idx: 2, label: 'User', prefix: 'U1', list: '65523', user: true },
  { idx: 3, label: 'Legacy', prefix: 'LG', list: '65522' },
];

export class IrPicker {
  constructor(dialog, getDevice) {
    this.d = dialog;
    this.getDevice = getDevice;
    this.q = (s) => dialog.querySelector(s);
    this.q('[data-banks]').onclick = (e) => {
      const b = e.target.closest('[data-bank]');
      if (b) { this.bank = Number(b.dataset.bank); this.render(); }
    };
    this.q('[data-search]').oninput = () => this.render();
    this.q('[data-list]').onclick = (e) => {
      const it = e.target.closest('[data-n]');
      if (it) this.choose(Number(it.dataset.n));
    };
    this.q('[data-refresh]').onclick = () => this.refreshUser();
  }

  // ctx: {block, bankParam, numParam, params (definições do bloco), bank, number, onChosen}
  open(ctx) {
    this.ctx = ctx;
    this.bank = BANKS.some((b) => b.idx === ctx.bank) ? ctx.bank : 0;
    this.q('[data-search]').value = '';
    this.q('[data-title]').textContent = ctx.title;
    this.render();
    this.d.showModal();
    this.q('[data-list] .cur')?.scrollIntoView({ block: 'center' });
  }

  names(bank) {
    const b = BANKS.find((x) => x.idx === bank);
    const base = this.ctx.params[b.list]?.values || [];
    if (!b.user) return base;
    const live = this.getDevice()?.userCabs || new Map();
    return Array.from({ length: IR.SLOTS }, (_, i) => live.get(i + 1) ?? base[i] ?? '');
  }

  render() {
    const q = this.q('[data-search]').value.trim().toLowerCase();
    this.q('[data-banks]').innerHTML = BANKS.map((b) => `<button type="button" class="tab ${b.idx === this.bank ? 'sel' : ''}" data-bank="${b.idx}">${b.label}</button>`).join('');
    const b = BANKS.find((x) => x.idx === this.bank);
    this.q('[data-refresh]').classList.toggle('hidden', !b.user);
    const names = this.names(this.bank);
    const items = [];
    names.forEach((name, i) => {
      const n = i + 1;
      const empty = !name || name === '<EMPTY>';
      if (q && (empty || !(name.toLowerCase().includes(q) || String(n).includes(q)))) return;
      if (empty && b.user && !q) {
        items.push(`<button type="button" class="ir-item empty" data-n="${n}"><span class="irn">${b.prefix}.${String(n).padStart(4, '0')}</span> &lt;${t('empty')}&gt;</button>`);
        return;
      }
      const cur = this.ctx.bank === this.bank && this.ctx.number === n ? ' cur' : '';
      items.push(`<button type="button" class="ir-item${cur}" data-n="${n}" title="${esc(name)}"><span class="irn">${b.prefix}.${String(n).padStart(4, '0')}</span> ${esc(name)}</button>`);
    });
    this.q('[data-list]').innerHTML = items.join('') || `<p class="dim">${t('Nothing found.')}</p>`;
    this.q('[data-info]').textContent = names.length ? '' : t('No names for this bank: run f9-linux-import with an up-to-date FM9-Edit.');
  }

  async choose(n) {
    const { block, bankParam, numParam } = this.ctx;
    const dev = this.getDevice();
    const name = this.names(this.bank)[n - 1];
    if (BANKS.find((x) => x.idx === this.bank).user && (!name || name === '<EMPTY>')) {
      this.q('[data-info]').textContent = t('Slot {n} is empty. Import an IR into it first (IRs button).', { n });
      return;
    }
    if (this.ctx.bank !== this.bank) dev.setParamRaw(block, bankParam, this.bank);
    // User: o valor é o número do slot (captura: U1.0154 -> 154). Factory/Legacy: começa em 0.
    const raw = irRaw(this.bank, n);
    setTimeout(() => dev.setParamRaw(block, numParam, raw), this.ctx.bank !== this.bank ? 80 : 0);
    this.ctx.bank = this.bank;
    this.ctx.number = n;
    this.d.close();
    this.ctx.onChosen?.(this.bank, n, name);
  }

  async refreshUser() {
    const dev = this.getDevice();
    if (!dev?.state.connected) return;
    const btn = this.q('[data-refresh]');
    btn.disabled = true;
    for (let n = 1; n <= IR.SLOTS; n++) {
      if (!this.d.open) break;
      await dev.cabName(n);
      if (n % 32 === 0) { btn.textContent = t('Reading… {n}/1024', { n }); this.render(); }
    }
    btn.textContent = t('Reload from FM9');
    btn.disabled = false;
    this.render();
  }
}

// número mostrado (1, 2, 3…) <-> valor do parâmetro no aparelho
export function irRaw(bank, n) {
  return BANKS.find((x) => x.idx === bank)?.user ? n : n - 1;
}
export function irNumber(bank, raw) {
  return BANKS.find((x) => x.idx === bank)?.user ? raw : raw + 1;
}

export function cabListName(params, bank, n, userCabs) {
  const b = BANKS.find((x) => x.idx === bank);
  if (!b || !n) return '';
  if (b.user && userCabs?.has(n)) return userCabs.get(n);
  return params[b.list]?.values?.[n - 1] || '';
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
