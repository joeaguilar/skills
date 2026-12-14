# Tracker protocol

Use Python 3.10+ with the standard library. Resolve the scripts relative to this skill. Run from the intended project checkout. Keep a distinct, gitignored tracker folder per workstream in a stable writable location, outside paths that an undo might restore. Do not put working state, tickets or user answers in the skill. Each database is one plan; its absolute path is its identity.

The scripts and the tracker page are shared byte for byte with the Codex port, which also has scheduled modes (`until`, `scheduled`) driven by the Codex Desktop app. Claude uses `session` and `once` only.

## Plan

Write UTF-8 JSON. Use the actual absolute checkout for live work. Set `startAt` to now in the owner's time zone with its UTC offset; the explicit timestamp drives live eligibility even on systems without a time-zone database. `minutes` is required but only paces the simulated clock in a dry run.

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
    "mode": "session", "zone": "America/Chicago", "minutes": 30,
    "start": "09:00", "startAt": "2026-12-14T09:00:00-06:00",
    "cutoff": "", "cutoffAt": "", "until": "", "limit": 0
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

- Keep sections in dependency order. Work sections have one or more part labels. Review sections have no parts. Each section needs its own stable ID. Leave `questions` empty if none are needed. Keep one recommendation first in each option list. Ask the questions before `init`: activation accepts only answers listed in `options`, so add any free-text answer the owner gave through "Other" to that question's options before saving the plan.
- A rule runs only if the confirmed answer matches every `when` choice. Its proof keys name passed observations in the final results of direct dependencies. Use unique keys per source. Add a review's optional `"fallback":{"when":{"alternate":"Frames allowed"},"proof":["frames","input"]}` with the corresponding separate question. A fallback also requires the primary opt-in. Keep mandatory reviews free of rules.
- **`session`** runs parts back to back with no cadence and ends when the route clears. Optional stops, earliest wins: `until` names a section (a review stops on opening, a work section on verification), `limit` caps verified runs, and `cutoff` with `cutoffAt` closes the window at a local time. Leave unused stops as `""` or `0`. **`once`** ends the workstream after one verified part.
- Optionally supply `art` and `icon` filenames and an `accent` hex color. Point the server at a folder holding only shareable evidence and art. Use `media/clip.mp4` or `media/frame.png` as individual evidence entries to embed them. Keep raw logs and private data elsewhere.

## Commands

Here `ws` means `python -B <skill>/scripts/workstream.py`. Add `--db <absolute database>` to each command. For full history use `--full`. Read JSON from files with `--input <path>`. Write the payloads yourself; never ask the owner to use a terminal. Keep ticket payloads local.

1. `ws init --input plan.json` creates a new database. Add `--dry-run` for a simulation. Existing files are refused. If decisions change before activation, use a fresh draft. Never recreate a missing active tracker.
2. `ws forecast --input choices.json` takes `{"answers":{"gate":"After both checks"}}` and previews the optimistic route, manual holds and any run limit. Compare the holds with the requested stop yourself; a conditional branch can still fail. Use the same answers for activation. Include a replacement `schedule` object to adjust the stops.
3. `ws activate --input choices.json --version N` saves the confirmed kickoff. `session` and `once` take no `automation` field. A version conflict means read the state again.
4. `ws status --full` reads without editing. `ws pickup` issues at most one private ticket and an `active` packet. A packet without a new ticket is informational. Never use someone else's ticket.
5. `ws finish --input result.json` records the result and releases the claim. A valid result looks like this.

   ```json
   {"ticket":"from pickup","checkpoint":"branch and verified commit or snapshot",
    "result":"Matched the expected 12 rows and headers","evidence":["Report for this revision"],
    "checks":{"count":"12/12 rows in the fixture report","headers":"All 4 columns matched"},
    "addressed":[],"next":"Extract the archive and verify the CSV hash"}
   ```

   Use actual evidence. `checks` is a map of **passed** checks to observations or artifact references. Never enter a failure, missing proof or unchecked assertion there. Confirm the full rule against the final revision. The helper matches keys and requires nonempty observations; it cannot inspect the product or judge evidence. Include only resolved pickup `noteIds` in `addressed`. A late note can require a follow-up. A repeated finish is idempotent.
6. `ws block --input result.json` preserves an incomplete part with the question or failure in `result`, the checkpoint and the proposed resolution in `next`. Evidence may be empty. If a writer disappeared, reconcile files, commits and reports first. Only after verifying it is gone, use `ws recover --confirm-inactive --version N --input interrupted.json` with the block fields plus `reason` and no ticket.
7. `ws control --version N --input action.json` accepts `{"action":"note","id":"P01","text":"Keep UTF-8"}` or `change`, `undo`, `approve`, `pause`, `resume`, `stop`. Pause, resume and stop need no section. Submit `approve` only for an explicit owner verdict on an open review. Page clicks and chat use the same version checks. A stop while a part is active waits for its checkpoint.
8. Requests preserve files. Before acting on a change or undo, preview the affected sections, revisions and files in chat and confirm the exact scope. Keep a recovery copy. Perform only authorized file operations outside this helper. Record the resolution with `ws resolve --version N --input resolution.json` holding `id`, `result`, `checkpoint` and `confirmed:true`. This reopens the affected sections. Undo pauses pickups. Use `withdraw:true` to dismiss an unexecuted request at the owner's direction. To clear an ordinary block, record the actual answer or repair with `id`, `result` and `checkpoint`, then re-read the next packet.

## Interactive review

Serve the tracker with `python -B <skill>/scripts/workstream_server.py --db <absolute database> --port <unused port> --media <optional evidence directory>` as a background command, so the run loop continues. Omit `--media` when unused. It binds only to loopback. Give the owner the printed URL, linking directly to `#kickoff`, `#schedule`, `#handoff/2`, `#route/R1` or `#history`. Owner clicks (notes, approvals, pause, stop) land in the same database and show up at the next pickup. The tracker stays usable after the server exits; reopen the same database to resume review.
