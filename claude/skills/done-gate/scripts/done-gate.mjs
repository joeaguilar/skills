#!/usr/bin/env node
// Reads this session's done-when.md at Stop and reminds the agent of open tasks. Nothing else: no git, no test runs, no guessing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const fileFor = (cwd, id) => { // the checklist sits at the top of the project the session was opened in, wherever a command has gone since
  cwd = process.env.CLAUDE_PROJECT_DIR || cwd;
  let d = path.resolve(cwd); while (!fs.existsSync(path.join(d, ".git")) && path.dirname(d) !== d) d = path.dirname(d);
  return path.join(fs.existsSync(path.join(d, ".git")) ? d : path.resolve(cwd), ".done-gate", id.slice(0, 8), "done-when.md");
};
const slash = (p) => p.replace(/\\/g, "/");
const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };

const STANDING = /^(Lint and tests run and pass|My work is committed)/; // the two lines init puts in every list

export function parse(text) { // open tasks, blocked tasks, and a question for the user
  const tasks = []; let waiting = "", fence = false;
  for (const line of text.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const box = line.match(/^\s*(?:[-*]|\d+[.)])\s*\[(.?)\]\s*(\S.*)$/), note = line.match(/^\s*(?:[-*]\s+)?\**(blocked|waiting)\**\s*:\**\s*(\S.*)$/i);
    if (box) tasks.push({ text: box[2].trim(), done: /[x-]/i.test(box[1]), blocked: "" });
    else if (note?.[1].toLowerCase() === "waiting") waiting = note[2].trim();
    else if (note && tasks.length) tasks.at(-1).blocked = note[2].trim();
  }
  if (tasks.every((t) => STANDING.test(t.text))) tasks.length = 0; // no steps, so no plan
  return { open: tasks.filter((t) => !t.done && !t.blocked), blocked: tasks.filter((t) => !t.done && t.blocked), waiting };
}

export function hook(e) {
  if (!e.session_id || e.agent_id) return {};
  const file = fileFor(e.cwd || ".", e.session_id);
  if (e.hook_event_name === "SessionStart") return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: `When the user agrees to a plan or to work of several steps, run \`node "${slash(fileURLToPath(import.meta.url))}" init "${slash(file)}"\` and write each step in that file as "- [ ] step" above the lint and commit lines before you start, and tick it when it is done. Talk and small changes need no list. If only the user can unblock a step, put "blocked: why" under it. To stop and ask, add a line "waiting: question", and take it out once it is answered. Open steps are sent back to you when you stop.` } };
  if (e.hook_event_name !== "Stop") return {};
  const { open, blocked, waiting } = parse(read(file)), lines = open.slice(0, 10).map((t) => `- ${t.text.slice(0, 160)}`).join("\n") + (open.length > 10 ? `\n- and ${open.length - 10} more` : "");
  const told = blocked.length ? `Blocked: ${blocked.map((t) => `${t.text.slice(0, 80)} (${t.blocked.slice(0, 120)})`).join("; ")}` : "";
  const also = told ? `\n${told}` : "";
  if (waiting) return { systemMessage: `Waiting for you: ${waiting}${open.length ? `\nStill open:\n${lines}` : ""}${also}` };
  if (!open.length) return told ? { systemMessage: told } : {};
  if (Array.isArray(e.background_tasks) && e.background_tasks.some((t) => t?.status === "running")) return { systemMessage: `Waiting for background work. Still open:\n${lines}${also}` }; // it is called again when that ends
  const mark = path.join(path.dirname(file), "reminded.json"), sig = open.map((t) => t.text).join("\n");
  let m = {}; try { m = JSON.parse(read(mark)) || {}; } catch { /* first time */ }
  const n = m.sig !== sig ? 1 : Number.isInteger(m.n) ? m.n + 1 : 4; // a count it cannot read lets go rather than loop
  fs.writeFileSync(mark, JSON.stringify({ sig, n }));
  if (n > 3) return { systemMessage: `NOT DONE. The agent was reminded 3 times and these are still open:\n${lines}${also}` };
  return { decision: "block", reason: `done-gate: your plan is not finished. These tasks are still open:\n${lines}${also}
What to do now:
1. Do each task above, unless the user has since asked for something else.
2. Tick it ("- [x]") in ${slash(file)} once it is really done.
3. Cannot finish it yourself (it needs the user, or another agent's work is in the way)? Put "blocked: why" on the line under it.
4. Need an answer first? Add a line "waiting: your question" and stop. The user said stop, pause or just answer? Add "waiting: paused by the user".` };
}

if (process.argv[2] === "hook") { let out = {}; try { out = hook(JSON.parse(fs.readFileSync(0, "utf8"))); } catch (err) { out = { systemMessage: `done-gate could not read the list: ${err.message}` }; } process.stdout.write(JSON.stringify(out)); }
if (process.argv[2] === "init") { // make the list, and keep its folder out of git
  const f = process.argv[3]; if (!f || path.basename(f) !== "done-when.md") { console.error('usage: done-gate.mjs init "<path>/.done-gate/<session>/done-when.md"'); process.exit(2); }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const ignore = path.join(path.dirname(path.dirname(f)), ".gitignore"); if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, "*\n");
  if (!fs.existsSync(f)) fs.writeFileSync(f, "# Done when\n\n- [ ] Lint and tests run and pass (tick it if this project has none)\n- [ ] My work is committed (only my files, not another agent's)\n");
  else if (!parse(read(f)).open.length) fs.writeFileSync(f, read(f).replace(/^(\s*- \[)x(\] (?:Lint and tests run and pass|My work is committed))/gim, "$1 $2")); // the last plan is finished, so this is a new one
  console.log(slash(f));
}
