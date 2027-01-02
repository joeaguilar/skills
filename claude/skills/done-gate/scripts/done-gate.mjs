#!/usr/bin/env node
// At Stop: no plan, no gate. A plan with open tasks is sent back. A finished plan must be committed and linted, and then it is never looked at again.
// Whose file is it? It never guesses: whatever changed since the plan began is committed, or the agent writes "not mine:" and the user is told.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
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
  const tasks = [], notMine = [], repos = []; let waiting = "", lint = "", fence = false;
  for (const line of text.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const box = line.match(/^\s*(?:[-*]|\d+[.)])\s*\[(.?)\]\s*(\S.*)$/), note = line.match(/^\s*(?:[-*]\s+)?\**(blocked|waiting)\**\s*:\**\s*(\S.*)$/i);
    const say = line.match(/^\s*(?:[-*]\s+)?\**(not mine|repo|lint)\**\s*:\**\s*(\S.*)$/i), key = say?.[1].toLowerCase();
    if (key === "not mine") for (const x of [say[2], ...say[2].split(","), ...say[2].split(",").map((y) => y.replace(/\s+(\(|[—-]\s).*/, ""))]) { const f = slash(x.replace(/[`"]/g, "").trim()).replace(/^\.\/|\/$/g, ""); if (/[^*./]/.test(f)) notMine.push(f); } // as written, and without a reason after it
    else if (key === "repo") repos.push(say[2].replace(/[`"]/g, "").trim());
    else if (key === "lint") lint = say[2].trim();
    else if (box) tasks.push({ text: box[2].trim(), done: /[x-]/i.test(box[1]), blocked: "" });
    else if (note?.[1].toLowerCase() === "waiting") waiting = note[2].trim();
    else if (note && tasks.length) tasks.at(-1).blocked = note[2].trim();
  }
  if (tasks.every((t) => STANDING.test(t.text))) tasks.length = 0; // no steps, so no plan
  return { open: tasks.filter((t) => !t.done && !t.blocked), blocked: tasks.filter((t) => !t.done && t.blocked), waiting, plan: tasks.length > 0, notMine, repos, lint };
}

const git = (d, ...a) => { const r = spawnSync("git", ["-C", d, "-c", "core.quotepath=false", ...a], { encoding: "utf8", timeout: 20000, maxBuffer: 1 << 28, windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a[0]} failed in ${slash(d)}`); return r.stdout; };
const dirty = (d) => { const z = git(d, "status", "--porcelain", "-z", "--untracked-files=all").split("\0"), out = []; for (let i = 0; i < z.length; i++) if (z[i]) { out.push(z[i].slice(3)); if (/[RC]/.test(z[i].slice(0, 2))) i++; } return out.filter((f) => !f.startsWith(".done-gate/")); };
const key = (d, f) => f + (fs.existsSync(path.join(d, f)) ? "" : " (deleted)");
const begin = (file, passed = false) => { // what was already there when the plan began is not asked about
  let old = [], head = ""; const d = path.resolve(file, "../../.."); try { old = dirty(d).map((f) => key(d, f)); head = git(d, "rev-parse", "HEAD").trim(); } catch { /* not a git project, or no commit yet */ } fs.writeFileSync(path.join(path.dirname(file), "start.json"), JSON.stringify({ at: Date.now(), old, head, passed }));
  fs.writeFileSync(path.join(path.dirname(file), "reminded.json"), "{}");
};
const DOC = /\.(md|txt)$/i;

function linted(repo, at) { // has any lint or test run passed here since then? gatr keeps the record
  const base = process.env.DONE_GATE_GATR || path.join(os.homedir(), ".local/state/gatr"), same = (p) => path.resolve(String(p).replace(/^\\\\\?\\/, "")).toLowerCase() === path.resolve(repo).toLowerCase();
  if (!fs.existsSync(base)) return true; // gatr is not used on this machine
  for (const d of fs.readdirSync(base)) if (d.toLowerCase().startsWith(path.basename(repo).toLowerCase() + "-")) for (const f of fs.readdirSync(path.join(base, d))) if (f.endsWith(".meta.json")) {
    let m; try { m = JSON.parse(read(path.join(base, d, f))); } catch { continue; }
    if (m.exit === 0 && !/^red-/.test(m.tag || "") && same(m.project_path) && Date.parse(String(m.started).replace(/T(\d\d)-(\d\d)-/, "T$1:$2:")) >= at - 1000) return true;
  }
  return false;
}

function finish(file, p, start) { // what a finished plan still owes: files to commit, a lint to run
  const owes = [], left = [], home = path.resolve(file, "../../..");
  for (const d of [home, ...p.repos.map((r) => path.resolve(home, r))]) {
    if (!fs.existsSync(path.join(d, ".git"))) continue;
    const since = (f) => { try { return fs.statSync(path.join(d, f)).mtimeMs >= start.at; } catch { return false; } };
    const now = dirty(d).filter((f) => since(f) || (d === home && !start.old.includes(key(d, f)))), theirs = (f) => p.notMine.some((x) => f === x || f.startsWith(x + "/"));
    const mine = now.filter((f) => !theirs(f)); left.push(...now.filter(theirs));
    if (mine.length && !p.blocked.some((t) => /commit/i.test(t.text))) owes.push(["commit", `The plan is ticked, but these files in ${slash(d)} changed since it began and are not committed:\n${mine.slice(0, 10).map((f) => `- ${f}`).join("\n")}${mine.length > 10 ? `\n- and ${mine.length - 10} more` : ""}`, `Yours? Commit them by name (git add <file>, then git commit). Another agent's? Do not touch them: add a line "not mine: <file>, <folder/>" to ${slash(file)}.`]);
    const code = mine.some((f) => !DOC.test(f)) || git(d, "log", ...(d === home && start.head ? [`${start.head}..HEAD`] : [`--since=@${Math.ceil(start.at / 1000)}`, "--all"]), "--name-only", "--format=").split("\n").some((f) => f && !DOC.test(f));
    if (code && !p.lint && !p.blocked.some((t) => /lint/i.test(t.text)) && !linted(d, start.at)) owes.push(["lint", `The plan is ticked, but no lint or test run has passed in ${slash(d)} since it began.`, `Run it from that folder as: gatr run --tag lint -- <the project's lint or test command>. It has none? Add a line "lint: none, <why>" to ${slash(file)}.`]);
  }
  return { owes, left };
}

export function hook(e) {
  if (!e.session_id || e.agent_id) return {};
  const file = fileFor(e.cwd || ".", e.session_id);
  if (e.hook_event_name === "SessionStart") return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: `When the user agrees to a plan or to work of several steps, run \`node "${slash(fileURLToPath(import.meta.url))}" init "${slash(file)}"\` and write each step in that file as "- [ ] step" above the lint and commit lines before you start, and tick it when it is done. Talk and small changes need no list. If only the user can unblock a step, put "blocked: why" under it. To stop and ask, add a line "waiting: question", and take it out once it is answered. If you also change another project, add "repo: <its folder>". Open steps are sent back to you when you stop, and a finished plan must be committed and linted (through gatr).` } };
  if (e.hook_event_name !== "Stop") return {};
  const p = parse(read(file)), { open, blocked, waiting } = p, lines = open.slice(0, 10).map((t) => `- ${t.text.slice(0, 160)}`).join("\n") + (open.length > 10 ? `\n- and ${open.length - 10} more` : "");
  const told = blocked.length ? `Blocked: ${blocked.map((t) => `${t.text.slice(0, 80)} (${t.blocked.slice(0, 120)})`).join("; ")}` : "";
  const also = told ? `\n${told}` : "";
  if (!p.plan) return {};
  if (waiting) return { systemMessage: `Waiting for you: ${waiting}${open.length ? `\nStill open:\n${lines}` : ""}${also}` };
  const busy = Array.isArray(e.background_tasks) && e.background_tasks.some((t) => t?.status === "running"), quiet = told ? { systemMessage: told } : {};
  const mark = path.join(path.dirname(file), "reminded.json"), last = (f) => { try { return JSON.parse(read(path.join(path.dirname(file), f))) || {}; } catch { return {}; } };
  const again = (left) => { const m = last("reminded.json"), n = !m.n || left < m.left ? 1 : Number.isInteger(m.n) ? m.n + 1 : 4; fs.writeFileSync(mark, JSON.stringify({ left, n })); return n > 3; }; // only getting something done starts the count again, so it always ends
  if (!open.length) {
    const start = last("start.json"); if (!start.at || start.passed) return quiet;
    const { owes, left } = finish(file, p, start), what = owes.map((o) => o[1]).join("\n");
    if (owes.length) return again(owes.length) ? { systemMessage: `NOT DONE. The agent was reminded 3 times.\n${what}${also}` } : { decision: "block", reason: `done-gate: ${what}\nWhat to do now:\n${[...owes.map((o) => o[2]), 'Cannot do it, or the user said not to? Untick that line in the list and put "blocked: why" under it.'].map((x, k) => `${k + 1}. ${x}`).join("\n")}` };
    begin(file, true); // later talk is not checked; steps added from here on are a new plan
    const note = [told, left.length ? `Left uncommitted, as another agent's: ${left.slice(0, 5).join(", ")}${left.length > 5 ? ` and ${left.length - 5} more` : ""}` : "", p.lint ? `No lint run: ${p.lint}` : ""].filter(Boolean).join("\n");
    return note ? { systemMessage: note } : {};
  }
  const was = last("start.json"); if (was.passed) fs.writeFileSync(path.join(path.dirname(file), "start.json"), JSON.stringify({ ...was, passed: false }));
  if (busy) return { systemMessage: `Waiting for background work. Still open:\n${lines}${also}` };
  if (again(10 + open.length)) return { systemMessage: `NOT DONE. The agent was reminded 3 times and these are still open:\n${lines}${also}` };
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
  if (!fs.existsSync(f)) begin(f), fs.writeFileSync(f, "# Done when\n\n- [ ] Lint and tests run and pass (tick it if this project has none)\n- [ ] My work is committed (only my files, not another agent's)\n");
  else if (!parse(read(f)).open.length) begin(f), fs.writeFileSync(f, read(f).replace(/^(\s*- \[)x(\] (?:Lint and tests run and pass|My work is committed))/gim, "$1 $2")); // the last plan is finished, so this is a new one
  console.log(slash(f));
}
