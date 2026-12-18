# Skin plate: photographic complexion fitted to the face

The largest single gain in the Christine/Xilii history (Codex session `01a26787`, round 1, 6.5→8.1 over nine rounds) came from replacing procedural skin noise with a photographic plate fitted to the mesh. Numpy noise gives even, plausible variation. It cannot give pores clustered on the nose, freckles thickest across the cheekbones, a flush, lip lines, or faint circles under the eyes in the right places. A photograph of a face shaped like this one can.

## 1. Render the front view

```sh
python <skill>/scripts/idle.py blender -b -t 4 char.blend -P <skill>/scripts/skin_plate.py -- \
    front --object Face --material chr_skin_face --out work/plate
```

This gives `front.png`, a flat, straight-on view of the skin with hair and clothing hidden, and `front.json`, which records the projection. Work from the neutral pose. The projection reads the basis shape.

## 2. Generate the plate

Claude Code has no image generator. Use one of these, in order:

1. **A Codex seat** (`/codex-seat`). Codex has built-in image generation and accepts reference images. Give it `front.png` (and the design sheet) as references and the prompt below. Save the result as `work/plate/plate.png`.
2. **A user-supplied plate**: a licensed scan or photo of a face. Ask before using any photo of a real person, and never use one without permission.
3. **No plate**: if neither is available, say so and continue with the eye, sculpt and hair passes. Report the skin as the known ceiling.

Prompt template (fill in the character facts; keep every lighting clause):

> Create a single photographic skin reference plate for PBR texture painting [for N characters: N adjacent equal square crops filling the frame edge to edge; image K is the design reference for the LEFT/RIGHT woman …]. Interpret the reference as a lifelike adult actor in a high-end performance capture session. Keep the underlying facial proportions, eye and brow shapes, skin undertone and lip colour. [Character: age, ancestry if part of the design, skin tone, eye colour, brow shape, marks such as a mole.] Hair fully slicked back away from the face, exposing temples, ears and natural hairline, absolutely no strands across the forehead. Show ONLY the face from the top of the forehead to just below the chin, neck at the bottom, filling as much of the frame as possible. Photographed dead straight on, centred, symmetrical, no rotation, eyes looking straight forward, relaxed expression, lips closed, natural lip colour. Ultra high detail RAW skin scan, cross-polarized diffuse illumination from all directions, completely neutral and even. No specular light, cast shadow or highlights, very low lighting contrast. Visible authentic detail: fine pores, varying pigmentation, tiny freckles concentrated across the cheekbones and bridge of the nose, facial peach fuzz, eyelid folds, fine lip lines, flushed cheeks, faint eye circles, subtle rose around the nose. No makeup except discreet lash definition. No smoothing, no glamour retouch, no illustration, no clothes, no accessories, no text. Real human face against pale grey.

Why each clause matters:
- **Cross-polarized, shadowless.** The plate becomes albedo. Any baked highlight or shadow fights the renderer's own lighting.
- **Straight on, symmetric, slicked back.** The warp assumes a frontal view. Hair over the forehead would be painted onto the skin.
- **Conditioned on the model's own render.** The plate then has this face's proportions, so the warp stays small.

The plate is texture reference only. It is never review evidence, and it never appears in the gallery as if it were the model.

## 3. Pick landmarks

Open `front.png` and `plate.png` (the Read tool shows both). Write `work/plate/landmarks.json` with pairs `[rx, ry, px, py]`: the same anatomical point in each image, in pixels from the top left. Use 30-40 pairs. The Codex fit used 37:

| Group | Points |
|---|---|
| Midline | hairline/forehead centre, glabella, nose bridge, nose tip, subnasale, upper lip centre, mouth centre, lower lip centre, chin point |
| Eyes (each side) | inner corner, outer corner, upper lid mid, lower lid mid, pupil centre |
| Brows (each side) | inner head, peak, tail |
| Nose | left and right alar wing |
| Mouth | left and right corner |
| Outline (each side) | temple, cheekbone, jaw angle, jaw midpoint |

Add `holes` for openings the plate must not paint: each eye opening (`[cx, cy, rx, ry]` an ellipse slightly larger than the lid aperture) and each nostril. **Never project sclera or iris colour onto the lids.** `strength` (default 0.82) leaves a trace of the underlying albedo. `fade_px` softens the plate's edge outside the landmark hull.

## 4. Apply and bake

```sh
python <skill>/scripts/idle.py blender -b -t 4 char.blend -P <skill>/scripts/skin_plate.py -- \
    apply --object Face --material chr_skin_face --plate work/plate/plate.png \
    --landmarks work/plate/landmarks.json --out-texture work/plate/complexion_4k.png \
    --size 4096 --save work/edits/char.blend
```

The script prints the landmark residual (should be ~0 px). It records `skin-plate` in the object's step list and refuses a second bake on the same face unless you pass `--force`; stacking plates darkens and doubles features. To redo a plate, start again from the checkpoint taken before the first bake. Use `--no-bake` to keep the live projection for inspection.

The front render and the projection both use the basis shape: `front` mutes the object's modifiers and shows only the basis key while it renders, and restores them afterwards.

## 5. Check it, then pay for it in the review

Render `face`, `face34` and `reverse` with `matched_renders.py`. Known failures:
- **A pale seam along the jaw** in the three-quarter view, where coverage fades but the old albedo is lighter. Widen the hull with jaw-angle landmarks, or tint the old albedo toward the plate mean.
- **Eye colour on the lids.** Enlarge the hole ellipses.
- **Doubled features**: two sets of brows, or a lip line off the lips. Move the landmarks closer around that feature.
- **Freckles too heavy in front light.** Lower `strength` or desaturate the plate. Christine's freckles had to be softened in round 5.
- **Expression mismatch**: the plate assumes a closed mouth. Check the smile and open-mouth keys. The bake follows the UVs, so the plate moves with the face, but a painted lip edge can sit off the modelled lip.
