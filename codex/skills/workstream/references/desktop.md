# Desktop scheduling

Use the Desktop app's local automation tool, `automation_update`. Inspect its current schema. Keep a single heartbeat in the existing project chat. A standalone task starts separate chats and needs a separate user request. Do not create an OS timer, self-launching process, second writer or per-section schedule.

1. Confirm one-shot versus repeating intent, project, time zone, cadence, target and limits. For local work the machine must be awake, Desktop running, project accessible and unattended tools allowed. Exercise the plan and forecast first. Avoid relying on future permission prompts. If access is missing, narrow the plan or record the gap.
2. Check the saved ID and existing schedules for a matching assignment. Reconcile an interrupted setup before creating another. If there is an overlapping worker in the checkout, resolve ownership first. Preserve unrelated schedules. For one run use the tracker only.
3. When the owner starts recurring work, create or update one active in-chat heartbeat with the agreed cadence. Put the stable project, absolute database path and stop conditions into the prompt below. Use the Desktop tool's supported cadence. If unavailable or unconfirmed, leave the draft unscheduled and state why. Never claim a local file registered a schedule.
4. View the returned task and verify identity, destination, status, cadence and prompt. Record its ID with `activate`. Reconcile or suspend a newly created unbound heartbeat if activation fails. On an immediate start, take the first pickup in this chat. Later checks call the identical worker path. Keep the task and saved schedule consistent on edits.
5. Check the end condition before a claim and after recording the result. Missed windows do not authorize catch-up batches. Idle checks can consume tokens and do not count toward the verified-run limit. Tracker pause leaves the heartbeat available for the next Resume. A Desktop pause must be resumed in Desktop.
6. At a confirmed stop, limit, completed workstream or cancellation, prevent further claims, disable the matching automation and verify the result. If retirement fails, retain the stop in the tracker and report the mismatch. Keep prior evidence and any review requiring a person.

## Recurring prompt

Replace the bracketed fields. Keep the prompt short and visible.

> Use $workstream for [name] in [absolute checkout]. Read the live tracker [absolute database] and project instructions. Check every [interval] starting [local start and zone]. Stop [precise conditions, earliest wins]. Exit quietly on an unchanged hold, active claim or pause. Never edit on a draft, simulation, wrong checkout or missing ticket. Claim at most one eligible section or verified part, honor the saved delivery policy and use only confirmed decisions and fallbacks. Verify the result, save the checkpoint, evidence and next action, then release the claim. Report new reviews, material results or blockers once. At the agreed end, summarize and disable only this heartbeat. Keep human verdicts open.

See [Desktop scheduled tasks](https://learn.chatgpt.com/docs/automations?surface=app) for availability and permissions.
