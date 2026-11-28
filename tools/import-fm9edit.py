#!/usr/bin/env python3
"""Builds the FM9 block parameter descriptions from YOUR copy of FM9-Edit.

Reads:
  1. FM9-Edit.exe  -> parameter names and the page layout of each block
  2. effectDefinitions_*.cache (written by FM9-Edit when it connects to the FM9)
                   -> range, type and option lists of each parameter

and writes the JSON file that F9 for Linux uses to show the knobs.
None of this is shipped with the app: it is generated on your computer, from your files.

Usage:
  python3 import-fm9edit.py --exe FM9-Edit.exe --cache effectDefinitions_12_12p0.cache --out f9-params.json
  python3 import-fm9edit.py --search --out f9-params.json      (finds the files by itself)
"""
import argparse
import glob
import io
import json
import os
import re
import struct
import sys
import xml.etree.ElementTree as ET
import zipfile

# ----------------------------------------------------------------------------- PE / executável

class PE:
    def __init__(self, data):
        self.d = data
        pe = struct.unpack_from('<I', data, 0x3C)[0]
        if data[pe:pe + 4] != b'PE\0\0':
            raise ValueError('não é um executável Windows')
        nsec = struct.unpack_from('<H', data, pe + 6)[0]
        optsz = struct.unpack_from('<H', data, pe + 20)[0]
        self.base = struct.unpack_from('<Q', data, pe + 24 + 24)[0]
        self.secs = []
        so = pe + 24 + optsz
        for _ in range(nsec):
            name = data[so:so + 8].rstrip(b'\0').decode('latin1')
            vsz, va, rsz, raw = struct.unpack_from('<IIII', data, so + 8)
            self.secs.append((name, va, vsz, raw, rsz))
            so += 40

    def va2off(self, v):
        for _, va, _, raw, rsz in self.secs:
            if self.base + va <= v < self.base + va + rsz:
                return raw + (v - self.base - va)
        return None


def embedded_files(data):
    """Devolve {nome: bytes} de todos os zips embutidos no executável."""
    files = {}
    for m in re.finditer(b'PK\x05\x06', data):
        e = m.start()
        try:
            _, _, _, _, _, cd_size, cd_off, clen = struct.unpack_from('<IHHHHIIH', data, e)
            start = e - cd_size - cd_off
            if start < 0:
                continue
            z = zipfile.ZipFile(io.BytesIO(data[start:e + 22 + clen]))
            for n in z.namelist():
                if n.endswith('.xml'):
                    files[n] = z.read(n)
        except Exception:
            continue
    return files


NAME_RE = re.compile(rb'^[A-Z][A-Z0-9_]{2,60}$')


def name_tables(pe):
    """Tabelas {ponteiro para "PREFIXO_NOME", id} do editor -> {PREFIXO: {NOME: id}}."""
    d = pe.d
    out = {}
    for name, va, vsz, raw, rsz in pe.secs:
        if name not in ('.rdata', '.data'):
            continue
        for p in range(raw, raw + rsz - 16, 8):
            q, idv = struct.unpack_from('<QQ', d, p)
            if q < pe.base or idv > 8192:
                continue
            so = pe.va2off(q)
            if not so:
                continue
            e = d.find(b'\0', so, so + 64)
            if e < 0:
                continue
            s = d[so:e]
            if not NAME_RE.match(s) or b'_' not in s:
                continue
            s = s.decode()
            pre, suf = s.split('_', 1)
            out.setdefault(pre, {}).setdefault(suf, idv)
    return out

# ----------------------------------------------------------------------------- cache de definições

def parse_cache(path):
    d = open(path, 'rb').read()

    def rec(off):
        pid, kind, unit, _pad = struct.unpack_from('<HBBH', d, off)
        mn, mx, sc, st = struct.unpack_from('<ffff', d, off + 6)
        o = off + 22
        cnt = struct.unpack_from('<I', d, o)[0]
        o += 4
        if cnt > 5000:
            raise ValueError('unexpected format')
        vals = []
        for _ in range(cnt):
            n = struct.unpack_from('<I', d, o)[0]
            o += 4
            vals.append(d[o:o + n].decode('latin1').strip())
            o += n
        _flags, narr = struct.unpack_from('<HI', d, o)
        o += 6 + 4 * narr
        return {'id': pid, 'kind': kind, 'unit': unit, 'min': mn, 'max': mx, 'scale': sc, 'step': st, 'values': vals}, o

    ntypes = struct.unpack_from('<I', d, 0x2A)[0]
    off = 0x2E
    types = {}
    for _ in range(ntypes):
        tid, cnt = struct.unpack_from('<II', d, off)
        off += 8
        params = {}
        for _ in range(cnt):
            r, off = rec(off)
            params[r['id']] = r
        types[tid] = params
    return types

# ----------------------------------------------------------------------------- correspondências

# categoria do parâmetro comum -> nibble alto do "kind" nas definições do aparelho
COMMON_KIND = {'MIX': 0x70, 'LEVEL': 0x80, 'PAN': 0x90, 'BALANCE': 0x90, 'BYPASSMODE': (0xA0, 0xB0),
               'GLOBALMIX': 0xD0, 'BYPASS': 0xE0}
NOT_EFFECTS = {'ID', 'LAYOUT', 'PROMPT', 'GLOBAL', 'FC', 'PRESET', 'MOD', 'MIDIBLOCK', 'BROWSER', 'CPU',
               'MODIFIER', 'PREFS', 'TITLEBAR', 'TOOLTIP', 'CONTROLLERS', 'RTA'}


def kind_ok(param, expected):
    hi = param['kind'] & 0xF0
    return hi in expected if isinstance(expected, tuple) else hi == expected


def score(table, params):
    s = 0.0
    for suf, eid in table.items():
        p = params.get(eid - 1)
        if p is None:
            s -= 0.5
            continue
        s += 0.2
        exp = COMMON_KIND.get(suf)
        if exp is not None:
            s += 3 if kind_ok(p, exp) else -1
        if suf.endswith('TYPE') and p['values']:
            s += 1
    return s


def match_types(tables, types):
    cands = []
    for pre, tab in tables.items():
        if pre in NOT_EFFECTS or len(tab) < 4:
            continue
        for tid, params in types.items():
            cands.append((score(tab, params), pre, tid))
    cands.sort(reverse=True)
    used_p, used_t, out = set(), set(), {}
    for sc, pre, tid in cands:
        if pre in used_p or tid in used_t or sc < 3:
            continue
        out[pre] = tid
        used_p.add(pre)
        used_t.add(tid)
    return out


def device_ids(table, params):
    """NOME -> id do parâmetro no aparelho (id do editor - 1, com correções pelos tipos)."""
    m = {suf: eid - 1 for suf, eid in table.items()}
    # parâmetros comuns: procurar pelo tipo se o id não bater certo
    freed = []
    for suf, exp in COMMON_KIND.items():
        if suf not in m:
            continue
        p = params.get(m[suf])
        if p is not None and kind_ok(p, exp):
            continue
        freed.append(m[suf])
        hits = [pid for pid, q in params.items() if kind_ok(q, exp) and pid < 64]
        m[suf] = hits[0] if hits else None
    # nomes que caíram num parâmetro vazio ocupam o lugar libertado
    for suf, did in list(m.items()):
        p = params.get(did) if did is not None else None
        if p is not None and p['kind'] == 0 and p['max'] == 0 and freed:
            m[suf] = freed.pop(0)
    return m

# ----------------------------------------------------------------------------- layouts

def ver(s):
    parts = [int(x) for x in re.findall(r'\d+', s)] + [0, 0]
    return (parts[0], parts[1])


def version_ok(el, fw):
    a = el.attrib
    if 'version_lt' in a and not fw < ver(a['version_lt']):
        return False
    if 'version_lte' in a and not fw <= ver(a['version_lte']):
        return False
    if 'version_gtet' in a and not fw >= ver(a['version_gtet']):
        return False
    if 'version_gt' in a and not fw > ver(a['version_gt']):
        return False
    return True


def widget(t):
    t = t or ''
    if t == 'btnBypass':
        return 'bypass'
    if t == 'btnIgnoreScene' or t.startswith('btnSquare'):
        return 'toggle'
    if t.startswith('knob') or t.startswith('slider'):
        return 'knob'
    if t.startswith('dropdown') or t.startswith('combo'):
        return 'select'
    if t.startswith('toggle'):
        return 'toggle'
    return None


def ints(s):
    return [int(x) for x in re.findall(r'-?\d+', s or '')]


def parse_layouts(xml_files, fw):
    """Devolve {nome do EditorControls: [variantes]}; o layout do Amp mais recente substitui o do ficheiro geral."""
    layouts = {}
    order = sorted(xml_files, key=lambda n: (n != '__block_layout.xml', n))  # geral primeiro, amp depois
    for fname in order:
        if not (fname == '__block_layout.xml' or fname.startswith('__amp_layout')):
            continue
        root = ET.fromstring(xml_files[fname])
        for ec in root.iter('EditorControls'):
            name = ec.get('name')
            variants = []
            for var in ec.iter('EffectVariant'):
                if not version_ok(var, fw):
                    continue
                pages = []
                for pg in var.iter('Page'):
                    if not version_ok(pg, fw):
                        continue
                    page = {'name': (pg.get('name') or '').replace('\n', ' '), 'controls': []}
                    if pg.get('parameterName') and pg.get('value') is not None:
                        page['when'] = {'param': pg.get('parameterName'), 'values': ints(pg.get('value'))}
                    for sect in ('Parameters', 'Mixer'):
                        for s in pg.findall(sect):
                            for c in s.iter('EditorControl'):
                                w = widget(c.get('type'))
                                pn = c.get('parameterName')
                                if not w or not pn or not version_ok(c, fw) or c.get('bit') is not None:
                                    continue
                                ctl = {'label': (c.get('name') or '').replace('\n', ' ').strip(), 'name': pn, 'widget': w,
                                       'mixer': sect == 'Mixer'}
                                if c.get('controllingParamName'):
                                    ctl['if'] = {'param': c.get('controllingParamName'),
                                                 'contains': c.get('controllingParamStrValue', '')}
                                page['controls'].append(ctl)
                    if page['controls']:
                        pages.append(page)
                if pages:
                    variants.append({'name': var.get('name') or '', 'types': ints(var.get('value')) if var.get('value') else None,
                                     'pages': pages})
            if variants:
                if fname.startswith('__amp_layout') and name in layouts and fname < '__amp_layout_v':
                    continue
                layouts[name] = variants
    return layouts

# ----------------------------------------------------------------------------- principal

def build(exe_path, cache_path):
    data = open(exe_path, 'rb').read()
    pe = PE(data)
    xmls = embedded_files(data)
    if '__block_layout.xml' not in xmls:
        raise SystemExit('Could not find the page layouts inside FM9-Edit.exe. Is it really FM9-Edit?')
    tables = name_tables(pe)
    types = parse_cache(cache_path)
    m = re.search(r'(\d+)p(\d+)\.cache$', cache_path)
    fw = (int(m.group(1)), int(m.group(2))) if m else (99, 0)
    layouts = parse_layouts(xmls, fw)
    fam_type = match_types(tables, types)

    families = {}
    for pre, tid in fam_type.items():
        params = types[tid]
        ids = device_ids(tables[pre], params)
        # layout cujo nome tem mais parâmetros deste prefixo
        best, best_n = None, 0
        for lname, variants in layouts.items():
            n = sum(1 for v in variants for pg in v['pages'] for c in pg['controls'] if c['name'].startswith(pre + '_'))
            if n > best_n:
                best, best_n = lname, n
        type_param = next((ids[k] for k in ('TYPE', 'MODEL', 'BASETYPE', 'MODE', 'TYPE1') if ids.get(k) is not None), None)

        def resolve(pname):
            if not pname.startswith(pre + '_'):
                return None
            return ids.get(pname[len(pre) + 1:])

        variants = []
        for v in layouts.get(best, []):
            pages = []
            for pg in v['pages']:
                ctrls = []
                for c in pg['controls']:
                    pid = resolve(c['name'])
                    if pid is None or pid not in params:
                        continue
                    cc = {'label': c['label'] or c['name'].split('_', 1)[1].title(), 'param': pid, 'widget': c['widget'], 'mixer': c['mixer']}
                    if 'if' in c:
                        ip = resolve(c['if']['param'])
                        if ip is not None:
                            cc['if'] = {'param': ip, 'contains': c['if']['contains']}
                    ctrls.append(cc)
                if not ctrls:
                    continue
                page = {'name': pg['name'], 'controls': ctrls}
                if 'when' in pg:
                    wp = resolve(pg['when']['param'])
                    if wp is not None:
                        page['when'] = {'param': wp, 'values': pg['when']['values']}
                pages.append(page)
            if pages:
                variants.append({'name': v['name'], 'types': v['types'], 'pages': pages})
        families[pre] = {
            'defType': tid,
            'layout': best,
            'typeParam': type_param,
            'params': {str(k): {kk: vv for kk, vv in p.items() if kk != 'id'} for k, p in params.items()},
            'variants': variants,
        }
    return {'format': 1, 'firmware': f'{fw[0]}.{fw[1]:02d}', 'families': families}


def procurar():
    home = os.path.expanduser('~')
    pats = [
        f'{home}/.var/app/com.usebottles.bottles/data/bottles/bottles/*/drive_c',
        f'{home}/.wine*/drive_c',
        f'{home}/.local/share/bottles/bottles/*/drive_c',
    ]
    exes, caches = [], []
    for p in pats:
        for root in glob.glob(p):
            exes += glob.glob(f'{root}/Program Files*/Fractal Audio/FM9-Edit/FM9-Edit.exe')
            caches += glob.glob(f'{root}/users/*/AppData/Roaming/Fractal Audio/FM9-Edit/effectDefinitions_*.cache')
    exes.sort(key=os.path.getmtime, reverse=True)
    caches.sort(key=os.path.getmtime, reverse=True)
    return (exes[0] if exes else None), (caches[0] if caches else None)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--exe', help='path to FM9-Edit.exe')
    ap.add_argument('--cache', help='path to effectDefinitions_*.cache')
    ap.add_argument('--search', '--procurar', dest='search', action='store_true', help='look for FM9-Edit in Wine and Bottles')
    ap.add_argument('--out', '--saida', dest='out', default='f9-params.json', help='output file (default: f9-params.json)')
    a = ap.parse_args()
    exe, cache = a.exe, a.cache
    if a.search:
        e2, c2 = procurar()
        exe, cache = exe or e2, cache or c2
    if not exe or not cache:
        sys.exit('Could not find FM9-Edit.exe and/or the effectDefinitions_*.cache file.\n'
                 'Open FM9-Edit connected to the FM9 at least once (in Wine or Bottles) and try again,\n'
                 'or give the paths with --exe and --cache.')
    out = build(exe, cache)
    with open(a.out, 'w') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    fams = out['families']
    n_ctrl = sum(len(pg['controls']) for f in fams.values() for v in f['variants'] for pg in v['pages'])
    print(f'Imported {len(fams)} block types ({n_ctrl} controls) for firmware {out["firmware"]}.')
    print(f'File: {a.out}')


if __name__ == '__main__':
    main()
