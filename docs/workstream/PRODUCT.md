# Workstream tracker prototype

The [installed Workstream skill](../../codex/skills/workstream/SKILL.md) now has its own local tracker. The [Last Fare rehearsal](http://127.0.0.1:5598/#kickoff) uses separate SQLite state. Open its [schedule](http://127.0.0.1:5598/#schedule), [second pickup](http://127.0.0.1:5598/#handoff/2) or [Harrison review](http://127.0.0.1:5598/#route/R2). Choose New trial to try another answer in that simulation.

To reproduce the four-run example in a fresh directory, run `python -B docs/workstream/last-fare/rehearse.py --out docs/workstream/.local-rehearsal` from the repository root. This generates a receipt and four pickup files alongside the rehearsal database. Reopen the saved tracker with `python -B codex/skills/workstream/scripts/workstream_server.py --db docs/workstream/.local-rehearsal/rehearsal.sqlite3 --port 5598 --media docs/workstream/media` when the port is free. The commands are for maintainers. The owner can use the links above.

The sections below describe the earlier design prototype on port 5596. Its controls and stored decisions stay independent of the skill.

## Platform

One local, responsive document for a project owner reviewing an ongoing Codex workstream. The owner can check evidence and respond without a terminal, or bring a decision back to the chat. The two example projects retain their own art and colors in one layout.

## Interaction

- Open at the first unanswered review or question. A route link always opens its named step, even after a decision. Selecting a different step never starts work.
- Keep the review short. Lead with the result and a real artifact. Expand any check for what to try, what should happen and what was observed. A completed check describes the agent’s evidence. Only a person can approve.
- Asking for changes needs a reason. A note alone leaves a decision open. An answer settles a question without approving a build. Reopening preserves the earlier entry. Each decision applies to one item and evidence revision.
- History and the brief stay one click away. Reloading, switching projects and reviewing another step should preserve unfinished comments.

## Try a run

1. Open [The empty platform](http://127.0.0.1:5596/#fare/platform) or [All seven maps](http://127.0.0.1:5596/#sandusky/campaign). Select **Start work**. Keep the default schedule through final review, choose a different limit, run once or schedule until stopped.
2. Choose **Start simulation**. While Part 1 is running, select **Add note** on that section and queue a direction. Try **Pause** and then **Finish run**. The checkpoint saves with the note still queued.
3. Choose **Resume**. If a decision holds the next part, follow the waiting link and answer it. Choose **Next check** to see the note marked **Seen**, then **Finish run** for **Addressed**. On Last Fare, leave First footsteps open to see One live circuit become eligible while Car 5583 waits.
4. Use **Change** to preview a revision or **Undo** to review the checkpoint, add optional guidance and pause after confirmation. While a run is active, leave a note and wait for its checkpoint before undoing it.
5. To start over, finish any active run, open **Schedule** (or **Details** before starting) and choose **Reset simulation**. This restores the decisions before the first start, worker note, change or undo of this trial. Earlier activity stays in History.

**Add note** sends instructions to a future simulated worker. **Save comment only** keeps a review comment with the current evidence. See [execution design](EXECUTION.md) for the intended Desktop behavior.

## Stack and boundaries

This is a design exercise. The examples use real project snapshots with **illustrative** review requests, questions and queue states. No click modifies either game, changes a schedule, creates commits or approves production work.

Open [the tracker](http://127.0.0.1:5596/) for direct local saves. The Python server writes a separate append-only `.local/decisions.jsonl` file. Another session can read this file without access to browser storage. An approval alone never authorizes a merge, release or expansion of scope.

[tracker.html](tracker.html) also opens directly in a browser. That mode stores its own responses in the browser when available. Copy the summary into chat to hand off decisions. File and server histories stay separate. A connection failure in server mode keeps the draft and offers retry.

## Local setup

Run `python docs/workstream/prepare.py` to refresh the ignored media snapshots from the two adjacent checkouts, then `python docs/workstream/serve.py`. The prepared folder can be reused offline. The bundled HTML, CSS and scripts have no external dependencies.

Source material comes from Fight for Sandusky’s Sycamore tracker and playtest captures and Last Fare Campaign’s opening brief, route and P01 report. Clawdia’s milestone table informed the distinction between a finished run and accepted work. The real Last Fare P01 has no open review. The prototype deliberately adds one so a reviewer can try the sign-off flow.
