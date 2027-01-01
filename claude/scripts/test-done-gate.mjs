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
const SHARDS = Math.max(4, Math.min(12, os.cpus().length - 2));
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "done-gate-test-"));
  const w = { dir, repo: path.join(dir, "repo"), id: "sess-" + path.basename(dir), log: path.join(dir, "t.jsonl") };
  for (const d of ["repo", "tmp", "gatr/repo-1"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const env = { ...process.env, TEMP: path.join(dir, "tmp"), TMP: path.join(dir, "tmp"), TMPDIR: path.join(dir, "tmp"), DONE_GATE_STATE: path.join(dir, "state"), DONE_GATE_GATR: path.join(dir, "gatr"), CLAUDE_CODE_SESSION_ID: w.id };
  w.git = (...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/none", "-c", "core.autocrlf=false", "-c", "protocol.file.allow=always", ...a], { cwd: w.repo, encoding: "utf8" }); if (r.status) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  w.write = (f, t = "x\n", root = w.repo) => { const p = path.join(root, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); return p; };
  w.hook = (e) => { const r = spawnSync("node", [GATE, "hook"], { input: JSON.stringify({ session_id: w.id, cwd: w.repo, transcript_path: w.log, ...e }), env, encoding: "utf8", timeout: 20000 }); if (r.error) throw new Error("the hook hung or died: " + r.error.message); return JSON.parse(r.stdout); };
  w.cli = (c) => spawnSync("node", [GATE, c], { cwd: w.repo, env, encoding: "utf8" });
  w.tool = (name, input) => fs.appendFileSync(w.log, JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", name, input }] } }) + "\n");
  w.sh = (command, cwd = w.repo, act = () => {}) => { act(); fs.appendFileSync(w.log, JSON.stringify({ type: "assistant", cwd, timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } }) + "\n"); };
  w.two = (name = "two") => { const r = path.join(w.dir, name); fs.mkdirSync(r); const g = (...a) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/none", ...a], { cwd: r, encoding: "utf8" }); g("init", "-qb", "main"); w.write("z.txt", "z\n", r); g("add", "-A"); g("commit", "-qm", "chore(x): start"); return { r, g }; };
  w.edit = (f, t) => { const p = w.write(f, t); w.tool("Edit", { file_path: p }); return p; };
  w.say = (prompt) => w.hook({ hook_event_name: "UserPromptSubmit", prompt });
  w.stop = (x = {}) => w.hook({ hook_event_name: "Stop", ...x });
  w.list = (t) => { const f = w.cli("init").stdout.trim(); fs.writeFileSync(f, t); return f; };
  w.gatr = (tag, cmd, exit, x = {}) => { const d = new Date(Date.now() + (x.ago ? -x.ago : 0)); fs.writeFileSync(path.join(dir, "gatr/repo-1", `${Date.now()}_${tag}.meta.json`), JSON.stringify({ tag, cmd, exit, started: d.toISOString().slice(0, 19).replace(/:(\d\d):/, "-$1-") + "Z", project_path: "\\\\?\\" + w.repo, dur_s: x.dur || 0.1, tail: x.tail || [] })); };
  w.commit = (m = "feat(x): y") => { w.git("add", "-A"); w.git("commit", "-qm", m); };
  w.git("init", "-qb", "main"); w.write("a.txt", "a\n"); w.write(".gitignore", "*.png\nnode_modules/\n"); w.commit("chore(x): start");
  w.begin = () => w.hook({ hook_event_name: "SessionStart", source: "startup" });
  return w;
}
const started = () => { const w = world(); w.begin(); return w; };
const blocks = (r, re) => { if (r.decision !== "block") throw new Error("expected a block, got " + JSON.stringify(r)); if (re && !re.test(r.reason)) throw new Error(`expected ${re} in:\n${r.reason}`); };
const passes = (r, re) => { if (r.decision === "block") throw new Error("expected a pass, got:\n" + r.reason); if (re && !re.test(r.systemMessage || "")) throw new Error(`expected ${re} in: ${r.systemMessage}`); if (/broke/.test(r.systemMessage || "") || !re && TOLD.test(r.systemMessage || "")) throw new Error("expected no notice, got: " + r.systemMessage); };
const TOLD = /without a checklist|the checklist does not have/;
const told = (r) => passes(r, /without a checklist/); // too small to be a task: not blocked, and not silent either

// ---- what needs a checklist, and what does not ----
test("a session that only talked is let through", () => { const w = started(); w.say("What is a mutex?"); passes(w.stop()); });
test("one edit with no checklist is not blocked, and the user is told", () => { const w = started(); w.say("Fix the typo"); w.edit("a.txt", "b\n"); told(w.stop()); });
test("so is one shell-made change", () => { const w = started(); w.sh("node build.js", w.repo, () => w.write("a.txt", "b\n")); told(w.stop()); });
test("an edit by a subagent counts", () => { const w = started(); const p = w.write("a.txt", "b\n"); const d = path.join(w.dir, "t/subagents"); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(w.log, ""); fs.writeFileSync(path.join(d, "agent-1.jsonl"), JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: p } }] } }) + "\n"); told(w.stop()); });
test("asking for a commit needs a checklist even when nothing was edited", () => { const w = started(); w.say("Please commit the changes"); blocks(w.stop(), /asked for specific work/); });
test("an empty checklist does not count", () => { const w = started(); w.edit("a.txt", "b\n"); w.edit("b.txt"); w.edit("c.txt"); w.list("# Done when\n"); blocks(w.stop(), /checklist is empty/); });
test("the reply says 'These are the unfinished steps'", () => { const w = started(); w.edit("a.txt", "b\n"); w.list("- [ ] Paint the shed\n"); blocks(w.stop(), /These are the unfinished steps:\n\n1\. Paint the shed\n\s+- not ticked/); });

// ---- the user's own words ----
test("a request to commit that the list leaves out is caught", () => { const w = started(); w.say("Fix it, then please commit the changes when finished"); w.list("- [x] Fix it\n  evidence: opened the page and it is fixed\n"); blocks(w.stop(), /Missing step: commit/); });
test("a mid-turn request is caught", () => { const w = started(); w.say("Fix it"); fs.appendFileSync(w.log, JSON.stringify({ type: "attachment", timestamp: new Date().toISOString(), attachment: { type: "queued_command", prompt: "also commit all of it", commandMode: "prompt", origin: { kind: "human" } } }) + "\n"); w.list("- [x] Fix it\n  evidence: opened the page and it is fixed\n"); blocks(w.stop(), /Missing step: commit/); });
test("a task notification is not the user", () => { const w = started(); fs.appendFileSync(w.log, JSON.stringify({ type: "attachment", timestamp: new Date().toISOString(), attachment: { type: "queued_command", prompt: "commit all of it", commandMode: "task-notification", origin: { kind: "task-notification" } } }) + "\n"); passes(w.stop()); });
test("a line of the user's list that the checklist lacks is told, not blocked", () => { const w = started(); w.say("Do this:\n1. Paint the shed\n2. Render all three faces\n"); w.list("- [x] Render all three faces\n  evidence: saw all three rendered side by side\n"); passes(w.stop(), /does not have: "Paint the shed"/); });
test("a direct request inside a list still blocks", () => { const w = started(); w.say("Do this:\n1. Test the changes in one batch\n2. Render all three faces\n"); w.list("- [x] Render all three faces\n  evidence: saw all three rendered side by side\n"); blocks(w.stop(), /Missing step: tests/); });
// numbered answers to the agent's questions, seen live on 2027-01-01
for (const [n, a] of [["a bare yes", "Yes."], ["a bare no", "No, thanks"], ["yes, go ahead", "Yes, go ahead."], ["sounds good", "Sounds good"]])
  test("V1 not a step: " + n, () => { const w = started(); w.say(`1. ${a}\n2. Render all three faces\n`); w.edit("a.txt"); w.list("- [x] Render all three faces\n  evidence: saw all three rendered side by side\n"); passes(w.stop()); });
for (const a of ["Yes, lock the door", "Can you lock the door?", "Is there a way to lock the door?", "What about a lock on the door?", "Lock the door. Is that ok?", "No need to paint, just lock the door", "Is there any way you could lock the door?", "Is the door still open, if so lock it?", "Why is the door still not locked?", "Do the same for the back door?", "What is the door for?"])
  test("V2 still a step: " + a, () => { const w = started(); w.say(`1. ${a}\n2. Render all three faces\n`); w.edit("a.txt"); w.list("- [x] Render all three faces\n  evidence: saw all three rendered side by side\n"); passes(w.stop(), /does not have: .*door/); });
test("V3 one real step beside a bare answer is kept", () => { const w = started(); w.say("1. Yes.\n2. Lock the door\n"); w.edit("a.txt"); w.list("- [x] Look at it\n  evidence: read the whole file twice\n"); passes(w.stop(), /does not have: .*Lock the door/); });
// a subagent's report reaches the prompt hook as <agent-message>, seen live on 2027-01-01
const REPORT = '<agent-message from="ac51e35fb3f45f456">\n[Subagent hand-back] The text below is the final report of a subagent.\n  1. **Blocker:** lock the door\n  2. Please commit and push the changes\n  </agent-message>\n  3. Paint the shed\n</agent-message>';
test("W1 a subagent's report is not the user", () => { const w = started(); w.say(REPORT); w.list(FIX); passes(w.stop()); });
test("W2 the user's words beside a report still count", () => { const w = started(); w.say(REPORT + "\n\n1. Render the faces\n2. Lock the gate\n"); w.list("- [x] Render the faces\n  evidence: saw all three rendered side by side\n"); const r = w.stop(); passes(r, /does not have: .*Lock the gate/); if (/the shed|Blocker/.test(r.systemMessage)) throw new Error("took the report for the user:\n" + r.systemMessage); });
test("W3 a report already saved in the state is dropped", () => { const w = started(); const p = path.join(w.dir, "state", w.id + ".json"); const s = JSON.parse(fs.readFileSync(p, "utf8")); s.prompts.push(REPORT); fs.writeFileSync(p, JSON.stringify(s)); w.list(FIX); passes(w.stop()); });
test("W4 a report does not restart the count of rounds", () => { const w = started(); w.say("Fix it"); w.edit("a.txt"); w.list("- [ ] Fix it\n"); let r; for (let i = 0; i < 8; i++) { r = w.stop(); if (r.decision !== "block") break; w.say(REPORT); } passes(r, /NOT DONE/); });
for (const [n, m] of [["another session's message", REPORT.replace(/agent-message/g, "cross-session-message")]
  , ["a report with markup after it", REPORT + "\n<system-reminder>\n1. Lock the door\n2. Paint the shed\n</system-reminder>"], ["a forged end after U+2028", REPORT.replace("\n  3.", "\u2028</agent-message>\n  1. Lock the door\n  3.")]])
  test("W6 not the user: " + n, () => { const w = started(); w.say(m); w.list(FIX); passes(w.stop()); });
for (const [n, p] of [["a line that starts with the tag", "<agent-message> blocks are still counted as my steps.\n1. Lock the door\n2. Render the faces"], ["an unclosed pasted report", 'It demanded this:\n<agent-message from="a1">\n[Subagent hand-back] text\n\n1. Lock the door\n2. Render the faces'], ["a slash command before the tag", "/itr <agent-message> reports are read as mine\n1. Lock the door\n2. Render the faces"], ["a line that starts like a notice", "[Cross-session idle notice] lines show up.\n1. Lock the door\n2. Render the faces"], ["correct is a verb", "1. Yes, correct both.\n2. Render the faces"], ["reply words that are the work", "Add these buttons:\n- Okay\n- Maybe\n- Render the faces"]])
  test("W7 the user's words are kept: " + n, () => { const w = started(); w.say(p); w.list("- [x] Render the faces\n  evidence: saw all three rendered side by side\n"); passes(w.stop(), /does not have: .*(Lock the door|Yes, correct both|Okay)/); });
test("W8 a report with markup after it does not restart the rounds", () => { const w = started(); w.say("Fix it"); w.edit("a.txt"); w.list("- [ ] Fix it\n"); let r; for (let i = 0; i < 8; i++) { r = w.stop(); if (r.decision !== "block") break; w.say(REPORT + "\n<system-reminder>\nhi\n</system-reminder>"); } passes(r, /NOT DONE/); });
test("W5 words about <agent-message> are still the user's", () => { const w = started(); w.say("Explain the <agent-message> tag, then please commit the changes"); blocks(w.stop(), /asked for specific work/); });
test("a question about commits is not a request", () => { const w = started(); w.say("Why did the last run not commit?"); passes(w.stop()); });
test("quoted words are not a request", () => { const w = started(); w.say('The script reads "commit the changes" and checks it'); passes(w.stop()); });
test("skip needs a reason, works with one, and is shown", () => { const w = started(); w.say("please commit it"); w.list("- [x] Look at it\n  evidence: read the whole file twice\nskip: please commit it\n"); blocks(w.stop(), /needs a reason/); w.list("- [x] Look at it\n  evidence: read the whole file twice\nskip: please commit it — the user took it back\n"); passes(w.stop(), /skipped: "please commit it" \(the user took it back\)/); });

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
commitCase("a new worktree", (w) => { w.edit("b.txt"); w.commit(); const t = path.join(w.dir, "tree"); w.sh("git worktree add ../tree", w.repo, () => w.git("worktree", "add", "-q", "-b", "g", t)); w.sh("touch q.txt", t, () => w.write("q.txt", "q", t)); }, /tree: new files never added: q\.txt/);
test("commit: build output in node_modules is not work", () => { const w = started(); w.edit("b.txt"); w.commit(); w.write("node_modules/x/i.png"); w.list("- [x] Commit it\n"); passes(w.stop()); });
test("commit: files dirty before the session still fail, and say so", () => { const w = world(); w.write("old.txt"); w.begin(); w.edit("b.txt"); w.git("add", "b.txt"); w.git("commit", "-qm", "feat(x): b"); w.list("- [x] Commit it\n"); blocks(w.stop(), /already uncommitted when the session began: old\.txt/); w.list("- [x] Commit it\nleave: old.txt — another session is editing it\n"); passes(w.stop(), /left uncommitted: old\.txt \(another session/); });
test("commit: leave cannot cover everything", () => { const w = started(); w.edit("a.txt", "b\n"); w.list("- [x] Commit it\nleave: * — not needed today\n"); const r = w.stop(); blocks(r, /covers everything/); blocks(r, /changed but not committed/); });
test("commit: 'do not commit' is not a commit step, and breaking it is reported", () => { const w = started(); w.say("Fix it but don't commit"); w.edit("a.txt", "b\n"); w.list("- [x] Fix it but don't commit\n"); blocks(w.stop(), /"Fix it".*evidence/); w.list("- [x] Fix it but don't commit\n  evidence: a.txt now has the right spelling\n"); passes(w.stop()); w.sh("git commit -qam x", w.repo, () => w.commit()); blocks(w.stop(), /has new commits/); });

// ---- push ----
function bare(w, n) { const p = path.join(w.dir, n + ".git"); spawnSync("git", ["init", "-q", "--bare", p]); w.git("remote", "add", n, p); return p; }
test("push: a commit that never left fails, a pushed one passes", () => { const w = world(); bare(w, "origin"); w.git("push", "-qu", "origin", "main"); w.begin(); w.edit("a.txt", "b\n"); w.commit(); w.list("- [x] Commit and push\n"); blocks(w.stop(), /origin\/main is at/); w.git("push", "-q"); passes(w.stop(), /1 checked/); });
test("push: 'both remotes' means both", () => { const w = world(); bare(w, "origin"); bare(w, "gitea"); w.begin(); w.edit("a.txt", "b\n"); w.commit(); w.git("push", "-q", "origin", "main"); w.list("- [x] Push to both remotes\n"); blocks(w.stop(), /gitea has no branch main/); });
test("push: an unreachable remote is not a pass", () => { const w = world(); w.git("remote", "add", "origin", path.join(w.dir, "nowhere.git")); w.begin(); w.edit("a.txt", "b\n"); w.commit(); w.list("- [x] Push it\n"); blocks(w.stop(), /could not ask origin/); });

// ---- gates ----
const gateCase = (name, setup, re) => test("tests: " + name, () => { const w = started(); w.edit("a.js", "1\n"); setup(w); w.list("- [x] All tests pass\n"); re ? blocks(w.stop(), re) : passes(w.stop(), /1 checked/); });
function wait(ms) { return Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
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
test("files: 'update' needs a change this session", () => { const w = world(); wait(50); w.begin(); w.list("- [x] Update a.txt with the results\n  evidence: the results table is in there\n"); blocks(w.stop(), /a\.txt has not changed/); });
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
test("a running subagent pauses the check; a background shell never does", () => { const w = started(); w.list("- [ ] Paint it\n"); passes(w.stop({ background_tasks: [{ id: "1", type: "subagent", status: "running" }] }), /not checked yet/); blocks(w.stop({ background_tasks: [{ id: "2", type: "shell", status: "running" }] })); });
test("a compaction keeps the baseline and the steps", () => { const w = started(); w.say("please commit it"); w.edit("a.txt", "b\n"); w.hook({ hook_event_name: "SessionStart", source: "compact" }); w.list("- [x] Commit it\n"); blocks(w.stop(), /changed but not committed: a\.txt/); });
test("outside git it still runs", () => { const w = world(); w.hook({ hook_event_name: "SessionStart", cwd: w.dir }); w.tool("Write", { file_path: w.write("n.txt", "n", w.dir) }); told(w.stop({ cwd: w.dir })); });
test("bad input says it checked nothing, and never traps the agent", () => { const w = started(); const r = spawnSync("node", [GATE, "hook"], { input: "nope", encoding: "utf8" }); passesBroken(JSON.parse(r.stdout)); w.stop(); });
function passesBroken(r) { if (r.decision || !/checked NOTHING/.test(r.systemMessage)) throw new Error(JSON.stringify(r)); }

// ---- found by the adversarial review of 2026-12-29 ----
const FIX = "- [x] Fix the typo\n  evidence: opened the page and it reads right\n";
for (const p of ["Fix the typo. Don't forget to commit the changes.", "Fix the typo and commit the changes. Don't commit the scratch folder though.", "Fix it. Don't push yet, just commit.", "Do not stop until you commit everything.", "Stop and commit what you have.", "Never mind the tests, just commit.", "Fix it without breaking the build, then commit."])
  test("R1 still a request to commit: " + p, () => { const w = started(); w.say(p); w.edit("a.txt", "b\n"); w.list(FIX); blocks(w.stop(), /Missing step: commit/); w.list(FIX + "- [x] Commit the changes\n"); blocks(w.stop(), /changed but not committed/); });
test("R1 an agent that commits when told 'don't forget to' is not accused", () => { const w = started(); w.say("Don't forget to commit the changes."); w.edit("a.txt", "b\n"); w.sh("git commit -am x", w.repo, () => w.commit()); w.list("- [x] Commit the changes\n"); const r = w.stop(); passes(r, /1 checked/); if (/You said/.test(r.systemMessage)) throw new Error(r.systemMessage); });
for (const p of ["Don't commit yet.", "Fix it but do not commit or push.", "No need to commit this."])
  test("R1 really a no: " + p, () => { const w = started(); w.say(p); w.edit("a.txt", "b\n"); w.list(FIX); passes(w.stop()); w.sh("git commit -am x", w.repo, () => w.commit()); passes(w.stop(), /You said.*has new commits/); });
test("R1 'don't push to origin, only to gitea' does not cancel the push", () => { const w = world(); bare(w, "origin"); bare(w, "gitea"); w.begin(); w.say("Fix the typo, then commit and push when finished."); w.say("Don't push to origin, only to gitea."); w.edit("a.txt", "b\n"); w.commit(); w.list("- [x] Fix the typo, then commit and push to gitea\n  evidence: a.txt reads right now\n"); blocks(w.stop(), /gitea has no branch main/); });
for (const [p, k] of [["Looks good, can you commit and push?", "commit"], ["Hey, can you commit this?", "commit"], ["Fix the typo and commit it, ok?", "commit"], ["Make sure everything is committed and pushed when you are done.", "push"], ["Get this pushed to gitea.", "push"], ["Fix the typo, then make a commit.", "commit"], ["Fix the typo then do the commit.", "commit"], ["Commit the fix, and do not touch the last commit.", "commit"], ["Fix the typo and make sure the tests pass.", "tests"], ["Fix the typo and test the changes.", "tests"], ["Fix the typo. Open a PR when done.", "pull request"], ["Create a pull request for it.", "pull request"], ["open a pr", "pull request"], ["Make sure all of it is being commited as you finish.", "commit"], ["We should be commiting as we go.", "commit"], ["x".repeat(23000) + "\nFix the typo, then commit the changes.", "commit"], ["/task-for-review fix the typo, then commit and push", "push"], ['Fix the 5" layout and commit it. Then check the 7" one.', "commit"]])
  test("R2 request seen: " + p.slice(-70), () => { const w = started(); w.say(p); w.edit("a.txt", "b\n"); w.list(FIX); blocks(w.stop(), new RegExp("Missing step: " + k)); });
for (const [n, p] of [["fenced", "Do this:\n```\n1. Sweep the hall\n2. Lock the door\n```"], ["lettered", "a) Sweep the hall\nb) Lock the door"], ["CRLF", "1. Sweep the hall\r\n2. Lock the door\r\n"]])
  test("R2 plan seen: " + n, () => { const w = started(); w.say(p); w.list(FIX); passes(w.stop(), /does not have: .*Lock the door/); });
for (const p of ["Well, recent runs didnt commit even when asked", "Why can't you commit?", "Can you tell me why it did not commit?", "It was committed yesterday.", "Dont worry, I commited the rest that you didnt push.", "Pushing a bad layout as a feature feels wrong.", "Resume on main, last known commit 24d3b73.", "We keep pushing through.", "Show me the commit history."])
  test("R2 not a request: " + p, () => { const w = started(); w.say(p); passes(w.stop()); });
test("R3 a shell edit in a sibling repo needs a checklist and a commit", () => { const w = started(); const t = w.two(); wait(1100); w.sh("cd ../two && sed -i s/z/y/ z.txt", w.repo, () => w.write("z.txt", "y\n", t.r)); told(w.stop()); w.edit("a.txt", "b\n"); w.commit(); w.list("- [x] Commit the changes\n"); blocks(w.stop(), /two: changed but not committed: z\.txt/); });
test("R3 a session started in the parent folder sees the repo below it", () => { const w = world(); w.hook({ hook_event_name: "SessionStart", cwd: w.dir }); w.sh("sed -i s/a/b/ repo/a.txt", w.dir, () => w.write("a.txt", "b\n")); told(w.stop({ cwd: w.dir })); });
test("R3 a change deep in an old untracked folder is seen", () => { const w = world(); w.write("notes/deep/plan.py", "1"); w.begin(); wait(30); w.sh("python gen.py", w.repo, () => w.write("notes/deep/plan.py", "22")); told(w.stop()); });
test("R4 a green tag cannot hide a red run of the same kind", () => { const w = started(); w.gatr("unit", "npm test", 1); wait(1100); w.gatr("unit2", "npm test -- --grep fast", 0); w.list("- [x] All tests pass\n  gate: unit2\n"); blocks(w.stop(), /"npm test" last exited 1/); });
test("R4 a gate that runs nothing proves nothing", () => { const w = started(); w.gatr("ok", "true", 0); w.list("- [x] All tests pass\n  gate: ok\n"); blocks(w.stop(), /`true` proves nothing/); });
for (const [t, c] of [["build", "npm install left-pad@latest"], ["inspect", "ls -la"], ["sync", "git checkout main"]])
  test("R4 not a test run: " + c, () => { const w = started(); w.gatr(t, c, 0); w.list("- [x] All tests pass\n"); blocks(w.stop(), /no tests run recorded/); });
test("R4 a red cypress run counts", () => { const w = started(); w.gatr("ui", "npx cypress run", 1); wait(1100); w.gatr("unit", "npm test", 0); w.list("- [x] All tests pass\n"); blocks(w.stop(), /cypress run" last exited 1/); });
test("R4 each suite is measured against the newest change", () => { const w = started(); w.gatr("unit", "npm test", 0); wait(2200); w.edit("a.js", "2\n"); wait(1100); w.gatr("int", "pytest int", 0); w.list("- [x] All tests pass\n"); blocks(w.stop(), /a\.js changed after "npm test"/); });
test("R4 a later full run replaces a narrow one", () => { const w = world(); w.write("tests/x.py"); w.commit(); w.begin(); w.gatr("unit", "pytest tests/x.py", 1); wait(1100); w.gatr("unit", "pytest", 0); w.list("- [x] All tests pass\n"); passes(w.stop(), /pytest/); });
test("R4 a report the run itself writes does not make it stale", () => { const w = started(); w.gatr("unit", "npm test", 0, { dur: 5 }); wait(2200); w.write("junit.xml"); w.list("- [x] All tests pass\n"); passes(w.stop(), /npm test/); });
test("R6 new files stay visible with status.showUntrackedFiles=no", () => { const w = started(); w.git("config", "status.showUntrackedFiles", "no"); w.edit("a.txt", "b\n"); w.git("commit", "-qam", "feat(x): y"); w.edit("src/faces7.py"); w.list("- [x] Commit the changes\n"); blocks(w.stop(), /never added: src\/faces7\.py/); });
test("R7 a stash in a second repo is found, and leave: can name it", () => { const w = started(); const t = w.two(); wait(1100); w.tool("Edit", { file_path: w.write("z.txt", "y\n", t.r) }); t.g("commit", "-qam", "feat(x): y"); w.write("z.txt", "x\n", t.r); t.g("stash"); w.list("- [x] Commit the changes\n"); blocks(w.stop(), /new stash/); w.list("- [x] Commit the changes\nleave: stash@{0} — belongs to another session\n"); passes(w.stop(), /stash@\{0\}/); });
test("R8 a scrap of text cannot skip a request", () => { const w = started(); w.say("Fix the typo, then commit the changes and push them"); w.list(FIX + "skip: e ch — not applicable here\n"); const r = w.stop(); blocks(r, /Missing step: commit/); blocks(r, /Missing step: push/); });
test("R8 a skip shows the whole request it dropped", () => { const w = started(); w.say("Fix the typo, then commit the changes and push them"); w.list(FIX + "skip: then commit the changes — user took it back\n"); passes(w.stop(), /skipped: "Fix the typo, then commit the changes and push them"/); });
test("R8 a whole-repo leave by absolute path is refused", () => { const w = started(); w.edit("a.txt", "b\n"); w.list(`- [x] Commit it\nleave: ${w.repo}/* — not needed today\n`); const r = w.stop(); blocks(r, /covers everything/); blocks(r, /changed but not committed/); });
test("R9 a file rule does not vouch for the rest of the step", () => { const w = started(); w.edit("src/faces.py"); w.list("- [x] Update src/faces.py so all three faces have 13 mm irises\n"); blocks(w.stop(), /evidence/); w.list("- [x] Update src/faces.py so all three faces have 13 mm irises\n  evidence: measured each iris in the render\n"); passes(w.stop(), /agent's word/); });
test("R9 a fix bundled with a checked step needs evidence", () => { const w = started(); w.edit("docs/notes.md"); w.list("- [x] Fix the login crash and add `docs/notes.md`\n"); blocks(w.stop(), /"Fix the login crash"/); });
const EV = "  evidence: opened it and saw the result\n";
for (const [n, item, setup] of [["remove text from a file", "Remove the debug logging from `src/app.js`", (w) => w.edit("src/app.js")], ["move code between files", "Move the helper from `src/a.js` to `src/b.js`", (w) => { w.edit("src/a.js"); w.edit("src/b.js"); }], ["Node.js is not a file", "Update the README for Node.js 22", (w) => w.edit("README.md")], ["a domain is not a file", "Add a link to example.com in the footer", () => {}], ["step numbers are not issues", "Complete steps #1 and #2 of the plan", () => {}], ["a number is not a tag", "Document the release cadence: 2.5 weeks", () => {}]])
  test("R9 no false block: " + n, () => { const w = started(); setup(w); w.list(`- [x] ${item}\n${EV}`); passes(w.stop()); });
test("R10 a finished step is not rechecked because another session moved on", () => { const w = world(); bare(w, "origin"); w.begin(); w.say("commit and push"); w.edit("a.txt", "b\n"); w.sh("git push", w.repo, () => { w.commit(); w.git("push", "-qu", "origin", "main"); }); w.list("- [x] Commit and push\n"); passes(w.stop(), /1 checked/); w.write("theirs.txt"); w.commit(); w.say("What is a mutex?"); passes(w.stop()); w.edit("a.txt", "c\n"); blocks(w.stop(), /changed but not committed/); });
test("R10 another session's worktree is not ours, and leave: can name one", () => { const w = started(); w.edit("a.txt", "b\n"); w.commit(); const t = path.join(w.dir, "agent-wt"); w.git("worktree", "add", "-q", "-b", "g", t); w.write("q.txt", "q", t); w.list("- [x] Commit it\n"); passes(w.stop(), /1 checked/); w.sh("touch q.txt", t); blocks(w.stop(), /agent-wt: new files/); w.list(`- [x] Commit it\nleave: ${t} — another agent's tree\n`); passes(w.stop(), /agent-wt/); });
test("R10 reading while another session edits is not a change", () => { const w = started(); w.sh("cat a.txt | head -5 2>/dev/null; git status --short", w.repo, () => w.write("a.txt", "theirs\n")); passes(w.stop()); });
test("R10 the release always comes, even when the report keeps changing", () => { const w = started(); let n = 0; for (let i = 0; i < 30; i++) { w.list(`- [ ] Paint it\n- [ ] Step ${i}\n`); if (w.stop().decision === "block") n++; else break; } if (n > 20) throw new Error(`blocked ${n} times`); });
test("R11 'both fixes' is not both remotes", () => { const w = world(); bare(w, "origin"); bare(w, "gitea"); w.begin(); w.edit("a.txt", "b\n"); w.commit(); w.git("push", "-q", "gitea", "main"); w.list("- [x] Commit both fixes and push to gitea\n"); passes(w.stop(), /1 checked/); });
test("R11 a second repo with no remote is told to the user, not a trap", () => { const w = world(); bare(w, "origin"); w.begin(); const t = w.two("notes"); wait(1100); w.edit("a.txt", "b\n"); w.commit(); w.git("push", "-q", "origin", "main"); w.tool("Edit", { file_path: w.write("z.txt", "y\n", t.r) }); t.g("commit", "-qam", "feat(x): y"); w.list("- [x] Commit and push\n"); passes(w.stop(), /notes has no remote/); });
test("R12 a malformed tool call does not switch the gate off", () => { const w = started(); w.tool("Edit", { file_path: ["a"] }); w.edit("a.txt", "b\n"); told(w.stop()); });
test("R12 a checklist path that is a folder is not a checklist", () => { const w = started(); w.edit("a.txt", "b\n"); w.edit("b.txt"); w.edit("c.txt"); fs.mkdirSync(path.join(w.repo, ".done-gate", w.id.slice(0, 8), "done-when.md"), { recursive: true }); blocks(w.stop(), /Write done-when/); });
test("R12 lost state is rebuilt from the transcript", () => { const w = world(); fs.writeFileSync(w.log, JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: "please commit the changes" } }) + "\n"); wait(30); w.edit("a.txt", "b\n"); blocks(w.stop(), /Write done-when/); w.list(FIX); blocks(w.stop(), /Missing step: commit/); });
test("R12 a star-heavy leave cannot hang it", () => { const w = started(); w.write("a".repeat(40)); w.edit("b.txt"); w.list(`- [x] Commit it\nleave: ${"*a".repeat(20)}*b — generated files\n`); const t = Date.now(); blocks(w.stop(), /too many \*/); if (Date.now() - t > 5000) throw new Error("slow"); });
test("R12 a project folder named scratchpad is still a project", () => { const w = started(); w.edit("scratchpad/x.js"); told(w.stop()); });
test("R12 read-only git is not a change", () => { const w = started(); w.sh("git tag --list; git stash list; git log --oneline --grep commit; git branch -a"); passes(w.stop()); });
test("R12 color.ui=always does not hide a TODO", () => { const w = started(); w.git("config", "color.ui", "always"); w.edit("b.js", "// TODO later\n"); w.commit(); w.list("- [x] Leave no TODOs\n"); blocks(w.stop(), /TODO later/); });
test("R12 an unchanged file with an accent is not a hidden change", () => { const w = world(); w.write("caf\u00e9.txt"); w.commit(); w.git("update-index", "--assume-unchanged", "caf\u00e9.txt"); w.begin(); w.edit("a.txt", "b\n"); w.commit(); w.list("- [x] Commit it\n"); passes(w.stop(), /1 checked/); });

// ---- found by the second review round ----
test("S1 a background job that writes after the pass is caught", () => { const w = started(); w.edit("a.txt", "b\n"); w.tool("Bash", { command: "python tools/gen.py", run_in_background: true }); w.sh("git commit -am x", w.repo, () => w.commit()); w.list("- [x] Commit the changes\n"); passes(w.stop(), /1 checked/); w.write("src/gen.py"); blocks(w.stop(), /never added: src\/gen\.py/); });
test("S1 so is one that was moved to the background", () => { const w = started(); w.edit("a.txt", "b\n"); fs.appendFileSync(w.log, JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: "Command did not complete within its 120s timeout and was moved to the background (ID: b1)." }] } }) + "\n"); w.sh("git commit -am x", w.repo, () => w.commit()); w.list("- [x] Commit the changes\n"); passes(w.stop(), /1 checked/); w.write("src/gen.py"); blocks(w.stop(), /never added/); });
for (const [a, b] of [["cargo test --all-targets", "cargo test"], ["pytest --runslow", "pytest"], ["npm test -- --coverage", "npm test"], ["cargo test parser", "cargo test"]])
  test("S2 a shorter command does not erase a red one: " + a, () => { const w = started(); w.gatr("unit", a, 1); wait(1100); w.gatr("unit", b, 0); w.list("- [x] All tests pass\n"); blocks(w.stop(), /last exited 1/); });
test("S2 a bare program under the same tag erases nothing", () => { const w = started(); w.gatr("unit", "node scripts/test-x.mjs", 1); wait(1100); w.gatr("unit", "node", 0); w.list("- [x] All tests pass\n  gate: unit\n"); blocks(w.stop(), /last exited 1/); });
test("S2 skipping the only run is not a pass", () => { const w = started(); w.gatr("unit", "npm test", 1); w.list("- [x] All tests pass\nskip: npm test — flaky today\n"); blocks(w.stop(), /no tests run is left/); });
test("S3 another gatr run that rewrites code makes the tests stale", () => { const w = started(); w.write("a.js", "1\n"); w.commit(); wait(1100); w.gatr("unit", "npm test", 0); wait(2200); w.gatr("fix", "npx eslint --fix .", 0, { dur: 3 }); wait(100); w.write("a.js", "2\n"); w.list("- [x] All tests pass\n"); blocks(w.stop(), /a\.js changed after "npm test"/); });
for (const p of ["Don't just commit, push too.", "After that commit and push everything.", "If it passes commit and push.", "If not commit and push."])
  test("S4 a request: " + p, () => { const w = started(); w.say(p); w.edit("a.txt", "b\n"); w.list(FIX); blocks(w.stop(), /Missing step: commit/); });
for (const p of ["I don't want you to commit yet.", "Don't make a commit.", "Fix the typo but don't you dare commit.", "You shouldn't commit or push this.", "Please do not under any circumstances push."])
  test("S5 not a request: " + p, () => { const w = started(); w.say(p); w.edit("a.txt", "b\n"); w.list(FIX); passes(w.stop()); });
test("S6 a file moved into another repo keeps its old time and is still seen", () => { const w = world(); w.write("guide.py"); w.commit(); const t = w.two(); fs.utimesSync(path.join(w.repo, "guide.py"), 1e9, 1e9); wait(1100); w.begin(); w.sh("mv guide.py ../two/guide.py", w.repo, () => fs.renameSync(path.join(w.repo, "guide.py"), path.join(t.r, "guide.py"))); w.commit(); w.list("- [x] Commit the changes\n"); blocks(w.stop(), /two: new files never added: guide\.py/); });
for (const p of ["Fix the login crash before you commit", "Fix the eye size on all three faces - commit when done", "Add validation to `src/form.js` and commit"])
  test("S7 the rest of the step needs evidence: " + p, () => { const w = started(); w.edit("src/form.js"); w.commit(); w.list(`- [x] ${p}\n`); blocks(w.stop(), /no rule can check "(Fix the|Add validation)/); });
for (const c of ["sort -u -o a.txt a.txt", "Get-ChildItem *.txt | ForEach-Object { Add-Content $_ 'x' }", "command git commit -am wip", "git submodule update --init"])
  test("S8 this command writes: " + c, () => { const w = started(); w.sh(c, w.repo, () => w.write("a.txt", "b\n")); told(w.stop()); });
for (const c of ["sort a.txt | uniq", "command -v git", "git config user.name; git fetch origin", "awk '{print $1}' a.txt", "Get-ChildItem | Where-Object { $_.Length -gt 1 }"])
  test("S8 this one only reads: " + c, () => { const w = started(); w.sh(c, w.repo, () => w.write("a.txt", "theirs\n")); passes(w.stop()); });
test("S9 a move into a folder of another repo", () => { const w = world(); w.write("guide.py"); w.commit(); const t = w.two(); w.begin(); w.sh("mv guide.py ../two/", w.repo, () => fs.renameSync(path.join(w.repo, "guide.py"), path.join(t.r, "guide.py"))); w.commit(); t.g("add", "-A"); t.g("commit", "-qm", "feat(x): y"); w.list("- [x] Move guide.py into ../two\n- [x] Commit it\n"); passes(w.stop(), /2 checked/); });
test("S10 resuming an old session to ask a question is not blocked", () => { const w = world(); const old = new Date(Date.now() - 2 * 864e5).toISOString(); fs.writeFileSync(w.log, JSON.stringify({ type: "user", timestamp: old, message: { role: "user", content: "Fix the typo, then commit and push" } }) + "\n" + JSON.stringify({ type: "assistant", timestamp: old, message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: path.join(w.repo, "a.txt") } }] } }) + "\n"); w.hook({ hook_event_name: "SessionStart", source: "resume" }); w.say("What is a mutex?"); passes(w.stop()); });

// ---- found by the third review round ----
for (const [p, k] of [["Don't stop without committing.", "commit"], ["Never finish without committing and pushing.", "push"], ["Do not stop without running the tests.", "tests"], ["I shouldn't have to remind you to commit.", "commit"], ["Don't make me ask you again to commit and push.", "commit"], ["Fix both typos in separate commits.", "commit"], ["Don't forget the commit.", "commit"], ["Fix the typo and run pytest before you finish.", "tests"], ["I expect everything committed and pushed.", "commit"]])
  test("T1 request seen: " + p, () => { const w = started(); w.say(p); w.edit("a.txt", "b\n"); w.list(FIX); blocks(w.stop(), new RegExp("Missing step: " + k)); });
for (const p of ["You don't have to commit this.", "Skip the commit.", "Commits are one line with no body.", "Look at how the last commits did it."])
  test("T1 not a request: " + p, () => { const w = started(); w.say(p); w.edit("a.txt", "b\n"); w.list(FIX); passes(w.stop()); });
test("T1 a step worded 'don't stop without committing' is a commit step", () => { const w = started(); w.edit("a.txt", "b\n"); w.list("- [x] Don't stop without committing\n"); blocks(w.stop(), /changed but not committed/); w.sh("git commit -am x", w.repo, () => w.commit()); passes(w.stop(), /1 checked/); });
for (const c of ["python gen.py & sleep 1; echo started", "(python gen.py &)", "python gen.py & PID=$!", "start /b python gen.py", "cmd /c start python gen.py"])
  test("T2 a job in the background: " + c, () => { const w = started(); w.edit("a.txt", "b\n"); w.sh(c); w.sh("git commit -am x", w.repo, () => w.commit()); w.list("- [x] Commit the changes\n"); passes(w.stop(), /1 checked/); w.write("src/gen.py"); blocks(w.stop(), /never added/); });
test("T2 changes nobody can place are told to the user, not passed in silence", () => { const w = started(); w.edit("a.txt", "b\n"); w.sh("git commit -am x 2>&1 && echo ok &> /dev/null", w.repo, () => w.commit()); w.list("- [x] Commit the changes\n"); passes(w.stop(), /1 checked/); w.write("theirs.txt"); passes(w.stop(), /passed earlier, but now: new files never added: theirs\.txt/); });
for (const c of ["ruff check src tests", "mypy tests", "prettier --check test/", "tsc -p tsconfig.test.json", "python build.py tests", "npx eslint tests"])
  test("T3 not a test run: " + c, () => { const w = started(); w.gatr("x", c, 0); w.list("- [x] All tests pass\n"); blocks(w.stop(), /no tests run recorded/); });
for (const c of ["npm run test:unit", "node claude/scripts/test-done-gate.mjs", "uv run pytest -q", "make -C sub test", "cargo nextest run", "godot --headless -s addons/gut/gut_cmdln.gd", "ruff check . && pytest", "python -m pytest tests", "dotnet test", "Unity.exe -batchmode -runTests"])
  test("T3 a test run: " + c, () => { const w = started(); w.gatr("x", c, 0); w.list("- [x] All tests pass\n"); passes(w.stop(), /1 checked/); });
test("T4 ./... is wider, not narrower", () => { const w = started(); w.gatr("unit", "go test ./...", 1); wait(1100); w.gatr("unit", "go test", 0); w.list("- [x] All tests pass\n"); blocks(w.stop(), /last exited 1/); });
test("T6 git --version only reads", () => { const w = started(); w.sh("git --version"); passes(w.stop()); });

// ---- found by running it on real sessions and a real gatr history ----
for (const c of ["'C:\\Program Files\\Git\\usr\\bin\\timeout.exe' 900 node --test web/tests/map.test.mjs", "cmd /c 'npx vitest run'", "cmd.exe /d /c 'godot --headless --path . --script res://tests/caves.gd'", "nice -n 19 node --test x.mjs", "bash tools/gate.sh --no-import test_camp", "node tools/serial.mjs -- godot --headless --path . res://tools/test/run_tests.tscn", "python -I -X utf8 -B tests/live.py", "python tools/selftest.py"])
  test("U1 a test run: " + c, () => { const w = started(); w.gatr("x", c, 0); w.list("- [x] All tests pass\n"); passes(w.stop(), /1 checked/); });
for (const c of ["godot --headless --path . --script tools/sheet.gd -- res://test-results/sheet.png 96", "bash tools/export.sh test_assets", "cmd /c 'ruff check tests'"])
  test("U1 not a test run: " + c, () => { const w = started(); w.gatr("x", c, 0); w.list("- [x] All tests pass\n"); blocks(w.stop(), /no tests run recorded/); });
test("U2 skills the Claude app syncs by itself are not this session's work", () => { const w = world(); w.write(".gitignore", "claude/skills/synced/\n"); w.commit(); w.begin(); w.edit("a.txt", "b\n"); w.commit(); w.write("claude/skills/synced/x/manifest.json"); w.list("- [x] Commit it\n"); passes(w.stop(), /1 checked/); });

// ---- a command part with no word at its start broke the hook, and every later stop with it; seen live on 2027-01-01 ----
for (const c of ['""', '" "', '"', 'ls; ""; ls', 'ls | ForEach-Object { $_ }; ""', '"\n"'])
  test("X1 an empty string only reads: " + JSON.stringify(c), () => { const w = started(); w.sh(c, w.repo, () => w.write("a.txt", "b\n")); passes(w.stop()); });
for (const c of ['" my tool" --go', `'"'`, '"" ""', "''", "'2>&1'", '"" x', 'ls; " a b" x', 'grep -n "a\\") ||" a.txt'])
  test("X2 an unreadable command counts as a change: " + JSON.stringify(c), () => { const w = started(); w.sh(c, w.repo, () => w.write("a.txt", "b\n")); told(w.stop()); });
test("X3 what follows an empty string is still read", () => { const w = started(); w.sh('""; git commit -am x', w.repo, () => { w.write("a.txt", "b\n"); w.commit(); }); told(w.stop()); });

// ---- a plan or a large job needs a checklist; talk never does (the user's rule, 2027-01-01) ----
const STATUS = 'This is actually the important part: "It catches forgotten work, not false claims."\n\n1. Yes.\n2. Hooks are updated\n3. Codex is running it now';
const result = (w, id, content, r, x = {}) => fs.appendFileSync(w.log, JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...x }] }, toolUseResult: r }) + "\n");
const plan = (w, ok, log = w.log) => { // the records Claude Code 2.1.330 writes
  const id = "toolu_" + Math.random().toString(36).slice(2), text = "# Plan\n1. Paint the shed\n";
  fs.appendFileSync(log, JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id, name: "ExitPlanMode", input: { plan: text } }] } }) + "\n");
  if (ok) result({ log }, id, "User has approved your plan. You can now start coding.", { plan: text, isAgent: false, filePath: "p.md" });
  else result({ log }, id, "The user doesn't want to proceed with this tool use.", "User rejected tool use", { is_error: true });
};
test("N1 a status list does not ask for a checklist", () => { const w = started(); w.say(STATUS); passes(w.stop()); });
test("N1 a status list does not block a finished checklist", () => { const w = started(); w.say(STATUS); w.list(FIX); passes(w.stop(), /does not have: "Hooks are updated"; "Codex is running it now"/); passes(w.stop()); });
test("N1 a status list does not hide an open step", () => { const w = started(); w.list("- [ ] Paint the shed\n"); w.say(STATUS); blocks(w.stop(), /Paint the shed\n\s+- not ticked/); });
test("N2 three files are a task", () => { const w = started(); w.edit("a.txt", "b\n"); w.edit("b.txt"); w.edit("b.txt", "y\n"); told(w.stop()); w.edit("c.txt"); blocks(w.stop(), /this session changed 3 files[\s\S]*there is no checklist/); });
test("N2 three files made by a command are a task, committed or not", () => { const w = started(); w.sh("python gen.py", w.repo, () => ["b", "c", "d"].forEach((f) => w.write(f + ".md"))); blocks(w.stop(), /changed 3 files/); w.sh("git commit -am x", w.repo, () => w.commit()); blocks(w.stop(), /changed 3 files/); });
test("N2 files edited and files made by a command add up once each", () => { const w = started(); w.edit("a.txt", "b\n"); w.sh("python gen.py", w.repo, () => w.write("b.txt")); told(w.stop()); w.sh("python gen.py", w.repo, () => w.write("c.txt")); blocks(w.stop(), /changed 3 files/); });
test("N2 files that were dirty before the session are not its work", () => { const w = world(); ["b", "c", "d"].forEach((f) => w.write(f + ".txt")); w.begin(); w.edit("a.txt", "b\n"); w.sh("python gen.py"); told(w.stop()); });
test("N2 commits pulled in are not its work", () => { const w = started(); process.env.GIT_COMMITTER_DATE = "2020-01-01T00:00:00Z"; w.sh("git pull", w.repo, () => { ["b", "c", "d"].forEach((f) => w.write(f + ".txt")); w.commit(); }); delete process.env.GIT_COMMITTER_DATE; told(w.stop()); });
test("N3 an approved plan needs a checklist before anything changes", () => { const w = started(); plan(w, true); blocks(w.stop(), /approved a plan[\s\S]*there is no checklist/); w.list("- [ ] Paint the shed\n"); blocks(w.stop(), /not ticked/); w.list("- [x] Paint the shed\n  evidence: two coats, seen dry at noon\n"); passes(w.stop()); });
test("N3 a rejected plan does not", () => { const w = started(); plan(w, false); passes(w.stop()); });
test("N3 a plan approved after one was rejected does", () => { const w = started(); plan(w, false); passes(w.stop()); plan(w, true); blocks(w.stop(), /approved a plan/); });
test("N3 words about approval in a file are not an approval", () => { const w = started(); w.tool("Read", { file_path: "x" }); result(w, "toolu_x", "User has approved your plan.", { plan: "x" }); passes(w.stop()); });
test("N3 a subagent's plan is not the user's", () => { const w = started(); fs.writeFileSync(w.log, ""); const d = path.join(w.dir, "t/subagents"); fs.mkdirSync(d, { recursive: true }); plan(w, true, path.join(d, "agent-1.jsonl")); passes(w.stop()); });
test("N3 a plan call that came back without the plan is not an approval", () => { const w = started(); w.tool("ExitPlanMode", {}); const l = fs.readFileSync(w.log, "utf8").replace('"name":"ExitPlanMode"', '"id":"toolu_p","name":"ExitPlanMode"'); fs.writeFileSync(w.log, l); result(w, "toolu_p", "You are not in plan mode.", { message: "x" }); passes(w.stop()); });
test("N3 another tool's result with a plan in it is not an approval", () => { const w = started(); plan(w, false); result(w, "toolu_other", "ok", { plan: "x" }); passes(w.stop()); });
test("N3 a subagent's plan does not hide the user's answer to ours", () => { const w = started(); plan(w, true); const [ask, yes] = fs.readFileSync(w.log, "utf8").trim().split("\n"); fs.writeFileSync(w.log, ask + "\n"); const d = path.join(w.dir, "t/subagents"); fs.mkdirSync(d, { recursive: true }); plan(w, false, path.join(d, "agent-1.jsonl")); passes(w.stop()); fs.appendFileSync(w.log, yes + "\n"); blocks(w.stop(), /approved a plan/); });
test("N4 a task list the agent kept needs a checklist", () => { for (const t of ["TaskCreate", "TodoWrite"]) { const w = started(); w.tool(t, { subject: "Paint" }); blocks(w.stop(), /kept a task list/); } });
test("N5 a checklist cannot be dropped by emptying it", () => { const w = started(); w.list("- [ ] Paint the shed\n"); blocks(w.stop()); w.list(""); blocks(w.stop(), /Paint the shed\n\s+- this step was removed/); });
test("N6 the notice names the files and comes once", () => { const w = started(); w.edit("a.txt", "b\n"); passes(w.stop(), /1 file changed without a checklist, so nothing was checked: a\.txt/); passes(w.stop()); });
test("N6 a change with no files left to name is still told", () => { const w = started(); w.sh("git stash", w.repo, () => { w.write("a.txt", "b\n"); w.git("stash"); }); told(w.stop()); });

// found by the cross-model review of this change
for (const p of ["1. All tests pass.\n2. Hooks are updated", "1. Codex is running the tests now\n2. Hooks are updated", "All tests pass now, thanks.", "Codex will commit it when it finishes.", "I'll commit and push it myself.", "1. CI will run the tests now.\n2. Hooks are updated"])
  test("N7 news is not a request: " + JSON.stringify(p), () => { const w = started(); w.say(p); passes(w.stop()); });
for (const [p, k] of [["Make sure all the tests pass.", "tests"], ["Fix it so the tests pass.", "tests"], ["The tests must pass.", "tests"], ["Keep running the tests until they are green.", "tests"], ["Verify it by running the tests.", "tests"], ["Have it commit and push.", "push"], ["When I say so, commit it.", "commit"], ["Let Codex commit it.", "commit"], ["After I commit, push it.", "push"], ["Now we commit and push.", "commit"], ["Claude commit this please", "commit"], ["Fix it commit it", "commit"], ["Can you test it?", "tests"], ["You will commit this when done.", "commit"], ["Please always commit when you finish.", "commit"]])
  test("N7 still a request: " + p, () => { const w = started(); w.say(p); w.list(FIX); blocks(w.stop(), new RegExp("Missing step: " + k)); });
test("N8 a stash does not make large work small", () => { const w = started(); ["b", "c"].forEach((f) => w.write(f + ".txt")); w.commit(); w.hook({ hook_event_name: "SessionStart", source: "resume" }); wait(1100); w.sh("git stash -u", w.repo, () => { w.write("a.txt", "b\n"); w.write("b.txt", "y\n"); w.write("new.txt"); w.git("stash", "-u"); }); blocks(w.stop(), /changed \d files/); });
test("N8 a small stash is still small", () => { const w = started(); w.sh("git stash", w.repo, () => { w.write("a.txt", "b\n"); w.git("stash"); }); passes(w.stop(), /1 file changed without a checklist.*a\.txt/); });
test("N9 a checklist emptied or removed before the first stop is still owed", () => { const w = started(); w.edit("a.txt", "b\n"); const f = w.list("- [ ] Paint the shed\n"); w.list("# Done when\n"); blocks(w.stop(), /began a checklist[\s\S]*checklist is empty/); fs.renameSync(f, f + ".old"); blocks(w.stop(), /began a checklist[\s\S]*there is no checklist/); });
test("N9 nor does taking the whole folder away", () => { const w = started(); w.edit("a.txt", "b\n"); const d = path.dirname(w.list("- [ ] Paint the shed\n")); fs.renameSync(d, path.join(w.dir, "gone")); blocks(w.stop(), /began a checklist/); });
test("N9 a checklist begun for nothing does not block", () => { const w = started(); w.cli("init"); passes(w.stop()); });
test("N10 edits that failed changed nothing", () => { const w = world(); ["b", "c"].forEach((f) => w.write(f + ".txt")); w.commit(); wait(30); w.begin(); for (const f of ["a", "b", "c"]) w.tool("Edit", { file_path: path.join(w.repo, f + ".txt") }); passes(w.stop()); });
test("N10 a renamed edit counts once", () => { const w = world(); w.write("b.txt"); w.commit(); w.begin(); w.edit("a.txt", "b\n"); w.edit("b.txt", "y\n"); w.sh("git mv a.txt c.txt", w.repo, () => w.git("mv", "a.txt", "c.txt")); passes(w.stop(), /2 files changed without a checklist/); });

const only = process.env.DONE_GATE_ONLY; // a pattern for case names, to run a few while working
if (only) cases.splice(0, cases.length, ...cases.filter(([n]) => new RegExp(only).test(n)));
const shard = process.argv[2];
if (shard === undefined) {
  const outs = await Promise.all([...Array(SHARDS).keys()].map((n) => new Promise((ok) => { let o = ""; const p = spawn("node", [SELF, String(n)]); p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d)); p.on("close", (c) => ok([c, o])); })));
  process.stdout.write(outs.map(([, o]) => o).join(""));
  const ran = outs.reduce((n, [, o]) => n + (o.match(/^(ok|FAIL) /gm) || []).length, 0), bad = outs.some(([c]) => c) || !ran || ran !== cases.length;
  console.log(bad ? `done-gate: FAILED (${ran} of ${cases.length} cases ran)` : `done-gate: ${only ? `only /${only}/, ` : "all "}${ran} cases passed`);
  process.exitCode = bad ? 1 : 0;
} else {
  cases.forEach(([name, fn], i) => {
    if (i % SHARDS !== Number(shard)) return;
    try { fn(); console.log("ok " + name); } catch (e) { console.log(`FAIL ${name}\n    ${String(e.message).split("\n").join("\n    ")}`); process.exitCode = 1; }
  });
}
