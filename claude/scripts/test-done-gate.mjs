#!/usr/bin/env node
// Self-test for claude/skills/done-gate/scripts/done-gate.mjs: talks to the hook the way Claude Code does (JSON on stdin).
// The temp folders are left behind; nothing here deletes files.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const GATE = process.env.DONE_GATE || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../skills/done-gate/scripts/done-gate.mjs");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "done-gate-test-")), env = { ...process.env }; delete env.CLAUDE_PROJECT_DIR;
let bad = 0, n = 0;
const say = (ok, name, why) => { if (!ok) bad++; console.log(ok ? `ok ${name}` : `FAIL ${name}\n    ${why}`); };
const go = (name, list, want, re, x = {}, times = 1, vars = () => ({})) => { const d = path.join(root, String(++n)), id = "sess0000-x"; fs.mkdirSync(path.join(d, ".git"), { recursive: true }); const f = path.join(d, ".done-gate", "sess0000", "done-when.md"); if (list !== null) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, list); }
  let o; for (let i = 0; i < times; i++) { o = JSON.parse(spawnSync("node", [GATE, "hook"], { input: JSON.stringify({ session_id: id, cwd: path.join(d), hook_event_name: "Stop", stop_hook_active: i > 0, ...x }), encoding: "utf8", env: { ...env, ...vars(d) } }).stdout); }
  const got = o.decision === "block" ? "remind" : "stop", txt = o.reason || o.systemMessage || "", ok = got === want && (re ? re.test(txt) : !txt); say(ok, name, JSON.stringify(o)); };
go("no list: just talk", null, "stop");
go("empty list", "# Done when\n", "stop");
go("all ticked", "- [x] Paint\n- [X] Lock\n", "stop");
go("one open", "- [x] Paint\n- [ ] Lock the door\n", "remind", /still open:\n- Lock the door\nWhat to do now/);
go("numbered and indented", "1. [ ] Paint\n   - [ ] Lock\n", "remind", /- Paint\n- Lock/);
go("blocked on the user", "- [ ] Pick a color\n      blocked: needs your choice\n", "stop", /^Blocked: Pick a color \(needs your choice\)/);
go("one blocked, one open", "- [ ] Pick\n  blocked: you\n- [ ] Lock\n", "remind", /open:\n- Lock\n/);
go("a question for the user", "- [ ] Lock\n\nwaiting: Which door?\n", "stop", /Waiting for you: Which door/);
go("boxes in code and comments do not count", "<!-- - [ ] a -->\n```\n- [ ] b\n```\n", "stop");
go("a long list stays short", Array.from({ length: 50 }, (_, i) => `- [ ] Step ${i} ${"x".repeat(500)}`).join("\n"), "remind", /^[\s\S]{100,2400}$/);
go("three reminders, then it lets go and says so", "- [ ] Lock\n", "stop", /^NOT DONE/, {}, 4);
go("still reminding the third time", "- [ ] Lock\n", "remind", /Lock/, {}, 3);
go("a subagent is left alone", "- [ ] Lock\n", "stop", null, { agent_id: "a" });
go("windows line ends", "- [ ] Lock\r\n- [x] Paint\r\n", "remind", /open:\n- Lock\nWhat to do now/);
go("a busy repo is none of its business", "- [x] Commit the changes\n", "stop"); // the folder is not even a working repo: it never asks git
go("the project folder wins over where a command went", "- [ ] Lock\n", "remind", /Lock/, { cwd: os.tmpdir() }, 1, (d) => ({ CLAUDE_PROJECT_DIR: d }));
{ // the start message names the list, and init makes exactly that file
  const d = path.join(root, "start"); fs.mkdirSync(path.join(d, ".git"), { recursive: true });
  const o = JSON.parse(spawnSync("node", [GATE, "hook"], { input: JSON.stringify({ session_id: "sess0000-x", cwd: d, hook_event_name: "SessionStart" }), encoding: "utf8", env }).stdout);
  const f = o.hookSpecificOutput?.additionalContext.match(/init "([^"]+)"/)?.[1] || ""; n++;
  spawnSync("node", [GATE, "init", f], { env }); const made = fs.existsSync(f) && fs.readFileSync(path.join(d, ".done-gate", ".gitignore"), "utf8") === "*\n";
  fs.appendFileSync(f || path.join(root, "none"), "- [ ] Lock\n"); spawnSync("node", [GATE, "init", f], { env });
  const r = JSON.parse(spawnSync("node", [GATE, "hook"], { input: JSON.stringify({ session_id: "sess0000-x", cwd: d, hook_event_name: "Stop" }), encoding: "utf8", env }).stdout);
  say(made && r.decision === "block" && /- Lock\n/.test(r.reason), "start, init, stop: one and the same list, and init never empties it", JSON.stringify([f, made, r]));
}
{ const r = spawnSync("node", [GATE, "hook"], { input: "nope", encoding: "utf8", env }); n++; say(/could not read/.test(r.stdout) && !/block/.test(r.stdout), "bad input never traps the agent", r.stdout); }
// found by the cross-model review
go("the count holds across turns", "- [ ] Lock\n", "stop", /^NOT DONE/, { stop_hook_active: false }, 4);
go("a broken counter lets go", "- [ ] Lock\n", "stop", /^NOT DONE/, {}, 1, (d) => { fs.writeFileSync(path.join(d, ".done-gate", "sess0000", "reminded.json"), '{"left":11,"n":"bad"}'); return {}; });
go("a blocked task is still shown next to an open one", "- [ ] Pick\n  blocked: needs you\n- [ ] Lock\n", "remind", /Blocked: Pick \(needs you\)/);
go("a question shows when everything else is blocked", "- [ ] Pick\n  blocked: needs you\n\nwaiting: May I?\n", "stop", /May I\?[\s\S]*Blocked: Pick/);
go("boxes in a tilde fence do not count", "~~~\n- [ ] a\n~~~\n- [x] b\n", "stop");
go("waiting for background work is not stopping", "- [ ] Lock\n", "stop", /^Waiting for background work[\s\S]*Lock/, { background_tasks: [{ id: "b", type: "shell", status: "running" }] });
go("finished background work does not excuse an open task", "- [ ] Lock\n", "remind", /Lock/, { background_tasks: [{ id: "b", type: "shell", status: "completed" }] });
go("a block says what to do next", "- [ ] Lock\n", "remind", /What to do now:\n1\. Do each task[\s\S]*2\. Tick it[\s\S]*done-when\.md[\s\S]*3\. Cannot finish it yourself[\s\S]*4\. Need an answer/);
// found by the 30-agent rundown
const TWO = (x) => `- [${x}] Lint and tests run and pass (tick it if this project has none)\n- [${x}] My work is committed (only my files, not another agent's)\n`;
go("a list with no steps in it is not a plan", "# Done when\n\n" + TWO(" "), "stop");
go("lint and commit count once there is a plan", "- [x] Paint\n" + TWO(" "), "remind", /open:\n- Lint and tests[\s\S]*- My work is committed/);
go("bulleted and bold notes work", "- [ ] Pick\n  - **Blocked:** needs you\n- [-] Dropped\n", "stop", /^Blocked: Pick \(needs you\)/);
go("a bulleted question works", "- [ ] Lock\n- waiting: Which door?\n", "stop", /Which door/);
go("the user's word comes first", "- [ ] Lock\n", "remind", /^(?![\s\S]*Nothing else is being asked)[\s\S]*The user said stop, pause or just answer\?[\s\S]*waiting: paused by the user/);
{ // a second plan in the same session asks for lint and commit again
  const f = path.join(root, "second", ".done-gate", "sess0000", "done-when.md"); n++; fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, "- [x] Paint\n" + TWO("x")); spawnSync("node", [GATE, "init", f], { env }); const done = fs.readFileSync(f, "utf8");
  fs.writeFileSync(f, "- [ ] Lock\n" + TWO("x")); spawnSync("node", [GATE, "init", f], { env }); const going = fs.readFileSync(f, "utf8");
  say(/- \[x\] Paint\n- \[ \] Lint[\s\S]*- \[ \] My work/.test(done) && /- \[x\] Lint/.test(going), "a second plan asks for lint and commit again", done + going);
}
{ // a new plan always ends with lint and commit
  const f = path.join(root, "seed", ".done-gate", "sess0000", "done-when.md"); n++;
  spawnSync("node", [GATE, "init", f], { env }); const l = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
  say(/- \[ \] Lint and tests run and pass/.test(l) && /- \[ \] My work is committed/.test(l), "a new list ends with lint and commit", l);
}
// when the plan is finished, Git and the lint record are looked at, not the tick
{
  const sh = (d, ...a) => spawnSync("git", ["-C", d, "-c", "core.hooksPath=", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...a], { encoding: "utf8" });
  const DONE = "- [x] Paint\n" + TWO("x"), put = (d, f, x = "x\n") => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), x); };
  const real = (name, steps) => { // steps(w) acts after the plan is made; w.stop(want, re) is a Stop
    const d = path.join(root, `git-${++n}`), gatr = path.join(d, "..", `gatr-${n}`), list = path.join(d, ".done-gate", "sess0000", "done-when.md"), out = [];
    fs.mkdirSync(path.join(gatr, `git-${n}-1`), { recursive: true }); fs.mkdirSync(d); sh(d, "init", "-q"); put(d, "a.js"); put(d, "old.js"); sh(d, "add", "-A"); sh(d, "commit", "-qm", "start"); put(d, "old.js", "left dirty before the plan\n");
    const past = new Date(Date.now() - 60000); fs.utimesSync(path.join(d, "old.js"), past, past);
    const e = { ...env, DONE_GATE_GATR: gatr }, w = { d, list, put: (f, x) => put(d, f, x), commit: (...f) => { sh(d, "add", ...f); sh(d, "commit", "-qm", "x"); }, write: (x) => fs.writeFileSync(list, x),
      init: () => spawnSync("node", [GATE, "init", list], { env: e }),
      gatr: (exit = 0, tag = "lint", at = Date.now() + 1000, of = d) => fs.writeFileSync(path.join(gatr, `git-${n}-1`, `${Math.random()}.meta.json`), JSON.stringify({ tag, exit, started: new Date(at).toISOString().slice(0, 19).replace(/T(\d\d):(\d\d):/, "T$1-$2-") + "Z", project_path: "\\\\?\\" + of })),
      stop: (want, re, x = {}) => { const o = JSON.parse(spawnSync("node", [GATE, "hook"], { input: JSON.stringify({ session_id: "sess0000-x", cwd: d, hook_event_name: "Stop", ...x }), encoding: "utf8", env: e }).stdout), got = o.decision === "block" ? "block" : "stop", s = o.reason || o.systemMessage || ""; out.push([want === got && (re ? re.test(s) : !s), want, o]); } };
    w.init(); w.write(DONE); steps(w); const f = out.find((x) => !x[0]); say(!f, name, JSON.stringify(f));
  };
  real("ticked but not committed is sent back, naming the file and what to do", (w) => { w.put("a.js", "new\n"); w.gatr(); w.stop("block", /not committed[^\n]*\n- a\.js\n[\s\S]*git add[\s\S]*not mine: <file>/); });
  real("committed and linted is done, and says nothing", (w) => { w.put("a.js", "new\n"); w.commit("a.js"); w.gatr(); w.stop("stop"); });
  real("dirt from before the plan is not asked about", (w) => { w.gatr(); w.stop("stop"); });
  real("a new file counts", (w) => { w.put("src/new file.js"); w.gatr(); w.stop("block", /src\/new file\.js|src\//); });
  real("old dirt changed again counts", (w) => { w.put("old.js", "again\n"); w.gatr(); w.stop("block", /- old\.js/); });
  real("another agent's file: say so once, and the user is told", (w) => { w.put("a.js", "mine\n"); w.commit("a.js"); w.put("codex/b.js"); w.put("codex/c.js"); w.gatr(); w.stop("block", /codex/); w.write(DONE + "\nnot mine: codex/\n"); w.stop("stop", /another agent's[\s\S]*codex/); w.put("codex/d.js"); w.stop("stop"); });
  real("a folder said not to be mine does not cover others", (w) => { w.put("codex/b.js"); w.put("codex2/b.js"); w.gatr(); w.write(DONE + "\nnot mine: codex\n"); w.stop("block", /- codex2/); });
  real("everything cannot be waved away at once", (w) => { w.put("a.js", "new\n"); w.gatr(); w.write(DONE + "\nnot mine: *\nnot mine: .\nnot mine: /\n"); w.stop("block", /- a\.js/); });
  real("once it passed, later talk is never checked", (w) => { w.gatr(); w.stop("stop"); w.put("a.js", "codex at work\n"); w.stop("stop"); });
  real("a new plan is checked again", (w) => { w.stop("stop"); w.init(); w.write("- [x] Two\n" + TWO("x")); w.put("a.js", "new\n"); w.gatr(); w.stop("block", /a\.js/); });
  real("no passing lint or test since the plan began", (w) => { w.put("a.js", "new\n"); w.commit("a.js"); w.gatr(0, "lint", Date.now() - 600000); w.gatr(1); w.gatr(0, "red-x"); w.stop("block", /no lint or test run has passed[\s\S]*gatr run --tag lint[\s\S]*lint: none/); w.gatr(); w.stop("stop"); });
  real("another project's run does not count", (w) => { w.put("a.js", "new\n"); w.commit("a.js"); w.gatr(0, "lint", Date.now() + 1000, path.join(w.d, "..", "else")); w.stop("block", /lint/); });
  real("a project without lint says so", (w) => { w.put("a.js", "new\n"); w.commit("a.js"); w.write(DONE + "\nlint: none, only data here\n"); w.stop("stop", /lint[\s\S]*only data here/); });
  real("words need no lint", (w) => { w.put("README.md", "new\n"); w.commit("README.md"); w.stop("stop"); });
  real("nothing changed needs no lint", (w) => { w.stop("stop"); });
  real("a commit that is blocked is the user's call", (w) => { w.put("a.js", "new\n"); w.gatr(); w.write("- [x] Paint\n- [x] Lint and tests run and pass\n- [ ] My work is committed\n  blocked: you said do not commit\n"); w.stop("stop", /do not commit/); });
  real("three times and it lets go, even as the files change", (w) => { w.gatr(); for (const i of [1, 2, 3]) { w.put(`f${i}.js`); w.stop("block", /f1/); } w.put("f4.js"); w.stop("stop", /^NOT DONE[\s\S]*not committed/); });
  real("open steps come first, one thing at a time", (w) => { w.put("a.js", "new\n"); w.write("- [ ] Paint\n" + TWO(" ")); w.stop("block", /still open:\n- Paint/); });
  // found by the cross-model review
  real("a running dev server does not hide uncommitted work", (w) => { w.put("a.js", "new\n"); w.gatr(); w.stop("block", /a\.js/, { background_tasks: [{ status: "running" }] }); });
  real("steps added after it passed are a new plan, checked from there", (w) => { w.gatr(); w.stop("stop"); w.write("- [ ] More\n" + TWO("x")); w.stop("block", /- More/); w.put("a.js", "new\n"); w.write("- [x] More\n" + TWO("x")); w.gatr(); w.stop("block", /- a\.js/); w.commit("a.js"); w.stop("stop"); });
  real("rewording a task does not start the count again", (w) => { for (const x of ["a", "b", "c"]) { w.write(`- [ ] ${x}\n`); w.stop("block", /open/); } w.write("- [ ] d\n"); w.stop("stop", /^NOT DONE/); });
  real("getting a task done does start it again", (w) => { w.write("- [ ] a\n- [ ] b\n"); for (let i = 0; i < 3; i++) w.stop("block", /open/); w.write("- [x] a\n- [ ] b\n"); w.stop("block", /- b/); });
  real("a new plan gets its own three reminders", (w) => { w.write("- [ ] a\n"); for (let i = 0; i < 3; i++) w.stop("block", /open/); w.write("- [x] a\n" + TWO("x")); w.init(); w.write("- [ ] a\n"); w.stop("block", /- a/); });
  real("any file name can be given as not mine", (w) => { w.put("a - b, c.js"); w.put("d (1).js"); w.gatr(); w.write(DONE + "\nnot mine: a - b, c.js\nnot mine: `d (1).js`\n"); w.stop("stop", /another agent's/); });
  real("a reason after the name is fine", (w) => { w.put("codex/b.js"); w.put("c.js"); w.gatr(); w.write(DONE + "\n- **not mine:** `codex/` (Codex), c.js — theirs\n"); w.stop("stop", /codex\/b\.js, c\.js|c\.js, codex\/b\.js/); });
  real("deleting a file that was dirty before the plan counts", (w) => { fs.renameSync(path.join(w.d, "old.js"), path.join(w.d, "..", `moved-${n}.js`)); w.gatr(); w.stop("block", /- old\.js/); });
  real("no gatr here at all: nothing to ask, but commit still counts", (w) => { const g = path.join(w.d, "..", `gatr-${n}`); fs.renameSync(g, g + "-away"); w.put("a.js", "new\n"); w.stop("block", /^(?![\s\S]*no lint)[\s\S]*- a\.js/); });
  real("a question without a plan is not its business", (w) => { w.write("waiting: hm?\n" + TWO(" ")); w.stop("stop"); });
  real("work in a second project counts when the plan names it", (w) => { const o = path.join(w.d, "..", `other-${n}`); fs.mkdirSync(o); sh(o, "init", "-q"); put(o, "z.js"); w.gatr(); w.stop("stop"); w.init(); w.write(`- [x] Two\n${TWO("x")}\nrepo: ${o}\n`); w.put("q.js"); w.commit("q.js"); put(o, "z.js", "new\n"); w.stop("block", new RegExp(`other-${n}[^\\n]*\\n- z\\.js`)); });
  real("a list from before this version is left alone", (w) => { fs.writeFileSync(path.join(path.dirname(w.list), "start.json"), ""); w.put("a.js", "new\n"); w.stop("stop"); });
}
console.log(bad ? `done-gate: FAILED (${bad} of ${n})` : `done-gate: all ${n} cases passed`);
process.exitCode = bad ? 1 : 0;
