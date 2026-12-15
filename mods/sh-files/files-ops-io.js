// Portions derived from herdr-powertools (Stefano Ginella), commit 2ea33a149f09506cf113e819321f73fb19b4bb74, Apache-2.0; modified (see NOTICE).
// Files operations, what talks to Herdr (plan D1.2): move, copy, New folder, undo of a move or a Trash, the Finder clipboard, Open with and
// Reveal. This code moves the real files of the person, so every rule is in the code:
//   - nothing here deletes: no rm, rmdir, unlink or -delete; a move is `mv -n`; a half copy goes to the Trash or stays, named;
//   - every check is made again right before the change, in the same script; a name is claimed create-only (`mkdir` without -p, a
//     no-clobber create, `ln -s` without -f);
//   - the item itself is never followed (a link is moved and copied as a link); the folders are compared with the real root;
//   - paths are separate arguments, never part of a script; a rejected exec is a failure in words, never a throw out of a function.
// Files only changes this Mac (R22): a remote space is refused before any call. deps = { exec } is injected.
import { exec } from "herdr";
import { call, guardDir, guardItem, identityOf, listFolder, moveTo, otherVolume, EXISTS_SCRIPT, LONG_TIMEOUT, trashItem } from "./files-io.js";
import { newFileError } from "./files-model.js";
import { APPS, openArgs, revealArgs } from "./files-menu-model.js";
import { normKey } from "./notes.js";
import { dirOf, isInside, leafOf, samePath } from "./files-path-model.js";
import { MAC_ONLY, FOLDER_GONE, NO_CLIP, copiedName, copyName, incompleteWord, intoItselfWord, takenWord } from "./files-ops-model.js";

export { identityOf };

const real = { exec };
const why = (e) => e?.message ?? String(e);
const refuse = (reason) => ({ ok: false, reason });

// Never throws: a throw inside `run` is a failure in words.
async function safe(run) {
  try {
    return await run();
  } catch (e) {
    return refuse(why(e));
  }
}

// A clean absolute path (no NUL, no "." or ".." part), or null.
function cleanAbs(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("\0")) return null;
  const parts = path.split("/").filter(Boolean);
  return parts.length && parts.every((p) => p !== "." && p !== "..") ? `/${parts.join("/")}` : null;
}

// `dir` below the real root, as the words show a folder: "sub/in", or "" for the root.
const relFolder = (dir, realRoot) => (dir === realRoot ? "" : dir.slice(realRoot.replace(/\/+$/, "").length + 1));

// The names in a folder, read fresh. -> { ok: true, names } | { ok: false, reason }
async function freshNames(dir, deps) {
  try {
    return { ok: true, names: (await listFolder(dir, deps)).map((e) => e.name) };
  } catch (e) {
    return refuse(why(e));
  }
}
// The folder `dir` inside the root, read fresh: what a plan is checked against before the first change. `rel` = its real path below the real
// root, so a link to a folder is seen as that folder. -> { ok: true, names, rel } | { ok: false, reason }
export async function folderNames({ root, dir, deps = real }) {
  const guard = await guardDir({ root, dir, deps });
  if (!guard.ok) return refuse(guard.reason);
  const listing = await freshNames(guard.real, deps);
  return listing.ok ? { ...listing, rel: relFolder(guard.real, guard.realRoot) } : listing;
}
const hasName = (names, name) => names.some((n) => normKey(n) === normKey(name));

// What an identity names: "dir", "link", "file", or null for a pipe, a socket or a device (`cp` would wait on them).
const KINDS = { Directory: "dir", "Symbolic Link": "link", "Regular File": "file" };
const kindOf = (id) => KINDS[id.split(":")[2]] ?? null;

// The real path of a folder (links resolved), or null.
const REAL_SCRIPT = 'cd -P "$1" 2>/dev/null && pwd -P';
async function realPath(dir, deps) {
  const r = await call(deps, "sh", ["-c", REAL_SCRIPT, "files-real", dir]);
  return r.code === 0 && r.stdout.trim() ? r.stdout.replace(/\n$/, "") : null;
}

// The name of `path` as it is on disk: Finder gives it in NFD, and a copy must not change its bytes (R115). Only a name that has two forms
// is looked up, in all the names of its folder; one that is not found keeps the form given.
const NAMES_SCRIPT = 'for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do { [ -e "$p" ] || [ -L "$p" ]; } && printf "%s\\0" "${p##*/}"; done; true';
async function diskName(path, deps) {
  const name = leafOf(path);
  if (name.normalize("NFC") === name.normalize("NFD")) return name;
  const r = await call(deps, "sh", ["-c", NAMES_SCRIPT, "files-names", dirOf(path) || "/"]);
  const names = r.stdout.split("\0");
  return names.includes(name) ? name : names.find((n) => samePath(n, name)) ?? name;
}

// ---- move ----
// Moves the item `from` into the folder `toDir` (both inside the root), keeping its name. Never overwrites, never into itself, also
// through links. -> { ok: true, path, id } | { ok: false, reason }; `id` = the identity of the item at `path`.
export async function moveItem({ root, from, toDir, remote, deps = real } = {}) {
  if (remote) return refuse(MAC_ONLY);
  return safe(async () => {
    const item = await guardItem({ root, abs: from, deps });
    if (!item.ok) return refuse(item.reason);
    const dest = await guardDir({ root, dir: toDir, deps });
    if (!dest.ok) return refuse(dest.reason);
    const realItem = `${item.realParent.replace(/\/+$/, "")}/${item.name}`;
    if (isInside(dest.real, realItem)) return refuse(intoItselfWord("move", item.name));
    const taken = takenWord(item.name, relFolder(dest.real, dest.realRoot));
    const listing = await freshNames(dest.real, deps);
    if (!listing.ok) return listing;
    if (hasName(listing.names, item.name)) return refuse(taken);
    const id = await identityOf(item.path, deps);
    const failed = await moveTo({ from: item.path, to: `${dest.real.replace(/\/+$/, "")}/${item.name}`, taken, deps });
    if (failed) return refuse(failed);
    const path = `${dest.path.replace(/\/+$/, "")}/${item.name}`;
    // Another volume gives the item a new identity; on the same one it keeps its own, so the one read before stays the proof.
    const now = await identityOf(path, deps);
    return { ok: true, path, id: otherVolume(id, now) ? now : id };
  });
}

// Puts the item at `from` back at `to`, as an undo. `from` is there with the identity `id`, the folder of `to` is there inside the root
// and the name is free; after the move it is at `to`. No folder is made. `missing` = the words when `from` is not there.
async function putBack({ root, from, to, id, missing, deps }) {
  const target = cleanAbs(to);
  const parts = target?.split("/").filter(Boolean) ?? [];
  const rootParts = typeof root === "string" ? root.split("/").filter(Boolean) : [];
  if (!target || parts.length <= rootParts.length || rootParts.some((p, i) => p !== parts[i])) return refuse("That item is outside the folder shown");
  const name = parts.at(-1);
  const now = await identityOf(from, deps);
  if (now === null) return refuse(missing);
  if (now !== id) return refuse(`${leafOf(from)} was replaced by another item`);
  const parent = `/${parts.slice(0, -1).join("/")}`;
  const dest = await guardDir({ root, dir: parent, deps });
  if (!dest.ok) return refuse(dest.reason === FOLDER_GONE ? `The folder ${parts.slice(rootParts.length, -1).join("/")} no longer exists` : dest.reason);
  const taken = takenWord(name, relFolder(dest.real, dest.realRoot));
  const listing = await freshNames(dest.real, deps);
  if (!listing.ok) return listing;
  if (hasName(listing.names, name)) return refuse(taken);
  const failed = await moveTo({ from, to: `${dest.real.replace(/\/+$/, "")}/${name}`, id, taken, deps });
  return failed ? refuse(failed) : { ok: true, path: target };
}

// Undo of a move or a rename: the item `from` goes back to `to`. -> { ok: true, path } | { ok: false, reason }
export async function moveBack({ root, from, to, id, remote, deps = real } = {}) {
  if (remote) return refuse(MAC_ONLY);
  return safe(async () => {
    const item = await guardItem({ root, abs: from, deps });
    if (!item.ok) return refuse(item.reason === "The item no longer exists" ? `${leafOf(String(from))} is no longer where it was moved to` : item.reason);
    return putBack({ root, from: item.path, to, id, missing: `${item.name} is no longer where it was moved to`, deps });
  });
}

// Undo of a Trash: the item at the Trash place `trashed` goes back to `to`. The place must be known and hold the same item.
// -> { ok: true, path } | { ok: false, reason }
export async function restoreItem({ root, trashed, to, id, remote, deps = real } = {}) {
  if (remote) return refuse(MAC_ONLY);
  return safe(async () => {
    const finder = `Restore ${leafOf(String(to))} from the Trash in Finder`;
    const place = cleanAbs(trashed);
    if (!place) return refuse(finder);
    return putBack({ root, from: place, to, id, missing: finder, deps });
  });
}

// ---- New folder ----
// New folder: `mkdir` without -p, so a name that exists (at that moment) is refused and nothing is replaced.
// -> { ok: true, path } | { ok: false, reason }
export async function makeFolder({ root, dir, name, siblings = [], remote, deps = real } = {}) {
  if (remote) return refuse(MAC_ONLY);
  return safe(async () => {
    const bad = newFileError(name, siblings) ?? (name.includes("\0") ? "The name is not valid" : null);
    if (bad) return refuse(bad);
    const guard = await guardDir({ root, dir, deps });
    if (!guard.ok) return refuse(guard.reason);
    const r = await call(deps, "/bin/mkdir", [`${guard.real.replace(/\/+$/, "")}/${name}`]);
    if (r.code === 0) return { ok: true, path: `${guard.path.replace(/\/+$/, "")}/${name}` };
    const there = await call(deps, "sh", ["-c", EXISTS_SCRIPT, "files-check", `${guard.real.replace(/\/+$/, "")}/${name}`]);
    return refuse(there.code === 0 ? `${name} already exists` : `Cannot create ${name}`);
  });
}

// ---- copy ----
// The claim of a copy name: a file by a no-clobber create, a link by `ln -s` (its target is read here), a folder by `mkdir` (below).
// Exit 4: the name is there.
const CLAIM_FILE = '{ [ -e "$1" ] || [ -L "$1" ]; } && exit 4; set -C; : > "$1"';
const CLAIM_LINK = '{ [ -e "$2" ] || [ -L "$2" ]; } && exit 4; t=$(readlink "$1") || exit 1; ln -s -- "$t" "$2"';
// The content of a folder into the claimed folder, with links as links and the file modes and times.
const COPY_FOLDER = '/bin/cp -pPR "$1/." "$2"';

const COPY_TRIES = 100;

// Claims `target` for a copy of `source` (kind: dir, link or file). -> "claimed" | "taken" | a reason
async function claim({ kind, source, target, deps }) {
  const r = kind === "dir"
    ? await call(deps, "/bin/mkdir", [target])
    : await call(deps, "sh", ["-c", kind === "link" ? CLAIM_LINK : CLAIM_FILE, "files-claim", ...(kind === "link" ? [source, target] : [target])]);
  if (r.code === 0) return "claimed";
  if (r.code === 4 || (await call(deps, "sh", ["-c", EXISTS_SCRIPT, "files-check", target])).code === 0) return "taken";
  return r.stderr.trim() || "Cannot make the copy";
}

// Fills the claimed copy. -> true when `cp` finished well. A link has nothing to fill.
async function fill({ kind, source, target, deps }) {
  if (kind === "link") return true;
  const opts = { timeout: LONG_TIMEOUT };
  const r = kind === "dir"
    ? await call(deps, "sh", ["-c", COPY_FOLDER, "files-copy", source, target], opts)
    : await call(deps, "/bin/cp", ["-pP", source, target], opts);
  return r.code === 0;
}

// Copies `source` (absolute, may be outside the root: it is only read) into the folder `toDir` inside the root. mode "duplicate": the first
// free `<stem> copy<ext>`; "keep": the same name, or the taken-name words. The copy is claimed create-only first. A copy that fails half
// way goes to the Trash or stays, and the words say which. -> { ok: true, path, name } | { ok: false, reason }
export async function copyItem({ root, source, toDir, mode, remote, deps = real } = {}) {
  if (remote) return refuse(MAC_ONLY);
  return safe(async () => {
    const src = cleanAbs(source);
    if ((mode !== "keep" && mode !== "duplicate") || !src) return refuse("The path is not valid");
    const id = await identityOf(src, deps);
    if (id === null) return refuse("The item no longer exists");
    const kind = kindOf(id);
    const srcName = await diskName(src, deps);
    if (!kind) return refuse(`${srcName} is not a file or a folder`);
    const dest = await guardDir({ root, dir: toDir, deps });
    if (!dest.ok) return refuse(dest.reason);
    if (kind === "dir") {
      const parent = await realPath(dirOf(src) || "/", deps);
      const realSrc = parent ? `${parent.replace(/\/+$/, "")}/${srcName}` : null;
      if (realSrc && isInside(dest.real, realSrc)) return refuse(intoItselfWord("copy", srcName));
    }
    const folder = relFolder(dest.real, dest.realRoot);
    const base = copyName(srcName, kind === "dir");
    const listing = await freshNames(dest.real, deps);
    if (!listing.ok) return listing;
    // A copy name can be taken without being in the listing (it is cut at 500 names, or it came a moment ago): the next number is tried. A
    // kept name is refused.
    let { n } = base;
    for (let attempt = 0; attempt < COPY_TRIES; attempt++) {
      let name = srcName;
      if (mode === "duplicate") {
        while (hasName(listing.names, copiedName(base, n))) n++;
        name = copiedName(base, n);
        n++;
      } else if (hasName(listing.names, name)) return refuse(takenWord(name, folder));
      const target = `${dest.real.replace(/\/+$/, "")}/${name}`;
      const claimed = await claim({ kind, source: src, target, deps });
      if (claimed === "taken") {
        if (mode === "keep") return refuse(takenWord(name, folder));
        continue;
      }
      if (claimed !== "claimed") return refuse(claimed);
      const path = `${dest.path.replace(/\/+$/, "")}/${name}`;
      if (await fill({ kind, source: src, target, deps })) return { ok: true, path, name };
      const gone = await trashItem({ root, abs: path, remote: false, deps });
      return refuse(incompleteWord(srcName, gone.ok ? null : name));
    }
    return refuse(`No free name for the copy of ${srcName}`);
  });
}

// ---- the Finder clipboard (files, not text) ----
// `write <path>…` replaces what the clipboard holds with those files; no argument prints the file paths it holds as one JSON array
// (a path can hold a newline). Paths are arguments, never part of the script.
const CLIP = 'ObjC.import("AppKit"); function run(argv) { const pb = $.NSPasteboard.generalPasteboard; '
  + 'if (argv[0] === "write") { pb.clearContents; const urls = $.NSMutableArray.alloc.init; '
  + 'for (const p of argv.slice(1)) urls.addObject($.NSURL.fileURLWithPath(p)); return String(pb.writeObjects(urls)); } '
  + 'const urls = pb.readObjectsForClassesOptions($.NSArray.arrayWithObject($.NSURL), $()), out = []; '
  + 'for (let i = 0; i < (urls.isNil() ? 0 : urls.count); i++) { const u = urls.objectAtIndex(i); if (u.isFileURL) out.push(ObjC.unwrap(u.path)); } '
  + 'return JSON.stringify(out); }';
const CLIP_TIMEOUT = 4000;
const clip = (deps, args) => call(deps, "osascript", ["-l", "JavaScript", "-e", CLIP, ...args], { timeout: CLIP_TIMEOUT });

// The files on the clipboard for Finder. -> { ok: true } | { ok: false, reason }
export async function clipboardWrite(paths, deps = real) {
  if (!Array.isArray(paths) || !paths.length || !paths.every((p) => cleanAbs(p) === p)) return refuse("The path is not valid");
  const r = await clip(deps, ["write", ...paths]);
  return r.code === 0 && r.stdout.trim() !== "false" ? { ok: true } : refuse(r.stderr.trim() || "The clipboard could not be written");
}

// The files on the clipboard, absolute paths only. Anything else (text only, a bad answer) is "no files".
// -> { ok: true, paths } | { ok: false, reason }
export async function clipboardRead(deps = real) {
  const r = await clip(deps, []);
  if (r.code !== 0) return refuse(NO_CLIP);
  try {
    const paths = JSON.parse(r.stdout);
    return Array.isArray(paths) ? { ok: true, paths: paths.filter((p) => typeof p === "string" && p.startsWith("/") && !p.includes("\0")) } : refuse(NO_CLIP);
  } catch {
    return refuse(NO_CLIP);
  }
}

// ---- Open with and Reveal ----
// The apps of the fixed list that are installed: one call over their folders (the list is in the script). Kept 60 s for one `exec`.
const APPS_SCRIPT = [
  '[ -d "/Applications/Visual Studio Code.app" ] && printf "vscode\\n"',
  '[ -d "/Applications/Obsidian.app" ] && printf "obsidian\\n"',
  '[ -d "/System/Applications/TextEdit.app" ] && printf "textedit\\n"',
  'true',
].join("\n");
const APPS_KEEP_MS = 60000;
let appsSeen = null;

// -> the ids of the apps found (the default app is always there and not listed).
export async function installedApps(deps = real) {
  if (appsSeen && appsSeen.exec === deps.exec && Date.now() - appsSeen.at < APPS_KEEP_MS) return appsSeen.ids;
  const r = await call(deps, "sh", ["-c", APPS_SCRIPT, "files-apps"]);
  const ids = r.code === 0 ? r.stdout.split("\n").filter((id) => APPS.some((app) => app.id === id)) : [];
  appsSeen = { exec: deps.exec, at: Date.now(), ids };
  return ids;
}

async function runOpen([cmd, args], deps) {
  const r = await call(deps, cmd, args);
  return r.code === 0 ? { ok: true } : refuse(r.stderr.trim() || "Cannot open it");
}

// Opens the item with `app` (an id of the fixed list, or the entry). -> { ok: true } | { ok: false, reason }
export async function openItem({ app, abs, remote, deps = real } = {}) {
  if (remote) return refuse(MAC_ONLY);
  return safe(async () => {
    const entry = typeof app === "string" ? APPS.find((a) => a.id === app) : app;
    if (!entry || cleanAbs(abs) !== abs) return refuse("Cannot open it");
    return runOpen(openArgs({ app: entry, abs }), deps);
  });
}

// Shows the item in Finder. -> { ok: true } | { ok: false, reason }
export async function revealItem({ abs, remote, deps = real } = {}) {
  if (remote) return refuse(MAC_ONLY);
  return safe(async () => (cleanAbs(abs) === abs ? runOpen(revealArgs(abs), deps) : refuse("Cannot show it in Finder")));
}
