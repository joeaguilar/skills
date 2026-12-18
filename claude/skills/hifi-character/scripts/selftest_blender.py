"""selftest_blender - end-to-end checks for skin_plate.py and matched_renders.py (system Python + Pillow).

    python selftest_blender.py [--blender PATH]

Runs Blender one job at a time, at idle priority with -t 4, in a temporary folder. Each
fixture targets one way the scripts could go wrong:
  - a sideways Displace modifier: the front projection must match what is rendered;
  - a rotated, non-uniformly scaled head: world normals must use the inverse transpose;
  - the plate lands on the correct side (+X right half of a two-colour plate);
  - a second apply is refused, and no temporary node survives a bake;
  - a source scene with its own bright sun and +2 exposure: the GLB render must still match.
Takes a few minutes. Exit 0 when every check passes.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
FAILS = []

FIXTURE = r'''
import bpy, sys, math
argv = sys.argv[sys.argv.index('--') + 1:]
out, variant = argv[0], argv[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32, radius=0.1, location=(0, 0, 1.55))
face = bpy.context.object; face.name = 'Face'
skin = bpy.data.materials.new('skin')
skin.use_nodes = True
nt = skin.node_tree
bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
if variant != 'unlinked':
    img = bpy.data.images.new('albedo', 64, 64); img.pixels.foreach_set([0.5, 0.5, 0.5, 1] * 4096); img.pack()
    tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = img
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
face.data.materials.append(skin)
face.shape_key_add(name='Basis'); k = face.shape_key_add(name='Smile')
for v in k.data: v.co.z += 0.001
if variant == 'displace':
    m = face.modifiers.new('push', 'DISPLACE'); m.direction = 'X'; m.strength = 0.05; m.mid_level = 0.0
def messy_settings():
    sc = bpy.context.scene
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.use_border, sc.render.use_crop_to_border = True, True
    sc.render.border_min_x, sc.render.border_max_x = .1, .4
    sc.render.border_min_y, sc.render.border_max_y = .1, .4
    sc.render.use_compositing = True
    sc.render.bake.use_selected_to_active = True
if variant == 'messy':
    face.location = (0, 12, 1.55)
    messy_settings()
    coll = bpy.data.collections.new('props')
    bpy.ops.mesh.primitive_cube_add(size=0.2, location=(0, 0, 0))
    cube = bpy.context.object
    for c in cube.users_collection: c.objects.unlink(cube)
    coll.objects.link(cube)
    inst = bpy.data.objects.new('props instance', None)
    inst.instance_type, inst.instance_collection = 'COLLECTION', coll
    inst.location = (0.12, 11.85, 1.55)
    bpy.context.scene.collection.objects.link(inst)
if variant == 'skewed':
    face.rotation_euler = (0, 0, math.radians(45)); face.scale = (4, 1, 1)
bpy.ops.object.armature_add(location=(0, 0, 0)); arm = bpy.context.object
bpy.ops.object.mode_set(mode='EDIT')
b = arm.data.edit_bones[0]; b.name = 'head'; b.head = (0, 0, 1.5); b.tail = (0, 0, 1.62)
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.mesh.primitive_cylinder_add(radius=0.15, depth=1.45, location=(0, 0, 0.725))
if variant == 'lit':
    sun = bpy.data.objects.new('own sun', bpy.data.lights.new('own sun', 'SUN'))
    sun.data.energy = 12; bpy.context.scene.collection.objects.link(sun)
    bpy.context.scene.view_settings.exposure = 2.0
    messy_settings()
bpy.ops.wm.save_as_mainfile(filepath=out)
'''

NORMALS = r'''
import bpy, sys, numpy as np
sys.path.insert(0, sys.argv[sys.argv.index('--') + 1])
import skin_plate as sp
face = bpy.data.objects['Face']
got = sp.world_normals(face)
dg = bpy.context.evaluated_depsgraph_get()
ev = face.evaluated_get(dg)
me = ev.to_mesh(); me.transform(face.matrix_world)
truth = np.empty((len(me.vertices), 3), np.float32); me.vertices.foreach_get('normal', truth.ravel())
err = float(np.abs(np.sum(got * truth, 1) - 1).max())
print('NORMAL_ERR', err)
'''

INSPECT = r'''
import bpy
mat = bpy.data.materials['skin']
kinds = sorted(n.bl_idname for n in mat.node_tree.nodes)
print('NODES', ','.join(kinds))
'''


def check(name, ok, detail=''):
    print(('ok   ' if ok else 'FAIL ') + name + (f'  ({detail})' if detail and not ok else ''), flush=True)
    if not ok:
        FAILS.append(name)


def blender(exe, *args):
    cmd = [sys.executable, str(HERE / 'idle.py'), exe, '-b', '-t', '4', '--factory-startup',
           '--python-exit-code', '1', *args]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    return r.returncode, r.stdout + r.stderr


def fixture(exe, tmp, variant):
    script = tmp / 'fixture.py'
    script.write_text(FIXTURE)
    path = tmp / f'{variant}.blend'
    code, log = blender(exe, '-P', str(script), '--', str(path), variant)
    if code:
        raise SystemExit(f'fixture {variant} failed:\n{log[-2000:]}')
    return path


def plate(tmp, front_dir, mirror=False):
    a = np.zeros((1024, 1024, 3), np.uint8)
    a[:, :512] = (220, 30, 30)
    a[:, 512:] = (30, 30, 220)
    Image.fromarray(a).save(front_dir / 'plate.png')
    rec = json.loads((front_dir / 'front.json').read_text())
    res = rec['res']
    half = res / 2 / 1.12
    pairs = [[res / 2 + fx * half, res / 2 + fy * half, 512 + fx * 500, 512 + fy * 500]
             for fx in (-.8, 0, .8) for fy in (-.8, 0, .8)]
    (front_dir / 'landmarks.json').write_text(json.dumps({'pairs': pairs, 'strength': 1.0, 'fade_px': 20}))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--blender', default=shutil.which('blender') or
                    r'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe')
    ap.add_argument('--keep', action='store_true')
    a = ap.parse_args()
    exe = a.blender
    tmp = Path(tempfile.mkdtemp(prefix='hifi-selftest-'))
    sp = str(HERE / 'skin_plate.py')
    try:
        # 1. Displace modifier: the rendered silhouette must sit where front.json says the skin is.
        blend = fixture(exe, tmp, 'displace')
        out = tmp / 'front_displace'
        code, log = blender(exe, str(blend), '-P', sp, '--', 'front', '--object', 'Face', '--material', 'skin',
                            '--out', str(out), '--res', '256')
        check('front renders', code == 0, log[-400:])
        code_f, log_f = blender(exe, str(blend), '-P', sp, '--', 'front', '--object', 'Face', '--material', 'skin',
                                '--forward', '-Y', '--out', str(tmp / 'front_axis'), '--res', '64')
        check('front accepts "--forward -Y"', code_f == 0, log_f[-300:])
        if code == 0:
            img = np.asarray(Image.open(out / 'front.png').convert('L'), float)
            bg = np.median(np.concatenate([img[0], img[-1], img[:, 0], img[:, -1]]))
            ys, xs = np.nonzero(np.abs(img - bg) > 8)
            cx = xs.mean() if len(xs) else -1
            check('front render matches its projection under a Displace modifier', abs(cx - 128) < 6,
                  f'silhouette centre x={cx:.1f}, projection centre 128')

        # 2. Non-uniform scale: world normals.
        blend = fixture(exe, tmp, 'skewed')
        (tmp / 'normals.py').write_text(NORMALS)
        code, log = blender(exe, str(blend), '-P', str(tmp / 'normals.py'), '--', str(HERE))
        err = next((float(l.split()[1]) for l in log.splitlines() if l.startswith('NORMAL_ERR')), None)
        check('world normals correct under rotation + non-uniform scale', err is not None and err < 1e-3,
              f'err={err} {log[-300:] if err is None else ""}')

        # 3-5. Plate on the correct side, second apply refused, no temporary node left (unlinked base colour).
        blend = fixture(exe, tmp, 'unlinked')
        out = tmp / 'plate'
        code, log = blender(exe, str(blend), '-P', sp, '--', 'front', '--object', 'Face', '--material', 'skin',
                            '--out', str(out), '--res', '256')
        plate(tmp, out)
        baked = tmp / 'baked.blend'
        args = ['apply', '--object', 'Face', '--material', 'skin', '--plate', str(out / 'plate.png'),
                '--landmarks', str(out / 'landmarks.json'), '--out-texture', str(out / 'complexion.png'),
                '--size', '512']
        code, log = blender(exe, str(blend), '-P', sp, '--', *args, '--save', str(baked))
        check('apply bakes', code == 0 and baked.exists(), log[-600:])
        if code == 0:
            tex = np.asarray(Image.open(out / 'complexion.png').convert('RGB'), float)
            check('baked texture holds both plate colours',
                  (tex[..., 0] > tex[..., 2] + 60).mean() > .05 and (tex[..., 2] > tex[..., 0] + 60).mean() > .05)
            (tmp / 'inspect.py').write_text(INSPECT)
            code2, log2 = blender(exe, str(baked), '-P', str(tmp / 'inspect.py'))
            nodes = next((l for l in log2.splitlines() if l.startswith('NODES')), '')
            check('no temporary node survives the bake', 'ShaderNodeRGB' not in nodes and 'ShaderNodeMix' not in nodes
                  and 'ShaderNodeUVMap' not in nodes and 'ShaderNodeAttribute' not in nodes, nodes)
            code3, log3 = blender(exe, str(baked), '-P', sp, '--', *args, '--save', str(tmp / 'twice.blend'))
            check('second apply on a baked face is refused', code3 != 0 and not (tmp / 'twice.blend').exists(),
                  f'exit {code3}')

        # 5b. A face far from the origin, inherited JPEG/border/compositing/selected-to-active, and a
        #     collection instance in front of the face: front still frames only the face as a full PNG,
        #     the bake still works, and a leftover --no-bake projection is refused.
        blend = fixture(exe, tmp, 'messy')
        out = tmp / 'messy'
        code, log = blender(exe, str(blend), '-P', sp, '--', 'front', '--object', 'Face', '--material', 'skin',
                            '--out', str(out), '--res', '256')
        ok = code == 0 and (out / 'front.png').exists()
        if ok:
            im = Image.open(out / 'front.png')
            arr = np.asarray(im.convert('L'), float)
            bg = np.median(np.concatenate([arr[0], arr[-1], arr[:, 0], arr[:, -1]]))
            ys, xs = np.nonzero(np.abs(arr - bg) > 8)
            cx = xs.mean() if len(xs) else -1
            ok = im.format == 'PNG' and im.size == (256, 256) and abs(cx - 128) < 6
            log = f'format {im.format} size {im.size} centre x {cx:.1f}'
        check('front frames only the face as a full PNG in a messy scene', ok, log[-400:])
        if code == 0:
            plate(tmp, out)
            margs = ['apply', '--object', 'Face', '--material', 'skin', '--plate', str(out / 'plate.png'),
                     '--landmarks', str(out / 'landmarks.json'), '--out-texture', str(out / 'complexion.png'),
                     '--size', '256']
            code, log = blender(exe, str(blend), '-P', sp, '--', *margs, '--save', str(tmp / 'messy_baked.blend'))
            check('bake works with inherited selected-to-active', code == 0, log[-400:])
            code, log = blender(exe, str(blend), '-P', sp, '--', *margs, '--no-bake', '--save', str(tmp / 'live.blend'))
            code, log = blender(exe, str(tmp / 'live.blend'), '-P', sp, '--', *margs, '--save', str(tmp / 'again.blend'))
            check('apply refuses a scene holding a live --no-bake projection',
                  code != 0 and 'live projection' in log, f'exit {code}: {log[-300:]}')

        # 6. Own lights and exposure in the source scene must not leak into the comparison.
        blend = fixture(exe, tmp, 'lit')
        glb = tmp / 'lit.glb'
        code, log = blender(exe, str(blend), '--python-expr',
                            f"import bpy; bpy.ops.export_scene.gltf(filepath=r'{glb}', export_format='GLB')")
        rr = tmp / 'renders'
        code, log = blender(exe, str(blend), '-P', str(HERE / 'matched_renders.py'), '--', '--out', str(rr),
                            '--glb', str(glb), '--views', 'face', '--samples', '4', '--res-scale', '0.2')
        check('matched_renders runs', code == 0, log[-600:])
        if code == 0:
            s = np.asarray(Image.open(rr / 'source' / 'face.png').convert('L'), float).mean()
            g = np.asarray(Image.open(rr / 'glb' / 'face.png').convert('L'), float).mean()
            check('source and GLB renders match in brightness', abs(s - g) < 6, f'source {s:.1f} vs glb {g:.1f}')
            si, gi = Image.open(rr / 'source' / 'face.png'), Image.open(rr / 'glb' / 'face.png')
            check('source and GLB shots are full-frame PNGs of the same size',
                  si.format == gi.format == 'PNG' and si.size == gi.size, f'{si.format} {si.size} vs {gi.format} {gi.size}')
    finally:
        if a.keep:
            print('kept', tmp)
        else:
            shutil.rmtree(tmp, ignore_errors=True)
    print(f'{len(FAILS)} failed' if FAILS else 'all checks passed')
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
