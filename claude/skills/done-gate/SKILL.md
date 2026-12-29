---
name: done-gate
description: "Keep the done-when.md checklist that the done-gate Stop hook reads, so work cannot end with steps unfinished. Always on where the hook is installed: every session that changes something or is asked for specific work needs the checklist, and a script checks each step for real (a \"commit\" step fails while git status shows anything). Trigger before the first change of any task, when a Stop is sent back with \"These are the unfinished steps\", when the user adds a step mid-task, or on `/done-gate`, \"what's left\", \"done-when\", \"are you actually finished\". Do NOT trigger to plan or groom work (use `/sprint` or `/spec-writer`), to run a test or build (use `gatr`), or for a conversation that changes nothing."
---

# done-gate: finished means checked

When you stop, a script reads this session's `done-when.md` and checks every step
itself. Anything unfinished comes back to you as "These are the unfinished steps",
and you keep working. It runs at every Stop. It is not a mode to turn on.

| Command | What it does |
|---|---|
| `node <skill>/scripts/done-gate.mjs init` | creates this session's `done-when.md` and prints its path |
| `… check` | runs the same checks now, and shows which rule checks each step |
| `… rules` | lists the rules |

## What to do

1. **Before the first change**, run `init` and write one `- [ ]` line for each step
   the user asked for, **in their words**. Copy a numbered or bulleted plan line for
   line. If a standing rule applies, such as committing each finished unit, add it too.
2. Run `check` once. A step marked `nothing; needs evidence` has no rule behind it.
   If it can be measured, give it a `gate:`. Reword now if a rule misread it: later,
   a reworded step counts as removed.
3. Tick a step when it is done, not when it is started.
4. When the user adds or changes something mid-task, add it as a step.
5. When a Stop comes back, do the work it lists. Don't argue with it in the reply.

```markdown
# Done when
- [x] Fix the eye size on all three faces
      gate: faces
- [x] Test the changes in one batch
      evidence: one render pass, 14:05, `out/batch.html` has all three faces
- [ ] Pick the iris size
      blocked: needs your choice, 13 or 16 mm
- [x] Fix the typo, then commit the changes and push to Gitea
      evidence: the title now reads "Wardrobe" in the render

leave: notes/scratch.md — the other session is editing it
```

## What each line means

| Line | Use | Who sees it |
|---|---|---|
| `gate: <tag>` | the step is proven by this `gatr run --tag <tag>`: newest run green, no code changed since. It adds proof; a red run of the same kind still fails the step | the command that ran |
| `evidence: <what, where>` | for the part of a step no rule can check, such as "fix the typo" above. Name files in backticks; they have to exist | the user, as **the agent's word only** |
| `blocked: <what you need>` | only the user can unblock it | the user |
| `leave: <path> — <why>` | a file, `stash@{0}` or another agent's worktree that stays as it is. Never a whole project | the user |
| `skip: <their words> — <why>` | something they asked for that you are not doing, or text that was not a request. Quote at least three words in a row. Also drops a red `gatr` command that no longer matters | the user |
| `waiting: <question>` | lets you stop once to ask, or to wait for a background command. The same question does not work twice | the user |

`evidence:` never overrides a rule. If a rule says the tree is dirty, it is dirty.

## What "commit" has to survive

In every repo and new worktree the session touched: nothing staged, changed,
deleted, untracked or conflicted; no new stash; no merge or rebase left open; not on
a detached HEAD; nothing hidden with assume-unchanged or skip-worktree; nothing made
this session that is gitignored and so exists only on this disk; and at least one new
commit. Files that were already dirty when the session began count too: commit them
or `leave:` them with a reason. Never commit another session's work to make this pass.

`rules` prints the others: push, merge, tag, pull request, tests, lint, types, build,
red checks, issues, placeholders, commit messages, named files, and "don't commit" /
"don't push".

## Limits

- The script runs only its own read-only checks. It never runs a command written in
  `done-when.md`; run it through `gatr` and name the tag.
- It pauses while a background agent is running, never for a background shell.
- A step that passed is checked again after this session changes something, and at every
  stop once a command has run in the background.
  If files changed in some way it cannot place, it does not block, but the user is told.
- After six rounds with no progress, or fifteen rounds after one message, it lets you
  stop and tells the user **NOT DONE** with the list. That is a failure, not a way out.
- It reads requests from the user's own words. A plan inside pasted text is not picked
  up, so copy those steps into the list yourself.
- It sees a shell change only in a git repo. Outside one, only Edit and Write count.

## Don't

- Don't tick a step to get past the gate, or use `skip:`, `leave:` or `blocked:` to
  hide work you could do. The user reads every one of them.
- Don't write steps of your own choosing in place of the user's.
- Don't edit the state in `~/.local/state/done-gate/`.
