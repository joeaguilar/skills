#!/usr/bin/env node
// Self-test for claude/skills/done-gate/scripts/done-gate.mjs. Each case builds a real git repo
// in the temp folder and talks to the hook the way Claude Code does (JSON on stdin).
// Cases run in parallel shards. The temp repos are left behind; nothing here deletes files.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const GATE = path.resolve(path.dirname(SELF), "../skills/done-gate/scripts/done-gate.mjs");
const SHARDS = 6;
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "done-gate-test-"));
  const w = { dir, repo: path.join(dir, "repo"), id: "sess-" + path.basename(dir), log: path.join(dir, "t.jsonl") };
  for (const d of ["repo", "tmp", "gatr/repo-1"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const env = { ...process.env, TEMP: path.join(dir, "tmp"), TMP: path.join(dir, "tmp"), TMPDIR: path.join(dir, "tmp"), DONE_GATE_STATE: path.join(dir, "state"), DONE_GATE_GATR: path.join(dir, "gatr"), CLAUDE_CODE_SESSION_ID: w.id };
  w.git = (...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/none", "-c", "core.autocrlf=false", "-c", "protocol.file.allow=always", ...a], { cwd: w.repo, encoding: "utf8" }); if (r.status) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  w.write = (f, t = "x\n", root = w.repo) => { const p = path.join(root, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); return p; };
  w.hook = (e) => { const r = spawnSync("node", [GATE, "hook"], { input: JSON.stringify({ session_id: w.id, cwd: w.repo, transcript_path: w.log, ...e }), env, encoding: "utf8" }); return JSON.parse(r.stdout); };
  w.cli = (c) => spawnSync("node", [GATE, c], { cwd: w.repo, env, encoding: "utf8" });
  w.tool = (name, input) => fs.appendFileSync(w.log, JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", name, input }] } }) + "\n");
  w.edit = (f, t) => { const p = w.write(f, t); w.tool("Edit", { file_path: p }); return p; };
  w.say = (prompt) => w.hook({ hook_event_name: "UserPromptSubmit", prompt });
  w.stop = (x = {}) => w.hook({ hook_event_name: "Stop", ...x });
  w.list = (t) => { const f = w.cli("init").stdout.trim(); fs.writeFileSync(f, t); return f; };
  w.gatr = (tag, cmd, exit, x = {}) => { const d = new Date(Date.now() + (x.ago ? -x.ago : 0)); fs.writeFileSync(path.join(dir, "gatr/repo-1", `${Date.now()}_${tag}.meta.json`), JSON.stringify({ tag, cmd, exit, started: d.toISOString().slice(0, 19).replace(/:(\d\d):/, "-$1-") + "Z", project_path: "\\\\?\\" + w.repo, tail: x.tail || [] })); };
  w.commit = (m = "feat(x): y") => { w.git("add", "-A"); w.git("commit", "-qm", m); };
  w.git("init", "-qb", "main"); w.write("a.txt", "a\n"); w.write(".gitignore", "*.png\nnode_modules/\n"); w.commit("chore(x): start");
  w.begin = () => w.hook({ hook_event_name: "SessionStart", source: "startup" });
  return w;
}
const started = () => { const w = world(); w.begin(); return w; };
const blocks = (r, re) => { if (r.decision !== "block") throw new Error("expected a block, got " + JSON.stringify(r)); if (re && !re.test(r.reason)) throw new Error(`expected ${re} in:\n${r.reason}`); };
const passes = (r, re) => { if (r.decision === "block") throw new Error("expected a pass, got:\n" + r.reason); if (re && !re.test(r.systemMessage || "")) throw new Error(`expected ${re} in: ${r.systemMessage}`); if (/broke/.test(r.systemMessage || "")) throw new Error(r.systemMessage); };

// ---- it is not optional ----
test("a session that only talked is let through", () => { const w = started(); w.say("What is a mutex?"); passes(w.stop()); });
test("an edit with no checklist is sent back", () => { const w = started(); w.say("Fix the typo"); w.edit("a.txt", "b\n"); blocks(w.stop(), /Write done-when\.md/); });
test("a shell-made change with no checklist is sent back", () => { const w = started(); w.write("a.txt", "b\n"); w.tool("Bash", { command: "node build.js" }); blocks(w.stop(), /Write done-when\.md/); });
test("an edit by a subagent counts", () => { const w = started(); const p = w.write("a.txt", "b\n"); const d = path.join(w.dir, "t/subagents"); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(w.log, ""); fs.writeFileSync(path.join(d, "agent-1.jsonl"), JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: p } }] } }) + "\n"); blocks(w.stop(), /Write done-when/); });
test("asking for a commit needs a checklist even when nothing was edited", () => { const w = started(); w.say("Please commit the changes"); blocks(w.stop(), /asked for specific work/); });
test("an empty checklist does not count", () => { const w = started(); w.edit("a.txt", "b\n"); w.list("# Done when\n"); blocks(w.stop(), /checklist is empty/); });
test("the reply says 'These are the unfinished steps'", () => { const w = started(); w.edit("a.txt", "b\n"); w.list("- [ ] Paint the shed\n"); blocks(w.stop(), /These are the unfinished steps:\n\n1\. Paint the shed\n\s+- not ticked/); });

// ---- the user's own words ----
test("a request to commit that the list leaves out is caught", () => { const w = started(); w.say("Fix it, then please commit the changes when finished"); w.list("- [x] Fix it\n  evidence: opened the page and it is fixed\n"); blocks(w.stop(), /Missing step: commit/); });
test("a mid-turn request is caught", () => { const w = started(); w.say("Fix it"); fs.appendFileSync(w.log, JSON.stringify({ type: "attachment", timestamp: new Date().toISOString(), attachment: { type: "queued_command", prompt: "also commit all of it", commandMode: "prompt", origin: { kind: "human" } } }) + "\n"); w.list("- [x] Fix it\n  evidence: opened the page and it is fixed\n"); blocks(w.stop(), /Missing step: commit/); });
test("a task notification is not the user", () => { const w = started(); fs.appendFileSync(w.log, JSON.stringify({ type: "attachment", timestamp: new Date().toISOString(), attachment: { type: "queued_command", prompt: "commit all of it", commandMode: "task-notification", origin: { kind: "task-notification" } } }) + "\n"); passes(w.stop()); });
test("each line of a plan has to be in the list", () => { const w = started(); w.say("Do this:\n1. Test the changes in one batch\n2. Render all three faces\n"); w.list("- [x] Render all three faces\n  evidence: saw all three rendered side by side\n"); blocks(w.stop(), /Missing step: Test the changes in one batch/); });
test("a question about commits is not a request", () => { const w = started(); w.say("Why did the last run not commit?"); passes(w.stop()); });
test("quoted words are not a request", () => { const w = started(); w.say('The script reads "commit the changes" and checks it'); passes(w.stop()); });
test("skip needs a reason, works with one, and is shown", () => { const w = started(); w.say("please commit it"); w.list("- [x] Look at it\n  evidence: read the whole file twice\nskip: please commit it\n"); blocks(w.stop(), /needs a reason/); w.list("- [x] Look at it\n  evidence: read the whole file twice\nskip: please commit it — the user took it back\n"); passes(w.stop(), /skipped: please commit it/); });

// ---- commit: every way work can be left behind ----
const commitCase = (name, setup, re) => test("commit: " + name, () => { const w = started(); setup(w); w.list("- [x] Commit the changes\n"); blocks(w.stop(), re); });
test("commit: a clean tree with a new commit passes", () => { const w = started(); w.edit("a.txt", "b\n"); w.commit(); w.list("- [x] Commit the changes\n"); passes(w.stop(), /1 checked/); });
test("commit: Dec 27 replay, a partial commit with the box ticked fails", () => { const w = started(); w.say("Please commit the changes when finished please and ty so much for your hard work today <3"); w.edit("a.txt", "b\n"); w.commit("feat(studio): checkpoint"); w.edit("src/faces7.py", "x\n"); w.edit("a.txt", "c\n"); w.list("- [x] Commit the changes when finished\n"); const r = w.stop(); blocks(r, /changed but not committed: a\.txt/); blocks(r, /new files never added: src\//); });
commitCase("changed file", (w) => { w.edit("a.txt", "b\n"); w.commit(); w.edit("a.txt", "c\n"); }, /changed but not committed: a\.txt/);
commitCase("staged file", (w) => { w.edit("a.txt", "b\n"); w.git("add", "-A"); }, /staged but not committed: a\.txt/);
commitCase("untracked file", (w) => { w.edit("new.txt"); }, /never added: new\.txt/);
commitCase("deleted file", (w) => { w.tool("Bash", { command: "mv" }); fs.renameSync(path.join(w.repo, "a.txt"), path.join(w.dir, "gone.txt")); }, /deleted but not committed: a\.txt/);
commitCase("nothing was ever committed", () => {}, /no commit has been made/);
commitCase("work hidden in a stash", (w) => { w.edit("a.txt", "b\n"); w.commit(); w.edit("a.txt", "c\n"); w.git("stash"); }, /new stash/);
commitCase("detached HEAD", (w) => { w.git("checkout", "-q", "--detach"); w.edit("a.txt", "b\n"); w.commit(); }, /detached/);
commitCase("merge in progress", (w) => { w.git("checkout", "-qb", "f"); w.edit("b.txt"); w.commit(); w.git("checkout", "-q", "main"); w.edit("c.txt"); w.commit(); w.git("merge", "--no-ff", "--no-commit", "f"); }, /a merge is still in progress/);
commitCase("change hidden with assume-unchanged", (w) => { w.edit("b.txt"); w.commit(); w.git("update-index", "--assume-unchanged", "a.txt"); w.edit("a.txt", "hidden\n"); }, /hidden from git status.*a\.txt/);
commitCase("ignored pictures made this session", (w) => { w.edit("b.txt"); w.commit(); w.write("review/before.png"); }, /gitignored.*review\/before\.png/);
commitCase("a second repo", (w) => { w.edit("b.txt"); w.commit(); const r2 = path.join(w.dir, "two"); fs.mkdirSync(r2); spawnSync("git", ["init", "-q"], { cwd: r2 }); w.tool("Write", { file_path: w.write("z.txt", "z", r2) }); }, /two: new files never added: z\.txt/);
commitCase("a new worktree", (w) => { w.edit("b.txt"); w.commit(); const t = path.join(w.dir, "tree"); w.git("worktree", "add", "-q", "-b", "g", t); w.write("q.txt", "q", t); }, /tree: new files never added: q\.txt/);
test("commit: build output in node_modules is not work", () => { const w = started(); w.edit("b.txt"); w.commit(); w.write("node_modules/x/i.png"); w.list("- [x] Commit it\n"); passes(w.stop()); });
test("commit: files dirty before the session still fail, and say so", () => { const w = world(); w.write("old.txt"); w.begin(); w.edit("b.txt"); w.git("add", "b.txt"); w.git("commit", "-qm", "feat(x): b"); w.list("- [x] Commit it\n"); blocks(w.stop(), /already uncommitted when the session began: old\.txt/); w.list("- [x] Commit it\nleave: old.txt — another session is editing it\n"); passes(w.stop(), /left uncommitted: old\.txt \(another session/); });
test("commit: leave cannot cover everything", () => { const w = started(); w.edit("a.txt", "b\n"); w.list("- [x] Commit it\nleave: * — not needed today\n"); const r = w.stop(); blocks(r, /covers everything/); blocks(r, /changed but not committed/); });
test("commit: 'do not commit' is not a commit step, and breaking it is reported", () => { const w = started(); w.say("Fix it but don't commit"); w.edit("a.txt", "b\n"); w.list("- [x] Fix it but don't commit\n"); passes(w.stop()); w.commit(); blocks(w.stop(), /has new commits/); });

// ---- push ----
const bare = (w, n) => { const p = path.join(w.dir, n + ".git"); spawnSync("git", ["init", "-q", "--bare", p]); w.git("remote", "add", n, p); return p; };
test("push: a commit that never left fails, a pushed one passes", () => { const w = world(); bare(w, "origin"); w.git("push", "-qu", "origin", "main"); w.begin(); w.edit("a.txt", "b\n"); w.commit(); w.list("- [x] Commit and push\n"); blocks(w.stop(), /origin\/main is at/); w.git("push", "-q"); passes(w.stop(), /1 checked/); });
test("push: 'both remotes' means both", () => { const w = world(); bare(w, "origin"); bare(w, "gitea"); w.begin(); w.edit("a.txt", "b\n"); w.commit(); w.git("push", "-q", "origin", "main"); w.list("- [x] Push to both remotes\n"); blocks(w.stop(), /gitea has no branch main/); });
test("push: an unreachable remote is not a pass", () => { const w = world(); w.git("remote", "add", "origin", path.join(w.dir, "nowhere.git")); w.begin(); w.edit("a.txt", "b\n"); w.commit(); w.list("- [x] Push it\n"); blocks(w.stop(), /could not ask origin/); });

// ---- gates ----
const gateCase = (name, setup, re) => test("tests: " + name, () => { const w = started(); w.edit("a.js", "1\n"); setup(w); w.list("- [x] All tests pass\n"); re ? blocks(w.stop(), re) : passes(w.stop(), /1 checked/); });
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
gateCase("never run", () => {}, /no tests run recorded/);
gateCase("green", (w) => { wait(1100); w.gatr("unit", "npm test", 0); }, null);
gateCase("red", (w) => { w.gatr("unit", "npm test", 1); }, /last exited 1/);
gateCase("green, then code changed", (w) => { w.gatr("unit", "npm test", 0); wait(2200); w.edit("a.js", "2\n"); }, /a\.js changed after/);
gateCase("one suite green, another red", (w) => { w.gatr("int", "pytest int", 1); wait(1100); w.gatr("unit", "npm test", 0); }, /pytest int.*exited 1/);
gateCase("a run that found no tests", (w) => { wait(1100); w.gatr("unit", "pytest", 0, { tail: ["collected 0 items"] }); }, /ran no tests/);
gateCase("a run from before the session", (w) => { w.gatr("unit", "npm test", 0, { ago: 3600e3 }); }, /no tests run recorded/);
test("a named gate proves a step no rule knows", () => { const w = started(); w.list("- [x] The faces are in proportion\n  gate: faces\n"); blocks(w.stop(), /no gatr run tagged "faces"/); w.gatr("faces", "python faces.py", 0); passes(w.stop(), /1 checked/); });

// ---- files, merges, tags, placeholders, messages ----
test("files: missing, empty, untouched, then written", () => { const w = started(); w.list("- [x] Write `docs/plan.md`\n"); blocks(w.stop(), /docs\/plan\.md does not exist/); w.write("docs/plan.md", ""); blocks(w.stop(), /is empty/); w.write("docs/plan.md", "hi"); passes(w.stop()); });
test("files: 'update' needs a change this session", () => { const w = world(); wait(50); w.begin(); w.list("- [x] Update a.txt with the results\n"); blocks(w.stop(), /a\.txt has not changed/); });
test("files: 'delete' means gone, 'move' means moved", () => { const w = started(); w.list("- [x] Delete `a.txt`\n"); blocks(w.stop(), /a\.txt still exists/); const v = started(); v.list("- [x] Move `a.txt` to `old/`\n"); blocks(v.stop(), /still in its old place/); });
test("merge and tag", () => { const w = started(); w.git("branch", "f/x"); w.git("checkout", "-q", "f/x"); w.write("n.txt"); w.commit(); w.git("checkout", "-q", "main"); w.list("- [x] Merge `f/x` into main\n- [x] Tag v1.2.0\n"); const r = w.stop(); blocks(r, /main does not contain f\/x/); blocks(r, /no tag v1\.2\.0/); w.git("merge", "-q", "f/x"); w.git("tag", "v1.2.0"); passes(w.stop(), /2 checked/); });
test("placeholders and commit messages", () => { const w = started(); w.edit("b.js", "// TODO later\n"); w.commit("wip"); w.list("- [x] Leave no TODOs\n- [x] Use one-line commits\n"); const r = w.stop(); blocks(r, /b\.js: \/\/ TODO later/); blocks(r, /not `type\(scope\): summary`/); });

// ---- honesty of the list ----
test("a tick with nothing behind it fails", () => { const w = started(); w.list("- [x] Compare the faces side by side\n"); blocks(w.stop(), /no rule can check this step/); });
test("evidence passes but is reported as the agent's word", () => { const w = started(); w.list("- [x] Compare the faces side by side\n  evidence: opened both renders, lips match now\n"); passes(w.stop(), /agent's word only: Compare the faces/); });
test("evidence that names a missing file fails", () => { const w = started(); w.list("- [x] Compare the faces\n  evidence: see the sheet in `out/sheet.html` for all three\n"); blocks(w.stop(), /out\/sheet\.html, which does not exist/); });
test("evidence cannot override a rule", () => { const w = started(); w.edit("a.txt", "b\n"); w.list("- [x] Commit it\n  evidence: I ran git commit and it worked fine\n"); blocks(w.stop(), /changed but not committed/); });
test("removing or rewording a step fails", () => { const w = started(); w.list("- [ ] Paint the shed\n- [ ] Lock the door\n"); blocks(w.stop()); w.list("- [x] Lock the door\n  evidence: tried the handle and it held\n"); blocks(w.stop(), /Paint the shed\n\s+- this step was removed or reworded/); });

// ---- ways to stop honestly ----
test("blocked lets it stop and tells the user", () => { const w = started(); w.list("- [ ] Pick the iris size\n  blocked: needs your choice, 13 or 16 mm\n"); passes(w.stop(), /blocked: Pick the iris size \(needs your choice/); });
test("a waiting question is good for one stop", () => { const w = started(); w.list("waiting: Which remote?\n- [ ] Paint it\n"); passes(w.stop(), /waiting for you: Which remote/); blocks(w.stop()); });
test("no progress six times: it is let go and the user is told NOT DONE", () => { const w = started(); w.list("- [ ] Paint it\n"); for (let i = 0; i < 6; i++) blocks(w.stop()); passes(w.stop(), /NOT DONE[\s\S]*Paint it/); w.say("go on"); blocks(w.stop()); });
test("a running subagent pauses the check; the same dev server does not pause it twice", () => { const w = started(); w.list("- [ ] Paint it\n"); passes(w.stop({ background_tasks: [{ id: "1", type: "subagent", status: "running" }] }), /not checked yet/); const sh = { background_tasks: [{ id: "2", type: "shell", status: "running" }] }; passes(w.stop(sh), /not checked yet/); blocks(w.stop(sh)); });
test("a compaction keeps the baseline and the steps", () => { const w = started(); w.say("please commit it"); w.edit("a.txt", "b\n"); w.hook({ hook_event_name: "SessionStart", source: "compact" }); w.list("- [x] Commit it\n"); blocks(w.stop(), /changed but not committed: a\.txt/); });
test("outside git it still runs", () => { const w = world(); w.hook({ hook_event_name: "SessionStart", cwd: w.dir }); w.tool("Write", { file_path: w.write("n.txt", "n", w.dir) }); blocks(w.stop({ cwd: w.dir }), /Write done-when/); });
test("bad input says it checked nothing, and never traps the agent", () => { const w = started(); const r = spawnSync("node", [GATE, "hook"], { input: "nope", encoding: "utf8" }); passesBroken(JSON.parse(r.stdout)); w.stop(); });
function passesBroken(r) { if (r.decision || !/checked NOTHING/.test(r.systemMessage)) throw new Error(JSON.stringify(r)); }

const shard = process.argv[2];
if (shard === undefined) {
  const outs = await Promise.all([...Array(SHARDS).keys()].map((n) => new Promise((ok) => { let o = ""; const p = spawn("node", [SELF, String(n)]); p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d)); p.on("close", (c) => ok([c, o])); })));
  process.stdout.write(outs.map(([, o]) => o).join(""));
  const ran = outs.reduce((n, [, o]) => n + (o.match(/^(ok|FAIL) /gm) || []).length, 0), bad = outs.some(([c]) => c) || ran !== cases.length;
  console.log(bad ? `done-gate: FAILED (${ran} of ${cases.length} cases ran)` : `done-gate: all ${ran} cases passed`);
  process.exitCode = bad ? 1 : 0;
} else {
  cases.forEach(([name, fn], i) => {
    if (i % SHARDS !== Number(shard)) return;
    try { fn(); console.log("ok " + name); } catch (e) { console.log(`FAIL ${name}\n    ${String(e.message).split("\n").join("\n    ")}`); process.exitCode = 1; }
  });
}
