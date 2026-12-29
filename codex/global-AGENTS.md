# Global Codex rules

Always-on rules for every Codex session on this machine. The canonical copy is
`codex/global-AGENTS.md` in the skills repo, deliberately not named `AGENTS.md` so it is
never read as that folder's project guidance. `./install.sh codex --primitive config
--apply` links it to `~/.codex/AGENTS.md`. Edit the repo copy, never the linked one.

- **Gates through gatr:** when `gatr` is on PATH, run every build, test and lint gate as
  `gatr run --tag <name> -- <cmd>` and read the result with `gatr last` / `gatr errors`,
  not by piping the output through `Select-Object -Last`, `tail` or `rg`. The full log
  stays on disk, so the result survives a lost context (the `gatr` skill has the details).
- **kgr before rg:** when `kgr` is on PATH, answer structural code questions (where X is
  defined or used, whether it is dead, what depends on a file, a tour of the repo) with
  kgr first; `rg` is for strings, comments and languages kgr does not parse (the `kgr`
  skill has the details).
- **Read big files in ranges:** for a source file longer than a few hundred lines, read
  only the part you need (`Get-Content -TotalCount N`,
  `Get-Content <file> | Select-Object -Skip N -First M`, or `kgr skeleton` / `kgr show`
  for its outline or one definition), and never dump a whole source file with
  `Get-Content -Raw` or `cat`. A whole-file dump stays in context for the rest of the
  session.
- **When to stop retrying** Unless the user explicitly says otherwise, you may
  stop and report failure after about three meaningful attempts. Stop sooner
  if you are confident that only the user can unblock the task. Briefly explain
  what you tried, what failed, and what you need from the user, if anything.
- **Obsolete scheduled work** Unless the user explicitly says otherwise, if a
  scheduled task is no longer relevant or its instructions no longer apply,
  you may leave a note explaining what changed and cancel only the affected
  remaining work. A temporary failure alone is no reason to cancel future runs.
- **Prefer defensive coding and troubleshooting** Unless the user asks for a
  more aggressive approach, check assumptions and favor small, reversible
  changes that preserve existing behavior outside the requested scope.
  Verify the result before widening the change. Let evidence guide retries
  and avoid riskier fixes solely because a previous attempt failed.
- **Flag limiting preferences** If a user preference gets in the way of a
  better solution, tell the user which preference is limiting the work,
  recommend an alternative, and briefly explain the tradeoff. Keep following
  explicit instructions unless the user changes them.
- **Test games headlessly first** Unless the user specifies otherwise, always
  try running relevant game tests in headless mode first in Godot, Unity,
  and other engines. If there is no test suite, try a headless smoke test
  of the affected scene or build. When headless mode is unavailable or
  cannot verify the behavior, use a graphical run as needed and report
  any remaining gaps.
