// Testes do protocolo e da camada de dispositivo contra a FM9 simulada.
// Correr com:  node tests/test_core.mjs
import assert from 'node:assert/strict';
import { buildSysex, parseSysex, checksum, cmd, to14, from14, blockInfo, presetChangeMessages, FN } from '../app/protocol.js';
import { FM9Device } from '../app/device.js';
import { createFakeMIDIAccess } from '../app/simulator.js';
import { GLOBAL_PARAMS, splitPresetDumps, frameOk, dumpCmd } from '../app/protocol.js';
import { parseXml, extractExe } from '../app/defsbuilder.js';
import { lzmaDecodeRaw } from '../app/lzma.js';
import { irRaw, irNumber } from '../app/irpicker.js';
import { describeEdit } from '../app/sysexdecode.js';
import { familyKey } from '../app/editor.js';
import { compCurve, gateCurve, dynamicsTrace, kneeWidth, lfoValue, lfoTrace, adsrTrace, echoTaps, decayDbAt, filterDb, filterKind, graphKind } from '../app/blockgraphs.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok -', name);
}

await test('checksum e enquadramento', () => {
  const m = cmd.firmware(0x12);
  assert.deepEqual(m.slice(0, 6), [0xf0, 0x00, 0x01, 0x74, 0x12, 0x08]);
  assert.equal(m.at(-1), 0xf7);
  assert.equal(m.at(-2), checksum(m.slice(0, -2)));
  // valor calculado à mão: F0^00^01^74^12^08 = 0x9F -> & 0x7F = 0x1F
  assert.equal(m.at(-2), 0x1f);
});

await test('números de 14 bits', () => {
  for (const n of [0, 1, 127, 128, 383, 511]) assert.equal(from14(...to14(n)), n);
  assert.deepEqual(to14(300), [300 % 128, 2]);
});

await test('mudança de preset = CC0 banco + PC', () => {
  assert.deepEqual(presetChangeMessages(300, 1), [[0xb0, 0, 2], [0xc0, 44]]);
  assert.deepEqual(presetChangeMessages(5, 3), [[0xb2, 0, 0], [0xc2, 5]]);
});

await test('nomes dos blocos', () => {
  assert.equal(blockInfo(58).name, 'Amp 1');
  assert.equal(blockInfo(62).name, 'Cab 1');
  assert.equal(blockInfo(118).name, 'Drive 1');
  assert.equal(blockInfo(37).name, 'Input 1');
  assert.equal(blockInfo(999).name, 'Block #999');
});

await test('descodificar status dump', () => {
  const st = 1 | (2 << 1) | (4 << 4); // bypass, canal C, 4 canais
  const msg = parseSysex(buildSysex(0x12, FN.STATUS_DUMP, [...to14(58), st, ...to14(200), 0]));
  assert.equal(msg.checksumOk, true);
  assert.deepEqual(msg.blocks[0], { id: 58, bypassed: true, channel: 2, numChannels: 4 });
  assert.equal(msg.blocks[1].id, 200);
});

await test('checksum errado é detetado', () => {
  const m = cmd.firmware(0x12);
  m[m.length - 2] ^= 1;
  assert.equal(parseSysex(m).checksumOk, false);
});

await test('ligação, deteção do modelo e estado inicial', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  assert.equal(g.input, 'sim-in');
  await dev.connect(g.input, g.output);
  await wait(300);
  const s = dev.state;
  assert.equal(s.connected, true);
  assert.equal(s.modelName, 'FM9');
  assert.equal(s.firmware, '12.00');
  assert.equal(s.preset.number, 0);
  assert.equal(s.preset.name, 'Clean Machine');
  assert.equal(s.scene, 0);
  assert.deepEqual(s.sceneNames.slice(0, 2), ['Clean', 'Crunch']);
  assert.ok(s.blocks.some((b) => b.id === 58));
  assert.equal(s.tempo, 120);
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('preset, cena, bypass, canal e tempo', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(250);
  dev.setPreset(130);
  await wait(400);
  assert.equal(dev.state.preset.number, 130);
  assert.ok(dev.state.preset.name.length > 0);
  dev.setScene(3);
  await wait(250);
  assert.equal(dev.state.scene, 3);
  const amp = () => dev.state.blocks.find((b) => b.id === 58);
  assert.equal(amp().channel, 1); // cena 4 -> canal B na simulação
  dev.setChannel(58, 3);
  await wait(250);
  assert.equal(amp().channel, 3);
  dev.setBypass(58, true);
  await wait(250);
  assert.equal(amp().bypassed, true);
  dev.setTempo(97);
  await wait(100);
  assert.equal(dev.access._fm9.tempo, 97);
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('mudança feita na pedaleira é detetada', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(250);
  dev.access._fm9.preset = 42; // alguém pisou um footswitch
  await wait(1400);
  assert.equal(dev.state.preset.number, 42);
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('afinador e looper', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(250);
  dev.setTuner(true);
  await wait(350);
  assert.equal(dev.state.tuner.note, 7);
  assert.equal(dev.state.tuner.string, 6);
  dev.setTuner(false);
  dev.looper('record');
  await wait(200);
  assert.equal(dev.state.looper & 1, 1);
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('leitura dos nomes de todos os presets', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(250);
  await dev.scanPresetNames();
  assert.equal(dev.state.presetNames.size, 512);
  assert.equal(dev.state.preset.number, 0); // a leitura não muda o preset atual
  dev.disconnect();
  dev.access._fm9.stop();
});



// ---- edição de parâmetros
import { editCmd, parseSysex as ps2, packText, unpackText, floatToU32, u32ToFloat } from '../app/protocol.js';
await test('texto empacotado em 7 bits (ida e volta)', () => {
  for (const t of ['4.98', 'USA JP IIC+ Green', '10.00', 'THRU']) assert.equal(unpackText(packText(t)), t);
});
await test('mensagem SET igual à do FM9-Edit', () => {
  // capturada: Gain do Amp 1 = 0x3EFF2F64
  const m = editCmd.setNorm(0x12, 58, 11, u32ToFloat(0x3eff2f64));
  assert.equal(m.map((b) => b.toString(16).padStart(2, '0')).join(' ').toUpperCase(),
    'F0 00 01 74 12 01 52 00 3A 00 0B 00 64 5E 7C 77 03 00 00 00 00 47 F7');
});
await test('descodificar resposta capturada do tipo de amp', () => {
  const hex = 'F0 00 01 74 12 01 1A 00 3A 00 0A 00 00 00 00 00 00 00 00 20 00 2A 54 68 12 02 29 20 20 24 52 28 32 59 01 0E 72 32 59 2D 60 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00';
  const bytes = hex.split(' ').map((x) => parseInt(x, 16));
  const body = [...bytes];
  const cs = body.reduce((a, b) => a ^ b, 0) & 0x7f;
  const msg = ps2([...body, cs, 0xf7]);
  assert.equal(msg.type, 'edit');
  assert.equal(msg.block, 58);
  assert.equal(msg.param, 10);
  assert.equal(msg.text, 'USA JP IIC+ Green');
});
await test('ler e mudar parâmetros na FM9 simulada', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(250);
  const seen = [];
  dev.addEventListener('param', (e) => seen.push(e.detail));
  dev.getParam(58, 11);
  await wait(100);
  assert.ok(seen.some((p) => p.block === 58 && p.param === 11));
  for (let i = 0; i <= 20; i++) dev.setParamNorm(58, 11, i / 20); // rodar o knob depressa
  await wait(200);
  assert.equal(dev.paramState(58, 11).text, '10.00');
  dev.setParamRaw(58, 10, 153);
  await wait(200);
  assert.equal(dev.access._fm9.edit.get('0:0:58:10').raw, 153);
  dev.disconnect();
  dev.access._fm9.stop();
});

// ---- grelha
import { gridCmd, unpack7 as up7, pack7 as p7 } from '../app/protocol.js';
await test('comandos de grelha iguais aos do FM9-Edit', () => {
  const hex = (a) => a.map((b) => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
  assert.equal(hex(gridCmd.place(0x12, 37, 2)), 'F0 00 01 74 12 01 32 00 25 00 00 00 02 00 00 00 00 00 00 00 00 03 F7');
  assert.equal(hex(gridCmd.connect(0x12, 2, 8)), 'F0 00 01 74 12 01 35 00 00 00 00 00 01 00 00 00 00 00 00 02 00 01 02 00 23 F7');
  assert.equal(hex(gridCmd.save(0x12, 405)), 'F0 00 01 74 12 01 26 00 00 00 00 00 15 03 00 00 00 00 00 00 00 26 F7');
  assert.deepEqual(up7(p7([2, 8, 200, 17])), [2, 8, 200, 17]);
});
await test('grelha: ler, pôr, ligar, apagar e guardar (FM9 simulada)', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(300);
  const at = (cell) => dev.state.grid[cell];
  assert.equal(at(2).block, 37);
  assert.equal(at(14).block, 58);
  dev.placeBlock(15, 59); // Amp 2 por baixo do Amp 1
  await wait(500);
  assert.equal(at(15).block, 59);
  assert.equal(await dev.connectCells(8, 15), null);
  await wait(400);
  assert.equal(at(15).inputs, 4);
  dev.removeCell(15);
  await wait(500);
  assert.equal(at(15).block, 0);
  dev.placeBlock(16, 58); // Amp 1 já existe -> recusado
  await wait(500);
  assert.ok(dev.state.gridError);
  dev.savePreset();
  await wait(100);
  assert.equal(dev.access._fm9.saved, 0);
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('cabo comprido põe shunts automaticamente', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(300);
  // Amp 2 na linha 4, coluna 3; cabo dele até à coluna 7 (linha 4) atravessa 3 colunas vazias
  dev.placeBlock(15, 59);
  await wait(500);
  dev.placeBlock(45, 79); // Chorus 2 em (linha 4, coluna 8)
  await wait(500);
  assert.equal(await dev.connectCells(15, 45), null);
  await wait(600);
  const gr = dev.state.grid;
  for (const cell of [21, 27, 33, 39]) assert.ok(gr[cell].block >= 1024, `shunt em ${cell}`);
  assert.equal(gr[45].inputs, 1 << 3);
  assert.match(await dev.connectCells(45, 15), /left to right/);
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('mover bloco para qualquer célula (caminho por células vazias)', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(300);
  // Amp 1 está em (linha 3, coluna 3) = célula 14; levar para (linha 6, coluna 12) = 71
  assert.equal(await dev.moveBlockTo(14, 71), null);
  assert.equal(dev.state.grid[71].block, 58);
  assert.equal(dev.state.grid[14].block, 0);
  assert.match(await dev.moveBlockTo(71, 2), /must be empty/); // Input 1 está na 2
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('mover pára se a FM9 não fizer o passo esperado', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(300);
  const fm9 = dev.access._fm9;
  const orig = fm9.gridOp.bind(fm9);
  fm9.gridOp = (command, block, v, data) => (command === 0x36 && v === 3 ? orig(command, block, 0, data) : orig(command, block, v, data));
  const err = await dev.moveBlockTo(14, 15); // uma casa para baixo
  assert.match(err, /did not move/);
  dev.disconnect();
  fm9.stop();
});

await test('mover linha e coluna inteiras', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(300);
  dev.moveLine(14, 'rowUp');
  await wait(500);
  assert.equal(dev.state.grid[13].block, 58);
  assert.equal(dev.state.grid[1].block, 37); // a linha toda subiu
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('mudar nomes, guardar cópia, copiar e colar bloco', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(300);
  const fm9 = dev.access._fm9;
  dev.renamePreset('TESTE APP');
  await wait(400);
  assert.equal(fm9.presets[0].name, 'TESTE APP');
  assert.equal(dev.state.preset.name, 'TESTE APP');
  assert.equal(await dev.renameScene(2, 'CENA TRES'), null);
  assert.equal(fm9.presets[0].sceneNames[2], 'CENA TRES');
  assert.equal(dev.state.sceneNames[2], 'CENA TRES');
  dev.savePreset(406);
  await wait(100);
  assert.equal(fm9.saved, 406);
  assert.equal(await dev.copyBlock(70), null); // Delay 1
  assert.equal(dev.clipboard.parts.length, 4);
  assert.equal(await dev.pasteBlock(15), null);
  await wait(500);
  assert.equal(dev.state.grid[15].block, 71); // Delay 2
  assert.equal(fm9.pasted, 71);
  dev.disconnect();
  fm9.stop();
});

await test('cena errada é reposta', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(300);
  const fm9 = dev.access._fm9;
  const orig = fm9.receive.bind(fm9);
  let first = true;
  fm9.receive = (b) => { // a primeira mudança de nome vai parar à cena 1 (simula o pior caso)
    if (first && b[5] === 1 && b[6] === 0x2b) { first = false; b = b.slice(); b[10] = 0; const cs = b.slice(0, -2).reduce((a, x) => a ^ x, 0) & 0x7f; b[b.length - 2] = cs; }
    return orig(b);
  };
  const err = await dev.renameScene(4, 'XPTO');
  assert.match(err, /scene 1 instead of 5/);
  await wait(300);
  assert.equal(fm9.presets[0].sceneNames[0], 'Clean');
  dev.disconnect();
  fm9.stop();
});

import { buildSysex as bs2 } from '../app/protocol.js';
await test('importar IR (.syx) para um User Cab', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(300);
  const syx = [
    ...bs2(0x12, 0x7a, [0x7f, 0x7f, 0x00, 0x10]),
    ...bs2(0x12, 0x7b, [0x00, 0x02, 1, 2, 3, 4, 5]),
    ...bs2(0x12, 0x7b, [0x00, 0x02, 6, 7, 8, 9, 10]),
    ...bs2(0x12, 0x7c, [1, 2, 3, 4, 5]),
  ];
  assert.equal(await dev.findFreeCab(1), 6); // 1..5 ocupados na simulação
  const prog = [];
  const r = await dev.importIR(Uint8Array.from(syx), 6, (p) => prog.push(p));
  assert.equal(r.error, undefined);
  assert.equal(r.name, 'IR 2 blocks');
  assert.equal(dev.access._fm9.irSlot, 2048 + 5);
  assert.equal(prog.at(-1), 1);
  const axe = Uint8Array.from(syx.map((b, i) => b));
  for (let i = 0; i < axe.length; i++) if (axe[i] === 0x74 && axe[i + 1] === 0x12) axe[i + 1] = 0x10;
  // checksums ficam errados -> ficheiro rejeitado com explicação
  assert.match((await dev.importIR(axe, 7)).error, /damaged|another unit/);
  assert.match((await dev.importIR(Uint8Array.from([1, 2, 3]), 7)).error, /Cab-Lab/);
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('ler as definições dos parâmetros da FM9 e construir a descrição', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(250);
  let last = 0;
  const defs = await dev.readDefinitions((p) => { assert.ok(p >= last); last = p; });
  assert.equal(last, 1);
  const amp = defs.blocks[58];
  assert.equal(amp.name, 'Amp 1');
  assert.deepEqual(amp.params[0].values, ['TYPE A', 'TYPE B', 'TYPE C']);
  assert.equal(amp.params[1].max, 10);
  assert.deepEqual(amp.params[2].values, []); // bypass: sem textos, como no FM9-Edit
  assert.equal(defs.blocks[199], undefined); // bloco sem parâmetros
  assert.equal(Object.keys(defs.blocks[1].params).length, GLOBAL_PARAMS.length);
  assert.equal(defs.cabLists['65520'].length, 1024);
  assert.equal(defs.cabLists['65522'].length, 20);
  assert.equal(defs.cabLists['65520'][0], 'Cab F1 1');
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('construtor: XML, versões e lista de parâmetros', async () => {
  const xml = '<?xml version="1.0"?><!-- <EditorControls name="x"/> --><A><B name="a&#10;b" v=\'1\'/><C><B name="c"/></C></A>';
  const root = parseXml(xml);
  assert.equal(root.children[0].tag, 'A');
  assert.equal(root.children[0].children[0].attrs.name, 'a\nb');
  assert.equal(root.children[0].children[1].children[0].attrs.name, 'c');
  await assert.rejects(extractExe(new Uint8Array([1, 2, 3])), (e) => e.code === 'notExe');
});

await test('LZMA: descomprimir dados em bruto (como no instalador do FM9-Edit)', async () => {
  const packed = Uint8Array.from(Buffer.from('ACMOQAaj/MwOr5m+eykFfMLuCRzmg2LICdRSRwJ7Tk9k+o6rcUT18VqSHqhtk1bbpLij0wOrP+8ZzAxGRxQlr5TVDcI8QAY449g49VLEjeFjQvd9u5OvbvzEAAXKtoQa2N8hNV8UCZcYdEjB0PBr4sQSrPzZ2dfBrqkb6ar1BI3ZKT+KPAPDs8h9fMNCfJu1AQFb7IJumde2TtPlv4y/iRr21VpvcRMJDaSPOP/rzAQkToJP7cVJkKc2xCuUclnPNAZ7bTf7UH6fzwgBCBoY29Nn6IeO1V0pvxaza/f6A8STOItKxD+El8+JinOxnsSSB/GwIzYBq37Joe+7jYfdvlNXSYf//d98wA==', 'base64'));
  // o Inno guarda: 5 bytes de propriedades + dados; aqui juntamos as mesmas propriedades (lc=3, lp=0, pb=2)
  const out = lzmaDecodeRaw(packed, 0, packed.length, 93);
  const expected = Buffer.concat([Buffer.from('F9 for Linux '.repeat(50)), Buffer.from(Array.from({ length: 1024 }, (_, i) => i & 255))]);
  assert.equal(Buffer.from(out.subarray(0, expected.length)).equals(expected), true);
});

await test('modifiers: ver, criar e tirar (0x39 / 0x3A / Source = NONE)', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(250);
  assert.equal(await dev.modifierOf(95, 5), 0);
  const slot = await dev.addModifier(95, 5);
  assert.ok(slot >= 3 && slot < 35, `slot ${slot}`);
  assert.equal(await dev.modifierOf(95, 5), slot);
  assert.equal(await dev.addModifier(95, 5), slot); // não cria outro
  const other = await dev.addModifier(58, 1);
  assert.notEqual(other, slot);
  dev.removeModifier(slot);
  await wait(150);
  assert.equal(await dev.modifierOf(95, 5), 0);
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('backup: um preset (0x77/0x78/0x79) e o sistema (0x51/0x52/0x53)', async () => {
  const dev = new FM9Device(createFakeMIDIAccess());
  const g = dev.guessPorts();
  await dev.connect(g.input, g.output);
  await wait(250);
  const p = await dev.backupPreset(401);
  assert.ok(p && p.length === 13 + 8 * 3082 + 11, `tamanho ${p?.length}`);
  const parts = splitPresetDumps(p);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].frames.length, 10);
  assert.ok(parts[0].frames.every(frameOk));
  assert.deepEqual([...dumpCmd.preset(0x12, 401)].slice(5, 9), [0x03, 3, 17, 0]);
  const sys = await dev.backupSystem();
  assert.ok(sys && sys[5] === 0x51 && sys[sys.length - 7 - 4] !== undefined);
  // sem o rodapé 0x53: acaba quando a FM9 se cala
  dev.access._fm9.noSystemFooter = true;
  const sys2 = await dev.backupSystem();
  assert.ok(sys2 && sys2[5] === 0x51 && sys2.length === 11 + 4 * 3082, `tamanho ${sys2?.length}`);
  // o que se pediu durante o backup é enviado depois
  const pending = dev.backupPreset(5);
  dev.send(cmd.getTempo(dev.model));
  await pending;
  await wait(200);
  assert.equal(dev.queue.length, 0);
  dev.disconnect();
  dev.access._fm9.stop();
});

await test('gráficos dos blocos (curvas)', () => {
  const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
  // compressor 4:1 a −20 dB, joelho duro: abaixo do limiar não mexe; acima, 1/4 da subida
  near(compCurve(-30, -20, 4, 0), -30);
  near(compCurve(0, -20, 4, 0), -15);
  near(compCurve(0, -20, Infinity, 0), -20);
  // joelho suave: contínuo nas pontas
  near(compCurve(-23, -20, 4, 6), -23);
  near(compCurve(-17, -20, 4, 6), -20 + 3 / 4);
  assert.equal(kneeWidth('MED-SOFT'), 12);
  assert.equal(kneeWidth('???'), 6);
  // gate: abaixo do limiar desce (ratio) com o mínimo dado pela atenuação
  near(gateCurve(-50, -40, 2, 0), -60);
  near(gateCurve(-50, -40, Infinity, 0, 30), -80);
  near(gateCurve(-30, -40, 2, 0), -30);
  const tr = dynamicsTrace({ mode: 'compressor', threshold: -20, ratio: 4, kneeDb: 0, levelDb: 3 }, [-60, 0], 61);
  near(tr.y[60], -12);
  // LFO
  near(lfoValue('sine', 0), -1);
  near(lfoValue('sine', 0.5), 1);
  near(lfoValue('square', 0.25, { duty: 0.3 }), 1);
  near(lfoValue('sawUp', 0.75), 0.5);
  const l = lfoTrace({ shape: 'triangle', rateHz: 1, phaseDeg: 180 }, 101);
  near(l.l[0], -1); near(l.r[0], 1);
  // ADSR
  const a = adsrTrace({ attackMs: 10, decayMs: 20, sustainMs: 30, releaseMs: 40, level01: 0.5, curve: 'linear' });
  assert.equal(a.t[a.t.length - 1], 100);
  near(a.v[a.v.length - 1], 0);
  assert.deepEqual(a.segments.map((x) => x.name), ['A', 'D', 'S', 'R']);
  // ecos: 500 ms, 50 %: 0.5, 1.0, 1.5 s com 1, 0.5, 0.25
  const e = echoTaps({ timeMs: 500, feedbackPct: 50, routing: 'mono' });
  near(e.taps[1].t, 1); near(e.taps[2].amp, 0.25);
  assert.ok(!e.infinite);
  assert.equal(echoTaps({ timeMs: 300, feedbackPct: 40, routing: 'pingpong' }).taps[1].ch, 'R');
  assert.ok(echoTaps({ timeMs: 300, feedbackPct: 100, routing: 'mono' }).infinite);
  // reverb: −60 dB ao fim do RT60 (depois do pre-delay)
  near(decayDbAt(2.1, 2, 100), -60);
  near(decayDbAt(1.1, 2, 100), -30);
  // filtros: −3 dB na frequência de corte (Butterworth), ganho do peaking no centro
  assert.equal(filterKind('Low-Pass'), 'lowpass');
  near(filterDb({ kind: 'lowpass', freq: 1000, q: Math.SQRT1_2, order: 2 }, 1000), -3.0103, 1e-3);
  near(filterDb({ kind: 'highpass', freq: 1000, q: Math.SQRT1_2, order: 2 }, 10), -80, 0.1);
  near(filterDb({ kind: 'peak', freq: 1000, q: 1, gain: 6 }, 1000), 6, 1e-6);
  near(filterDb({ kind: 'lowshelf', freq: 1000, q: 0.707, gain: 6 }, 10), 6, 0.01);
  near(filterDb({ kind: 'highshelf', freq: 1000, q: 0.707, gain: -6 }, 20000), -6, 0.05);
  // em que páginas aparece
  const has = (l) => ['Threshold', 'Ratio', 'Time', 'Feedback', 'Rate', 'Pre-Delay'].includes(l);
  assert.equal(graphKind('COMP', 'Basic', has), 'dynamics');
  assert.equal(graphKind('COMP', 'Sidechain', has), null);
  assert.equal(graphKind('DELAY', 'Time/FB', has), 'echo');
  assert.equal(graphKind('DELAY', 'EQ', has), null);
  assert.equal(graphKind('CHORUS', 'Basic', has), 'lfo');
  assert.equal(graphKind('REVERB', 'Basic', has), 'decay');
  assert.equal(graphKind('AMP', 'Basic', has), null);
});

await test('números das IRs: #1 é o valor 0 em todos os bancos (issue #3)', () => {
  for (const bank of [0, 1, 2, 3]) {
    assert.equal(irRaw(bank, 1), 0);
    assert.equal(irNumber(bank, 3), 4); // a FM9 mostra User 4 para o valor 3
    assert.equal(irNumber(bank, irRaw(bank, 195)), 195);
  }
});

await test('monitor MIDI: descrever parâmetros (PR #5)', () => {
  const defs = { families: { COMP: { params: { 0: { kind: 0x30, min: -60, max: 20, scale: 1, step: 0.1, values: [] }, 9: { kind: 0x10, min: 0, max: 1, values: ['OFF', 'ON'] } },
    variants: [{ pages: [{ name: 'Basic', controls: [{ label: 'Threshold', param: 0 }, { label: 'Auto', param: 9 }] }] }] } } };
  const ctx = { defs, familyKey, blockInfo };
  assert.equal(describeEdit({ type: 'edit', block: 46, param: 0, value: 0.5 }, 'out', ctx), '-> Compressor 1 · Threshold = -20.0');
  assert.equal(describeEdit({ type: 'edit', block: 46, param: 9, value: 1 }, 'in', ctx), '<- Compressor 1 · Auto = ON');
  assert.equal(describeEdit({ type: 'edit', block: 46, param: 0, text: '-12.0 dB' }, 'in', ctx), '<- Compressor 1 · Threshold = -12.0 dB');
  assert.equal(describeEdit({ type: 'edit', block: 46, param: 77, value: 0 }, 'in', ctx), null);
  assert.equal(describeEdit({ type: 'tempo' }, 'in', ctx), null);
});

console.log(`\n${passed} testes passaram`);
