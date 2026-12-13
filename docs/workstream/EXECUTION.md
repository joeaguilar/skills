# Workstream execution in Codex Desktop

**Plan the whole window in chat. Schedule one recurring check. Pick the next section from the tracker at run time.** Each worker finishes with enough evidence and instructions for a fresh worker to continue.

The [tracker prototype](http://127.0.0.1:5596/#fare/platform) simulates the choices below. It has no connection to a Desktop scheduler or to either game's files.

## Three ways to start

| Start mode | What it does |
| --- | --- |
| Scheduled with an end condition (default) | Check every 30 minutes until final review opens. Other limits include a chosen section, a time of day or a number of finished runs. |
| Scheduled | Keep checking while work remains, until stopped or accepted. Waiting on a decision keeps the schedule available. |
| Run once | Take one eligible section or one independently verifiable part and stop. |

The example clock starts at 9 AM. **Start simulation** checks for work immediately. **Finish run** moves the sample clock forward ten minutes and records a simulated checkpoint. **Next check** advances to the next scheduled opportunity. The clock stays still between clicks. A check with no eligible work does not use up a run. A schedule that reaches its end condition leaves any outstanding reviews for you.

The simulated worker reads queued notes and records a sample result. It does not evaluate the content of instructions or produce fresh game evidence. The remaining sections describe the design for a future Desktop worker.

## Agreed execution rules

1. **One section per run.** If it is large, deliver one independently verified part, record the remainder and wait for the next run. Do not fill leftover time by starting another section.
2. **Hold only dependent work.** Each required review names what it gates. Other sections remain eligible, one at a time. A final sign-off may gate the whole workstream.
3. **Freeze instructions at pickup.** New section notes never redirect a running section. Save them for the next check, including when that run is about to finish the section. Pause, stop and cancellation remain separate execution controls.
4. **Ask together before scheduling.** Read the whole route, recommend answers in chat and save confirmed choices in the tracker. Reuse an answer as long as its assumptions still hold.
5. **Let the owner set a pass condition per review.** Release only the named dependencies when the agreed evidence satisfies it. Preserve manual review wherever required.
6. **Use agreed fallbacks.** If an unexpected decision has no applicable rule, record the question, hold affected work and continue independent work at later pickups.

## Before the first run

Read the project instructions, brief, existing decisions, current checkout, issues and evidence. Walk backward from the requested end condition. For each section, identify the input it needs, the proof it will produce and the next section that depends on it. Split oversized sections at testable checkpoints. Look ahead through later reviews even if the first run is obvious.

Resolve factual questions from the project. Group the remaining choices into one short chat prompt, ordered by how much work they unlock. Include the recommendation, alternative, consequence of deferring and which sections each answer covers. Keep existing decisions visible without asking again. Save the owner's choices, source, scope and revision before scheduling. Silence leaves recommendations unconfirmed.

### Example kickoff in chat

The following is illustrative. It uses the Last Fare prototype, where the saved P01 approval and Q1 kiosk answer already exist.

> **Goal** · Reach the Harrison review in four runs. Start at 9 AM Chicago time and check every 30 minutes. Stop when the review opens or at 11 AM, whichever comes first.
>
> **Already decided** · Keep the lit kiosk sign. P01 is approved for this revision.
>
> **First footsteps** · May Car 5583 proceed if every survivor reaches the train by both routes, the warning is visible with sound off, and the report and clips are attached? I recommend yes. Keep the pacing question for your playtest. Otherwise Car 5583 waits for you.
>
> **Missing evidence** · If video capture fails, may a sequence of timestamped frames plus a passing input test count for this warning? I recommend using that fallback for the visual warning only. Keep audio timing open if it cannot be demonstrated.
>
> **Delivery** · I recommend local commits for verified parts, with no pushes or new merge requests. Keep Harrison as your required review. Start with these choices or tell me what to change.

For a longer window, include each later decision that can affect that window in the same batch. Where a decision genuinely needs the result, ask whether the owner wants to set a measurable condition or see the evidence first. An explicit request to review personally remains binding.

### Show how far the schedule can get

Preview the route using the same eligibility rules as pickup. Show the first action, reachable parts, earliest unresolved decision, independent work, expected evidence and the requested stopping point. Show both the success path and what happens if a condition fails. Compare the number of eligible runs with the available start times. Reserve time to verify and write the handoff. If the plan cannot fit, recommend a smaller milestone or a different window before scheduling. Never silently reduce scope, relax checks or extend a cutoff.

| Hypothetical Last Fare kickoff after P01 | Eligible work in order | First decision that leaves no work ready |
| --- | --- | --- |
| No kiosk answer | P02 part 1 | Q1 after 1 run |
| Kiosk answered, R1 requires the owner | P02 parts 1 and 2, P04 | R1 after 3 runs |
| Kiosk answered and the R1 condition passes | P02 parts 1 and 2, P03, P04 | R2 after 4 runs |
| Every intermediate review is eligible for a rule and all four pass | Two P02 parts, then P03 through P09 | R5 after 9 runs |

These counts come from the prototype dependencies. They assume no retries, late changes or missed checks. The last row assumes the owner explicitly delegated all four intermediate decisions. Subjective feedback can remain open.

For the example above, the owner would see this forecast before starting.

> **Harrison is reachable if First footsteps passes.** Four possible starts, four parts, no spare run. If the warning cannot be verified, three parts can finish and Car 5583 will wait. For one retry, I recommend starting at 8:30 AM or extending the window to 11:30 AM.

If the requested outcome is unreachable, ask for the missing decision or offer the reachable subset in that same kickoff. If the owner has already allowed partial progress, record the constraint and proceed within that limit. A clock deadline is a limit on work, never a guarantee of completion.

### Keep decisions and evidence separate

| Record | When to use it | Effect |
| --- | --- | --- |
| Answer | The choice is known now, such as the kiosk clue. | Supply it to every covered section. |
| Pass condition | The owner specifies the evidence that may release a particular dependency. | Record **Condition met** with the rule version, tested revision, actual observations and evidence links. Release only the named dependency. |
| Owner review | A judgment requires seeing or playing the result. | Present the evidence and wait for a verdict on that revision. Only an explicit human verdict records **Approved**. |
| Fallback | A named event has an agreed response and narrow limits. | Apply it only when the trigger matches. Record what happened, which rule applied and the remaining limits. |

An exception, missing proof, conflicting instruction or changed requirement cannot pass by default. A revision invalidates only affected evidence and decisions. A rule already agreed for that scope may be tested again on fresh evidence. A rule cannot authorize a wider scope, bypass required code review, grant operating-system permissions or convert an external action into an authorized one.

## How Desktop schedules work

Use one recurring **heartbeat** in the workstream's project chat. The chat carries discussion. A durable project record supplies current state to every run. A manual run, a scheduled run and recovery all use the same claim process. When adopting a project with an existing automation, resolve any overlapping assignment before enabling another writer.

1. **Preflight the real checkout.** Confirm the task is attached to the intended project. Check the stable tracker path, worktree, branch, available tools, test profiles, artifact directory and configured permissions. Rehearse a read-only pickup and the necessary safe verification steps. Surface anything that needs interactive access before starting. An interactive success alone cannot prove unattended access.
2. **Start from chat.** Once the owner asks to start, save the plan and its end condition. For scheduled modes, use Desktop's `automation_update` to create or update one heartbeat in that chat. Read it back and verify its target, status and cadence. Save the automation ID. On retry, reconcile the saved ID and existing task before creating anything. A tracker click can record intent. The browser cannot independently register or wake a Desktop task.
3. **Choose the first pickup.** For an immediate start, the current chat takes the first claim through the same worker path. For a later start, enforce the start time before any claim. Run once takes one claim and creates no recurring task. The suggested interval is 30 minutes. A project can use a different interval. Keep the time zone, earliest start, run limit, cutoff and review target explicit.
4. **Check at each wake.** Read the current record and clock before doing development. Stop on a terminal condition. Exit quietly on a pause, active claim, early or duplicate wake, or unchanged hold. Skip missed opportunities. No catch-up batches. Empty checks never consume a completed-run allowance. Recheck the cutoff and eligibility inside the claim transaction.
5. **End deliberately.** Record the reason and any remaining work before disabling the matching heartbeat. Verify the change. If Desktop cannot confirm it, retain the local stop and report the mismatch once. A finished window, a review ready for inspection and a fully accepted workstream are distinct outcomes. A review target stops when its packet is ready. A section target follows its agreed definition of done.

For a 30-minute cadence, Clawdia's 25 minutes for work, verification and handoff leaves a five-minute margin. Treat this as an estimate to adjust for the project. Skip a pickup if the remaining window cannot accommodate a useful verified part. If a run risks overrunning, stop taking on work and preserve its current state. Never mark incomplete verification as passed to meet the clock.

### What the recurring prompt would say

> Use `$workstream` for the saved workstream in this project. Open its recorded tracker and read the current schedule, decisions and last checkpoint. Respect pauses, dependencies, active claims and the agreed stop conditions. Take at most one ready section or verified part. Work from its saved instructions, verify it and save the result, evidence and next action before releasing the claim. Apply only confirmed conditions and fallbacks. Report a new decision, material result, failure or end of schedule once. Stay quiet when nothing changed. At the agreed end, stop further pickups and retire this schedule.

Insert the actual workstream ID and stable tracker location in the saved prompt. Keep changing section assignments in the tracker. This is a prompt design for the future skill.

## What the next worker receives

Use one project-local record shared by the tracker and worker. A small SQLite database like Last Fare's is a good fit for the live version. Keep it in a stable, writable project location outside files that Undo can restore. Store evidence by immutable run and revision. The browser can close. The next worker must be able to resume even with an empty chat history. If the record is missing or unreadable, stop and report it once. Never initialize a replacement during pickup.

On pickup, read the current brief and project rules. Verify the checkout, branch and previous checkpoint against the real files. Reconcile any interrupted claim first. In one transaction, recheck the schedule and holds, select one eligible item, issue a unique claim and freeze the included decisions and notes. A competing pickup loses the claim and exits. Hold the claim during work, never an open database transaction.

Prefer a required follow-up, then a ready unfinished part, then the first eligible section in route order. Recompute this from the newest decisions at every pickup. The last worker's suggested next action is useful context. A new hold or review can change it.

### Sample pickup for P02 part 2

| Field | What the worker reads |
| --- | --- |
| Identity | The first hour · P02 · part 2 of 2 · current plan revision and unique claim |
| Starting point | The exact checkout, branch and commit or snapshot from part 1, plus any preserved unfinished files |
| Verified so far | Direct route reaches the train. Read the attached route test and capture. Kiosk detour and muted cue remain unverified. |
| Instructions | Q1 chose the lit sign. The note added during part 1 asks for train audio before visible motion. Keep the warning readable with sound off. |
| Next action | Start from the saved platform fixture. Implement the detour and cue, then test both routes with all three survivors. |
| Decision boundary | Apply the saved R1 rule to this revision. Attach proof. Leave pacing for the owner. If proof is insufficient, hold P03 and leave P04 eligible. |
| Limits | Check the remaining time, permitted files, commit policy, required tests and permitted fallbacks. Stop after this part. |

At the end, write one result against the claim. Record the actual time, work completed, commit or snapshot, changed files, verification results, evidence links, unresolved issues, note IDs addressed, rule outcomes and the next concrete action. A partial result must distinguish verified work from unfinished edits. A blocked result names the decision, recommendation, affected sections and how to resume. Preserve unexpected changes and report conflicts rather than overwriting them.

Before releasing the claim, merge any newer events. Acknowledge only notes read at pickup that the result actually resolves. Save the result, dependent holds and claim release together. A repeated finish for the same claim must return the existing result without counting a second run. Check the end condition again. If a run failed after a commit, recover that commit and its evidence before attempting the work again.

## Commit and review policy

Agree on local commits once when starting the workstream. Commit verified increments when authorized and preserve unfinished work separately. For strict review, resume the same worktree and branch stack across runs, attach evidence to the relevant revision and keep any required merge review separate from product acceptance. Only perform remote actions covered by the project’s authorization. Record a pending permission or review instead of retrying indefinitely.

## What a section offers

| Action | Result |
| --- | --- |
| Leave a note | Attach context or guidance to this section for the next pickup. Keep the existing scope, files and approvals. |
| Request changes | Describe what should change and what must stay. Preview the effects on work, evidence and approvals. Confirm to keep the files and queue a revision. |
| Undo work | Preview what restoring a checkpoint would affect. Accept an optional note for the next pickup. Require confirmation, preserve a recovery copy, restore only the approved scope and leave work paused. |
| Reopen a decision | Revisit a verdict while preserving its history. No source changes. |

A future section accepts directions before its first run. A completed section can receive a note without triggering a rebuild. Offer a clear way to turn that note into a change request. Hide undo until there is recorded work to restore. Draft text never reaches a worker.

Every submitted note has a stable section ID and a timestamp. It starts **Queued**, becomes **Seen** when the worker records the version it read, and becomes **Addressed** only with a result or evidence. A conflict or scope question is **Needs you**. A clarification does not silently change previous acceptance criteria. The worker sees unresolved directions from previous runs alongside new notes.

## When new instructions arrive

At pickup, record the section ID, run ID and the last included note. When the run finishes, only acknowledge instructions actually read. Store the evidence revision separately. The worker can finish against the original instructions even if the owner has since added notes.

At the next scheduled check, look for unread notes before selecting work.

- **Upcoming section** — Keep guidance attached to that section until its worker picks it up. It does not jump the queue by itself.
- **Section still in progress** — Resume with the queued instructions and prior evidence. If the section has a dependency hold, show what must happen first.
- **Section finished before the worker saw the note** — Keep a visible pending follow-up. Resolve it against the result before starting newly dependent work. If already met, link the evidence. If it needs an in-scope correction, that correction counts as the next run’s one section. If it changes the approved scope or invalidates a verdict, present the change for confirmation. Never silently discard the note, auto-approve a result or redo accepted work.
- **Already accepted section** — Keep a later comment as context unless the owner requests a revision. A note alone never rolls back code or cancels approval.

A direction received in chat goes through the same section record. The tracker can say **Queued for next run** immediately, even while the current worker is busy. Use a short transaction for each action so the worker’s finish record and a new note can both be saved.

## Example morning with a conditional review

| Local time | What happens |
| --- | --- |
| 9:00 | The worker claims Roosevelt and records the instructions it received. |
| 9:12 | The owner adds “Let me hear the train before I see anything move.” The tracker shows the note as queued. |
| 9:21 | The worker commits a verified first part, attaches local evidence and stops. |
| 9:30 | The next run resumes Roosevelt, acknowledges the note and checks the cue with sound on and off. |
| 9:52 | The worker attaches the route tests and clips. It checks the audio note separately and records the evidence. The R1 condition passes. Pacing remains open for feedback. |
| 10:00 | The next worker takes P03, Car 5583. If the R1 condition were unresolved, it could take independent P04 instead. |
| 10:30 | With P03 verified, the worker takes P04, One live circuit. |
| After P04 | Both branches have evidence. The Harrison review opens and the schedule ends at the owner's requested target. Harrison remains unapproved. |

If a new question has no applicable fallback, save it once with the recommended answer and what it blocks. Finish any safe work in the current part, preserve a checkpoint and release the claim. Independent sections remain eligible on later checks. If every branch is waiting, report that once and respect the existing time limit.

## Controls and recovery

**Pause work** prevents new claims immediately. If a worker is active, show **Pausing** while it reaches a safe stopping point, preserves unfinished work and records the next action. Show **Paused** only after it releases its claim. **Resume** clears the manual hold without approving a review, answering a question or discarding a blocker.

Keep the Desktop schedule enabled during a tracker pause. Each scheduled check can read the queue and exit quietly. Those checks can still use tokens. Pausing the schedule in Desktop itself stops future checks, so a tracker click alone cannot wake it. Show the last successful check and the next expected one. Never imply a click started execution until a worker claims the section.

Only prepare a change or undo preview against a stable checkpoint. Confirm the exact preview, and refresh it if the affected state changes. A Git project can use a scoped revert. A project without Git needs a verified snapshot. Never discard unrelated edits. Keep the tracker and evidence outside any restored files.

If a run disappears with a claim outstanding, verify the worker is gone and reconcile actual files, commits and evidence before resuming. Elapsed time alone cannot release a claim. If a commit succeeded but recording it failed, recover the existing commit.

## Desktop constraints

The computer must be awake, the desktop app running and the workspace available for local work. Scheduled tasks normally use the default sandbox without an interactive approval prompt. Admin requirements can change approval behavior. If a scheduled run cannot capture a screen or access a remote, preserve the local result and name the missing evidence or action.

See [Scheduled tasks in Desktop](https://learn.chatgpt.com/docs/automations?surface=app) for in-chat scheduling, local execution and unattended permissions.
