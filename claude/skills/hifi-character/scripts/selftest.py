"""selftest - checks for the system-Python tools (glb_check, board, cli). No Blender needed.

    python selftest.py            # exit 0 when every check passes

The GLBs here are built in memory, so each check pins one behaviour the GLB format allows:
sparse accessors, strips and fans, data-URI images, several skins, uncoloured primitives.
"""
import base64
import io

import numpy as np
import json
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import cli  # noqa: E402
import glb_check as gc  # noqa: E402

FAILS = []


def check(name, ok, detail=''):
    print(('ok   ' if ok else 'FAIL ') + name + (f'  ({detail})' if detail and not ok else ''))
    if not ok:
        FAILS.append(name)


def glb(doc, binary=b''):
    """Pack a glTF JSON document and binary chunk into GLB bytes."""
    j = json.dumps(doc).encode()
    j += b' ' * (-len(j) % 4)
    binary += b'\0' * (-len(binary) % 4)
    chunks = struct.pack('<I4s', len(j), b'JSON') + j
    if binary:
        chunks += struct.pack('<I4s', len(binary), b'BIN\x00') + binary
    return struct.pack('<4sII', b'glTF', 2, 12 + len(chunks)) + chunks


def write(tmp, name, doc, binary=b''):
    p = Path(tmp) / name
    p.write_bytes(glb(doc, binary))
    return p


def base_doc(binary_len):
    return {'asset': {'version': '2.0'}, 'buffers': [{'byteLength': binary_len}],
            'materials': [{'name': 'iris'}, {'name': 'skin'}]}


def run(tmp):
    # 1. COLOR_0 as normalized unsigned bytes, with a sparse override turning vertex 1 red.
    colors = bytes([10, 10, 10, 20, 20, 20, 30, 30, 30, 0])          # 3 x VEC3 UBYTE (+pad)
    pos = struct.pack('<9f', 0, 0, 0, 1, 0, 0, 0, 1, 0)
    sparse_idx = struct.pack('<H', 1) + b'\0\0'
    sparse_val = bytes([255, 0, 0, 0])
    binary = pos + colors + b'\0\0' + sparse_idx + sparse_val
    o_col = len(pos); o_idx = o_col + 12; o_val = o_idx + 4
    doc = base_doc(len(binary))
    doc['bufferViews'] = [{'buffer': 0, 'byteOffset': 0, 'byteLength': 36},
                          {'buffer': 0, 'byteOffset': o_col, 'byteLength': 9},
                          {'buffer': 0, 'byteOffset': o_idx, 'byteLength': 2},
                          {'buffer': 0, 'byteOffset': o_val, 'byteLength': 3}]
    doc['accessors'] = [{'bufferView': 0, 'componentType': 5126, 'count': 3, 'type': 'VEC3'},
                        {'bufferView': 1, 'componentType': 5121, 'normalized': True, 'count': 3, 'type': 'VEC3',
                         'sparse': {'count': 1, 'indices': {'bufferView': 2, 'componentType': 5123},
                                    'values': {'bufferView': 3}}}]
    doc['meshes'] = [{'primitives': [{'attributes': {'POSITION': 0, 'COLOR_0': 1}, 'material': 0}]}]
    p = write(tmp, 'sparse.glb', doc, binary)
    rep, _, cols = gc.report(p)
    c = cols.get('iris', [])
    check('sparse override applied to COLOR_0', len(c) == 3 and abs(c[1][0] - 1.0) < 1e-6 and c[1][1] == 0,
          f'got {c}')
    check('normalized unsigned byte colours scaled to 0-1', len(c) == 3 and abs(c[0][0] - 10 / 255) < 1e-6, f'got {c}')

    # 2. Triangle strip and fan: 4 vertices each -> 2 triangles each.
    doc2 = dict(doc)
    doc2['meshes'] = [{'primitives': [{'attributes': {'POSITION': 0}, 'mode': 5},
                                      {'attributes': {'POSITION': 0}, 'mode': 6},
                                      {'attributes': {'POSITION': 0}, 'mode': 1}]}]
    doc2['accessors'] = [{'bufferView': 0, 'componentType': 5126, 'count': 4, 'type': 'VEC3'}]
    rep, _, _ = gc.report(write(tmp, 'strip.glb', doc2, binary))
    check('strip + fan count as 2 + 2 triangles, lines as none', rep['triangles'] == 4, f"got {rep['triangles']}")

    # 3. Images: one embedded by data URI, one in a bufferView -> embedded; one external file -> not.
    png = base64.b64encode(b'\x89PNG\r\n\x1a\n').decode()
    doc3 = base_doc(len(binary))
    doc3['bufferViews'] = doc['bufferViews']
    doc3['images'] = [{'uri': 'data:image/png;base64,' + png}, {'bufferView': 0, 'mimeType': 'image/png'}]
    rep, _, _ = gc.report(write(tmp, 'img.glb', doc3, binary))
    check('data-URI images count as embedded', rep['images_embedded'] is True)
    doc3['images'].append({'uri': 'textures/skin.png'})
    rep, _, _ = gc.report(write(tmp, 'img2.glb', doc3, binary))
    check('external image file counts as not embedded', rep['images_embedded'] is False)

    # 4. Two disjoint skins: joints [0,1] and [2,3] -> 4 distinct joints.
    doc4 = base_doc(0)
    doc4['nodes'] = [{'name': f'j{i}'} for i in range(4)]
    doc4['skins'] = [{'joints': [0, 1]}, {'joints': [2, 3]}]
    rep, _, _ = gc.report(write(tmp, 'skins.glb', doc4))
    check('joints counted across all skins', rep['joints'] == 4, f"got {rep['joints']}")

    # 5. A material with one coloured and one uncoloured primitive fails its colour expectation.
    doc5 = json.loads(json.dumps(doc))
    doc5['meshes'] = [{'primitives': [{'attributes': {'POSITION': 0, 'COLOR_0': 1}, 'material': 0},
                                      {'attributes': {'POSITION': 0}, 'material': 0}]}]
    p5 = write(tmp, 'partial.glb', doc5, binary)
    rep, d5, c5 = gc.report(p5)
    fails = gc.check(rep, d5, c5, {'color_range': {'iris': {'channel': 0, 'min_below': 0.5, 'max_above': 0.5}}})
    check('uncoloured primitive on a checked material fails', any('without COLOR_0' in f for f in fails), f'{fails}')

    # 6. --json still reports failures (stderr) and exits 1, with valid JSON on stdout.
    exp = Path(tmp) / 'exp.json'
    exp.write_text(json.dumps({'joints': 999}))
    r = subprocess.run([sys.executable, str(HERE / 'glb_check.py'), str(p), '--expect', str(exp), '--json'],
                       capture_output=True, text=True)
    try:
        json.loads(r.stdout)
        valid = True
    except ValueError:
        valid = False
    check('--json: exit 1, FAIL on stderr, JSON on stdout', r.returncode == 1 and 'FAIL' in r.stderr and valid,
          f'rc={r.returncode} stderr={r.stderr[:120]!r}')

    # 7. board --views all takes views from every column and marks the missing cell.
    try:
        from PIL import Image
        a, b, out = Path(tmp) / 'a', Path(tmp) / 'b', Path(tmp) / 'boards'
        a.mkdir(); b.mkdir()
        Image.new('RGB', (40, 50), (200, 0, 0)).save(b / 'face.png')
        Image.new('RGB', (40, 50), (0, 200, 0)).save(a / 'front.png')
        subprocess.run([sys.executable, str(HERE / 'board.py'), str(out), '--cols', str(a), str(b),
                        '--labels', 'A', 'B', '--height', '50'], check=True, capture_output=True)
        check('board: a view present only in a later column still gets a board', (out / 'face.png').exists())
    except ImportError:
        print('skip board check (no Pillow)')

    # 9. Accessors read from the buffer their bufferView names (BIN chunk vs a data-URI buffer).
    red = struct.pack('<3f', 1, 0, 0)
    green = struct.pack('<3f', 0, 1, 0)
    doc9 = {'asset': {'version': '2.0'}, 'materials': [{'name': 'skin'}],
            'buffers': [{'byteLength': 12},
                        {'byteLength': 12, 'uri': 'data:application/octet-stream;base64,' + base64.b64encode(green).decode()}],
            'bufferViews': [{'buffer': 0, 'byteLength': 12}, {'buffer': 1, 'byteLength': 12}],
            'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 1, 'type': 'VEC3'},
                          {'bufferView': 1, 'componentType': 5126, 'count': 1, 'type': 'VEC3'}],
            'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'COLOR_0': 1}, 'material': 0}]}]}
    _, _, c9 = gc.report(write(tmp, 'buffers.glb', doc9, red))
    check('COLOR_0 read from its own buffer', c9.get('skin') == [(0.0, 1.0, 0.0)], f"got {c9.get('skin')}")

    # 10. Two clips with the same name are both compared against the baseline.
    def clips(path_first):
        return {'asset': {'version': '2.0'}, 'nodes': [{'name': 'hips'}],
                'animations': [{'name': 'idle', 'channels': [{'target': {'node': 0, 'path': path_first}}]},
                               {'name': 'idle', 'channels': [{'target': {'node': 0, 'path': 'rotation'}}]}]}
    base = write(tmp, 'clips_base.glb', clips('translation'))
    p10 = write(tmp, 'clips_new.glb', clips('scale'))
    r10, d10, c10 = gc.report(p10)
    f10 = gc.check(r10, d10, c10, {'baseline_tracks': str(base)})
    check('duplicate clip names do not hide a changed clip', any('changed' in f for f in f10), f'{f10}')

    # 11. The landmark warp interpolates: zero residual even with two landmarks close together.
    import warp
    src = np.array([[x, y] for x in (0, 512, 1024) for y in (0, 512, 1024)], float)
    dst = src.copy()
    src[3] = (0.1, 0.0)
    dst[3] = (100.0, 100.0)
    f = warp.tps_fit(src / 1024, dst)
    res = float(np.abs(f(src / 1024) - dst).max())
    check('thin-plate spline passes through every landmark', res < 1e-3, f'residual {res:.4f} px')

    # 8. Negative axis values parse as values, not options.
    argv = cli.split_argv(['blender', '-b', '--', 'front', '--forward', '-Y', '--out', 'x'])
    check('cli: "--forward -Y" becomes "--forward=-Y"', argv == ['front', '--forward=-Y', '--out', 'x'], f'{argv}')
    argv = cli.split_argv(['blender', '--', '--forward', '+X'])
    check('cli: positive axis untouched', argv == ['--forward=+X'], f'{argv}')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        run(tmp)
    print(f'{len(FAILS)} failed' if FAILS else 'all checks passed')
    sys.exit(1 if FAILS else 0)
