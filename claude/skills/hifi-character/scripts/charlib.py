"""charlib - small Blender helpers for review-driven character passes.

Import inside a Blender script:

    import sys; sys.path.insert(0, r'<skill>/scripts')
    import charlib as cl

    face = bpy.data.objects['Face']
    p = cl.rest_mm(face)                              # (N, 3) rest-pose coordinates in millimetres
    lids = cl.material_mask(face, 'chr_skin_face')    # bool per vertex
    d = np.zeros_like(p)
    d[:, 2] += 0.6 * cl.gauss(p, (34, -110, 1550), (13, 8, 4)) * lids   # lift 0.6 mm
    cl.apply_offset(face, d, step='lower-lid-lift')   # basis + every shape key, once

Why every shape key: a displacement applied only to the basis is undone the moment an
expression key is at full weight, because each key stores absolute positions. Adding the
same offset to every key keeps the blink, smile and visemes on the new shape.

Why the step name: sculpt steps are not idempotent. `apply_offset` records each step on
the object (`obj['charlib_steps']`) and refuses to apply a name twice unless forced.
"""
import bpy
import numpy as np


def ease(lo, hi, v):
    """Smoothstep from lo to hi (lo > hi gives a falling edge)."""
    t = np.clip((np.asarray(v, float) - lo) / (hi - lo), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def gauss(p, center, radius):
    """Anisotropic Gaussian falloff on (N, 3) points; center and radius share p's units."""
    q = (np.asarray(p, float) - np.asarray(center, float)) / np.asarray(radius, float)
    return np.exp(-np.sum(q * q, axis=1))


def _co(data):
    out = np.empty((len(data), 3), np.float32)
    data.foreach_get('co', out.ravel())
    return out.astype(float)


def rest_mm(obj):
    """Rest-pose (basis) vertex coordinates in millimetres, object space."""
    me = obj.data
    if me.shape_keys:
        return _co(me.shape_keys.key_blocks[0].data) * 1000.0
    return _co(me.vertices) * 1000.0


def material_mask(obj, *names):
    """Bool per vertex: True where the vertex touches a face using any named material."""
    me = obj.data
    wanted = {i for i, m in enumerate(me.materials) if m and m.name in names}
    if not wanted:
        raise KeyError(f'{obj.name} has none of the materials {names}')
    mi = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('material_index', mi)
    counts = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('loop_total', counts)
    loops = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', loops)
    hit = np.repeat(np.isin(mi, list(wanted)), counts)
    mask = np.zeros(len(me.vertices), bool)
    mask[loops[hit]] = True
    return mask


def apply_offset(obj, d_mm, step, force=False):
    """Add a displacement (N, 3, millimetres) to the basis and every shape key, once per step."""
    done = list(obj.get('charlib_steps', []))
    if step in done and not force:
        raise RuntimeError(f'step {step!r} already applied to {obj.name}; pass force=True to repeat')
    d = np.asarray(d_mm, float) / 1000.0
    me = obj.data
    if d.shape != (len(me.vertices), 3):
        raise ValueError(f'offset shape {d.shape} != ({len(me.vertices)}, 3)')
    if me.shape_keys:
        for key in me.shape_keys.key_blocks:
            key.data.foreach_set('co', (_co(key.data) + d).astype(np.float32).ravel())
        base = _co(me.shape_keys.key_blocks[0].data)
    else:
        base = _co(me.vertices) + d
    me.vertices.foreach_set('co', base.astype(np.float32).ravel())
    me.update()
    obj['charlib_steps'] = done + [step]
    return float(np.abs(d).max() * 1000.0)


def image_rgba(image):
    """(H, W, 4) float32 copy of an image's pixels; row 0 is the BOTTOM of the image."""
    w, h = image.size
    buf = np.empty((h, w, 4), np.float32)
    image.pixels.foreach_get(buf.ravel())
    return buf


def store_rgba(image, rgba, pack=True):
    image.pixels.foreach_set(np.clip(rgba, 0, 1).astype(np.float32).ravel())
    image.update()
    if pack:
        image.pack()


def principled(material_name):
    mat = bpy.data.materials[material_name]
    return next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
