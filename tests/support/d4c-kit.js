// d4c-kit.js: what the D4c tests share (the six new Git writes: branch or tag at a commit, delete a branch, one stash). Scratch repos only;
// no assertion on product code, except the two helpers that are asserts by name (`sameWorld`, `refsMoved`).
// Import it first: it imports repo-kit.js (no GIT_* variable and no user config reaches git) and pins LC_ALL=C.
//
// Contract FIXED HERE for the code author (the spec names no ids or shapes; the tests assert effects: words drawn, refs, files, execs):
//   - menus: the right press on a commit row of `git-rows` gives "New branch here…" and "New tag here…"; on a row of `git-refs-list`
//     a local branch gives "Delete branch…", a stash gives "Apply", "Pop…" and "Drop…". A row is found by its LABEL, never by its id.
//     A row that cannot run is dimmed: `disabled` is the reason in words. A stash row of Refs has the key "stash@{N}" as in D4a.
//   - the request: the popup row posts shared("slate-herdr.menu") = { id, at, mod: "sh-git", op: <row id>, target: <the target of that menu> }
//     (ADR-0010). A press is played through the REAL popup copy of the mod (props().menu), so a dimmed row posts nothing. The target of a
//     stash menu must still name the stash as it was DRAWN when others come or go before the request.
//   - the card is the module's #git-confirm (yes #git-confirm-yes, Cancel #git-confirm-no); a card that asks a name holds one Input node
//     (kind "input") and draws a refused name in words in #git-confirm-error, staying open. The outcome is #git-result. The gate card has
//     `action` = one of the six ids of R145 (branch-at, tag-at, branch-delete, stash-apply, stash-pop, stash-drop); the outcome has
//     `kind`: done | failed (git refused or stopped) | no-answer | not-run (nothing was written) | stale, as lib's outcomes have.
//   - words: a change since the press = "The repo changed since you asked. Check again."; a stash that is gone = "That stash is gone. Nothing
//     was done."; a branch that git refuses to delete = "Not merged: nothing was deleted."; R147: a path of the stash that is not free =
//     "<path> is in the way. Nothing was done." (kind not-run, names up to 3 paths); git stopped after it started (a conflict) = git's CONFLICT
//     lines (they name the files) and "Some files may have changed. The stash is kept."; a Pop whose drop did not happen says "The stash is kept.";
//     a stash that moved between the check and the drop = "The stash list changed. Nothing was dropped."; a branch with a twin is dimmed with
//     "Another branch has almost the same name: use a terminal"; an outcome that gives a way back says "You can bring it back until git cleans up."
//   - reasons of a dimmed row reuse lib's words: "Current branch", "Open in <folder>" (another worktree), "Use a terminal for this name"
//     (a name that starts with "-" or is HEAD or @), "Finish the merge first", "Resolve the conflicts first", "No commits yet", "<Action> is running".
//   - how a write runs (R148: the tests assert EFFECTS and the words drawn, never the words, exit codes or streams of a script of the product):
//     the drop of a stash runs in ONE `sh -c` script whose text holds `stash drop` (R144(1)); the delete of a branch is `git ... branch -d <name>`
//     or ONE `sh -c` script whose text holds `branch -d` (R148(5): it reads the hash right before); Apply, and the apply of a Pop, is
//     `git ... stash apply <hash>` or ONE `sh -c` script that holds `stash apply`; everything else is `git ...`. Reads (the look, the re-check,
//     the lists before and after a drop) may be any command of the READ list below; every command that is not in that list counts as a write.
//     R148 words: "The stash list changed. Nothing was dropped." when the drop found another stash (the list is read before and after); a stash
//     that left the list by our hand and is not back comes with its hash and its `git stash store -m '<its own message>' <hash>`; a drop that
//     gave no answer says the hash that was asked and "Check the stash list."; a deleted branch says "Its settings, such as its upstream, went
//     too."; at most 3 conflict files and at most 3 paths in the way are named. The copied command holds single quotes only.
//   - after a drop, a Pop or a delete #git-result draws the whole hash, and the command that brings it back as ONE text child that starts with
//     "git stash store -m " or "git branch " and ends with the full hash, quoted so that `sh -c <that text>` and `zsh -c <that text>` restore it
//     whatever the name or message holds (a Copy button next to it copies that same text). A control character of a message is drawn and
//     copied as a space (R147(7)).
//   - the card names: its message (a stash), the branch and the first 7 hex chars of its last commit (Delete), the first 7 of the commit (here).
import "./repo-kit.js";
import assert from "node:assert/strict";
import { test as nodeTest } from "node:test";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeRepo, scratchDir } from "./repo-kit.js";
import { b2kit } from "./b2-kit.js";
import { during } from "./live-cx.js";

process.env.LC_ALL = "C";
delete process.env.LANGUAGE;

export const root = new URL("../../", import.meta.url);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const STALE = "The repo changed since you asked. Check again.";
export const GONE = "That stash is gone. Nothing was done.";
export const NOT_MERGED = "Not merged: nothing was deleted.";
export const KEPT = /stash is kept/i;
export const STARTED = "Some files may have changed. The stash is kept.";
export const IN_WAY = /in the way\. Nothing was done\./;
export const LIST_CHANGED = "The stash list changed. Nothing was dropped.";
export const TWIN_REASON = "Another branch has almost the same name: use a terminal";
export const CHECK_LIST = "Check the stash list.";
export const SETTINGS = /settings[^]*upstream/i;
// R148(6): a copied command holds single quotes only: nothing outside a '...' but plain words and the \' of a quote.
export const singleQuotesOnly = (line) => /^[\w .\-]*$/.test(String(line).replace(/\\'|'[^']*'/g, ""));
export const BACK_NOTE = "You can bring it back until git cleans up.";
export const SECTIONS = "slate-herdr.sections.git";
export const MENU_KEY = "slate-herdr.menu";
export const MOD = "sh-git";
export const BASE = "one\ntwo\nthree\n";
export const lines = (...xs) => `${xs.join("\n")}\n`;
export const full = (n) => `refs/heads/${n}`;
export const tag = (n) => `refs/tags/${n}`;
export const A_LINE = lines("one", "two", "three", "A");
export const hasControl = (text) => /[\u0000-\u001f\u007f]/.test(String(text));
// Unicode names built from code points, so that no editor or formatter can change their form (NFC or NFD) or lose a control character.
const cp = (...codes) => String.fromCodePoint(...codes);
export const E_NFC = cp(0xe9);
export const E_NFD = `e${cp(0x301)}`;
export const E_UP = cp(0xc9);
export const N_NFC = cp(0xf1);
export const N_NFD = `n${cp(0x303)}`;
export const N_UP_NFD = `N${cp(0x303)}`;
export const WIDE = `${E_NFC}-${cp(0x65e5, 0x672c)}`;
export const CTRL = cp(1);
export const DEL = cp(0x7f);
export const ESC = cp(0x1b);
// Ref names that are hostile to a shell and still valid for git (a ref name has no space: $IFS$9 is the shell's way to a space).
export const SHELL_NAMES = ["$(touch$IFS$9pwned)", "a\"b'c", "x;touch$IFS$9pwned2", "`touch$IFS$9pwned3`", "a$b", "a&b", "a|b", "x>y", "a(b)", "a%s", "{x}", "!bang"];
export const PWNED = ["pwned", "pwned2", "pwned3"];

// ---- which execs are reads (R147: the recorder lists the READ commands; everything else counts as a write) ----
export const base = (cmd) => String(cmd).split("/").pop();
// The index of the git sub-command: the first word after the leading options (-C and -c take a value).
function subAt(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (String(args[i]).startsWith("-")) continue;
    return i;
  }
  return -1;
}
export const subOf = (args) => args[subAt(args)] ?? null;
export const gitArgs = (cmd, args) => (base(cmd) === "git" ? args : base(cmd) === "env" && args.includes("git") ? args.slice(args.indexOf("git") + 1) : null);

const READ_GIT = new Set(["status", "rev-parse", "for-each-ref", "log", "show", "diff", "diff-tree", "diff-index", "diff-files", "ls-files", "ls-tree", "cat-file",
  "rev-list", "show-ref", "merge-base", "name-rev", "describe", "check-ref-format", "check-ignore", "check-attr", "var", "version", "ls-remote", "blame", "shortlog",
  "grep", "count-objects", "cherry", "whatchanged", "verify-pack", "fsck", "help"]);
const LIST_FLAGS = ["-l", "--list", "--show-current", "--contains", "--no-contains", "--merged", "--no-merged", "--points-at"];
const BRANCH_WRITE = /^(-[a-zA-Z]*[dDmMcCufq]|--delete|--move|--copy|--force|--set-upstream-to|--unset-upstream|--edit-description|--track|--no-track|--create-reflog)/;
const TAG_WRITE = /^(-[a-zA-Z]*[dasfmFu]|--delete|--annotate|--sign|--local-user|--force|--message|--file)/;
export function isGitRead(args) {
  const at = subAt(args);
  if (at < 0) return true;
  const sub = args[at], rest = args.slice(at + 1).map(String), positional = rest.filter((a) => !a.startsWith("-"));
  switch (sub) {
    case "stash": return ["list", "show"].includes(rest[0]);
    case "config": return rest.some((a) => ["--get", "--get-all", "--get-regexp", "--list", "-l"].includes(a));
    case "branch": return !rest.some((a) => BRANCH_WRITE.test(a) && !LIST_FLAGS.includes(a)) && (rest.some((a) => LIST_FLAGS.includes(a)) || positional.length === 0);
    case "tag": return !rest.some((a) => TAG_WRITE.test(a) && !LIST_FLAGS.includes(a)) && (rest.some((a) => LIST_FLAGS.includes(a)) || positional.length === 0);
    case "remote": return positional.length === 0 || ["get-url", "show"].includes(positional[0]);
    case "worktree": return rest[0] === "list";
    case "symbolic-ref": return positional.length === 1 && !rest.some((a) => ["-d", "--delete", "-m"].includes(a));
    case "reflog": return rest[0] === undefined || ["show", "exists"].includes(rest[0]);
    case "hash-object": return !rest.includes("-w");
    default: return READ_GIT.has(sub);
  }
}

const SHELLS = ["sh", "bash", "zsh", "dash", "ksh"];
const SH_READ = new Set(["[", "[[", "test", "printf", "echo", "read", "exit", "return", "break", "continue", "true", "false", ":", "cd", "set", "shift", "export", "unset", "local", "ls", "stat", "cat",
  "readlink", "wc", "head", "tail", "sort", "uniq", "grep", "cut", "tr", "basename", "dirname", "pwd", "realpath", "expr", "uname"]);
const RESERVED = new Set(["if", "then", "elif", "else", "fi", "while", "until", "do", "done", "esac", "in", "{", "}", "!", "time", ";;"]);
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

function matchParen(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "(") depth++;
    else if (src[i] === ")" && --depth === 0) return i;
  }
  return src.length;
}

// A small shell reader: the simple commands of a script (words, quotes taken off), the scripts of its $(...) and `...`, and whether it writes a
// file with a redirection or reads a here-document (both are refused: treated as unknown).
function scan(src) {
  const cmds = [], subs = [];
  let words = [], cur = null, bad = false, depth = 0;
  const endWord = () => { if (cur !== null) { words.push(cur); cur = null; } };
  const endCmd = () => { endWord(); if (words.length) cmds.push(words); words = []; };
  const target = (from) => {
    let j = from;
    while (src[j] === " " || src[j] === "\t") j++;
    let word = "";
    while (j < src.length && !/[\s;&|()<>]/.test(src[j])) word += src[j++];
    return [word, j];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "'") {
      const j = src.indexOf("'", i + 1);
      if (j < 0) { bad = true; break; }
      cur = (cur ?? "") + src.slice(i + 1, j);
      i = j;
    } else if (c === '"') {
      let j = i + 1, text = "";
      while (j < src.length && src[j] !== '"') {
        if (src[j] === "\\") { text += src[j + 1] ?? ""; j += 2; continue; }
        if (src[j] === "$" && src[j + 1] === "(") { const end = matchParen(src, j + 1); subs.push(src.slice(j + 2, end)); text += "x"; j = end + 1; continue; }
        if (src[j] === "`") { const end = src.indexOf("`", j + 1); subs.push(src.slice(j + 1, end < 0 ? src.length : end)); text += "x"; j = (end < 0 ? src.length : end) + 1; continue; }
        text += src[j++];
      }
      cur = (cur ?? "") + text;
      i = j;
    } else if (c === "\\") {
      cur = (cur ?? "") + (src[i + 1] ?? "");
      i++;
    } else if (c === "$" && src[i + 1] === "(") {
      const end = matchParen(src, i + 1);
      subs.push(src.slice(i + 2, end));
      cur = (cur ?? "") + "x";
      i = end;
    } else if (c === "`") {
      const end = src.indexOf("`", i + 1);
      subs.push(src.slice(i + 1, end < 0 ? src.length : end));
      cur = (cur ?? "") + "x";
      i = end < 0 ? src.length : end;
    } else if (c === "#" && cur === null) {
      const j = src.indexOf("\n", i);
      i = j < 0 ? src.length : j - 1;
    } else if (c === ">") {
      if (cur !== null && /^\d+$/.test(cur)) cur = null;
      let j = i + 1;
      if (src[j] === ">" || src[j] === "|") j++;
      if (src[j] === "&") j++;
      const [word, end] = target(j);
      if (!(word === "/dev/null" || (src[j - 1] === "&" && /^\d+$/.test(word)))) bad = true;
      i = end - 1;
    } else if (c === "<") {
      if (src[i + 1] === "<") { bad = true; break; }
      if (cur !== null && /^\d+$/.test(cur)) cur = null;
      const [, end] = target(i + 1);
      i = end - 1;
    } else if (c === ";" || c === "|" || c === "&" || c === "\n") {
      endCmd();
    } else if (c === "(") {
      endCmd();
      depth++;
    } else if (c === ")") {
      if (depth > 0) { depth--; endCmd(); } else { words = []; cur = null; }
    } else if (c === " " || c === "\t") {
      endWord();
    } else {
      cur = (cur ?? "") + c;
    }
  }
  endCmd();
  return { cmds, subs, bad };
}

export { scan as scanScript };

function progRead(name, args) {
  if (name === "git") return isGitRead(args);
  if (name === "env") return envRead(args);
  if (SHELLS.includes(name)) {
    const at = args.findIndex((a) => /^-[a-z]*c$/.test(a));
    return at >= 0 && scriptRead(String(args[at + 1] ?? ""));
  }
  if (name === "sed") return !args.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a));
  if (name === "find") return !args.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint|fprintf|fls)$/.test(a));
  if (name === "command") return args[0] === "-v" || args[0] === "-V";
  if (name === "gh") return ["repo view", "pr list", "pr view", "pr status"].includes(`${args[0]} ${args[1]}`);
  return SH_READ.has(name);
}
function envRead(args) {
  let i = 0;
  while (i < args.length && (String(args[i]).startsWith("-") || ASSIGN.test(args[i]))) i++;
  return i >= args.length || isReadExec(args[i], args.slice(i + 1));
}
// A script is a read when it is made only of commands of the READ list, writes no file and calls no other program.
export function scriptRead(src, deep = 0) {
  if (deep > 4) return false;
  const { cmds, subs, bad } = scan(src);
  if (bad) return false;
  if (!subs.every((s) => scriptRead(s, deep + 1))) return false;
  for (const raw of cmds) {
    let words = raw;
    for (;;) {
      if (words[0] !== undefined && (RESERVED.has(words[0]) || ASSIGN.test(words[0]))) words = words.slice(1);
      else break;
    }
    if (!words.length || words[0] === "for" || words[0] === "select" || words[0] === "case" || words[0] === "while" || words[0] === "until") {
      if (words[0] === "while" || words[0] === "until") words = words.slice(1);
      else continue;
    }
    if (!words.length) continue;
    if (!progRead(base(words[0]), words.slice(1))) return false;
  }
  return true;
}
export function isReadExec(cmd, args = []) {
  return progRead(base(cmd), args.map(String));
}
export const isWriteExec = (cmd, args = []) => !isReadExec(cmd, args);
export const isGitWrite = (args) => !isGitRead(args);
// The text of a shell script that a exec runs, or "".
export const scriptOf = (cmd, args) => (SHELLS.includes(base(cmd)) ? String(args[args.indexOf("-c") + 1] ?? "") : "");
export const isScriptWrite = (cmd, args) => scriptOf(cmd, args) !== "" && isWriteExec(cmd, args);
export const isStatus = (cmd, args) => base(cmd) === "git" && args.includes("status");
export const isDropScript = (cmd, args) => /\bstash\s+drop\b/.test(scriptOf(cmd, args));
export const isRefsRead = (cmd, args) => base(cmd) === "git" && args.includes("for-each-ref");
// The apply of Apply and Pop: git itself, or a script that looks first and then applies.
export const isApply = (cmd, args) => (base(cmd) === "git" && args.includes("stash") && args.includes("apply")) || /\bstash\s+apply\b/.test(scriptOf(cmd, args));
export const isStashList = (cmd, args) => base(cmd) === "git" && args.includes("stash") && args.includes("list");
export const FORCE = ["-D", "-f", "--force", "-B", "-M", "--force-create", "--no-verify", "--hard"];

// ---- the whole state that must not change ----
const NUL = "\0";
// The files of a folder as bytes (a link as { link }), without .git (a folder or the file of a linked worktree).
export function treeOf(dir) {
  const out = {};
  const walk = (rel) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      if (e.name === ".git") continue;
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) out[path] = { link: readlinkSync(join(dir, path)) };
      else if (e.isDirectory()) { out[path] = "<folder>"; walk(path); } else out[path] = readFileSync(join(dir, path));
    }
  };
  walk("");
  return out;
}
// A repo-like view of any worktree (a linked one too) of `repo`: what world() needs.
export function viewAt(repo, dir) {
  const run = (args) => execFileSync("git", ["-C", dir, ...args], { cwd: repo.base, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 24 });
  const gitCode = (...args) => { try { return { code: 0, stdout: run(args), stderr: "" }; } catch (e) { return { code: e.status ?? -1, stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? "") }; } };
  return {
    dir, git: (...args) => run(args), gitCode,
    head: () => { const r = gitCode("rev-parse", "--verify", "-q", "HEAD"); return r.code === 0 ? r.stdout.trim() : null; },
    index: () => run(["ls-files", "-s", "-z"]).split(NUL).filter(Boolean),
    snapshot: () => ({ files: treeOf(dir) }),
    put: (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); },
    read: (path) => { try { return readFileSync(join(dir, path), "utf8"); } catch { return null; } },
  };
}
export function world(repo) {
  const refs = Object.fromEntries(repo.git("for-each-ref", "--format=%(objectname) %(refname)").split("\n").filter(Boolean).map((l) => { const at = l.indexOf(" "); return [l.slice(at + 1), l.slice(0, at)]; }));
  const parts = repo.git("stash", "list", "-z", "--format=%H%x00%gs").split(NUL);
  const stash = [];
  for (let i = 0; i + 1 < parts.length; i += 2) stash.push([parts[i], parts[i + 1]]);
  const head = repo.gitCode("symbolic-ref", "-q", "HEAD");
  return {
    head: repo.head(), branch: head.code === 0 ? head.stdout.trim() : null, refs, stash,
    status: repo.git("--no-optional-locks", "status"), index: repo.index(), files: treeOf(repo.dir),
  };
}
// Everything but `skip` is as it was. Buffers compare by content.
export function sameWorld(before, after, { skip = [] } = {}) {
  for (const key of Object.keys(before)) {
    if (skip.includes(key)) continue;
    assert.deepEqual(after[key], before[key], `${key} is as it was`);
  }
}
// The files and index entries of the paths that are NOT in `touched`: what a write that touches `touched` must leave alone.
export function without(w, touched) {
  const isTouched = (path) => touched.some((t) => path === t || path.startsWith(`${t}/`));
  return {
    files: Object.fromEntries(Object.entries(w.files).filter(([p]) => !isTouched(p))),
    index: w.index.filter((entry) => !isTouched(entry.slice(entry.indexOf("\t") + 1))),
  };
}
// What happened to the refs: { added: {ref: sha}, removed: {ref: sha}, moved: {ref: [from, to]} }.
export function refsMoved(before, after) {
  const out = { added: {}, removed: {}, moved: {} };
  for (const [ref, sha] of Object.entries(after.refs)) {
    if (!(ref in before.refs)) out.added[ref] = sha;
    else if (before.refs[ref] !== sha) out.moved[ref] = [before.refs[ref], sha];
  }
  for (const [ref, sha] of Object.entries(before.refs)) if (!(ref in after.refs)) out.removed[ref] = sha;
  return out;
}
export const NOTHING = { added: {}, removed: {}, moved: {} };
// The stash list as a set (hash -> message): git may store a stash again on top of the list.
export const stashSet = (w) => Object.fromEntries(w.stash);
// Whether the volume of the scratch folder folds case (APFS does by default).
export const FOLDS_CASE = (() => {
  const dir = scratchDir("sh-kit-case-");
  writeFileSync(join(dir, "x"), "x");
  return existsSync(join(dir, "X"));
})();

// A SHA-256 repo in the place of the scratch repo: same files, one commit.
export function sha256(repo) {
  rmSync(join(repo.dir, ".git"), { recursive: true });
  repo.git("init", "-q", "--object-format=sha256", "-b", "main");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
}
// A `git` first on PATH (git in another language, a store that fails, a change right inside a script): `body` is shell with $R (the real git), $D (the repo)
// and $B (a folder to keep marks in) set; after it the real git runs. -> restore() puts PATH back.
export function fakeGit(m, body) {
  const bin = join(m.repo.base, `bin${m.fakes = (m.fakes ?? 0) + 1}`);
  mkdirSync(bin);
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\nR=${real}; D=${m.repo.dir}; B=${bin}\n${body}\nexec $R "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  const was = process.env.PATH;
  process.env.PATH = `${bin}:${was}`;
  return () => { process.env.PATH = was; };
}

// ---- fixtures ----
// A fixture is built once per process in a scratch repo and copied for each test (a copy of a repo is a repo: no remote, no absolute path in it).
const templates = new Map();
function clone(name, build, repo) {
  if (!templates.has(name)) {
    const source = makeRepo({ files: { "a.txt": BASE, "b.txt": BASE }, commit: true });
    templates.set(name, { dir: source.dir, out: build(source) });
  }
  const t = templates.get(name);
  rmSync(repo.dir, { recursive: true, force: true });
  cpSync(t.dir, repo.dir, { recursive: true });
  return structuredClone(t.out);
}
// main: c1 "base" (a.txt, b.txt) -> c2 "second" (b.txt: a fourth line). Branches: merged (at c1), merged2 (at c2), unmerged (c1 + "only here"),
// up (c1 + "on up"). Call it on a repo made by makeRepo with the default files, or by mount(). -> { c1, c2, u, up }
export function fixture(repo) {
  return clone("plain", (source) => {
    const out = { c1: source.head() };
    source.put("b.txt", lines("one", "two", "three", "four"));
    source.git("commit", "-q", "-am", "second");
    out.c2 = source.head();
    source.git("branch", "merged", out.c1);
    source.git("branch", "merged2", out.c2);
    source.git("checkout", "-q", "-b", "unmerged", out.c1);
    source.put("u.txt", "only here\n");
    source.git("add", "u.txt");
    source.git("commit", "-q", "-m", "only here");
    out.u = source.head();
    source.git("checkout", "-q", "-b", "up", out.c1);
    source.put("up.txt", "on up\n");
    source.git("add", "up.txt");
    source.git("commit", "-q", "-m", "on up");
    out.up = source.head();
    source.git("checkout", "-q", "main");
    return out;
  }, repo);
}
// A real bare origin with main and up; the branch up tracks origin/up (so it is merged to its upstream only).
export function withRemote(repo) {
  const bare = join(repo.base, "origin.git");
  repo.git("init", "-q", "--bare", "-b", "main", bare);
  repo.git("remote", "add", "origin", bare);
  repo.git("push", "-q", "-u", "origin", "main");
  repo.git("push", "-q", "origin", "up");
  repo.git("branch", "-q", "-u", "origin/up", "up");
  repo.git("fetch", "-q", "origin");
}
// A stash that changes b.txt: `text` is its new line. -> its hash.
export function stashOf(repo, message, text, { file = "b.txt", untracked = null } = {}) {
  repo.put(file, text);
  if (untracked) repo.put(untracked[0], untracked[1]);
  repo.git("stash", "push", ...(untracked ? ["-u"] : []), "-m", message);
  return repo.git("rev-parse", "stash@{0}").trim();
}
// Two stashes: "work A" (older) and "work B" (newer, stash@{0}). -> { a, b }
export function twoStashes(repo) {
  const a = stashOf(repo, "work A", lines("one", "two", "three", "A"));
  const b = stashOf(repo, "work B", lines("one", "two", "three", "B"));
  return { a, b };
}
// A modified, a staged, an untracked and an ignored file: what a write that moves the working tree would change.
export function crowd(repo) {
  repo.put(".git/info/exclude", "ignored.log\n");
  repo.put("a.txt", "one\nDIRTY\nthree\n");
  repo.put("c.txt", "staged\n");
  repo.git("add", "c.txt");
  repo.put("u2.txt", "untracked\n");
  repo.put("ignored.log", "ignored\n");
}
// fixture() and two more tracked files (k1.txt, k2.txt), then ONE stash "rich" (ex.a) that changes b.txt (A_LINE), adds new.txt (staged),
// and holds two untracked paths: un.txt and d/deep.txt. The tree is clean afterwards.
export const RICH = ["b.txt", "new.txt", "un.txt", "d"];
export function rich(repo, ex) {
  Object.assign(ex, fixture(repo));
  repo.put("k1.txt", "k1\n");
  repo.put("k2.txt", "k2\n");
  repo.git("add", "k1.txt", "k2.txt");
  repo.git("commit", "-q", "-m", "keep");
  repo.put("b.txt", A_LINE);
  repo.put("new.txt", "new\n");
  repo.git("add", "new.txt");
  repo.put("un.txt", "untracked\n");
  repo.put("d/deep.txt", "deep\n");
  repo.git("stash", "push", "-u", "-q", "-m", "rich");
  ex.a = repo.git("rev-parse", "stash@{0}").trim();
  ex.touched = RICH;
}
// The changes of a person in files that no stash touches: modified, staged, a staged new file, an untracked file, an ignored one.
export function mine(repo) {
  repo.put(".git/info/exclude", "mine.log\n");
  repo.put("a.txt", "one\nDIRTY\nthree\n");
  repo.put("k1.txt", "k1\nSTAGED\n");
  repo.git("add", "k1.txt");
  repo.put("k2.txt", "k2\nUNSTAGED\n");
  repo.put("c.txt", "staged new\n");
  repo.git("add", "c.txt");
  repo.put("mine.txt", "untracked\n");
  repo.put("mine.log", "ignored\n");
}

// ---- the module on a scratch repo ----
let patched = false;
export const agents = { list: [] };
function patch(k) {
  if (patched) return;
  patched = true;
  const s = globalThis.__herdsidianStubs;
  s["gpui-kit"].image = (arg) => k.el("image", arg);
  s["gpui-base"].v_virtual_list = (id, count, _size, keyOf, rows) => {
    const node = k.el("virtual", id).children(rows({ start: 0, end: count }));
    node.keys = Array.from({ length: count }, (_, i) => keyOf(i));
    return node;
  };
  s.herdr.agents = () => agents.list;
}
const layoutOf = (modules = ["files", "search", "changes", "git", "vault"]) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "git", children: modules.map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});
// Refs open (it lists the stashes and the branches), the detail closed.
export const REFS_OPEN = { v: 1, sizes: { refs: 200 }, collapsed: ["detail"], hidden: [], max: null, before: null, epoch: 0 };

// `errors` collects every unhandled rejection and every error of a task: a test ends by asserting that none came.
export const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
// A test that ends by asserting that no error came.
export const test = (name, fn) => nodeTest(name, async (t) => { await fn(t); assert.deepEqual(errors.map((e) => String(e?.stack ?? e)), [], "no unhandled error, of any kind"); });

export async function mount({ setup, files = { "a.txt": BASE, "b.txt": BASE }, stored = REFS_OPEN, modules, commit = true } = {}) {
  errors.length = 0;
  const k = await b2kit();
  patch(k);
  agents.list = [];
  const repo = makeRepo({ files, commit });
  const m = { k, repo, log: [], hooks: [], first: repo, extra: {} };
  setup?.(repo, m.extra);
  // Every exec is recorded; a hook answers for a command (late, never, an error, a made-up result) or lets it run for real.
  k.state.exec = (cmd, args = [], opts = {}) => {
    const entry = { cmd, args, opts, git: gitArgs(cmd, args), n: m.log.length };
    m.log.push(entry);
    const real = () => (m.repoOf?.(args) ?? repo).io.exec(cmd, args, opts);
    const hook = m.hooks.find((h) => !h.spent && h.match(cmd, args));
    if (!hook) return real();
    if (hook.once) hook.spent = true;
    hook.hits.push(entry);
    return hook.act(real);
  };
  k.state.readTextFile = repo.io.readTextFile;
  k.state.layout = layoutOf(modules);
  k.state.shared[SECTIONS] = structuredClone(stored);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  // The lock is shared by the process: a test that left it held must not reach the next one.
  view.lock.running = null;
  view.lock.checking = null;
  Object.assign(m, { cx, view, tree: null, Module });
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  // The deadlines are long on purpose: a machine under load must not turn a slow git into a failed test (a wait that ends early costs nothing).
  m.until = async (done, ms = 15000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m.tree)) return true;
      if (Date.now() > deadline) return false;
      await sleep(30);
    }
  };
  // A request is taken from a task that a draw starts: draw, wait, draw again.
  m.settle = async (ms = 70) => { m.draw(); await sleep(ms); m.draw(); await sleep(20); m.draw(); };
  // After a yes: the gate has had its turn (the re-check and what follows) and the lock is free again; then draw.
  m.afterYes = async (ms = 20000) => {
    await sleep(15);
    assert.ok(await m.until(() => m.view.lock.busy === null, ms), "the lock is free again");
    await sleep(20);
    m.draw();
  };
  m.byId = (id, tree = m.tree) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
  m.click = (node, event = { click_count: 1 }) => { assert.ok(node?.onClick, "the element to press is drawn and can be pressed"); return during(cx, (c) => node.onClick(event, c)); };
  m.texts = (id) => k.texts(id ? m.byId(id) : m.tree);
  m.words = (id) => m.texts(id).join(" | ");
  m.mark = () => m.log.length;
  m.execs = (from = 0) => m.log.slice(from).filter((e) => e.git);
  // Every exec that is not a READ command (isReadExec), whatever the program or the script.
  m.writes = (from = 0) => m.log.slice(from).filter((e) => isWriteExec(e.cmd, e.args));
  m.when = (match, act, { once = false } = {}) => { const hook = { match, act, once, hits: [], spent: false }; m.hooks.push(hook); return hook; };
  m.hold = (match, opts) => {
    let go; const gate = new Promise((resolve) => { go = resolve; });
    const hook = m.when(match, (real) => gate.then(real), opts);
    hook.release = () => go();
    return hook;
  };
  m.never = (match, opts) => m.when(match, () => new Promise(() => {}), opts);
  m.answer = (match, result, opts) => m.when(match, async () => result, opts);
  m.reject = (match, error, opts) => m.when(match, async () => { throw new Error(error); }, opts);
  m.world = () => world(repo);
  // The lists of a view: keys, and the right press on a key (the menu opens as an overlay of the module).
  m.list = (id) => k.walk(m.tree).find((n) => n.kind === "virtual" && n.nodeId === id) ?? null;
  m.keys = (id) => m.list(id)?.keys ?? [];
  m.secondary = (id, key, event = { position: { x: 40, y: 60 } }) => {
    const found = m.list(id);
    assert.ok(found, `the list ${id} is drawn`);
    assert.ok(found.keys.includes(key), `${id} has the key ${key}: ${found.keys.join(", ")}`);
    const [h] = found.calls.find(([n]) => n === "on_item_secondary_click")[1];
    return during(cx, (c) => h(key, event, c));
  };
  m.overlay = () => k.state.overlays.at(-1)?.spec ?? null;
  m.menu = () => m.overlay()?.props?.menu ?? null;
  // The row of the open menu with this label, or null.
  m.row = (label) => m.menu()?.items.find((i) => i.label === label) ?? null;
  m.labels = () => (m.menu()?.items ?? []).map((i) => i.label);
  m.post = (op, target, over = {}) => { k.state.shared[MENU_KEY] = { id: `r${Math.random().toString(36).slice(2)}`, at: Date.now(), mod: MOD, op, target, ...over }; m.draw(); };
  // The press on a row of the open menu, played in the REAL popup copy of the mod: -> the request it posted, or null (a dimmed row posts none).
  m.pressRow = (label, menu = m.menu()) => {
    const item = menu?.items.find((i) => i.label === label);
    assert.ok(item, `the menu has the row "${label}": ${(menu?.items ?? []).map((i) => i.label).join(" | ")}`);
    const before = k.state.shared[MENU_KEY];
    const was = k.state.props;
    k.state.props = { menu, overlay: "overlay-test" };
    try {
      const popup = new Module();
      const pcx = k.cx();
      during(pcx, (c) => popup.init({}, c));
      assert.equal(popup.popup, true, "the popup copy is made from props().menu");
      const tree = during(pcx, (c) => popup.render(c));
      const node = k.walk(tree).find((n) => n.nodeId === `menu-${item.id}`);
      assert.ok(node?.onClick, `the popup draws the row ${item.id} with a press`);
      during(pcx, (c) => node.onClick({ click_count: 1 }, c));
    } finally { k.state.props = was; }
    const after = k.state.shared[MENU_KEY];
    return after !== before ? after : null;
  };
  // Right press on a row, pick a row of its menu, let the module take the request.
  m.ask = async (id, key, label) => {
    assert.ok(await m.until(() => m.keys(id).includes(key), 12000), `${id} draws the key ${key}: ${m.keys(id).join(", ")}`);
    m.secondary(id, key);
    const request = m.pressRow(label);
    assert.ok(request, `"${label}" posted a request`);
    await m.settle();
    return request;
  };
  m.card = () => m.view.gate.card;
  m.yes = () => m.byId("git-confirm-yes");
  m.input = () => k.walk(m.byId("git-confirm")).find((n) => n.kind === "input")?.arg ?? null;
  m.type = (text) => {
    const input = m.input();
    assert.ok(input, "the card holds an Input");
    input.set_value(text);
    during(cx, (c) => input.fire("change", {}, c));
    m.draw();
  };
  m.outcome = () => m.view.gate.result;
  m.focusOn = (other) => {
    m.repoOf = (args) => (args.some((a) => String(a).startsWith(other.dir)) ? other : repo);
    k.focus.current = { ...k.focus.current, cwd: other.dir };
    k.world.spaces = [{ id: "s1", active: true, folder: other.dir }];
  };
  // The focus moves to a linked worktree of the same repo (its folder is the root of what the module reads and writes); waits for its first reads.
  m.inWorktree = async (dir) => {
    k.focus.current = { ...k.focus.current, cwd: dir };
    k.world.spaces = [{ id: "s1", active: true, folder: dir }];
    assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === dir && m.view.refs.stashes !== null), "the linked worktree is read");
    await sleep(60);
    m.draw();
  };
  m.second = async () => {
    const c2 = k.cx();
    c2.spawn = (task) => Promise.resolve().then(() => task(c2)).catch((e) => { errors.push(e); });
    const view = new Module();
    during(c2, (c) => view.init({}, c));
    return { view, cx: c2, draw: () => during(c2, (c) => view.render(c)) };
  };
  // Waits for the repo and, with Refs open, for its first stash and base reads.
  await m.until((t) => view.read?.state === "ready" && m.byId("git-pill-fetch", t));
  await m.until(() => view.refs.stashes !== null);
  await sleep(40);
  m.draw();
  return m;
}

// The yes, with everything that must be true of a write that ran: -> the writes it made.
export async function confirmed(m, { mark = m.mark(), ms = 15000 } = {}) {
  m.click(m.yes());
  assert.ok(await m.until(() => m.view.gate.result, ms), `the write has an outcome: ${m.words()}`);
  return m.writes(mark);
}
// Runs a shell line (the command an outcome gives back) in the repo, in `sh` (or another shell).
export const runLine = (repo, line, shell = "sh") => execFileSync(shell, ["-c", line], { cwd: repo.dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
export const HAS_ZSH = (() => { try { execFileSync("zsh", ["-c", "exit 0"], { stdio: "ignore" }); return true; } catch { return false; } })();
// A text file of the repo (the kit reads it as bytes).
export const bytesOf = (repo, path) => readFileSync(join(repo.dir, path));
export const writeRaw = (repo, path, text) => writeFileSync(join(repo.dir, path), text);
export { makeRepo, scratchDir, during };

// The two worlds most tests mount: fixture() alone, and with two stashes ("work A" older at stash@{1}, "work B" at stash@{0}).
export const plain = (repo, ex) => { Object.assign(ex, fixture(repo)); };
export const stashed = (repo, ex) => { Object.assign(ex, clone("stashed", (source) => ({ ...fixture(source), ...twoStashes(source) }), repo)); };
// The six writes, each asked the way a person asks: the right press on `key` of the list `list`, then the row `label` of its menu.
// `name`: what a card that asks a name is given.
export const OP_ROWS = [
  { id: "branch-at", label: "New branch here…", list: "git-rows", key: (m) => m.extra.c1, setup: plain, name: "topic" },
  { id: "tag-at", label: "New tag here…", list: "git-rows", key: (m) => m.extra.c1, setup: plain, name: "v1" },
  { id: "branch-delete", label: "Delete branch…", list: "git-refs-list", key: () => "refs/heads/merged", setup: plain },
  { id: "stash-apply", label: "Apply", list: "git-refs-list", key: () => "stash@{1}", setup: stashed },
  { id: "stash-pop", label: "Pop…", list: "git-refs-list", key: () => "stash@{1}", setup: stashed },
  { id: "stash-drop", label: "Drop…", list: "git-refs-list", key: () => "stash@{1}", setup: stashed },
];
export const STASH_ROWS = [
  { id: "stash-apply", label: "Apply" },
  { id: "stash-pop", label: "Pop…" },
  { id: "stash-drop", label: "Drop…" },
];
export const gone = (list, hash) => !list.some(([h]) => h === hash);
export const listed = (m, hash) => m.world().stash.some(([h]) => h === hash);

// What each of the six must have done after a yes that works, and that nothing else changed. `m.extra.a` = the stash that was shown.
export const LANDED = {
  "branch-at": { writes: 1, landed(m, before) {
    const after = m.world();
    assert.deepEqual(refsMoved(before, after), { ...NOTHING, added: { [full("topic")]: m.extra.c1 } });
    sameWorld(before, after, { skip: ["refs"] });
  } },
  "tag-at": { writes: 1, landed(m, before) {
    const after = m.world();
    assert.deepEqual(refsMoved(before, after), { ...NOTHING, added: { [tag("v1")]: m.extra.c1 } });
    sameWorld(before, after, { skip: ["refs"] });
    assert.equal(m.repo.git("cat-file", "-t", tag("v1")).trim(), "commit", "a light tag: no tag object");
  } },
  "branch-delete": { writes: 1, landed(m, before) {
    const after = m.world();
    assert.deepEqual(refsMoved(before, after), { ...NOTHING, removed: { [full("merged")]: m.extra.c1 } });
    sameWorld(before, after, { skip: ["refs"] });
  } },
  "stash-apply": { writes: 1, landed(m, before) {
    sameWorld(before, m.world(), { skip: ["files", "status"] });
    assert.equal(m.repo.read("b.txt"), A_LINE, "the stash that was shown is applied");
  } },
  "stash-pop": { writes: 2, landed(m, before) {
    const after = m.world();
    sameWorld(before, after, { skip: ["files", "status", "stash"] });
    assert.deepEqual(after.stash, before.stash.filter(([h]) => h !== m.extra.a), "only the stash that was shown is gone");
    assert.equal(m.repo.read("b.txt"), A_LINE);
  } },
  "stash-drop": { writes: 1, landed(m, before) {
    const after = m.world();
    sameWorld(before, after, { skip: ["stash"] });
    assert.deepEqual(after.stash, before.stash.filter(([h]) => h !== m.extra.a), "only the stash that was shown is gone");
  } },
};
export const OPS = OP_ROWS.map((row) => ({ ...row, ...LANDED[row.id], ask: (m) => m.ask(row.list, row.key(m), row.label), fill: row.name ? (m) => m.type(row.name) : undefined }));
// The card of an op, opened by the right press and the row; its name typed when it asks one.
export const asked = async (op, opts = {}) => {
  const m = await mount({ setup: op.setup, ...opts });
  await op.ask(m);
  assert.equal(m.card()?.action, op.id, `the request opens the card of ${op.id}: ${m.words()}`);
  op.fill?.(m);
  return m;
};
// The state of the repo as a test of a refused write expects it: nothing moved.
export const calm = (m, before, mark) => {
  assert.deepEqual(m.writes(mark), [], "no write");
  sameWorld(before, m.world());
};

// The state of the repo after an Apply or a Pop that the look refused (R147(1)): nothing moved. The look may be done before the write, or inside the
// one script that applies (R146): so at most ONE write exec ran, it is that apply script, never a `git` exec (a direct `git stash apply` means the
// look let it through), and every file, the index, the refs and the stash list are as they were.
export const refused = (m, before, mark) => {
  const writes = m.writes(mark);
  assert.ok(writes.length <= 1 && writes.every((w) => base(w.cmd) !== "git" && isApply(w.cmd, w.args)), `no write but the script that looks first: ${JSON.stringify(writes.map((w) => [w.cmd, w.args.slice(0, 1)]))}`);
  sameWorld(before, m.world());
};

// What GitGate asks before a write: the top level of the root (not the re-check's own), then <root>/.git.
export const isRootCheck = (e, dir) => base(e.cmd) === "git" && e.args.includes("--show-toplevel") && !e.args.includes("--absolute-git-dir") && e.args.includes(dir);
export const isGitCheck = (e, dir) => e.args.some((a) => a === `${dir}/.git`);
// A ref made with the name exactly as given (macOS git would precompose an NFD name otherwise).
export const mkRef = (repo, full, sha) => repo.git("-c", "core.precomposeunicode=false", "update-ref", full, sha);
// Said somewhere the person can read: a toast or a drawn text.
export const said = (m, text) => m.k.state.toasts.some((t) => t.title === text) || m.texts().includes(text) || m.texts().some((s) => String(s).includes(text));

// =============================== AC-D4-OP-1: every write, by the same road (shared by the refs file and the stash file) ===============================

export function op1Tests(ops) {
  for (const op of ops) {
    test(`AC-D4-OP-1 [${op.id}] the menu and the request draw the card and write nothing, now or later; the card holds no lock`, async () => {
      const m = await mount({ setup: op.setup });
      const before = m.world(), mark = m.mark();
      await op.ask(m);
      assert.equal(m.card()?.action, op.id);
      assert.ok(m.byId("git-confirm"), "the card is drawn");
      await sleep(250);
      m.draw();
      calm(m, before, mark);
      assert.equal(m.view.lock.busy, null, "a card holds no lock");
      assert.equal(m.outcome(), null);
      assert.ok(m.byId("git-confirm-yes") && m.byId("git-confirm-no"), "a yes and a Cancel");
    });

    test(`AC-D4-OP-1 [${op.id}] yes: exactly its writes, on the root of the card, after the checks of GitGate, no force flag, the effect and nothing else`, async () => {
      const m = await asked(op);
      const before = m.world(), mark = m.mark();
      const writes = await confirmed(m, { mark });
      assert.equal(writes.length, op.writes, JSON.stringify(writes.map((w) => w.args)));
      for (const w of writes) {
        assert.ok(w.args.some((a) => String(a).includes(m.repo.dir)), `the write names the root of the card: ${JSON.stringify(w.args)}`);
        assert.deepEqual(w.args.filter((a) => FORCE.includes(a)), [], "no force flag");
        assert.ok(!w.args.some((a) => ["switch", "checkout", "reset", "--hard", "read-tree"].includes(a)), "no command that moves the files or HEAD");
      }
      const first = writes[0].n;
      const readAt = m.log.slice(mark, first).map((e) => isStatus(e.cmd, e.args)).indexOf(true);
      assert.ok(readAt >= 0, "the repo was read again before the write");
      const checks = m.log.slice(mark, first).slice(readAt + 1);
      assert.ok(checks.some((e) => isRootCheck(e, m.repo.dir)), "the top level of the root was asked for after the re-check and before the write");
      assert.ok(checks.some((e) => isGitCheck(e, m.repo.dir)), "<root>/.git was checked after the re-check and before the write");
      await m.settle(250);
      op.landed(m, before);
      assert.equal(m.outcome().kind, "done");
      assert.equal(m.view.lock.busy, null);
      assert.equal(m.card(), null);
      assert.equal(m.writes(mark).length, op.writes, "nothing else was written later");
    });

    test(`AC-D4-OP-1 [${op.id}] two quick yeses (same tick, a later one, a double click, the module's own confirm) run one write`, async () => {
      const m = await asked(op);
      const mark = m.mark(), button = m.yes();
      during(m.cx, (c) => { button.onClick({ click_count: 1 }, c); button.onClick({ click_count: 1 }, c); m.view.confirm(c); });
      await sleep(40);
      m.click(button);
      assert.ok(await m.until(() => m.outcome()));
      m.click(button);
      during(m.cx, (c) => m.view.confirm(c));
      await sleep(300);
      assert.equal(m.writes(mark).length, op.writes, JSON.stringify(m.writes(mark).map((w) => w.args)));
    });

    test(`AC-D4-OP-1 [${op.id}] the second click of a double click on the yes never confirms`, async () => {
      const m = await asked(op);
      const mark = m.mark(), before = m.world();
      m.click(m.yes(), { click_count: 2 });
      await sleep(200);
      calm(m, before, mark);
      assert.equal(m.card()?.action, op.id);
    });

    test(`AC-D4-OP-1 [${op.id}] Cancel closes the card; a yes kept from before runs nothing, now or later`, async () => {
      const m = await asked(op);
      const kept = m.yes(), mark = m.mark(), before = m.world();
      m.click(m.byId("git-confirm-no"));
      m.draw();
      assert.equal(m.card(), null);
      assert.ok(!m.byId("git-confirm"));
      m.click(kept);
      during(m.cx, (c) => m.view.confirm(c));
      await sleep(250);
      calm(m, before, mark);
    });

    test(`AC-D4-OP-1 [${op.id}] another repo in focus: the card goes, and a yes kept from before runs nothing in either repo`, async () => {
      const m = await asked(op);
      const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
      for (const name of ["merged", "topic", "v1"]) other.git("branch", name);
      const kept = m.yes(), before = m.world(), mark = m.mark(), otherBefore = world(other);
      m.focusOn(other);
      // The yes lands at once, before the new repo has been read: the gate checks the folder in focus now.
      m.click(kept);
      during(m.cx, (c) => m.view.confirm(c));
      assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
      m.click(kept);
      await sleep(250);
      m.draw();
      assert.deepEqual(m.writes(mark), [], "no write in any repo");
      assert.equal(m.card(), null, "the card did not follow the focus");
      assert.ok(!m.byId("git-confirm"));
      sameWorld(otherBefore, world(other));
      m.repoOf = undefined;
      sameWorld(before, m.world());
    });

    test(`AC-D4-OP-1 [${op.id}] the folder in focus leaves git (not a repository): the card is gone and a kept yes writes nothing`, async () => {
      const m = await asked(op);
      const kept = m.yes(), before = m.world();
      const plainDir = scratchDir("sh-kit-plain-");
      m.k.focus.current = { ...m.k.focus.current, cwd: plainDir };
      m.k.world.spaces = [{ id: "s1", active: true, folder: plainDir }];
      assert.ok(await m.until(() => m.view.read?.state === "norepo"));
      const mark = m.mark();
      assert.equal(m.card(), null);
      m.click(kept);
      during(m.cx, (c) => m.view.confirm(c));
      await sleep(200);
      calm(m, before, mark);
    });

    test(`AC-D4-OP-1 [${op.id}] the lock held by Changes at the yes: nothing runs, the card stays with the reason; free again, one yes runs it`, async () => {
      const m = await asked(op);
      m.view.lock.running = { action: "stage", root: m.repo.dir, on: null };
      m.draw();
      const mark = m.mark(), before = m.world();
      const tip = m.yes().calls.find(([n]) => n === "tooltip")?.[1]?.[0];
      assert.match(String(tip), /running/i, "the yes says why it waits");
      m.click(m.yes());
      during(m.cx, (c) => m.view.confirm(c));
      await sleep(150);
      m.draw();
      calm(m, before, mark);
      assert.equal(m.card()?.action, op.id, "the card stays for a later yes");
      m.view.lock.running = null;
      m.draw();
      const writes = await confirmed(m, { mark });
      assert.equal(writes.length, op.writes);
    });

    test(`AC-D4-OP-1 [${op.id}] a Changes re-check that holds the lock (checking): nothing runs until it is free`, async () => {
      const m = await asked(op);
      m.view.lock.checking = { action: "discard", root: m.repo.dir, on: null };
      const mark = m.mark(), before = m.world();
      m.click(m.yes());
      during(m.cx, (c) => m.view.confirm(c));
      await sleep(150);
      calm(m, before, mark);
      m.view.lock.checking = null;
      assert.equal(m.card()?.action, op.id);
    });

    test(`AC-D4-OP-1 [${op.id}] a re-check that never answers: nothing is written, however many times yes is pressed`, async () => {
      const m = await asked(op);
      const stuck = m.never(isStatus, { once: true });
      const mark = m.mark(), before = m.world(), button = m.yes();
      m.click(button);
      assert.ok(await m.until(() => stuck.hits.length === 1), "the re-check started");
      for (let i = 0; i < 2; i++) { m.click(button); await sleep(40); m.draw(); }
      await sleep(200);
      calm(m, before, mark);
    });

    test(`AC-D4-OP-1 [${op.id}] a re-check that fails with 128: the card says the repo changed and nothing runs`, async () => {
      const m = await asked(op);
      m.answer(isStatus, { code: 128, stdout: "", stderr: "fatal: not a git repository\n" }, { once: true });
      const mark = m.mark(), before = m.world();
      m.click(m.yes());
      assert.ok(await m.until(() => said(m, STALE)), m.words());
      await sleep(100);
      calm(m, before, mark);
      assert.equal(m.view.lock.busy, null);
    });

    test(`AC-D4-OP-1 [${op.id}] Cancel while the re-check is still running: nothing runs when it lands`, async () => {
      const m = await asked(op);
      const slow = m.hold(isStatus, { once: true });
      const mark = m.mark(), before = m.world();
      m.click(m.yes());
      assert.ok(await m.until(() => slow.hits.length === 1), "the re-check started");
      m.click(m.byId("git-confirm-no"));
      m.draw();
      assert.equal(m.card(), null);
      slow.release();
      await sleep(300);
      calm(m, before, mark);
    });

    test(`AC-D4-OP-1 [${op.id}] a re-check that answers late and sees the repo moved on: nothing runs when it lands`, async () => {
      const m = await asked(op);
      // Every read of the re-check is slow (the repo is read as it is when they run), so the repo can move before any of them looks.
      const slow = m.hold((cmd, args) => isStatus(cmd, args) || isRefsRead(cmd, args) || isStashList(cmd, args));
      const mark = m.mark();
      m.click(m.yes());
      assert.ok(await m.until(() => slow.hits.length >= 1), "the re-check started");
      assert.ok(m.view.lock.busy, "the lock is held while git is slow");
      // The target of every one of the six moves or goes: a branch, a stash, a commit that a branch now holds.
      if (op.id === "branch-delete") m.repo.git("update-ref", full("merged"), m.extra.c2);
      else if (op.id.startsWith("stash")) m.repo.git("stash", "drop", "stash@{1}");
      else m.repo.put("a.txt", "one\nlate\nthree\n");
      const moved = m.world();
      slow.release();
      await m.afterYes();
      assert.equal(m.view.lock.busy, null);
      if (op.id === "branch-delete" || op.id.startsWith("stash")) {
        assert.deepEqual(m.writes(mark), [], "no write on a target that moved");
        sameWorld(moved, m.world());
      }
    });

    test(`AC-D4-OP-1 [${op.id}] a write that git fails with 128: a failed outcome with git's words, nothing more is run, the lock is free`, async () => {
      const m = await asked(op);
      m.answer((cmd, args) => isWriteExec(cmd, args), { code: 128, stdout: "", stderr: "fatal: cannot lock ref: Unable to create 'x.lock': File exists.\n" }, { once: true });
      const before = m.world(), mark = m.mark();
      m.click(m.yes());
      assert.ok(await m.until(() => m.outcome()));
      assert.equal(m.outcome().kind, "failed");
      assert.match(m.words("git-result"), /cannot lock ref/);
      assert.equal(m.writes(mark).length, 1, "only the write that failed: a Pop does not drop after a failed apply");
      sameWorld(before, m.world());
      assert.equal(m.view.lock.busy, null);
    });

    test(`AC-D4-OP-1 [${op.id}] a write that never answers in time (the exec rejects) is said in words, not as a success; Pop drops nothing`, async () => {
      const m = await asked(op);
      m.reject((cmd, args) => isWriteExec(cmd, args), "timed out", { once: true });
      const before = m.world(), mark = m.mark();
      m.click(m.yes());
      assert.ok(await m.until(() => m.outcome()));
      assert.equal(m.outcome().kind, "no-answer");
      assert.match(m.words("git-result"), /did not answer/i);
      assert.equal(m.writes(mark).length, 1);
      sameWorld(before, m.world());
      assert.equal(m.view.lock.busy, null);
    });

    test(`AC-D4-OP-1 [${op.id}] a write that is slow holds the lock for its root: a second yes, another press and Fetch run nothing; the outcome lands once`, async () => {
      const m = await asked(op);
      const slow = m.hold((cmd, args) => isWriteExec(cmd, args), { once: true });
      const mark = m.mark(), button = m.yes();
      m.click(button);
      assert.ok(await m.until(() => slow.hits.length === 1));
      assert.equal(m.view.lock.running?.root, m.repo.dir, "the lock names the root of the card");
      m.click(button);
      during(m.cx, (c) => m.view.confirm(c));
      m.draw();
      m.click(m.byId("git-pill-fetch"));
      m.draw();
      await sleep(150);
      assert.equal(m.writes(mark).length, 1, "one write, still waiting");
      assert.equal(m.card(), null);
      slow.release();
      assert.ok(await m.until(() => m.outcome()));
      await sleep(150);
      assert.equal(m.writes(mark).length, op.writes);
      assert.equal(m.outcome().kind, "done");
    });

    test(`AC-D4-OP-1 [${op.id}] a write that never answers keeps the lock; nothing else is written meanwhile`, async () => {
      const m = await asked(op);
      const stuck = m.never((cmd, args) => isWriteExec(cmd, args), { once: true });
      const mark = m.mark(), button = m.yes();
      m.click(button);
      assert.ok(await m.until(() => stuck.hits.length === 1), "the write started");
      m.click(button);
      during(m.cx, (c) => m.view.confirm(c));
      await sleep(150);
      assert.equal(m.writes(mark).length, 1);
      assert.ok(m.view.lock.running, "the write is still in flight: the lock is held");
      m.view.lock.running = null;
    });

    test(`AC-D4-OP-1 [${op.id}] a poll between the press and the yes leaves the card; its yes works once`, async () => {
      const m = await asked(op);
      const card = m.card(), before = m.world();
      await m.view.refresh(m.cx);
      await m.view.refresh(m.cx);
      m.draw();
      assert.equal(m.card(), card, "the same card");
      assert.ok(m.byId("git-confirm"));
      const mark = m.mark();
      const writes = await confirmed(m, { mark });
      assert.equal(writes.length, op.writes);
      await m.settle(200);
      op.landed(m, before);
    });

    test(`AC-D4-OP-1 [${op.id}] a poll between the right press and the pick of the row changes nothing the person saw`, async () => {
      const m = await mount({ setup: op.setup });
      const before = m.world(), mark = m.mark();
      // The menu is drawn; polls land; then the row is picked.
      m.secondary(op.list, op.key(m));
      const menu = m.menu();
      await m.view.refresh(m.cx);
      await m.view.refresh(m.cx);
      const request = m.pressRow(op.label, menu);
      assert.ok(request);
      await m.settle();
      assert.equal(m.card()?.action, op.id);
      assert.deepEqual(m.writes(mark), []);
      sameWorld(before, m.world());
    });

    test(`AC-D4-OP-1 [${op.id}] focus in a folder of the repo: the write carries the root of the card, never the folder`, async () => {
      const m = await mount({ setup: (repo, ex) => {
        op.setup(repo, ex);
        repo.put("sub/s.txt", "x\n");
        repo.git("add", "sub/s.txt");
        repo.git("commit", "-q", "-m", "a folder");
      } });
      const sub = `${m.repo.dir}/sub`;
      m.k.focus.current = { ...m.k.focus.current, cwd: sub };
      assert.ok(await m.until(() => m.view.cwd === sub && m.view.read?.state === "ready" && m.view.refs.stashes !== null));
      await sleep(150);
      await op.ask(m);
      op.fill?.(m);
      const mark = m.mark();
      const writes = await confirmed(m, { mark });
      assert.equal(writes.length, op.writes);
      for (const w of writes) {
        assert.ok(w.args.some((a) => String(a).includes(m.repo.dir)));
        assert.ok(!w.args.some((a) => a === sub || String(a).startsWith(`${sub}/`)), `the folder in focus is not the root: ${JSON.stringify(w.args)}`);
      }
      assert.equal(m.outcome().kind, "done");
    });

    test(`AC-D4-OP-1 [${op.id}] two copies of the mod: one card, one write`, async () => {
      const m = await mount({ setup: op.setup });
      const v2 = await m.second();
      v2.draw();
      await sleep(60);
      await op.ask(m);
      for (let i = 0; i < 3; i++) { v2.draw(); m.draw(); await sleep(60); }
      assert.equal(m.card()?.action, op.id, "the copy that opened the menu has the card");
      assert.equal(v2.view.gate.card, null, "the other copy has none");
      op.fill?.(m);
      const mark = m.mark();
      m.click(m.yes());
      assert.ok(await m.until(() => m.outcome()));
      for (let i = 0; i < 3; i++) { v2.draw(); await sleep(40); }
      assert.equal(m.writes(mark).length, op.writes);
      assert.equal(v2.view.gate.card, null);
    });

    // R147: the look of Apply and Pop comes after the re-check, right before the write: a path taken between the two is still seen.
    if (op.id === "stash-apply" || op.id === "stash-pop") {
      test(`AC-D4-OP-5 [${op.id}] a file that appears right after the re-check is still seen: the look is right before the write, so nothing is written`, async () => {
        const m = await mount({ setup: rich });
        await m.ask("git-refs-list", "stash@{0}", op.label);
        let before = null;
        m.when(isStatus, async (real) => { const r = await real(); m.repo.put("un.txt", "MINE, put after the re-check\n"); before = m.world(); return r; }, { once: true });
        const mark = m.mark();
        m.click(m.yes());
        assert.ok(await m.until(() => m.outcome()));
        await m.settle(150);
        assert.ok(before, "the file was put right after the re-check read");
        assert.equal(m.outcome().kind, "not-run");
        assert.ok(m.words("git-result").includes("un.txt") && IN_WAY.test(m.words("git-result")), m.words("git-result"));
        assert.equal(m.repo.read("un.txt"), "MINE, put after the re-check\n");
        refused(m, before, mark);
      });
    }
  }
}
