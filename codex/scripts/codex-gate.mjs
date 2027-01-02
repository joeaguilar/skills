#!/usr/bin/env node
// Codex hooks. Stops three things Codex has really done, and nothing else. Any command it does not know is allowed.
//   1. changing Docker without the owner's say   2. leaving its edits uncommitted   3. starting a repo outside the projects folder
// Plans are checked by done-gate, the same gate Claude has. Keep this small: when a rule misfires, remove the rule.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hook as doneGate } from "../../claude/skills/done-gate/scripts/done-gate.mjs";

const PROJECTS = process.env.CODEX_GATE_PROJECTS || path.join(os.homedir(), "AI", "AI_projects");
const STATE = process.env.CODEX_GATE_STATE || path.join(os.homedir(), ".local/state/codex-gate");
const slash = (p) => String(p).replace(/\\/g, "/"), load = (f, or) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return or; } };
const deny = (why) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } });

// What a command really runs: split into simple commands, quotes respected. Text inside quotes is an argument, not a command.
function simple(cmd) {
  const out = []; let words = [], w = null, q = "";
  const word = () => { if (w !== null) words.push(w); w = null; }, end = () => { word(); if (words.length) out.push(words); words = []; };
  for (const c of cmd) {
    if (q) { if (c === q) q = ""; else w += c; }
    else if (c === '"' || c === "'") { q = c; w ??= ""; }
    else if (/[;|&\n(){}]/.test(c)) end();
    else if (/\s/.test(c)) word();
    else w = (w ?? "") + c;
  }
  end(); return out;
}
const base = (w) => slash(w || "").split("/").pop().toLowerCase().replace(/\.(exe|cmd|sh|bat)$/, "");
const rest = (words, valued) => { const a = [...words]; while (a[0]?.startsWith("-")) { const o = a.shift(); if (valued.includes(o)) a.shift(); } return a; }; // after the options
function* runs(cmd, cwd, depth = 0) { // every program run, with its folder; looks inside ssh, wsl and shell -c
  for (let w of simple(cmd)) {
    while (base(w[0]) === "sudo" || /^\w+=/.test(w[0] || "")) w = w.slice(1);
    const p = base(w[0]), a = w.slice(1);
    if (/^(cd|set-location|push-location|pushd)$/.test(p)) { const to = a.find((x) => !x.startsWith("-")); if (to && cwd !== null) cwd = place(to, cwd); continue; }
    yield { p, a, cwd };
    let inner = ""; // what a shell was asked to run
    if (p === "ssh") inner = rest(rest(a, "-p -i -l -o -F -J -b -c -D -E -I -L -m -R -S -W".split(" ")).slice(1), []).join(" ");
    else if (p === "wsl") inner = rest(a, ["-d", "-u", "--distribution", "--user", "--cd"]).join(" ");
    else if (/^(bash|sh|zsh|pwsh|powershell|cmd)$/.test(p)) { const k = a.findIndex((x) => /^(-\w*c|-command|\/c)$/i.test(x)); if (k >= 0) inner = a.slice(k + 1).join(" "); }
    if (inner && depth < 3) yield* runs(inner, p === "ssh" || p === "wsl" ? null : cwd, depth + 1);
  }
}
const place = (to, cwd) => { const t = to.replace(/^(~|\$HOME|\$env:USERPROFILE)(?=[\\/]|$)/i, os.homedir()); return cwd === null || /[$`]/.test(t) ? null : path.resolve(cwd, t); }; // null: cannot tell, so it is allowed

const CHANGE = "run create build pull push load import rm rmi start stop restart kill exec cp tag update rename commit prune down up deploy init remove scale bake".split(" ");
const GROUP = "compose container image volume network system builder stack service swarm buildx".split(" "), VALUED = "-H --host -c --context -f --file -p --project-name --profile --env-file --project-directory --config -l --log-level".split(" ");
export function dockerChange(cmd) {
  for (const { p, a } of runs(cmd, null)) if (p === "docker" || p === "docker-compose") { let r = rest(a, VALUED); if (GROUP.includes(r[0])) r = rest(r.slice(1), VALUED); if (CHANGE.includes(r[0])) return true; }
  return false;
}
// The Docker page of the NAS, driven through a browser: that is how the unexplained containers were made, with no docker command at all.
export const dockerPage = (code) => /\[(name|title)\s*[*^$~|]?=\s*\\*["']docker/i.test(code);

export function strayRepo(cmd, cwd) { // a new repo or clone that lands in Codex's own dated folder
  for (const r of runs(cmd, cwd)) {
    let a = r.a, at = r.cwd, to = null;
    if (r.p === "git") { if (a[0] === "-C") { at = at === null && !path.isAbsolute(a[1] || "") ? null : place(a[1] || ".", at ?? "."); a = a.slice(2); } }
    else if (r.p !== "gitea") continue;
    const plain = rest(a.slice(a[0] === "worktree" ? 2 : 1), "-b --branch --depth -o --origin -c --config --reference -j --jobs --template --separate-git-dir --initial-branch -B --reason".split(" ")), args = []; // options may also follow
    for (let k = 0; k < plain.length; k++) { if (/^(-b|--branch|--depth|-o|-c|-j)$/.test(plain[k])) k++; else if (!/^-|^\d?>/.test(plain[k])) args.push(plain[k]); }
    if (a[0] === "init") to = args[0] ?? ".";
    else if (a[0] === "clone" && args[0]) to = args[1] ?? base(args[0].replace(/\.git$/, ""));
    else if (a[0] === "worktree" && a[1] === "add") to = args[0];
    const dest = to && (at === null ? (path.isAbsolute(to) ? path.resolve(to) : null) : place(to, at));
    if (dest && /[\\/]Documents[\\/]Codex([\\/]|$)/i.test(dest)) return true;
  }
  return false;
}
const DOCKER_ASK = "Docker needs the owner's say first, by command or through the NAS web page. Do not look for another way. Tell them which containers or images, what each is for, and how it gets cleaned up, then ask them to reply: docker ok. Looking with docker ps, logs, images or inspect needs no approval. Other work can go on.";
const patched = (input) => [...JSON.stringify(input ?? "").matchAll(/\*\*\* (?:Add File|Delete File|Update File|Move to): (.+?)(?:\\r)?\\n/g)].map((m) => JSON.parse(`"${m[1]}"`).trim());

function uncommitted(files) { // which files this chat patched still differ from the last commit
  const out = []; for (const f of files) {
    let d = path.dirname(f); while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
    const r = spawnSync("git", ["-C", d, "status", "--porcelain", "--", f], { encoding: "utf8", timeout: 10000, windowsHide: true });
    if (r.status === 0 && r.stdout.trim()) out.push(f);
  } return out;
}

export function gate(e) {
  if (!e.session_id) return {};
  const first = (() => { try { const h = fs.openSync(e.transcript_path, "r"), b = Buffer.alloc(4096); fs.readSync(h, b); fs.closeSync(h); return b.toString(); } catch { return ""; } })();
  const helper = /"source":\{"subagent"/.test(first), file = path.join(STATE, `${e.session_id}.json`), s = load(file, { files: [], n: 0, docker: false }), save = () => { fs.mkdirSync(STATE, { recursive: true }); fs.writeFileSync(file, JSON.stringify(s)); };
  const ev = e.hook_event_name, cmd = e.tool_input?.command ?? e.tool_input?.cmd, id = e.session_id.replace(/-/g, "").slice(-8); // the front of a Codex id is the time, the same for chats opened together
  if (ev === "UserPromptSubmit") { s.docker = /^\s*(yes\W+)?docker ok\b/i.test(e.prompt || ""); s.n = 0; if (s.docker || fs.existsSync(file)) save(); return {}; }
  if (ev === "PreToolUse") {
    const code = e.tool_input?.code; if (typeof code === "string" && dockerPage(code) && !s.docker) return deny(DOCKER_ASK);
    if (typeof cmd !== "string" || /^\s*\*\*\* Begin Patch/.test(cmd)) return {};
    if (dockerChange(cmd) && !s.docker) return deny(DOCKER_ASK);
    if (strayRepo(cmd, path.resolve(e.cwd || ".", e.tool_input?.workdir || "."))) return deny(`Projects live in ${slash(PROJECTS)}, not in Codex's own dated folder. Run it again there, for example: git init "${slash(PROJECTS)}/<project name>". You may create that folder.`);
    return {};
  }
  if (ev === "PostToolUse") { if (!/apply_patch$/.test(e.tool_name || "")) return {}; const f = patched(e.tool_input).map((x) => path.resolve(e.cwd || ".", x)).filter((x) => !s.files.includes(x)); if (f.length) { s.files.push(...f); save(); } return {}; }
  if (helper) return {}; // the chat that started it commits
  delete process.env.CLAUDE_PROJECT_DIR; const plan = doneGate({ ...e, session_id: id });
  if (ev !== "Stop" || plan.decision || /^(Waiting|NOT DONE)/.test(plan.systemMessage || "")) return plan;
  const left = s.files.length ? uncommitted(s.files) : []; if (left.length !== s.files.length) { s.files = left; save(); }
  if (!left.length) return plan;
  const list = left.slice(0, 10).map((f) => `- ${slash(f)}`).join("\n") + (left.length > 10 ? `\n- and ${left.length - 10} more` : ""), why = (e.last_assistant_message || "").match(/^\W*NOT COMMITTED\W*:\s*\S.*/im);
  if (why) return plan;
  s.n++; save();
  if (s.n > 3) return { systemMessage: `NOT COMMITTED. Codex was reminded 3 times and left these:\n${list}` };
  return { decision: "block", reason: `You edited these files in this chat and they are not committed:\n${list}\nWhat to do now:\n1. Commit them by name: git add <file>, then git commit. Leave files you did not edit alone.\n2. The owner said not to commit, or you cannot? End your answer with the line "NOT COMMITTED: why", so they see it.` };
}
if (process.argv[2] === "codex") { let out = {}; try { out = gate(JSON.parse(fs.readFileSync(0, "utf8"))); } catch (err) { out = { systemMessage: `codex-gate could not check this: ${err.message}` }; } process.stdout.write(JSON.stringify(out)); }
