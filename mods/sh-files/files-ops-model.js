// Portions derived from herdr-powertools (Stefano Ginella), commit 2ea33a149f09506cf113e819321f73fb19b4bb74, Apache-2.0; modified (see NOTICE).
// Files operations, the pure part (plan D1.2): the plan of a move and of a paste, the name of a copy, a batch and its report, the
// Delete card and the line `trash -v` prints. Nothing here calls the host; files-ops-io.js runs what is planned here.
// Paths in a plan are relative to the Files root with "/" and no leading slash; "" is the root. Every function is total.
import { normKey } from "./notes.js";
import { absOf, dirOf, isInside, leafOf, samePath } from "./files-path-model.js";

export const MAC_ONLY = "Works on this Mac only";
export const OUTSIDE_FOLDER = "That folder is outside the folder shown";
export const FOLDER_GONE = "The target folder no longer exists";
export const NO_CLIP = "No files on the clipboard";

// The folder in words: the relative folder, or the root.
const folderWord = (dir) => (dir ? dir : "the folder root");
export const takenWord = (name, dir) => `${name} already exists in ${folderWord(dir)}`;
export const intoItselfWord = (verb, name) => `Cannot ${verb} ${name} into itself`;
export const incompleteWord = (name, left) => `The copy of ${name} is not complete and ${left ? `was left as ${left}` : "went to the Trash"}`;

// The names of a batch against a folder: two items with one name, or a name already in the folder. -> a reason or null.
// normKey: letter case and Unicode form do not matter.
function nameClash(newNames, names, dir) {
  const taken = new Set((Array.isArray(names) ? names : []).map((n) => normKey(String(n))));
  const seen = new Set();
  for (const name of newNames) {
    const key = normKey(name);
    if (seen.has(key)) return `Two items are named ${name}`;
    seen.add(key);
    if (taken.has(key)) return takenWord(name, dir);
  }
  return null;
}

// The plan of a move of `items` ([{ path, dir }]) into the folder `dir`, against a fresh listing `names` of that folder. All items are
// checked first: into itself or below itself, two with one name, a taken name. An item already in `dir` is left out.
// -> { ok: true, moves: [{ from, to }] } | { ok: false, reason }
export function planMove({ items, dir, names }) {
  if (!Array.isArray(items) || typeof dir !== "string") return { ok: false, reason: "Nothing to move" };
  const target = dir.replace(/^\/+|\/+$/g, "");
  for (const { path } of items) {
    if (typeof path !== "string" || !path) return { ok: false, reason: "Nothing to move" };
    if (isInside(target, path)) return { ok: false, reason: intoItselfWord("move", leafOf(path)) };
  }
  const moving = items.filter(({ path }) => !samePath(dirOf(path), target));
  const reason = nameClash(moving.map(({ path }) => leafOf(path)), names, target);
  if (reason) return { ok: false, reason };
  return { ok: true, moves: moving.map(({ path }) => ({ from: path, to: target ? `${target}/${leafOf(path)}` : leafOf(path) })) };
}

// The plan of a paste of `sources` (absolute) into the folder `dir` of the root `rootAbs`. A source that already is in `dir` is a
// Duplicate (its copy name is chosen later); another one keeps its name and is refused when the name is taken.
// -> { ok: true, copies: [{ source, mode }] } | { ok: false, reason }
export function planPaste({ sources, rootAbs, dir, names }) {
  if (!Array.isArray(sources) || !sources.length || sources.some((s) => typeof s !== "string")) return { ok: false, reason: NO_CLIP };
  const target = typeof dir === "string" ? dir.replace(/^\/+|\/+$/g, "") : "";
  const rootPath = String(rootAbs ?? "").replace(/\/+$/, "");
  const here = absOf(rootPath, target);
  const own = sources.find((source) => isInside(here, source));
  if (own) return { ok: false, reason: intoItselfWord("copy", leafOf(own)) };
  const copies = sources.map((source) => ({ source, mode: samePath(dirOf(source), here) ? "duplicate" : "keep" }));
  const reason = nameClash(copies.filter((c) => c.mode === "keep").map((c) => leafOf(c.source)), names, target);
  return reason ? { ok: false, reason } : { ok: true, copies };
}

// How a copy of `name` is named, as { stem, ext, n } with `n` the first number to try: "a.txt" gives "a copy.txt" (n 1), "a copy.txt" gives
// "a copy 2.txt". A folder, like a dotfile, is all stem. `a.tar.gz` keeps the last extension only.
export function copyName(name, dir) {
  const text = String(name);
  const dot = dir ? -1 : text.lastIndexOf(".");
  const stem = dot > 0 && dot < text.length - 1 ? text.slice(0, dot) : text;
  const ext = stem === text ? "" : text.slice(dot);
  const again = /^(.+) copy(?: (\d+))?$/.exec(stem);
  return again ? { stem: again[1], ext, n: Number(again[2] ?? 1) + 1 } : { stem, ext, n: 1 };
}

// The copy name for number `n` (1 is "copy", 2 is "copy 2").
export const copiedName = ({ stem, ext }, n) => (n <= 1 ? `${stem} copy${ext}` : `${stem} copy ${n}${ext}`);

// Runs `run(step)` one after another and goes on after a failure; a run that throws is a failed item.
// -> { done: [{ step, result }], failed: [{ name, reason }] }
export async function runBatch({ steps, run }) {
  const done = [];
  const failed = [];
  for (const step of Array.isArray(steps) ? steps : []) {
    const name = step?.name ?? leafOf(step?.from ?? "");
    try {
      const result = await run(step);
      if (result?.ok === true) done.push({ step, result });
      else failed.push({ name, reason: result?.reason ?? "Failed" });
    } catch (e) {
      failed.push({ name, reason: e?.message ?? String(e) });
    }
  }
  return { done, failed };
}

const MAX_LISTED = 5;

// The lines that tell a batch. All done: one line. Else `<Verb> <done> of <total> items`, then `<name>: <reason>` for 5 at most, then
// `and N more`. `target` = the words after "to" (the folder, "the folder root", "the Trash"); `where` = the name of the folder the batch
// ended in when it is not the one shown; `restorable` (Trash only) adds the ⌘Z note when it is more than 0.
export function batchReport({ verb, total, done, failed, target, where, restorable }) {
  const ok = Array.isArray(done) ? done : [];
  const bad = Array.isArray(failed) ? failed : [];
  const note = Number.isInteger(restorable) && restorable > 0 ? ` · ⌘Z restores ${restorable} of ${total}` : "";
  const prefix = where ? `In ${where}: ` : "";
  const to = target ? ` to ${target}` : "";
  if (!bad.length) {
    const what = ok.length === 1 ? (ok[0].step?.name ?? "1 item") : `${ok.length} items`;
    return [`${prefix}${verb} ${what}${to}${note}`];
  }
  const lines = [`${prefix}${verb} ${ok.length} of ${total} items${note}`];
  for (const f of bad.slice(0, MAX_LISTED)) lines.push(`${f.name}: ${f.reason}`);
  if (bad.length > MAX_LISTED) lines.push(`and ${bad.length - MAX_LISTED} more`);
  return lines;
}

// The card of Delete for several items: the title, up to 4 names, how many more, and how many items the folders hold.
export function confirmMany({ items, inside }) {
  const list = Array.isArray(items) ? items : [];
  const name = (item) => (typeof item === "string" ? item : leafOf(item?.path ?? item?.name ?? ""));
  const lines = list.slice(0, 4).map(name);
  if (list.length > 4) lines.push(`and ${list.length - 4} more`);
  if (Number.isInteger(inside) && inside > 0) lines.push(`The folders hold ${inside} ${inside === 1 ? "item" : "items"}`);
  return { title: `Move ${list.length} items to the Trash?`, lines };
}

// Where `trash -v` put the item `abs`: the output is `# Moved "<abs>" to "<where>"`. Only that exact prefix for this item counts, so a
// name with quotes, a newline or " to " is read right. A place that is not absolute gives null.
export function parseTrashed(output, abs) {
  if (typeof output !== "string" || typeof abs !== "string") return null;
  const prefix = `# Moved "${abs}" to "`;
  if (!output.startsWith(prefix)) return null;
  const rest = output.slice(prefix.length).replace(/\r?\n$/, "");
  if (!rest.endsWith('"')) return null;
  const where = rest.slice(0, -1);
  return where.startsWith("/") && !where.includes("\0") ? where : null;
}
