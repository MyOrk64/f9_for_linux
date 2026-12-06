import { t } from './i18n.js';
// Camada de comunicação com a FM9 por Web MIDI.
import {
  DEFAULT_MODEL, MODELS, NUM_SCENES, NUM_PRESETS, cmd, parseSysex, presetChangeMessages,
  tunerCents, LOOPER_BUTTONS, editCmd, gridCmd, SHUNT_BASE, colOf, rowOf, cellOf, MOVE_STEP,
  presetCmd, blockInfo, BLOCKS, IR, irCmd, userCabId, parseIrSyx,
  DEFS, DEF_BLOCKS, GLOBAL_PARAMS, CAB_LISTS, defsCmd, parseBlockInfo, parseParamDef, MOD, modCmd,
  DUMP, dumpCmd, frameOk,
} from './protocol.js';

const EDIT_GAP_MS = 25; // ritmo máximo de envio ao rodar um knob

const SEND_GAP_MS = 6;        // intervalo mínimo entre mensagens enviadas
const POLL_MS = 1000;         // verificação de mudanças feitas na própria pedaleira
const DETECT_TIMEOUT_MS = 450;
const TUNER_TIMEOUT_MS = 1500;
const NAME_SCAN_GAP_MS = 20;

export class FM9Device extends EventTarget {
  constructor(midiAccess) {
    super();
    this.access = midiAccess;
    this.input = null;
    this.output = null;
    this.model = null;
    this.midiChannel = 1;
    this.queue = [];
    this.sending = false;
    this.pollTimer = null;
    this.scanning = false;
    this.pendingNames = new Set();
    this.params = new Map();      // "bloco:param" -> {value, text}
    this.pendingEdits = new Map(); // "bloco:param" -> mensagem a enviar
    this.editTimer = null;
    this.state = this.emptyState();
    this._onMessage = (e) => this.handleMessage(e.data);
    this.access.onstatechange = () => this.emit('ports');
  }

  emptyState() {
    return {
      connected: false,
      modelName: null,
      firmware: null,
      preset: { number: null, name: '' },
      scene: null,
      sceneNames: Array(NUM_SCENES).fill(''),
      blocks: [],
      tempo: null,
      tuner: { on: false, note: null, string: null, cents: 0 },
      looper: 0,
      presetNames: new Map(),
      grid: null,          // [{cell, block, inputs}] × 84
      gridError: null,
    };
  }

  emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  ports() {
    return {
      inputs: [...this.access.inputs.values()].map((p) => ({ id: p.id, name: p.name })),
      outputs: [...this.access.outputs.values()].map((p) => ({ id: p.id, name: p.name })),
    };
  }

  // Escolhe automaticamente as portas cujo nome contém "FM9" (ou Fractal/Axe/FM3).
  guessPorts() {
    const { inputs, outputs } = this.ports();
    const score = (n) => (/fm9/i.test(n) ? 3 : /fractal|axe|fm3/i.test(n) ? 2 : 0);
    const best = (list) => list.slice().sort((a, b) => score(b.name) - score(a.name))[0] || null;
    const i = best(inputs);
    const o = best(outputs);
    return { input: i && score(i.name) ? i.id : null, output: o && score(o.name) ? o.id : null };
  }

  async connect(inputId, outputId) {
    this.disconnect();
    this.input = this.access.inputs.get(inputId) || null;
    this.output = this.access.outputs.get(outputId) || null;
    if (!this.input || !this.output) throw new Error(t('MIDI ports not found.'));
    this.input.onmidimessage = this._onMessage;
    this.state = this.emptyState();
    this.emit('state');

    const model = await this.detectModel();
    if (model === null) {
      this.disconnect();
      throw new Error(t('The unit did not answer. Check that it is connected over USB and that you chose the right port.'));
    }
    this.model = model;
    this.state.connected = true;
    this.state.modelName = MODELS[model] || `Modelo 0x${model.toString(16)}`;
    this.emit('state');
    this.refreshAll();
    this.startPolling();
  }

  disconnect() {
    this.stopPolling();
    if (this.input) this.input.onmidimessage = null;
    this.input = null;
    this.output = null;
    this.queue = [];
    this.scanning = false;
    if (this.state.connected) {
      this.state.connected = false;
      this.emit('state');
    }
  }

  // Envia o pedido de versão de firmware a cada modelo possível até um responder.
  async detectModel() {
    const candidates = [DEFAULT_MODEL, 0x10, 0x11, 0x13, 0x14, 0x15, 0x16];
    for (const m of candidates) {
      this._detected = null;
      this.sendNow(cmd.firmware(m));
      const got = await new Promise((resolve) => {
        const t0 = performance.now();
        const tick = () => {
          if (this._detected !== null) return resolve(this._detected);
          if (performance.now() - t0 > DETECT_TIMEOUT_MS) return resolve(null);
          setTimeout(tick, 15);
        };
        tick();
      });
      if (got !== null) return got;
    }
    return null;
  }

  // ---------------------------------------------------------------- envio
  sendNow(bytes) {
    if (!this.output) return;
    this.output.send(bytes);
    this.emit('log', { dir: 'out', bytes });
  }

  send(bytes) {
    this.queue.push(bytes);
    if (!this.sending) this.flush();
  }

  flush() {
    if (!this.queue.length || !this.output) {
      this.sending = false;
      return;
    }
    // durante um backup não se envia nada: o resto fica na fila até ele acabar
    if (this._bulk) {
      this.sending = false;
      return;
    }
    this.sending = true;
    this.sendNow(this.queue.shift());
    setTimeout(() => this.flush(), this.sendGap ?? SEND_GAP_MS);
  }

  // ---------------------------------------------------------------- pedidos
  refreshAll() {
    const m = this.model;
    this.send(cmd.presetInfo(m));
    this.send(cmd.getScene(m));
    for (let s = 0; s < NUM_SCENES; s++) this.send(cmd.sceneInfo(m, s));
    this.send(cmd.statusDump(m));
    this.send(gridCmd.read(m));
    this.send(cmd.getTempo(m));
    this.send(cmd.getLooper(m));
  }

  refreshPresetDetails() {
    const m = this.model;
    this.send(gridCmd.read(m));
    this.send(cmd.getScene(m));
    for (let s = 0; s < NUM_SCENES; s++) this.send(cmd.sceneInfo(m, s));
    this.send(cmd.statusDump(m));
  }

  startPolling() {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      if (!this.state.connected || this.scanning) return;
      this.send(cmd.presetInfo(this.model));
      this.send(cmd.getScene(this.model));
      this.checkTunerTimeout();
    }, POLL_MS);
  }

  stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  // ---------------------------------------------------------------- ações
  setPreset(number) {
    if (!this.state.connected) return;
    number = Math.max(0, Math.min(NUM_PRESETS - 1, number));
    for (const msg of presetChangeMessages(number, this.midiChannel)) this.send(msg);
    this.state.preset = { number, name: this.state.presetNames.get(number) || '' };
    this.state.blocks = [];
    this.emit('state');
    setTimeout(() => {
      this.send(cmd.presetInfo(this.model));
      this.refreshPresetDetails();
    }, 120);
  }

  stepPreset(delta) {
    const n = this.state.preset.number ?? 0;
    this.setPreset((n + delta + NUM_PRESETS) % NUM_PRESETS);
  }

  setScene(scene) {
    if (!this.state.connected) return;
    this.send(cmd.setScene(this.model, scene));
    this.state.scene = scene;
    this.emit('state');
    setTimeout(() => this.send(cmd.statusDump(this.model)), 80);
  }

  setBypass(id, bypassed) {
    const b = this.state.blocks.find((x) => x.id === id);
    if (b) b.bypassed = bypassed;
    this.emit('state');
    this.send(cmd.setBypass(this.model, id, bypassed));
    setTimeout(() => this.send(cmd.statusDump(this.model)), 120);
  }

  setChannel(id, channel) {
    const b = this.state.blocks.find((x) => x.id === id);
    if (b) b.channel = channel;
    this.params.clear();
    this.emit('paramsReset');
    this.emit('state');
    this.send(cmd.setChannel(this.model, id, channel));
    setTimeout(() => this.send(cmd.statusDump(this.model)), 120);
  }

  setTempo(bpm) {
    bpm = Math.max(24, Math.min(250, Math.round(bpm)));
    this.state.tempo = bpm;
    this.emit('state');
    this.send(cmd.setTempo(this.model, bpm));
  }

  tap() {
    this.send(cmd.tap(this.model));
    setTimeout(() => this.send(cmd.getTempo(this.model)), 150);
  }

  setTuner(on) {
    this.send(cmd.tuner(this.model, on));
    this.state.tuner = { on, note: null, string: null, cents: 0 };
    this.tunerLast = performance.now();
    this.emit('state');
  }

  looper(button) {
    this.send(cmd.looperButton(this.model, LOOPER_BUTTONS[button]));
    setTimeout(() => this.send(cmd.getLooper(this.model)), 100);
  }

  // ---------------------------------------------------------------- grelha
  refreshGrid(delay = 0) {
    setTimeout(() => {
      if (!this.state.connected) return;
      this.send(gridCmd.read(this.model));
      this.send(cmd.statusDump(this.model));
    }, delay);
  }

  // Repete a sequência do FM9-Edit: selecionar a célula, esperar ~100 ms, executar.
  gridAction(cell, msg) {
    if (!this.state.connected) return;
    this.state.gridError = null;
    this.send(gridCmd.select(this.model, cell));
    setTimeout(() => { this.send(msg); this.refreshGrid(250); }, 100);
  }

  placeBlock(cell, blockId) {
    this._expect = { kind: 'place', cell, blockId };
    this.gridAction(cell, gridCmd.place(this.model, blockId, cell));
  }

  // um "shunt" é só uma passagem de cabo; cada um tem um ID livre a partir de 1024
  placeShunt(cell) {
    const used = new Set((this.state.grid || []).map((c) => c.block));
    let id = SHUNT_BASE;
    while (used.has(id)) id++;
    this.placeBlock(cell, id);
  }

  removeCell(cell) {
    this.gridAction(cell, gridCmd.remove(this.model, cell));
  }

  // Move uma linha ou coluna inteira (como Block → Move no FM9-Edit). kind: colLeft, colRight, rowUp, rowDown
  moveLine(cell, kind) {
    this.gridAction(cell, gridCmd.moveBlock(this.model, kind));
  }

  // pede a grelha e espera pela resposta (para confirmar cada passo)
  readGrid(timeout = 1200) {
    return new Promise((resolve) => {
      const done = () => { this.removeEventListener('grid', done); clearTimeout(t); resolve(this.state.grid); };
      const t = setTimeout(done, timeout);
      this.addEventListener('grid', done);
      this.send(gridCmd.read(this.model));
    });
  }

  // Caminho mais curto por células vazias (passos de uma casa); null se não houver.
  movePath(from, to) {
    const g = this.state.grid;
    if (!g || from === to) return [];
    const prev = new Map([[from, null]]);
    const queue = [from];
    while (queue.length) {
      const c = queue.shift();
      if (c === to) break;
      const col = colOf(c), row = rowOf(c);
      const next = [['left', col > 0, c - 6], ['right', col < 13, c + 6], ['up', row > 0, c - 1], ['down', row < 5, c + 1]];
      for (const [dir, ok, n] of next) {
        if (!ok || prev.has(n) || (g[n].block && n !== to)) continue;
        prev.set(n, [c, dir]);
        queue.push(n);
      }
    }
    if (!prev.has(to)) return null;
    const steps = [];
    for (let c = to; prev.get(c); c = prev.get(c)[0]) steps.unshift(prev.get(c)[1]);
    return steps;
  }

  // Move um bloco para qualquer célula vazia, passo a passo, confirmando cada passo na grelha.
  async moveBlockTo(from, to) {
    if (!this.state.connected || !this.state.grid) return t('Not connected to the FM9.');
    const block = this.state.grid[from].block;
    if (!block) return t('There is no block in that cell.');
    if (this.state.grid[to].block) return t('The destination cell must be empty.');
    const steps = this.movePath(from, to);
    if (!steps) return t('There is no free path to that cell.');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    let cur = from;
    for (const dir of steps) {
      const expected = cur + MOVE_STEP[dir];
      this.send(gridCmd.select(this.model, cur));
      await wait(110);
      this.send(gridCmd.moveBlock(this.model, dir));
      await wait(80);
      const g = await this.readGrid();
      if (!g || g[expected]?.block !== block) {
        this.send(cmd.statusDump(this.model));
        return t('The FM9 did not move the block {dir} as expected. Stopped here.', { dir: t({ left: 'left', right: 'right', up: 'up', down: 'down' }[dir]) });
      }
      cur = expected;
    }
    this.send(cmd.statusDump(this.model));
    return null;
  }

  // Liga dois blocos. Se houver colunas vazias pelo meio, põe "shunts" na linha de origem,
  // tal como o FM9-Edit faz ao arrastar um cabo comprido. Devolve uma mensagem de erro ou null.
  async connectCells(from, to) {
    if (!this.state.connected || !this.state.grid) return t('Not connected to the FM9.');
    const g = this.state.grid;
    const fc = colOf(from), tc = colOf(to), row = rowOf(from);
    if (tc <= fc) return t('Cables always go from left to right.');
    if (!g[from].block || !g[to].block) return t('Choose two cells with blocks.');
    const chain = [from];
    const used = new Set(g.map((c) => c.block));
    const toPlace = [];
    for (let c = fc + 1; c < tc; c++) {
      const cell = cellOf(c, row);
      if (g[cell].block && g[cell].block < SHUNT_BASE) return t('The cell at row {r}, column {c} is taken by a block.', { r: row + 1, c: c + 1 });
      if (!g[cell].block) {
        let id = SHUNT_BASE;
        while (used.has(id)) id++;
        used.add(id);
        toPlace.push([cell, id]);
      }
      chain.push(cell);
    }
    chain.push(to);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const [cell, id] of toPlace) {
      this.send(gridCmd.select(this.model, cell));
      await wait(100);
      this.send(gridCmd.place(this.model, id, cell));
      await wait(120);
    }
    for (let i = 0; i + 1 < chain.length; i++) this.send(gridCmd.connect(this.model, chain[i], chain[i + 1]));
    this.refreshGrid(250);
    return null;
  }

  disconnectCells(from, to) {
    if (!this.state.connected) return;
    this.send(gridCmd.disconnect(this.model, from, to));
    this.refreshGrid(200);
  }

  // Guarda o preset em edição no número n (por omissão, o atual). Com outro número é o "Save a Copy".
  savePreset(n = this.state.preset.number) {
    if (!this.state.connected || n === null) return;
    this.send(gridCmd.save(this.model, n));
    setTimeout(() => {
      this.send(cmd.presetInfo(this.model, n));
      this.send(cmd.presetInfo(this.model));
    }, 600);
  }

  // ---------------------------------------------------------------- nomes
  renamePreset(name) {
    if (!this.state.connected) return;
    this.send(presetCmd.renamePreset(this.model, name.slice(0, 32)));
    this.state.preset = { ...this.state.preset, name };
    if (this.state.preset.number !== null) {
      this.state.presetNames.set(this.state.preset.number, name);
      this.emit('names', { number: this.state.preset.number });
    }
    this.emit('state');
    setTimeout(() => this.send(cmd.presetInfo(this.model)), 200);
  }

  // Muda o nome de uma cena e confirma que foi a cena certa; se outra mudou, repõe-na.
  async renameScene(scene, name) {
    if (!this.state.connected) return t('Not connected to the FM9.');
    const before = this.state.sceneNames.slice();
    this.send(presetCmd.renameScene(this.model, this.state.preset.number ?? 0, scene, name.slice(0, 32)));
    await new Promise((r) => setTimeout(r, 150));
    for (let i = 0; i < 8; i++) this.send(cmd.sceneInfo(this.model, i));
    await new Promise((r) => setTimeout(r, 400));
    const after = this.state.sceneNames;
    const wrong = after.findIndex((n, i) => i !== scene && n !== before[i]);
    if (wrong >= 0) {
      this.send(presetCmd.renameScene(this.model, this.state.preset.number ?? 0, wrong, before[wrong]));
      setTimeout(() => this.send(cmd.sceneInfo(this.model, wrong)), 150);
      return t('The FM9 renamed scene {a} instead of {b}. I restored the original name.', { a: wrong + 1, b: scene + 1 });
    }
    if (after[scene] !== name.trimEnd()) return t('The FM9 did not confirm the new name.');
    return null;
  }

  // ---------------------------------------------------------------- IRs (User Cabs)
  // nome do User Cab n (1..1024); "<EMPTY>" se estiver vazio
  cabName(n) {
    if (!this.state.connected) return Promise.resolve(null);
    const id = userCabId(n);
    return new Promise((resolve) => {
      const t = setTimeout(() => { this._cabWait.delete(id); resolve(null); }, 1500);
      this._cabWait = this._cabWait || new Map();
      this._cabWait.set(id, (name) => {
        clearTimeout(t);
        this.userCabs = this.userCabs || new Map();
        this.userCabs.set(n, name);
        resolve(name);
      });
      this.send(irCmd.cabName(this.model, id));
    });
  }

  async findFreeCab(from = 1) {
    for (let n = from; n <= IR.SLOTS; n++) {
      const name = await this.cabName(n);
      if (name === null) return null;
      if (name === '<EMPTY>' || name === '') return n;
    }
    return null;
  }

  // ---------------------------------------------------------------- definições dos parâmetros
  // Um pedido de cada vez: envia a mensagem e espera pela resposta com o mesmo comando/bloco/parâmetro.
  query(command, block, param, msg, timeout = 1500) {
    // os pedidos ficam em fila: só há um à espera de resposta de cada vez
    const run = () => {
      if (!this.state.connected) return Promise.resolve(null);
      return new Promise((resolve) => {
        const timer = setTimeout(() => { if (this._query?.timer === timer) this._query = null; resolve(null); }, timeout);
        this._query = { command, block, param, resolve, timer };
        this.send(msg);
      });
    };
    const p = (this._qchain || Promise.resolve()).then(run, run);
    this._qchain = p;
    return p;
  }

  // ---------------------------------------------------------------- backups
  // Pede um backup e junta as mensagens até ao rodapé. Devolve os bytes do .syx (ou null).
  // Enquanto a FM9 envia o backup, a app não manda mais nada (pedidos pelo meio podiam bloquear a
  // ligação MIDI; issue #4). Antes de pedir, espera que a fila esvazie e que a FM9 esteja calada.
  requestDump(kind, msg, timeout = 4000) {
    const spec = DUMP[kind];
    const run = async () => {
      if (!this.state.connected) return null;
      await this.waitIdle();
      return new Promise((resolve) => {
        let frames = [];
        let timer = null;
        const finish = (ok) => {
          clearTimeout(timer);
          this._bulk = null;
          this._lastBulk = Date.now();
          if (this.queue.length && !this.sending) this.flush();
          resolve(ok ? new Uint8Array(frames.flat()) : null);
        };
        // sem rodapé (SYSTEM): acaba quando a FM9 se cala depois de ter enviado alguma coisa
        const arm = () => {
          clearTimeout(timer);
          const quietDone = spec.quiet && frames.length > 1;
          timer = setTimeout(() => finish(quietDone), quietDone ? spec.quiet : timeout);
        };
        this._bulk = {
          fns: [spec.head, spec.chunk, spec.foot],
          onFrame: (b) => {
            this._lastBulk = Date.now();
            if (!frameOk(b)) { finish(false); return; }
            if (b[5] === spec.head) frames = [b];
            else if (frames.length) frames.push(b);
            if (b[5] === spec.foot && frames.length) { finish(true); return; }
            arm();
          },
        };
        arm();
        this.sendNow(msg);
      });
    };
    // um backup de cada vez, e depois dos pedidos que já estão na fila
    const p = (this._qchain || Promise.resolve()).then(run, run);
    this._qchain = p;
    return p;
  }

  // espera que a fila de envio esvazie e que não chegue nada de um backup há 300 ms
  async waitIdle(maxMs = 5000) {
    const end = Date.now() + maxMs;
    while (Date.now() < end && (this.queue.length || this.sending || Date.now() - (this._lastBulk || 0) < 300)) {
      await new Promise((r) => setTimeout(r, 40));
    }
  }

  // backup de um preset (0-based), tal como guardado na FM9
  backupPreset(n) {
    return this.requestDump('PRESET', dumpCmd.preset(this.model, n));
  }

  // backup do sistema: definições globais e foot controller
  backupSystem() {
    return this.requestDump('SYSTEM', dumpCmd.system(this.model), 8000);
  }

  // ---------------------------------------------------------------- modifiers
  // nº do bloco do modifier ligado a um parâmetro (0 = nenhum; null = sem resposta)
  async modifierOf(block, param) {
    const r = await this.query(MOD.GET, block, param, modCmd.get(this.model, block, param), 800);
    return r ? r.u32 : null;
  }

  // cria um modifier para o parâmetro (ou devolve o que já existe)
  async addModifier(block, param) {
    const cur = await this.modifierOf(block, param);
    if (cur) return cur;
    const r = await this.query(MOD.ADD, block, param, modCmd.add(this.model, block, param));
    return r && r.u32 >= MOD.FIRST && r.u32 < MOD.FIRST + MOD.COUNT ? r.u32 : null;
  }

  // tira o modifier: Source = NONE
  removeModifier(slot) {
    this.setParamRaw(slot, MOD.SOURCE, 0);
  }

  // nome de uma IR pelo número interno (0..1023 Factory 1, 1024.. Factory 2, 2048.. User, 3072.. Legacy)
  cabNameById(id) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this._cabWait?.delete(id); resolve(null); }, 1500);
      this._cabWait = this._cabWait || new Map();
      this._cabWait.set(id, (name) => { clearTimeout(timer); resolve(name); });
      this.send(irCmd.cabName(this.model, id));
    });
  }

  // Lê da FM9 a descrição de todos os parâmetros, como o FM9-Edit faz da primeira vez que liga.
  // Devolve { blocks: { id: { name, params: { id: {kind, unit, min, max, scale, step, values} } } }, cabLists }
  async readDefinitions(onProgress = () => {}, isCancelled = () => false) {
    if (!this.state.connected) throw new Error(t('Not connected to the FM9.'));
    this.sendGap = 2; // pedidos um a um, à espera da resposta: pode ir mais depressa (o FM9-Edit faz ~3 ms)
    try {
      return await this.readDefinitionsInner(onProgress, isCancelled);
    } finally {
      this.sendGap = null;
    }
  }

  async readDefinitionsInner(onProgress, isCancelled) {
    const m = this.model;
    const blocks = {};
    const texts = new Map(); // "tabela:índice" -> texto (muitas listas repetem-se)
    const infos = [];
    for (const b of DEF_BLOCKS) {
      const r = await this.query(DEFS.BLOCK_INFO, b, 0, defsCmd.blockInfo(m, b));
      const info = r && parseBlockInfo(r.data);
      if (info && info.count) infos.push({ ...info, id: b, list: b === 1 ? GLOBAL_PARAMS : null });
      if (isCancelled()) return null;
    }
    const total = infos.reduce((n, i) => n + (i.list ? i.list.length : i.count), 0) + CAB_LISTS.length * 1024;
    let done = 0;
    for (const info of infos) {
      const params = {};
      const ids = info.list || Array.from({ length: info.count }, (_, i) => i);
      for (const p of ids) {
        const r = await this.query(DEFS.PARAM_DEF, info.id, p, defsCmd.paramDef(m, info.id, p));
        if (isCancelled()) return null;
        onProgress(++done / total, info.name);
        const d = r && parseParamDef(r.data);
        if (!d) continue;
        const values = [];
        // o FM9-Edit não pede os textos do bypass (kind 0xE0)
        if (d.table && (d.kind & 0xf0) !== 0xe0 && d.max >= d.min && d.max - d.min < 4096) {
          for (let i = Math.round(d.min); i <= Math.round(d.max); i++) {
            const key = `${d.table}:${i}`;
            if (!texts.has(key)) {
              const v = await this.query(DEFS.VALUE_TEXT, info.id, p, defsCmd.valueText(m, info.id, p, i));
              texts.set(key, v ? v.text : '');
            }
            values.push(texts.get(key));
          }
        }
        params[p] = { kind: d.kind, unit: d.unit, min: d.min, max: d.max, scale: d.scale, step: d.step, values };
        if (d.flags & 1) params[p].mod = 1;
      }
      blocks[info.id] = { name: info.name, params };
    }
    // nomes das IRs (para escolher a IR do bloco Cab num clique)
    const cabLists = {};
    for (const [key, first, max] of CAB_LISTS) {
      const names = [];
      for (let i = 0; i < max; i++) {
        const name = await this.cabNameById(first + i);
        if (isCancelled()) return null;
        onProgress(++done / total, 'IRs');
        if (name === null) break;
        // a lista Legacy é mais curta: acaba no primeiro nome vazio
        if (key === '65522' && (!name.trim() || name.trim() === '<EMPTY>')) break;
        names.push(name.trim());
      }
      cabLists[key] = names;
    }
    onProgress(1, '');
    return { blocks, cabLists };
  }

  // espera pela confirmação 0x64 da função fn
  waitAck(fn, timeout = 3000) {
    return new Promise((resolve) => {
      const t = setTimeout(() => { this._ack = null; resolve(-1); }, timeout);
      this._ack = { fn, done: (code) => { clearTimeout(t); this._ack = null; resolve(code); } };
    });
  }

  // Envia uma IR (.syx da Fractal) para o User Cab n. onProgress(0..1).
  async importIR(fileBytes, n, onProgress) {
    if (!this.state.connected) return { error: t('Not connected to the FM9.') };
    let ir;
    try { ir = parseIrSyx(fileBytes); } catch (e) { return { error: e.message }; }
    if (ir.model !== this.model) {
      return { error: t('This .syx was made for another unit ({unit}). Convert the IR for the FM9 in Cab-Lab.', { unit: ({ 16: 'Axe-Fx III', 17: 'FM3', 18: 'FM9' })[ir.model] || 'model ' + ir.model }) };
    }
    if (!(n >= 1 && n <= IR.SLOTS)) return { error: t('Choose a slot between 1 and 1024.') };
    this.stopPolling();
    try {
      const msgs = [irCmd.header(this.model, ir.messages[0], userCabId(n)), ...ir.messages.slice(1)];
      for (let i = 0; i < msgs.length; i++) {
        const ack = this.waitAck(msgs[i][5]);
        this.sendNow(msgs[i]);
        const code = await ack;
        if (code !== 0) return { error: code < 0 ? t('The FM9 stopped answering in the middle of the transfer.') : t('The FM9 rejected the IR (code {code}).', { code }) };
        if (onProgress) onProgress((i + 1) / msgs.length);
      }
      const name = await this.cabName(n);
      return { name };
    } finally {
      this.startPolling();
    }
  }

  // ---------------------------------------------------------------- copiar e colar blocos
  copyBlock(blockId) {
    if (!this.state.connected) return Promise.resolve(t('Not connected to the FM9.'));
    return new Promise((resolve) => {
      this._dump = { block: blockId, parts: [], resolve };
      this.send(presetCmd.readBlock(this.model, blockId));
      this._dumpTimer = setTimeout(() => { this._dump = null; resolve(t('The FM9 did not send the block.')); }, 2000);
    });
  }

  // primeira instância livre da mesma família (ex.: Delay 1 copiado -> Delay 2)
  freeInstance(blockId) {
    const fam = blockInfo(blockId).name.replace(/ \d+$/, '');
    const used = new Set((this.state.grid || []).map((c) => c.block));
    for (const b of BLOCKS.values()) if (b.name.replace(/ \d+$/, '') === fam && !used.has(b.id)) return b.id;
    return null;
  }

  async pasteBlock(cell) {
    const clip = this.clipboard;
    if (!clip) return t('Copy a block first.');
    if (!this.state.grid || this.state.grid[cell].block) return t('Choose an empty cell.');
    const id = this.freeInstance(clip.block);
    if (id === null) return t('There are no free instances of {name} left in this preset.', { name: blockInfo(clip.block).name.replace(/ \d+$/, '') });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    this.send(gridCmd.select(this.model, cell));
    await wait(100);
    this.send(gridCmd.place(this.model, id, cell));
    await wait(250);
    const [header, ...rest] = clip.parts;
    this.send(presetCmd.dumpHeaderFor(this.model, header, id));
    for (const part of rest) this.send(part);
    this.refreshGrid(300);
    return null;
  }

  // ---------------------------------------------------------------- parâmetros dos blocos
  getParam(block, param) {
    if (this.state.connected) this.send(editCmd.get(this.model, block, param));
  }

  getParams(block, list) {
    for (const p of list) this.getParam(block, p);
  }

  // valor normalizado 0..1 (knobs); envios agrupados para não inundar a pedaleira
  setParamNorm(block, param, v) {
    this.queueEdit(block, param, editCmd.setNorm(this.model, block, param, v), { value: v });
  }

  // valor "bruto" (índice de uma lista, 0/1 de um interruptor)
  setParamRaw(block, param, raw) {
    this.queueEdit(block, param, editCmd.setRaw(this.model, block, param, raw), {});
    setTimeout(() => this.getParam(block, param), 60);
  }

  queueEdit(block, param, msg, optimistic) {
    if (!this.state.connected) return;
    const key = `${block}:${param}`;
    const cur = this.params.get(key) || {};
    this.params.set(key, { ...cur, ...optimistic });
    this.pendingEdits.set(key, msg);
    if (!this.editTimer) this.flushEdits();
  }

  flushEdits() {
    if (!this.pendingEdits.size) { this.editTimer = null; return; }
    for (const msg of this.pendingEdits.values()) this.send(msg);
    this.pendingEdits.clear();
    this.editTimer = setTimeout(() => this.flushEdits(), EDIT_GAP_MS);
  }

  paramState(block, param) {
    return this.params.get(`${block}:${param}`);
  }

  // Lê os nomes de todos os presets (demora uns segundos; a interface vai sendo atualizada).
  async scanPresetNames(onProgress) {
    if (!this.state.connected || this.scanning) return;
    this.scanning = true;
    for (let n = 0; n < NUM_PRESETS && this.scanning; n++) {
      this.pendingNames.add(n);
      this.sendNow(cmd.presetInfo(this.model, n));
      await new Promise((r) => setTimeout(r, NAME_SCAN_GAP_MS));
      if (onProgress && n % 8 === 0) onProgress(n + 1);
    }
    await new Promise((r) => setTimeout(r, 300));
    this.pendingNames.clear();
    this.scanning = false;
    if (onProgress) onProgress(NUM_PRESETS);
    this.emit('state');
  }

  cancelScan() {
    this.scanning = false;
  }

  checkTunerTimeout() {
    const t = this.state.tuner;
    if (t.on && t.note !== null && performance.now() - this.tunerLast > TUNER_TIMEOUT_MS) {
      t.note = null;
      this.emit('state');
    }
  }

  // ---------------------------------------------------------------- receção
  handleMessage(data) {
    const bytes = Array.from(data);
    const status = bytes[0];

    // Program Change vindo da pedaleira (preset mudado no aparelho).
    if ((status & 0xf0) === 0xc0) {
      this.emit('log', { dir: 'in', bytes });
      if (this.state.connected && !this.scanning) setTimeout(() => this.send(cmd.presetInfo(this.model)), 50);
      return;
    }
    if (status !== 0xf0) {
      this.emit('log', { dir: 'in', bytes });
      return;
    }
    // partes de um backup (presets ou sistema): vão para quem o pediu, sem encher o monitor MIDI
    const d = this._bulk;
    if (d && bytes.length > 7 && bytes[4] === this.model && d.fns.includes(bytes[5])) {
      d.onFrame(bytes);
      return;
    }
    // restos de um backup que já acabou (ou foi abandonado): ignora, mas conta como "FM9 ocupada"
    if (!d && bytes.length > 1000 && bytes[4] === this.model && [0x77, 0x78, 0x79, 0x51, 0x52, 0x53].includes(bytes[5])) {
      this._lastBulk = Date.now();
      return;
    }

    const msg = parseSysex(bytes);
    this.emit('log', { dir: 'in', bytes, parsed: msg });
    if (!msg) return;
    if (!msg.checksumOk) return;

    const s = this.state;
    switch (msg.type) {
      case 'firmware':
        this._detected = msg.model;
        s.firmware = `${msg.major}.${String(msg.minor).padStart(2, '0')}`;
        break;
      case 'presetInfo': {
        if (msg.name) s.presetNames.set(msg.number, msg.name);
        if (this.pendingNames.has(msg.number)) {
          this.pendingNames.delete(msg.number);
          this.emit('names', { number: msg.number });
          if (msg.number !== s.preset.number) return;
        }
        const changed = s.preset.number !== msg.number;
        s.preset = { number: msg.number, name: msg.name };
        if (changed) { this.params.clear(); this.emit('paramsReset'); this.refreshPresetDetails(); }
        break;
      }
      case 'scene': {
        const changed = s.scene !== msg.scene;
        s.scene = msg.scene;
        if (changed) { this.params.clear(); this.emit('paramsReset'); this.send(cmd.statusDump(this.model)); }
        break;
      }
      case 'sceneInfo':
        if (msg.scene < NUM_SCENES) s.sceneNames[msg.scene] = msg.name;
        break;
      case 'statusDump':
        s.blocks = msg.blocks;
        break;
      case 'tempo':
        s.tempo = msg.bpm;
        break;
      case 'tap':
        this.emit('beat');
        return;
      case 'tuner':
        this.tunerLast = performance.now();
        s.tuner = { on: true, note: msg.note, string: msg.string + 1, cents: tunerCents(msg.fine) };
        break;
      case 'looper':
        s.looper = msg.status;
        break;
      case 'presetData': {
        const exp = this._expect;
        if (exp && exp.kind === 'place') {
          const c = msg.cells[exp.cell];
          if (c.block !== exp.blockId) s.gridError = t('The FM9 did not accept the block in that position (there may be no free instances of that type left).');
          this._expect = null;
        }
        s.grid = msg.cells;
        this.emit('grid');
        break;
      }
      case 'multiResponse':
        if (this._ack && msg.forFn === this._ack.fn) this._ack.done(msg.code);
        return;
      case 'dump': {
        const d = this._dump;
        if (!d) return;
        if (msg.part === 'start' && msg.block !== d.block) return;
        d.parts.push(msg.bytes);
        if (msg.part === 'end') {
          clearTimeout(this._dumpTimer);
          this.clipboard = { block: d.block, parts: d.parts };
          this._dump = null;
          d.resolve(null);
        }
        return;
      }
      case 'gridAck':
        this.emit('gridAck', msg);
        return;
      case 'edit': {
        // resposta a um pedido feito com query()
        const q = this._query;
        if (q && q.command === msg.command && q.block === msg.block && q.param === msg.param) {
          this._query = null;
          clearTimeout(q.timer);
          q.resolve(msg);
          return;
        }
        // a resposta ao nome de um User Cab não traz o número: vai para o pedido mais antigo
        if (msg.command === IR.CAB_NAME && this._cabWait?.size) {
          const [id, cb] = this._cabWait.entries().next().value;
          this._cabWait.delete(id);
          cb(msg.text);
          return;
        }
        const key = `${msg.block}:${msg.param}`;
        if (this.pendingEdits.has(key)) return; // há um valor mais recente a caminho
        this.params.set(key, { value: msg.value, text: msg.text });
        this.emit('param', { block: msg.block, param: msg.param, value: msg.value, text: msg.text, command: msg.command });
        return;
      }
      default:
        return;
    }
    this.emit('state');
  }
}
