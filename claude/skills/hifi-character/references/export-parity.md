# Export parity: the GLB is the product

Every one of these passed the rig and import checks and was only caught by rendering the reimported GLB next to the source with the same camera:

| Symptom in the GLB | Cause | Fix that held |
|---|---|---|
| Brown irises turned bright orange; green ones paler and flatter | the exporter dropped a colour-adjust node it does not support | use exporter-supported nodes; bake adjustments into the image |
| Iris lost its upper-lid shadow | the exporter wrote white over the iris shadow colours | write the shadow into vertex colours on the exported iris vertices in GLB vertex order, then assert their range |
| Christine's red leather jacket exported white | vertex colours lost on a material | split dyed panels on the export copy so each keeps `COLOR_0` |
| Dark shoulder fasteners turned gold | material assignment changed on export | check named materials in the GLB |
| Skin looked like velvet | `KHR_materials_sheen` from a sheen value on skin | disable sheen on skin; forbid the extension in the check |
| Catchlights harder and smaller than in Blender | the GLB uses a simplified cornea | accept and compare, or tune the GLB lens separately |
| The second material of a mesh came back white even while others passed | exporter substitution | assert `COLOR_0` per material, not per mesh |

## The loop

1. Export to `work/`, never over the delivered file.
2. `matched_renders.py --glb` renders the GLB in a fresh scene with the source's framing (`framing.json`), so differences come from export, not cameras.
3. `board.py --cols <round>/source <round>/glb --suffix parity`: look at every view.
4. `glb_check.py --expect expect.json`: counts, clips, embedded images, forbidden extensions and per-material `COLOR_0` ranges.
5. **When a symptom appears, add an expectation for it before fixing it.** Watch the check fail on the broken GLB, fix, watch it pass. The project's `check_hero_exports.py` grew this way, one regression at a time.
6. If an engine is the target, load the GLB there too (for example a headless Godot `GLTFDocument` import: bones, clips, morph targets, sockets).

## Starter expect.json

```json
{"animations": 18, "joints": 30, "morph_targets_min": 14, "embedded_images": true,
 "baseline_tracks": "checkpoints/previous/char.glb",
 "textures": {"chr_skin_face": ["baseColorTexture", "normalTexture", "metallicRoughnessTexture"]},
 "forbid_extensions": {"chr_skin_face": ["KHR_materials_sheen"]},
 "color_range": {"chr_eye_iris": {"channel": 0, "min_below": 0.27, "max_above": 0.93}}}
```

Fill in the counts from the character's rig spec. Leave out keys that do not apply. Add a `color_dominant` or `color_mean` line for each dyed material that matters to the design.
