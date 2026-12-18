"""skin_plate - fit a photographic complexion plate to a face mesh and bake it into the native UVs.

Two steps, each its own Blender process (throttled: -t 4, one job at a time):

  1. front  - render a flat, straight-on view of the face and record the projection.
     blender -b -t 4 char.blend -P skin_plate.py -- front --object Face --material chr_skin_face --out work/plate

     Writes work/plate/front.png and work/plate/front.json. Generate the plate from front.png
     (references/skin-plate.md), then pick matching landmarks on front.png and on the plate.

  2. apply  - thin-plate-spline warp + coverage mask + Cycles diffuse bake.
     blender -b -t 4 char.blend -P skin_plate.py -- apply --object Face --material chr_skin_face \
         --plate work/plate/plate.png --landmarks work/plate/landmarks.json \
         --out-texture work/plate/complexion_4k.png --size 4096 --save work/edits/char.blend

landmarks.json:
  {"pairs": [[rx, ry, px, py], ...],      # front.png pixel -> plate pixel, both from the top-left
   "holes": [[rx, ry, rx_radius, ry_radius], ...],   # optional: eye openings, nostrils, mouth slit
   "strength": 0.82,                      # optional: plate opacity at full coverage
   "fade_px": 40}                         # optional: fade width outside the landmark hull

At least 8 pairs, spread over the whole face; 30-40 give a tight fit (references/skin-plate.md
lists them). Front-view coordinates come from the basis shape, so run it on the neutral pose.
The bake replaces the Base Color chain of the skin material with one baked image in the
object's own UV map; the temporary UV layer and attribute are removed afterwards.
"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import charlib as cl  # noqa: E402
import cli  # noqa: E402
from warp import hull, outside_distance, tps_fit  # noqa: E402

FORWARD = {'-Y': (0, -1, 0), '+Y': (0, 1, 0), '-X': (-1, 0, 0), '+X': (1, 0, 0)}


def args():
    import argparse
    ap = argparse.ArgumentParser(prog='skin_plate.py')
    sub = ap.add_subparsers(dest='mode', required=True)
    for name in ('front', 'apply'):
        p = sub.add_parser(name)
        p.add_argument('--object', default='Face')
        p.add_argument('--material', action='append', required=True,
                       help='skin material name; repeat for several')
        p.add_argument('--forward', default='-Y', choices=sorted(FORWARD))
    f = sub.choices['front']
    f.add_argument('--out', required=True)
    f.add_argument('--res', type=int, default=1024)
    f.add_argument('--margin', type=float, default=1.12)
    a = sub.choices['apply']
    a.add_argument('--plate', required=True)
    a.add_argument('--landmarks', required=True)
    a.add_argument('--front-json', help='defaults to front.json beside the landmarks file')
    a.add_argument('--out-texture', required=True)
    a.add_argument('--size', type=int, default=4096)
    a.add_argument('--save', help='write the edited scene here (never overwrites the open file)')
    a.add_argument('--no-bake', action='store_true', help='leave the live projection for inspection')
    a.add_argument('--force', action='store_true', help='bake again over an earlier skin-plate bake')
    return ap.parse_args(cli.split_argv(sys.argv))


def frame(forward):
    fw = Vector(FORWARD[forward])
    up = Vector((0, 0, 1))
    right = (-fw).cross(up)          # camera looks along -fw; image right
    return fw, up, right


def world_points(obj):
    p = cl.rest_mm(obj) / 1000.0
    m = np.array(obj.matrix_world)
    return p @ m[:3, :3].T + m[:3, 3]


def world_normals(obj):
    """Unit basis-shape vertex normals in world space (inverse transpose, so non-uniform scale is right)."""
    me = obj.data
    n = np.empty((len(me.vertices), 3), np.float32)
    me.vertices.foreach_get('normal', n.ravel())
    inv_t = np.linalg.inv(np.array(obj.matrix_world.to_3x3())).T
    n = n.astype(float) @ inv_t.T
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


def project(obj, materials, forward, res, margin):
    """Front-view pixel coordinates for every vertex, plus the projection record."""
    p = world_points(obj)
    mask = cl.material_mask(obj, *materials)
    _, up, right = frame(forward)
    r, u = np.array(right), np.array(up)
    pr, pu = p @ r, p @ u
    lo = np.array([pr[mask].min(), pu[mask].min()])
    hi = np.array([pr[mask].max(), pu[mask].max()])
    center = (lo + hi) / 2
    scale = float((hi - lo).max() * margin)
    record = dict(center_right=float(center[0]), center_up=float(center[1]), scale=scale,
                  res=res, forward=forward, object=obj.name)
    return to_pixels(pr, pu, record), mask, record


def to_pixels(pr, pu, rec):
    res, s = rec['res'], rec['scale']
    x = (pr - rec['center_right']) / s * res + res / 2
    y = (rec['center_up'] - pu) / s * res + res / 2
    return np.stack([x, y], 1)


def front(opt):
    obj = bpy.data.objects[opt.object]
    _, mask, rec = project(obj, opt.material, opt.forward, opt.res, opt.margin)
    out = Path(opt.out)
    out.mkdir(parents=True, exist_ok=True)
    sc = bpy.context.scene
    hidden = []
    # Render the basis shape the projection is computed from: no modifiers, no active expression.
    muted = [m for m in obj.modifiers if m.show_render]
    for m in muted:
        m.show_render = False
    only_key, key_index = obj.show_only_shape_key, obj.active_shape_key_index
    if obj.data.shape_keys:
        obj.show_only_shape_key, obj.active_shape_key_index = True, 0
    # Only the face may render: hide everything else, collection instances included.
    for o in sc.objects:
        if o is not obj and o.type not in ('CAMERA', 'LIGHT') and not o.hide_render:
            hidden.append(o)
            o.hide_render = True
    was_hidden = obj.hide_render
    obj.hide_render = False
    fw, up, right = frame(opt.forward)
    center = right * rec['center_right'] + up * rec['center_up']
    p = world_points(obj)
    depth = float((p @ np.array(fw)).max())
    cam = bpy.data.objects.new('skin_plate_cam', bpy.data.cameras.new('skin_plate_cam'))
    sc.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = rec['scale']
    cam.location = center + fw * (depth + 2.0)
    cam.rotation_euler = (-fw).to_track_quat('-Z', 'Y').to_euler()
    near = float((p @ np.array(fw)).min())     # farthest vertex from the camera, along -fw
    cam.data.clip_start = 0.01
    cam.data.clip_end = (depth + 2.0) - near + 1.0   # camera-relative distances
    sc.camera = cam
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'FLAT'
    sc.display.shading.color_type = 'TEXTURE'
    sc.render.resolution_x = sc.render.resolution_y = opt.res
    sc.render.resolution_percentage = 100
    sc.render.pixel_aspect_x = sc.render.pixel_aspect_y = 1.0   # the projection assumes square pixels
    plain_output(sc)
    sc.render.film_transparent = False
    sc.render.filepath = str(out / 'front.png')
    bpy.ops.render.render(write_still=True)
    for o in hidden:
        o.hide_render = False
    obj.hide_render = was_hidden
    for m in muted:
        m.show_render = True
    obj.show_only_shape_key, obj.active_shape_key_index = only_key, key_index
    bpy.data.objects.remove(cam, do_unlink=True)
    (out / 'front.json').write_text(json.dumps(rec, indent=2))
    print(f'skin_plate front: {out / "front.png"} ({mask.sum()} skin vertices, scale {rec["scale"]:.3f} m)')


def plain_output(sc):
    """Full-frame PNG straight from the renderer, whatever the opened file was set to."""
    sc.render.use_border = sc.render.use_crop_to_border = False
    sc.render.use_compositing = sc.render.use_sequencer = False
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.render.use_file_extension = True


def principled_of(obj, materials):
    mats = [m for m in obj.data.materials if m and m.name in materials]
    if len({m.name for m in mats}) != 1:
        raise SystemExit('apply needs exactly one skin material per run; got ' + ', '.join(materials))
    mat = mats[0]
    return mat, cl.principled(mat.name)


def apply(opt):
    obj = bpy.data.objects[opt.object]
    me = obj.data
    if 'skin-plate' in list(obj.get('charlib_steps', [])) and not opt.force:
        raise SystemExit(f'{obj.name} already has a skin-plate bake; pass --force to bake over it')
    leftover = [n for n in ('HifiPlate',) if n in me.uv_layers] + [n for n in ('HifiCoverage',) if n in me.attributes]
    if leftover:
        if not opt.force:
            raise SystemExit(f'{obj.name} still holds a live projection from --no-bake ({", ".join(leftover)}); '
                             'start from the file saved before it, or pass --force to replace it')
        if 'HifiPlate' in me.uv_layers:
            me.uv_layers.remove(me.uv_layers['HifiPlate'])
        if 'HifiCoverage' in me.attributes:
            me.attributes.remove(me.attributes['HifiCoverage'])
    lm = json.loads(Path(opt.landmarks).read_text())
    front_json = Path(opt.front_json) if opt.front_json else Path(opt.landmarks).with_name('front.json')
    rec = json.loads(front_json.read_text())
    pairs = np.asarray(lm['pairs'], float)
    if pairs.ndim != 2 or pairs.shape[1] != 4 or len(pairs) < 8:
        raise SystemExit('landmarks.json needs at least 8 pairs of [rx, ry, px, py]')
    plate = bpy.data.images.load(str(Path(opt.plate).resolve()))
    pw, ph = plate.size
    p = world_points(obj)
    _, up, right = frame(rec['forward'])
    xy = to_pixels(p @ np.array(right), p @ np.array(up), rec)
    res = rec['res']
    warp = tps_fit(pairs[:, :2] / res, pairs[:, 2:])
    uv = warp(xy / res)
    # Coverage: inside the landmark hull, facing the camera, on the plate, away from holes.
    fade = float(lm.get('fade_px', 40))
    mask = cl.ease(fade, 0, outside_distance(xy, hull(pairs[:, :2])))
    mask *= cl.ease(0.15, 0.45, world_normals(obj) @ np.array(FORWARD[rec['forward']]))
    edge = np.minimum.reduce([uv[:, 0], pw - uv[:, 0], uv[:, 1], ph - uv[:, 1]])
    mask *= cl.ease(0, 0.02 * max(pw, ph), edge)
    for hx, hy, ax, ay in lm.get('holes', []):
        mask *= cl.ease(1.0, 1.4, np.hypot((xy[:, 0] - hx) / ax, (xy[:, 1] - hy) / ay))
    mask *= cl.material_mask(obj, *opt.material)
    mask *= float(lm.get('strength', 0.82))
    print(f'skin_plate apply: {int((mask > 0.5).sum())} vertices over half coverage, '
          f'max residual {np.abs(warp(pairs[:, :2] / res) - pairs[:, 2:]).max():.2f} px')

    native = next((l.name for l in me.uv_layers if l.active_render), me.uv_layers[0].name)
    loops = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', loops)
    layer = me.uv_layers.new(name='HifiPlate')
    plate_layer = layer.name
    plate_uv = np.stack([uv[:, 0] / pw, 1 - uv[:, 1] / ph], 1)
    layer.data.foreach_set('uv', plate_uv[loops].astype(np.float32).ravel())
    me.uv_layers[native].active = True
    me.uv_layers[native].active_render = True
    cov = me.attributes.new('HifiCoverage', 'FLOAT', 'POINT')
    cov_name = cov.name
    cov.data.foreach_set('value', mask.astype(np.float32))

    mat, bsdf = principled_of(obj, opt.material)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    base_in = bsdf.inputs['Base Color']
    temp = []
    if base_in.links:
        albedo = base_in.links[0].from_socket
    else:
        rgb = nodes.new('ShaderNodeRGB')
        rgb.outputs[0].default_value = base_in.default_value
        albedo = rgb.outputs[0]
        temp.append(rgb)
    tex = nodes.new('ShaderNodeTexImage'); tex.image = plate; temp.append(tex)
    uvn = nodes.new('ShaderNodeUVMap'); uvn.uv_map = plate_layer; temp.append(uvn)
    att = nodes.new('ShaderNodeAttribute'); att.attribute_name = cov_name; temp.append(att)
    mix = nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; temp.append(mix)
    sock = {s.identifier: s for s in mix.inputs}
    links.new(uvn.outputs['UV'], tex.inputs['Vector'])
    links.new(att.outputs['Fac'], sock['Factor_Float'])
    links.new(albedo, sock['A_Color'])
    links.new(tex.outputs['Color'], sock['B_Color'])
    result = next(s for s in mix.outputs if s.identifier == 'Result_Color')
    links.new(result, base_in)
    if opt.no_bake:
        if opt.save:
            bpy.ops.wm.save_as_mainfile(filepath=str(Path(opt.save).resolve()), copy=True)
        return

    import bmesh
    copy = obj.copy()
    copy.data = me.copy()
    bpy.context.scene.collection.objects.link(copy)
    copy.modifiers.clear()
    copy.shape_key_clear()
    skin_slots = {i for i, m in enumerate(copy.data.materials) if m and m.name in opt.material}
    bm = bmesh.new()
    bm.from_mesh(copy.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index not in skin_slots], context='FACES')
    bm.to_mesh(copy.data)
    bm.free()
    # Only the skin remains; give the copy that one slot so the bake ignores other materials.
    copy.data.materials.clear()
    copy.data.materials.append(mat)
    mi = np.zeros(len(copy.data.polygons), np.int32)
    copy.data.polygons.foreach_set('material_index', mi)
    target = nodes.new('ShaderNodeTexImage'); temp.append(target)
    baked = bpy.data.images.new(Path(opt.out_texture).stem, opt.size, opt.size, alpha=False)
    target.image = baked
    nodes.active = target
    for o in bpy.context.selected_objects:
        o.select_set(False)
    bpy.context.view_layer.objects.active = copy
    copy.select_set(True)
    sc = bpy.context.scene
    engine, samples = sc.render.engine, getattr(sc.cycles, 'samples', 1)
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 1
    sc.render.bake.target = 'IMAGE_TEXTURES'
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, margin=12, uv_layer=native,
                        use_selected_to_active=False, use_clear=True)
    sc.render.engine, sc.cycles.samples = engine, samples
    Path(opt.out_texture).parent.mkdir(parents=True, exist_ok=True)
    baked.filepath_raw = str(Path(opt.out_texture).resolve())
    baked.file_format = 'PNG'
    baked.save()
    baked.pack()
    bpy.data.objects.remove(copy, do_unlink=True)
    for node in temp:
        nodes.remove(node)
    final = nodes.new('ShaderNodeTexImage')
    final.image = baked
    final.label = 'HifiPlate bake'
    final.location = bsdf.location.x - 400, bsdf.location.y
    links.new(final.outputs['Color'], base_in)
    me.uv_layers.remove(me.uv_layers[plate_layer])
    me.attributes.remove(me.attributes[cov_name])
    bpy.data.images.remove(plate)
    obj['charlib_steps'] = list(obj.get('charlib_steps', [])) + ['skin-plate']
    print(f'skin_plate apply: baked {opt.size}px into UV map {native!r} -> {opt.out_texture}')
    if opt.save:
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(opt.save).resolve()), copy=True)


if __name__ == '__main__':
    o = args()
    front(o) if o.mode == 'front' else apply(o)
