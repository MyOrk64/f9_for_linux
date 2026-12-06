// MIDI monitor: describes parameter messages (fn 0x01) in plain text, using the block
// descriptions the editor already has (f9-params). Contributed by MyOrk64 (PR #5).
//   ctx.defs      = editor.defs
//   ctx.familyKey = familyKey() from editor.js (block -> family in the descriptions)
//   ctx.blockInfo = blockInfo() from protocol.js
// Returns null on any problem (the monitor then shows the normal line); never throws.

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
  try {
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
    const arrow = dir === 'out' ? '->' : '<-';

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
  } catch {
    return null;
  }
}
