# The review loop

Codex took Christine and Xilii from 6.5/6.9 to 8.5 in about 30 rounds. Each round was small: one or two targeted fixes, re-render, one review. The earlier Claude pass made larger multi-area changes, had two reviews and stalled at 3-6. The loop is the method.

## The seats

- **Writer**: you.
- **Main reviewer**: resolve the `reviewer` role in `~/.claude/MODELS.md` when you launch it. It must be a different model from the writer, preferably the other provider. Claude writing means a GPT seat through `/codex-seat`. Codex kept one reviewer alive across rounds, and its continuity mattered: it remembered what it had flagged and noticed regressions. A codex-seat launch is fresh each time, so give continuity through the brief: the round log and last round's boards go in every brief.
- **Calibration seat**: a second blind reviewer on a third model. It gets the same images and anchors but **no prior scores and no round log**. Run it at the baseline, about every five rounds, and before declaring the target met. In the history the main reviewer scored 8.3 while Claude Code, blind, scored 6.0 and 5.5. A reviewer that has watched every fix tends to grade the effort. The blind seat grades the picture.

## Rubric anchors (give these verbatim to both seats)

Score each character on two axes, 0-10, one decimal:

**Close-up realism** (face, eyes, hair, hands at portrait distance)
- 9: on par with strong shipped realistic AAA heroes in a cutscene close-up.
- 8: holds up in close-up; a few specific flaws a trained eye finds.
- 7: convincing at game distance; close-up flaws are obvious to anyone.
- 6: clearly CG or stylized in close-up: plastic skin, dead eyes, helmet hair.
- 5 or below: broken anatomy, materials or deformation.

**Game-distance art direction** (silhouette, palette, costume read, distinctness from the cast)
- the same scale, judged at full-figure framing.

## Evidence for every round

- `boards/<view>.png`: previous round | this round, for each changed view.
- `boards/<view>-parity.png`: source | GLB for this round.
- Always the face close-ups (`face`, `face34`, `reverse`) and `eyes`, even if unchanged. Faces decide the score.
- At least one posed frame (a run or guard pose) when clothing or weights changed.
- Last round's boards for unchanged areas, so the reviewer judges the whole character.

Never include the skin plate, concept art or design sheet as evidence of model quality. The design sheet may be shown as "the target design", labelled.

## Reviewer brief (fill in, send every round)

```
You are reviewing round {N} of a 3D character improvement loop. Judge only what the renders show.
Characters: {names, one line each with the design keys to preserve}.
Images: {list of board paths with one line on what each shows}. "source" is the Blender scene,
"glb" is the exported file reimported into a fresh scene under identical cameras and lights.
Anchors: {the two rubric scales above, verbatim}.
Previous scores and your previous notes: {round log rows N-3..N-1}   <- main reviewer only
Changed this round: {one line per fix}.                               <- main reviewer only

Reply with, for each character:
1. Close-up score and game-distance score.
2. The single most distracting flaw, located precisely (view, side, feature).
3. Anything that got worse since the last round, or "no regression".
4. Any difference between source and GLB worth fixing.
Keep it under 150 words per character. Do not suggest workflow, only what you see.
```

## The round log (`docs/reviews.md` in the project)

| Round | Char A close / dist | Char B close / dist | Changed | Reviewer's top flaw | Regression? |
|---|---|---|---|---|---|

Add a row every round, and a separate table for calibration-seat results. The log is evidence for the user and context for the next brief.

## Choosing the next fix

1. Take the reviewer's single most distracting flaw for each character.
2. Fix it with the smallest change that could work: one sculpt step, one material value, one hair family.
3. Look at your own render before sending it. If it's obviously wrong, iterate privately; that doesn't cost a review.
4. **A regression beats a new flaw.** Revert or soften the change that caused it first.
5. When an area stays flat for 3 rounds (brows held at 8.4 while they improved locally), the flaw is too local to move the overall score. Move to the next-largest flaw.

## Stop rules

- Stop at the user's target only after a calibration seat agrees within 1.0. If it doesn't, report both numbers and the gap. Never report only the kinder one.
- Stop when the user's round budget is spent. Ask for one up front ("N rounds"; the history ran 9, then 14, 5 and 5).
- Stop and ask when 3 consecutive rounds leave both scores flat across different areas. The method has hit its ceiling; the next step is a bigger decision (new base mesh, new hair system, a higher triangle budget).
