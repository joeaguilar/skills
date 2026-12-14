---
name: workstream
description: "Plan and run multi-section work to completion in one sitting, one verified part at a time, against a local tracker that survives compaction, crashes and new sessions. Collect every decision up front, then pick up, build, verify and record each part back to back until the route clears, a human review opens or an agreed stop is hit; a later /workstream resumes from the tracker. Keeps a clickable local tracker page with evidence, handoffs and review controls. Trigger: `/workstream`, \"plan a workstream\", \"run this to the end one part at a time\", \"resume the workstream\", \"where is the workstream\", \"rehearse the workstream\", or a scheduled-style plan with sections, reviews and evidence. Do NOT trigger for a one-turn edit, for clearing an itr backlog in parallel (use /blitz), for a roadmap-bounded proof campaign (use /proof-campaign), for one change from scout to commit (use /forge-change), or for reminders and recurring jobs (use /loop or /schedule)."
---

# Workstream

One writer, one tracker, one verified part per ticket. The project tracker owns the route, claims, decisions and evidence; the chat does not. Claude runs the parts back to back in the current session (`session` mode), so no scheduler is involved: when a session ends, compacts or crashes, the next `/workstream` reads the tracker and carries on. Read [the tracker protocol](references/tracker.md) before the first command. Run the bundled Python yourself from the intended checkout; the owner stays in chat or on the tracker page.

| Invocation | Does |
|---|---|
| `/workstream` | Status if a tracker exists for this checkout, otherwise plan a new one |
| `/workstream <goal>` | Plan a new workstream for that outcome |
| `/workstream resume` | Read the tracker and continue the run loop |
| `/workstream rehearse` | Dry run on sample data ([rehearsal](references/rehearsal.md)) |

## Choose the entry point

- **Status, review or resume** · Find the existing database for this workstream (ask if more than one fits). Run `status --full` first. Show open reviews, or record explicit choices against the displayed version. Never initialize a tracker during recovery. Status alone is read-only; resume goes to the run loop.
- **Dry run** · Follow [the rehearsal instructions](references/rehearsal.md): a fresh simulation, a sample plan, the simulated clock. Leave project files, commits and existing trackers untouched.
- **New workstream** · Front-load decisions and preview the route below. Planning alone does not start work.

## Front-load decisions

Read project guidance (`CLAUDE.md`, `AGENTS.md`), the issue tracker, the actual checkout and relevant artifacts. Work backward from the outcome. Order sections by dependency. Give each a stable ID, scope, verification, required evidence and individually testable parts. Separate human reviews from implementation.

Answer factual questions from the project. Reuse confirmed answers within scope. Ask the material open questions together with `AskUserQuestion` (up to four per call, recommended choice first, labelled "(Recommended)"). Say what each answer unlocks and what would wait. Cover the whole run, including later reviews, missing evidence, permitted changes, commits and fallback rules. Never treat a recommendation or silence as consent. Record the actual answers in the tracker.

For each conditional review agree on observable checks, the work they release and any fallback. A successful rule records **Condition met**. Reserve **Approved** for an explicit human verdict on the current revision. Keep subjective feedback and required reviews open. For an unexpected question use only agreed fallbacks; otherwise preserve progress, record the question and hold only the affected work.

Default to `session` mode with no extra stop: the run ends when the route clears or holds at a human review. Offer a stop section, a verified-run limit or a cutoff time when the owner wants a shorter run, and `once` for a single part. Run `forecast` and show the route, holds and any limit before activating. If the route cannot fit the owner's limit, recommend a narrower outcome; never silently extend it.

## Start

Check the workspace, the branch, unrelated dirty files, the project's gates and the permissions the run will need. Keep the checkout and branch stable for the whole workstream. For strict review preserve the worktree and the stack of draft reviews, following project policy and explicit remote authorization. Activate with the confirmed answers and no automation ID; set `startAt` to the current time so the first pickup is not held. Offer the tracker page ([interactive review](references/tracker.md#interactive-review)) and start the run loop.

## The run loop

Repeat until `pickup` returns no ticket.

1. Read current state. On a live run refuse a simulation database. Respect holds, pauses, an active claim and any stop. Never release a claim based on age.
2. Call `pickup`. Only a fresh private ticket permits edits. Check its checkpoint against the actual files and branch. Read the frozen task, prior evidence, decisions, notes and next action from the packet, not from memory: the packet is the handoff even inside one session, because compaction drops detail. Never skip dependencies, start a parallel writer on the checkout or do a second part under one ticket.
3. Implement the claimed part. Notes queued during the part stay for the next pickup. Honor a pause or stop at a safe checkpoint. Run the required project gates and capture proof of the user-facing result. Commit verified increments when authorized. Protect unrelated and unfinished work.
4. Record `finish` with the checkpoint, result, evidence, only proven checks, the addressed note IDs and a concrete next action. Use `block` if the part is incomplete, and preserve evidence gaps.
5. Re-read status and go back to step 1. Report each new review once, with a link to the proof, what to try and the exact question. Stay quiet about unchanged holds.

When pickup returns no ticket, report why from `reason` and `phase`, and say what continuing takes:

- **`waiting`** on a review or block · the tracker is still live. Once the owner approves the review or the block is resolved, the next `/workstream` resumes the loop.
- **`paused`** · resume only on the owner's say-so, with `control` `resume`, then continue the loop.
- **`ended`** (route cleared, stop target, run limit, cutoff or owner stop) · the tracker takes no more pickups, even after a later approval. An open review can still be approved for the record. To go further, plan a separate continuation: a fresh tracker that starts from this one's checkpoint and leaves this one intact.

A stop target set on a review therefore ends the run when that review opens. Suggest no stop target when the owner wants to approve a review and carry on.

## Recovery

If the session died mid-part, the tracker still holds the active claim and its ticket is gone. Reconcile the workspace first (files, commits, reports against the claim's checkpoint). Only after confirming no other session is still writing, record `recover --confirm-inactive` with the block fields and a reason, then resolve the block and continue the loop.

## Principles

- **The tracker is the memory.** Each pickup is a fresh start from the packet; nothing depends on the chat surviving.
- **One part per ticket.** Small verified increments are what make stopping and resuming safe.
- **Proof, not claims.** `checks` holds only passed observations; a missing check stays missing.
- **Decisions before work.** The run never invents an answer the kickoff did not record.

## Don't

- Don't create a scheduler, cron job, `/loop` or cloud task for a workstream. It runs in the session; resuming is a new `/workstream`.
- Don't initialize a new tracker to replace a missing or broken one; report it.
- Don't record an approval the owner did not give, or a check that did not pass.
- Don't let a subagent or second session write to the checkout while a claim is active.
