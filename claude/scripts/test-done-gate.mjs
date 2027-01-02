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
go("a broken counter lets go", "- [ ] Lock\n", "stop", /^NOT DONE/, {}, 1, (d) => { fs.writeFileSync(path.join(d, ".done-gate", "sess0000", "reminded.json"), '{"sig":"Lock","n":"bad"}'); return {}; });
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
console.log(bad ? `done-gate: FAILED (${bad} of ${n})` : `done-gate: all ${n} cases passed`);
process.exitCode = bad ? 1 : 0;
