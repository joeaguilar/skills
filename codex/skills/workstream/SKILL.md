---
name: workstream
description: "Use for /workstream or $workstream to plan, rehearse, schedule, run back to back or resume multi-section work in Codex Desktop. Collect decisions up front, run one verified part per pickup and keep a clickable local tracker with evidence and handoffs. Skip ordinary one-turn edits and unrelated reminders."
---

# Workstream

Use a single writer across pickups. Desktop supplies the wake-up. The project tracker owns the route, claims, decisions and evidence. Read [the tracker protocol](references/tracker.md) for bundled Python commands. Run them yourself from the intended checkout. The owner can stay in chat or the browser.

## Choose the entry point

- **Status, review or resume** · Find the existing database named by the workstream or scheduled prompt. Inspect `status --full` first. Show open reviews or record explicit choices against the displayed version. Never initialize a tracker during recovery. Status alone is read-only.
- **Dry run** · Follow [the rehearsal instructions](references/rehearsal.md). Use a fresh simulation, a sample plan and a manual clock. Leave project files, commits, existing trackers and actual schedules untouched.
- **New workstream** · Gather decisions and preview coverage below. Planning alone does not start a schedule.
- **Scheduled wake or requested run now** · Go directly to pickup. Never repeat kickoff or register another schedule.
- **Continue a session** · Read the tracker and resume the pickup loop below. A session that stopped mid-route continues from its last recorded checkpoint.

## Front-load decisions

Read project guidance, issues, actual checkout and relevant artifacts. Work backward from the outcome. Order sections by dependency. Give each a stable ID, scope, verification, required evidence and individually testable parts. Separate human reviews from implementation.

Answer factual questions from the project. Reuse confirmed answers within scope. Ask material open questions together in chat using the available user-input tool, recommended choices first. Explain what each unlocks and what would wait. Cover the entire window, including later reviews, missing evidence, permitted changes, commits and fallback rules. Never treat a recommendation or silence as consent. Record actual answers in the tracker.

For each conditional review agree on observable checks, the work they release and any fallback. A successful rule records **Condition met**. Reserve **Approved** for an explicit human verdict on the current revision. Keep subjective feedback and required reviews open. For an unexpected question use only agreed fallbacks. Otherwise preserve progress, record the question and hold only affected work.

Use **scheduled with an end condition** by default, every 30 minutes until final review opens. Also support a named section, cutoff, verified-run limit, ongoing schedule or one run. Offer **session** when the owner stays in this chat: parts run back to back with no schedule and no cadence, until the route clears or holds at a review, or an optional section, run limit or cutoff stops it. Confirm the time zone and earliest applicable stop. Forecast reachable work, holds, available starts and slack including verification. If it cannot fit, recommend a narrower outcome or different window. Never silently extend the window.

## Start in Desktop

Check the workspace, existing workers, tools, test profiles and unattended permissions before kickoff. Interactive access does not guarantee scheduled access. Keep the checkout and branch stable across runs. For strict review preserve the worktree and stack of draft reviews, following project policy and explicit remote authorization.

For **Run once** or **Session**, activate without an automation and set `startAt` to the current time. For authorized recurring work use [Desktop scheduling](references/desktop.md) to create or update one in-chat heartbeat, verify it and bind its ID. A tracker click cannot create a Desktop task. Start immediately only if included in the agreed window.

## One pickup

1. Read current state and verify mode, project and schedule. On a live wake refuse a simulation database. Respect holds, pauses, active claims and the cutoff. Never release a claim based on age.
2. Call `pickup`. Only a fresh private ticket permits edits. Check the checkpoint against the actual files and branch. Read the frozen task, prior evidence, decisions, notes and next action. Never rely on chat memory, start parallel workers, skip dependencies or do a second part in one run.
3. Implement the claimed part. Keep notes added during the run queued. Honor pause or stop at a safe checkpoint. Run required project gates and capture proof of the user-facing result. Commit verified increments when authorized. Protect unrelated and unfinished work.
4. Record `finish` with checkpoint, result, evidence, only proven checks, addressed note IDs and a concrete next action. Use `block` if incomplete. Preserve evidence gaps. On interruption reconcile the workspace with the ticket before recovery.
5. Re-read status. In a session, go back to step 1 until `pickup` returns no ticket, then report the reason. For a new review link the proof, what to try and the exact question. Report material changes or blockers once. Stay quiet on unchanged checks. At the agreed end retire only this workstream's verified schedule. A finished schedule can still leave a human review open.
