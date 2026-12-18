"""matched_renders - render the source scene and its reimported GLB from identical cameras and lights.

    blender -b -t 4 char.blend -P matched_renders.py -- --out work/review/r03 \
        --glb work/export/char.glb --views front,angle,back,face,face34,reverse,eyes,hands \
        --samples 32

Writes <out>/source/<view>.png and, with --glb, <out>/glb/<view>.png from a fresh factory
scene with only the GLB imported. Same studio, same cameras, same exposure, so any
difference between the two folders comes from export. The scene's own lights are hidden
and exposure, gamma and pixel aspect are pinned in both passes, because a source file's
lights and colour settings never reach the GLB. Compose boards with board.py.

Views (yaw is degrees around +Z from the character's forward axis):
  front 0, angle 35, side 90, back 180        full figure
  face 0, face34 32, reverse -42              head close-ups (0.30 m frame at 1.68 m height)
  eyes 0                                      eye-line close-up (0.13 m frame)
  hands                                       one close-up per bone named like hand/wrist .L/.R
Framing (bounds, head, eyes, hands) is measured once on the source, saved to <out>/framing.json
and reused for the GLB, because glTF stores no bone tails and an imported rig has guessed ones.
Options: --forward -Y (default), --head x,y,z and --eyes x,y,z to override auto framing,
--frame N / --glb-frame N to pose a pass (without them both passes render the rest pose with
every expression key at 0), --res-scale 0.5 for quick looks. The eye line comes from iris
(else eye) material faces; face crops centre just below it.
"""
import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cli  # noqa: E402

FORWARD = {'-Y': Vector((0, -1, 0)), '+Y': Vector((0, 1, 0)), '-X': Vector((-1, 0, 0)), '+X': Vector((1, 0, 0))}
BODY = {'front': 0, 'angle': 35, 'side': 90, 'back': 180}
HEAD = {'face': 0, 'face34': 32, 'reverse': -42}


def opts():
    ap = argparse.ArgumentParser(prog='matched_renders.py')
    ap.add_argument('--out', required=True)
    ap.add_argument('--glb')
    ap.add_argument('--views', default='front,angle,back,face,face34,reverse,eyes,hands')
    ap.add_argument('--samples', type=int, default=32)
    ap.add_argument('--forward', default='-Y', choices=sorted(FORWARD))
    ap.add_argument('--head')
    ap.add_argument('--eyes')
    ap.add_argument('--frame', type=int)
    ap.add_argument('--glb-frame', type=int)
    ap.add_argument('--res-scale', type=float, default=1.0)
    ap.add_argument('--skip-source', action='store_true')
    return ap.parse_args(cli.split_argv(sys.argv))


def vec(text):
    return Vector(tuple(float(v) for v in text.split(','))) if text else None


def gpu(sc):
    sc.cycles.device = 'CPU'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        for kind in ('OPTIX', 'CUDA', 'HIP', 'METAL', 'ONEAPI'):
            try:
                prefs.compute_device_type = kind
            except TypeError:
                continue
            prefs.get_devices()
            used = False
            for d in prefs.devices:
                d.use = d.type == kind
                used = used or d.use
            if used:
                sc.cycles.device = 'GPU'
                return kind
    except Exception:
        pass
    return 'CPU'


def visible_meshes(sc):
    return [o for o in sc.objects if o.type == 'MESH' and not o.hide_render and not o.get('hifi_studio')]


def bounds(sc):
    dg = bpy.context.evaluated_depsgraph_get()
    lo = Vector((1e9, 1e9, 1e9)); hi = -lo
    for o in visible_meshes(sc):
        ev = o.evaluated_get(dg)
        for c in ev.bound_box:
            w = ev.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
    return lo, hi


def bones(sc, *words):
    """(name, joint, tail) in world space for pose bones whose name contains any word."""
    out = []
    for o in sc.objects:
        if o.type != 'ARMATURE':
            continue
        for pb in o.pose.bones:
            n = pb.name.lower()
            if any(w in n for w in words):
                out.append((pb.name, o.matrix_world @ pb.head, o.matrix_world @ pb.tail))
    return out


def studio(sc, height, forward, samples):
    for o in list(sc.objects):
        if o.get('hifi_studio'):
            bpy.data.objects.remove(o, do_unlink=True)
    # Only the studio lights the shot: the source file's own lights would not reach the GLB
    # pass, so they would make the two renders differ for reasons that are not the model.
    for o in sc.objects:
        if o.type == 'LIGHT':
            o.hide_render = True
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 12
    sc.cycles.transparent_max_bounces = 64
    device = gpu(sc)
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.exposure, sc.view_settings.gamma = 0.0, 1.0
    sc.display_settings.display_device = 'sRGB' if 'sRGB' in [
        i.identifier for i in sc.display_settings.bl_rna.properties['display_device'].enum_items] else sc.display_settings.display_device
    sc.render.pixel_aspect_x = sc.render.pixel_aspect_y = 1.0
    looks = [i.identifier for i in sc.view_settings.bl_rna.properties['look'].enum_items]
    sc.view_settings.look = 'AgX - Medium High Contrast' if 'AgX - Medium High Contrast' in looks else 'None'
    world = bpy.data.worlds.get('hifi studio') or bpy.data.worlds.new('hifi studio')
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (.29, .27, .26, 1)
    bg.inputs['Strength'].default_value = .09
    sc.world = world
    mat = bpy.data.materials.get('hifi backdrop') or bpy.data.materials.new('hifi backdrop')
    mat.use_nodes = True
    b = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (.29, .27, .26, 1)
    b.inputs['Roughness'].default_value = .9
    # The light rig is authored for a -Y forward character; rotate it onto the real forward axis.
    turn = Matrix.Rotation(math.atan2(forward.y, forward.x) - math.atan2(-1, 0), 4, 'Z')
    s = height / 1.75
    for name, loc, rot in (('floor', (0, 0, 0), (0, 0, 0)), ('wall', (0, 6, 10), (math.radians(90), 0, 0))):
        me = bpy.data.meshes.new('hifi ' + name)
        me.from_pydata([(-20, -20, 0), (20, -20, 0), (20, 20, 0), (-20, 20, 0)], [], [(0, 1, 2, 3)])
        me.materials.append(mat)
        o = bpy.data.objects.new('hifi ' + name, me)
        o['hifi_studio'] = True
        sc.collection.objects.link(o)
        o.matrix_world = turn @ Matrix.Translation(Vector(loc) * s) @ Matrix.Rotation(rot[0], 4, 'X')
    for name, loc, energy, color, size in (
            ('key', (-2.2, -3.0, 3.1), 200, (1, .93, .85), 2.4),
            ('fill', (2.8, -2.6, 1.8), 45, (.86, .92, 1), 3.2),
            ('rim L', (-1.8, 2.6, 2.6), 140, (.9, .95, 1), 1.6),
            ('rim R', (2.0, 2.4, 2.2), 112, (1, .95, .9), 1.6)):
        d = bpy.data.lights.new('hifi ' + name, 'AREA')
        d.energy, d.color, d.shape, d.size = energy * s * s, color, 'DISK', size
        o = bpy.data.objects.new('hifi ' + name, d)
        o['hifi_studio'] = True
        sc.collection.objects.link(o)
        o.location = turn @ (Vector(loc) * s)
        o.rotation_euler = (Vector((0, 0, height * .62)) - o.location).to_track_quat('-Z', 'Y').to_euler()
    cam = bpy.data.objects.new('hifi camera', bpy.data.cameras.new('hifi camera'))
    cam['hifi_studio'] = True
    sc.collection.objects.link(cam)
    sc.camera = cam
    return cam, device


def shoot(sc, cam, path, forward, yaw, center, size, res, pitch=0.0):
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    # Full-frame PNG straight from the renderer in both passes, whatever the source file set.
    sc.render.use_border = sc.render.use_crop_to_border = False
    sc.render.use_compositing = sc.render.use_sequencer = False
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.render.use_file_extension = True
    d = Matrix.Rotation(math.radians(yaw), 3, 'Z') @ forward
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = size
    cam.location = center + d * 6 + Vector((0, 0, 6 * math.tan(math.radians(pitch))))
    cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.clip_start, cam.data.clip_end = .1, 100
    path.parent.mkdir(parents=True, exist_ok=True)
    sc.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def neutral(sc):
    """Rest pose, no expression: the default state for comparing a source with its GLB.

    A source file can open on a posed NLA frame while the GLB imports in its bind pose; the
    two would then differ for reasons that are not the export.
    """
    for ob in sc.objects:
        if ob.type == 'ARMATURE':
            ob.data.pose_position = 'REST'
        keys = ob.data.shape_keys if ob.type == 'MESH' and ob.data else None
        if keys:
            if keys.animation_data:
                keys.animation_data.action = None
                keys.animation_data.use_nla = False
            for kb in keys.key_blocks[1:]:
                kb.value = 0.0
    bpy.context.view_layer.update()


def eye_line(sc):
    """World centroid of iris (else eye) material faces, or None."""
    import numpy as np
    dg = bpy.context.evaluated_depsgraph_get()
    for words in (('iris',), ('eye',)):
        pts = []
        for ob in visible_meshes(sc):
            slots = [i for i, m in enumerate(ob.data.materials)
                     if m and any(w in m.name.lower() for w in words)
                     and not any(x in m.name.lower() for x in ('brow', 'lash', 'lid', 'occlusion', 'shadow'))]
            if not slots:
                continue
            ev = ob.evaluated_get(dg)
            me = ev.to_mesh()
            mi = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get('material_index', mi)
            ce = np.empty((len(me.polygons), 3), np.float32); me.polygons.foreach_get('center', ce.ravel())
            sel = ce[np.isin(mi, slots)]
            if len(sel):
                m = np.array(ev.matrix_world)
                pts.append(sel @ m[:3, :3].T + m[:3, 3])
            ev.to_mesh_clear()
        if pts:
            c = np.concatenate(pts).mean(0)
            return Vector(c.tolist())
    return None


def framing(o, sc):
    """Where the cameras point. Measured once on the source and reused for the GLB."""
    lo, hi = bounds(sc)
    height = hi.z - lo.z
    s = height / 1.68
    head = vec(o.head)
    if head is None:
        # Clamp the bone length: glTF stores no tails, so an imported rig has guessed ones.
        found = [(n, j, t) for n, j, t in bones(sc, 'head')]
        if found:
            _, j, t = found[0]
            d = t - j
            head = j + d.normalized() * min(d.length, .2 * s) / 2 if d.length > 1e-6 else j + Vector((0, 0, .1 * s))
        else:
            head = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z - .085 * height))
    eyes = vec(o.eyes) or eye_line(sc)
    if eyes is not None and vec(o.head) is None:
        head = eyes - Vector((0, 0, .03 * s))      # centre a face crop a little below the eye line
    if eyes is None:
        eyes = head + Vector((0, 0, .01 * s))
    hands = []
    for name, j, t in bones(sc, 'hand', 'wrist'):
        if any(w in name.lower() for w in ('ik', 'pole', 'ctrl', 'mch', 'handle')):
            continue
        d = t - j
        hands.append((name, j + d.normalized() * min(d.length, .09 * s) if d.length > 1e-6 else j))
    return dict(lo=list(lo), hi=list(hi), head=list(head), eyes=list(eyes),
                hands=[(n, list(v)) for n, v in hands])


def hide_import_helpers(sc):
    # The glTF importer adds bone-display shapes (an Icosphere) in 'glTF_not_exported'. They are
    # renderable and would skew the framing; a source file that once imported a GLB may hold them too.
    for ob in sc.objects:
        if any(c.name.startswith('glTF_not_exported') for c in ob.users_collection):
            ob.hide_render = True


def render_all(o, folder, frame, fr=None):
    sc = bpy.context.scene
    hide_import_helpers(sc)
    if frame is not None:
        sc.frame_set(frame)
    else:
        neutral(sc)
    fr = fr or framing(o, sc)
    lo, hi = Vector(fr['lo']), Vector(fr['hi'])
    head, eyes = Vector(fr['head']), Vector(fr['eyes'])
    height = hi.z - lo.z
    fw = FORWARD[o.forward]
    cam, device = studio(sc, height, fw, o.samples)
    k = o.res_scale
    r = lambda w, h: (max(64, int(w * k)), max(64, int(h * k)))
    s = height / 1.68
    done = []
    for view in [v.strip() for v in o.views.split(',') if v.strip()]:
        if view in BODY:
            c = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z + height * .545))
            shoot(sc, cam, folder / f'{view}.png', fw, BODY[view], c, height * 1.12, r(1000, 1300), pitch=4)
        elif view in HEAD:
            shoot(sc, cam, folder / f'{view}.png', fw, HEAD[view], head, .30 * s, r(1000, 1100))
        elif view == 'eyes':
            shoot(sc, cam, folder / 'eyes.png', fw, 0, eyes, .13 * s, r(1200, 700))
        elif view == 'hands':
            for name, at in fr['hands']:
                shoot(sc, cam, folder / f'hand_{name.replace(".", "_")}.png', fw, 25, Vector(at), .24 * s, r(900, 900))
        else:
            raise SystemExit(f'unknown view {view!r}')
        done.append(view)
    print(f'matched_renders: {folder} <- {", ".join(done)} (height {height:.2f} m, {device})')
    return fr


def main():
    import json
    o = opts()
    out = Path(o.out)
    saved = out / 'framing.json'
    threads = bpy.context.scene.render.threads_mode, bpy.context.scene.render.threads
    fr = None
    if not o.skip_source:
        fr = render_all(o, out / 'source', o.frame)
        out.mkdir(parents=True, exist_ok=True)
        saved.write_text(json.dumps(fr, indent=2))
    elif saved.exists():
        fr = json.loads(saved.read_text())
    if o.glb:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        sc = bpy.context.scene
        sc.render.threads_mode, sc.render.threads = threads   # keep the -t throttle after the reset
        bpy.ops.import_scene.gltf(filepath=str(Path(o.glb).resolve()))
        if fr is None:
            print('matched_renders: no source framing; measuring the GLB (bone tails are guessed)')
        render_all(o, out / 'glb', o.glb_frame, fr)


if __name__ == '__main__':
    main()
