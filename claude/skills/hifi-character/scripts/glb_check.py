"""glb_check - report and gate what an exported character GLB really contains (system Python, no Blender).

    python glb_check.py char.glb                        # report only
    python glb_check.py char.glb --expect expect.json   # report, then exit 1 on any failed expectation
    python glb_check.py char.glb --json                 # machine-readable report

Blender can save a perfect .blend and still export a GLB that renders differently: image
textures left external, vertex colours replaced with white, a colour node the exporter
does not understand dropped, a velvet sheen added to skin. Only the file can tell.

expect.json (every key optional):
  {"animations": 18, "joints": 30, "morph_targets_min": 14, "max_triangles": 1500000,
   "embedded_images": true, "baseline_tracks": "previous.glb",
   "materials_present": ["chr_skin_face", "chr_eye_iris"],
   "textures": {"chr_skin_face": ["baseColorTexture", "normalTexture", "metallicRoughnessTexture"]},
   "forbid_extensions": {"chr_skin_face": ["KHR_materials_sheen"]},
   "base_color_max": {"chr_eye_iris": [0.85, 0.85, 0.85]},
   "color_range": {"chr_eye_iris": {"channel": 0, "min_below": 0.27, "max_above": 0.93}},
   "color_mean": {"Hair": {"channel": 0, "between": [0.001, 0.05]}},
   "color_dominant": {"chr_leather_red": {"channel": 0, "over": 1, "ratio": 2.0, "fraction": 0.95}}}

color_* read the COLOR_0 vertex attribute of every primitive using that material.
color_dominant: channel `channel` must exceed `ratio` x channel `over` on `fraction` of vertices.
"""
import argparse
import base64
import json
import struct
import sys
from pathlib import Path

COMPONENT = {5120: ('b', 1), 5121: ('B', 1), 5122: ('h', 2), 5123: ('H', 2), 5125: ('I', 4), 5126: ('f', 4)}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
NORMAL = {5121: 255.0, 5123: 65535.0}


def load(path):
    data = Path(path).read_bytes()
    magic, version, size = struct.unpack_from('<4sII', data)
    if magic != b'glTF' or version != 2:
        raise SystemExit(f'{path}: not a glTF 2.0 binary')
    off, doc, binary = 12, None, b''
    while off < size:
        length, kind = struct.unpack_from('<I4s', data, off)
        chunk = data[off + 8:off + 8 + length]
        if kind == b'JSON':
            doc = json.loads(chunk)
        elif kind == b'BIN\x00':
            binary = chunk
        off += 8 + length
    # Resolve every buffer: the BIN chunk for the one without a uri, data URIs, or files beside the GLB.
    bufs = []
    for b in doc.get('buffers', []):
        uri = b.get('uri')
        if uri is None:
            bufs.append(memoryview(binary))
        elif uri.startswith('data:'):
            bufs.append(memoryview(base64.b64decode(uri.split(',', 1)[1])))
        else:
            bufs.append(memoryview((Path(path).parent / uri).read_bytes()))
    return doc, bufs


def accessor(doc, bufs, index):
    a = doc['accessors'][index]
    view_of = lambda i: (doc['bufferViews'][i], bufs[doc['bufferViews'][i]['buffer']])
    fmt, size = COMPONENT[a['componentType']]
    width = WIDTH[a['type']]
    if 'bufferView' in a:
        view, binary = view_of(a['bufferView'])
        stride = view.get('byteStride', size * width)
        start = view.get('byteOffset', 0) + a.get('byteOffset', 0)
        rows = [struct.unpack_from('<' + fmt * width, binary, start + i * stride) for i in range(a['count'])]
    else:
        rows = [(0,) * width] * a['count']
    if 'sparse' in a:
        # Sparse substitution: listed indices take the listed values (glTF 2.0 accessor.sparse).
        sp = a['sparse']
        iv, vv = sp['indices'], sp['values']
        ifmt, isize = COMPONENT[iv['componentType']]
        ib, ibin = view_of(iv['bufferView'])
        vb, vbin = view_of(vv['bufferView'])
        i0 = ib.get('byteOffset', 0) + iv.get('byteOffset', 0)
        v0 = vb.get('byteOffset', 0) + vv.get('byteOffset', 0)
        rows = list(rows)
        for k in range(sp['count']):
            at = struct.unpack_from('<' + ifmt, ibin, i0 + k * isize)[0]
            rows[at] = struct.unpack_from('<' + fmt * width, vbin, v0 + k * size * width)
    if a.get('normalized') and a['componentType'] in NORMAL:
        rows = [tuple(v / NORMAL[a['componentType']] for v in r) for r in rows]
    return rows


def tracks(doc):
    # Key channels by node name: node indices are renumbered on every export.
    nodes = doc.get('nodes', [])
    def who(c):
        n = c['target'].get('node')
        return nodes[n].get('name', str(n)) if n is not None and n < len(nodes) else str(n)
    out = {}
    for i, a in enumerate(doc.get('animations', [])):
        name = a.get('name', str(i))
        key, n = name, 1
        while key in out:          # keep duplicate clip names apart: idle, idle#2, ...
            n += 1
            key = f'{name}#{n}'
        out[key] = sorted(f"{who(c)}:{c['target']['path']}" for c in a['channels'])
    return out


def report(path):
    doc, bufs = load(path)
    mats = doc.get('materials', [])
    tris, morph, colors, uncoloured = 0, 0, {}, {}
    for mesh in doc.get('meshes', []):
        for prim in mesh['primitives']:
            mode = prim.get('mode', 4)
            if mode in (4, 5, 6):
                n = doc['accessors'][prim['indices']]['count'] if 'indices' in prim else \
                    doc['accessors'][prim['attributes']['POSITION']]['count']
                tris += n // 3 if mode == 4 else max(0, n - 2)    # list, strip, fan
            morph = max(morph, len(prim.get('targets', [])))
            if 'material' in prim:
                name = mats[prim['material']].get('name', str(prim['material']))
                if 'COLOR_0' in prim.get('attributes', {}):
                    colors.setdefault(name, []).extend(accessor(doc, bufs, prim['attributes']['COLOR_0']))
                else:
                    uncoloured[name] = uncoloured.get(name, 0) + 1
    images = doc.get('images', [])
    rep = {
        'file': str(path),
        'triangles': tris,
        'meshes': len(doc.get('meshes', [])),
        'materials': [m.get('name') for m in mats],
        'images': len(images),
        'images_embedded': all('bufferView' in i or str(i.get('uri', '')).startswith('data:') for i in images),
        'joints': len({j for s in doc.get('skins', []) for j in s['joints']}),
        'animations': len(doc.get('animations', [])),
        'animation_names': sorted(tracks(doc)),
        'morph_targets_max': morph,
        'color_0': {k: {'count': len(v),
                        'min': [round(min(r[c] for r in v), 4) for c in range(3)],
                        'max': [round(max(r[c] for r in v), 4) for c in range(3)],
                        'mean': [round(sum(r[c] for r in v) / len(v), 4) for c in range(3)]}
                    for k, v in colors.items() if v},
        'primitives_without_color_0': uncoloured,
    }
    return rep, doc, colors


def check(rep, doc, colors, exp):
    fails = []
    mats = {m.get('name'): m for m in doc.get('materials', [])}
    # A material checked for vertex colour must have them on every primitive that uses it:
    # exporters have dropped COLOR_0 from one primitive while the rest still pass.
    checked = set(exp.get('color_range', {})) | set(exp.get('color_mean', {})) | set(exp.get('color_dominant', {}))
    for name in sorted(checked):
        if rep['primitives_without_color_0'].get(name):
            fails.append(f"{name}: {rep['primitives_without_color_0'][name]} primitive(s) without COLOR_0")

    def need(ok, msg):
        if not ok:
            fails.append(msg)

    if 'animations' in exp:
        need(rep['animations'] == exp['animations'], f"animations {rep['animations']} != {exp['animations']}")
    if 'joints' in exp:
        need(rep['joints'] == exp['joints'], f"joints {rep['joints']} != {exp['joints']}")
    if 'morph_targets_min' in exp:
        need(rep['morph_targets_max'] >= exp['morph_targets_min'],
             f"morph targets {rep['morph_targets_max']} < {exp['morph_targets_min']}")
    if 'max_triangles' in exp:
        need(rep['triangles'] <= exp['max_triangles'], f"triangles {rep['triangles']} > {exp['max_triangles']}")
    if exp.get('embedded_images'):
        need(rep['images_embedded'], 'some images are external, not embedded')
    if 'baseline_tracks' in exp:
        base = tracks(load(exp['baseline_tracks'])[0])
        mine = tracks(doc)
        need(set(base) <= set(mine), f"missing clips: {sorted(set(base) - set(mine))}")
        changed = [k for k in base if k in mine and base[k] != mine[k]]
        need(not changed, f"clip channels changed: {changed[:6]}")
    for name in exp.get('materials_present', []):
        need(name in mats, f'material {name} missing')
    for name, slots in exp.get('textures', {}).items():
        m = mats.get(name, {})
        have = set(m) | set(m.get('pbrMetallicRoughness', {}))
        for slot in slots:
            need(slot in have, f'{name}: no {slot}')
    for name, banned in exp.get('forbid_extensions', {}).items():
        ext = mats.get(name, {}).get('extensions', {})
        for e in banned:
            need(e not in ext, f'{name}: unexpected {e}')
    for name, cap in exp.get('base_color_max', {}).items():
        f = mats.get(name, {}).get('pbrMetallicRoughness', {}).get('baseColorFactor', [1, 1, 1, 1])
        need(all(f[i] <= cap[i] for i in range(3)), f'{name}: baseColorFactor {f[:3]} above {cap}')
    for name, rule in exp.get('color_range', {}).items():
        v = [r[rule.get('channel', 0)] for r in colors.get(name, [])]
        if not v:
            fails.append(f'{name}: no COLOR_0')
            continue
        if 'min_below' in rule:
            need(min(v) < rule['min_below'], f"{name}: COLOR_0 min {min(v):.3f} not below {rule['min_below']}")
        if 'max_above' in rule:
            need(max(v) > rule['max_above'], f"{name}: COLOR_0 max {max(v):.3f} not above {rule['max_above']}")
    for name, rule in exp.get('color_mean', {}).items():
        v = [r[rule.get('channel', 0)] for r in colors.get(name, [])]
        if not v:
            fails.append(f'{name}: no COLOR_0')
            continue
        lo, hi = rule['between']
        mean = sum(v) / len(v)
        need(lo < mean < hi, f'{name}: COLOR_0 mean {mean:.4f} outside ({lo}, {hi})')
    for name, rule in exp.get('color_dominant', {}).items():
        v = colors.get(name, [])
        if not v:
            fails.append(f'{name}: no COLOR_0')
            continue
        c, o, k = rule.get('channel', 0), rule.get('over', 1), rule.get('ratio', 2.0)
        share = sum(r[c] > k * r[o] for r in v) / len(v)
        need(share >= rule.get('fraction', 0.95), f'{name}: only {share:.0%} of COLOR_0 has channel {c} > {k}x channel {o}')
    return fails


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('glb', nargs='+')
    ap.add_argument('--expect')
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args()
    exp = json.loads(Path(a.expect).read_text()) if a.expect else {}
    bad = 0
    for path in a.glb:
        rep, doc, colors = report(path)
        fails = check(rep, doc, colors, exp) if exp else []
        rep['failures'] = fails
        if a.json:
            print(json.dumps(rep, indent=2))
            for f in fails:
                print(f'FAIL {Path(path).name}: {f}', file=sys.stderr)
        else:
            print(f"{Path(path).name}: {rep['triangles']:,} tris, {rep['joints']} joints, {rep['animations']} clips, "
                  f"{rep['morph_targets_max']} morph targets, {rep['images']} images "
                  f"({'embedded' if rep['images_embedded'] else 'EXTERNAL'}), {len(rep['color_0'])} materials with COLOR_0")
            for f in fails:
                print(f'  FAIL {f}')
            if exp and not fails:
                print('  all expectations met')
        bad += bool(fails)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
