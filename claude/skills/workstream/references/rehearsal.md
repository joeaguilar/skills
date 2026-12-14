# Isolated rehearsal

Use a fresh directory in the session scratchpad or under the workspace's gitignored scratch area. Check the intended output first. Do not read or change production state beyond any authorized source material. Skip real builds, commits, live trackers and real approvals. A dry run never verifies the project.

1. Follow the [plan protocol](tracker.md) with a sample plan and copied art. Ask the owner the important choices in one `AskUserQuestion` batch, labelled dry-run only, and reuse answers already given for this rehearsal.
2. Add optional `sample` entries per work section, one per part, with illustrative `result`, `evidence`, `checks` and `next`. A missing fixture cannot prove a conditional check. Use one local sample day (HH:MM times only). Initialize with `init --dry-run` and confirm `dry` before any action.
3. Run `forecast`, then `activate` with the kickoff answers and `"mode":"session"`. Advance one step with `tick --version N`, or use `pickup` for the worker packet and then `tick` to simulate the finish. Queue a sample note between pickup and finish, read the state in a fresh process, and check that the note moves to the next eligible pickup.
4. Continue to the requested stop, a manual hold or the number of steps the demonstration needs. Never loop on an unchanged hold. Keep a durable copy of the receipt before offering interactive replay. Serve only the simulation database on an unused local port and link the kickoff, schedule, handoff and open review.
5. State which outcomes are hypothetical and which tracker behaviors were exercised. A new trial resets only that simulation.

The repository keeps one reproducible example at `docs/workstream/last-fare/` (`python -B docs/workstream/last-fare/rehearse.py`): four runs with sample answers, a failed clip and a fallback. It uses the Codex `until` mode, so it shows the review rules rather than session pacing.
