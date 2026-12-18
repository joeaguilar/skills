# Sculpt, hair, hands and cloth

## Sculpt by displacement field

Every shape change in the history is a small numpy displacement over rest-space coordinates in millimetres, shaped by smooth falloffs, applied to the basis **and every shape key** (`charlib.apply_offset`):

```python
p = cl.rest_mm(face)
x, y, z = p.T; ax = abs(x)
front = cl.ease(-48, -110, y)                          # only the front of the face
d = np.zeros_like(p)
d[:, 1] -= 2.3 * front * np.exp(-((ax - 36) / 21) ** 2 - ((z - 1527) / 17) ** 2)   # cheek forward 2.3 mm
cl.apply_offset(face, d, step='cheek-lift-r07')
```

Why this way:
- **Exact, repeatable, reviewable.** The step is code with a name, so a regression can be reverted precisely.
- **Expressions survive.** Shape keys store absolute positions; a basis-only edit is lost at full blink or smile.
- **Never twice.** Re-running a step doubles it. `apply_offset` refuses a repeated name. In a build pipeline, start from a fixed checkpoint every time.

Keep each step to a few millimetres. The biggest single moves in the history were about 2-3 mm. When the reviewer says a change went too far (Xilii's chin projected forward, smile narrowed: 8.4 → 8.3), revert most of it rather than adding a counter-step.

**Distinct faces.** With two characters from one base mesh, the reviewer flagged "family resemblance" in noses, sockets and cheeks for several rounds. Give each character its own nose length and width, cheek height, jaw taper and brow angle. Check the two faces side by side at the same camera.

## Hair: sculpted locks, not one shell

What held up was opaque locks swept along spline guides (`atelier_hair.py`):
- **Guides in millimetres**, Catmull-Rom between control points, grouped in overlapping families that fan out after the part, tuck back into the mass and separate at the tips.
- **Cross-section**: a flattened oval with slight fluting (`r = 1 + flute * (cos 7a + .6 sin 11a)`), oriented so its broad face hugs the skull. A fixed reference "up" keeps fringe locks from flipping.
- **Width profile** along each lock, tapered at both ends: `(.28, .75, 1, .89, .54, .195, .008)` at `t = (0, .14, .31, .54, .74, .9, 1)`, smoothed.
- **Root shading in vertex colour**: darker at the root and in the grooves. It survives export (as `COLOR_0`) where texture tricks may not.
- **Weighted to the head bone.**

Reviewer flags, in the order they were fixed: blunt rectangular roots (recess the root into the mass and stagger start points); broad glossy "ribbon" locks (split into narrower overlapping groups); uniform parallel grooves on a bun (vary twist and spacing); a stepped "staircase" crown at the part (stagger roots, soften the highlight band); looping flyaways (remove or redirect); straight heavy strands over the ear (taper, curve with the temple). Dense alpha cards were later replaced with solid locks; this also cut triangles.

## Hands and gloves

- **Bend joints separately**: rotate distal joints per digit in millimetres relative to each digit, blending softly back to the palm. Curl progressively toward the little finger. Straight, identical fingers read as stiff.
- **Fingertips must be round.** Thinned fingers turned pointed (round 10), then needed fuller tips.
- **Shape folds in the geometry.** Painted or added knuckle ridges looked artificial and were removed (round 8). Seams that taper into the leather, palm folds and metal end caps held up.
- Add a hand close-up to the review set: `matched_renders.py --views hands`.

## Cloth, leather and hard parts

- **Wear where use happens**: along real seams, elbows and cuffs. Not uniform grain.
- **Grain scale**: oversized pebble grain on a jacket was the first fabric note. Check grain at close-up distance against real leather.
- **Folds**: vary pleat depth and let individual folds taper out. Identical waves and pleats that run uninterrupted from waist to hem read as procedural. Gather sashes tightly at the clasp.
- **Stones and metal**: jade needed cloudy internal variation, pale mineral veins and a softer highlight to stop looking like opaque plastic.
- **Layer clipping comes from weights.** Christine's trousers showed through the hip panel because adjacent layers followed different bones at the waist. Fix the weights so the belt anchors the top and the hem slides over the thigh, then check `run` and `guard` at several frames. Spot frames miss collisions in between.
- **Don't let new details cross old ones.** New pocket seams crossed the zips (round 8), and an old stitch line crossed new glove seams (round 6).
