import { FM9Device } from './device.js';
import { createFakeMIDIAccess } from './simulator.js';
import { BlockEditor, familyKey } from './editor.js';
import { GridView } from './grid.js';
import { IrImporter } from './ir.js';
import { IrPicker } from './irpicker.js';
import { t, applyStatic, LANGS, getLang, setLang } from './i18n.js';
import { DefsSetup } from './defsetup.js';
import { ModifierDialog } from './modeditor.js';
import { BackupDialog } from './backup.js';
import { describeSysex, describeEdit } from './sysexdecode.js';
import { downloadJSON, downloadXML, downloadYaml, downloadMarkdown } from './statefile.js';

import {
  blockInfo, presetLabel, NUM_PRESETS, setPresetOffset, NUM_SCENES, CHANNEL_NAMES, NOTE_NAMES, LOOPER_BITS, hex, FN, parseSysex,
} from './protocol.js';

const $ = (id) => document.getElementById(id);
const HIDDEN_CATEGORIES = new Set(['system', 'io']);
const CATEGORY_ORDER = [
  'wah', 'comp', 'multicomp', 'gate', 'drive', 'amp', 'cab', 'geq', 'peq', 'filter', 'enhancer', 'pitch',
  'chorus', 'flanger', 'phaser', 'rotary', 'tremolo', 'formant', 'ringmod', 'synth', 'vocoder', 'resonator',
  'delay', 'multitap', 'megatap', 'tentap', 'plex', 'reverb', 'volume', 'looper', 'mixer', 'crossover',
  'multiplexer', 'irplayer', 'fbsend', 'fbreturn', 'tonematch', 'rta',
];

let device = null;
const irPicker = new IrPicker(document.getElementById('irPicker'), () => device);
const editor = new BlockEditor(document.getElementById('editor'), () => device, irPicker);
const irImporter = new IrImporter(document.getElementById('irDialog'), () => device);
const gridView = new GridView({
  root: document.getElementById('grid'),
  toolbar: document.getElementById('gridTools'),
  msg: document.getElementById('gridMsg'),
  dialog: document.getElementById('addBlock'),
  getDevice: () => device,
  onOpenBlock: (id) => { editor.open(id); queueRender(); },
  getOpenBlock: () => editor.block,
});
let realAccess = null;
let demo = false;
let renderQueued = false;
let logPaused = false;
const logLines = [];
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem armazenamento */ } },
};

// ------------------------------------------------------------------ ligação
async function getAccess() {
  if (realAccess) return realAccess;
  if (!navigator.requestMIDIAccess) {
    throw new Error(t('This browser does not support Web MIDI. Open the app with Chromium (the installed launcher already does).'));
  }
  try {
    realAccess = await navigator.requestMIDIAccess({ sysex: true });
  } catch {
    throw new Error(t('MIDI access was denied. Allow “MIDI devices” in the site permissions and try again.'));
  }
  return realAccess;
}

function setupDevice(access) {
  if (device) device.disconnect();
  device = new FM9Device(access);
  device.midiChannel = store.get('midiChannel', 1);
  device.addEventListener('state', queueRender);
  device.addEventListener('names', onNames);
  device.addEventListener('ports', fillPorts);
  device.addEventListener('log', (e) => addLog(e.detail));
  device.addEventListener('beat', flashBeat);
  device.addEventListener('param', (e) => { editor.onParam(e.detail); modDialog?.onParam(e.detail); });
  device.addEventListener('paramsReset', () => editor.onReset());
  editor.close();
  fillPorts();
}

function fillPorts() {
  const sel = $('portSelect');
  const { inputs } = device.ports();
  const guess = device.guessPorts();
  const prev = sel.value;
  sel.innerHTML = '';
  if (!inputs.length) sel.append(new Option(t('No MIDI port found'), ''));
  for (const p of inputs) sel.append(new Option(p.name, p.id));
  sel.value = inputs.some((p) => p.id === prev) ? prev : guess.input || inputs[0]?.id || '';
}

function outputFor(inputId) {
  const { inputs, outputs } = device.ports();
  const name = inputs.find((p) => p.id === inputId)?.name || '';
  const base = name.replace(/\s*(in|input|out|output)\b.*$/i, '').trim();
  return (
    outputs.find((o) => o.name === name)?.id ||
    outputs.find((o) => base && o.name.startsWith(base))?.id ||
    device.guessPorts().output ||
    outputs[0]?.id
  );
}

async function connect() {
  $('emptyError').textContent = '';
  setStatus('busy', t('Connecting…'));
  try {
    if (!demo) {
      const access = await getAccess();
      if (!device || device.access !== access) setupDevice(access);
    }
    const inputId = $('portSelect').value;
    if (!inputId) throw new Error(t('No MIDI port found. Is the FM9 connected over USB? Run “aconnect -l” in a terminal to check.'));
    await device.connect(inputId, outputFor(inputId));
    restoreNames();
    if (!device.state.presetNames.size || demo) device.scanPresetNames(onScanProgress);
  } catch (err) {
    setStatus('off', t('Disconnected'));
    $('emptyError').textContent = err.message;
    showMain(false);
  }
  queueRender();
}

async function startDemo() {
  demo = !demo;
  $('btnDemo').classList.toggle('active', demo);
  $('btnDemo').textContent = demo ? t('Leave demo') : t('Demo mode');
  if (device) device.disconnect();
  if (demo) {
    setupDevice(createFakeMIDIAccess());
    await connect();
  } else {
    device = null;
    $('portSelect').innerHTML = '';
    showMain(false);
    setStatus('off', t('Disconnected'));
    if (realAccess) setupDevice(realAccess);
  }
}

// ------------------------------------------------------------------ nomes dos presets
function namesKey() { return `names:${device?.state.modelName || 'FM9'}`; }

function restoreNames() {
  if (demo) return;
  const saved = store.get(namesKey(), null);
  if (saved) for (const [n, name] of saved) if (!device.state.presetNames.has(n)) device.state.presetNames.set(n, name);
  buildPresetList();
}

function saveNames() {
  if (!demo) store.set(namesKey(), [...device.state.presetNames.entries()]);
}

let namesTimer = null;
function onNames() {
  clearTimeout(namesTimer);
  namesTimer = setTimeout(() => { updatePresetList(); saveNames(); }, 120);
}

function onScanProgress(n) {
  const bar = $('scanProgress');
  bar.classList.toggle('hidden', n >= NUM_PRESETS);
  bar.firstElementChild.style.width = `${(n / NUM_PRESETS) * 100}%`;
  $('btnScan').textContent = n >= NUM_PRESETS ? t('Read names') : t('Stop');
  if (n >= NUM_PRESETS) { updatePresetList(); saveNames(); }
}

function buildPresetList() {
  const list = $('presetList');
  if (list.children.length === NUM_PRESETS) return updatePresetList();
  list.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (let n = 0; n < NUM_PRESETS; n++) {
    const li = document.createElement('li');
    li.dataset.n = n;
    li.innerHTML = `<span class="n">${presetLabel(n)}</span><span class="name"></span>`;
    frag.append(li);
  }
  list.append(frag);
  updatePresetList();
}

function updatePresetList() {
  if (!device) return;
  const list = $('presetList');
  const q = $('presetSearch').value.trim().toLowerCase();
  const names = device.state.presetNames;
  for (const li of list.children) {
    const n = Number(li.dataset.n);
    const name = names.get(n) || '';
    const isEmpty = !name || name === '<EMPTY>';
    li.querySelector('.name').textContent = isEmpty ? (name ? t('empty') : '…') : name;
    li.classList.toggle('empty-slot', isEmpty);
    li.classList.toggle('current', n === device.state.preset.number);
    li.classList.toggle('hidden', !!q && !(name.toLowerCase().includes(q) || presetLabel(n).includes(q)));
  }
}

// ------------------------------------------------------------------ desenho
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

function setStatus(kind, text) {
  const s = $('status');
  s.className = `pill ${kind}`;
  s.textContent = text;
}

function showMain(on) {
  $('main').classList.toggle('hidden', !on);
  $('empty').classList.toggle('hidden', on);
}

let lastPreset = null;
function render() {
  if (!device) return;
  const s = device.state;
  if (!s.connected) {
    if (!$('status').classList.contains('busy')) setStatus('off', t('Disconnected'));
    $('devInfo').textContent = '';
    $('btnConnect').textContent = t('Connect');
    return;
  }
  showMain(true);
  setStatus('on', demo ? t('Demo') : t('Connected'));
  $('btnConnect').textContent = t('Disconnect');
  $('devInfo').textContent = `${s.modelName}${s.firmware ? ' · firmware ' + s.firmware : ''}`;
  // os parâmetros dos blocos foram lidos para outro firmware: avisar uma vez por ligação
  const fwWarn = firmwareMismatch();
  $('devInfo').classList.toggle('warn', !!fwWarn);
  $('devInfo').title = fwWarn || '';
  // primeira vez (ou dados apagados): ainda não há parâmetros dos blocos -> propor a leitura logo
  if (!demo && !askedForDefs && s.firmware) {
    askedForDefs = true;
    defsLoaded?.then(() => {
      if (!editor.defs && device?.state.connected && !demo && !document.querySelector('dialog[open]')) defsSetup?.open(true);
    });
  }
  if (fwWarn && warnedFirmware !== s.firmware) {
    warnedFirmware = s.firmware;
    gridView.say(fwWarn, 'warn');
  }

  // preset
  const n = s.preset.number;
  $('presetNum').textContent = n === null ? '---' : `PRESET ${presetLabel(n)}`;
  if (!$('presetName').querySelector('input')) $('presetName').textContent = s.preset.name || '—';
  if (n !== lastPreset) {
    lastPreset = n;
    if ($('presetList').children.length !== NUM_PRESETS) buildPresetList();
    updatePresetList();
    $('presetList').querySelector('li.current')?.scrollIntoView({ block: 'nearest' });
  }

  // cenas
  const sc = $('scenes');
  if (sc.children.length !== NUM_SCENES) {
    sc.innerHTML = '';
    for (let i = 0; i < NUM_SCENES; i++) {
      const b = document.createElement('div');
      b.className = 'scene';
      b.dataset.scene = i;
      b.innerHTML = `<div class="sn">${i + 1}</div><div class="sname"></div>`;
      sc.append(b);
    }
  }
  [...sc.children].forEach((el, i) => {
    el.classList.toggle('current', s.scene === i);
    const sn = el.querySelector('.sname');
    if (!sn.querySelector('input')) sn.textContent = s.sceneNames[i] || t('Scene {n}', { n: i + 1 });
  });

  renderBlocks(s.blocks);
  gridView.render();

  // tempo, afinador, looper
  $('bpm').textContent = s.tempo ?? '---';
  const tu = s.tuner;
  $('btnTuner').textContent = tu.on ? t('Turn tuner off') : t('Turn tuner on');
  $('btnTuner').classList.toggle('active', tu.on);
  $('tuner').classList.toggle('hidden', !tu.on);
  if (tu.on && tu.note !== null) {
    $('tunerNote').textContent = NOTE_NAMES[tu.note] ?? '?';
    $('tunerString').textContent = tu.string ? t('string {n}', { n: tu.string }) : '';
    const pos = 50 + Math.max(-50, Math.min(50, tu.cents));
    const needle = $('tunerNeedle');
    needle.style.left = `calc(${pos}% - 3px)`;
    needle.className = `tuner-needle ${Math.abs(tu.cents) <= 3 ? 'good' : 'bad'}`;
    $('tunerCents').textContent = t('{n} cents', { n: `${tu.cents > 0 ? '+' : ''}${tu.cents}` });
  } else {
    $('tunerNote').textContent = '–';
    $('tunerString').textContent = '';
    $('tunerCents').innerHTML = tu.on ? t('Play a string…') : '&nbsp;';
  }
  const lp = s.looper;
  const flags = Object.entries(LOOPER_BITS).filter(([, bit]) => lp & bit).map(([k]) => k);
  document.querySelectorAll('[data-looper]').forEach((b) => b.classList.toggle('active', flags.includes(b.dataset.looper)));
  const labels = { record: t('recording'), play: t('playing'), overdub: 'overdub', once: 'once', reverse: 'reverse', half: t('half speed') };
  $('looperStatus').textContent = flags.length ? flags.map((f) => labels[f]).join(' · ') : t('Stopped');
}

function renderBlocks(blocks) {
  editor.syncBypass();
  const wrap = $('blocks');
  const visible = blocks
    .map((b) => ({ ...b, info: blockInfo(b.id) }))
    .filter((b) => !HIDDEN_CATEGORIES.has(b.info.category))
    .sort((a, b) => {
      const ca = CATEGORY_ORDER.indexOf(a.info.category);
      const cb = CATEGORY_ORDER.indexOf(b.info.category);
      return (ca === -1 ? 99 : ca) - (cb === -1 ? 99 : cb) || a.id - b.id;
    });
  $('blocksEmpty').classList.toggle('hidden', visible.length > 0);
  wrap.innerHTML = '';
  for (const b of visible) {
    const el = document.createElement('div');
    el.className = `block cat-${b.info.category}${b.bypassed ? ' bypassed' : ''}${editor.block === b.id ? ' open' : ''}`;
    el.dataset.id = b.id;
    el.title = t('Click to edit');
    let chan = '';
    if (b.numChannels > 1) {
      chan = '<div class="chan">' + CHANNEL_NAMES.slice(0, b.numChannels)
        .map((c, i) => `<button data-ch="${i}" class="${i === b.channel ? 'sel' : ''}" title="${t('Channel {c}', { c })}">${c}</button>`).join('') + '</div>';
    }
    const label = b.info.name.replace(/ 1$/, '');
    el.innerHTML = `<button class="led-btn" data-bypass title="${b.bypassed ? t('Off — click to turn on') : t('On — click to turn off')}"><span class="led ${b.bypassed ? '' : 'on'}"></span></button>
      <div class="bname">${label}</div>
      <div class="bfull">${b.bypassed ? t('off') : t('on')}${b.numChannels > 1 ? ' · ' + t('channel {c}', { c: CHANNEL_NAMES[b.channel] }) : ''}</div>${chan}`;
    wrap.append(el);
  }
}

function flashBeat() {
  const led = $('beat');
  led.classList.add('flash');
  setTimeout(() => led.classList.remove('flash'), 90);
}

// ------------------------------------------------------------------ monitor MIDI
const NOISY = new Set([FN.PRESET_INFO, FN.SCENE, FN.TAP, FN.TUNER]);
function addLog({ dir, bytes, parsed } = {}) {
  if (logPaused || !bytes) return;
  // mensagens enviadas não vêm descodificadas: descodifica aqui, para o monitor as poder descrever
  if (!parsed) { try { parsed = parseSysex(bytes); } catch { parsed = null; } }
  const fn = bytes[0] === 0xf0 ? bytes[5] : null;
  const noisy = fn !== null && NOISY.has(fn) && (dir === 'in' || bytes[6] === 0x7f || fn === FN.TAP);
  const time = new Date().toISOString().slice(11, 23);
  let decoded = null;
  try {
    if ($('logDecode')?.checked && parsed?.type === 'edit') {
      decoded = describeEdit(parsed, dir, { defs: editor.defs, familyKey, blockInfo });
    }
  } catch (err) {
    console.warn('describeEdit failed', err);
  }
  const desc = decoded
    ? ` ${decoded}`
    : (parsed ? ` ${parsed.type}${parsed.checksumOk === false ? ' [BAD CHECKSUM]' : ''}` : '');
  logLines.push({ dir, noisy, text: `${time} ${dir === 'in' ? '<-' : '->'} ${hex(bytes)}${desc}` });
  if (logLines.length > 3000) logLines.splice(0, logLines.length - 3000);
  if (!$('logPanel').classList.contains('hidden')) queueLog();
}

let logQueued = false;
function queueLog() {
  if (logQueued) return;
  logQueued = true;
  setTimeout(() => {
    logQueued = false;
    const showNoisy = $('logPolls').checked;
    const body = $('logBody');
    const atBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 30;
    body.innerHTML = logLines
      .filter((l) => showNoisy || !l.noisy)
      .slice(-400)
      .map((l) => `<span class="${l.dir}">${l.text}</span>`)
      .join('\n');
    if (atBottom) body.scrollTop = body.scrollHeight;
  }, 150);
}


function collectPresetState() {
  const preset = { ...device.state.preset };
  const blocks = {};
  const unitNames = { 0: '', 1: 'dB', 2: 'Hz', 3: 'BPM', 4: 'ms', 5: '%', 6: '°', 7: 'st', 8: 'µs', 10: '°' };
  for (const block of device.state.blocks || []) {
    const info = blockInfo(block.id);
    let familyKey = info.category === 'modifier' ? 'MODIFIER'
      : info.key === 'GLOBAL' ? 'GLOBAL'
        : info.key === 'CONTROL' ? 'CONTROLLERS'
          : info.category === 'io' ? (info.key.startsWith('OUTPUT') ? 'OUTPUT' : 'INPUT')
            : ({ amp: 'DISTORT', drive: 'FUZZ', cab: 'CABINET', comp: 'COMP', geq: 'GEQ', peq: 'PEQ', reverb: 'REVERB', delay: 'DELAY', multitap: 'MULTITAP', chorus: 'CHORUS', flanger: 'FLANGER', rotary: 'ROTARY', phaser: 'PHASER', wah: 'WAH', formant: 'FORMANT', volume: 'VOLUME', tremolo: 'TREMOLO', pitch: 'PITCH', filter: 'FILTER', enhancer: 'ENHANCER', mixer: 'MIXER', synth: 'SYNTH', vocoder: 'VOCODER', megatap: 'MEGATAP', crossover: 'CROSSOVER', gate: 'GATE', ringmod: 'RINGMOD', multicomp: 'MULTICOMP', tentap: 'TENTAP', resonator: 'RESONATOR', plex: 'PLEX', fbreturn: 'FDBKRET', multiplexer: 'MULTIPLEXER', irplayer: 'IRPLAYER', looper: 'LOOPER' })[info.category];
    const fam = familyKey && editor.defs?.families?.[familyKey];
    if (!fam?.params) continue;
    const params = {};
    for (const [paramId, def] of Object.entries(fam.params)) {
      const st = device.paramState(block.id, Number(paramId));
      if (!st || st.value === undefined || !Number.isFinite(Number(st.value))) continue;
      let value;
      if (def.values?.length) {
        const idx = Math.round(st.value * (def.values.length - 1));
        value = def.values[idx] ?? String(idx);
      } else {
        const real = (def.kind & 0xf0) === 0x40
          ? def.min * (def.max / def.min) ** st.value
          : def.min + st.value * (def.max - def.min);
        value = real * (Number(def.scale) || 1);
      }
      let name = `Param ${paramId}`;
      outer: for (const variant of fam.variants || []) for (const page of variant.pages || []) {
        const ctl = (page.controls || []).find((c) => c.param === Number(paramId));
        if (ctl) { name = ctl.label; break outer; }
      }
      params[paramId] = { name, unit: unitNames[def.unit] ?? '', value };
    }
    // The export format represents channels as nodes below each block.
    const activeChannel = typeof block.channel === 'string' && /^[A-D]$/.test(block.channel)
      ? block.channel : String.fromCharCode(65 + Number(block.channel ?? 0));
    if (Object.keys(params).length) blocks[block.id] = { name: info.name || String(block.id), channels: { [activeChannel]: { params } } };
  }
  const scene = Number(device.state.scene ?? 0) + 1;
  return { preset, scenes: { [scene]: { name: device.state.sceneNames?.[scene - 1] || `Scene ${scene}`, blocks } } };
}

function downloadPreset(format, state) {
  switch (format) {
    case 'json': return downloadJSON(state);
    case 'xml': return downloadXML(state);
    case 'yaml': return downloadYaml(state);
    case 'markdown': return downloadMarkdown(state, editor.defs);
    default: return;
  }
}

function saveLog() {
  const blob = new Blob([logLines.map((l) => l.text).join('\n') + '\n'], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `f9-midi-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function copyLog(button) {
  const text = $('logBody').innerText;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('Copy');
    textarea.remove();
    if (!copied) {
      button.textContent = 'Error';
      setTimeout(() => { button.textContent = 'Copy'; }, 1200);
      return;
    }
  }
}

// ------------------------------------------------------------------ eventos
function bind() {
  $('btnConnect').onclick = () => (device?.state.connected ? (device.disconnect(), showMain(false), queueRender()) : connect());
  $('btnDemo').onclick = startDemo;
  $('btnPrev').onclick = () => device?.stepPreset(-1);
  $('btnNext').onclick = () => device?.stepPreset(1);
  $('btnScan').onclick = () => {
    if (!device?.state.connected) return;
    if (device.scanning) device.cancelScan();
    else device.scanPresetNames(onScanProgress);
  };
  $('presetSearch').oninput = updatePresetList;
  $('presetList').onclick = (e) => {
    const li = e.target.closest('li');
    if (li) device?.setPreset(Number(li.dataset.n));
  };
  $('scenes').onclick = (e) => {
    const el = e.target.closest('.scene');
    if (el) device?.setScene(Number(el.dataset.scene));
  };
  $('blocks').onclick = (e) => {
    const el = e.target.closest('.block');
    if (!el || !device) return;
    const id = Number(el.dataset.id);
    const ch = e.target.closest('[data-ch]');
    if (ch) return device.setChannel(id, Number(ch.dataset.ch));
    if (e.target.closest('[data-bypass]')) {
      const b = device.state.blocks.find((x) => x.id === id);
      if (b) device.setBypass(id, !b.bypassed);
      return;
    }
    if (editor.block === id) editor.close(); else editor.open(id);
    queueRender();
  };
  $('btnTempoDown').onclick = () => device?.state.tempo && device.setTempo(device.state.tempo - 1);
  $('btnTempoUp').onclick = () => device?.state.tempo && device.setTempo(device.state.tempo + 1);
  $('btnTap').onclick = () => device?.tap();
  // afinador em ecrã grande (para ver de longe, ao vivo)
  $('btnTunerBig').onclick = () => {
    const big = $('tuner').classList.toggle('big');
    if (big && device?.state.connected && !device.state.tuner.on) device.setTuner(true);
  };
  $('btnTuner').onclick = () => device && device.setTuner(!device.state.tuner.on);
  document.querySelectorAll('[data-looper]').forEach((b) => (b.onclick = () => device?.looper(b.dataset.looper)));

  $('btnIR').onclick = () => irImporter.open();
  const backup = new BackupDialog($('backupDialog'), () => device);

  $('btnBackup').onclick = () => backup.open();
  
    $('btnConvert').onclick = () => {
    if (!device?.state.preset || device.state.preset.number === null) return;
    const state = collectPresetState();
    const filename = `fm9-preset-${state.preset.number}.json`;
    downloadFile(exportJSON(state), filename, 'application/json;charset=utf-8');
  };

  const exportDialog = $('exportDialog');
  let exportSnapshot = null;
  $('btnConvert').onclick = () => {
    if (!device?.state.preset || device.state.preset.number === null) return;
    exportSnapshot = collectPresetState();
    exportDialog.showModal();
  };
  document.querySelectorAll('[data-export-format]').forEach((button) => {
    button.onclick = () => {
      if (!exportSnapshot) {
        exportDialog.close();
        return;
      }
      downloadPreset(button.dataset.exportFormat, exportSnapshot);
      exportDialog.close();
    };
  });
  $('btnExportCancel').onclick = () => exportDialog.close();

  // Setup (bloco Global) e Controladores abrem no mesmo editor dos blocos
  const openSystem = (id) => {
    if (!device?.state.connected) return;
    if (editor.block === id) { editor.close(); queueRender(); return; }
    editor.open(id);
    queueRender();
  };
  $('btnSetup').onclick = () => openSystem(1);
  $('btnControllers').onclick = () => openSystem(2);
  $('btnLog').onclick = () => {
    $('logPanel').classList.toggle('hidden');
    $('btnLog').classList.toggle('active');
    queueLog();
  };
  $('logPolls').onchange = queueLog;
  $('logDecode').onchange = queueLog;
  $('btnLogPause').onclick = () => {
    logPaused = !logPaused;
    $('btnLogPause').textContent = logPaused ? t('Resume') : t('Pause');
  };
  $('btnLogClear').onclick = () => { logLines.length = 0; queueLog(); };
  $('btnLogSave').onclick = saveLog;
  $('btnLogCopy').onclick = () => copyLog($('btnLogCopy'));

  const chSel = $('midiChannel');
  for (let c = 1; c <= 16; c++) chSel.append(new Option(String(c), c));
  chSel.value = store.get('midiChannel', 1);
  chSel.onchange = () => {
    store.set('midiChannel', Number(chSel.value));
    if (device) device.midiChannel = Number(chSel.value);
  };
  // numeração dos presets
  setPresetOffset(store.get('presetOffset', 1));
  $('presetOffset').checked = !!store.get('presetOffset', 1);
  $('presetOffset').onchange = () => {
    store.set('presetOffset', $('presetOffset').checked ? 1 : 0);
    setPresetOffset($('presetOffset').checked);
    lastPreset = null;
    for (const li of $('presetList').children) li.querySelector('.n').textContent = presetLabel(Number(li.dataset.n));
    queueRender();
  };

  // mudar nomes (duplo clique)
  $('presetName').ondblclick = () => {
    if (!device?.state.connected) return;
    inlineEdit($('presetName'), device.state.preset.name, (name) => {
      device.renamePreset(name);
      gridView.say(t('Preset renamed. Click “Save preset” to store it on the FM9.'), 'warn');
    });
  };
  $('scenes').ondblclick = (e) => {
    const el = e.target.closest('.scene');
    if (!el || !device?.state.connected) return;
    const i = Number(el.dataset.scene);
    inlineEdit(el.querySelector('.sname'), device.state.sceneNames[i], async (name) => {
      const err = await device.renameScene(i, name);
      gridView.say(err || t('Scene {n} renamed. Click “Save preset” to store it on the FM9.', { n: i + 1 }), err ? 'error' : 'warn');
    });
  };

  $('btnSettings').onclick = () => { updateDefsStatus(); $('settings').showModal(); };
  const langSel = $('language');
  for (const [code, name] of Object.entries(LANGS)) langSel.append(new Option(name, code));
  langSel.value = getLang();
  langSel.onchange = () => { setLang(langSel.value); location.reload(); };
  modDialog = new ModifierDialog($('modDialog'), () => device, editor);
  editor.onModifier = (block, param, label) => modDialog.open(block, param, label);
  defsSetup = new DefsSetup($('defsDialog'), () => device, editor, () => { updateDefsStatus(); queueRender(); });
  editor.onSetup = () => defsSetup.open();
  $('btnDefsSetup').onclick = () => defsSetup.open();
  $('defsFile').onchange = async (e) => {
    try { await editor.loadFromFile(e.target.files[0]); updateDefsStatus(); }
    catch (err) { $('defsStatus').textContent = err.message; }
  };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('tuner').classList.contains('big')) { $('tuner').classList.remove('big'); return; }
    if (e.key === 'Escape' && editor.block !== null && !$('settings').open && !$('defsDialog').open && !$('modDialog').open && !$('backupDialog').open) { editor.close(); queueRender(); return; }
    if (!device?.state.connected || e.target.matches('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowLeft') device.stepPreset(-1);
    else if (e.key === 'ArrowRight') device.stepPreset(1);
    else if (/^[1-8]$/.test(e.key)) device.setScene(Number(e.key) - 1);
    else if (e.key.toLowerCase() === 't') device.tap();
    else return;
    e.preventDefault();
  });
}

// Edição de um nome no próprio sítio: Enter grava, Esc cancela.
function inlineEdit(el, value, onSave) {
  const input = document.createElement('input');
  input.className = 'inline-edit';
  input.maxLength = 32;
  input.value = value || '';
  el.replaceChildren(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    el.textContent = save ? input.value : value;
    if (save && input.value.trim() && input.value !== value) onSave(input.value.trim());
    queueRender();
  };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  };
  input.onblur = () => finish(false);
  input.onclick = (e) => e.stopPropagation();
}

let warnedFirmware = null;
let defsSetup = null;
let modDialog = null;
let askedForDefs = false;
let defsLoaded = null; // promessa: termina quando já se sabe se há parâmetros guardados

// devolve o aviso se os parâmetros guardados forem de outro firmware que não o da FM9 ligada
function firmwareMismatch() {
  const fw = device?.state.connected && !demo ? device.state.firmware : null;
  const dfw = editor.defs?.firmware;
  if (!fw || !dfw || fw === dfw) return null;
  return t('The block parameters were read for firmware {old}, but this FM9 has firmware {new}. Read them again: ⚙ → Set up block editing…', { old: dfw, new: fw });
}

function updateDefsStatus() {
  const d = editor.defs;
  $('defsStatus').textContent = d
    ? t('Loaded: {n} block types (firmware {fw}).', { n: Object.keys(d.families).length, fw: d.firmware }) + ' '
      + (firmwareMismatch() || (editor.defsOutdated() ? t('These block parameters were read by an older version: modifiers, Setup and Controllers need them to be read again.') : t('Saved in the app: you only need to read them again after updating the FM9 firmware.')))
    : t('No parameter descriptions yet: blocks cannot be edited.');
}

applyStatic();
bind();
defsLoaded = editor.loadDefs();
// Se o navegador já tiver dado autorização antes, as portas aparecem logo.
if (navigator.permissions && navigator.requestMIDIAccess) {
  navigator.permissions.query({ name: 'midi', sysex: true }).then((p) => {
    if (p.state === 'granted') getAccess().then(setupDevice).catch(() => {});
  }).catch(() => {});
}
if (new URLSearchParams(location.search).has('demo')) startDemo();
