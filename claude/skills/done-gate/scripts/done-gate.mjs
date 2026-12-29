#!/usr/bin/env node
// done-gate: at every Stop, read this session's done-when.md, check each step for real,
// and send the agent back with the unfinished ones.
//
//   done-gate.mjs hook     SessionStart / UserPromptSubmit / Stop hook (JSON on stdin)
//   done-gate.mjs init     create this session's done-when.md, print its path
//   done-gate.mjs check    run the same checks now, without stopping
//   done-gate.mjs rules    list the rules
//
// It never runs a command written in done-when.md: that would let a checklist run things
// outside the permission system. Every command below is fixed and read-only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STATE_DIR = process.env.DONE_GATE_STATE || path.join(os.homedir(), ".local", "state", "done-gate");
const GATR_DIR = process.env.DONE_GATE_GATR || path.join(os.homedir(), ".local", "state", "gatr");
const MAX_SAME = 6; // identical rounds before the agent is let go and the user is told
const SELF = fileURLToPath(import.meta.url);

// ---------- small helpers ----------
const slash = (p) => p.replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
const norm = (p) => (process.platform === "win32" ? slash(p).toLowerCase() : slash(p)).replace(/\/+$/, "");
const words = (s) => s.toLowerCase().replace(/[`*_"'“”‘’]/g, "").replace(/[^\p{L}\p{N}#./-]+/gu, " ").trim();
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
const list = (a, n = 12) => a.slice(0, n).join(", ") + (a.length > n ? ` and ${a.length - n} more` : "");
const under = (p, dir) => norm(p) === norm(dir) || norm(p).startsWith(norm(dir) + "/");

function run(cmd, args, cwd, timeout = 25000) {
  const r = spawnSync(cmd, args, {
    cwd, timeout, encoding: "utf8", windowsHide: true, maxBuffer: 64 << 20,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
  const why = r.error ? (r.error.code === "ETIMEDOUT" ? `timed out after ${timeout / 1000}s` : r.error.message) : (r.stderr || "").trim().split("\n")[0];
  return { ok: !r.error && r.status === 0, status: r.status, out: r.stdout || "", why };
}
const git = (cwd, ...a) => run("git", a, cwd);
const gitLine = (cwd, ...a) => { const r = git(cwd, ...a); return r.ok ? r.out.trim() : ""; };

function rootOf(p) {
  let d = p;
  while (d && !fs.existsSync(d)) { const up = path.dirname(d); if (up === d) return ""; d = up; }
  try { if (!fs.statSync(d).isDirectory()) d = path.dirname(d); } catch { return ""; }
  return gitLine(d, "rev-parse", "--show-toplevel");
}

// ---------- state ----------
const stateFile = (id) => path.join(STATE_DIR, id.replace(/[^\w.-]/g, "_") + ".json");
function load(id) { try { return JSON.parse(fs.readFileSync(stateFile(id), "utf8")); } catch { return null; } }
function save(s) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const f = stateFile(s.id), tmp = f + "." + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(s)); fs.renameSync(tmp, f);
}
function status(root) {
  const r = git(root, "status", "--porcelain=v1", "-z", "--ignore-submodules=none");
  if (!r.ok) return { error: r.why || "git status failed", files: [] };
  const parts = r.out.split("\0"), files = [];
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    const xy = parts[i].slice(0, 2), file = parts[i].slice(3);
    if (/[RC]/.test(xy)) i++; // the old name follows
    files.push({ xy, file });
  }
  return { files };
}
const stamp = (root, f) => `${f.xy}|${mtime(path.join(root, f.file))}`;
const worktrees = (root) => gitLine(root, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
function snapshot(root) {
  return {
    head: gitLine(root, "rev-parse", "HEAD"),
    dirty: Object.fromEntries(status(root).files.map((f) => [f.file, stamp(root, f)])),
    stashes: gitLine(root, "stash", "list", "--format=%H").split("\n").filter(Boolean),
    worktrees: worktrees(root).map(norm),
  };
}
function begin(id, cwd, late) {
  const root = rootOf(cwd) || cwd;
  const s = { id, started: Date.now(), late, cwd, root, base: {}, prompts: [], seen: [], scan: {}, edits: [], shell: false, mutated: false, same: 0, last: "", waited: [] };
  if (rootOf(cwd)) s.base[norm(root)] = snapshot(root);
  return s;
}
const fileFor = (s) => path.join(s.root, ".done-gate", s.id.slice(0, 8), "done-when.md");

// ---------- what the session did (from its transcript, subagents included) ----------
const GIT_WRITE = /\bgit\b[^\n|;&]*\s(commit|push|merge|rebase|reset|checkout|switch|stash|tag|add|rm|mv|restore|cherry-pick|revert|apply|am)\b|\bgh\s+(pr|release|issue)\s+(create|merge|edit|close)\b|\bgit(ea)?-ship\b/;
function scan(s, transcript) {
  if (!transcript || !fs.existsSync(transcript)) return;
  const files = [transcript], sub = transcript.replace(/\.jsonl$/, "");
  try { for (const e of fs.readdirSync(sub, { recursive: true })) if (String(e).endsWith(".jsonl")) files.push(path.join(sub, String(e))); } catch { /* no subagents */ }
  for (const f of files) {
    const size = fs.statSync(f).size;
    let from = s.scan[f] ?? 0;
    if (size <= from) continue;
    const fd = fs.openSync(f, "r"); let rest = Buffer.alloc(0);
    try {
      while (from < size) {
        const buf = Buffer.alloc(Math.min(8 << 20, size - from));
        const n = fs.readSync(fd, buf, 0, buf.length, from); if (!n) break;
        from += n;
        const all = Buffer.concat([rest, buf.subarray(0, n)]), cut = all.lastIndexOf(10);
        rest = Buffer.from(all.subarray(cut + 1));
        if (cut >= 0) for (const line of all.subarray(0, cut).toString("utf8").split("\n")) scanLine(s, line, f === transcript);
      }
    } finally { fs.closeSync(fd); }
    s.scan[f] = from - rest.length;
  }
}
function scanLine(s, line, main) {
  if (!/tool_use|queued_command/.test(line)) return;
  let j; try { j = JSON.parse(line); } catch { return; }
  const a = j.attachment;
  if (Date.parse(j.timestamp || a?.timestamp) < s.started - 1000) return;
  if (main && a?.type === "queued_command" && (a.origin ? a.origin.kind === "human" : a.commandMode === "prompt")) {
    addPrompt(s, typeof a.prompt === "string" ? a.prompt : (a.prompt || []).map((b) => b.text || "").join("\n"));
  }
  if (j.type !== "assistant" || !Array.isArray(j.message?.content)) return;
  for (const b of j.message.content) {
    if (b.type !== "tool_use") continue;
    const p = b.input?.file_path || b.input?.notebook_path;
    if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name) && p) {
      const own = under(p, os.tmpdir()) || /\/\.done-gate\/|\/scratchpad\/|\/\.claude\/(projects|plans)\//i.test(slash(p));
      if (!own && !s.edits.includes(p)) s.edits.push(p);
    }
    if (/^(Bash|PowerShell)$/.test(b.name)) { s.shell = true; if (GIT_WRITE.test(b.input?.command || "")) s.mutated = true; }
  }
}

// ---------- what the user asked for, in their own words ----------
function addPrompt(s, text) {
  const t = (text || "").replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").replace(/<pasted_content[\s\S]*?<\/pasted_content[^>]*>/g, "").replace(/```[\s\S]*?```/g, "").trim();
  if (!t || /^(<|\/|This session is being continued|\[SYSTEM NOTIFICATION)/.test(t)) return;
  if (s.prompts.at(-1) !== t.slice(0, 20000)) s.prompts.push(t.slice(0, 20000));
}
const ASKS = [
  ["commit", /\bcommit\b(?!\s+(history|message|messages|hash|hashes|log|id|sha|tree|rules?|style|format)\b)/i],
  ["push", /\b(push)\b(?!\s*(back|notification|button|through|the limits?))/i],
  ["tests", /\b(run|rerun|pass|execute)\b[^.?!\n]{0,25}\btests?\b|\btest (it|this|everything|all)\b/i],
  ["pull request", /\b(open|create|make|raise|file)\b[^.?!\n]{0,15}\b(PR|pull request)\b/],
];
const NOT = "(?:don'?t|don’t|do not|never|without|not to|no need to|hold off(?: on)?|stop)\\b[^.?!\\n]{0,30}\\b";
function asks(prompts) {
  const found = new Map(); // kind -> {no, text}; the latest sentence wins
  const steps = [];
  for (const p of prompts) {
    for (const raw of p.replace(/["“][^"”\n]{0,300}["”]/g, " ").match(/[^.?!\n]+[.?!]?/g) || []) {
      const t = raw.trim();
      if (t.endsWith("?") && !/^(and |so |ok(ay)?,? |claude,? )?(can|could|would|will|please|may)\b/i.test(t)) continue;
      for (const [kind, re] of ASKS) {
        if (!re.test(t)) continue;
        if (kind === "commit" && /\b(the|a|last|this|that|each|every|which|latest|previous|first)\s+commit\b(?!\s+(the|all|it|them|everything|your))/i.test(t)) continue;
        const no = new RegExp(NOT + (kind === "tests" ? "tests?" : kind === "pull request" ? "(PR|pull request)" : kind), "i").test(t);
        found.set(kind, { no, text: t.slice(0, 160) });
      }
    }
    const bullets = p.split("\n").map((l) => l.match(/^\s*(?:\d+[.)]|[-*•]|step \d+:?)\s+(?:\[.\]\s*)?(.{4,})$/i)?.[1]?.trim()).filter(Boolean);
    if (bullets.length >= 2) steps.push(...bullets);
  }
  return { found, steps: [...new Set(steps)] };
}

// ---------- done-when.md ----------
export function parse(text) {
  const d = { items: [], leave: [], skip: [], waiting: "", bad: [] };
  let cur = null, fence = false;
  for (const line of text.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const box = line.match(/^\s*(?:[-*]|\d+[.)])\s*\[(.?)\]\s*(.*)$/);
    if (box) { cur = { done: /^[xX]$/.test(box[1]), text: box[2].trim(), gate: "", evidence: "", blocked: "" }; if (cur.text) d.items.push(cur); continue; }
    const kv = line.match(/^\s*(?:[-*]\s+)?(gate|evidence|blocked|leave|skip|waiting)\s*:\s*(.*)$/i);
    if (!kv) { if (cur && /^\s{2,}\S/.test(line)) { if (cur.evidence) cur.evidence += " " + line.trim(); else cur.text += " " + line.trim(); } continue; }
    const k = kv[1].toLowerCase(), v = kv[2].trim();
    if (k === "waiting") d.waiting = v;
    else if (k === "leave" || k === "skip") {
      const m = v.match(/^(.+?)\s+(?:—|–|--|-)\s+(.{4,})$/);
      if (!m) d.bad.push(`"${k}: ${v}" needs a reason: \`${k}: <what> — <why>\``);
      else if (k === "leave" && /^[`*./\\ ]*$/.test(m[1])) d.bad.push(`"leave: ${m[1]}" covers everything; name the files`);
      else d[k].push({ what: m[1].replace(/`/g, "").trim(), why: m[2], used: false });
    } else if (cur) cur[k] = v;
  }
  return d;
}
function left(ctx, root, file) {
  const f = file.replace(/\/$/, "");
  for (const l of ctx.doc.leave) {
    let w = slash(l.what).replace(/\/+$/, "");
    if (path.isAbsolute(l.what)) { if (!under(l.what, root)) continue; w = norm(l.what).slice(norm(root).length + 1); }
    const re = new RegExp("^" + w.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*") + "(/|$)", process.platform === "win32" ? "i" : "");
    if (re.test(f)) { l.used = true; return true; }
  }
  return false;
}

// ---------- checks: each returns a list of problems; empty means it passed ----------
const NOISE_DIR = /^(node_modules|target|dist|build|obj|bin|\.venv|venv|__pycache__|\.cache|\.next|\.nuxt|\.godot|\.import|Library|Temp|Logs|coverage|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.gradle|\.idea|\.vs|\.vscode|\.done-gate|\.claude|\.git|\.impeccable)$/i;
const NOISE_FILE = /(\.(log|tmp|temp|pyc|pyo|o|obj|pdb|class|db|db-\w+|sqlite\d?|swp|lock|tsbuildinfo)|^\.env.*|\.DS_Store|Thumbs\.db)$/i;

function ignoredWork(root, since) {
  const r = git(root, "ls-files", "-o", "-i", "--exclude-standard", "--directory", "-z");
  if (!r.ok) return { files: [], unsure: [`ignored files (${r.why})`] };
  const files = [], unsure = [], stop = Date.now() + 5000; let n = 0;
  const visit = (rel) => {
    const abs = path.join(root, rel); let st; try { st = fs.lstatSync(abs); } catch { return true; }
    if (st.isSymbolicLink()) return true;
    if (!st.isDirectory()) { if (st.mtimeMs >= since && !NOISE_FILE.test(path.basename(rel))) files.push(slash(rel)); return true; }
    if (NOISE_DIR.test(path.basename(rel))) return true;
    for (const e of fs.readdirSync(abs)) { if (++n > 40000 || Date.now() > stop) return false; if (!visit(path.join(rel, e))) return false; }
    return true;
  };
  for (const e of r.out.split("\0").filter(Boolean)) {
    if (e.split("/").some((x) => NOISE_DIR.test(x))) continue;
    if (!visit(e.replace(/\/$/, ""))) unsure.push(e);
  }
  return { files, unsure };
}
function hidden(root) { // files git was told to stop reporting, whose content differs from the index
  const out = [], r = git(root, "ls-files", "-v");
  for (const l of r.out.split("\n")) {
    if (!/^([a-z]|S) /.test(l)) continue;
    const f = l.slice(2), abs = path.join(root, f);
    if (!fs.existsSync(abs)) { if (l[0] !== "S") out.push(f); continue; }
    if (gitLine(root, "hash-object", "--", f) !== gitLine(root, "rev-parse", ":" + f)) out.push(f);
  }
  return out;
}

function checkCommit(ctx) {
  const bad = []; let fresh = false;
  if (!ctx.repos.length) return ["there is no git repository here, so nothing can be committed"];
  for (const root of ctx.repos) {
    const at = ctx.repos.length > 1 ? `${path.basename(root)}: ` : "", base = ctx.s.base[norm(root)];
    const dir = path.resolve(root, gitLine(root, "rev-parse", "--git-dir") || ".git");
    for (const [f, name] of [["MERGE_HEAD", "merge"], ["rebase-merge", "rebase"], ["rebase-apply", "rebase"], ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"], ["BISECT_LOG", "bisect"]])
      if (fs.existsSync(path.join(dir, f))) bad.push(`${at}a ${name} is still in progress`);
    if (!git(root, "symbolic-ref", "-q", "HEAD").ok) bad.push(`${at}HEAD is detached, so new commits are on no branch`);
    const st = status(root);
    if (st.error) { bad.push(`${at}git status could not run (${st.error})`); continue; }
    const g = { conflict: [], staged: [], changed: [], deleted: [], untracked: [], old: [] };
    for (const f of st.files) {
      if (f.file.startsWith(".done-gate/") || left(ctx, root, f.file)) continue;
      if (base?.dirty[f.file] === stamp(root, f)) g.old.push(f.file);
      else if (/U|AA|DD/.test(f.xy)) g.conflict.push(f.file);
      else if (f.xy === "??") g.untracked.push(f.file);
      else if (f.xy.includes("D")) g.deleted.push(f.file);
      else if (f.xy[1] === " ") g.staged.push(f.file);
      else g.changed.push(f.file);
    }
    if (g.conflict.length) bad.push(`${at}unresolved conflicts: ${list(g.conflict)}`);
    if (g.staged.length) bad.push(`${at}staged but not committed: ${list(g.staged)}`);
    if (g.changed.length) bad.push(`${at}changed but not committed: ${list(g.changed)}`);
    if (g.deleted.length) bad.push(`${at}deleted but not committed: ${list(g.deleted)}`);
    if (g.untracked.length) bad.push(`${at}new files never added: ${list(g.untracked)}`);
    if (g.old.length) bad.push(`${at}already uncommitted when the session began: ${list(g.old)}. Commit them, or name each with \`leave: <path> — <why>\``);
    const h = hidden(root).filter((f) => !left(ctx, root, f));
    if (h.length) bad.push(`${at}changes hidden from git status (assume-unchanged or skip-worktree): ${list(h)}`);
    const ig = ignoredWork(root, ctx.s.started);
    const igf = ig.files.filter((f) => !left(ctx, root, f)), igu = ig.unsure.filter((f) => !left(ctx, root, f));
    if (igf.length) bad.push(`${at}made this session but gitignored, so they exist only on this disk: ${list(igf)}. Force-add them, or name them with \`leave:\``);
    if (igu.length) bad.push(`${at}ignored folders too big to check: ${list(igu)}. Name them with \`leave:\` if nothing in them matters`);
    const stash = gitLine(root, "stash", "list", "--format=%H").split("\n").filter(Boolean).filter((x) => base && !base.stashes.includes(x));
    if (stash.length) bad.push(`${at}${stash.length} new stash entr${stash.length > 1 ? "ies hold" : "y holds"} uncommitted work`);
    const head = gitLine(root, "rev-parse", "HEAD");
    if (head && (base ? head !== base.head : Number(gitLine(root, "log", "-1", "--format=%ct")) * 1000 >= ctx.s.started - 1000)) fresh = true;
  }
  if (!fresh) bad.push("no commit has been made since this session began");
  return bad;
}
function checkPush(ctx, text) {
  const bad = [];
  if (!ctx.repos.length) return ["there is no git repository here, so nothing can be pushed"];
  for (const root of ctx.repos) {
    const at = ctx.repos.length > 1 ? `${path.basename(root)}: ` : "";
    const branch = gitLine(root, "symbolic-ref", "--short", "-q", "HEAD"), head = gitLine(root, "rev-parse", "HEAD");
    if (!branch) { bad.push(`${at}HEAD is detached, so there is no branch to compare`); continue; }
    const remotes = gitLine(root, "remote").split("\n").filter(Boolean);
    if (!remotes.length) { bad.push(`${at}no remote is configured`); continue; }
    const url = (r) => gitLine(root, "remote", "get-url", r);
    let want = remotes.filter((r) => new RegExp(`\\b${r.replace(/\W/g, "\\$&")}\\b`, "i").test(text) || (/\bgithub\b/i.test(text) && /github\.com/i.test(url(r))) || (/\bgitea|nas\b/i.test(text) && /gitea|:2222/i.test(url(r))));
    if (/\b(both|all|every|each)\b[^.]*\bremotes?\b|\beverywhere\b|\bboth\b/i.test(text)) want = remotes;
    if (/\bgithub\b/i.test(text) && !want.some((r) => /github/i.test(r + url(r)))) bad.push(`${at}no GitHub remote is configured`);
    if (/\bgitea\b/i.test(text) && !want.some((r) => /gitea|:2222/i.test(r + url(r)))) bad.push(`${at}no Gitea remote is configured`);
    if (!want.length) { const up = gitLine(root, "config", `branch.${branch}.remote`); want = [remotes.includes(up) ? up : remotes.includes("origin") ? "origin" : remotes[0]]; }
    for (const r of want) {
      const ls = git(root, "ls-remote", r, `refs/heads/${branch}`);
      if (!ls.ok) { bad.push(`${at}could not ask ${r} what it has (${ls.why})`); continue; }
      const sha = ls.out.split(/\s/)[0];
      if (!sha) bad.push(`${at}${r} has no branch ${branch}`);
      else if (sha !== head && !git(root, "merge-base", "--is-ancestor", head, sha).ok) bad.push(`${at}${r}/${branch} is at ${sha.slice(0, 8)}, but this machine is at ${head.slice(0, 8)}`);
    }
  }
  return bad;
}

const KINDS = { tests: /test|spec|pytest|vitest|jest|playwright|check/i, lint: /lint|clippy|ruff|eslint|format|fmt|prettier/i, build: /build|compile|tsc|cargo check|make/i, types: /tsc|type|mypy|pyright/i, any: /./ };
function gateRuns(ctx) {
  if (ctx.gates) return ctx.gates;
  const out = [];
  let dirs = []; try { dirs = fs.readdirSync(GATR_DIR); } catch { /* gatr never ran */ }
  for (const d of dirs) {
    const full = path.join(GATR_DIR, d);
    if (mtime(full) < ctx.s.started) continue;
    for (const f of fs.readdirSync(full)) {
      if (!f.endsWith(".meta.json") || mtime(path.join(full, f)) < ctx.s.started) continue;
      try {
        const m = JSON.parse(fs.readFileSync(path.join(full, f), "utf8"));
        m.at = Date.parse(m.started.replace(/T(\d\d)-(\d\d)-(\d\d)/, "T$1:$2:$3"));
        if (m.at >= ctx.s.started - 1000 && ctx.repos.concat(ctx.s.cwd).some((r) => under(m.project_path, r))) out.push(m);
      } catch { /* half-written record */ }
    }
  }
  return (ctx.gates = out.sort((a, b) => a.at - b.at));
}
function newestChange(ctx) {
  if (ctx.newest) return ctx.newest;
  let best = { t: 0, f: "" };
  for (const root of ctx.repos) {
    const base = ctx.s.base[norm(root)]?.head;
    const files = status(root).files.map((f) => f.file);
    if (base) files.push(...gitLine(root, "diff", "--name-only", base, "HEAD").split("\n").filter(Boolean));
    for (const f of files) { if (/\.(md|txt)$/i.test(f) || f.startsWith(".done-gate/")) continue; const t = mtime(path.join(root, f)); if (t > best.t) best = { t, f }; }
  }
  return (ctx.newest = best);
}
function checkGate(ctx, kind, tag) {
  const all = gateRuns(ctx).filter((m) => (tag ? m.tag === tag : !/^red-/.test(m.tag) && KINDS[kind].test(`${m.tag} ${m.cmd}`)));
  if (!all.length) return [tag ? `no gatr run tagged "${tag}" in this session` : `no ${kind === "any" ? "" : kind + " "}run recorded this session. Run it as \`gatr run --tag <name> -- <cmd>\``];
  const latest = new Map(); for (const m of all) latest.set(m.tag + "\0" + m.cmd, m);
  const bad = [], newest = newestChange(ctx);
  for (const m of latest.values()) {
    if (m.exit !== 0) bad.push(`"${m.cmd}" last exited ${m.exit}`);
    else if (/\b(no tests? (ran|found|collected)|collected 0 items|ran 0 tests|running 0 tests\b(?![\s\S]*running [1-9]))/i.test((m.tail || []).join("\n"))) bad.push(`"${m.cmd}" ran no tests`);
  }
  const last = [...latest.values()].at(-1);
  if (!bad.length && newest.t > last.at + 1000) bad.push(`${newest.f} changed after "${last.cmd}" ran, so that result is out of date`);
  return bad;
}
const checkRed = (ctx) => (gateRuns(ctx).some((m) => /^red-/.test(m.tag) && m.exit !== 0) ? [] : ["no failing run tagged red-<name> in this session"]);

function checkMessages(ctx) {
  const bad = [];
  for (const root of ctx.repos) {
    const base = ctx.s.base[norm(root)]?.head; if (!base) continue;
    for (const c of gitLine(root, "log", "--format=%h%x1f%B%x1e", `${base}..HEAD`).split("\x1e")) {
      const [h, b] = c.trim().split("\x1f"); if (!b) continue;
      if (b.trim().includes("\n")) bad.push(`${h} has more than one line`);
      else if (!/^\w+\([^)]+\)!?: \S/.test(b.trim())) bad.push(`${h} is not \`type(scope): summary\``);
    }
  }
  return bad;
}
function checkMerge(ctx, text) {
  const m = text.replace(/`/g, "").match(/\bmerged?\s+(?:the\s+)?(?:branch\s+)?([\w./-]+)\s+(?:branch\s+)?(?:in)?to\s+(?:the\s+)?([\w./-]+)/i);
  if (!m) return ["name both branches, as in `merge feat/x into main`"];
  const root = ctx.repos.find((r) => git(r, "rev-parse", "-q", "--verify", m[1]).ok);
  if (!root) return [`no branch named ${m[1]}`];
  if (!git(root, "rev-parse", "-q", "--verify", m[2]).ok) return [`no branch named ${m[2]}`];
  return git(root, "merge-base", "--is-ancestor", m[1], m[2]).ok ? [] : [`${m[2]} does not contain ${m[1]}`];
}
function checkTag(ctx, text) {
  const t = text.match(/v?\d+\.\d+[\w.-]*/)[0].replace(/[.-]$/, "");
  return ctx.repos.some((r) => git(r, "rev-parse", "-q", "--verify", `refs/tags/${t}`).ok) ? [] : [`no tag ${t}`];
}
function checkPr(ctx) {
  const bad = [];
  for (const root of ctx.repos) {
    const branch = gitLine(root, "symbolic-ref", "--short", "-q", "HEAD"), head = gitLine(root, "rev-parse", "HEAD");
    const r = run("gh", ["pr", "list", "--head", branch, "--state", "all", "--json", "number,state,headRefOid"], root);
    if (!r.ok) { bad.push(`could not ask GitHub (${r.why})`); continue; }
    const pr = JSON.parse(r.out).find((p) => p.state !== "CLOSED");
    if (!pr) bad.push(`no open pull request for ${branch}`);
    else if (pr.state === "OPEN" && pr.headRefOid !== head) bad.push(`PR #${pr.number} is missing the newest local commits`);
  }
  return bad;
}
function checkIssues(ctx, text) {
  const bad = [];
  for (const [, n] of text.matchAll(/#(\d+)/g)) {
    const r = run("itr", ["get", n, "-f", "json"], ctx.repos[0] || ctx.s.cwd);
    if (!r.ok) { bad.push(`could not read itr #${n}`); continue; }
    const st = r.out.match(/"status"\s*:\s*"([^"]+)"/)?.[1] || "unknown";
    if (!/^(done|closed|resolved|wontfix)$/i.test(st)) bad.push(`itr #${n} is still ${st}`);
  }
  return bad;
}
function pathsIn(text) {
  const out = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((x) => /^[\w.~:/\\ @()+-]+$/.test(x) && /[./\\]/.test(x) && !/^(--?|https?:)/.test(x) && !/^v?\d+(\.\d+)+$/.test(x));
  for (const m of text.replace(/`[^`]*`/g, " ").matchAll(/(?:^|[\s("])((?:[\w.@-]+[/\\])*[\w@-][\w.@-]*\.[A-Za-z][A-Za-z0-9]{0,5})(?=$|[\s,;:)".])/g)) if (!/^(e\.g|i\.e|etc)$/i.test(m[1])) out.push(m[1]);
  if (!out.length) for (const m of text.matchAll(/\b(README|CHANGELOG|CLAUDE|AGENTS|ROADMAP|HANDOFF|RESUME)\b/g)) out.push(m[1] + ".md");
  return [...new Set(out)];
}
function find(ctx, p) {
  const h = p.replace(/^~(?=[/\\])/, os.homedir());
  const c = path.isAbsolute(h) ? [h] : [...ctx.repos, ctx.s.cwd, ctx.s.root].map((r) => path.join(r, h));
  return c.find((x) => fs.existsSync(x)) || "";
}
function touched(p, since) {
  if (mtime(p) >= since) return true;
  try { return fs.statSync(p).isDirectory() && fs.readdirSync(p).some((f) => mtime(path.join(p, f)) >= since); } catch { return false; }
}
function checkFiles(ctx, text) {
  const ps = pathsIn(text), bad = [];
  if (/\b(delete|remove)d?\b/i.test(text)) return ps.filter((p) => find(ctx, p)).map((p) => `${p} still exists`);
  if (/\b(move|rename)d?\b/i.test(text) && ps.length >= 2) {
    const to = ps.at(-1), dst = find(ctx, to);
    for (const p of ps.slice(0, -1)) {
      if (find(ctx, p)) bad.push(`${p} is still in its old place`);
      if (!dst) bad.push(`${to} does not exist`);
      else if (fs.statSync(dst).isDirectory() && !fs.existsSync(path.join(dst, path.basename(p)))) bad.push(`${path.basename(p)} is not in ${to}`);
    }
    return bad;
  }
  for (const p of ps) {
    const f = find(ctx, p);
    if (!f) bad.push(`${p} does not exist`);
    else if (fs.statSync(f).isFile() && !fs.statSync(f).size) bad.push(`${p} is empty`);
    else if (!touched(f, ctx.s.started)) bad.push(`${p} has not changed this session`);
  }
  return bad;
}
function checkPlaceholders(ctx) {
  const bad = [];
  for (const root of ctx.repos) {
    const d = git(root, "diff", "-U0", ctx.s.base[norm(root)]?.head || "HEAD"); let f = "";
    const hit = (l) => /\b(TODO|FIXME|TBD|XXX)\b|lorem ipsum/i.test(l);
    for (const l of d.out.split("\n")) { if (l.startsWith("+++ ")) f = l.slice(6); else if (l[0] === "+" && hit(l)) bad.push(`${f}: ${l.slice(1).trim().slice(0, 80)}`); }
    for (const u of status(root).files) if (u.xy === "??") try { const t = fs.readFileSync(path.join(root, u.file), "utf8").split("\n").find(hit); if (t) bad.push(`${u.file}: ${t.trim().slice(0, 80)}`); } catch { /* a folder */ }
  }
  return bad.length ? [`placeholders left: ${list(bad, 5)}`] : [];
}

// ---------- the rule table: every rule whose words appear in a step is run ----------
const no = (verb) => new RegExp(NOT + verb, "i");
export const RULES = [
  { id: "commit", says: "commit", when: (t) => /\bcommit(ted|ting)?\b/i.test(t) && !no("commit").test(t), run: checkCommit, means: "git status is clean in every repo this session touched: nothing staged, changed, deleted, untracked, conflicted, stashed, hidden from status, half-merged, on a detached HEAD, or made this session but gitignored; and a new commit exists" },
  { id: "no-commit", says: "don't commit", when: (t) => no("commit").test(t), run: (c) => c.repos.filter((r) => c.s.base[norm(r)] && gitLine(r, "rev-parse", "HEAD") !== c.s.base[norm(r)].head).map((r) => `${path.basename(r)} has new commits`), means: "HEAD has not moved" },
  { id: "messages", says: "one-line commits, commit messages", when: (t) => /one-line commit|commit messages?|conventional commit/i.test(t), run: checkMessages, means: "each new commit is one line, type(scope): summary" },
  { id: "push", says: "push", when: (t) => /\bpush(ed|ing)?\b/i.test(t) && !no("push").test(t), run: checkPush, means: "each named remote is asked live and has this branch's newest commit" },
  { id: "no-push", says: "don't push", when: (t) => no("push").test(t), run: (c) => c.repos.filter((r) => { const b = c.s.base[norm(r)], h = gitLine(r, "rev-parse", "HEAD"); return b && b.head !== h && gitLine(r, "branch", "-r", "--contains", h); }).map((r) => `${path.basename(r)}: the new commits are on a remote`), means: "no remote has the new commits" },
  { id: "merge", says: "merge X into Y", when: (t) => /\bmerged?\b/i.test(t) && !/\bmerge (conflicts?|request)\b/i.test(t) && !no("merge").test(t), run: checkMerge, means: "Y contains X" },
  { id: "tag", says: "tag v1.2.3", when: (t) => /\b(tag|release)(ged|d)?\b/i.test(t) && /v?\d+\.\d+/.test(t), run: checkTag, means: "the tag exists" },
  { id: "pr", says: "pull request, PR (GitHub)", when: (t, c) => /\bpull request\b|\bPR\b/.test(t) && c.repos.some((r) => /github\.com/i.test(gitLine(r, "remote", "-v"))), run: checkPr, means: "a pull request is open or merged and has the newest commit" },
  { id: "tests", says: "tests pass, run the tests", when: (t) => /\btests?\b[^.]*\b(pass(es|ed|ing)?|green|succeed|run|ran)\b|\b(run|rerun|pass)\b[^.]*\btests?\b|\btest suite\b/i.test(t), run: (c, t, i) => checkGate(c, "tests", i.gate), means: "gatr recorded the run this session, the newest run of each command exited 0, tests really ran, and no code changed since" },
  { id: "lint", says: "lint, format", when: (t) => /\blint(s|ed|ing|er)?\b|\b(formatter|formatting) (passes|is clean)/i.test(t), run: (c, t, i) => checkGate(c, "lint", i.gate), means: "same, for lint" },
  { id: "types", says: "typecheck", when: (t) => /\btype-?\s?checks?\b/i.test(t), run: (c, t, i) => checkGate(c, "types", i.gate), means: "same, for types" },
  { id: "build", says: "build passes, it compiles", when: (t) => /\b(build|compile)s?\b[^.]*\b(pass(es)?|clean(ly)?|succeeds?|green|works)\b|\bit (builds|compiles)\b|\brun (the|a) build\b/i.test(t), run: (c, t, i) => checkGate(c, "build", i.gate), means: "same, for the build" },
  { id: "red", says: "red check, seen failing", when: (t) => /\bred[- ](check|run)\b|\bseen? (it |them )?fail/i.test(t), run: checkRed, means: "a failing gatr run tagged red-<name> exists" },
  { id: "issues", says: "close #12", when: (t) => /\b(close|finish|resolve|complete)d?\b/i.test(t) && /#\d+/.test(t), run: checkIssues, means: "itr says the issue is done" },
  { id: "placeholders", says: "no TODOs, no placeholders", when: (t) => /\bno\b[^.]*\b(todos?|placeholders?|stubs?)\b/i.test(t), run: checkPlaceholders, means: "no TODO, FIXME, TBD or filler in the lines added" },
  { id: "files", says: "create, write, update, move or delete a named file", when: (t) => /\b(create|write|add|update|edit|save|document|record|fill|generate|produce|delete|remove|move|rename)[ds]?\b/i.test(t) && pathsIn(t).length > 0, run: checkFiles, means: "the file exists, is not empty and changed this session; or it is gone, or moved" },
];

// ---------- judge ----------
function reposFor(s, cwd) {
  const roots = new Map(), add = (r) => r && roots.set(norm(r), r);
  for (const d of new Set(s.edits.map((e) => path.dirname(e)))) add(rootOf(d));
  const home = rootOf(s.root), b = home && s.base[norm(home)];
  if (home) {
    const now = snapshot(home), moved = b && JSON.stringify([now.head, now.dirty]) !== JSON.stringify([b.head, b.dirty]);
    s.moved = !!moved;
    if (moved || !roots.size) add(home);
    for (const w of worktrees(home)) if (b && !b.worktrees.includes(norm(w))) add(w);
  }
  if (cwd && !under(cwd, s.root)) add(rootOf(cwd));
  return [...roots.values()];
}
export function judge(s, cwd) {
  const file = fileFor(s), exists = fs.existsSync(file);
  const doc = parse(exists ? fs.readFileSync(file, "utf8") : "");
  const ctx = { s, doc, repos: reposFor(s, cwd) };
  const want = asks(s.prompts), out = { file, exists, fails: [], done: [], word: [], blocked: [], notes: [], doc, waiting: "" };

  for (const k of ["commit", "push"]) if (want.found.get(k)?.no) {
    const p = RULES.find((r) => r.id === "no-" + k).run(ctx);
    if (p.length) out.notes.push(`You said "${want.found.get(k).text}", but ${p.join("; ")}.`);
  }
  const changed = s.edits.length > 0 || s.mutated || (s.shell && s.moved);
  const asked = [...want.found].filter(([, v]) => !v.no);
  out.needed = changed || asked.length > 0 || want.steps.length > 0;
  if (!exists || !doc.items.length) {
    if (out.needed) {
      const why = changed ? "this session changed things" : "the user asked for specific work";
      out.fails.push({ text: "Write done-when.md", why: [`${why}, and ${exists ? "the checklist is empty" : "there is no checklist"}. Run \`node "${slash(SELF)}" init\`, then list every step the user asked for, in their words`] });
    }
  }
  const skipped = (t) => doc.skip.some((k) => { const w = words(k.what); const hit = w.length > 3 && (words(t).includes(w) || w.includes(words(t))); if (hit) k.used = true; return hit; });
  const covers = (t) => doc.items.some((i) => words(i.text).includes(words(t))) || skipped(t);
  for (const [kind, v] of asked) {
    const id = { "pull request": "pr" }[kind] || kind;
    const has = doc.items.some((i) => (id === "pr" ? /\bpull request\b|\bPR\b/.test(i.text) : RULES.find((r) => r.id === id).when(i.text, ctx)));
    if (exists && !has && !skipped(v.text)) out.fails.push({ text: `Missing step: ${kind}`, why: [`the user said "${v.text}", and no step covers it`] });
  }
  if (exists) for (const t of want.steps) if (!covers(t)) out.fails.push({ text: `Missing step: ${t.slice(0, 120)}`, why: ["it is in the user's list but not in done-when.md. Add it word for word, or `skip: <its words> — <why>`"] });
  for (const t of s.seen) if (!doc.items.some((i) => words(i.text) === words(t)) && !skipped(t)) out.fails.push({ text: t, why: ["this step was removed or reworded. Put it back, or `skip: <its words> — <why>`"] });
  for (const b of doc.bad) out.fails.push({ text: "done-when.md", why: [b] });

  for (const i of doc.items) {
    if (!s.seen.some((t) => words(t) === words(i.text))) s.seen.push(i.text);
    if (i.blocked) { out.blocked.push({ text: i.text, why: i.blocked }); continue; }
    if (!i.done) { out.fails.push({ text: i.text, why: ["not ticked"] }); continue; }
    const rules = RULES.filter((r) => r.when(i.text, ctx));
    if (i.gate && !rules.some((r) => /^(tests|lint|types|build)$/.test(r.id))) rules.push({ id: "gate", run: (c) => checkGate(c, "any", i.gate) });
    const why = [];
    for (const r of rules) {
      if (["commit", "push"].includes(r.id) && want.found.get(r.id)?.no) continue;
      try { why.push(...r.run(ctx, i.text, i)); } catch (e) { why.push(`the ${r.id} check could not run (${e.message})`); }
    }
    if (!rules.length) {
      if (i.evidence.length < 15) why.push("no rule can check this step. Add `evidence:` saying what you saw and where, or `gate: <gatr tag>`");
      for (const m of i.evidence.matchAll(/`([^`\s]+[/\\][^`\s]+|[\w-]+\.[a-z]{1,5})`/g)) if (!find(ctx, m[1].replace(/:\d+$/, ""))) why.push(`its evidence names ${m[1]}, which does not exist`);
    }
    if (why.length) out.fails.push({ text: i.text, why: [...new Set(why)] });
    else if (rules.length) out.done.push(i.text);
    else out.word.push({ text: i.text, why: i.evidence });
  }
  out.waiting = doc.waiting;
  return out;
}

// ---------- words for the agent and for the user ----------
const steps = (a) => a.map((f, n) => `${n + 1}. ${f.text}\n${f.why.map((w) => `   - ${w}`).join("\n")}`).join("\n");
const forAgent = (r) => `done-gate: you are not finished. These are the unfinished steps:\n\n${steps(r.fails)}\n\nChecklist: ${slash(r.file)}\nDo the work, then tick the step. Do not tick what is not done. If only the user can unblock a step, add \`blocked: <what you need>\` under it. If you must ask something before going on, add \`waiting: <question>\` and ask it.`;
function forUser(r) {
  const l = [];
  if (r.done.length) l.push(`${r.done.length} checked`);
  if (r.word.length) l.push(`${r.word.length} on the agent's word only: ${r.word.map((w) => w.text).join("; ")}`);
  if (r.blocked.length) l.push(`blocked: ${r.blocked.map((b) => `${b.text} (${b.why})`).join("; ")}`);
  for (const k of ["leave", "skip"]) if (r.doc[k].length) l.push(`${k === "leave" ? "left uncommitted" : "skipped"}: ${r.doc[k].map((x) => `${x.what} (${x.why})`).join("; ")}`);
  return [...r.notes, l.length ? `done-gate: ${l.join(" | ")}` : ""].filter(Boolean).join("\n");
}

// ---------- hook ----------
export function hook(e) {
  const id = e.session_id; if (!id || e.agent_id) return {};
  let s = load(id);
  const event = e.hook_event_name;
  if (!s) s = begin(id, e.cwd || process.cwd(), event !== "SessionStart");
  if (event === "SessionStart") {
    save(s);
    return { hookSpecificOutput: { hookEventName: event, additionalContext: `done-gate is on. Before you change anything, run \`node "${slash(SELF)}" init\` and list in ${slash(fileFor(s))} every step the user asked for, in their own words, one \`- [ ]\` each. When you stop, a script checks each step for real (a "commit" step fails while git status shows anything) and sends you back with what is unfinished. The done-gate skill has the rules.` } };
  }
  if (event === "UserPromptSubmit") { addPrompt(s, e.prompt); s.same = 0; s.last = ""; save(s); return {}; }
  if (event !== "Stop") return {};

  scan(s, e.transcript_path);
  const tasks = (e.background_tasks || []).filter((t) => !/^(completed|failed|killed|stopped)$/.test(t.status));
  const fresh = tasks.filter((t) => !/^(shell|monitor)$/.test(t.type) || !(s.tasks || []).includes(t.id));
  s.tasks = [...new Set([...(s.tasks || []), ...tasks.map((t) => t.id)])];
  if (fresh.length) { save(s); return { systemMessage: `done-gate: not checked yet, ${fresh.length} background task${fresh.length > 1 ? "s are" : " is"} still running` }; }

  const r = judge(s, e.cwd);
  if (!r.fails.length) { s.same = 0; save(s); const m = forUser(r); return m ? { systemMessage: m } : {}; }
  if (r.waiting && !s.waited.includes(r.waiting)) { // a question is good for one stop
    s.waited.push(r.waiting); save(s);
    return { systemMessage: `done-gate: waiting for you: ${r.waiting}\nStill unfinished: ${r.fails.map((f) => f.text).join("; ")}` };
  }
  const sig = JSON.stringify(r.fails);
  s.same = sig === s.last ? s.same + 1 : 1; s.last = sig; save(s);
  if (s.same > MAX_SAME) return { systemMessage: `done-gate: NOT DONE. The agent was sent back ${MAX_SAME} times without progress. These are the unfinished steps:\n${steps(r.fails)}${forUser(r) ? "\n" + forUser(r) : ""}` };
  return { decision: "block", reason: forAgent(r), ...(r.notes.length ? { systemMessage: r.notes.join("\n") } : {}) };
}

// ---------- command line ----------
const TEMPLATE = `# Done when

<!-- One box per step the user asked for, in their words. Under a step you may add:
       gate: <gatr tag>        the recorded run that proves it
       evidence: <what you saw, and where>   for steps no rule can check
       blocked: <what you need from the user>
     On their own lines:
       leave: <path> — <why>   a file that stays uncommitted (shown to the user)
       skip: <words> — <why>   something asked for that you are not doing (shown to the user)
       waiting: <question>     lets you stop once to ask it -->

`;
function main(argv) {
  const cmd = argv[0];
  if (cmd === "hook") {
    let out = {};
    try { out = hook(JSON.parse(fs.readFileSync(0, "utf8"))); }
    catch (e) { out = { systemMessage: `done-gate broke and checked NOTHING: ${e.message}` }; }
    process.stdout.write(JSON.stringify(out)); return 0;
  }
  if (cmd === "rules") {
    for (const r of RULES) console.log(`${r.id.padEnd(13)} ${r.says}\n${" ".repeat(14)}passes when: ${r.means}`);
    console.log("anything else  needs evidence: and is reported to the user as the agent's word only"); return 0;
  }
  if (cmd !== "init" && cmd !== "check") { console.error("usage: done-gate.mjs hook | init | check | rules"); return 2; }
  const id = process.env.CLAUDE_CODE_SESSION_ID;
  if (!id) { console.error("done-gate: CLAUDE_CODE_SESSION_ID is not set, so I cannot tell which session this is"); return 2; }
  let s = load(id); if (!s) { s = begin(id, process.cwd(), true); save(s); }
  const f = fileFor(s);
  if (cmd === "init") {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const ig = path.join(s.root, ".done-gate", ".gitignore"); if (!fs.existsSync(ig)) fs.writeFileSync(ig, "*\n");
    if (!fs.existsSync(f)) fs.writeFileSync(f, TEMPLATE);
    console.log(slash(f)); return 0;
  }
  const r = judge(s, process.cwd());
  const ctx = { s, doc: r.doc, repos: reposFor(s, process.cwd()) };
  for (const i of r.doc.items) console.log(`[${i.done ? "x" : " "}] ${i.text}\n    checked by: ${RULES.filter((x) => x.when(i.text, ctx)).map((x) => x.id).join(", ") || (i.gate ? "gate " + i.gate : "nothing; needs evidence")}`);
  console.log(r.fails.length ? `\nThese are the unfinished steps:\n${steps(r.fails)}` : "\nNothing unfinished.");
  if (forUser(r)) console.log("\n" + forUser(r));
  return r.fails.length ? 1 : 0;
}
if (process.argv[1] && norm(fs.realpathSync(process.argv[1])) === norm(fs.realpathSync(SELF))) process.exitCode = main(process.argv.slice(2));
