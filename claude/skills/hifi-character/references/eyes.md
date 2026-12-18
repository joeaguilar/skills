# Eyes: separate anatomical layers

The eyes drew more reviewer notes than anything else. Every round that moved the score past 8 touched them. A believable eye is several surfaces with different jobs, not one textured ball. The numbers below are the ones that shipped in `hero_closeup.py` (Blender Principled BSDF, metres for scale, millimetres in displacement code).

| Layer | Geometry | Material | Why |
|---|---|---|---|
| Iris bed | concave disc behind the cornea | roughness **0.51**, specular IOR level **0.085**, normal strength ~0.3, base colour from an iris map | The iris is dry tissue. It must not mirror the lights |
| Cornea shell | clear dome over iris and pupil | roughness **0.027**, specular IOR level **0.38**, transmissive | The one crisp catchlight lives here |
| Sclera | ball | off-white with vessels | |
| Tear film | thin strip along the lower lid margin, sharing the lid's UVs and animation | transmission **0.78**, IOR **1.39**, roughness **0.104**, base (.74,.36,.27) | The narrow wet rim that makes lid contact read |
| Occlusion layer | soft shell over the eye under the upper lid | alpha shadow, roughness 0.29 | Upper-lid shadow and contact. Without it the eye floats |
| Caruncle / inner corner | small fold at the inner corner | pink tissue (+(.48,.26,.22) in the occlusion map), roughness 0.29 | Hollow, dark inner corners were flagged three rounds running |

## Iris map (procedural is fine here)

Built from polar coordinates `r`, `a` over the iris texture:
- **Stroma fibres**: summed sines at several angular frequencies (13, 26, 54, 97, 167, 224 cycles) with a slight swirl, `t = a + .012 sin(13a + 4r) + .018 cos(26r + 5a)`.
- **Collarette**: a brighter, warmer ring at about 0.56 of the radius. Add a gold tint for amber eyes.
- **Limbus**: an irregular dark outer rim. A soft transition from iris to pupil (a hard edge reads as a sticker).
- **Shading**: darker toward the top of the iris (`1 - .46 * smoothstep(-.15, .62, y)`), because the upper lid shadows it.
- Keep about 37% of the old map under the new pattern so the character's colour survives.

## Shape and pose

- **Lower lid**: raise it about 0.7-0.9 mm over the bottom of the iris, with a smooth falloff into the cheek. Move the wet margin, lashes and socket with it.
- **Convergence**: angle each eyeball inward 0.025-0.047 rad, as if focused at conversational distance. Parallel eyes read as staring through the viewer.
- **Resting upper lid**: lower it slightly (Christine, round 6), but check that the full blink still closes.
- **Sclera vessels**: branching, finest and faintest near the limbus, fading out with `smoothstep(.278, .64, |x|)`. Keep them faint (round 3 added "faint vessels" and gained).

## Reviewer flags this recipe fixed (and the order they appeared)

1. Flat, bright irises in the GLB. This was an export problem; see `export-parity.md`.
2. A horizontal line across the eye whites. The occlusion layer was misplaced; moving it cleared the seam.
3. Hollow inner corners → caruncle tissue.
4. A dark line between eyeball and lower lid → tear film.
5. Continuous bright line on the lower lid reading as eyeliner → reduce its brightness and vary the reflection along the lid.
6. Speckled glare over the pupil at oblique angles → smoother cornea, check the `reverse` view.
7. Catchlights too hard and small in the GLB versus the source → the GLB cornea is simplified; compare matched close-ups.
