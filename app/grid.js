// Grelha de routing (6 linhas × 14 colunas): ver, pôr e apagar blocos, ligar e desligar cabos, guardar.
import { t } from './i18n.js';
import { openMenu } from './menu.js';
import { BLOCKS, blockInfo, GRID_COLS, GRID_ROWS, SHUNT_BASE, cellOf, colOf, rowOf, presetLabel, NUM_PRESETS, getPresetOffset } from './protocol.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIDDEN = new Set(['system']);
// existem no Axe-Fx III, mas a FM9 não os tem
const NOT_ON_FM9 = new Set(['irplayer', 'tonematch', 'rta']);

const TOOLS = {
  edit: 'Click a block to edit it, or an empty cell to add a block. Drag a block to move it.',
  link: 'Click the block the cable comes out of, then the block it goes into (always to the right).',
  unlink: 'Click both ends of the cable to remove (neighbouring columns).',
  delete: 'Click a block to delete it (click again to confirm).',
  copy: 'Click a block to copy it (with all its parameters).',
  paste: 'Click an empty cell to paste the copied block.',
  move: 'Click the block to move, then the empty cell to move it to. You can also drag blocks with the mouse.',
};

export class GridView {
  constructor({ root, toolbar, msg, dialog, getDevice, onOpenBlock, getOpenBlock }) {
    this.root = root;
    this.toolbar = toolbar;
    this.msg = msg;
    this.dialog = dialog;
    this.getDevice = getDevice;
    this.onOpenBlock = onOpenBlock;
    this.getOpenBlock = getOpenBlock;
    this.tool = 'edit';
    this.pending = null; // primeira célula escolhida (ligar/desligar/apagar)
    this.cells = [];
    this.build();
  }

  build() {
    this.root.innerHTML = '';
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.classList.add('grid-cables');
    this.root.append(this.svg);
    for (let row = 0; row < GRID_ROWS; row++) {
      for (let col = 0; col < GRID_COLS; col++) {
        const el = document.createElement('div');
        const cell = cellOf(col, row);
        el.className = 'gcell';
        el.dataset.cell = cell;
        el.style.gridRow = row + 1;
        el.style.gridColumn = col + 1;
        el.title = t('Row {r}, column {c}', { r: row + 1, c: col + 1 });
        this.root.append(el);
        this.cells[cell] = el;
      }
    }
    this.root.onclick = (e) => {
      const el = e.target.closest('.gcell');
      if (el) this.click(Number(el.dataset.cell));
    };
    this.root.oncontextmenu = (e) => {
      const el = e.target.closest('.gcell');
      if (!el) return;
      e.preventDefault();
      this.contextMenu(Number(el.dataset.cell), e.clientX, e.clientY);
    };
    this.toolbar.onclick = (e) => {
      const b = e.target.closest('[data-tool]');
      if (b) this.setTool(b.dataset.tool);
      if (e.target.closest('[data-save]')) this.askSave();
      if (e.target.closest('[data-savecopy]')) this.askSaveCopy();
    };
    this.dialog.querySelector('[data-search]').oninput = () => this.fillDialog();
    this.dialog.querySelector('[data-list]').onclick = (e) => {
      const b = e.target.closest('[data-block]');
      if (!b) return;
      this.dialog.close();
      this.getDevice().placeBlock(this.addCell, Number(b.dataset.block));
      this.say(t('Adding {name}…', { name: b.dataset.name }));
    };
    new ResizeObserver(() => this.drawCables()).observe(this.root);
    this.bindDrag();
    this.setTool('edit');
  }

  setTool(tool) {
    this.tool = tool;
    this.pending = null;
    for (const b of this.toolbar.querySelectorAll('[data-tool]')) b.classList.toggle('active', b.dataset.tool === tool);
    this.say(t(TOOLS[tool]));
    this.render();
  }

  say(text, kind = '') {
    this.msg.className = `grid-msg ${kind}`;
    this.msg.textContent = text;
  }

  grid() {
    return this.getDevice()?.state.grid || null;
  }

  // ------------------------------------------------------------------ desenho
  render() {
    const dev = this.getDevice();
    const g = this.grid();
    const st = new Map((dev?.state.blocks || []).map((b) => [b.id, b]));
    for (let cell = 0; cell < GRID_COLS * GRID_ROWS; cell++) {
      const el = this.cells[cell];
      const c = g?.[cell];
      const id = c?.block || 0;
      el.className = 'gcell';
      el.innerHTML = '';
      el.draggable = id >= SHUNT_BASE;
      if (id >= SHUNT_BASE) el.classList.add('shunt');
      else if (id) {
        const info = blockInfo(id);
        const s = st.get(id);
        el.classList.add('block-cell', `cat-${info.category}`);
        el.draggable = true;
        if (s?.bypassed) el.classList.add('bypassed');
        el.innerHTML = `<span class="gname">${info.name.replace(/ 1$/, '')}</span>${s && s.numChannels > 1 ? `<span class="gch">${'ABCD'[s.channel]}</span>` : ''}`;
        el.title = `${info.name} — ${t('row {r}, column {c}', { r: rowOf(cell) + 1, c: colOf(cell) + 1 })}`;
      }
      if (this.pending === cell) el.classList.add('pending');
      if (id && id < SHUNT_BASE && this.getOpenBlock() === id) el.classList.add('open');
    }
    this.drawCables();
    if (dev?.state.gridError) this.say(dev.state.gridError, 'error');
  }

  center(cell, side) {
    const el = this.cells[cell];
    const x = el.offsetLeft + (side === 'in' ? 0 : side === 'out' ? el.offsetWidth : el.offsetWidth / 2);
    return [x, el.offsetTop + el.offsetHeight / 2];
  }

  drawCables() {
    const g = this.grid();
    const svg = this.svg;
    svg.setAttribute('width', this.root.scrollWidth);
    svg.setAttribute('height', this.root.scrollHeight);
    svg.innerHTML = '';
    if (!g) return;
    const path = (d, cls) => {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('class', cls);
      svg.append(p);
    };
    for (const c of g) {
      if (!c.block) continue;
      const col = colOf(c.cell);
      if (c.block >= SHUNT_BASE) {
        const [x1, y] = this.center(c.cell, 'in');
        const [x2] = this.center(c.cell, 'out');
        path(`M${x1} ${y} L${x2} ${y}`, 'cable');
      }
      if (!c.inputs || col === 0) continue;
      for (let r = 0; r < GRID_ROWS; r++) {
        if (!(c.inputs & (1 << r))) continue;
        const from = cellOf(col - 1, r);
        const [x1, y1] = this.center(from, 'out');
        const [x2, y2] = this.center(c.cell, 'in');
        const mx = (x1 + x2) / 2;
        path(`M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, 'cable');
      }
    }
  }

  // ------------------------------------------------------------------ cliques
  async click(cell) {
    const dev = this.getDevice();
    const g = this.grid();
    if (!dev?.state.connected || !g) return;
    const c = g[cell];
    const isBlock = c.block && c.block < SHUNT_BASE;
    switch (this.tool) {
      case 'edit':
        if (isBlock) this.onOpenBlock(c.block);
        else if (!c.block) this.openAdd(cell);
        else this.say(t('This is a shunt (a cable pass-through). Use “Delete” to remove it.'));
        break;
      case 'copy': {
        if (!isBlock) { this.say(t('Choose a block.'), 'error'); return; }
        this.say(t('Copying…'), 'warn');
        const err = await dev.copyBlock(c.block);
        this.say(err || t('{name} copied. Choose “Paste” and click an empty cell.', { name: blockInfo(c.block).name }), err ? 'error' : '');
        break;
      }
      case 'paste': {
        if (c.block) { this.say(t('Choose an empty cell.'), 'error'); return; }
        this.say(t('Pasting…'), 'warn');
        const err = await dev.pasteBlock(cell);
        this.say(err || t('Block pasted.'), err ? 'error' : '');
        break;
      }
      case 'delete':
        if (!c.block) return;
        if (this.pending === cell) {
          dev.removeCell(cell);
          this.pending = null;
          this.say(t('Block deleted.'));
        } else {
          this.pending = cell;
          this.say(t('Click {name} again to confirm you want to delete it.', { name: c.block >= SHUNT_BASE ? 'shunt' : blockInfo(c.block).name }), 'warn');
        }
        break;
      case 'move':
        if (this.pending === null) {
          if (!c.block) return;
          this.pending = cell;
          this.showLineMoves(cell);
        } else if (cell === this.pending) {
          this.pending = null;
          this.say(t(TOOLS.move));
        } else {
          const from = this.pending;
          this.pending = null;
          await this.moveTo(from, cell);
        }
        break;
      case 'link':
      case 'unlink':
        if (!c.block) { this.say(t('Choose a cell with a block or a shunt.'), 'error'); return; }
        if (this.pending === null) {
          this.pending = cell;
          this.say(this.tool === 'link' ? t('Now click the block the cable goes into.') : t('Now click the other end of the cable.'), 'warn');
        } else {
          let [a, b] = [this.pending, cell];
          if (colOf(b) < colOf(a)) [a, b] = [b, a];
          this.pending = null;
          if (this.tool === 'link') {
            const err = await dev.connectCells(a, b);
            this.say(err || t('Cable connected.'), err ? 'error' : '');
          } else if (colOf(b) !== colOf(a) + 1) {
            this.say(t('To disconnect, choose two blocks in neighbouring columns.'), 'error');
          } else {
            dev.disconnectCells(a, b);
            this.say(t('Cable disconnected.'));
          }
        }
        break;
    }
    this.render();
  }

  // ------------------------------------------------------------------ menu do botão direito (como no FM9-Edit)
  contextMenu(cell, x, y) {
    const dev = this.getDevice();
    const g = this.grid();
    if (!dev?.state.connected || !g) return;
    const c = g[cell];
    const id = c.block || 0;
    const isBlock = id && id < SHUNT_BASE;
    const st = isBlock ? dev.state.blocks.find((b) => b.id === id) : null;
    const used = new Set(g.map((x) => x.block));
    const done = (err, ok) => { this.say(err || ok, err ? 'error' : ''); this.render(); };
    const move = (kind) => () => { dev.moveLine(cell, kind); this.say(t('Moved.')); };

    // pôr um bloco nesta célula (se estiver ocupada, o que lá está sai primeiro)
    const put = (blockId, name) => async () => {
      if (id) { dev.removeCell(cell); await dev.readGrid(); }
      if (blockId === 'shunt') dev.placeShunt(cell);
      else dev.placeBlock(cell, blockId);
      this.say(t('Adding {name}…', { name }));
    };

    // famílias de blocos, cada uma com as suas instâncias (as que já estão no preset ficam a cinzento)
    const fams = new Map();
    for (const b of BLOCKS.values()) {
      if (HIDDEN.has(b.category) || NOT_ON_FM9.has(b.category)) continue;
      const fam = b.category === 'io' ? (b.key.startsWith('OUTPUT') ? 'Output' : 'Input') : b.name.replace(/ \d+$/, '');
      if (!fams.has(fam)) fams.set(fam, { cat: b.category === 'io' ? 'io' : b.category, list: [] });
      fams.get(fam).list.push(b);
    }
    const famItem = (name) => {
      const f = fams.get(name);
      return {
        label: name, cat: f.cat,
        children: f.list.map((b) => ({ label: b.name, disabled: used.has(b.id) && b.id !== id, action: put(b.id, b.name) })),
      };
    };
    const io = ['Input', 'Output'].filter((n) => fams.has(n));
    const effects = [...fams.keys()].filter((n) => !io.includes(n)).sort((a, b) => a.localeCompare(b));

    const items = [
      { label: t('Edit'), children: [
        { label: t('Edit parameters'), disabled: !isBlock, action: () => this.onOpenBlock(id) },
        { label: t('Copy'), disabled: !isBlock, action: async () => {
          const err = await dev.copyBlock(id);
          done(err, t('{name} copied. Choose “Paste” and click an empty cell.', { name: blockInfo(id).name }));
        } },
        { label: t('Paste'), disabled: !dev.clipboard || !!id, action: async () => done(await dev.pasteBlock(cell), t('Block pasted.')) },
        { label: t('Delete'), disabled: !id, action: () => { dev.removeCell(cell); this.say(t('Block deleted.')); } },
      ] },
      { label: t('Move'), disabled: !id, children: [
        { label: `${t('Block')} ←`, action: move('left') },
        { label: `${t('Block')} →`, action: move('right') },
        { label: `${t('Block')} ↑`, action: move('up') },
        { label: `${t('Block')} ↓`, action: move('down') },
        { sep: true },
        { label: `${t('Column')} ←`, action: move('colLeft') },
        { label: `${t('Column')} →`, action: move('colRight') },
        { label: `${t('Row')} ↑`, action: move('rowUp') },
        { label: `${t('Row')} ↓`, action: move('rowDown') },
      ] },
      { sep: true },
      { label: st?.bypassed ? t('Engage') : t('Bypass'), disabled: !isBlock, action: () => { dev.setBypass(id, !st?.bypassed); this.render(); } },
      { label: t('Channel'), disabled: !isBlock || !(st?.numChannels > 1), children: 'ABCD'.slice(0, st?.numChannels || 4).split('').map((ch, i) => ({
        label: ch + (st?.channel === i ? '  ✓' : ''), action: () => { dev.setChannel(id, i); this.render(); },
      })) },
      { sep: true },
      { label: 'Shunt', cat: 'shunt', disabled: id >= SHUNT_BASE, action: put('shunt', 'Shunt') },
      { sep: true },
      ...io.map(famItem),
      { sep: true },
      ...effects.map(famItem),
    ];
    openMenu(x, y, items);
  }

  // ------------------------------------------------------------------ mover
  async moveTo(from, to) {
    const dev = this.getDevice();
    this.say(t('Moving…'), 'warn');
    const err = await dev.moveBlockTo(from, to);
    this.say(err || t('Block moved.'), err ? 'error' : '');
    this.render();
  }

  showLineMoves(cell) {
    const dev = this.getDevice();
    const row = rowOf(cell) + 1, col = colOf(cell) + 1;
    this.msg.className = 'grid-msg warn';
    this.msg.innerHTML = `${t('Now click the destination cell, or move all of row {r} / column {c}:', { r: row, c: col })}
      <button class="btn small" data-line="rowUp">${t('Row')} ↑</button>
      <button class="btn small" data-line="rowDown">${t('Row')} ↓</button>
      <button class="btn small" data-line="colLeft">${t('Column')} ←</button>
      <button class="btn small" data-line="colRight">${t('Column')} →</button>`;
    this.msg.querySelectorAll('[data-line]').forEach((b) => (b.onclick = () => {
      dev.moveLine(cell, b.dataset.line);
      this.pending = null;
      this.say(t('Moved.'));
      this.render();
    }));
  }

  // arrastar e largar (ferramenta Editar ou Mover)
  bindDrag() {
    this.root.addEventListener('dragstart', (e) => {
      const el = e.target.closest('.gcell');
      if (!el || !['edit', 'move'].includes(this.tool)) return e.preventDefault();
      this.dragFrom = Number(el.dataset.cell);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(this.dragFrom));
    });
    this.root.addEventListener('dragover', (e) => {
      const el = e.target.closest('.gcell');
      if (this.dragFrom === undefined || !el) return;
      const g = this.grid();
      if (g && !g[Number(el.dataset.cell)].block) { e.preventDefault(); el.classList.add('drop'); }
    });
    this.root.addEventListener('dragleave', (e) => e.target.closest('.gcell')?.classList.remove('drop'));
    this.root.addEventListener('drop', (e) => {
      e.preventDefault();
      const el = e.target.closest('.gcell');
      el?.classList.remove('drop');
      const from = this.dragFrom;
      this.dragFrom = undefined;
      if (el && from !== undefined) this.moveTo(from, Number(el.dataset.cell));
    });
    this.root.addEventListener('dragend', () => { this.dragFrom = undefined; });
  }

  // ------------------------------------------------------------------ pôr um bloco
  openAdd(cell) {
    this.addCell = cell;
    this.dialog.querySelector('[data-where]').textContent = t('row {r}, column {c}', { r: rowOf(cell) + 1, c: colOf(cell) + 1 });
    this.dialog.querySelector('[data-search]').value = '';
    this.fillDialog();
    this.dialog.showModal();
  }

  fillDialog() {
    const g = this.grid() || [];
    const used = new Set(g.map((c) => c.block));
    const q = this.dialog.querySelector('[data-search]').value.trim().toLowerCase();
    const groups = new Map();
    for (const b of BLOCKS.values()) {
      if (HIDDEN.has(b.category) || NOT_ON_FM9.has(b.category) || used.has(b.id)) continue;
      const fam = b.name.replace(/ \d+$/, '').replace(/ USB$/, '');
      if (!groups.has(fam)) groups.set(fam, b); // primeira instância livre
    }
    let freeShunt = SHUNT_BASE;
    while (used.has(freeShunt)) freeShunt++;
    const items = [...groups.entries()].map(([fam, b]) => ({ id: b.id, label: fam, sub: b.name, cat: b.category }));
    items.push({ id: freeShunt, label: 'Shunt', sub: t('cable pass-through'), cat: 'shunt' });
    const list = this.dialog.querySelector('[data-list]');
    list.innerHTML = items
      .filter((i) => !q || i.label.toLowerCase().includes(q))
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((i) => `<button class="add-item cat-${i.cat}" data-block="${i.id}" data-name="${i.sub}"><b>${i.label}</b><small>${i.sub}</small></button>`)
      .join('') || `<p class="dim">${t('Nothing found.')}</p>`;
  }

  // ------------------------------------------------------------------ guardar cópia
  askSaveCopy() {
    const dev = this.getDevice();
    if (!dev?.state.connected) return;
    const off = getPresetOffset();
    this.msg.className = 'grid-msg warn';
    this.msg.innerHTML = `${t('Save a copy of this preset to number')}
      <input type="number" class="num" min="${off}" max="${NUM_PRESETS - 1 + off}" data-n>
      <button class="btn small primary" data-go>${t('Save copy')}</button> <button class="btn small" data-no>${t('Cancel')}</button>
      <span data-info></span>`;
    const input = this.msg.querySelector('[data-n]');
    const info = this.msg.querySelector('[data-info]');
    let armed = null;
    input.oninput = () => {
      armed = null;
      const n = Number(input.value) - off;
      const name = dev.state.presetNames.get(n);
      info.textContent = name ? (name === '<EMPTY>' ? t('(empty)') : t('— warning: {num} is “{name}” and will be replaced', { num: presetLabel(n), name })) : '';
    };
    input.focus();
    this.msg.querySelector('[data-no]').onclick = () => this.setTool(this.tool);
    this.msg.querySelector('[data-go]').onclick = () => {
      const n = Number(input.value) - off;
      if (!Number.isInteger(n) || n < 0 || n >= NUM_PRESETS) { info.textContent = t('Invalid number.'); return; }
      if (n === dev.state.preset.number) { info.textContent = t('That is the current preset: use “Save preset”.'); return; }
      const name = dev.state.presetNames.get(n);
      if (name && name !== '<EMPTY>' && armed !== n) {
        armed = n;
        info.textContent = t('— {num} “{name}” will be replaced. Click again to confirm.', { num: presetLabel(n), name });
        return;
      }
      dev.savePreset(n);
      this.say(t('Copy saved to preset {num}.', { num: presetLabel(n) }));
    };
  }

  // ------------------------------------------------------------------ guardar
  askSave() {
    const dev = this.getDevice();
    const n = dev?.state.preset.number;
    if (!dev?.state.connected || n === null) return;
    this.msg.className = 'grid-msg warn';
    this.msg.innerHTML = `${t('Save the preset on the FM9, over <b>{num}</b>?', { num: presetLabel(n) })} <button class="btn small primary" data-yes>${t('Save')}</button> <button class="btn small" data-no>${t('Cancel')}</button>`;
    this.msg.querySelector('[data-yes]').onclick = () => { dev.savePreset(); this.say(t('Preset {num} saved.', { num: presetLabel(n) })); };
    this.msg.querySelector('[data-no]').onclick = () => this.setTool(this.tool);
  }
}
