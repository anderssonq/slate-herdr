// Files module, what talks to Herdr (plan 3.3): the folder listing, git marks, the file read, New file, Send to agent,
// and the Delete and Rename of the tree menu (AC-B2-FILES-10 to 15).
// Writes: the create-only writeTextFile of createFile (AC-FILES-6), a move that never overwrites and a move to the Trash.
// Paths go as separate arguments, never into a script. Nothing here deletes for good. files-ops-io.js builds on guardItem, guardDir,
// call, moveTo, EXISTS_SCRIPT and identityOf from here.
// Files only reads this Mac (R22): a remote space is refused before any call here.
import { exec, readTextFile, writeTextFile, run, focused, notify } from "herdr";
import { parseListing } from "./files-tree.js";
import { QUIET, UNTRACKED_LIMIT, topArgs } from "./changes.js";
import { sendText } from "./send.js";
import { itemPath, newFileError, parseIgnored, parseMarks, renameError } from "./files-model.js";
import { FOLDER_GONE, MAC_ONLY, OUTSIDE_FOLDER, parseTrashed } from "./files-ops-model.js";
import { isInside } from "./files-path-model.js";

const real = { exec };
const why = (e) => e?.message ?? String(e);
// A move to another volume and a copy of a big folder take a while; this is the most `exec` allows.
export const LONG_TIMEOUT = 600000;

// Entries of "$1" as "<d|f>\0<name>\0" pairs: dotfiles included, .git left out, at most 501 (the caller cuts at 500).
const LIST_SCRIPT = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';

// The entries of the folder `abs`. Throws "Cannot list this folder" when it cannot be read.
export async function listFolder(abs, deps = real) {
  const r = await deps.exec("sh", ["-c", LIST_SCRIPT, "files", abs]);
  if (r.code !== 0) throw new Error("Cannot list this folder");
  return parseListing(r.stdout);
}

const statusArgs = (root, untracked) => [...QUIET, "-C", root, "status", "--porcelain=v1", "-z", "--no-renames", `--untracked-files=${untracked}`, "--ignored=matching"];
// The repos that had too many untracked files: they are read with "normal" from then on (one call per poll).
const collapsed = new Set();

// { repo, marks, ignored } of the repo around `cwd`: marks = { "<abs path>": "M" | "U" }, ignored = the abs paths git ignores (a folder
// is one entry). One status call gives both. A huge count of untracked files is read again with "normal", so a new folder is one row
// (as Changes does). Not a repo, or a git failure: { repo: false, marks: {}, ignored: [] }.
export async function readStatus(cwd) {
  const none = { repo: false, marks: {}, ignored: [] };
  try {
    const top = await exec("git", topArgs(cwd));
    if (top.code !== 0 || !top.stdout.trim()) return none;
    const root = top.stdout.trim();
    let status = await exec("git", statusArgs(root, collapsed.has(root) ? "normal" : "all"));
    if (!collapsed.has(root) && status.code === 0 && status.stdout.split("\0").filter((e) => e.startsWith("??")).length > UNTRACKED_LIMIT) {
      collapsed.add(root);
      status = await exec("git", statusArgs(root, "normal"));
    }
    if (status.code !== 0) return none;
    return { repo: true, marks: parseMarks(root, status.stdout), ignored: parseIgnored(root, status.stdout).list };
  } catch {
    return none;
  }
}

export async function readMarks(cwd) {
  return (await readStatus(cwd)).marks;
}

// The UTF-8 length of a text.
function byteLength(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

// readTextFile stops at 1 MiB of bytes: a text of that many bytes means the file may be bigger, so its size is asked of the system.
const READ_CAP = 1_048_576;

async function statSize(abs) {
  try {
    const r = await exec("sh", ["-c", 'wc -c < "$1"', "files", abs]);
    const size = Number(r.stdout.trim());
    return r.code === 0 && Number.isFinite(size) && size > 0 ? size : null;
  } catch {
    return null;
  }
}

// { text, size } of a file; text is null when the file is gone. The size is the byte length of the text read, or the real
// size from the system when the text reached the read cap.
export async function readFile(abs) {
  const text = await readTextFile(abs);
  if (text === null || text === undefined) return { text: null, size: 0 };
  const read = byteLength(text);
  return { text, size: read >= READ_CAP ? (await statSize(abs)) ?? read : read };
}

// New file: one empty file, asked as "must not exist yet" (expected null). Never overwrites, never throws.
// With `root` the folder `dir` must be inside the real root (also through links) and be there: a menu action gives the root.
export async function createFile({ root, dir, name, siblings = [], deps = real }) {
  const reason = newFileError(name, siblings);
  if (reason) return { ok: false, reason };
  if (root !== undefined) {
    const guard = await guardDir({ root, dir, deps });
    if (!guard.ok) return { ok: false, reason: guard.reason };
  }
  const path = `${dir}/${name}`;
  try {
    await writeTextFile(path, "", null);
    return { ok: true, path };
  } catch (e) {
    return { ok: false, reason: /stale|changed|exist/i.test(String(e?.message ?? e)) ? `${name} already exists` : `Cannot create ${name}` };
  }
}

// A failed or throwing call is a non-zero code, so every caller has one failure path. `opts` is the exec options (a timeout).
export async function call(deps, cmd, args, opts) {
  try {
    const r = await (opts ? deps.exec(cmd, args, opts) : deps.exec(cmd, args));
    return { code: r.code, stdout: typeof r.stdout === "string" ? r.stdout : "", stderr: typeof r.stderr === "string" ? r.stderr : "" };
  } catch (e) {
    return { code: -1, stdout: "", stderr: why(e) };
  }
}

// The real folders of the root and of the item's parent (links resolved), and whether the item is there. The item itself is not
// resolved: a link is moved or trashed as a link. Exit 3: the root cannot be read; 4: the parent is gone; 5: the item is gone.
const GUARD_SCRIPT = [
  'r=$(cd -P "$1" 2>/dev/null && pwd -P) || exit 3',
  'p=$(cd -P "$2" 2>/dev/null && pwd -P) || exit 4',
  '{ [ -e "$3" ] || [ -L "$3" ]; } || exit 5',
  'printf "%s\\0%s\\0" "$r" "$p"',
].join("\n");
export const EXISTS_SCRIPT = '[ -e "$1" ] || [ -L "$1" ]';
const GUARD_REASONS = { 3: "The folder shown cannot be read", 4: "The item no longer exists", 5: "The item no longer exists" };

const insideReal = (real, realRoot) => typeof real === "string" && isInside(real, realRoot);

// Whether `abs` is an item below `root`, before any change: a clean absolute path (no "." or ".."), below the root, whose parent folder
// is inside the real root even through links, and that exists. The item itself is not resolved.
// -> { ok: true, path, parent, name, realParent, realRoot } | { ok: false, reason }
export async function guardItem({ root, abs, deps }) {
  const item = itemPath({ root, abs });
  if (!item.ok) return item;
  const r = await call(deps, "sh", ["-c", GUARD_SCRIPT, "files-guard", root, item.parent, item.path]);
  if (r.code !== 0) return { ok: false, reason: GUARD_REASONS[r.code] ?? (r.stderr.trim() || "Cannot check the item") };
  const [realRoot, realParent] = r.stdout.split("\0");
  return insideReal(realParent, realRoot) ? { ...item, realParent, realRoot } : { ok: false, reason: "That item is outside the folder shown" };
}

// The real folders of the root and of `$2` (links resolved). Exit 3: the root cannot be read; 4: the folder is gone.
const DIR_SCRIPT = [
  'r=$(cd -P "$1" 2>/dev/null && pwd -P) || exit 3',
  'd=$(cd -P "$2" 2>/dev/null && pwd -P) || exit 4',
  'printf "%s\\0%s\\0" "$r" "$d"',
].join("\n");

// Whether `dir` is a folder inside the real root, before any change: a clean absolute path, there, and inside the root even through
// links. -> { ok: true, path, real, realRoot } | { ok: false, reason }; `real` is the folder with links resolved.
export async function guardDir({ root, dir, deps }) {
  const clean = typeof dir === "string" && typeof root === "string" && dir.startsWith("/") && root.startsWith("/") && !dir.includes("\0") && !root.includes("\0") && dir.split("/").every((p) => p !== "." && p !== "..");
  if (!clean) return { ok: false, reason: OUTSIDE_FOLDER };
  const r = await call(deps, "sh", ["-c", DIR_SCRIPT, "files-dir", root, dir]);
  if (r.code !== 0) return { ok: false, reason: r.code === 3 ? GUARD_REASONS[3] : r.code === 4 ? FOLDER_GONE : (r.stderr.trim() || "Cannot check the folder") };
  const [realRoot, real] = r.stdout.split("\0");
  return insideReal(real, realRoot) ? { ok: true, path: dir.replace(/\/+$/, "") || "/", real, realRoot } : { ok: false, reason: OUTSIDE_FOLDER };
}

// "<device>:<inode>:<type>" of the item itself (a link is not followed), or null when it is not there. Names the same item at its new place.
export async function identityOf(abs, deps = real) {
  if (typeof abs !== "string" || !abs.startsWith("/") || abs.includes("\0")) return null;
  const r = await call(deps, "/usr/bin/stat", ["-f", "%d:%i:%HT", abs]);
  const id = r.stdout.replace(/\n$/, "");
  return r.code === 0 && /^\d+:\d+:.+$/.test(id) ? id : null;
}

// Delete: the item goes to the macOS Trash with `/usr/bin/trash -s -v <absolute path>` (the program has no "--", the path is absolute),
// then it must be gone. Never rm, rmdir or unlink. Never throws. deps = { exec }.
// -> { ok: true, trashed, id } | { ok: false, reason }. `id` = the identity of the item (see identityOf). `trashed` = the Trash place that
// `-v` printed, only when that place exists now; else null (an undo then asks the person to restore it in Finder).
export async function trashItem({ root, abs, remote, deps = real }) {
  if (remote) return { ok: false, reason: MAC_ONLY };
  const item = await guardItem({ root, abs, deps });
  if (!item.ok) return { ok: false, reason: item.reason };
  const id = await identityOf(item.path, deps);
  const r = await call(deps, "/usr/bin/trash", ["-s", "-v", item.path]);
  if (r.code !== 0) return { ok: false, reason: `Could not move ${item.name} to the Trash${r.stderr.trim() ? `: ${r.stderr.trim()}` : ""}` };
  const still = await call(deps, "sh", ["-c", EXISTS_SCRIPT, "files-check", item.path]);
  if (still.code === 1) {
    const printed = parseTrashed(r.stdout, item.path) ?? parseTrashed(r.stderr, item.path);
    const there = printed ? (await call(deps, "sh", ["-c", EXISTS_SCRIPT, "files-check", printed])).code === 0 : false;
    return { ok: true, trashed: there ? printed : null, id };
  }
  if (still.code === 0) return { ok: false, reason: `${item.name} is still there after the Trash call` };
  return { ok: false, reason: `Cannot confirm that ${item.name} went to the Trash` };
}

// Create-only move: the target is checked again right before the move, the move does not overwrite, then the target must exist and
// the source be gone (the way of lib/vault-io.js). A move that keeps the name gives `mv` the parent folder: a folder that appears with that
// name a moment before cannot take the item in. Exit 3: the source is gone; 4: the target exists; 5: the move is not confirmed.
const MOVE_SCRIPT = [
  '{ [ -e "$1" ] || [ -L "$1" ]; } || exit 3',
  '{ [ -e "$2" ] || [ -L "$2" ]; } && exit 4',
  'if [ "${1##*/}" = "${2##*/}" ]; then /bin/mv -n "$1" "${2%/*}/" || exit 1; else /bin/mv -n "$1" "$2" || exit 1; fi',
  '{ [ ! -e "$1" ] && [ ! -L "$1" ]; } || exit 5',
  '{ [ -e "$2" ] || [ -L "$2" ]; } || exit 5',
].join("\n");
const NOT_CONFIRMED = "The move could not be confirmed";
const MOVE_REASONS = { 3: "The item no longer exists", 5: NOT_CONFIRMED };

// The item is on another volume now (the device of the two identities differs): it was copied there, so its identity is new.
export const otherVolume = (before, now) => Boolean(before && now) && before.split(":")[0] !== now.split(":")[0];

// Runs the move. `taken` = the words for a name that is there now. With `id` the item at the target must be that item after the move.
// -> null | a reason
export async function moveTo({ from, to, id, taken, deps }) {
  const r = await call(deps, "sh", ["-c", MOVE_SCRIPT, "files-move", from, to], { timeout: LONG_TIMEOUT });
  if (r.code === 4) return taken;
  if (r.code !== 0) return MOVE_REASONS[r.code] ?? (r.stderr.trim() || "Cannot move the item");
  if (id === undefined) return null;
  const now = await identityOf(to, deps);
  return now === id || otherVolume(id, now) ? null : NOT_CONFIRMED;
}

// Rename: the new name is `name` in the same folder. The name rules are renameError against a fresh listing. Never throws.
// deps = { exec }. -> { ok: true, path } | { ok: false, reason }
export async function renameItem({ root, abs, name, remote, deps = real }) {
  if (remote) return { ok: false, reason: MAC_ONLY };
  const item = await guardItem({ root, abs, deps });
  if (!item.ok) return { ok: false, reason: item.reason };
  const quick = renameError({ name, current: item.name, siblings: [] });
  if (quick) return { ok: false, reason: quick };
  let names;
  try {
    names = (await listFolder(item.parent, deps)).map((e) => e.name);
  } catch (e) {
    return { ok: false, reason: why(e) };
  }
  const taken = renameError({ name, current: item.name, siblings: names });
  if (taken) return { ok: false, reason: taken };
  const target = `${item.parent}/${name}`;
  const id = await identityOf(item.path, deps);
  const failed = await moveTo({ from: item.path, to: target, id, taken: `${name} already exists`, deps });
  return failed ? { ok: false, reason: failed } : { ok: true, path: target };
}

// How many items a folder holds, all levels, files and folders; links are not followed. null when it cannot be counted.
const COUNT_SCRIPT = 'find "$1" -mindepth 1 -print0 | tr -dc "\\0" | wc -c';

export async function countInside({ abs, deps = real }) {
  if (typeof abs !== "string" || !abs.startsWith("/")) return null;
  const r = await call(deps, "sh", ["-c", COUNT_SCRIPT, "files-count", abs]);
  const n = Number(r.stdout.trim());
  return r.code === 0 && Number.isInteger(n) ? n : null;
}

// Copies the path, focuses the agent and pastes it when the focus arrived. Never presses a key for the person.
export function sendToAgent(cx, guard, plan) {
  if (!plan?.ok) return false;
  return sendText(cx, guard, plan, { run, focused, notify });
}
