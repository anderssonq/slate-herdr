// The host side of the Vault: which folder, the folder listing and the note index, and the disk dependencies the pure
// model takes (vault-model.js). Imports herdr, so Node tests do not import it.
import { exec, readTextFile, writeTextFile, pickFolder, shared, setShared } from "herdr";
import { HIDDEN, dirOf, leafOf } from "./notes.js";
import { WORKSPACE, needsTimes, parseOrder, sortEntries } from "./note-order.js";
import { buildIndex, updateIndex, missingRaw } from "./graph.js";
import { entryTimes, listNotes, indexNotes } from "./notes-io.js";
import { countFolder, listNames, makeFolder, moveItem, trashItem } from "./note-fs.js";
import { effectiveOrder } from "./vault-model.js";

const host = { exec };

// Herdsidian publishes its vault here; the own pick is the fallback when it is not running or has none.
const SHARED_VAULT = "herdsidian.vault";
const OWN_VAULT = "sh-vault.vault";
// localStorage belongs to one mod: the own pick is shared here for Search (search-io.js, vaultRoot).
const SHARED_PICK = "slate-herdr.vault";

export function vaultPath() {
  const shown = shared(SHARED_VAULT);
  if (typeof shown === "string" && shown) return shown;
  return localStorage.getItem(OWN_VAULT) || null;
}

// The system folder picker; the choice is kept as the own vault. null when cancelled.
export async function chooseVault() {
  const path = await pickFolder({ prompt: "Choose a vault folder" });
  if (path) localStorage.setItem(OWN_VAULT, path);
  sharePick();
  return path;
}

// Also called when Vault starts, for a pick made before it was shared.
export function sharePick() {
  const path = localStorage.getItem(OWN_VAULT);
  if (path && shared(SHARED_PICK) !== path) setShared(SHARED_PICK, path);
}

// The order Obsidian shows this vault in, or null when workspace.json names none (or is missing): the caller then takes its own
// default (effectiveOrder). A file that cannot be read now says nothing: `last`.
async function readOrder(vault, last) {
  const text = await readTextFile(`${vault}/${WORKSPACE}`).catch(() => undefined);
  const order = text === null ? null : parseOrder(text);
  return (order === undefined ? last : order) ?? null;
}

// Folders and .md files of one folder, in Obsidian's order. The path is an argument, never part of the script.
const LIST_SCRIPT = 'for p in "$1"/* "$1"/.[!.]*; do [ -e "$p" ] || continue; name=${p##*/}; if [ -d "$p" ]; then printf "d\\0%s\\0" "$name"; else case "$name" in *.[mM][dD]) printf "f\\0%s\\0" "$name";; esac; fi; done; test -d "$1"';

// Thrown by the reads below when `still()` says the work is not wanted any more (the vault shown changed, or the copy was
// left behind): the caller drops the result, and no further command starts.
export const ABANDONED = new Error("abandoned");
const keep = (still) => { if (!still()) throw ABANDONED; };

export async function directory(path, order, still = () => true) {
  const r = await exec("sh", ["-c", LIST_SCRIPT, "sh-vault", path]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot list the vault");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) if (!HIDDEN.has(fields[i + 1])) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  if (needsTimes(order)) keep(still);
  const times = needsTimes(order) ? await entryTimes(path, out.filter((e) => !e.dir).map((e) => e.name), host) : null;
  return sortEntries(out, order, times);
}

// The root, the open folders and the note list in one read, in the order the person chose (`stored`), else Obsidian's, else
// Modified newest first. `last` is the order Obsidian named at the previous read. A folder that is gone is left out of `entries`.
// -> { order (the one used), obsidian (null: none named), entries, listed }
export async function loadTree(vault, open, { last = null, stored, still = () => true } = {}) {
  keep(still);
  const obsidian = await readOrder(vault, last);
  const order = effectiveOrder(stored, obsidian);
  keep(still);
  const paths = ["", ...open];
  const lists = await Promise.all(paths.map((path) => directory(path ? `${vault}/${path}` : vault, order, still).catch((e) => {
    if (!path || e === ABANDONED) throw e;
    return null;
  })));
  const entries = new Map();
  paths.forEach((path, i) => { if (lists[i]) entries.set(path, lists[i]); });
  keep(still);
  return { order, obsidian, entries, listed: await listNotes(vault, host) };
}

// What a folder or note is on disk now, from its parent's listing: "dir", "note" or null (not there, or not shown in the tree).
export async function kindOf(vault, rel) {
  const dir = dirOf(rel), leaf = leafOf(rel);
  const list = await directory(dir ? `${vault}/${dir}` : vault, "alphabetical");
  const found = list.find((e) => e.name === leaf);
  return found ? (found.dir ? "dir" : "note") : null;
}

// The files below a folder (the count the Delete card shows), or null when it cannot be counted.
export async function itemsIn(vault, rel) {
  const counts = await countFolder(`${vault}/${rel}`);
  return counts ? counts.total : null;
}

// The real path of an absolute path (links and .. resolved); rejects when it is not there.
async function realPath(abs) {
  const r = await exec("realpath", [abs]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "The item no longer exists");
  return r.stdout.replace(/\n$/, "");
}

// The link index: all notes the first time, then only the changed notes the watcher reported (and any note without an entry).
export async function indexVault(vault, all, previous, changed, still = () => true) {
  keep(still);
  if (!previous || !changed) return buildIndex(all, await indexNotes(vault, all, host));
  const known = new Set(all), prefix = `${vault}/`;
  const files = new Set(changed.filter((p) => p.startsWith(prefix) && /\.md$/i.test(p)).map((p) => p.slice(prefix.length)).filter((p) => known.has(p)));
  for (const path of missingRaw(previous, all)) files.add(path);
  return updateIndex(previous, all, files.size ? await indexNotes(vault, [...files], host) : new Map());
}

export const readNote = (vault, path) => readTextFile(`${vault}/${path}`);

// What the model's save and new-note take.
export const saveDeps = { readTextFile, writeTextFile };
export const newNoteDeps = { listNames: (dir) => listNames(dir), writeTextFile };
export const folderDeps = { listNames: (dir) => listNames(dir), makeFolder: (abs) => makeFolder(abs) };
export const trashDeps = { realPath, trashItem: (abs) => trashItem(abs) };
export const renameDeps = { listNames: (dir) => listNames(dir), moveItem: (src, dst) => moveItem(src, dst) };
