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
const LARGE = 3; // files changed: from here on, work is a task and needs a checklist
const MAX_ROUNDS = 15; // rounds of any kind after one user message
const SELF = fileURLToPath(import.meta.url);

// ---------- small helpers ----------
const slash = (p) => p.replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
const norm = (p) => (process.platform === "win32" ? slash(p).toLowerCase() : slash(p)).replace(/\/+$/, "");
const words = (s) => s.toLowerCase().replace(/[`*_"'“”‘’]/g, "").replace(/[^\p{L}\p{N}#./-]+/gu, " ").trim();
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
const newest = (p) => { try { const s = fs.statSync(p); return Math.max(s.mtimeMs, s.ctimeMs, s.birthtimeMs); } catch { return 0; } };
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
const git = (cwd, ...a) => run("git", ["-c", "color.ui=false", "-c", "core.quotePath=false", ...a], cwd, a[0] === "ls-remote" ? 12000 : 25000);
const gitLine = (cwd, ...a) => { const r = git(cwd, ...a); return r.ok ? r.out.trim() : ""; };

function rootOf(p) { // nearest folder with a .git, without starting git
  let d = path.resolve(p);
  for (;;) {
    if (fs.existsSync(path.join(d, ".git"))) return slash(d);
    const up = path.dirname(d); if (up === d) return ""; d = up;
  }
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
  const r = git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none");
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
const headTime = (root) => Number(gitLine(root, "log", "-1", "--format=%ct")) * 1000;
const newStashes = (root, since) => gitLine(root, "stash", "list", "--format=%gd %ct").split("\n").filter(Boolean).map((l) => l.split(" ")).filter(([, t]) => Number(t) * 1000 >= since - 1000).map(([n]) => n);
const snapshot = (root) => ({ head: gitLine(root, "rev-parse", "HEAD"), dirty: Object.fromEntries(status(root).files.map((f) => [f.file, stamp(root, f)])) });
function isOld(s, root, f) { // already like this before the session began
  const b = s.base[norm(root)];
  if (b) return b.dirty[f.file] === stamp(root, f);
  const t = newest(path.join(root, f.file)); return t > 0 && t < s.started;
}
function moved(s, root) {
  const b = s.base[norm(root)];
  if (b ? gitLine(root, "rev-parse", "HEAD") !== b.head : headTime(root) >= s.started - 1000) return true;
  const now = status(root).files;
  return now.some((f) => !f.file.startsWith(".done-gate/") && !isOld(s, root, f)) || (b && now.length < Object.keys(b.dirty).length) || newStashes(root, s.started).length > 0;
}
function begin(e, late) {
  const cwd = e.cwd || process.cwd(), root = rootOf(cwd) || slash(cwd);
  const s = { id: e.session_id, started: Date.now(), cwd, root, base: {}, prompts: [], seen: [], scan: {}, edits: [], roots: [], act: 0, passed: {}, wrote: false, mutated: false, same: 0, rounds: 0, last: "", waited: [], noted: [] };
  if (late) { // the state is new but the session is not: read what happened before
    const first = firstTime(e.transcript_path); if (first) s.started = first;
    s.late = true; scan(s, e.transcript_path); s.late = false;
  } else if (rootOf(cwd)) s.base[norm(root)] = snapshot(root);
  return s;
}
function firstTime(f) {
  try {
    const fd = fs.openSync(f, "r"), b = Buffer.alloc(1 << 20), n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd);
    return Date.parse(b.subarray(0, n).toString("utf8").match(/"timestamp":"([^"]+)"/)?.[1]) || 0;
  } catch { return 0; }
}
const fileFor = (s) => path.join(s.root, ".done-gate", s.id.slice(0, 8), "done-when.md");

// ---------- what the session did (from its transcript, subagents included) ----------
const READS = new Set("ls cat head tail grep egrep rg wc uniq cut tr echo printf stat file du df which type command pwd cd test [ [[ date env printenv diff cmp jq true false sleep basename dirname realpath readlink kgr ccq less more nl od xxd tree ps whoami hostname uname set export local read shift return exit break continue : cygpath sha256sum md5sum column paste seq select-object sort-object format-table format-list measure-object select-string out-string write-output write-host test-path resolve-path".split(" "));
const KEYWORDS = /^(?:(?:do|then|else|if|elif|while|until|time|!|\{|\(|builtin|command(?!\s+-[vV])|xargs(?:\s+-\S+(?:\s+\d+)?)*|timeout\s+\S+|nohup|env|[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*))\s+)+/;
function gitWrites(rest) { // the words after `git`
  const m = rest.match(/^(?:\s+(?:-C\s+(?:"[^"]*"|\S+)|-c\s+\S+|--?[\w-]+(?:=\S+)?))*\s+([a-z][\w-]*)(.*)$/s); if (!m) return false;
  const [, sub, args] = m, a = args.trim();
  if (/^(status|log|diff|show|rev-parse|rev-list|ls-files|ls-tree|ls-remote|cat-file|fetch|blame|annotate|describe|shortlog|reflog|grep|for-each-ref|name-rev|merge-base|show-ref|show-branch|version|help|var|count-objects|check-ignore|check-attr|whatchanged|diff-tree|diff-index|diff-files|range-diff|cherry|symbolic-ref|hash-object|verify-commit|fsck|config)$/.test(sub)) return false;
  if (sub === "stash") return !/^(list|show)\b/.test(a);
  if (sub === "tag") return a !== "" && !/(^|\s)(-l|--list|-n\d*|--contains|--points-at|--merged|--sort\S*)\b/.test(a);
  if (sub === "branch") return /(^|\s)-[dDmMcCf]\b|--delete|--move|--force/.test(a) || /^[\w./]+(\s|$)/.test(a);
  if (sub === "worktree") return !/^list\b/.test(a);
  if (sub === "remote") return /^(add|remove|rm|rename|set-url|prune)\b/.test(a);
  if (sub === "submodule") return a !== "" && !/^(status|summary)\b/.test(a);
  return true; // anything unknown is taken as a write
}
function shellKind(cmd) { // "git": writes to a repo's history or index; "write": may change files; "": only reads
  let kind = "";
  const bare = cmd.replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\s*\1\b/g, " HEREDOC ").replace(/\d?>&\d|&>\s*\/dev\/null|\d?>>?\s*(\/dev\/null|\$null|NUL)\b/g, " ");
  if (/HEREDOC/.test(bare) || />/.test(bare.replace(/"[^"]*"|'[^']*'/g, " ").replace(/[-=]>/g, " "))) kind = "write";
  for (const part of bare.replace(/"[^"]*"|'[^']*'/g, (q) => q.replace(/[;|&\n]/g, " ")).split(/\|\||&&|[;|&\n]|\$\(/)) {
    const c = part.trim().replace(KEYWORDS, "").trim(); if (!c || /^(done|fi|esac|\}|\)|for\b|case\b|#)/.test(c) || /^[A-Za-z_$]\w*=\S*$/.test(c)) continue;
    if (/^"\s*"?$/.test(c)) continue; // only an empty string: PowerShell prints it, nothing runs
    const w = (c.match(/^"?([^\s"]+)/)?.[1] ?? "").replace(/^.*[/\\]/, "").replace(/\.exe$/i, "").toLowerCase();
    if (w === "git") { if (gitWrites(c.slice(c.search(/git/i) + 3).replace(/^\.exe/i, "").replace(/^"/, ""))) return "git"; continue; }
    if (w === "gh" && /\b(pr|release|issue)\s+(create|merge|edit|close)\b/.test(c)) return "git";
    if (/^gitea/.test(w) || w === "bash" && /gitea-ship/.test(c)) return "git";
    if (READS.has(w) || /^get-/.test(w)) continue;
    if (w === "sed" && !/\s-[a-zA-Z]*i|--in-place/.test(c)) continue;
    if (w === "command") continue; // command -v
    if (w === "sort" && !/\s(-[a-zA-Z]*o|--output)/.test(c)) continue;
    if (w === "awk" && !/>|system\(|inplace/.test(c)) continue;
    if (/^(foreach-object|where-object|%|\?)$/.test(w) && !/\b(Add|Set|New|Remove|Move|Copy|Rename|Clear|Out|Export|Start|Stop|Invoke|Expand|Compress)-\w|\bgit\b|>|[&]|\.(Delete|MoveTo|CopyTo|Write\w*)\(/i.test(c)) continue;
    if (w === "find" && !/\s-(delete|exec|execdir|ok|fprint)/.test(c)) continue;
    if (w === "gatr" && !/\brun\b/.test(c)) continue;
    if (w === "itr" && /\bitr\S*\s+(list|get|ready|search|stats)\b/.test(c)) continue;
    kind = "write";
  }
  return kind;
}
const unix = (p) => p.replace(/^~(?=[/\\]|$)/, os.homedir()).replace(/^\/([a-zA-Z])(?=\/|$)/, (m, d) => (process.platform === "win32" ? d + ":" : m));
function rootsIn(cmd, cwd) { // every repo a command names or stands in
  const out = new Set(); let at = cwd, n = 0;
  const look = (p) => { if (++n > 80 || /[$*?<>|\n]/.test(p)) return ""; const a = path.resolve(at, unix(p)); if (!fs.existsSync(a) || under(a, os.tmpdir())) return ""; const r = rootOf(a); if (r) out.add(r); return a; };
  if (cwd && !under(cwd, os.tmpdir())) look(cwd);
  for (const m of cmd.matchAll(/\b(cd|pushd|Set-Location)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|)]+))|"([^"\n]{2,300})"|'([^'\n]{2,300})'|([^\s"'`;&|()=<>]{2,300})/g)) {
    const dir = m[2] || m[3] || m[4];
    if (dir) { const a = look(dir); if (a) at = a; continue; }
    const p = m[5] || m[6] || m[7]; if (/[/\\]/.test(p) && !/^https?:|^-/.test(p)) look(p);
  }
  return out;
}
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
  if (!/tool_use|queued_command/.test(line) && !(s.late && main && /"type":"user"/.test(line))) return;
  let j; try { j = JSON.parse(line); } catch { return; }
  const a = j.attachment;
  if (Date.parse(j.timestamp || a?.timestamp) < s.started - 1000) return;
  const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b?.type === "text" ? b.text : "")).join("\n") : "");
  if (main && a?.type === "queued_command" && (a.origin ? a.origin.kind === "human" : a.commandMode === "prompt")) addPrompt(s, text(a.prompt));
  if (s.late && main && j.type === "user" && !j.isMeta && !j.isSidechain && !j.toolUseResult && (!j.origin || j.origin.kind === "human")) addPrompt(s, text(j.message?.content));
  if (j.type === "user" && /moved to the background|running in (the )?background/i.test(line)) s.bg = true;
  // the user's yes in plan mode: the result of that very call, not an error, with the plan in it
  if (main && s.planId && j.type === "user" && typeof j.toolUseResult?.plan === "string" && Array.isArray(j.message?.content) && j.message.content.some((b) => b?.type === "tool_result" && b.tool_use_id === s.planId && !b.is_error)) s.plan = "the user approved a plan";
  if (j.type !== "assistant" || !Array.isArray(j.message?.content)) return;
  for (const b of j.message.content) {
    if (b?.type !== "tool_use") continue;
    if (main && b.name === "ExitPlanMode") s.planId = b.id;
    if (main && /^(TaskCreate|TodoWrite)$/.test(b.name)) s.plan ||= "the agent kept a task list";
    const p = b.input?.file_path ?? b.input?.notebook_path, cmd = b.input?.command;
    if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name) && typeof p === "string" && p) {
      const own = under(p, os.tmpdir()) || /[/\\]\.done-gate[/\\]/i.test(p) || under(p, path.join(os.homedir(), ".claude", "projects")) || under(p, path.join(os.homedir(), ".claude", "plans"));
      if (!own) { s.act++; if (!s.edits.includes(p)) s.edits.push(p); }
    }
    if (/^(Bash|PowerShell)$/.test(b.name) && typeof cmd === "string") {
      if (b.input.run_in_background || /(^|[^&>])&(?![&>\d])|\b(nohup|setsid|disown)\b|\bStart-(Process|Job)\b|(^|[;&|(\n]|\/c)\s*start\s/im.test(cmd.replace(/"[^"]*"|'[^']*'/g, " "))) s.bg = true;
      const kind = shellKind(cmd); if (!kind) continue;
      s.act++; s.wrote = true; if (kind === "git") s.mutated = true;
      for (const r of rootsIn(cmd, typeof j.cwd === "string" ? j.cwd : s.cwd)) if (!s.roots.some((x) => norm(x) === norm(r))) s.roots.push(r);
    }
  }
}

// ---------- what the user asked for, in their own words ----------
// Messages from other agents and sessions. Only a whole block counts: sender, body, and a closing tag alone
// on its line. Anything less may be the user writing about the tags. Claude Code indents an agent's lines, so the
// first closing tag at column 0 is the real one; for other sessions that is not known, so the last one is.
const noReports = (t) => t.replace(/(^|\n)<agent-message from="[^"\n]*"[^>\n]*>\n(?:[\s\S]*?\n)?<\/agent-message>(?=\n|$)/g, "$1")
  .replace(/(^|\n)<cross-session-message from="[^"\n]*"[^>\n]*>\n(?:[\s\S]*\n)?<\/cross-session-message>(?=\n|$)/g, "$1");
function addPrompt(s, text) { // false when none of it came from the user
  if (typeof text !== "string") return true;
  const own = noReports(text.replace(/\r/g, ""));
  const report = own.length < text.replace(/\r/g, "").length;
  text = own;
  if (/^\s*(<task-notification|Another Claude session sent|This session is being continued|\[SYSTEM NOTIFICATION|\[Request interrupted)/.test(text)) return false;
  let t = text.replace(/<(system-reminder|local-command-\w+|command-name|command-message)>[\s\S]*?<\/\1>/g, "").replace(/<pasted_content[\s\S]*?<\/pasted_content[^>]*>/g, "").replace(/<\/?command-args>/g, "").replace(/\r/g, "").trim().replace(/^\/[\w:-]+\s*/, "");
  if (t.length > 200000) t = t.slice(0, 100000) + "\n" + t.slice(-100000);
  if (t && s.prompts.at(-1) !== t) s.prompts.push(t);
  return !!t || !report;
}
// "don't commit" is a no only when it governs the verb itself: not "don't forget to commit".
const NEG = /(?:\b(?:don'?t|don’t|do not|never|not to|please not|no need to|stop|avoid|without|hold off(?: on)?)\s+(?:(?:you|ever|actually|yet|please|go and|have to|need to|(?:commit|push|run|test)(?:ting|ing)?\s+(?:or|and|nor))\s+){0,2})$/i;
const TWICE = /\b(?:don'?t|don’t|do not|never|can'?t|cannot|shouldn'?t|should not|mustn'?t|must not|no|not)\b[^,;:]*$/i; // "never finish without committing"
const PAST = /\b(?:didn'?t|didn’t|did not|doesn'?t|does not|did|does|won'?t|wasn'?t|weren'?t|hasn'?t|haven'?t|couldn'?t|whether|if (?:you|we|they|i))\s+(?:\w+\s+){0,2}$/i;
const CLAUSE = /[,;:—–]|\b(?:but|then|and|so|until|unless|before|after|once)\b/i;
const NO = /\b(?:don'?t|don’t|do not|never|shouldn'?t|should not|mustn'?t|must not|can'?t|cannot|without|(?<!\b(?:if|why) )not)\b(?!\s+(?:forget|fail|hesitate|neglect|stop|just|only|mind|worry|(?:have|need|want) to (?:have to )?(?:remind|ask|tell|say|repeat|keep)|make (?:me|us))\b)/i;
const WANTED = /\b(?:make sure|ensure|expect(?:ing)?|(?:i'?d|would) like|get|want|need|needs|should|must|have|until|be|see that)\b[^.?!\n]*$/i;
const WHOLE = /^\s*(?:(?:it|this|that|them|anything|any of (?:it|this|that)|(?:the|your|my|these|those|any) (?:changes?|work))\b\s*)?(?:$|[.,;:!?)—–-]|(?:yet|or|nor|and|but|for now|please|either)\b)/i;
const ASKS = new RegExp(WANTED.source + "|\\b(?:so|till|keep|start|try|let|make|before|by)\\b[^.?!\\n]*$", "i");
const TELLS = /\b(?:(?:i|he|she|they)|(?:i|we|it|he|she|they|codex|claude)\s+(?:already|always)|(?!you\b)[\w-]+(?:['’]ll|\s+will)(?:\s+(?:also|now|then|always))?)\s+$/i; // "Codex will commit it" is news; "fix it commit it" is not
const VERBS = {
  commit: /\bcomm?it(t?ed|t?ing)?\b(?!\s+(?:history|messages?|hash(?:es)?|log|id|sha|tree|rules?|style|format|[0-9a-f]{7,40})\b)|\b(?:in|into|as)\s+(?:separate|small|individual|two|three|\d+|their own|one-line|logical|atomic|clean)\s+(?:\w+\s+)?commits\b/gi,
  push: /\bpush(ed|ing)?\b(?!\s*(?:back|notifications?|button|through)\b)/gi,
  tests: /\b(?:re-?run|run|running|pass|execute)\b[^.?!\n]{0,25}\btests?\b|\btests?\b[^.?!\n]{0,20}\b(?:pass(?:es|ing)?|green)\b|(?<=^|[,;]\s*|\band |\bthen |\bplease |\bto |\byou )(?:re-?)?test (?:it|this|that|everything|all|the)\b|\b(?:re-?run|run|running|execute)\s+(?:the\s+)?(?:pytest|vitest|jest|mocha|playwright|cypress|cargo nextest|ctest|gut)\b/gi,
  "pull request": /\b(?:open|create|make|raise|file|submit|put up)\b[^.?!\n]{0,20}\b(?:PR|pull request)\b/gi,
};
export function polarity(kind, t) { // the last word on it in one sentence: "yes", "no" or ""
  let out = "";
  for (const m of t.matchAll(VERBS[kind])) {
    const before = t.slice(0, m.index), after = t.slice(m.index + m[0].length);
    const neg = before.match(NEG);
    if (neg && /^(without|stop|avoid)/i.test(neg[0]) && TWICE.test(before.slice(0, neg.index))) { out = "yes"; continue; }
    if (neg) { if (WHOLE.test(after)) out = "no"; continue; }
    if (/^commit$/i.test(m[0]) && /\b(?:forget|skip|miss)\s+(?:about\s+)?the\s+$/i.test(before)) { out = /\b(?:don'?t|don’t|do not|never)\s+\w+\s+(?:about\s+)?the\s+$/i.test(before) ? "yes" : /\bskip\s+the\s+$/i.test(before) ? "no" : out; continue; }
    const thing = !m[1] && /^(commit|push)$/.test(kind) && /\b(the|a|an|last|this|that|each|every|which|latest|previous|first|new)\s+$/i.exec(before);
    if (thing && !/\b(?:make|do|create|add)\s+(?:a|an|the|one|another|new|a new)\s+$/i.test(before) && !(/^th/i.test(thing[1]) && thing[1].length === 4 && /^\s*,?\s*(?:and|then|the|all|everything|it|them|your)\b/i.test(after))) continue;
    if (m[1] && !WANTED.test(before)) continue; // "I committed it", "pushing through" are not requests
    if (NO.test(before.replace(/\b(commit|push)\s+and\s+$/i, "$1 or ").split(CLAUSE).pop())) { if (WHOLE.test(after)) out = "no"; continue; }
    if (PAST.test(before)) continue;
    if (!ASKS.test(before)) { // who does it, or that it is so, is news unless it is wished for
      if (TELLS.test(before.replace(/\b(?:commit|push)\s+and\s+$/i, ""))) continue;
      if (kind === "tests" && /^(?:tests?\b(?!\s+(?:it|this|that|everything|all|the)\b)|running\b)/i.test(m[0]) && !/\b(?:should|must|needs?|have to)\b/i.test(m[0])) continue;
    }
    out = "yes";
  }
  return out;
}
// A numbered line that is nothing but a reply ("1. Yes."). Questions stay steps: too many of them are
// requests ("is there a way we can ...?"), and a dropped request is worse than one visible `skip:`.
const answer = (t) => /^(?:(?:yes|yeah|yep|yup|yea|no|nope|nah|ok|okay|sure|right|agreed|fine|both|neither|either|true|false|maybe|thanks|thank you|please|cool|sounds good|go ahead)(?:[\s.,!]+|$))+$/i.test(t);
function asks(prompts) {
  const found = new Map(), steps = []; // kind -> {no, text}; the latest sentence wins
  for (const p of prompts) {
    const prose = p.replace(/```[\s\S]*?```/g, "\n").replace(/(^|[\s(])["“][^"”\n]{1,300}["”](?=$|[\s.,;:!?)])/gm, "$1 ");
    for (const raw of prose.match(/(?:[^.?!\n]|\.(?=\S))+[.?!]*/g) || []) {
      const t = raw.trim();
      if (t.endsWith("?") && (/^(?:\w+,?\s+)?(why|how|what|when|where|who|which|did|does|do|is|are|was|were|have|has|should)\b/i.test(t) || !/\b(can|could|would|will) (you|we)\b|\bplease\b|\b(ok|okay|right|yeah|yes)\?+$/i.test(t))) continue;
      for (const kind of Object.keys(VERBS)) { const y = polarity(kind, t); if (y) found.set(kind, { no: y === "no", text: t.length > 200 ? t.slice(0, 200) + "…" : t }); }
    }
    let fence = false; const got = [];
    for (const l of p.split("\n")) {
      if (/^\s*```/.test(l)) { fence = !fence; continue; }
      const m = l.match(fence ? /^\s*(?:\d+[.)]|step \d+:?)\s+(.{4,})$/i : /^\s*(?:\d+[.)]|[a-z]\)|[-*•]|step \d+:?)\s+(?:\[.\]\s*)?(.{4,})$/i);
      if (m) got.push({ t: m[1].trim(), n: /^\s*\d/.test(l) });
    }
    if (got.length >= 2) steps.push(...got.filter((g) => !(g.n && answer(g.t))).map((g) => g.t));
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
      else if ((m[1].match(/\*/g) || []).length > 4) d.bad.push(`"leave: ${m[1]}" has too many *`);
      else d[k].push({ what: m[1].replace(/`/g, "").trim(), why: m[2], hits: new Set() });
    } else if (cur) cur[k] = v;
  }
  return d;
}
function leavePart(l, root) { // the leave as a path inside this repo; "" is the whole repo, null is elsewhere
  const w = slash(unix(l.what)).replace(/\/+$/, "");
  if (!path.isAbsolute(w)) return w;
  const whole = w.replace(/\/\*+$/, "");
  if (under(root, whole)) return "";
  return under(w, root) ? w.slice(norm(root).length + 1) : null;
}
function left(ctx, root, file) {
  const f = file.replace(/\/$/, "");
  for (const l of ctx.doc.leave) {
    const w = leavePart(l, root); if (!w) continue;
    const re = new RegExp("^" + w.split(/\*+/).map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*") + "(/|$)", process.platform === "win32" ? "i" : "");
    if (re.test(f)) { l.hits.add(root + "/" + f); return true; }
  }
  return false;
}

// ---------- checks: each returns a list of problems; empty means it passed ----------
const NOISE_DIR = /^(node_modules|target|dist|build|obj|bin|\.venv|venv|__pycache__|\.cache|\.next|\.nuxt|\.godot|\.import|Library|Temp|Logs|coverage|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.gradle|\.idea|\.vs|\.vscode|\.done-gate|\.claude|\.git|\.impeccable)$/i;
const NOISE_FILE = /(\.(log|tmp|temp|pyc|pyo|o|obj|pdb|class|db|db-\w+|sqlite\d?|swp|lock|tsbuildinfo)|^\.env.*|\.DS_Store|Thumbs\.db)$/i;

function ignoredWork(ctx, root) {
  const since = ctx.s.started, r = git(root, "ls-files", "-o", "-i", "--exclude-standard", "--directory", "-z");
  if (!r.ok) return { files: [], unsure: [`ignored files (${r.why})`] };
  const files = [], unsure = [], end = Date.now() + 12000; let n = 0, stop = 0;
  const visit = (rel) => {
    const abs = path.join(root, rel); let st; try { st = fs.lstatSync(abs); } catch { return true; }
    if (st.isSymbolicLink() || /(^|\/)skills\/synced(\/|$)/.test(slash(rel)) || left(ctx, root, slash(rel))) return true;
    if (!st.isDirectory()) { if (Math.max(st.mtimeMs, st.ctimeMs, st.birthtimeMs) >= since && !NOISE_FILE.test(path.basename(rel))) files.push(slash(rel)); return true; }
    if (NOISE_DIR.test(path.basename(rel))) return true;
    let es; try { es = fs.readdirSync(abs); } catch { return true; }
    for (const e of es) { if (++n > 40000 || Date.now() > stop) return false; if (!visit(path.join(rel, e))) return false; }
    return true;
  };
  for (const e of r.out.split("\0").filter(Boolean)) {
    if (e.split("/").some((x) => NOISE_DIR.test(x))) continue;
    n = 0; stop = Math.min(end, Date.now() + 3000);
    if (!visit(e.replace(/\/$/, ""))) unsure.push(e);
  }
  return { files, unsure };
}
function hidden(root) { // files git was told to stop reporting, whose content differs from the index
  const out = [], r = git(root, "ls-files", "-v", "-z");
  for (const l of r.out.split("\0")) {
    if (!/^([a-z]|S) /.test(l)) continue;
    const f = l.slice(2), abs = path.join(root, f);
    if (!fs.existsSync(abs)) { if (l[0] !== "S") out.push(f); continue; }
    if (gitLine(root, "hash-object", "--", f) !== gitLine(root, "rev-parse", ":" + f)) out.push(f);
  }
  return out;
}

const at_ = (ctx, root) => (ctx.repos.length > 1 || norm(root) !== norm(ctx.s.root) ? `${path.basename(root)}: ` : "");
function checkCommit(ctx) {
  const bad = []; let fresh = false;
  if (!ctx.repos.length) return ["there is no git repository here, so nothing can be committed"];
  for (const root of ctx.repos) {
    const at = at_(ctx, root), base = ctx.s.base[norm(root)];
    const dir = path.resolve(root, gitLine(root, "rev-parse", "--git-dir") || ".git");
    for (const [f, name] of [["MERGE_HEAD", "merge"], ["rebase-merge", "rebase"], ["rebase-apply", "rebase"], ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"], ["BISECT_LOG", "bisect"]])
      if (fs.existsSync(path.join(dir, f))) bad.push(`${at}a ${name} is still in progress`);
    if (!git(root, "symbolic-ref", "-q", "HEAD").ok) bad.push(`${at}HEAD is detached, so new commits are on no branch`);
    const st = status(root);
    if (st.error) { bad.push(`${at}git status could not run (${st.error})`); continue; }
    const g = { conflict: [], staged: [], changed: [], deleted: [], untracked: [], old: [] };
    for (const f of st.files) {
      if (f.file.startsWith(".done-gate/") || left(ctx, root, f.file)) continue;
      if (isOld(ctx.s, root, f)) g.old.push(f.file);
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
    const { files: igf, unsure: igu } = ignoredWork(ctx, root);
    if (igf.length) bad.push(`${at}made this session but gitignored, so they exist only on this disk: ${list(igf)}. Force-add them, or name them with \`leave:\``);
    if (igu.length) bad.push(`${at}ignored folders too big to check: ${list(igu)}. Name them with \`leave:\` if nothing in them matters`);
    const stash = newStashes(root, ctx.s.started).filter((x) => !left(ctx, root, x) && !left(ctx, root, "stash"));
    if (stash.length) bad.push(`${at}new stash holds uncommitted work: ${list(stash)}. If it is not yours, \`leave: ${stash[0]} — <why>\``);
    const head = gitLine(root, "rev-parse", "HEAD");
    if (head && (base ? head !== base.head : headTime(root) >= ctx.s.started - 1000)) fresh = true;
  }
  if (!fresh) bad.push("no commit has been made since this session began");
  return bad;
}
function checkPush(ctx, text) {
  const bad = [], none = []; let sent = 0;
  if (!ctx.repos.length) return ["there is no git repository here, so nothing can be pushed"];
  for (const root of ctx.repos) {
    const at = at_(ctx, root);
    const branch = gitLine(root, "symbolic-ref", "--short", "-q", "HEAD"), head = gitLine(root, "rev-parse", "HEAD");
    if (!branch) { bad.push(`${at}HEAD is detached, so there is no branch to compare`); continue; }
    const remotes = gitLine(root, "remote").split("\n").filter(Boolean);
    if (!remotes.length) { none.push(path.basename(root)); continue; }
    const url = (r) => gitLine(root, "remote", "get-url", r);
    let want = remotes.filter((r) => new RegExp(`\\b${r.replace(/\W/g, "\\$&")}\\b`, "i").test(text) || (/\bgithub\b/i.test(text) && /github\.com/i.test(url(r))) || (/\b(gitea|nas)\b/i.test(text) && /gitea|:2222/i.test(url(r))));
    if (/\b(both|all|every|each)\s+(of\s+)?(the\s+|our\s+|my\s+)?(git\s+)?remotes?\b|\beverywhere\b/i.test(text)) want = remotes;
    if (/\bgithub\b/i.test(text) && !want.some((r) => /github/i.test(r + url(r)))) bad.push(`${at}no GitHub remote is configured`);
    if (/\bgitea\b/i.test(text) && !want.some((r) => /gitea|:2222/i.test(r + url(r)))) bad.push(`${at}no Gitea remote is configured`);
    if (!want.length) { const up = gitLine(root, "config", `branch.${branch}.remote`); want = [remotes.includes(up) ? up : remotes.includes("origin") ? "origin" : remotes[0]]; }
    for (const r of want) {
      const ls = git(root, "ls-remote", r, `refs/heads/${branch}`);
      if (!ls.ok) { bad.push(`${at}could not ask ${r} what it has (${ls.why})`); continue; }
      const sha = ls.out.split(/\s/)[0];
      if (!sha) bad.push(`${at}${r} has no branch ${branch}`);
      else if (sha !== head && !git(root, "merge-base", "--is-ancestor", head, sha).ok) bad.push(`${at}${r}/${branch} is at ${sha.slice(0, 8)}, but this machine is at ${head.slice(0, 8)}`);
      else sent++;
    }
  }
  if (none.length && !sent && !bad.length) bad.push("no remote is configured");
  else for (const n of none) ctx.notes.push(`${n} has no remote, so its commits are only on this machine.`);
  return bad;
}

const word = (w) => new RegExp(`(^|[^a-z])(${w})([^a-z]|$)`, "i");
const TESTY = word("(?:self)?tests?|specs?|pytest|vitest|jest|mocha|playwright|cypress|nextest|ctest|unittest|rspec|phpunit|gut");
const NOT_TESTS = /^(ruff|mypy|pyright|prettier|eslint|biome|black|isort|flake8|pylint|stylelint|shellcheck|tsc|clippy|git|ls|cat|grep|rg|cp|mv|mkdir|echo|vite|webpack|esbuild)$/;
const WRAPPER = /^(npx|bunx|uvx|uv|poetry|pipenv|run|exec|timeout|time|env|nice|xvfb-run|\d+)$/;
const nameOf = (w) => (w || "").replace(/^.*[/\\]/, "").replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
function runsTests(cmd, depth = 0) {
  if (/\s-runTests\b/i.test(cmd)) return true;
  // split on && || ; | outside quotes, then into words with their quotes taken off
  const parts = (cmd.match(/(?:"[^"]*"|'[^']*'|&(?!&)|[^&|;"'])+/g) || []).map((p) => (p.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) || []).map((x) => x.replace(/^(["'])(.*)\1$/, "$2")));
  return parts.some((all) => {
    let w = all.filter((x) => !/^\w+=/.test(x));
    while (w.length && (WRAPPER.test(nameOf(w[0])) || w[0].startsWith("-"))) w = w.slice(1);
    if (!w.length) return false;
    const tool = nameOf(w[0]), c = w.findIndex((x) => /^(\/c|-l?c)$/i.test(x));
    if (/^(cmd|bash|sh|pwsh|powershell)$/.test(tool) && c > 0) return depth < 3 && runsTests(w.slice(c + 1).join(" "), depth + 1);
    if (/^(python[\d.]*|py)$/.test(tool) && w.includes("-m")) return runsTests(w.slice(w.indexOf("-m") + 1).join(" "), 3);
    const cut = w.indexOf("--"), own = cut < 0 ? w : w.slice(0, cut), plain = own.slice(1).filter((x) => !x.startsWith("-"));
    if (NOT_TESTS.test(tool)) return false;
    if (/^godot/.test(tool)) return plain.some((x) => TESTY.test(x));
    if (/^(node|deno|bun|python[\d.]*|py|bash|sh|ruby|php|perl|pwsh|powershell)$/.test(tool)) {
      if (own.includes("--test")) return true;
      const at = Math.max(0, plain.findIndex((x) => /\.(m?js|cjs|ts|py|sh|rb|ps1|php|pl)$/i.test(x))), script = plain[at] || "";
      if (TESTY.test(script)) return true;
      if (/(^|[^a-z])(gate|check|verify|ci)([^a-z]|$)/i.test(nameOf(script)) && plain.slice(at + 1).some((x) => TESTY.test(x))) return true;
      return cut > 0 && depth < 3 && runsTests(w.slice(cut + 1).join(" "), depth + 1);
    }
    if (/^(npm|pnpm|yarn|make|just|task|mvn|gradle|gradlew)$/.test(tool)) return !/^(install|add|i|ci|update)$/.test(plain[0] || "") && plain.some((x) => TESTY.test(x) || /^(check|verify|ci)$/.test(x));
    return [tool, plain[0] || ""].some((x) => TESTY.test(x));
  });
}
const KINDS = {
  tests: { test: runsTests },
  lint: word("lint|clippy|ruff|eslint|biome|prettier|fmt|format|black|shellcheck|validate"), build: word("build|compile|tsc|msbuild|cargo (check|b)|make"), types: word("tsc|typecheck|type-check|mypy|pyright|cargo check"), any: /./,
};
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
function changes(ctx) { // files this session's repos changed, newest first: [time, name, full path, untracked]
  if (ctx.changes) return ctx.changes;
  const out = [];
  for (const root of ctx.repos) {
    const base = ctx.s.base[norm(root)]?.head, files = new Map(status(root).files.map((f) => [f.file, f.xy === "??"]));
    const since = base ? ["diff", "--name-only", "-z", "--no-ext-diff", base, "HEAD"] : ["log", "--name-only", "-z", "--format=", `--since=${new Date(ctx.s.started).toISOString()}`];
    for (const f of git(root, ...since).out.split("\0")) if (f.trim() && !files.has(f.trim())) files.set(f.trim(), false);
    for (const [f, un] of files) if (!/\.(md|txt)$/i.test(f) && !f.startsWith(".done-gate/")) out.push([mtime(path.join(root, f)), f, path.join(root, f), un]);
  }
  return (ctx.changes = out.sort((a, b) => b[0] - a[0]));
}
function checkGate(ctx, kind, tag) {
  const all = gateRuns(ctx).filter((m) => !/^red-/.test(m.tag)), tagged = all.filter((m) => m.tag === tag);
  if (tag && !tagged.length) return [`no gatr run tagged "${tag}" in this session`];
  if (tag && /^\s*(true|echo|exit|:|ls|cat|pwd|sleep|printf)\b/.test(tagged.at(-1).cmd)) return [`\`${tagged.at(-1).cmd}\` proves nothing`];
  const use = all.filter((m) => m.tag === tag || (kind !== "any" && KINDS[kind].test(m.cmd)));
  if (!use.length) return [`no ${kind} run recorded this session. Run it as \`gatr run --tag <name> -- <cmd>\``];
  const latest = new Map(); for (const m of use) latest.set(m.cmd, m);
  // a later run of everything replaces a run on named files: `pytest` after `pytest tests/x.py`. Flags and filters do not count
  const wider = (x, m) => x.at > m.at && m.cmd.startsWith(x.cmd + " ") && KINDS.tests.test(x.cmd) && m.cmd.slice(x.cmd.length).trim().split(/\s+/).every((a) => /^[^-].*([/\\]|::|\.\w+$)/.test(a) && !/\.\.\.|\*/.test(a) && find(ctx, a.split("::")[0]));
  const runs = [...latest.values()].filter((m) => !use.some((x) => wider(x, m)) && !ctx.skipped(m.cmd));
  if (!runs.length) return [`no ${kind === "any" ? "" : kind + " "}run is left to prove this once the skipped ones are gone. Skip the step itself if the user agreed to that`];
  const bad = [];
  for (const m of runs) {
    if (m.exit !== 0) { bad.push(`"${m.cmd}" last exited ${m.exit}. Fix it and run it again, or \`skip: ${m.cmd} — <why>\``); continue; }
    if (/\b(no tests? (ran|found|collected)|collected 0 items|ran 0 tests|running 0 tests\b(?![\s\S]*running [1-9]))/i.test((m.tail || []).join("\n"))) { bad.push(`"${m.cmd}" ran no tests`); continue; }
    // the reports and snapshots a run writes itself do not make it stale
    const own = ([t, f, abs, un]) => t <= m.at + (m.dur_s || 0) * 1000 + 1500 && (un || /__snapshots__|\.snap$|[.-]lock(\.\w+)?$/.test(f)) && !ctx.s.edits.some((e) => norm(e) === norm(abs));
    const late = changes(ctx).find((c) => c[0] > m.at + 1000 && !own(c));
    if (late) bad.push(`${late[1]} changed after "${m.cmd}" ran, so that result is out of date`);
  }
  if (!bad.length) ctx.how.push(...runs.map((m) => m.cmd));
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
const TAG = /\b(?:tag|release)(?:ged|d)?\s+(?:it\s+|this\s+)?(?:as\s+|version\s+)?`?(v?\d+\.\d+[\w.-]*)/i;
function checkTag(ctx, text) {
  const t = text.match(TAG)[1].replace(/[.-]$/, "");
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
const ISSUE = /\b(?:itr|issues?|tickets?|bugs?|close[sd]?|resolve[sd]?)\s*#\d/i;
function tracked(dir) { for (let d = path.resolve(dir); ; ) { if (fs.existsSync(path.join(d, ".itr.db"))) return true; const up = path.dirname(d); if (up === d) return false; d = up; } }
function checkIssues(ctx, text) {
  const bad = [];
  for (const [, n] of text.slice(text.search(ISSUE)).matchAll(/#(\d+)/g)) {
    const r = run("itr", ["get", n, "-f", "json"], ctx.repos[0] || ctx.s.cwd);
    if (!r.ok) { bad.push(`could not read itr #${n}`); continue; }
    const st = r.out.match(/"status"\s*:\s*"([^"]+)"/)?.[1] || "unknown";
    if (!/^(done|closed|resolved|wontfix)$/i.test(st)) bad.push(`itr #${n} is still ${st}`);
  }
  return bad;
}
const DOTTED = /(?:^|[\s("])((?:[\w.@-]+[/\\])*[\w@.-]*\.[A-Za-z][A-Za-z0-9]{0,5})(?=$|[\s,;:)".])/g;
const KNOWN = /\.(md|txt|json|jsonl|ya?ml|toml|py|tsx?|jsx|mjs|cjs|css|scss|html|csv|tsv|sh|ps1|rs|cs|go|gd|java|sql|png|jpe?g|svg|webp|gif|glb|blend|pdf)$/i;
function pathsIn(text, ctx) {
  const out = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((x) => /^[\w.~:/\\ @()+-]+$/.test(x) && /[./\\]/.test(x) && !/^(--?|https?:)/.test(x) && !/^v?\d+(\.\d+)+$/.test(x));
  for (const [, w] of text.replace(/`[^`]*`/g, " ").matchAll(DOTTED)) if (KNOWN.test(w) || /[/\\]/.test(w) || /^[a-z][\w-]*\.js$/.test(w) || (ctx && find(ctx, w))) out.push(w);
  const into = text.replace(/`/g, "").match(/\b(?:move|rename)d?\b.*?\s(?:in)?to\s+(?:the\s+)?([\w./\\~:-]*[\w/\\~-])/i);
  if (into && !out.includes(into[1]) && !out.includes(into[1] + "/") && (/[/\\]/.test(into[1]) || (ctx && find(ctx, into[1])))) out.push(into[1]);
  if (!out.length) for (const m of text.matchAll(/\b(README|CHANGELOG|CLAUDE|AGENTS|ROADMAP|HANDOFF|RESUME)\b/g)) out.push(m[1] + ".md");
  return [...new Set(out)];
}
function findAll(ctx, p) {
  const h = unix(p), c = path.isAbsolute(h) ? [h] : [ctx.s.cwd, ctx.s.root, ...ctx.repos].map((r) => path.join(r, h));
  return [...new Set(c)].filter((x) => fs.existsSync(x));
}
const find = (ctx, p) => findAll(ctx, p)[0] || "";
function touched(p, since) {
  if (newest(p) >= since) return true;
  try { return fs.statSync(p).isDirectory() && fs.readdirSync(p).some((f) => mtime(path.join(p, f)) >= since); } catch { return false; }
}
// ‹0› ‹1› stand in for the paths, so the verb's own object can be told from a path further on
function shape(text, ps) { let t = text.replace(/`/g, ""); ps.forEach((p, n) => { t = t.split(p).join(`‹${n}›`); }); return t; }
const NAMES = "(?:(?:the|both|old|unused|files?|folders?|director(?:y|ies))\\s+)*((?:‹\\d+›(?:\\s*,\\s*|\\s+and\\s+|\\s+)?)+)";
const GONE = new RegExp("\\b(?:delete|remove)d?\\s+" + NAMES, "i"), MOVE = new RegExp("\\b(?:move|rename)d?\\s+" + NAMES + "(?:in)?to\\s+(?:the\\s+)?‹(\\d+)›", "i");
const nums = (t) => [...t.matchAll(/‹(\d+)›/g)].map((m) => Number(m[1]));
function checkFiles(ctx, text) {
  const ps = pathsIn(text, ctx), t = shape(text, ps), bad = [], done = new Set();
  const mv = t.match(MOVE), rm = !mv && t.match(GONE);
  if (rm) for (const n of nums(rm[1])) { done.add(n); if (find(ctx, ps[n])) bad.push(`${ps[n]} still exists`); }
  if (mv) {
    const to = ps[mv[2]], dst = find(ctx, to); done.add(Number(mv[2]));
    if (!dst) bad.push(`${to} does not exist`);
    for (const n of nums(mv[1])) {
      done.add(n);
      if (findAll(ctx, ps[n]).some((x) => !dst || !under(x, dst) || under(ctx.s.root, dst))) bad.push(`${ps[n]} is still in its old place`);
      if (dst && fs.statSync(dst).isDirectory() && !fs.existsSync(path.join(dst, path.basename(ps[n])))) bad.push(`${path.basename(ps[n])} is not in ${to}`);
    }
  }
  ps.forEach((p, n) => {
    if (done.has(n)) return;
    const f = find(ctx, p);
    if (!f) bad.push(`${p} does not exist`);
    else if (fs.statSync(f).isFile() && !fs.statSync(f).size) bad.push(`${p} is empty`);
    else if (!touched(f, ctx.s.started)) bad.push(`${p} has not changed this session`);
  });
  return bad;
}
function checkPlaceholders(ctx) {
  const bad = [];
  for (const root of ctx.repos) {
    const d = git(root, "diff", "--no-color", "--no-ext-diff", "-U0", ctx.s.base[norm(root)]?.head || "HEAD"); let f = "";
    const hit = (l) => /\b(TODO|FIXME|TBD|XXX)\b|lorem ipsum/i.test(l);
    for (const l of d.out.split("\n")) { if (l.startsWith("+++ ")) f = l.slice(6); else if (l[0] === "+" && hit(l)) bad.push(`${f}: ${l.slice(1).trim().slice(0, 80)}`); }
    for (const u of status(root).files) if (u.xy === "??") try { const t = fs.readFileSync(path.join(root, u.file), "utf8").split("\n").find(hit); if (t) bad.push(`${u.file}: ${t.trim().slice(0, 80)}`); } catch { /* a folder */ }
  }
  return bad.length ? [`placeholders left: ${list(bad, 5)}`] : [];
}

// ---------- the rule table: every rule whose words appear in a step is run ----------
const says = (kind, t) => t.split(/[.;,]|\bbut\b/).some((x) => polarity(kind, x) === "no");
const named = (kind, t) => t.split(/[.;,]|\bbut\b/).some((x) => polarity(kind, x) === "yes" || new RegExp(VERBS[kind].source, "i").test(x) && polarity(kind, x) !== "no" && !NEG.test(x.slice(0, x.search(new RegExp(VERBS[kind].source, "i")))));
const PR = /\bpull request\b|\bPR\b/i;
export const RULES = [
  { id: "commit", says: "commit", when: (t) => named("commit", t.replace(/one-line commits?|conventional commits?/gi, "")), run: checkCommit, means: "git status is clean in every repo this session touched: nothing staged, changed, deleted, untracked, conflicted, stashed, hidden from status, half-merged, on a detached HEAD, or made this session but gitignored; and a new commit exists" },
  { id: "no-commit", says: "don't commit", when: (t) => says("commit", t), run: (c) => c.repos.filter((r) => c.s.mutated && c.s.base[norm(r)] && gitLine(r, "rev-parse", "HEAD") !== c.s.base[norm(r)].head).map((r) => `${path.basename(r)} has new commits`), means: "HEAD has not moved" },
  { id: "messages", says: "one-line commits, commit messages", when: (t) => /one-line commit|commit messages?|conventional commit/i.test(t), run: checkMessages, means: "each new commit is one line, type(scope): summary" },
  { id: "push", says: "push", when: (t) => named("push", t), run: checkPush, means: "each named remote is asked live and has this branch's newest commit" },
  { id: "no-push", says: "don't push", when: (t) => says("push", t), run: (c) => c.repos.filter((r) => { if (!c.s.mutated) return false; const b = c.s.base[norm(r)], h = gitLine(r, "rev-parse", "HEAD"); return b && b.head !== h && gitLine(r, "branch", "-r", "--contains", h); }).map((r) => `${path.basename(r)}: the new commits are on a remote`), means: "no remote has the new commits" },
  { id: "merge", says: "merge X into Y", when: (t) => /\bmerged?\b/i.test(t) && !/\bmerge (conflicts?|request)\b/i.test(t) && !/\b(don'?t|do not|never|without)\s+merg/i.test(t), run: checkMerge, means: "Y contains X" },
  { id: "tag", says: "tag v1.2.3", when: (t) => TAG.test(t), run: checkTag, means: "the tag exists" },
  { id: "pr", says: "pull request, PR (GitHub)", when: (t, c) => PR.test(t) && c.repos.some((r) => /github\.com/i.test(gitLine(r, "remote", "-v"))), run: checkPr, means: "a pull request is open or merged and has the newest commit" },
  { id: "tests", says: "tests pass, run the tests", when: (t) => /\btests?\b[^.]*\b(pass(es|ed|ing)?|green|succeed|run|ran)\b|\b(run|rerun|pass)\b[^.]*\btests?\b|\btest suite\b|\brun\s+(the\s+)?(pytest|vitest|jest|mocha|playwright|cypress|cargo nextest|ctest|gut)\b/i.test(t), run: (c, t, i) => checkGate(c, "tests", i.gate), means: "gatr recorded the run this session, the newest run of each command exited 0, tests really ran, and no code changed since" },
  { id: "lint", says: "lint, format", when: (t) => /\blint(s|ed|ing|er)?\b|\b(formatter|formatting) (passes|is clean)/i.test(t), run: (c, t, i) => checkGate(c, "lint", i.gate), means: "same, for lint" },
  { id: "types", says: "typecheck", when: (t) => /\btype-?\s?checks?\b/i.test(t), run: (c, t, i) => checkGate(c, "types", i.gate), means: "same, for types" },
  { id: "build", says: "build passes, it compiles", when: (t) => /\b(build|compile)s?\b[^.]*\b(pass(es)?|clean(ly)?|succeeds?|green|works)\b|\bit (builds|compiles)\b|\brun (the|a) build\b/i.test(t), run: (c, t, i) => checkGate(c, "build", i.gate), means: "same, for the build" },
  { id: "red", says: "red check, seen failing", when: (t) => /\bred[- ](check|run)\b|\bseen? (it |them )?fail/i.test(t), run: checkRed, means: "a failing gatr run tagged red-<name> exists" },
  { id: "issues", says: "close #12", when: (t, c) => ISSUE.test(t) && /\b(close|finish|resolve|complete|fix)(d|es|ed)?\b/i.test(t) && tracked(c.repos[0] || c.s.cwd), run: checkIssues, means: "itr says the issue is done" },
  { id: "placeholders", says: "no TODOs, no placeholders", when: (t) => /\bno\b[^.]*\b(todos?|placeholders?|stubs?)\b/i.test(t), run: checkPlaceholders, means: "no TODO, FIXME, TBD or filler in the lines added" },
  { id: "files", says: "create, write, update, move or delete a named file", when: (t, c) => FILE_VERB.test(t) && pathsIn(t, c).length > 0, run: checkFiles, means: "the file exists, is not empty and changed this session; or it is gone, or moved" },
];

const FILE_VERB = /\b(create|write|add|update|edit|save|document|record|fill|generate|produce|delete|remove|move|rename)[ds]?\b/i;
// The parts of a step that no rule checks. A step with any of these also needs evidence.
function unchecked(ctx, text, rules) {
  const out = [], small = new Set("a an the and or then to in into of on for with it its this that all both every each please when finished done also now as is are be up from you we i ready everything changes change work rest file files folder new".split(" "));
  for (const part of text.split(/[;]|,(?=\s)|\.(?=\s)|\s[-–—+/]\s|:(?=\s)|\b(?:and|then|but|so that|so|before|after|once|while|when|until|with)\b/i)) {
    const t = part.trim(), hit = rules.filter((r) => r.when(t, ctx));
    let rest = hit.some((r) => r.id !== "files") ? "" : t;
    if (rest && hit.length) { const ps = pathsIn(t, ctx); rest = shape(t, ps).replace(/‹\d+›/g, " ").replace(FILE_VERB, " "); }
    if (words(rest).split(" ").filter((w) => w && !small.has(w)).length >= (hit.length || /\s/.test(t) ? 1 : 2)) out.push(t);
  }
  return out;
}

// ---------- judge ----------
function reposFor(s, doc) {
  const roots = new Map();
  for (const d of new Set(s.edits.map((e) => path.dirname(e)))) { const r = rootOf(d); if (r) roots.set(norm(r), r); }
  s.moved = false;
  for (const r of [rootOf(s.root), ...s.roots]) if (r && fs.existsSync(r) && !roots.has(norm(r)) && moved(s, r)) { if (s.roots.some((x) => norm(x) === norm(r))) s.moved = true; roots.set(norm(r), r); }
  if (!roots.size && rootOf(s.root)) roots.set(norm(rootOf(s.root)), rootOf(s.root));
  for (const l of doc.leave) for (const [k, r] of roots) if (path.isAbsolute(unix(l.what)) && leavePart(l, r) === "") {
    if (norm(r) === norm(s.root) || s.edits.some((e) => under(e, r))) { const m = `"leave: ${l.what}" covers everything in a project this session changed; name the files`; if (!doc.bad.includes(m)) doc.bad.push(m); }
    else { roots.delete(k); l.hits.add(r); }
  }
  return [...roots.values()];
}
function work(ctx) { // files this session changed. A commit made before it began, such as one pulled in, is not its work
  const { s } = ctx, out = new Map(s.edits.map(unix).filter((e) => newest(e) >= s.started).map((e) => [norm(e), e])); // not an edit that failed, or a file that has since moved
  if (s.mutated || s.wrote) for (const root of ctx.repos) {
    const base = s.base[norm(root)]?.head, add = (f) => { const p = path.join(root, f); if (f && !f.startsWith(".done-gate/") && !out.has(norm(p))) out.set(norm(p), p); };
    for (const f of status(root).files) if (!isOld(s, root, f)) add(f.file);
    for (const f of git(root, "log", "--name-only", "-z", "--format=", `--since=${new Date(s.started - 1000).toISOString()}`, base ? `${base}..HEAD` : "HEAD").out.split("\0")) add(f.trim());
    for (const n of newStashes(root, s.started)) for (const f of git(root, "stash", "show", "--include-untracked", "--name-only", "-z", n).out.split("\0")) add(f.trim());
  }
  return [...out.values()];
}
export function judge(s) {
  const file = fileFor(s); let exists = false; try { exists = fs.statSync(file).isFile(); } catch { /* none yet */ }
  const doc = parse(exists ? fs.readFileSync(file, "utf8") : "");
  const ctx = { s, doc, repos: reposFor(s, doc), notes: [], how: [] };
  const want = asks(s.prompts.map(noReports)), out = { file, exists, fails: [], done: [], word: [], blocked: [], notes: ctx.notes, doc, waiting: "" };

  for (const k of ["commit", "push"]) if (want.found.get(k)?.no) {
    const p = RULES.find((r) => r.id === "no-" + k).run(ctx);
    const m = `You said "${want.found.get(k).text}", but ${p.join("; ")}.`;
    if (p.length && !s.noted.includes(m)) { s.noted.push(m); out.notes.push(m); }
  }
  const changed = s.edits.length > 0 || s.mutated || (s.wrote && s.moved);
  const asked = [...want.found].filter(([, v]) => !v.no);
  const tell = (m) => { if (!s.noted.includes(m)) { s.noted.push(m); out.notes.push(m); } };
  // A plan, a direct request or a large job has to be accounted for. Talk, a list in a message and a small change do not.
  if (!exists || !doc.items.length) {
    const files = changed ? work(ctx) : [], did = files.length > 0 || s.mutated || (s.wrote && s.moved);
    const begun = did && (s.begun || fs.existsSync(path.dirname(file))) && "this session began a checklist"; // emptying it or taking it away is no way out
    const why = s.plan || begun || (files.length >= LARGE ? `this session changed ${files.length} files` : asked.length ? "the user asked for specific work" : "");
    if (!why && did) tell(`done-gate: ${files.length ? `${files.length} file${files.length > 1 ? "s" : ""} changed` : "this session changed things"} without a checklist, so nothing was checked${files.length ? `: ${list(files.map((f) => path.basename(f)))}` : ""}`);
    if (why) {
      out.fails.push({ text: "Write done-when.md", why: [`${why}, and ${exists ? "the checklist is empty" : "there is no checklist"}. Run \`node "${slash(SELF)}" init\`, then list every step the user asked for, in their words`] });
    }
  }
  // a skip has to quote at least three words in a row, or the whole request
  const skipped = (ctx.skipped = (t) => doc.skip.some((k) => {
    const w = words(k.what), full = words(t), hit = w === full || (w.split(" ").length >= 3 && (` ${full} `.includes(` ${w} `) || ` ${w} `.includes(` ${full} `)));
    if (hit) k.hits.add(t); return hit;
  }));
  const covers = (t) => doc.items.some((i) => words(i.text).includes(words(t))) || skipped(t);
  for (const [kind, v] of asked) {
    const id = { "pull request": "pr" }[kind] || kind;
    const has = doc.items.some((i) => (id === "pr" ? PR.test(i.text) : id === "tests" ? /\btest/i.test(i.text) || named("tests", i.text) : RULES.find((r) => r.id === id).when(i.text, ctx)));
    if (exists && !has && !skipped(v.text)) out.fails.push({ text: `Missing step: ${kind}`, why: [`the user said "${v.text}", and no step covers it`] });
  }
  // A list in a message may be steps, or answers, or news. Nobody can tell by its looks, so the user is told and nothing is blocked.
  const extra = doc.items.length ? want.steps.filter((t) => !covers(t)).map((t) => `"${t.slice(0, 120)}"`).filter((t) => !s.noted.includes(t)) : [];
  if (extra.length) { s.noted.push(...extra); out.notes.push(`done-gate: you listed things the checklist does not have: ${extra.slice(0, 5).join("; ")}${extra.length > 5 ? ` and ${extra.length - 5} more` : ""}`); }
  for (const t of s.seen) if (!doc.items.some((i) => words(i.text) === words(t)) && !skipped(t)) out.fails.push({ text: t, why: ["this step was removed or reworded. Put it back, or `skip: <its words> — <why>`"] });
  for (const b of doc.bad) out.fails.push({ text: "done-when.md", why: [b] });

  for (const i of doc.items) {
    if (doc.skip.length && skipped(i.text)) continue;
    if (!s.seen.some((t) => words(t) === words(i.text))) s.seen.push(i.text);
    if (i.blocked) { out.blocked.push({ text: i.text, why: i.blocked }); continue; }
    if (!i.done) { out.fails.push({ text: i.text, why: ["not ticked"] }); continue; }
    const rules = RULES.filter((r) => r.when(i.text, ctx));
    if (i.gate && !rules.some((r) => /^(tests|lint|types|build)$/.test(r.id))) rules.push({ id: "gate", run: (c) => checkGate(c, "any", i.gate) });
    const why = [], key = words(i.text) + "|" + i.gate;
    ctx.how = [];
    if (!s.bg && s.passed[key]?.act === s.act && !doc.bad.length) { // passed already, and this session has changed nothing since: do not block, but do not hide it either
      ctx.how = s.passed[key].how;
      const now = rules.some((r) => r.id === "commit") ? checkCommit(ctx) : [], m = `"${i.text}" passed earlier, but now: ${now.join("; ")}. No command of this session that I can see did that.`;
      if (now.length && !s.noted.includes(m)) { s.noted.push(m); out.notes.push(m); }
    }
    else {
      for (const r of rules) try { why.push(...r.run(ctx, i.text, i)); } catch (e) { why.push(`the ${r.id} check could not run (${e.message})`); }
      if (why.length || !rules.length) delete s.passed[key]; else s.passed[key] = { act: s.act, how: ctx.how };
    }
    const open = i.gate ? [] : unchecked(ctx, i.text, rules);
    if (!rules.length || open.length) {
      const what = rules.length ? open.map((o) => `"${o}"`).join(" and ") : "this step";
      if (i.evidence.length < 15) why.push(`no rule can check ${what}. Add \`evidence:\` saying what you saw and where, or \`gate: <gatr tag>\``);
      for (const m of i.evidence.matchAll(/`([^`\s]+[/\\][^`\s]+|[\w-]+\.[a-z]{1,5})`/g)) if (!find(ctx, m[1].replace(/:\d+$/, ""))) why.push(`its evidence names ${m[1]}, which does not exist`);
    }
    if (why.length) out.fails.push({ text: i.text, why: [...new Set(why)] });
    else if (rules.length && !open.length) out.done.push({ text: i.text, how: ctx.how });
    else out.word.push({ text: i.text, why: i.evidence });
  }
  out.waiting = doc.waiting;
  return out;
}

// ---------- words for the agent and for the user ----------
const steps = (a) => a.map((f, n) => `${n + 1}. ${f.text}\n${f.why.map((w) => `   - ${w}`).join("\n")}`).join("\n");
const forAgent = (r) => `done-gate: you are not finished. These are the unfinished steps:\n\n${steps(r.fails)}\n\nChecklist: ${slash(r.file)}\nDo the work, then tick the step. Do not tick what is not done. If only the user can unblock a step, add \`blocked: <what you need>\` under it. If you must ask something before going on, add \`waiting: <question>\` and ask it. The same line covers waiting for a background command.`;
function forUser(r) {
  const l = [];
  const how = [...new Set(r.done.flatMap((d) => d.how))];
  if (r.done.length) l.push(`${r.done.length} checked${how.length ? ` (ran: ${list(how, 4)})` : ""}`);
  if (r.word.length) l.push(`${r.word.length} on the agent's word only: ${r.word.map((w) => w.text).join("; ")}`);
  if (r.blocked.length) l.push(`blocked: ${r.blocked.map((b) => `${b.text} (${b.why})`).join("; ")}`);
  if (r.doc.leave.length) l.push(`left uncommitted: ${r.doc.leave.map((x) => `${x.what} (${x.why}${x.hits.size > 1 ? `; ${x.hits.size} files` : ""})`).join("; ")}`);
  if (r.doc.skip.length) l.push(`skipped: ${r.doc.skip.map((x) => `${[...x.hits].map((h) => `"${h}"`).join(" + ") || x.what + ", which matched nothing"} (${x.why})`).join("; ")}`);
  return [...r.notes, l.length ? `done-gate: ${l.join(" | ")}` : ""].filter(Boolean).join("\n");
}

// ---------- hook ----------
export function hook(e) {
  const id = e.session_id; if (!id || e.agent_id) return {};
  let s = load(id);
  const event = e.hook_event_name;
  if (!s) s = begin(e, event !== "SessionStart" || e.source === "compact");
  if (event === "SessionStart") {
    save(s);
    return { hookSpecificOutput: { hookEventName: event, additionalContext: `done-gate is on. Talk and small one-off changes need no checklist. A task does: a plan you and the user agreed on, work you suggested and they said yes to, anything of several steps or ${LARGE} or more files, or a request to commit, push, test or open a pull request. Before you start one, run \`node "${slash(SELF)}" init\` and list in ${slash(fileFor(s))} every step of it, in the user's own words where they gave them, one \`- [ ]\` each. When you stop, a script checks each step for real (a "commit" step fails while git status shows anything) and sends you back with what is unfinished. The done-gate skill has the rules.` } };
  }
  if (event === "UserPromptSubmit") { if (addPrompt(s, e.prompt)) { s.same = 0; s.rounds = 0; s.last = ""; } save(s); return {}; }
  if (event !== "Stop") return {};

  scan(s, e.transcript_path);
  // Pause only for agents, which wake this session when they finish. A shell may never finish.
  const busy = (Array.isArray(e.background_tasks) ? e.background_tasks : []).filter((t) => t && !/^(shell|monitor)$/.test(t.type) && !/^(completed|failed|killed|stopped)$/.test(t.status));
  if (busy.length) { save(s); return { systemMessage: `done-gate: not checked yet, ${busy.length} background agent${busy.length > 1 ? "s are" : " is"} still running` }; }

  const r = judge(s);
  if (!r.fails.length) { s.same = 0; save(s); const m = forUser(r); return m ? { systemMessage: m } : {}; }
  if (r.waiting && !s.waited.includes(r.waiting)) { // a question is good for one stop
    s.waited.push(r.waiting); save(s);
    return { systemMessage: `done-gate: waiting for you: ${r.waiting}\nStill unfinished: ${r.fails.map((f) => f.text).join("; ")}` };
  }
  const sig = JSON.stringify(r.fails);
  s.same = sig === s.last ? s.same + 1 : 1; s.last = sig; s.rounds++; save(s);
  if (s.same > MAX_SAME || s.rounds > MAX_ROUNDS) return { systemMessage: `done-gate: NOT DONE. The agent was sent back ${s.rounds - 1} times and did not finish. These are the unfinished steps:\n${steps(r.fails)}${forUser(r) ? "\n" + forUser(r) : ""}` };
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
    let out = {}, e = {};
    try { e = JSON.parse(fs.readFileSync(0, "utf8")); out = hook(e); }
    catch (err) { // never pass quietly, never trap: send it back once, then let go
      const m = `done-gate broke and checked NOTHING: ${err.message}`;
      out = e?.hook_event_name === "Stop" && !e.stop_hook_active ? { decision: "block", reason: `${m}. Check every step the user asked for by hand, and tell them the gate broke.`, systemMessage: m } : { systemMessage: m };
    }
    process.stdout.write(JSON.stringify(out)); return 0;
  }
  if (cmd === "rules") {
    for (const r of RULES) console.log(`${r.id.padEnd(13)} ${r.says}\n${" ".repeat(14)}passes when: ${r.means}`);
    console.log("anything else  needs evidence: and is reported to the user as the agent's word only"); return 0;
  }
  if (cmd !== "init" && cmd !== "check") { console.error("usage: done-gate.mjs hook | init | check | rules"); return 2; }
  const id = process.env.CLAUDE_CODE_SESSION_ID;
  if (!id) { console.error("done-gate: CLAUDE_CODE_SESSION_ID is not set, so I cannot tell which session this is"); return 2; }
  let s = load(id); if (!s) { s = begin({ session_id: id, cwd: process.cwd() }, false); save(s); }
  const f = fileFor(s);
  if (cmd === "init") {
    if (!s.begun) { s.begun = true; save(s); }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const ig = path.join(s.root, ".done-gate", ".gitignore"); if (!fs.existsSync(ig)) fs.writeFileSync(ig, "*\n");
    if (!fs.existsSync(f)) fs.writeFileSync(f, TEMPLATE);
    console.log(slash(f)); return 0;
  }
  const r = judge(s), ctx = { s, doc: r.doc, repos: reposFor(s, r.doc) };
  for (const i of r.doc.items) console.log(`[${i.done ? "x" : " "}] ${i.text}\n    checked by: ${RULES.filter((x) => x.when(i.text, ctx)).map((x) => x.id).join(", ") || (i.gate ? "gate " + i.gate : "nothing; needs evidence")}`);
  console.log(r.fails.length ? `\nThese are the unfinished steps:\n${steps(r.fails)}` : "\nNothing unfinished.");
  if (forUser(r)) console.log("\n" + forUser(r));
  return r.fails.length ? 1 : 0;
}
if (process.argv[1] && norm(fs.realpathSync(process.argv[1])) === norm(fs.realpathSync(SELF))) process.exitCode = main(process.argv.slice(2));
