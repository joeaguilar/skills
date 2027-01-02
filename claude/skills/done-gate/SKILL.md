---
name: done-gate
description: "Keep the done-when.md checklist that the done-gate Stop hook reads: when the agent stops with open tasks on the list, it is reminded of them. Trigger when the user agrees to a plan or to work of several steps, when a Stop is sent back with \"These tasks are still open\", when the user adds a step mid-task, or on `/done-gate`, \"what's left\", \"done-when\", \"are you actually finished\". Do NOT trigger for talk or a small one-off change, to plan or groom work (use `/sprint` or `/spec-writer`), or to run a test or build (use `gatr`)."
---

# done-gate: don't forget the open tasks

When you stop, a script reads this session's `done-when.md`. No plan, no gate. Open tasks
are sent back to you. Once every task is ticked it looks at Git and the gatr record once:
the work must be committed, and a lint or test run must have passed. After that it leaves
the session alone until the next plan.

1. When the user agrees to a plan, or to work of several steps, make the list before
   you start. The message at the start of the session has the exact `init` command and
   the file's path.
2. Run `init` again for a later plan in the same session: it asks for lint and commit afresh.
3. Write one `- [ ]` line per step, in the user's words, above the two lines `init` puts
   there: lint and tests pass, and your work is committed. Add steps they add later.
4. Tick a step when it is done and checked, not when it is started.

```markdown
# Done when
- [x] Fix the eye size on all three faces
- [ ] Pick the iris size
      blocked: needs your choice, 13 or 16 mm
- [x] Lint and tests run and pass
- [ ] My work is committed

waiting: Which remote should I push to?
```

| The list says | At Stop |
|---|---|
| no plan, so no steps on a list | you stop, silently |
| everything ticked, committed and linted | you stop, silently |
| open tasks | you are reminded of them and keep working |
| open tasks, and background work still running | you stop; the user sees what is open |
| `blocked: <why>` under a task | that task does not hold you; the user is told why |
| `waiting: <question>` on its own line | you stop, and the user sees the question. Take the line out once it is answered |
| the same tasks still open after three reminders | you stop, and the user is told **NOT DONE** |

When every task is ticked:

| It finds | Do this |
|---|---|
| files changed since the plan began and not committed | commit yours by name (`git add <file>`). Another agent's? Leave them, and add `not mine: <file or folder/>`, one per line; the user is told |
| code changed, and no lint or test run has passed since | `gatr run --tag lint -- <command>` from that folder. The project has none? Add `lint: none, <why>`; the user is told |
| the user said not to commit | untick that line and put `blocked: <why>` under it |

If the plan changes another project too, add `repo: <its folder>` so it is looked at as well.

It cannot tell whether the other steps were really done. That is on you: say so plainly when
something was not. Don't tick, block or delete a task to get past it, and never commit
another agent's files to make it quiet.

The script must stay this small. It never guesses who changed a file, and it does not read
messages, transcripts or commands. Doing that is what made the first version block people
over other sessions' work. When a rule misfires, remove the rule.
