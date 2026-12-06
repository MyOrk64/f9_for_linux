// MIDI monitor: describes parameter messages (fn 0x01) in plain text, using the block
// descriptions the editor already has (f9-params). Contributed by MyOrk64 (PR #5).
//   ctx.defs      = editor.defs
//   ctx.familyKey = familyKey() from editor.js (block -> family in the descriptions)
//   ctx.blockInfo = blockInfo() from protocol.js
// Returns null on any problem (the monitor then shows the normal line); never throws.
import { EDIT } from './protocol.js';


function decimals(step) {
  const s = Math.abs(Number(step)) || 0;
  for (let p = 0; p <= 6 && s; p++) {
    if (Math.abs(s - Number(s.toFixed(p))) <= 1e-9 * Math.max(1, s)) return p;
  }
  return 0;
}

function findLabel(fam, param) {
  for (const v of fam.variants || []) {
    for (const pg of v.pages || []) {
      const c = (pg.controls || []).find((x) => x.param === param);
      if (c) return c.label;
    }
  }
  return null;
}

export function describeEdit(msg, dir, ctx = {}) {
  //try {
    const { defs, familyKey, blockInfo } = ctx;
    if (!defs?.families || typeof blockInfo !== 'function' || typeof familyKey !== 'function') return null;
    if (msg?.type !== 'edit') return null;
    if (!Number.isFinite(msg.block) || !Number.isFinite(msg.param)) return null;

    const info = blockInfo(msg.block);
    if (!info) return null;
    const fam = defs.families[familyKey(info)];
    const def = fam?.params?.[msg.param];
    if (!def) return null; // unknown: show the normal line

    const label = findLabel(fam, msg.param) || (msg.param === fam.typeParam ? 'Type' : `Param ${msg.param}`);
    let arrow = dir === 'out' ? '--' : '--';
        
    switch (msg.command) {
        case EDIT.GET:
             arrow = arrow + 'GETR '; break;
        case EDIT.SET_RAW:
             arrow = arrow + 'SETR '; break;
        case EDIT.SET_NORM:
            arrow = arrow + 'SETN '; break;
        case 57:
            arrow = arrow + 'GETN '; break; //GET_NORM ?
        default:
            arrow = arrow + '___? ';break;
    };

    let shown;
    if (msg.text) {
      shown = msg.text; // the FM9's own text wins
    } else if (Number.isFinite(msg.value)) {
      if (def.values?.length) {
        const idx = Math.round(msg.value * (def.values.length - 1));
        shown = def.values[idx] ?? String(idx);
      } else {
        const real = (def.kind & 0xf0) === 0x40 && def.min > 0
          ? def.min * (def.max / def.min) ** msg.value
          : def.min + msg.value * (def.max - def.min);
        const factor = Number(def.scale) || 1;
        shown = (real * factor).toFixed(decimals(def.step));
      }
    } else {
      return null;
    }
    return `${arrow} ${info.name || 'Block ' + msg.block} · ${label} = ${shown}`;
//  } catch {
//    return null;
//  }
}



// Übersetzt FM9-SysEx (Parameter lesen/schreiben) in lesbaren Text.
// Verwendet blockInfo() aus protocol.js und die Familien aus f9-params.json.

//import { EDIT } from "./protocol";

const EXTRA_NAMES = {
  // "block:param": "Bezeichnung"  -> hier eigene Namen eintragen, z. B.
  // "1:55": "Global / Input 1 A/D Sensitivity",
};

const from14 = (lo, hi) => (lo & 0x7f) | ((hi & 0x7f) << 7);

// Fractal-Float: 5 Bytes à 7 Bit -> 35 Bit -> 0..1 (aus Mitschnitten abgeleitet)
export function decodeValue(b) {
  const n = b[0] | (b[1] << 7) | (b[2] << 14) | (b[3] << 21) | (b[4] * 2 ** 28);
  const exp = (n >>> 23) & 0xff;
  const frac = n & 0x7fffff;
  // 35-Bit-Wert als float32-Bits interpretieren (untere 32 Bit)
  const buf = new DataView(new ArrayBuffer(4));
  buf.setUint32(0, (n >>> 0), true);
  void exp; void frac;
  return buf.getFloat32(0, true);
}

function findParamDef(defs, blockId, param, blockInfo) {
  if (!defs) return null;
  const cat = blockInfo?.(blockId)?.category;
  const fam = Object.entries(defs.families || {}).find(([k]) => cat && k.toLowerCase().startsWith(cat.slice(0, 4)))?.[1];
  return fam?.params?.[String(param)] || null;
}

function labelFor(defs, blockId, param, blockInfo) {
  const extra = EXTRA_NAMES[`${blockId}:${param}`];
  if (extra) return extra;
  const fam = Object.values(defs?.families || {}).find((f) => (f.params || {})[String(param)] && f.name);
  void fam;
  // Beschriftung aus den Editor-Controls (variants -> pages -> controls)
  const cat = blockInfo?.(blockId)?.category;
  for (const [k, f] of Object.entries(defs?.families || {})) {
    if (cat && !k.toLowerCase().startsWith(cat.slice(0, 4))) continue;
    for (const v of f.variants || []) {
      for (const p of v.pages || []) {
        const c = (p.controls || []).find((x) => x.param === param);
        if (c) return c.label;
      }
    }
  }
  return null;
}

export function describeSysex(bytes, { defs, blockInfo } = {}) {
  if (bytes[0] !== 0xf0 || bytes.length < 20) return null;
  if (bytes[5] !== 0x01) return null; // nur Parameter-Nachrichten
  const cmd = from14(bytes[6], bytes[7]);
  if (cmd !== 0x52 - 0x52 + 0x52 && bytes[6] !== 0x52) return null;
  const blockId = from14(bytes[8], bytes[9]);
  const param = from14(bytes[10], bytes[11]);
  const raw = decodeValue(bytes.slice(12, 17));
  const info = blockInfo?.(blockId);
  const blockName = info?.name || `Block ${blockId}`;
  const label = labelFor(defs, blockId, param, blockInfo);
  const def = findParamDef(defs, blockId, param, blockInfo);

  let shown = raw.toFixed(4);
  if (def) {
    if (def.values?.length) {
      shown = def.values[Math.round(raw * (def.values.length - 1))] ?? shown;
    } else if (def.max !== def.min) {
      const v = def.min + raw * (def.max - def.min);
      shown = (v * (def.scale && def.scale !== 1 && def.scale !== 0 ? 1 : 1)).toFixed(2);
    }
  }
  const query = bytes[17] === 0 && bytes.slice(12, 17).every((x) => x === 0) ? '' : '';
  return `${blockName} · ${label || 'Param ' + param} = ${shown}${query}`;
}

