// Preset-Zustände: preset -> scenes -> blocks -> channels -> parameters.
// Parameterwerte sind skalierte Anzeigewerte (bzw. Enum-Texte), keine SysEx-Rohwerte.
import { blockInfo } from './protocol.js';

const VERSION = 1;
const DEVICE = 'FM9';
const FAMILY = {
  amp: 'DISTORT',
  drive: 'FUZZ',
  cab: 'CABINET',
  comp: 'COMP',
  geq: 'GEQ',
  peq: 'PEQ',
  reverb: 'REVERB',
  delay: 'DELAY',
  multitap: 'MULTITAP',
  chorus: 'CHORUS',
  flanger: 'FLANGER',
  rotary: 'ROTARY',
  phaser: 'PHASER',
  wah: 'WAH',
  formant: 'FORMANT',
  volume: 'VOLUME',
  tremolo: 'TREMOLO',
  pitch: 'PITCH',
  filter: 'FILTER',
  enhancer: 'ENHANCER',
  mixer: 'MIXER',
  synth: 'SYNTH',
  vocoder: 'VOCODER',
  megatap: 'MEGATAP',
  crossover: 'CROSSOVER',
  gate: 'GATE',
  ringmod: 'RINGMOD',
  multicomp: 'MULTICOMP',
  tentap: 'TENTAP',
  resonator: 'RESONATOR',
  plex: 'PLEX',
  fbreturn: 'FDBKRET',
  multiplexer: 'MULTIPLEXER',
  irplayer: 'IRPLAYER',
  looper: 'LOOPER',
};
const UNIT_LABELS = {
  0: '',
  1: 'dB',
  2: 'Hz',
  3: 'BPM',
  4: 'ms',
  5: '%',
  6: '°',
  7: 'st',
  8: 'µs',
  10: '°',
};

function familyFor(id, defs) {
  const info = blockInfo(Number(id));
  if (!defs?.families) return null;
  const key =
    info.category === 'modifier'
      ? 'MODIFIER'
      : info.key === 'GLOBAL'
        ? 'GLOBAL'
        : info.key === 'CONTROL'
          ? 'CONTROLLERS'
          : info.category === 'io'
            ? info.key.startsWith('OUTPUT')
              ? 'OUTPUT'
              : 'INPUT'
            : FAMILY[info.category];
  return key ? defs.families[key] || null : null;
}

function paramDef(blockId, paramId, defs) {
  return familyFor(blockId, defs)?.params?.[String(paramId)] || null;
}

function defaultBlockName(id) {
  const name = blockInfo(Number(id))?.name;
  return name && name !== `Block #${id}` ? name : String(id);
}

function unitLabel(def) {
  return typeof def?.unit === 'string'
    ? def.unit
    : (UNIT_LABELS[def?.unit] ??
        (def?.unit === undefined ? '' : `unit:${def.unit}`));
}

function displayRange(def) {
  const scale = Number(def.scale) || 1;
  return [Number(def.min) * scale, Number(def.max) * scale].sort(
    (a, b) => a - b,
  );
}

function cleanPreset(preset) {
  const p = typeof preset === 'number' ? { number: preset } : preset || {};
  const number = Number(p.number);
  if (!Number.isInteger(number) || number < 0 || number > 511)
    throw new Error('Presetnummer muss zwischen 0 und 511 liegen.');
  return { number, name: typeof p.name === 'string' ? p.name : '' };
}

function sceneNum(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 8)
    throw new Error('Szenen-ID muss zwischen 1 und 8 liegen.');
  return n;
}

function channelName(value) {
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 3
  )
    return 'ABCD'[value];
  if (typeof value === 'string' && /^[A-D]$/.test(value)) return value;
  throw new Error('Blockkanal muss A, B, C oder D sein.');
}

function activeScene(state) {
  if (state.sceneIndex !== undefined && state.sceneIndex !== null)
    return sceneNum(Number(state.sceneIndex) + 1);
  if (state.scene !== undefined && state.scene !== null)
    return sceneNum(state.scene);
  return 1;
}

function paramEntries(raw) {
  if (Array.isArray(raw))
    return raw
      .filter((p) => p && typeof p === 'object')
      .map((p) => [String(p.id ?? ''), p])
      .filter(([id]) => id !== '');
  if (raw && typeof raw === 'object') return Object.entries(raw);
  return [];
}

function normalizeParams(raw) {
  const params = [];
  for (const [pid, p] of paramEntries(raw))
    if (
      p &&
      typeof p === 'object' &&
      ['string', 'number'].includes(typeof p.value)
    )
      params.push({
        id: String(p.id ?? pid),
        name: String(p.name ?? `Param ${pid}`),
        unit: p.unit ?? '',
        value: p.value,
      });
  return params;
}

function normalizeState(state) {
  if (!state || typeof state !== 'object')
    throw new Error('Ungültiger Preset-Zustand.');
  const preset = cleanPreset(state.preset);
  const scenes = {};
  if (state.scenes && typeof state.scenes === 'object') {
    for (const [s, sceneValue] of Object.entries(state.scenes)) {
      const sn = sceneNum(s);
      if (!sceneValue || typeof sceneValue !== 'object')
        throw new Error(`Ungültige Szene ${s}.`);
      const blocks = {};
      const sourceBlocks = sceneValue.blocks || {};
      for (const [bid, b] of Object.entries(sourceBlocks)) {
        if (!b || typeof b !== 'object') continue;
        const chans = b.channels || {};
        const channels = {};
        for (const [ch, channelValue] of Object.entries(chans)) {
          const cn = channelName(ch);
          if (channelValue?.registers && typeof channelValue.registers === 'object') {
            const registers = {};
            for (const [rid, register] of Object.entries(channelValue.registers)) {
              if (!register || typeof register !== 'object') continue;
              const id = String(register.id ?? rid);
              registers[id] = { id, name: String(register.name ?? id), params: normalizeParams(register.params) };
            }
            channels[cn] = { registers };
          } else channels[cn] = { params: normalizeParams(channelValue?.params) };
        }
        if (Object.keys(channels).length)
          blocks[String(bid)] = {
            name: String(b.name ?? defaultBlockName(bid)),
            channels,
          };
      }
      scenes[String(sn)] = {
        name: String(sceneValue.name ?? `Scene ${sn}`),
        blocks,
      };
    }
  } else {
    const sn = activeScene(state);
    const blocks = {};
    const source = state.blocks || {};
    for (const [bid, b] of Object.entries(source)) {
      if (!b || typeof b !== 'object') continue;
      const ch = channelName(b.channel ?? state.channels?.[bid] ?? 0);
      const raw = b.params || b;
      const params = normalizeParams(raw);
      if (params.length)
        blocks[String(bid)] = {
          name: String(b.name ?? defaultBlockName(bid)),
          channels: { [ch]: { params } },
        };
    }
    scenes[String(sn)] = { name: `Scene ${sn}`, blocks };
  }
  return { version: VERSION, device: DEVICE, preset, scenes };
}

export function exportJSON(state) {
  return `${JSON.stringify(normalizeState(state), null, 2)}\n`;
}

function validateDoc(doc, defs) {
  if (!defs?.families || typeof defs.families !== 'object')
    throw new Error(
      'Parameterdefinitionen erforderlich (z. B. editor.defs), um IDs zu validieren.',
    );
  if (!doc || typeof doc !== 'object' || Array.isArray(doc))
    throw new Error('Ungültige Zustandsdatei.');
  if (doc.version !== VERSION)
    throw new Error(`Nicht unterstützte Version: ${doc.version}.`);
  if (doc.device !== DEVICE)
    throw new Error(`Falsches Gerät: ${doc.device}. Erwartet wird ${DEVICE}.`);
  const preset = cleanPreset(doc.preset);
  const scenes = {};
  const unknown = [];
  const addParams = (bid, raw, tag) => {
    const accepted = [];
    for (const [key, p] of paramEntries(raw)) {
      const pid = String(p?.id ?? key);
      const def = paramDef(bid, pid, defs);
      if (
        !/^\d+$/.test(pid) ||
        !p ||
        typeof p !== 'object' ||
        !['string', 'number'].includes(typeof p.value) ||
        !def
      ) {
        unknown.push(`${tag}:${pid}`);
        continue;
      }
      let value = p.value;
      if (Array.isArray(def.values) && def.values.length) {
        const idx =
          typeof value === 'string'
            ? def.values.indexOf(value)
            : Math.round(
                Math.max(
                  Number(def.min),
                  Math.min(Number(def.max), Number(value)),
                ) - Number(def.min || 0),
              );
        if (idx < 0 || idx >= def.values.length || !Number.isFinite(idx)) {
          unknown.push(`${tag}:${pid} (unbekannter Auswahlwert)`);
          continue;
        }
        value = def.values[idx];
      } else if (typeof value !== 'number' || !Number.isFinite(value)) {
        unknown.push(`${tag}:${pid} (kein numerischer Wert)`);
        continue;
      } else {
        const [min, max] = displayRange(def);
        value = Math.max(min, Math.min(max, value));
      }
      accepted.push({
        id: pid,
        name: String(p.name ?? def.name ?? `Param ${pid}`),
        unit: p.unit ?? unitLabel(def),
        value,
      });
    }
    return accepted;
  };
  const legacy = !doc.scenes;
  if (legacy) {
    const rawScene = doc.preset?.scene ?? doc.scene ?? 1;
    const sn = sceneNum(rawScene);
    const blocks = {};
    if (
      !doc.blocks ||
      typeof doc.blocks !== 'object' ||
      Array.isArray(doc.blocks)
    )
      throw new Error('Ungültiger blocks-Abschnitt.');
    for (const [bid, raw] of Object.entries(doc.blocks)) {
      if (
        !/^\d+$/.test(bid) ||
        !raw ||
        typeof raw !== 'object' ||
        Array.isArray(raw)
      ) {
        unknown.push(`Block ${bid}`);
        continue;
      }
      const ch = raw.channel == null ? 'A' : channelName(raw.channel);
      const params =
        raw.params ??
        Object.fromEntries(
          Object.entries(raw).filter(([k]) => !['channel', 'name'].includes(k)),
        );
      const accepted = addParams(bid, params, `${sn}/${bid}/${ch}`);
      if (accepted.length)
        blocks[bid] = {
          name: String(raw.name ?? defaultBlockName(bid)),
          channels: { [ch]: { params: accepted } },
        };
    }
    scenes[String(sn)] = { name: `Scene ${sn}`, blocks };
  } else {
    if (
      !doc.scenes ||
      typeof doc.scenes !== 'object' ||
      Array.isArray(doc.scenes)
    )
      throw new Error('Ungültiger scenes-Abschnitt.');
    for (const [s, sc] of Object.entries(doc.scenes)) {
      const sn = sceneNum(s);
      if (
        !sc ||
        typeof sc !== 'object' ||
        !sc.blocks ||
        typeof sc.blocks !== 'object' ||
        Array.isArray(sc.blocks)
      )
        throw new Error(`Ungültiger blocks-Abschnitt in Szene ${sn}.`);
      const blocks = {};
      for (const [bid, b] of Object.entries(sc.blocks)) {
        if (
          !/^\d+$/.test(bid) ||
          !b ||
          typeof b !== 'object' ||
          Array.isArray(b) ||
          !b.channels ||
          typeof b.channels !== 'object' ||
          Array.isArray(b.channels)
        ) {
          unknown.push(`Block ${sn}/${bid}`);
          continue;
        }
        const channels = {};
        for (const [ch, channel] of Object.entries(b.channels)) {
          let cn;
          try {
            cn = channelName(ch);
          } catch {
            unknown.push(`Kanal ${sn}/${bid}/${ch}`);
            continue;
          }
          if (
            !channel ||
            typeof channel !== 'object' ||
            Array.isArray(channel)
          ) {
            unknown.push(`Kanal ${sn}/${bid}/${ch}`);
            continue;
          }
          if (channel.registers && typeof channel.registers === 'object' && !Array.isArray(channel.registers)) {
            const registers = {};
            for (const [rid, register] of Object.entries(channel.registers)) {
              if (!register || typeof register !== 'object' || Array.isArray(register)) continue;
              const id = String(register.id ?? rid);
              const accepted = addParams(bid, register.params, `${sn}/${bid}/${cn}/${id}`);
              if (accepted.length) registers[id] = { id, name: String(register.name ?? id), params: accepted };
            }
            if (Object.keys(registers).length) channels[cn] = { registers };
          } else {
            // Legacy channels contained parameters directly; retain import support.
            const accepted = addParams(bid, channel.params, `${sn}/${bid}/${cn}`);
            if (accepted.length) channels[cn] = { params: accepted };
          }
        }
        if (Object.keys(channels).length)
          blocks[bid] = {
            name: String(b.name ?? defaultBlockName(bid)),
            channels,
          };
      }
      scenes[String(sn)] = { name: String(sc.name ?? `Scene ${sn}`), blocks };
    }
  }
  return { state: { preset, scenes }, unknown };
}

export function importJSON(text, defs) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new Error(`JSON kann nicht gelesen werden: ${e.message}`);
  }
  return validateDoc(doc, defs);
}

// YAML 1.2-Subset: verschachtelte Mappings, JSON-quotierte Schlüssel/Strings und Skalare.

function yamlScalar(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (v === null) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  throw new Error(
    'YAML unterstützt in diesem Zustandsformat nur skalare Werte.',
  );
}

function serializeYamlValue(value, depth) {
  const pad = '  '.repeat(depth);
  if (Array.isArray(value)) {
    if (!value.length) return `${pad}[]`;
    return value
      .map((item) => {
        const fields = Object.entries(item || {});
        if (!fields.length) return `${pad}- {}`;
        return fields
          .map(
            ([k, v], i) =>
              `${pad}${i === 0 ? '- ' : '  '}${JSON.stringify(k)}: ${v && typeof v === 'object' ? yamlScalar(JSON.stringify(v)) : yamlScalar(v)}`,
          )
          .join('\n');
      })
      .join('\n');
  }
  if (value && typeof value === 'object') {
    if (!Object.keys(value).length) return `${pad}{}`;
    return serializeYamlMap(value, depth);
  }
  return yamlScalar(value);
}

function serializeYamlMap(obj, depth = 0) {
  const pad = '  '.repeat(depth),
    lines = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if (!Object.keys(v).length) lines.push(`${pad}${JSON.stringify(k)}: {}`);
      else
        lines.push(
          `${pad}${JSON.stringify(k)}:\n${serializeYamlMap(v, depth + 1)}`,
        );
    } else if (Array.isArray(v)) {
      if (!v.length) lines.push(`${pad}${JSON.stringify(k)}: []`);
      else
        lines.push(
          `${pad}${JSON.stringify(k)}:\n${serializeYamlValue(v, depth + 1)}`,
        );
    } else lines.push(`${pad}${JSON.stringify(k)}: ${yamlScalar(v)}`);
  }
  return lines.join('\n');
}

export function exportYaml(state) {
  return `${serializeYamlMap(normalizeState(state))}\n`;
}

function stripYamlComment(line) {
  let quote = null,
    escaped = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote === '"') {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quote = null;
    } else if (quote === "'") {
      if (c === "'" && line[i + 1] === "'") i++;
      else if (c === "'") quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1])))
      return line.slice(0, i).trimEnd();
  }
  return line.trimEnd();
}

function yamlValue(raw) {
  const value = raw.trim();
  if (!value) return undefined;
  if (value === '{}' || value === '[]') return value === '{}' ? {} : [];
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value);
    } catch (e) {
      throw new Error(`Ungültiger YAML-String: ${e.message}`);
    }
  }
  if (value.startsWith("'")) {
    if (!value.endsWith("'"))
      throw new Error('Nicht abgeschlossener YAML-String.');
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (/^(?:null|Null|NULL|~)$/.test(value)) return null;
  if (/^(?:true|True|TRUE)$/.test(value)) return true;
  if (/^(?:false|False|FALSE)$/.test(value)) return false;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error('Ungültige YAML-Zahl.');
    return n;
  }
  return value;
}

function yamlKeyValue(text) {
  let quote = null,
    escaped = false,
    colon = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote === '"') {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quote = null;
    } else if (quote === "'") {
      if (c === "'" && text[i + 1] === "'") i++;
      else if (c === "'") quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ':') {
      colon = i;
      break;
    }
  }
  if (colon < 0) throw new Error(`Ungültige YAML-Zeile: ${text}`);
  const rawKey = text.slice(0, colon).trim();
  let key;
  if (rawKey.startsWith('"')) key = JSON.parse(rawKey);
  else if (rawKey.startsWith("'"))
    key = rawKey.slice(1, -1).replace(/''/g, "'");
  else key = rawKey;
  if (!String(key)) throw new Error('Leerer YAML-Schlüssel.');
  return [String(key), text.slice(colon + 1).trim()];
}

function parseYaml(text) {
  const lines = String(text)
    .replace(/^---\s*(?:\r?\n)?/, '')
    .split(/\r?\n/)
    .map((raw, index) => {
      const noComment = stripYamlComment(raw);
      if (!noComment.trim()) return null;
      const indent = noComment.length - noComment.trimStart().length;
      if (indent % 2)
        throw new Error(
          `YAML-Einrückung in Zeile ${index + 1} muss in Zweierschritten erfolgen.`,
        );
      return { indent, text: noComment.trim(), line: index + 1 };
    })
    .filter(Boolean);
  if (!lines.length) throw new Error('Leeres YAML-Dokument.');
  let cursor = 0;
  function mapping(indent) {
    const result = {};
    while (
      cursor < lines.length &&
      lines[cursor].indent === indent &&
      !lines[cursor].text.startsWith('- ')
    ) {
      const row = lines[cursor++];
      const [key, raw] = yamlKeyValue(row.text);
      if (Object.prototype.hasOwnProperty.call(result, key))
        throw new Error(`Doppelter YAML-Schlüssel: ${key}`);
      if (raw) result[key] = yamlValue(raw);
      else if (cursor < lines.length && lines[cursor].indent > indent) {
        if (lines[cursor].indent !== indent + 2)
          throw new Error(
            `Ungültige Einrückung in Zeile ${lines[cursor].line}.`,
          );
        result[key] = lines[cursor].text.startsWith('- ')
          ? sequence(indent + 2)
          : mapping(indent + 2);
      } else result[key] = null;
    }
    return result;
  }
  function sequence(indent) {
    const out = [];
    while (
      cursor < lines.length &&
      lines[cursor].indent === indent &&
      lines[cursor].text.startsWith('- ')
    ) {
      const row = lines[cursor++],
        rest = row.text.slice(2).trim();
      if (!rest) {
        out.push(
          cursor < lines.length && lines[cursor].indent > indent
            ? mapping(indent + 2)
            : null,
        );
        continue;
      }
      if (rest === '{}') {
        out.push({});
        continue;
      }
      const [key, raw] = yamlKeyValue(rest),
        item = {};
      item[key] = raw ? yamlValue(raw) : null;
      if (cursor < lines.length && lines[cursor].indent > indent) {
        if (lines[cursor].indent !== indent + 2)
          throw new Error(
            `Ungültige Einrückung in Zeile ${lines[cursor].line}.`,
          );
        const tail = mapping(indent + 2);
        Object.assign(item, tail);
      }
      out.push(item);
    }
    return out;
  }
  if (lines[0].indent !== 0)
    throw new Error('YAML muss am Dokumentanfang beginnen.');
  const result = mapping(0);
  if (cursor !== lines.length)
    throw new Error(
      `Unerwartete YAML-Einrückung in Zeile ${lines[cursor].line}.`,
    );
  return result;
}

export function importYaml(text, defs) {
  let doc;
  try {
    doc = parseYaml(text);
  } catch (e) {
    throw new Error(`YAML kann nicht gelesen werden: ${e.message}`);
  }
  return validateDoc(doc, defs);
}

const xmlEscape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
      })[c],
  );

const xmlUnescape = (s) =>
  s.replace(
    /&(?:amp|lt|gt|quot|apos);/g,
    (e) =>
      ({
        '&amp;': '&',
        '&lt;': '<',
        '&gt;': '>',
        '&quot;': '"',
        '&apos;': "'",
      })[e],
  );

function xmlAttr(tag, name, required = true) {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  if (!m && required) throw new Error(`XML-Attribut ${name} fehlt.`);
  return m ? xmlUnescape(m[1]) : undefined;
}

function xmlParamLines(params, indent) {
  const out = [];
  for (const [pid, p] of paramEntries(params)) {
    out.push(
      `${indent}<param id="${xmlEscape(p.id ?? pid)}" name="${xmlEscape(p.name)}" unit="${xmlEscape(p.unit)}" value="${xmlEscape(p.value)}"/>`,
    );
  }
  return out;
}

export function exportXML(state) {
  const doc = normalizeState(state),
    out = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<fm9-state version="${VERSION}" device="${DEVICE}">`,
      `  <preset number="${doc.preset.number}" name="${xmlEscape(doc.preset.name)}"/>`,
      '  <scenes>',
    ];
  for (const [sn, sc] of Object.entries(doc.scenes)) {
    out.push(
      `    <scene id="${sn}" name="${xmlEscape(sc.name)}">`,
      '      <blocks>',
    );
    for (const [bid, b] of Object.entries(sc.blocks)) {
      out.push(
        `        <block id="${xmlEscape(bid)}" name="${xmlEscape(b.name)}">`,
      );
      for (const [ch, c] of Object.entries(b.channels)) {
        out.push(`          <channel id="${ch}">`);
        if (c.registers) {
          for (const [rid, register] of Object.entries(c.registers)) {
            out.push(`            <register id="${xmlEscape(register.id ?? rid)}" name="${xmlEscape(register.name)}">`);
            out.push(...xmlParamLines(register.params, '              '));
            out.push('            </register>');
          }
        } else out.push(...xmlParamLines(c.params, '            '));
        out.push('          </channel>');
      }
      out.push('        </block>');
    }
    out.push('      </blocks>', '    </scene>');
  }
  out.push('  </scenes>', '</fm9-state>', '');
  return out.join('\n');
}

export function importXML(text, defs) {
  const src = String(text),
    root = /<fm9-state\b([^>]*)>/.exec(src);
  if (!root) throw new Error('Ungültiges XML-Format.');
  const version = Number(xmlAttr(root[1], 'version')),
    device = xmlAttr(root[1], 'device'),
    pm = /<preset\b([^>]*)\/?\s*>/.exec(src);
  if (!pm) throw new Error('XML-Preset fehlt.');
  const pa = pm[1],
    preset = {
      number: Number(xmlAttr(pa, 'number')),
      name: xmlAttr(pa, 'name', false) || '',
    };
  const scenes = {};
  const sceneMatches = [
    ...src.matchAll(/<scene\b([^>]*)>([\s\S]*?)<\/scene>/g),
  ];
  if (sceneMatches.length) {
    for (const sm of sceneMatches) {
      const sn = xmlAttr(sm[1], 'id'),
        sceneName = xmlAttr(sm[1], 'name', false),
        blocks = {};
      for (const bm of sm[2].matchAll(/<block\b([^>]*)>([\s\S]*?)<\/block>/g)) {
        const bid = xmlAttr(bm[1], 'id'),
          channels = {};
        for (const cm of bm[2].matchAll(
          /<channel\b([^>]*)>([\s\S]*?)<\/channel>/g,
        )) {
          const ch = xmlAttr(cm[1], 'id'),
            params = [];
          for (const m of cm[2].matchAll(
            /<param\b([^>]*?)(?:\/>|>([\s\S]*?)<\/param>)/g,
          )) {
            const a = m[1],
              id = xmlAttr(a, 'id'),
              type = xmlAttr(a, 'type', false),
              attrValue = xmlAttr(a, 'value', false),
              raw = xmlUnescape(attrValue ?? m[2] ?? '');
            params.push({
              id,
              name: xmlAttr(a, 'name', false) || `Param ${id}`,
              unit: xmlAttr(a, 'unit', false) || '',
              value:
                type === 'number' ||
                (type === undefined &&
                  /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw))
                  ? Number(raw)
                  : raw,
            });
          }
          const registers = {};
          for (const rm of cm[2].matchAll(/<register\b([^>]*)>([\s\S]*?)<\/register>/g)) {
            const rid = xmlAttr(rm[1], 'id'), rname = xmlAttr(rm[1], 'name', false) || rid;
            const rparams = [];
            for (const m of rm[2].matchAll(/<param\b([^>]*?)(?:\/>|>([\s\S]*?)<\/param>)/g)) {
              const a = m[1], id = xmlAttr(a, 'id'), type = xmlAttr(a, 'type', false), raw = xmlUnescape(xmlAttr(a, 'value', false) ?? m[2] ?? '');
              rparams.push({ id, name: xmlAttr(a, 'name', false) || `Param ${id}`, unit: xmlAttr(a, 'unit', false) || '', value: type === 'number' || (type === undefined && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) ? Number(raw) : raw });
            }
            registers[rid] = { id: rid, name: rname, params: rparams };
          }
          channels[ch] = Object.keys(registers).length ? { registers } : { params };
        }
        blocks[bid] = {
          name: xmlAttr(bm[1], 'name', false) || defaultBlockName(bid),
          channels,
        };
      }
      scenes[sn] = { name: sceneName || `Scene ${sn}`, blocks };
    }
    return validateDoc({ version, device, preset, scenes }, defs);
  }
  // Altformat: scene/channel attributes.
  if (/<blocks\b/.test(src)) {
    const blocks = {};
    const legacyScene = xmlAttr(pa, 'scene', false);
    for (const bm of src.matchAll(/<block\b([^>]*)>([\s\S]*?)<\/block>/g)) {
      const bid = xmlAttr(bm[1], 'id'),
        obj = {},
        ch = xmlAttr(bm[1], 'channel', false);
      if (ch !== undefined) obj.channel = ch;
      for (const m of bm[2].matchAll(
        /<param\b([^>]*?)(?:\/>|>([\s\S]*?)<\/param>)/g,
      )) {
        const a = m[1],
          type = xmlAttr(a, 'type', false),
          attrValue = xmlAttr(a, 'value', false),
          raw = xmlUnescape(attrValue ?? m[2] ?? ''),
          id = xmlAttr(a, 'id');
        obj[id] = {
          id,
          name: xmlAttr(a, 'name', false),
          unit: xmlAttr(a, 'unit', false),
          value:
            type === 'number' ||
            (type === undefined &&
              /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw))
              ? Number(raw)
              : raw,
        };
      }
      blocks[bid] = obj;
    }
    return validateDoc(
      {
        version,
        device,
        preset: {
          ...preset,
          ...(legacyScene ? { scene: Number(legacyScene) } : {}),
        },
        blocks,
      },
      defs,
    );
  }
  return validateDoc({ version, device, preset, scenes }, defs);
}

function markdownEscape(v) {
  return String(v ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/[\r\n]+/g, ' ');
}

function blockLabel(bid, defs) {
  const info = blockInfo(Number(bid)),
    f = familyFor(bid, defs);
  return (
    info.name || info.label || f?.name || f?.label || info.key || `Block ${bid}`
  );
}

function parameterLabel(bid, pid, p, defs) {
  const f = familyFor(bid, defs);
  for (const v of f?.variants || [])
    for (const page of v.pages || []) {
      const c = (page.controls || []).find((x) => x.param === Number(pid));
      if (c?.label) return c.label;
    }
  return paramDef(bid, pid, defs)?.name || p.name || `Param ${pid}`;
}

export function exportMarkdown(state, defs) {
  const doc = normalizeState(state),
    out = [
      '# FM9 Preset-Report',
      '',
      '- **Gerät:** FM9',
      `- **Preset:** ${doc.preset.number}${doc.preset.name ? ` — ${markdownEscape(doc.preset.name)}` : ''}`,
      `- **Datum:** ${new Date().toISOString().slice(0, 10)}`,
      '',
    ];
  for (const [sn, scene] of Object.entries(doc.scenes)) {
    out.push(`## Szene ${sn} — ${markdownEscape(scene.name)}`, '');
    for (const [bid, block] of Object.entries(scene.blocks)) {
      out.push(
        `### ${markdownEscape(block.name || blockLabel(bid, defs))} (ID ${markdownEscape(bid)})`,
        '',
      );
      for (const [ch, c] of Object.entries(block.channels)) {
        out.push(`#### Kanal ${ch}`, '');
        const registerRows = c.registers
          ? Object.entries(c.registers).map(([rid, r]) => [rid, r.name, r.params])
          : [['other', 'Other', c.params]];
        for (const [rid, rname, params] of registerRows) {
          out.push(`##### Register ${markdownEscape(rid)} — ${markdownEscape(rname)}`, '', '| ID | Parameter | Wert | Einheit |', '|---:|---|---:|---|');
          for (const [pid, p] of Object.entries(params || {}))
            out.push(`| ${markdownEscape(p.id ?? pid)} | ${markdownEscape(p.name || parameterLabel(bid, pid, p, defs))} | ${markdownEscape(p.value)} | ${markdownEscape(p.unit)} |`);
          out.push('');
        }
      }
    }
  }
  return `${out.join('\n').trimEnd()}\n`;
}

function mdUnescape(v) {
  return String(v)
    .replace(/\\([\\|])/g, '$1')
    .trim();
}

export function importMarkdown(text, defs) {
  const src = String(text),
    pl = /^- \*\*Preset:\*\* (\d+)(?: — (.*))?\s*$/m.exec(src);
  if (!pl) throw new Error('Markdown-Preset fehlt.');
  // Legacy report headings encoded scene/channel inline with each block.
  if (/^## .* \(ID \d+\)(?: — Channel [A-D])?\s*$/m.test(src)) {
    const sceneLine = /^- \*\*Szene:\*\* (\d+)\s*$/m.exec(src),
      sn = sceneLine ? sceneNum(sceneLine[1]) : 1,
      blocks = {};
    const oldHeads = [
      ...src.matchAll(/^## (.*?) \(ID (\d+)\)(?: — Channel ([A-D]))?\s*$/gm),
    ];
    for (let i = 0; i < oldHeads.length; i++) {
      const [, , bid, ch] = oldHeads[i],
        start = oldHeads[i].index + oldHeads[i][0].length,
        end = oldHeads[i + 1]?.index ?? src.length,
        section = src.slice(start, end),
        params = {};
      for (const row of section.matchAll(
        /^\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|/gm,
      )) {
        const im = /\s+\(ID (\d+)\)$/.exec(row[1]);
        if (!im) continue;
        const raw = mdUnescape(row[2]),
          value = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)
            ? Number(raw)
            : raw;
        params[im[1]] = {
          name: mdUnescape(row[1].slice(0, im.index)),
          value,
          unit: mdUnescape(row[3]),
        };
      }
      blocks[bid] = { ...(ch ? { channel: ch } : {}), ...params };
    }
    const preset = { number: Number(pl[1]), name: mdUnescape(pl[2] || '') };
    return validateDoc(
      {
        version: VERSION,
        device: DEVICE,
        preset: { ...preset, scene: sn },
        blocks,
      },
      defs,
    );
  }
  const scenes = {},
    heads = [...src.matchAll(/^#{2,5} .*$/gm)];
  let currentScene = null,
    currentBlock = null,
    currentChannel = null,
    currentRegister = null;
  for (let i = 0; i < heads.length; i++) {
    const line = heads[i][0],
      level = (/^#+/.exec(line) || [''])[0].length;
    if (level === 2) {
      const m = /^## Szene (\d+)(?: — (.*))?\s*$/.exec(line);
      if (!m) continue;
      currentScene = sceneNum(m[1]);
      scenes[currentScene] ??= {
        name: mdUnescape(m[2] || `Scene ${currentScene}`),
        blocks: {},
      };
      currentBlock = null;
      currentChannel = null;
      currentRegister = null;
    } else if (level === 3) {
      const m = /^### (.*) \(ID (\d+)\)\s*$/.exec(line);
      if (!m || currentScene === null) continue;
      currentBlock = m[2];
      scenes[currentScene].blocks[currentBlock] ??= {
        name: mdUnescape(m[1]),
        channels: {},
      };
      currentChannel = null; currentRegister = null;
    } else if (level === 4) {
      const m = /^#### Kanal ([A-D])\s*$/.exec(line);
      if (!m || currentScene === null || currentBlock === null) continue;
      const channelName = m[1];
      currentChannel = channelName; currentRegister = null;
      const start = heads[i].index + line.length,
        end = heads[i + 1]?.index ?? src.length,
        section = src.slice(start, end),
        params = [];
      for (const row of section.matchAll(
        /^\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|/gm,
      )) {
        if (row[1] === 'ID' || row[1].startsWith('---')) continue;
        const pid = mdUnescape(row[1]),
          raw = mdUnescape(row[3]),
          value = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)
            ? Number(raw)
            : raw;
        params.push({
          id: pid,
          name: mdUnescape(row[2]),
          value,
          unit: mdUnescape(row[4]),
        });
      }
      if (!params.length) {
        for (const row of section.matchAll(
          /^\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|/gm,
        )) {
          const im = /\s+\(ID (\d+)\)$/.exec(row[1]);
          if (!im) continue;
          const raw = mdUnescape(row[2]),
            value = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)
              ? Number(raw)
              : raw;
          params.push({
            id: im[1],
            name: mdUnescape(row[1].slice(0, im.index)),
            value,
            unit: mdUnescape(row[3]),
          });
        }
      }
      scenes[currentScene].blocks[currentBlock].channels ??= {};
      if (!scenes[currentScene].blocks[currentBlock].channels[channelName])
        scenes[currentScene].blocks[currentBlock].channels[channelName] = { params };
    } else if (level === 5) {
      const m = /^##### Register (.*?) — (.*)\s*$/.exec(line);
      if (!m || currentScene === null || currentBlock === null || currentChannel === null) continue;
      const rid = mdUnescape(m[1]), rname = mdUnescape(m[2]);
      currentRegister = rid;
      const start = heads[i].index + line.length, end = heads[i + 1]?.index ?? src.length;
      const section = src.slice(start, end), params = [];
      for (const row of section.matchAll(/^\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|/gm)) {
        if (row[1] === 'ID' || row[1].startsWith('---')) continue;
        const pid = mdUnescape(row[1]), raw = mdUnescape(row[3]);
        params.push({ id: pid, name: mdUnescape(row[2]), value: /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw) ? Number(raw) : raw, unit: mdUnescape(row[4]) });
      }
      const channel = scenes[currentScene].blocks[currentBlock].channels[currentChannel] ??= { registers: {} };
      channel.registers ??= {};
      channel.registers[rid] = { id: rid, name: rname, params };
    }
  }
  return validateDoc(
    {
      version: VERSION,
      device: DEVICE,
      preset: { number: Number(pl[1]), name: mdUnescape(pl[2] || '') },
      scenes,
    },
    defs,
  );
}

export function downloadFile(
  text,
  filename,
  mime = 'application/octet-stream',
) {
  if (typeof document === 'undefined' || typeof URL === 'undefined')
    throw new Error('Download ist nur im Browser verfügbar.');
  const blob = new Blob([text], { type: mime }),
    a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function downloadJSON(state, filename) {
  downloadFile(
    exportJSON(state),
    filename || `fm9-preset-${cleanPreset(state?.preset).number}.json`,
    'application/json;charset=utf-8',
  );
}

export function downloadXML(state, filename) {
  downloadFile(
    exportXML(state),
    filename || `fm9-preset-${cleanPreset(state?.preset).number}.xml`,
    'application/xml;charset=utf-8',
  );
}

export function downloadYaml(state, filename) {
  downloadFile(
    exportYaml(state),
    filename || `fm9-preset-${cleanPreset(state?.preset).number}.yaml`,
    'application/yaml;charset=utf-8',
  );
}

export function downloadMarkdown(state, defs, filename) {
  downloadFile(
    exportMarkdown(state, defs),
    filename || `fm9-preset-${cleanPreset(state?.preset).number}.md`,
    'text/markdown;charset=utf-8',
  );
}
