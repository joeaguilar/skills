# Tracker protocol

Use Python 3.10+ with the standard library. Resolve the scripts relative to this skill. Run from the intended project checkout. Keep a distinct ignored tracker folder per workstream in a stable writable location, outside paths that an undo might restore. Do not put working state, tickets or user answers in the skill. Each database represents one plan and schedule. Use the absolute path as its identity.

## Plan

Write UTF-8 JSON. Required fields are shown below. Use the actual absolute checkout for live work. For the date and local UTC offset use the requested time zone on the intended day. The explicit timestamp drives live eligibility even on systems without a time-zone database.

```json
{
  "name": "Catalog",
  "title": "Export v2",
  "subtitle": "CSV and archive",
  "goal": "Deliver an importable catalog",
  "workspace": "C:/Projects/catalog",
  "delivery": "Local commits only. Keep the original export intact.",
  "checkpoint": "Record the exact branch, commit and any local changes here",
  "schedule": {
    "mode": "until", "zone": "America/Chicago", "minutes": 30,
    "start": "09:00", "startAt": "2026-12-14T09:00:00-06:00",
    "cutoff": "11:00", "cutoffAt": "2026-12-14T11:00:00-06:00",
    "until": "R2", "limit": 0
  },
  "questions": [
    {"id":"gate","prompt":"May packaging follow verified export?","why":"Releases P02.",
     "options":["After both checks","Wait for me"]}
  ],
  "sections": [
    {"id":"P01","title":"Export","needs":[],"review":false,"parts":["Write CSV"],
     "task":"Export active rows","verify":"Compare fixture count and headers"},
    {"id":"R1","title":"Import checks","needs":["P01"],"review":true,"parts":[],
     "task":"Check schema and count","verify":"Verify both against the fixture",
     "rule":"Package if count and headers match","when":{"gate":"After both checks"},
     "proof":["count","headers"]},
    {"id":"P02","title":"Package","needs":["R1"],"review":false,"parts":["Make archive"],
     "task":"Bundle the CSV","verify":"Extract and compare file hashes"},
    {"id":"R2","title":"Owner review","needs":["P02"],"review":true,"parts":[],
     "task":"Open the extracted CSV","verify":"Ask the owner to inspect two rows"}
  ]
}
```

- Keep sections in dependency order. Work sections have one or more part labels. Review sections have no parts. Each section needs its own stable ID. Leave `questions` empty if none are needed. Add a free-text answer to the allowed options before saving the plan. Keep one recommendation first.
- A rule runs only if the confirmed answer matches every `when` choice. Its proof keys name passed observations in the final results of direct dependencies. Use unique keys per source. Add a review's optional `"fallback":{"when":{"alternate":"Frames allowed"},"proof":["frames","input"]}` with the corresponding separate question. A fallback also requires the primary opt-in. Keep mandatory reviews free of rules.
- Omit unused targets with `"until":""`, cutoff with `"cutoff":""` and run cap with `"limit":0`. At least one must be set in `until` mode. A review target stops on opening, a work target on verification. Other modes are `once`, `scheduled` and `session`. A `session` runs parts back to back with no cadence and needs no stop: it ends when the route clears, and honors an optional `until`, `limit` or `cutoff`. Its cutoff ends the window but does not size the forecast, and `minutes` paces only the dry-run clock. For live starts, always supply `startAt` and include `cutoffAt` for a time limit. For a dry run only HH:MM values are needed.
- Optionally supply `art` and `icon` filenames and an `accent` hex color. Point the server at a folder containing only shareable evidence and art. Use `media/clip.mp4` or `media/frame.png` as individual evidence entries to embed them. Keep raw logs and private data elsewhere.

## Commands

Here `ws` means `python -B <skill>/scripts/workstream.py`. Add `--db <absolute database>` to each command. For full history use `--full`. Read JSON from files with `--input <path>`. Write payloads yourself, never ask the owner to use a terminal. Protect local ticket payloads.

1. `ws init --input plan.json` creates a new database. Add `--dry-run` to create a simulation. Existing files are refused. If decisions change before activation, use a fresh draft. Never recreate a missing active tracker.
2. `ws forecast --input choices.json` takes `{"answers":{"gate":"After both checks"}}`. It previews the optimistic route, manual holds and capacity. Compare holds with the requested target yourself. A conditional branch can fail. Use the same answers for activation. Include an optional replacement `schedule` object when adjusting the proposed window.
3. `ws activate --input choices.json --version N` saves a confirmed kickoff. For live recurring work also put the verified Desktop task ID in the top-level `automation` field. `once` and `session` take none. Activation itself never registers an automation. A version conflict requires reading current state again.
4. `ws status --full` reads without editing. `ws pickup` issues at most one private ticket and an `active` packet. A packet without a new ticket is informational. Never use someone else's ticket. A user-requested live pickup between checks may use `--manual`. It still respects the window, holds and active claim.
5. `ws finish --input result.json` records the result and releases the claim. A valid result looks like this.

   ```json
   {"ticket":"from pickup","checkpoint":"branch and verified commit or snapshot",
    "result":"Matched the expected 12 rows and headers","evidence":["Report for this revision"],
    "checks":{"count":"12/12 rows in the fixture report","headers":"All 4 columns matched"},
    "addressed":[],"next":"Extract the archive and verify the CSV hash"}
   ```

   Use actual evidence. `checks` is a map of **passed** checks to observations or artifact references. Never enter a failure, missing proof or unchecked assertion there. Confirm the full rule against the final revision. The helper matches keys and requires nonempty observations. It cannot inspect the game or judge evidence. Include only resolved pickup `noteIds` in `addressed`. A late note can require a follow-up. A repeated finish is idempotent.
6. `ws block --input result.json` preserves an incomplete run with the question or failure in `result`, the checkpoint and the proposed resolution in `next`. Evidence may be empty. If a writer disappeared, reconcile files, commits and reports first. Only after verifying it is gone, use `ws recover --confirm-inactive --version N --input interrupted.json` with the block fields plus `reason` and no ticket.
7. `ws control --version N --input action.json` accepts `{"action":"note","id":"P01","text":"Keep UTF-8"}` or `change`, `undo`, `approve`, `pause`, `resume`, `stop`. Pause, resume and stop need no section. Only submit an explicit owner verdict for an open review. UI clicks and chat use the same version checks. A stop while active waits for a checkpoint.
8. Requests preserve files. Before acting on a change or undo, preview affected sections, revisions and files in chat and confirm the exact scope. Preserve a recovery copy. Perform only authorized file operations outside this helper. Record resolution using `ws resolve --version N --input resolution.json` with `id`, `result`, `checkpoint` and `confirmed:true` after confirmation. This reopens affected sections. Undo pauses pickups. Use `withdraw:true` to dismiss an unexecuted request at the owner's direction. To clear an ordinary block, record the actual answer or repair with `id`, `result` and `checkpoint`. Re-check the next worker's instructions. Preserve finished schedules and start a separate continuation if needed.

## Interactive review

Serve the tracker with `python -B <skill>/scripts/workstream_server.py --db <absolute database> --port <unused port> --media <optional evidence directory>`. Omit both media arguments when unused. Bind only to loopback. Open the printed URL in Desktop. Link directly to `#kickoff`, `#schedule`, `#handoff/2`, `#route/R1` or `#history`. The SQLite tracker remains usable by workers after the server exits. Reopen the same database to resume review.
