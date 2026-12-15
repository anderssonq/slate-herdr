// Wave D5 test kit (Replace): real files in scratch folders, a fake host that behaves as R150 says, real ripgrep, and a
// generator of random files with a plain reference (built from pieces, never from the product code).
// The tests were written from .spec/tasks.md "D5 -- Replace (criteria)" (R150, R151, AC-D5-*) before any product code.
//
// ==================== SHAPES FIXED HERE (the spec names none; the tests assert effects through them) ====================
// mods/sh-replace/replace-model.js (pure, no host import):
//   replaceArgs({ query, to, case, word, regex, folder }) -> string[]   argv for exec("rg", argv, { cwd: root, timeout }). One safe run: --json,
//        --no-config, the query and the replacement each ONE argv item that can never be read as an option, `$` doubled in `to` when regex is off,
//        no per-file match limit; the toggles and the folder as Search does (case: -s / -i, word, -F unless regex, folder is a clean relative path).
//   parseReplace(stdout) -> { matches, odd, more }
//        Match = { path (relative to the root, no "./"), line (1-based; only "\n" ends a line), text (the line as rg prints it minus ONE
//        trailing "\n": a trailing "\r" stays, nothing is cut, a BOM of line 1 is never in it), start, end (UTF-16 offsets into text, start < end),
//        to (the replacement text as rg works it out) }.
//        Empty matches are ignored. Matches of a file rg calls binary (end event binary_offset not null) and of a line rg gives as bytes (Latin-1)
//        are NOT in `matches`; their files are in odd = [{ path, kind: "binary" | "bytes" }] (once each, first seen first).
//        `more` is true when the output was cut (8388608 characters: the last torn line is dropped) or there were more than 5000 matches
//        (`matches` keeps the first 5000).
//   applyEdits(text, edits) -> { ok: true, text } | { ok: false, reason: "Changed since the search." }
//        `text` is the file as readTextFile gives it (a BOM stays as U+FEFF at index 0: the edits of line 1 are as rg gives them, with no BOM in
//        `text` and offsets that do not count it). `edits` are Match objects of ONE file, in any order. Every edit must still be exactly there: the
//        line number `line` holds `text` (same line text, same place) and start/end are inside it; else, or when two edits overlap or are equal,
//        ok is false and nothing is built. Only the edits change; every other character stays.
//   reviewTree(parsed, blocked = {}) -> { files, apart, more }
//        files = [{ path, matches: [{ ...match, checked: true }] }] (in the order of parsed.matches); apart = [{ path, reason, count }] for every
//        path in blocked ({ [path]: reason }) or parsed.odd (reasons "binary" / "not UTF-8 text"), first those of blocked. All checks are on.
//   toggleMatch(tree, path, line, start), toggleFile(tree, path) (all on -> all off, else all on), selectAll(tree), selectNone(tree) -> a NEW tree;
//        only checks change. fileState(file) -> "all" | "some" | "none". tally(tree) -> { matches, files } of the CHECKED ones.
//        headline(tree) -> "N matches in M files" of everything listed in `files` (singular: "1 match in 1 file").
//        checkedPlan(root, tree) -> { root, files: [{ path, matches }] } with the checked matches only (a file with none is left out).
// mods/sh-replace/replace-run.js (pure: every host call goes through io):
//   io = { exec, readTextFile, writeTextFile, unsaved?: () => ({ path: absolute } | null), stop?: () => boolean }
//   replaceFiles(io, plan) -> Promise<{ written: [{ path, count }], skipped: [{ path, reason }], stopped, record }>
//        plan = { root (absolute, real), files: [{ path (relative), matches }] }. Each file is in exactly one of written / skipped (also after a
//        stop: reason /stopped/i). Reasons: "Changed since the search." and the REV-2 words (has unsaved edits in Files, read-only, has another name
//        (hard link), larger than 1 MB, not UTF-8 text, binary, a link that leads out of the folder). record = { root, files: [{ path, before, after }] }
//        of the files really written, or null when it holds more than 24,000,000 characters (no way back); null too when nothing was written.
//   undoLast(io, record) -> Promise<{ restored: [{ path }], skipped: [{ path, reason }] }>
// The dialog (mods/sh-replace/main.js, opened with props { replace: {...}, overlay: <id> } or { undo: true, overlay: <id> }) draws these ids:
//   replace-dialog (card: track_focus + on_key_down, keys "up", "down", "space", "escape"), replace-all, replace-none, replace-run ("Replace N
//   matches"; disabled with N = 0), replace-cancel, replace-stop (while it writes), replace-undo ("Undo", in the outcome), replace-close,
//   check-file:<path> and check-match:<path>:<line>:<start> (a press toggles; checked = the subtree holds an svg ending "check.svg"),
//   apart:<path> (a file listed apart: opacity call, its reason in words, no check). Words: headline(tree); "Replaced N matches in M files."
//   in the outcome; "Only the first 5000 matches are here."; "The matches will be deleted."; the Undo warning matches /no undo/i.
//   A match row shows String(line), the old text in ONE node with a line_through call, and the new text in ONE other node (none when it is "").
// mods/sh-search/main.js draws: replace-toggle (the "Replace" button), a second input (the Replace field, room.fields[1]), replace-review ("Review…",
//   disabled = reason in its tooltip), replace-undo-last ("Undo last replace…", opens the dialog with props { undo: true }); menu rows
//   replace-match ("Replace this match…", hit menu) and replace-file ("Replace in this file…", group menu). Pressing them posts the usual menu
//   request; the main copy opens the dialog with only: { path, line, start } (start = UTF-16 offset of the match in the WHOLE line) or { path }.
// sh-files writes shared("slate-herdr.files.unsaved") = { path: absolute } | null (null at its start, written only on a change).
// R153 additions (pre-lock review): a plan file is { path, matches, stamp } where stamp is the output of `stat -f "%d %i %z %Fm" <file>` noted right
//   after the search (planOf / stamped do it); a missing or different stamp skips the file with "Changed since the search.". reviewTree(parsed, blocked,
//   stamps = {}) keeps them (file.stamp) and checkedPlan carries them. replaceArgs returns null for a folder that is not a clean relative path ("" and
//   undefined mean the root). parseReplace also returns needsNewer (a match with no replacement key) and more is true when the summary record is missing;
//   a replacement given as bytes makes its file odd (kind "bytes"). io.keep(entry) is called with { root, path, before, after } after EACH file written
//   (also one whose write threw but whose new text is there when it is read again); undoLast also returns record (the files it skipped, or null).
//   Reasons: "is a link" (a link anywhere below the root, even inside it), "not writable", "has access rules", "inside a .git folder".
// ========================================================================================================================

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, lstatSync, realpathSync, renameSync, chmodSync, linkSync, symlinkSync, rmSync, statSync,
  existsSync, readlinkSync, unlinkSync, utimesSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, isAbsolute, sep } from "node:path";
import { searchKit, rgJson, MISSING, TIMED_OUT, place } from "./search-kit.js";
import { during } from "./live-cx.js";
import { el } from "./b2-kit.js";

const run = promisify(execFile);
export const repo = new URL("../../", import.meta.url);
export const MIB = 1048576;
export const EXEC_CAP = 8388608;
export const UNSAVED_KEY = "slate-herdr.files.unsaved";
export const BASE = realpathSync(tmpdir());
export const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export const load = async (rel) => {
  try { return await import(new URL(rel, repo)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
};
export const model = () => load("mods/sh-replace/replace-model.js");
export const runner = () => load("mods/sh-replace/replace-run.js");

// ---------------------------------------------------------------- scratch folders and the world ----------------------------------------------------------------

const temps = [];
const undoers = [];
// A file the tests lock or give an access rule: undone in the cleanup, so the scratch folder can be removed.
export function lockFile(path) { execFileSync("/usr/bin/chflags", ["uchg", path]); undoers.push(() => execFileSync("/usr/bin/chflags", ["nouchg", path])); }
export function aclFile(path, rule) { execFileSync("/bin/chmod", ["+a", rule, path]); undoers.push(() => execFileSync("/bin/chmod", ["-N", path])); }
export const stampOf = (abs) => execFileSync("/usr/bin/stat", ["-f", "%d %i %z %Fm", abs], { encoding: "utf8" }).trim();
// The plan files of a root with the stamps of the files as they are NOW (right after the search).
export const stamped = (root, files) => files.map((f) => { try { return { ...f, stamp: stampOf(join(root, f.path)) }; } catch { return f; } });
export function scratch(label = "d5") {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `slate-herdr-${label}-`)));
  temps.push(dir);
  return dir;
}
export const cleanScratch = () => { for (const u of undoers.splice(0).reverse()) { try { u(); } catch { /* gone */ } } for (const d of temps.splice(0)) { try { chmodTree(d); rmSync(d, { recursive: true, force: true }); } catch { /* gone */ } } };
function chmodTree(dir) {
  try { chmodSync(dir, 0o755); } catch { return; }
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    try { if (lstatSync(p).isDirectory()) chmodTree(p); } catch { /* skip */ }
  }
}

// put(dir, "a/b.txt", text | Buffer, mode?) creates the folders; hard(dir, from, to) and link(dir, target, rel) make the other names.
export function put(dir, rel, data, mode = 0o644) {
  const abs = join(dir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, data);
  chmodSync(abs, mode);
  return abs;
}
export const hard = (dir, from, to) => { mkdirSync(dirname(join(dir, to)), { recursive: true }); linkSync(join(dir, from), join(dir, to)); };
export const link = (dir, target, rel) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); symlinkSync(target, join(dir, rel)); };
export const readBytes = (dir, rel) => readFileSync(join(dir, rel));
export const readText = (dir, rel) => readFileSync(join(dir, rel), "utf8");

// The whole state of a folder: every entry (folders too) with kind, mode, link count and bytes (hex) or link target. Equal worlds = nothing changed.
export function world(dir, base = dir, out = {}) {
  let names;
  try { names = readdirSync(dir).sort(); } catch { return out; }
  for (const name of names) {
    const p = join(dir, name), rel = p.slice(base.length + 1);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) out[rel] = { kind: "link", target: readlinkSync(p) };
    else if (st.isDirectory()) { out[rel] = { kind: "dir", mode: st.mode & 0o7777 }; world(p, base, out); }
    else out[rel] = { kind: "file", mode: st.mode & 0o7777, nlink: st.nlink, hex: readFileSync(p).toString("hex") };
  }
  return out;
}
// world plus the inode and the time of change of every file: a file that was not written must be the same in all of it.
export function worldStrict(dir, base = dir, out = {}) {
  world(dir, base, out);
  for (const rel of Object.keys(out)) { if (out[rel].kind === "file") { const st = lstatSync(join(base, rel)); out[rel] = { ...out[rel], ino: st.ino, mtime: st.mtimeNs ?? st.mtimeMs, flags: st.flags }; } }
  return out;
}
export const without = (w, paths) => Object.fromEntries(Object.entries(w).filter(([k]) => !paths.includes(k)));
export const hexOf = (text) => Buffer.from(text, "utf8").toString("hex");
export const inoOf = (dir, rel) => statSync(join(dir, rel)).ino;

// ---------------------------------------------------------------- the fake Herdr host (R150) ----------------------------------------------------------------

const insideBase = (p) => p === BASE || p.startsWith(BASE + sep);

// exec: real programs (cwd, 8 MiB cut without a word, nonzero exit resolves); `missing` programs reject as Herdr does; `fail` answers a nonzero exit;
// `slow` programs reject with Herdr's timeout text. readTextFile: null for a missing file, refuses > 1 MiB and non-UTF-8, KEEPS a BOM.
// writeTextFile as R150: overwrites a 444 file, cuts a hard link (the other name keeps the old text), follows a symlink, keeps the mode, keeps CRLF,
// BOM and NUL, refuses when the file is not `expected`, refuses text over 1 MiB and a folder with no write permission; it is atomic (never half).
// An `expected` of undefined skips the compare (so a call that forgets it is seen by `calls.writes`). It never writes outside the temp folder.
export function fileHost({ missing = [], fail = {}, slow = [], unsaved = null, breakLooks = null } = {}) {
  const calls = { execs: [], reads: [], writes: [] };
  // afterExec(program, args, out) may change the answer (a rg without `replacement`, no summary record) or the disk; landThenThrow(path): the write is
  // done and then fails ("took longer than 30 s"); breakLooks: "reject" | "code" makes every program but rg fail (the looks at a file fail).
  const hooks = { afterRead: null, failWrite: null, holds: [], neverOn: null, onWrite: null, afterExec: null, landThenThrow: null };
  const host = { calls, hooks, io: null, missing, fail, slow, breakLooks, pending: 0 };
  let tmpn = 0;

  host.exec = async (program, args = [], opts = {}) => {
    host.pending++;
    try {
      const out = await rawExec(program, args, opts);
      return host.hooks.afterExec?.(program, args, out, opts) ?? out;
    } finally { host.pending--; }
  };
  const rawExec = async (program, args = [], opts = {}) => {
    calls.execs.push({ program, args, opts });
    if (host.breakLooks && program !== "rg") {
      if (host.breakLooks === "reject") throw new Error(MISSING(program));
      return { code: 1, stdout: "", stderr: "this look fails" };
    }
    if (host.missing.includes(program)) throw new Error(MISSING(program));
    if (host.slow.includes(program)) throw new Error(TIMED_OUT(program, opts.timeout ?? 30000));
    if (host.fail[program]) return { code: host.fail[program].code ?? 2, stdout: host.fail[program].stdout ?? "", stderr: host.fail[program].stderr ?? "" };
    try {
      const r = await run(program, args, { cwd: opts.cwd, maxBuffer: 64 * MIB, encoding: "utf8" });
      return { code: 0, stdout: r.stdout.length > EXEC_CAP ? r.stdout.slice(0, EXEC_CAP) : r.stdout, stderr: r.stderr };
    } catch (e) {
      if (typeof e.code !== "number") throw new Error(MISSING(program));
      return { code: e.code, stdout: String(e.stdout ?? "").slice(0, EXEC_CAP), stderr: String(e.stderr ?? "") };
    }
  };

  const readRaw = (path) => {
    if (!existsSync(path)) return null;
    if (statSync(path).size > MIB) throw new Error("Text file exceeds 1 MiB");
    try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path)); } catch { throw new Error("stream did not contain valid UTF-8"); }
  };
  host.readTextFile = async (path) => {
    calls.reads.push(path);
    const out = readRaw(path);
    host.hooks.afterRead?.(path, out);
    return out;
  };

  const doWrite = async (path, text, expected) => {
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!insideBase(real) || !insideBase(dirname(real))) throw new Error(`fake host: refuses to write outside the temp folder: ${path}`);
    if (!existsSync(real)) {
      if (expected !== null) throw new Error("The file changed outside Herdr: it is gone");
      writeFileSync(real, text);
      return;
    }
    let current;
    try { current = readRaw(real); } catch { current = Symbol("unreadable"); }
    if (expected !== undefined && current !== expected) throw new Error("The file changed outside Herdr since it was read");
    if (Buffer.byteLength(text, "utf8") > MIB) throw new Error("Text file exceeds 1 MiB");
    const mode = lstatSync(real).mode & 0o7777;
    const tmp = join(dirname(real), `.herdr-tmp-${process.pid}-${tmpn++}`);
    try { writeFileSync(tmp, text, { mode }); } catch (e) { throw new Error(e.code === "EACCES" ? "Permission denied (os error 13)" : String(e.message)); }
    chmodSync(tmp, mode);
    renameSync(tmp, real);
  };

  host.writeTextFile = async (path, text, expected) => {
    host.pending++;
    try { await writeBody(path, text, expected); } finally { host.pending--; }
  };
  const writeBody = async (path, text, expected) => {
    const call = { path, text, expected, done: false };
    calls.writes.push(call);
    if (typeof path !== "string" || !isAbsolute(path)) throw new Error(`fake host: not an absolute path: ${path}`);
    host.hooks.onWrite?.(call);
    if (host.hooks.failWrite?.(path)) throw new Error("fake host: this write fails");
    if (host.hooks.neverOn?.(path)) { await new Promise(() => {}); }
    const hold = host.hooks.holds.find((h) => h.test(path) && !h.used);
    if (hold) {
      hold.used = true;
      hold.arrive();
      const verdict = await hold.gate;
      if (verdict?.fail) throw new Error(verdict.fail);
    }
    await doWrite(path, text, expected);
    call.done = true;
    if (host.hooks.landThenThrow?.(path)) throw new Error("`herdr.writeTextFile`: took longer than 30 s and was stopped");
  };

  // The next write to a path that `test` accepts waits: { arrived (a promise), release(), fail(message) }.
  host.hold = (test) => {
    let open, arrive;
    const h = { test, used: false, gate: new Promise((r) => { open = r; }), arrived: new Promise((r) => { arrive = r; }) };
    h.arrive = arrive;
    h.release = () => open({});
    h.fail = (message) => open({ fail: message });
    host.hooks.holds.push(h);
    return h;
  };
  host.io = { exec: host.exec, readTextFile: host.readTextFile, writeTextFile: host.writeTextFile, unsaved: () => (typeof unsaved === "function" ? unsaved() : unsaved) };
  host.written = () => calls.writes.filter((w) => w.done).map((w) => w.path);
  return host;
}

// A host call that writes or runs a shell: never allowed, whatever the product runs for its looks.
const READ_PROGRAMS = new Set(["rg", "wc", "stat", "realpath", "readlink", "ls", "test", "[", "cat", "file", "head", "tail", "grep", "dirname", "basename", "pwd", "id", "whoami", "xattr", "mdls", "du"]);
const READ_GIT = new Set(["grep", "log", "show", "rev-parse", "status", "diff", "ls-files", "cat-file"]);
// Only the READ programs are allowed (as d4c-kit does); every other program, by its bare name or its path, counts as a write.
export function isWriteExec(program, args = []) {
  const name = String(program).split("/").pop();
  if (name === "git") { const sub = args.find((a, i) => !a.startsWith("-") && args[i - 1] !== "-C" && args[i - 1] !== "-c"); return !READ_GIT.has(sub); }
  if (name === "xattr") return !(args[0] === "-l" || args[0] === "-p" || args[0] === "-lx");
  if (name === "find") return args.some((a) => /^-(?:exec|execdir|delete|ok|fprint|fprintf|fls)$/.test(a));
  return !READ_PROGRAMS.has(name);
}
export const writeExecs = (host) => host.calls.execs.filter((c) => isWriteExec(c.program, c.args));

// ---------------------------------------------------------------- real ripgrep through the product ----------------------------------------------------------------

export const ALL_OFF = { case: true, word: false, regex: false, folder: "" };
export async function rgFind(host, root, request) {
  const { replaceArgs, parseReplace } = await model();
  const out = await host.exec("rg", replaceArgs({ ...ALL_OFF, ...request }), { cwd: root, timeout: 10000 });
  return { out, parsed: parseReplace(out.stdout), args: replaceArgs({ ...ALL_OFF, ...request }) };
}
// The plan of a parsed search: every match, or the ones `pick(match) -> boolean` keeps.
export function planOf(root, parsed, pick = () => true) {
  const by = new Map();
  for (const m of parsed.matches.filter(pick)) by.set(m.path, [...(by.get(m.path) ?? []), m]);
  return { root, files: stamped(root, [...by].map(([path, matches]) => ({ path, matches }))).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) };
}

// ---------------------------------------------------------------- random files with a plain reference ----------------------------------------------------------------

export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const POOL = ["a", "b", "c", "x", "y", " ", "_", "-", "\t", "É", "é", "Ω", "😀", "́", "ſ", "\r", "$", "1"];
export const PLAIN_TO = ["bar", "", "$1", "a$$b", "$", "${x}", "foo", "'\"`", "-x", "\\n", "é😀", "foofoo"];

// A file built from pieces. mode "plain": query `foo` (case sensitive, fixed string), every match becomes `to`. mode "regex": query `f(o+)`,
// `to` is "[$1|$$]", so a match "foo" becomes "[oo|$]". -> { text, edits: [Match-like with `old`], expect(pickedIndexes) -> text, matchCount }
export function genFile(rand, { mode = "plain", to = "bar" } = {}) {
  const bom = rand() < 0.15 ? "﻿" : "";
  const lines = [];
  const n = 1 + Math.floor(rand() * 5);
  for (let i = 0; i < n; i++) {
    const parts = [];
    const count = Math.floor(rand() * 3);
    let filler = () => Array.from({ length: Math.floor(rand() * 5) }, () => POOL[Math.floor(rand() * POOL.length)]).join("");
    for (let m = 0; m < count; m++) {
      if (!(m > 0 && rand() < 0.3)) parts.push({ plain: filler() });
      const os = 1 + Math.floor(rand() * 3);
      parts.push(mode === "plain" ? { match: "foo", to } : { match: `f${"o".repeat(os)}`, to: `[${"o".repeat(os)}|$]` });
    }
    parts.push({ plain: filler() });
    const last = i === n - 1;
    const eol = last && rand() < 0.3 ? "" : rand() < 0.35 ? "\r\n" : "\n";
    lines.push({ parts, eol });
  }
  let text = bom, matchCount = 0;
  const edits = [];
  lines.forEach((line, li) => {
    let col = 0, body = "";
    for (const p of line.parts) {
      if (p.plain !== undefined) { body += p.plain; col += p.plain.length; continue; }
      edits.push({ line: li + 1, start: col, end: col + p.match.length, old: p.match, to: p.to, index: matchCount++ });
      body += p.match;
      col += p.match.length;
    }
    // The text rg prints: the line minus the "\n"; a "\r" of a CRLF stays.
    const shown = line.eol === "\r\n" ? `${body}\r` : body;
    for (const e of edits.filter((x) => x.line === li + 1)) e.text = shown;
    text += body + line.eol;
  });
  const expect = (picked) => {
    let out = bom;
    let k = 0;
    for (const line of lines) {
      for (const p of line.parts) {
        if (p.plain !== undefined) out += p.plain;
        else out += picked.has(k++) ? p.to : p.match;
      }
      out += line.eol;
    }
    return out;
  };
  return { text, edits, expect, matchCount };
}

// ---------------------------------------------------------------- the card and the dialog, mounted over real files ----------------------------------------------------------------

const MODULES = ["files", "search", "changes", "git", "vault"];
export const layoutOf = () => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [{ id: "side-body", type: "stack", active: "search", children: MODULES.map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

// The kit of Search with the file host in place of the fakes of search-kit.js: exec, readTextFile and writeTextFile are the host's.
export async function liveKit({ root, host }) {
  const k = await searchKit();
  k.state.layout = layoutOf();
  place(k, { cwd: root });
  k.state.shared["slate-herdr.search"] = { v: 1, case: true, word: false, regex: false, scopes: ["files"] };
  k.fileHost = host;
  k.state.exec = host.exec;
  k.state.readTextFile = host.readTextFile;
  k.state.writeTextFile = host.writeTextFile;
  k.host.install("rg", () => { throw new Error("search-kit's fake rg must not run: the real one is used"); });
  return k;
}

export function stubTask(k, errors) {
  const cx = k.cx();
  cx.active = 0;
  cx.spawn = (task) => { k.counts.spawns++; cx.active++; return Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); }).finally(() => { cx.active--; }); };
  return cx;
}

// Common helpers of a mounted module (the card or the dialog).
function helpers(k, view, cx, errors, extra = {}) {
  const m = { k, view, cx, errors, tree: null, ...extra };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.need = (id) => { const n = m.node(id); if (!n) throw new Error(`"${id}" is not drawn; ids: ${JSON.stringify(m.ids())}`); return n; };
  m.ids = () => k.walk(m.tree).map((n) => n.nodeId).filter(Boolean);
  m.words = () => k.texts(m.tree);
  m.said = (re) => m.words().some((w) => (re instanceof RegExp ? re.test(w) : w === re));
  // Waits until nothing is running: no host call and no started task (except `tasks` that stay for good, like a command loop or a hung write),
  // for three turns in a row. No fixed time: a slow machine only takes longer.
  m.idle = async ({ tasks = m.base ?? 0, pending = 0 } = {}) => {
    const end = Date.now() + 60000;
    for (let calm = 0; calm < 3;) {
      await new Promise((resolve) => { setImmediate(resolve); });
      const host = k.fileHost;
      calm = cx.active <= tasks && (host?.pending ?? 0) <= pending ? calm + 1 : 0;
      if (Date.now() > end) throw new Error(`never idle: ${cx.active} tasks, ${host?.pending} host calls`);
    }
    m.draw();
  };
  m.settle = async (done, ms = 20000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await wait(15);
    }
  };
  m.quiet = (_turns, opts) => m.idle(opts);
  m.press = (id, event = { click_count: 1 }) => { const n = m.need(id); const r = during(cx, (c) => k.press(n, event, c)); m.draw(); return r; };
  m.pressNode = (n, event = { click_count: 1 }) => { const r = during(cx, (c) => k.press(n, event, c)); m.draw(); return r; };
  // The same key n times with one draw at the end (a list of 5,000 rows is not drawn 5,000 times).
  m.keys = (keystroke, n) => { const card = k.walk(m.tree).find((x) => k.callsOf(x, "on_key_down").length); const [h] = k.callsOf(card, "on_key_down")[0]; for (let i = 0; i < n; i++) during(cx, (c) => h({ keystroke, key: keystroke }, c)); m.draw(); };
  m.key = (keystroke) => { const card = k.walk(m.tree).find((n) => k.callsOf(n, "on_key_down").length); const [h] = k.callsOf(card, "on_key_down")[0]; during(cx, (c) => h({ keystroke, key: keystroke }, c)); m.draw(); };
  // The texts of the nodes that carry a call, and the texts of the nodes that do not.
  m.struck = () => k.walk(m.tree).filter((n) => k.callsOf(n, "line_through").length).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
  m.plain = () => k.walk(m.tree).filter((n) => !k.callsOf(n, "line_through").length).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
  m.checked = (id) => { const n = m.need(id); return k.walk(n).some((x) => x.kind === "svg" && String(x.arg).endsWith("check.svg")); };
  m.dim = (id) => k.callsOf(m.need(id), "opacity").some(([o]) => o < 1);
  m.tooltip = (id) => k.callsOf(m.need(id), "tooltip").map((a) => a[0]).join(" | ");
  return m;
}

// The Search card over the real folder. Task errors are kept in m.errors.
export async function mountCard(k, root) {
  const errors = [];
  k.state.props = {};
  const { default: Module } = await import(new URL("mods/sh-search/main.js", repo));
  const view = new Module();
  const cx = stubTask(k, errors);
  during(cx, (c) => view.init?.({}, c));
  const m = helpers(k, view, cx, errors, { root });
  await m.idle({ tasks: 99 });
  m.base = cx.active;
  m.field = () => k.room.fields[0];
  m.replaceField = () => k.room.fields[1];
  m.type = (text) => { m.field().focus(); during(cx, (c) => m.field().type(text, c)); m.draw(); };
  m.typeReplace = (text) => { m.replaceField().focus(); during(cx, (c) => m.replaceField().type(text, c)); m.draw(); };
  m.rows = () => k.walk(m.tree).filter((n) => String(n.nodeId ?? "").startsWith("hit-"));
  m.groups = () => k.walk(m.tree).filter((n) => String(n.nodeId ?? "").startsWith("group-"));
  m.right = (node, event = { position: { x: 40, y: 60 } }) => { during(cx, (c) => k.rightClick(node, event, c)); m.draw(); };
  m.popup = async () => {
    const overlay = k.state.overlays.at(-1);
    if (!overlay) throw new Error("no popup was opened");
    const { MenuPopup } = await import(new URL("lib/menu-view.js", repo));
    const props = { ...overlay.spec.props, overlay: overlay.id };
    const tree = during(cx, (c) => MenuPopup.render(k.t, true, props, c));
    return { overlay, items: props.menu.items, tree, node: (id) => k.walk(tree).find((n) => n.nodeId === id) ?? null };
  };
  m.search = async (text, rows = 1) => { m.type(text); const ok = await m.settle((x) => x.rows().length >= rows); await m.idle(); return ok; };
  m.open = async () => { m.draw(); if (!m.node("replace-review")) m.press("replace-toggle"); m.draw(); };
  m.dialogSpec = () => k.state.overlays.filter((o) => o.spec.mod === "sh-replace").at(-1) ?? null;
  m.draw();
  return m;
}

// The rows of the review may be a virtual list: every row is drawn here, with its list key as its id and the list's on_item_click as its press
// (gpui-kit.d.ts: a row of such a list has no handler of its own). The same stand-in as in the Git kits.
function drawVirtualLists() {
  globalThis.__herdsidianStubs["gpui-base"].v_virtual_list = (id, count, _size, keyOf, rows) => {
    const drawn = rows({ start: 0, end: count }), node = el("virtual", id).children(drawn);
    drawn.forEach((row, i) => { row.id(keyOf(i)); row.on_click((_e, cx) => node.calls.find(([name]) => name === "on_item_click")[1][0](keyOf(i), cx)); });
    return node;
  };
}

// A dialog copy of mods/sh-replace for the props a Search card put in an overlay spec (or any props).
export async function mountDialog(k, { props, overlay = `overlay-d${Math.random().toString(36).slice(2, 6)}` }) {
  const errors = [];
  k.state.props = { ...props, overlay };
  drawVirtualLists();
  const { default: Module } = await import(new URL("mods/sh-replace/main.js", repo));
  const view = new Module();
  const cx = stubTask(k, errors);
  during(cx, (c) => view.init?.({}, c));
  const m = helpers(k, view, cx, errors, { overlay });
  m.close = async () => { await view.close?.(cx); };
  m.closedByIt = () => k.state.closed.includes(overlay);
  m.draw();
  return m;
}
export const requestOf = (root, o = {}) => ({ root, query: "foo", to: "bar", case: true, word: false, regex: false, folder: "", only: null, ...o });
export const dialogFor = (k, root, o = {}, overlay) => mountDialog(k, { props: { replace: requestOf(root, o) }, overlay });
// The dialog a Search card opened (its own openOverlay call).
export const dialogOf = (k, spec) => mountDialog(k, { props: spec.spec.props, overlay: spec.id });

// A scratch folder with files, the file host, the kit of Search over them and a dialog copy opened on `request` (waits for the review).
export async function dialogScene(files, request = {}, hostOpts, { wait: waitReady = true, setup } = {}) {
  const dir = scratch("dialog");
  for (const [rel, spec] of Object.entries(files)) put(dir, rel, spec?.data ?? spec, spec?.mode ?? 0o644);
  const host = fileHost(hostOpts);
  const k = await liveKit({ root: dir, host });
  await setup?.(host, k, dir);
  const d = await dialogFor(k, dir, request);
  if (waitReady && !(await d.settle((m) => m.node("replace-run")))) throw new Error(`the dialog shows no review; drawn: ${JSON.stringify(d.words())}`);
  return { dir, host, k, d, start: world(dir) };
}

// What an old ripgrep (13) prints: no `replacement` key; and an answer that stops before the summary record.
export const stripReplacement = (stdout) => stdout.split("\n").map((l) => { if (!l.includes("replacement")) return l; const e = JSON.parse(l); for (const s of e.data.submatches ?? []) delete s.replacement; return JSON.stringify(e); }).join("\n");
export const stripSummary = (stdout) => stdout.split("\n").filter((l) => !l.includes('"type":"summary"')).join("\n");
export const afterRg = (host, fn) => { host.hooks.afterExec = (program, args, out) => (program === "rg" && !args.includes("--version") ? { ...out, ...fn(out) } : out); };

export const noStale = (...ms) => {
  for (const m of ms) {
    const all = [...m.errors.map((e) => String(e?.message ?? e)), ...m.words()];
    if (all.some((s) => /stale context/i.test(s))) throw new Error(`stale context seen: ${all.filter((s) => /stale context/i.test(s))}`);
    if (m.errors.length) throw new Error(`error in a started task: ${m.errors.map((e) => e?.stack ?? e)}`);
  }
};

export { rgJson, MISSING, TIMED_OUT, place, during, utimesSync, execFileSync, existsSync, unlinkSync, chmodSync, mkdirSync, writeFileSync, renameSync, symlinkSync, linkSync, join, rmSync, dirname, lstatSync };
