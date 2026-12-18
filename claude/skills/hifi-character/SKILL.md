---
name: hifi-character
description: "Build or upgrade a highly detailed, realistic, rigged 3D character in Blender through a review-driven loop: a fixed studio and camera set, a photographic complexion plate fitted to the face by landmark warp and baked into the UVs, layered eyes, millimetre sculpt fields applied to every shape key, sculpted hair locks, and a cross-model reviewer with a blind calibration seat scoring the exported GLB, not just the .blend. Distilled from the Christine/Xilii studies, which went from 6.5 to 8.5. Trigger on `/hifi-character`, or when the user asks to make a character model more realistic, push a hero/character to AAA quality, improve faces, eyes, skin, hair or gloves on a rigged model, 'make the model look less rough', build a baseline-quality character, or run rounds of improve-render-review on a 3D character, even if they don't say 'skill' or 'loop'. Do NOT trigger for 2D sprites, pixel art, concept or portrait images, environment/props, low-poly game-budget optimization or LODs alone, generic visual-subsystem build loops with a pixel rubric (use /gauntlet), or one-off renders and Blender questions that need no improvement loop."
---

# hifi-character: realistic rigged characters, one reviewed round at a time

Raise a rigged Blender character to close-up realism and keep every gain in the exported GLB. The method comes from the Christine and Xilii studies (Codex session `01a26787`, `panthexia_models`, December 2026). They went from 6.5 to 8.5 in about 30 small reviewed rounds, starting from a procedural pipeline that had stalled at 3-6. Five things made the difference, in order of impact:

1. **A photographic skin plate**, made by image generation from the model's own front render, warped onto the face with a landmark thin-plate spline and baked into the native UVs.
2. **Eyes as separate anatomical layers**: dry iris bed, glossy cornea, tear film, occlusion shadow, inner-corner tissue, convergence.
3. **Small exact edits**: displacement fields in millimetres, applied to the basis and every shape key, each step named so it is never applied twice.
4. **The GLB as the product**: every round renders the reimported GLB beside the source under identical cameras, and every export bug becomes an assertion.
5. **A tight, honest review loop**: one or two fixes per round, a cross-model reviewer with continuity, and a blind calibration seat, because a reviewer that watches every fix grades the effort.

| Invocation | Does |
|---|---|
| `/hifi-character <character or .blend>` | full run: intake, baseline, foundation passes, review rounds, export gate |
| `/hifi-character rounds <N>` | continue the review loop for N more rounds from the current checkpoint |
| `/hifi-character plate` | only the skin-plate pass (references/skin-plate.md) |
| `/hifi-character parity <.blend> <.glb>` | only the source-vs-GLB renders, boards and checks |

## Roles and artifacts

- **Writer**: you. You build, render, look at your own renders, and fix obvious problems before spending a review.
- **Main reviewer** and **calibration seat**: other models, resolved from the `reviewer` role in `~/.claude/MODELS.md` at launch. The calibration seat sees no prior scores. See `references/review-loop.md`.
- **Image generation**: Claude Code has none. The skin plate comes from a Codex seat (`/codex-seat`, built-in image generation) or a user-supplied licensed plate.
- **Scripts** (`scripts/`, all tested on Blender 5.2):

| Script | Runs in | Purpose |
|---|---|---|
| `idle.py <cmd>` | system Python | run one command at idle priority; wrap every Blender job |
| `matched_renders.py` | Blender | studio + fixed views (front, angle, back, face, face34, reverse, eyes, hands) for the source and the reimported GLB, with shared framing |
| `board.py` | Python + Pillow | labelled side-by-side boards: previous \| current, source \| glb |
| `glb_check.py` | system Python | GLB report plus `--expect` gate: clips, joints, morphs, embedded maps, extensions, per-material `COLOR_0` |
| `skin_plate.py` | Blender | `front` render + `apply` landmark warp, coverage mask, 4K diffuse bake |
| `charlib.py` | Blender (import) | `rest_mm`, `material_mask`, `ease`, `gauss`, `apply_offset(step=…)` |
| `selftest.py`, `selftest_blender.py` | system Python | regression checks for the scripts; run both after changing any of them |

- **Project artifacts** (in the character's project, never in this skill): `checkpoints/<round>/` (blend, glb, renders), `work/review/rNN/` (source/, glb/, boards/, framing.json), `work/plate/`, `expect.json`, and `docs/reviews.md` (the round log).

## Phases

### Phase 0: Intake

Announce: **Phase 0: Intake.**

- Read the project's own handoff or AGENTS.md first. If it already has a build pipeline, checkpoints or a launcher (for example `tools/study.ps1`), use them, and only bring in this skill's scripts where the project has none.
- Settle with the user, in one message: the character(s) and design keys to keep (palette, silhouette, signature props); the target score and the **round budget**; the triangle budget (the studies reached 1.2-1.5M triangles, which is a visual benchmark, not a game asset); the rig contract (bones, clips, facial controls, sockets); the target engine.
- For a new character with no mesh: start from a CC0 anatomical base (Blender Studio's Human Base Meshes) fitted to the project rig. Model the design on top. Don't start the loop until it is rigged and exports.
- Save a checkpoint of everything that exists before any change.

### Phase 1: Baseline evidence

Announce: **Phase 1: Baseline.**

1. Export the current GLB to `work/`.
2. `python scripts/idle.py blender -b -t 4 char.blend -P scripts/matched_renders.py -- --out work/review/r00 --glb work/export/char.glb`.
3. `board.py` parity boards. Write `expect.json` from the rig contract and run `glb_check.py --expect`.
4. Send round 0 to **both** the main reviewer and the calibration seat. Log both scores. They are the honest starting point.

### Phase 2: Foundation passes (once, before the loop)

Announce: **Phase 2: Foundation.**

The two biggest wins don't come from incremental review; do them first:
- **Skin plate**: `references/skin-plate.md`, end to end.
- **Eye layers**: `references/eyes.md`. Build the six layers and the iris map; set lower-lid height and convergence.

Render, check parity, and review them as round 1.

### Phase 3: Review rounds

Announce: **Phase 3: Round N of M.** (each round)

1. Pick the next fix from the last review (`references/review-loop.md`, "Choosing the next fix"). Regressions first.
2. Make the smallest change that could work. Sculpt with `charlib.apply_offset(step=…)`; hair, hands and cloth from `references/sculpt-hair-cloth.md`.
3. Render only the views the change affects, plus the face close-ups. Look at them yourself and iterate privately until the change looks right.
4. Export, render the GLB views, build boards, run `glb_check.py`. A new export symptom gets an expectation first (`references/export-parity.md`).
5. Send the brief to the main reviewer. Every ~5 rounds, and before claiming the target, also send it to the calibration seat.
6. Log the round. Checkpoint it. Give the user a two-line update: scores, what changed, the next fix.

Stop by the rules in `references/review-loop.md`: target confirmed by the calibration seat, budget spent, or three flat rounds.

### Phase 4: Export gate and handoff

Announce: **Phase 4: Export gate.**

- Final `glb_check.py --expect` green, rig/deformation check green (all clips sampled, all facial controls at full weight), engine import green if there is one.
- Scrub the action clips for cloth collisions between sampled frames: run and guard poses, at the belt, hip and sash.
- Copy the approved files into the project's delivery paths only when the user approves. Keep the previous version as a dated checkpoint. Update the project handoff with the new baseline, the round log, and both seats' final scores.

## Principles

- **Evidence is renders of the model.** Never the plate, concept art or design sheet.
- **The same cameras every time.** A score change must come from the model, not the framing. `matched_renders.py` reuses the source framing for the GLB.
- **Small and named.** Each change is one step with a name, reversible, and never applied twice.
- **Both families judge.** The writer never scores its own work. Report the calibration seat's number next to the main reviewer's, especially when they disagree.
- **Throttle the machine.** One Blender job at a time, `-t 4`, idle priority (`idle.py`). Several renders at once starve the user's machine and fail out of memory.
- **Keep the design.** Realism serves the character. Palette, silhouette and signature props survive every round, and two characters from one base must stay distinct faces.

## Don't

- Don't skip the GLB render because the .blend looks right. Four export bugs in the history passed every structural check.
- Don't batch many changes into one round. You lose which change moved the score, and the reviewer can't spot the regression.
- Don't keep the only copy of anything in `work/`. Builds overwrite staging files.
- Don't edit the delivered assets, the original project, or another project's files to run this loop.
- Don't use photographs of real, identifiable people as skin plates without the user's explicit permission.
- Don't quote only the friendlier score.
