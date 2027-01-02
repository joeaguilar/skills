# CLAUDE.md

## What this is

The **canonical source for two parallel installable primitive distributions**: Claude payloads under `claude/` and Codex payloads under `codex/`. Skills remain the main primitive type, with `agents/`, `commands/`, and `workflows/` now managed as first-class roots. A root `install.sh` symlinks selected roots into global agent homes or local project folders.

Author **Claude** primitives in `claude/<primitive>/`; don't hand-edit installed copies under `~/.claude` or a target project's `.claude` directory. The Codex tree is a **separate, intentionally reworded port** — same intent, Codex phrasing (see "Two ports" below), not a byte copy.

## Layout

```
skills/                         (repo root)
├── install.sh                  unified installer: ./install.sh <claude|codex|both> [--apply]
├── validate-skills.sh          cross-tree parity + drift check
├── claude/skills/<skill>/SKILL.md     the Claude skill sources (28 after the 2026-10-24 prune, plus `council` on 2026-11-05, `task-for-review` on 2026-11-21, `workstream` on 2026-12-13 and `done-gate` on 2026-12-29)
├── claude/agents/  claude/commands/   optional Claude primitive roots
│                                      (commands/ also holds imported legacy commands)
├── claude/workflows/                  optional Claude-only primitive root: deterministic
│                                      multi-agent orchestration scripts (the Workflow tool).
│                                      No Codex counterpart — the Workflow tool doesn't exist
│                                      there, so this root is exempt from parity checks.
├── claude/mods/<mod>/                 Claude Code mods (function-hook plugins): `.claude-plugin/plugin.json`,
│                                      `hooks/`, `types/`. Claude-only, like workflows/. install.sh does not
│                                      link this root: its mods load once `claude/mods` is listed in
│                                      `CLAUDE_CODE_PLUGIN_DIRS` (the `env` block of ~/.claude/settings.json)
├── claude/archived/<root>/<name>      retired Claude skills, agents, commands and workflows, kept unedited. Outside the
│                                      installed roots, so no session loads them (claude/archived/README.md)
├── claude/wip/skills/<skill>/         unfinished drafts, likewise not installed (claude/wip/README.md)
├── claude/global-CLAUDE.md            canonical ~/.claude/CLAUDE.md (config primitive) — deliberately NOT
│                                      named CLAUDE.md so Claude Code never auto-loads it inside this repo
├── claude/settings.json               local slot for ~/.claude/settings.json (config primitive) — gitignored,
│                                      machine-specific; the installer adopts the live file into it on first run
├── claude/MODELS.md                    source of truth for the cost/intelligence/taste table + role bindings
├── claude/COMPLEXITY.md                grooming rubric: ticket complexity signals → tier → model route (benchmark-grounded)
├── claude/ADVERSARIAL-REVIEW-AND-RED-CHECKS.md  how-to behind the global review and red-check rules (read when they fire)
├── claude/scripts/models.sh           `table` (inject the live table) + `check` (drift gate, wired into validate-skills.sh §6)
├── claude/scripts/session-metrics.mjs weekly session efficiency from the local transcripts (cost, cache, gatr/kgr use,
│                                      red checks, review agents); test-session-metrics.mjs pins its counters
├── PLATFORM_ONLY.tsv                   intentional one-tree-only primitives (parity exemptions)
├── codex/
│   ├── global-AGENTS.md               canonical ~/.codex/AGENTS.md (config primitive): the always-on
│   │                                  gatr, kgr and read-in-ranges rules for Codex sessions
│   ├── skills/<skill>/SKILL.md + agents/openai.yaml   Codex ports
│   ├── agents/  commands/             optional Codex primitive roots (agents/ is empty since 2026-11-06)
│   ├── archived/                      retired Codex skills, role agents and commands plus manifest.json;
│   │                                  never installed or registered (codex/FLEET.md has the replacements)
│   ├── skills/.system/                Codex system skills (Codex-only)
│   ├── PARITY.tsv                      per-skill reconcile baseline (drift check)
│   ├── registry/  explorer/  scripts/  backups/
├── CLAUDE.md  AGENTS.md  COMPRESSION.md  statusline.sh  .gitignore
```

Global installs link roots such as `~/.claude/skills`, `~/.claude/agents`, `~/.claude/workflows`, `~/.codex/skills`, and `~/.codex/commands`. Local installs link the same roots into a target project's `.claude/` or `.codex/` directory. Skills produce artifacts **in target repos** (`itr` backlog, `sprint/{folder}/plan.md`, `STORY_STYLE.md`, `docs/ROADMAP.md`), never here.

## The skills

**Sprint suite — coached, human-in-the-loop (verbose by design):** `sprint` (plan), `blitz` (parallel-wave execution), `sprint-review` (review/triage), `roadmap` (`docs/ROADMAP.md`), `story-style` (`STORY_STYLE.md`).
**Autonomous / multi-agent execution:** `proof-campaign` (roadmap-bounded, evidence-first campaign), `rolling-campaign` (chains proof campaigns back-to-back across fresh contexts via an external headless driver), `crossfire-blitz` (blitz waves routed across Claude and GPT models, cross-reviewed), `gauntlet` and `crucible` (rubric-gated build/critique loops: pixels, or tests and metrics). `feature-build` (idea → spec → build in one sitting) and `forge-change` (one change from scout to a hardened commit) are the single-change tracks. `workstream` front-loads every decision, then runs a multi-section route one verified part per ticket against a local SQLite tracker with a review page; Claude runs it back to back in one session (`session` mode), Codex on a Desktop heartbeat. The 2026-10-24 retro archived the other modes — `overdrive`, `mission`, `scrum`, `dual-blitz`, `ninja-meiyaku`, `run-the-rivers-dry`, the `fastlane` router and `groom` (`claude/archived/README.md`).
**Standalone:** the CLI skills `itr` (file issues), `itr-snapshot` (track an `itr` export in git), `kgr` (codebase graph), `gatr` (verification gates), `ccq` (session history) and `gitea` (the self-hosted Gitea server); `codex-seat` (a GPT model as a subagent); `council` (three blind seats on three models vote one judgment call, with an optional non-voting jester); `alignment` (stress-test a plan), `spec-writer` (idea → spec); `rust-best-practices` and `typescript-best-practices` (language standards); `auto-versioning` (CI release tags), `impeccable` (UI design, sourced externally), `unity-bridge` (drive a live Unity Editor), `shell-prompt` (zsh prompt).
**Working mode — `task-for-review` (opt-in, goals with reasons, not phases):** shapes work for the human reviewer. It is on for a session when invoked, or for a project whose `AGENTS.md` carries its opt-in line, and while on it outranks conflicting commit, branch and PR instructions from other rules and skills. `SKILL.md` is one page of rules (one-line Conventional Commits in small slices, a worktree per stack under `.claude/worktrees/`, main reserved, stacked PRs, evidence from a real run, a reviewer-facing PR description); `stack.md`, `templates/` and four scripts beside it are read only when their step arrives: `preflight.sh` (read-only readiness check with `blocker:` / `warn:` lines), `seed.sh` (deterministic project seed, safe to re-run), `changelog.sh` (the PR's commit-and-file table from git) and `assets.sh` (evidence onto the orphan `review-assets` branch).
**Always on — `done-gate` (Claude-only):** a Stop hook reads the session's `done-when.md`. No plan, no gate; open tasks are sent back; a finished plan must be committed and have a passing lint or test run in gatr, checked once. It never guesses who changed a file (the agent writes `not mine:`) and never reads messages or transcripts. Keep it that way. `scripts/done-gate.mjs` handles SessionStart and Stop, and works only where those hooks are in `~/.claude/settings.json`. After a change there, run `node claude/scripts/test-done-gate.mjs` (`validate-skills.sh` §12).

**Always on — `codex-gate` (Codex-only):** `codex/scripts/codex-gate.mjs` runs from `~/.codex/hooks.json`. It stops three things and allows everything else: changing Docker (by command or through the NAS web page) before the owner replies `docker ok`, leaving files it patched uncommitted, and making a repo in `Documents\Codex`. Plans go through the same done-gate. It replaced Codex Guard, which refused a third of ordinary commands, so keep it small. After a change, run `node codex/scripts/test-codex-gate.mjs` (`validate-skills.sh` §13).
**The Dojo — one skill, `dojo` (autonomous, ninja-voiced, caveman register):** fifteen "blades", each slicing one task across subagents a different way, drawn with `/dojo <blade> <task>`. `claude/skills/dojo/SKILL.md` is the rack (catalog + composition), `FORGE.md` beside it is the authoring contract and the Meiyaku canon (`validate-skills.sh` §7), and each blade is `blades/<blade>.md`, loaded only when drawn. Composition lives in the rack, never in a blade file. Until 2026-10-24 each blade was its own skill (`claude/archived/skills/`, with the old `claude/archived/DOJO.md`).

## The workflows

`claude/workflows/*.js` are deterministic Workflow-tool scripts, not skills — they orchestrate fixed phases of `agent()`/`parallel()`/`pipeline()` calls rather than being interpreted by the main loop. Distinct from the sprint suite in that they trade the coached, per-story human touch for scripted repeatability, but they can still gate on a human: a script that must pause for approval simply stops and `return`s after the gated phase, and the caller resumes it later with `Workflow({scriptPath, resumeFromRunId, args})` — unchanged prior `agent()` calls cache-hit instantly, so only the newly-unlocked phase runs live. The root is empty today (a `.gitkeep` keeps it, so installs still link it): `sprint-blitz-review`, the first script, was archived on 2026-10-24 without ever having run (`claude/archived/workflows/`). The Workflow runs that do happen are skill assets (crucible's `assets/iteration.js`) or scripts written for the task at hand.

**Composed delivery workflows:** `forge-change` owns one explicit higher-order chain—read-only scout → focused implementation → adversarial duel → repair → verification → one local commit. It is not a blade, so the Dojo blade rule against sibling references and commits does not apply to its wrapper body.

## SKILL.md conventions

- **Frontmatter** = `name:` + `description:`. The `description` is the router's signal — list concrete **trigger** phrases *and* explicit **"Do NOT trigger"** routing to siblings. Mirror the density of the existing descriptions.
- **Body** = shared skeleton: title + intro, slash-invocation table, Roles & artifacts, numbered **Phases** (`Announce: Phase N — …`), Principles, Don't. Keep terminology consistent across siblings.

## Two ports, two registers

**Claude vs Codex (per-platform wording).** Codex ports are reworded for Codex (no `AskUserQuestion`, "Codex subagent", `AGENTS.md`/`CODEX.md` instead of `CLAUDE.md`). That difference is intentional — `validate-skills.sh` checks *set parity and drift*, not content equality. Edit Claude skills in `claude/skills/`; when a change needs to reach Codex, port it in `codex/skills/` (Codex wording) and refresh that skill's line in `codex/PARITY.tsv` with `./validate-skills.sh --parity-hash <skill>`. **Wrap Claude-only passages** — Codex launch mechanics, model routing, anything the Codex port does its own way — in `<!-- claude-only -->` … `<!-- /claude-only -->` (each marker on its own line): the parity hash skips them, so editing them never marks the port stale.

**The porting contract** (enforced by `codex/scripts/validate-codex-skills.sh`): every non-`.system` Codex skill needs an `agents/openai.yaml` alongside its `SKILL.md`, and the validator flags these Claude-isms as non-Codex references — `.claude/skills`, `AskUserQuestion`, `subagent_type`, `run_in_background`, `SendMessage`. Replace them with Codex-native user-input / subagent / background-session wording when porting.

**Intentional divergence (`PLATFORM_ONLY.tsv`).** Parity is the default, but the two trees may legitimately diverge in **both** directions — Claude carries legacy/native commands not yet ported, and Codex carries skills Claude can't run (e.g. image generation). Declare any such one-tree-only primitive in the repo-root `PLATFORM_ONLY.tsv` (`platform  root  name`) and `validate-skills.sh` exempts it from the parity check (agents/commands payloads listed there also skip the frontmatter lint, since they're imported as-is). To **graduate** a primitive to parity, add its peer in the other tree and delete its line from `PLATFORM_ONLY.tsv` — the validator then enforces parity for it again.

**Verbose vs caveman (per-skill density) — pick deliberately:**
- **Verbose** for coached, step-by-step skills (`sprint`, `blitz`, `sprint-review`, `roadmap`, `story-style`). The prose *is* the product. Don't compress.
- **Caveman-compressed** for autonomous skills loaded every run (the Dojo). Compress prose; preserve commands/thresholds/tables/guardrails byte-for-byte. Method: **`COMPRESSION.md`**.

## Machine setup (every machine that commits here)

Two **global** git settings live outside this repo, and one machine has already
missed both: the 2026-09-26 audit found 16 commits on `main` authored as
`me <me@josefaguilar.com>` — 11 between 2026-07-04 and 2026-08-08, then 5 pushed
to GitHub only on 2026-08-09..25, one with a message the hooks here reject. That
history was not rewritten (it is published on both remotes); the fix is per
machine, before the next commit:

1. **Identity** — every commit is authored *and* committed as
   `BlueSourBoy <joeaguilar@users.noreply.github.com>`, never `me@josefaguilar.com`:
   ```sh
   git config --global user.name "BlueSourBoy"
   git config --global user.email joeaguilar@users.noreply.github.com
   git config --show-origin user.name    # both must come from the global file;
   git config --show-origin user.email   # no --local override
   ```
   The name changed on 2026-10-03; commits made before then keep the earlier one
   and are not rewritten.
   Audit every repo on the machine with Git Pulse's identity audit, `/git-pulse identity`
   (a mod; read-only apart from a button that unsets a local override, and it never
   rewrites history). On a machine without the mod, run the four commands in
   `claude/archived/skills/git-identity-check/SKILL.md` by hand.
2. **Hooks** — the commit gates are the separate githooks repo, installed once per
   machine through a global `core.hooksPath`; this repo's `.githooks/pre-commit` is
   only the repo-local delegate that global hook calls. Clone githooks **beside this
   skills checkout** — same parent directory, so `<parent>/skills` and
   `<parent>/githooks` sit side by side on every machine, whatever `<parent>` is there:
   ```sh
   # from this repo's root
   git clone ssh://git@10.0.0.85:2222/blue/githooks.git ../githooks
   ../githooks/setup.sh                  # runs: git config --global core.hooksPath <parent>/githooks/hooks
   git config --global core.hooksPath    # verify it points at the sibling githooks/hooks
   ```
   They enforce Conventional Commits (`type(scope): summary` — `feat:queue-up skill`
   is rejected, `feat: queue-up skill` passes), secret/whitespace/size checks, and
   this repo's frontmatter gate (`validate-skills.sh --frontmatter-only`).
   **Every commit message here is one line**: `type(scope): summary`, no body and no
   trailers, and the scope is never left out — it names the work the commit belongs to
   (`fix(gitea): …`, `docs(codex-fleet): …`, `chore(mtg): …`). The hooks accept a missing
   scope and a body, so this rule is on the author. Keep the line within the hook's 72
   characters where it fits; what a body would have said goes in the changed files.
3. **Remotes** — `origin` (GitHub) and `gitea` both carry `main`. `git fetch --all`
   and merge before pushing, then push to **both**. Pushing to one remote only is how
   the August commits diverged; merge `ffad83a` (2026-09-26) reconciled them.
4. **Session metrics** (optional) — clone the private metrics repo beside this checkout, so
   `claude/scripts/session-metrics.mjs --record --push` lands each machine's rows in one place:
   ```sh
   # from this repo's root
   gitea clone claude-metrics ../claude-metrics
   ```

## Working here

- **Install/relink:** `./install.sh claude` (or `codex`/`both`). Dry-run by default; `--apply` to act; `--restore` to roll back. Use `--all-primitives` for `skills`, `agents`, `commands`, and `workflows`; use `--local /path/to/project` for project-scoped installs. `workflows` is Claude-only — selecting it (or `--all-primitives`) for `codex` is a no-op since `codex/workflows/` doesn't exist and isn't expected to. The opt-in `config` primitive (`--primitive config` or `--primitives …,config`) links individual home files instead of a directory root — for Claude, `global-CLAUDE.md` → `~/.claude/CLAUDE.md`, plus `MODELS.md`, `COMPLEXITY.md`, `ADVERSARIAL-REVIEW-AND-RED-CHECKS.md`, `settings.json`, and `statusline.sh` into `~/.claude/`; for Codex, `codex/global-AGENTS.md` → `~/.codex/AGENTS.md`. The global `CLAUDE.md` is authored in `claude/global-CLAUDE.md` (see Layout for why it is not named `CLAUDE.md`) and holds only always-on pointers — the routing rule points at `~/.claude/MODELS.md` and `~/.claude/COMPLEXITY.md`, and the review and red-check rules at `~/.claude/ADVERSARIAL-REVIEW-AND-RED-CHECKS.md`, which the same primitive links, so the data is read lazily instead of loaded into every session. It is **not** part of `--all-primitives`.
- **Validate after any skill change:** `./validate-skills.sh` — flags a skill present in one tree but not the other, any Codex port whose Claude source drifted past its `PARITY.tsv` baseline, and (§6) any skill whose inline model table drifted from `claude/MODELS.md`. Intentional one-tree-only primitives are exempted via `PLATFORM_ONLY.tsv` (see "Two ports"). `claude/workflows/` is exempt from cross-tree parity by design (see Layout), not via `PLATFORM_ONLY.tsv`.
- **Model values:** `claude/MODELS.md` is the single source of truth for the cost/intelligence/taste scores and the role→model bindings skills route by (bulk/generalist/taste/floor/…). Edit it, then `./validate-skills.sh` §6 names every skill table that now disagrees. Skills route by **role**, so a model swap is usually a one-line binding edit. A skill can inject the live table into its own context with `` !`claude/scripts/models.sh table` `` (dynamic context injection — re-reads MODELS.md each run, so it can't drift).
- **Preflight facts have one home:** `claude/skills/blitz/scripts/preflight.sh` is the only copy of the verify-gate detection table and of the tracker / sprint / dirty-tree / stale-ticket facts. `blitz`, `crossfire-blitz`, `sprint`, `proof-campaign` and `feature-build` read its `key: value` lines instead of restating the table. Its `--waves` mode computes blitz's conflict-free waves from `itr` (declared files, `blocked_by`, parents, tags) so the orchestrator no longer packs them by eye. Change detection there, run `claude/scripts/test-preflight.sh`, then copy the file over `codex/skills/blitz/scripts/preflight.sh` — `validate-skills.sh` §9 fails if the two differ or if any skill spells the Rust gate without `--all-targets`.
- **task-for-review scripts are shared, not ported:** `claude/skills/task-for-review/scripts/` and `templates/` are copied byte for byte into `codex/skills/task-for-review/`. Change them in the Claude tree, run `claude/scripts/test-task-for-review.sh`, then copy them over — `validate-skills.sh` §10 fails if the trees differ or the self-test fails. The scripts read tracker and verify-gate facts from blitz's `preflight.sh` instead of restating them.
- **workstream's engine is shared, not ported:** `claude/skills/workstream/scripts/` and `assets/` are copied byte for byte into `codex/skills/workstream/`. Change them in the Claude tree, run `python -B claude/scripts/test-workstream.py` (and `docs/workstream/last-fare/rehearse.py` for the Codex scheduled modes), then copy them over — `validate-skills.sh` §11 fails if the trees differ or the self-test fails. The SKILL.md and `references/` stay per-platform: Codex schedules pickups, Claude does not.
- Author Claude skills in `claude/skills/`; let `install.sh` link them — never author under `~/.claude`.
- **Session efficiency:** `node claude/scripts/session-metrics.mjs` prints one row per ISO week from `~/.claude/projects` (Workflow agents included): API-equivalent cost and cost per prompt, requests per prompt, cache hit rate, the subagent share of cost, tool errors, skill loads, how many gates went through `gatr`, kgr vs grep calls, red checks (`gatr run --tag red-…`) and review agents (the two global review and red-check rules firing), compactions, and whether gatr and kgr pay for themselves (tokens per gate run with its check-backs, the share of gate runs followed by a check-back or rerun, code lookups, kgr's share of them, tokens per lookup with the reads after it); `node claude/scripts/test-session-metrics.mjs` pins those counters. `--record` merges the rows into `sessions-<os>.tsv` in the private `claude-metrics` Gitea repo cloned beside this checkout (else `~/.claude/metrics/`), never this public repo; `--push` also commits and pushes that file, and `--combined` sums every machine's file per week without scanning. Transcripts are deleted after `cleanupPeriodDays` (90 here), so the record is the history; record at least that often. Prices are a table at the top of the script.
- **Retire or park a skill, never delete it:** `git mv` it to `claude/archived/skills/` (replaced, or no longer a skill) or `claude/wip/skills/` (unfinished). Neither folder is an installed root, so nothing in them is loaded; each folder's README holds its table and rules, and `validate-skills.sh` §8 fails if a name is in both a shelf and `claude/skills`.

## Primitive tree (capability-first)

The primitives form a dependency graph keyed on **capabilities**, not skill names — so a future Linear/Jira skill could satisfy `issue-tracker` the way `itr` does today. Cross-type dependencies are allowed: agents can require skills, skills can require agents or commands, and commands can require skills. `itr` provides `issue-tracker`; `kgr` provides `code-graph`; `sprint` recommends both and provides `sprint-planning`; `mission` provides `feature-delivery`; the one audit command provides `primitive-audit`. Since the Codex lean-fleet retirement of 2026-11-06 (`codex/FLEET.md`) the active entries recommend capabilities instead of requiring them, and the retired Codex skills, role agents and second audit command sit in `codex/archived/`, outside the registry. This graph is encoded in `codex/registry/` — `capabilities.yaml` and `skill-tree.{json,yaml}` (legacy filename, primitive-aware schema), which **must be kept in sync with each other**. `codex/explorer/` is a static web UI that renders the tree with tabs for skills, agents, commands, and future types, switches between Claude/Codex platform state, can scan selected folders for managed/unmanaged primitive payloads, and renders selected markdown sources.

## codex/ tooling

A Codex-compatible export: `codex/skills/` (ports + `.system`), optional `codex/agents/` and `codex/commands/`, `codex/registry/`, `codex/explorer/`, `codex/scripts/` (`skill-tree.js` primitive registry CLI, `validate-codex-skills.sh` deep checks, `link-codex-skills.sh` legacy skills installer), `codex/PARITY.tsv`. Edit the Claude source first, then re-port into the matching Codex primitive root (Codex wording) and update `PARITY.tsv` + the registry when a skill changes. See `AGENTS.md` for the full Codex-side workflow.

```bash
node codex/scripts/skill-tree.js validate        # registry consistency
node codex/scripts/skill-tree.js status --project /path   # a project's enabled primitives
node codex/scripts/skill-tree.js provider feature-delivery mission --project /path
node codex/scripts/skill-tree.js status --scope global    # global Codex primitive state
node --check codex/explorer/app.js && node --check codex/scripts/skill-tree.js   # after JS edits
python3 -m http.server 8765                      # serve repo-root installer at /
```

The browser installer is launched from the repo root at `http://127.0.0.1:8765/` so it can load both `claude/**` and `codex/**` payload markdown. Per-project primitive enablement lives in `.claude/project-primitives.json` or `.codex/project-primitives.json` inside the **target** project, never in canonical roots. Legacy project-skills manifests are still read for compatibility.

## Side ownership

Claude owns Claude-side files (`claude/**`, Claude-facing guidance, and Claude install/config behavior) and may edit shared repo-level files when the task requires it. Only a cross-platform edit into Codex-owned files (`codex/**` or Codex-only guidance/config) requires an explicit one-off user exception. Shared files such as `install.sh`, `validate-skills.sh`, `PLATFORM_ONLY.tsv`, and root docs are not cross-side edits; keep those changes minimal and relevant. Codex mirrors or ports its side separately in Codex wording unless the user grants that exception.
