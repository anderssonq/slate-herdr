// The pure model of the Vault module: the tree rows, the reader, the local graph, the save, create, rename and trash rules and
// Send to agent. No herdr or gpui import, direct or through a sibling (R19): every disk and
// host call comes in as `deps`, so Node tests run all of it.
import { base, dirOf, leafOf, FRONTMATTER, render } from "./notes.js";
import { canSend, deliveryText, isFreshRequest } from "./agent-send.js";
import { sendText, sendToasts } from "./send.js";
import { neighborhood } from "./graph.js";
import { isSameItem, nextUntitled, noteFileName, safeRel, takenName, validateName } from "./note-actions.js";
import { utf8Length } from "./refs.js";
import { stateOf } from "./states.js";

export const OUTSIDE_MESSAGE = "Changed outside Herdr since you opened it.";
const MARKS = 4;
const why = (e) => e?.message ?? String(e);

// ---- State of the module (AC-VLT-1)

// no-vault, then error, loading, ready. The vault path is the folder the module needs.
export function vaultState({ vault, loading, error } = {}) {
  if (!vault) return { kind: "no-vault", text: "No vault folder set", action: "Choose folder" };
  return stateOf({ folder: vault, repo: true, loading, error });
}

// ---- The tree (AC-VLT-3)

// entries: Map<folder path ("" = root), [{ name, dir }]> already in the order to show. A folder lists its children
// only when open.
export function treeRows({ entries, open, selected }) {
  const rows = [];
  const walk = (prefix, depth) => {
    for (const entry of entries.get(prefix) ?? []) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const isOpen = entry.dir && open.has(path);
      rows.push({
        path,
        label: entry.dir ? entry.name : base(entry.name),
        depth,
        dir: entry.dir,
        open: isOpen,
        selected: !entry.dir && path === selected,
      });
      if (isOpen) walk(path, depth + 1);
    }
  };
  walk("", 0);
  return rows;
}

// ---- The reader as Markdown for TextView (AC-B2-VLT-9, 10, 11)

const unquote = (v) => (/^(["']).*\1$/.test(v) && v.length >= 2 ? v.slice(1, -1) : v);
const joinList = (items) => items.map((i) => unquote(i.trim())).filter(Boolean).join(", ");

// The frontmatter as { key, value } rows: `key: value` lines, [a, b] and "- item" lists joined with ", ", quotes removed,
// a nested block kept as its raw text. Unreadable lines are skipped; never throws.
export function propertiesOf(yaml) {
  const rows = [];
  try {
    for (const raw of String(yaml ?? "").split(/\r?\n/)) {
      if (!raw.trim()) continue;
      const last = rows.at(-1);
      const item = raw.match(/^\s*-\s+(.*)$/);
      if (item && last) { last.items.push(item[1]); continue; }
      if (/^\s/.test(raw) && last) { last.nested.push(raw.trim()); continue; }
      const key = raw.trimEnd().match(/^([^\s:#-][^:]*):(?:\s+(.*))?$/);
      if (key) rows.push({ key: key[1].trim(), inline: (key[2] ?? "").trim(), items: [], nested: [] });
    }
  } catch {
    return [];
  }
  return rows.map(({ key, inline, items, nested }) => {
    const list = inline.match(/^\[(.*)\]$/);
    const own = list ? joinList(list[1].split(",")) : unquote(inline);
    const parts = [own, joinList(items), nested.join(", ")].filter(Boolean);
    return { key, value: parts.join(", ") };
  });
}

// What the reader draws for a note: { title, properties, markdown, cut }. The frontmatter is cut off before the Markdown
// (it shows as Properties); wikilinks become note: links. cut: Herdr reads at most 1 MiB, so a bigger note is cut.
export function readerDoc(path, text) {
  const front = text.match(FRONTMATTER);
  const body = front ? text.slice(front[0].length) : text;
  return { title: base(path), properties: front ? propertiesOf(front[1]) : [], markdown: render(body), cut: utf8Length(text) >= 1048576 };
}

// The doc of the last (note, text) only: the Markdown is built once per text change, not once per render (AC-B2-VLT-11).
export function readerMemo(build = readerDoc) {
  let key = null, doc = null;
  return {
    get(note, text) {
      if (!key || key.note !== note || key.text !== text) { doc = build(note, text); key = { note, text }; }
      return doc;
    },
  };
}

// ---- The local graph (AC-VLT-5)

// The open note and its direct neighbors (1 hop) from the link index. The open note has no mark; each neighbor takes
// the decorative accent 1 to 4 in turn. -> { nodes: [{ path, hop, label, mark }], edges: [[a, b]] }
export function localGraph(index, note) {
  const g = neighborhood(index, note, 1);
  let next = 0;
  const nodes = g.nodes.map((n) => ({ path: n.path, hop: n.hop, label: base(n.path), mark: n.hop === 0 ? null : (next++ % MARKS) + 1 }));
  return { nodes, edges: g.edges };
}

// ---- An outside change to the open note (AC-VLT-8)

// loaded: the text last read or saved; disk: the text on disk now (null: cannot be read); text: what the editor holds.
// -> { action: "none" } | { action: "reload", loaded, text } | { action: "keep", loaded, text }
export function outsideChange({ loaded, disk, text }) {
  if (disk === null || disk === undefined || disk === loaded) return { action: "none" };
  if (text === loaded) return { action: "reload", loaded: disk, text: disk };
  return { action: "keep", loaded, text };
}

// ---- Save (AC-VLT-6, critical: data)

// Writes `text` over the note only while the file still holds `loaded` (the host compares before it writes).
// force (the Overwrite choice) reads the file now and replaces what it finds. Nothing else ever writes without a baseline.
// deps: { readTextFile(path), writeTextFile(path, text, expected) }.
// -> { ok: true, loaded } | { ok: false, conflict: true, message, choices } | { ok: false, conflict: false, error }
export async function saveNote({ vault, note, text, loaded, force = false, deps }) {
  const safe = safeRel(note);
  if (!safe.ok) return { ok: false, conflict: false, error: `Cannot save: ${safe.reason}` };
  const path = `${vault}/${note}`;
  const failed = (e) => ({ ok: false, conflict: false, error: `Cannot save: ${why(e)}` });
  try {
    const now = await deps.readTextFile(path);
    if (force) {
      await deps.writeTextFile(path, text, now);
      return { ok: true, loaded: text };
    }
    if (now === null) return { ok: false, conflict: false, error: "Cannot save: the note no longer exists" };
    if (now !== loaded) return { ok: false, conflict: true, message: OUTSIDE_MESSAGE, choices: ["Reload", "Overwrite"] };
    try {
      await deps.writeTextFile(path, text, loaded);
      return { ok: true, loaded: text };
    } catch (e) {
      // A refused write is a conflict only when the file really differs now; any other failure is an error.
      const again = await deps.readTextFile(path).catch(() => loaded);
      if (again !== loaded) return { ok: false, conflict: true, message: OUTSIDE_MESSAGE, choices: ["Reload", "Overwrite"] };
      return failed(e);
    }
  } catch (e) {
    return failed(e);
  }
}

// ---- New note (AC-VLT-7, critical: data)

// A new empty note called `typed` in the vault folder `dir` ("" = the vault itself). Nothing is written when the name is
// refused or taken, the folder cannot be listed or leaves the vault. The one write is create-only (previous null), so a
// file that appeared after the listing is kept. deps: { listNames(absDir), writeTextFile(path, text, expected) }.
// -> { ok: true, path } | { ok: false, reason }
export async function createNote({ vault, dir, typed, deps }) {
  const refuse = (reason) => ({ ok: false, reason });
  const name = validateName(typed);
  if (!name.ok) return refuse(name.reason);
  const folder = safeRel(dir, { allowRoot: true });
  if (!folder.ok) return refuse(folder.reason);
  const file = noteFileName("", name.name);
  const abs = folder.rel ? `${vault}/${folder.rel}` : vault;
  try {
    if (takenName(await deps.listNames(abs), file)) return refuse(`${file} already exists`);
    await deps.writeTextFile(`${abs}/${file}`, "", null);
    return { ok: true, path: folder.rel ? `${folder.rel}/${file}` : file };
  } catch (e) {
    return refuse(why(e));
  }
}

// ---- Send to agent (AC-MOD-5, critical: data)

// Copies the paths of `notes` (in the order given), pastes them once the focus reached the agent's terminal, and never
// presses Enter. guard: { sending }. deps: { run, focused, notify }. -> { started, reason }
export function sendNotes({ cx, guard, notes, vault, agent, name, space, deps }) {
  const can = canSend({ agent, space, notes });
  if (!can.ok) return { started: false, reason: can.reason };
  const { text, skipped, overflow = 0 } = deliveryText(notes, vault, agent);
  const toasts = sendToasts(name, skipped, overflow);
  if (!text) {
    deps.notify({ title: toasts.nothing, level: "warning" });
    return { started: false, reason: "Nothing to send" };
  }
  const started = sendText(cx, guard, { text, address: agent.address, name, more: toasts.more }, deps);
  return { started, reason: started ? null : "Sending…" };
}

// Send to agent from the Note header and ⌘↵ (AC-B3-VLT-7): the open note's absolute path, by the rules of sendNotes. With no
// note open nothing runs. -> { started, reason }
export function sendOpenNote({ note, ...rest }) {
  if (!note) return { started: false, reason: "Open a note to send it" };
  return sendNotes({ ...rest, notes: [note] });
}

// ---- Sort (AC-B2-VLT-8, Q-B2-3)

export const SORT_KEY = "slate-herdr.vault.sort";
// The ids are the orders of Herdsidian's note-order.js.
export const SORT_ORDERS = [
  { id: "alphabetical", label: "Name A to Z" },
  { id: "alphabeticalReverse", label: "Name Z to A" },
  { id: "byModifiedTime", label: "Modified (newest first)" },
  { id: "byModifiedTimeReverse", label: "Modified (oldest first)" },
  { id: "byCreatedTime", label: "Created (newest first)" },
  { id: "byCreatedTimeReverse", label: "Created (oldest first)" },
];
const known = (order) => typeof order === "string" && SORT_ORDERS.some((o) => o.id === order);

// The own choice, else the order Obsidian names, else Modified newest first.
export const effectiveOrder = (stored, obsidian) => (known(stored) ? stored : known(obsidian) ? obsidian : "byModifiedTime");

// ---- The tree menu (AC-B2-VLT-5, 13, 18)

export const REMOTE_TEXT = "Works on this Mac only";
const MENU_ROWS = {
  "new-note": { label: "New note" },
  "new-folder": { label: "New folder" },
  "copy-path": { label: "Copy path", local: true },
  "copy-rel": { label: "Copy relative path", local: true },
  rename: { label: "Rename", remote: true },
  delete: { label: "Delete", remote: true },
};
const MENU_IDS = {
  root: ["new-note", "new-folder", "copy-path", "copy-rel"],
  dir: ["new-note", "new-folder", "copy-path", "copy-rel", "rename", "delete"],
  note: ["copy-path", "copy-rel", "rename", "delete"],
};

// The rows of a right-click on a tree row (kind "dir" or "note") or on the vault root. In a remote space Rename and Delete
// stay listed with the reason in words.
export function noteMenu(kind, { remote = false } = {}) {
  return (MENU_IDS[kind] ?? []).map((id) => {
    const row = MENU_ROWS[id];
    return { id, label: row.label, ...(row.local && { local: true }), ...(row.remote && remote && { disabled: REMOTE_TEXT }) };
  });
}

// The text each Copy row puts on the clipboard: the absolute path and the path relative to the vault (no leading / or ./).
export function menuTexts(vault, rel) {
  const relative = String(rel ?? "").replace(/^(?:\.?\/)+/, "");
  return { "copy-path": relative ? `${vault}/${relative}` : vault, "copy-rel": relative };
}

// ---- New note without a name and New folder (AC-B2-VLT-6, 7, critical: data)

const TRIES = 3;

// An empty note with the first free Untitled name. The folder is listed, the name taken, and the one write is create-only; a
// refused write (a file appeared) lists again and takes the next free name, at most TRIES times. deps: { listNames, writeTextFile }.
// -> { ok: true, path } | { ok: false, reason }
export async function createUntitled({ vault, dir, deps }) {
  const refuse = (reason) => ({ ok: false, reason });
  const folder = safeRel(dir, { allowRoot: true });
  if (!folder.ok) return refuse(folder.reason);
  const abs = folder.rel ? `${vault}/${folder.rel}` : vault;
  let last = "Cannot create the note";
  for (let attempt = 0; attempt < TRIES; attempt++) {
    let file;
    try {
      file = nextUntitled(await deps.listNames(abs));
    } catch (e) {
      return refuse(why(e));
    }
    try {
      await deps.writeTextFile(`${abs}/${file}`, "", null);
      return { ok: true, path: folder.rel ? `${folder.rel}/${file}` : file };
    } catch (e) {
      last = why(e);
    }
  }
  return refuse(last);
}

// A new empty folder. The folder is listed right before the write, a taken name (a note counts too) is refused, and the one
// make is mkdir without -p, so a name that appeared meanwhile fails there and nothing is retried.
// deps: { listNames(absDir), makeFolder(abs) -> { ok, reason } }. -> { ok: true, path } | { ok: false, reason }
export async function createFolder({ vault, dir, typed, deps }) {
  const refuse = (reason) => ({ ok: false, reason });
  const name = validateName(typed);
  if (!name.ok) return refuse(name.reason);
  const folder = safeRel(dir, { allowRoot: true });
  if (!folder.ok) return refuse(folder.reason);
  const abs = folder.rel ? `${vault}/${folder.rel}` : vault;
  try {
    if (takenName(await deps.listNames(abs), name.name)) return refuse(`${name.name} already exists`);
    const made = await deps.makeFolder(`${abs}/${name.name}`);
    if (!made.ok) return refuse(made.reason || "Cannot create the folder");
    return { ok: true, path: folder.rel ? `${folder.rel}/${name.name}` : name.name };
  } catch (e) {
    return refuse(why(e));
  }
}

// ---- Delete and Rename (AC-B2-VLT-13 to 17, critical: data)

// Delete goes to the macOS Trash only: one deps.trashItem(absolute path), which checks that the item is gone. Refused before any
// call: a remote space, the vault root, an unsafe path, an item that is not there, and a path whose real path (after .. and
// symlinks) is not under the real vault. deps: { realPath(abs), trashItem(abs) -> { ok, reason } }. -> { ok: true, path } | { ok: false, reason }
export async function trashNote({ vault, rel, remote, deps }) {
  const refuse = (reason) => ({ ok: false, reason });
  if (remote) return refuse(REMOTE_TEXT);
  if (rel === "") return refuse("The vault itself cannot be moved to the Trash");
  const safe = safeRel(rel);
  if (!safe.ok) return refuse(safe.reason);
  const abs = `${vault}/${rel}`;
  try {
    const realVault = await deps.realPath(vault);
    const real = await deps.realPath(abs).catch(() => null);
    if (real === null) return refuse("The item no longer exists");
    if (real === realVault || !real.startsWith(`${realVault}/`)) return refuse("The item is not inside the vault");
    const r = await deps.trashItem(abs);
    return r.ok ? { ok: true, path: rel } : refuse(r.reason || "Cannot move the item to the Trash");
  } catch (e) {
    return refuse(why(e));
  }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// The confirm card of Delete. kind "note" | "dir"; count = the items inside a folder (a number) or null (not known).
// -> { title, detail, confirm, cancel }
export function deleteCard({ name, kind, count }) {
  const trash = "It goes to the Trash; you can put it back from there.";
  const buttons = { confirm: "Move to Trash", cancel: "Cancel" };
  if (kind !== "dir") return { title: `Move "${name}" to the Trash?`, detail: trash, ...buttons };
  if (typeof count !== "number") return { title: `Move the folder "${name}" to the Trash?`, detail: `The number of items inside is not known. ${trash}`, ...buttons };
  if (count === 0) return { title: `Move the empty folder "${name}" to the Trash?`, detail: trash, ...buttons };
  return { title: `Move the folder "${name}" and ${plural(count, "item")} inside to the Trash?`, detail: trash, ...buttons };
}

// True when Delete or Rename of `rel` must first ask what to do with unsaved edits: the open note has them and `rel` is that
// note or a folder that holds it (a path prefix, so "sub" does not hold "sub2/x.md"). The vault root never asks (it is refused).
export const needsAnswer = ({ note, dirty, rel }) => Boolean(note) && Boolean(dirty) && typeof rel === "string" && rel !== ""
  && (note === rel || note.startsWith(`${rel}/`));

// An open request from Search (ADR-0012): { id, at, module: "vault", path, line }. The line is not used (no reader line API).
// -> { id, path } (path relative to the vault) | { id, outside: true } (not below the vault, or a ".." part, R65) | null.
export function openRequest(request, { handled, now, vault }) {
  const id = request?.id ?? null;
  if (!request || typeof request !== "object" || id === null || id === handled || request.module !== "vault" || !isFreshRequest(request, now)) return null;
  if (typeof request.path !== "string" || !request.path) return null;
  const root = typeof vault === "string" ? vault.replace(/\/+$/, "") : "";
  const path = request.path;
  if (!root || !path.startsWith(`${root}/`)) return { id, outside: true };
  const rel = path.slice(root.length + 1).replace(/\/+$/, "");
  if (!rel || rel.split("/").includes("..")) return { id, outside: true };
  return { id, path: rel };
}

// Rename never overwrites: validateName, the name must be free in the same folder (case and Unicode form do not matter; a
// name that only changes the case is refused, R33), the folder is listed right before the one deps.moveItem (create-only).
// A note keeps .md; a folder gets the name as typed. deps: { listNames(absDir), moveItem(absSrc, absDst) -> { ok, reason } }.
// -> { ok: true, from, to } | { ok: false, reason }
export async function renameNote({ vault, rel, kind, typed, remote, deps }) {
  const refuse = (reason) => ({ ok: false, reason });
  if (remote) return refuse(REMOTE_TEXT);
  if (rel === "") return refuse("The vault itself cannot be renamed");
  const safe = safeRel(rel);
  if (!safe.ok) return refuse(safe.reason);
  const name = validateName(typed);
  if (!name.ok) return refuse(name.reason);
  const own = leafOf(rel), parent = dirOf(rel);
  const leaf = kind === "dir" ? name.name : noteFileName(own, name.name);
  if (leaf === own) return refuse("That is already its name");
  if (isSameItem(own, leaf)) return refuse("A name that only changes the letter case is not allowed");
  const abs = parent ? `${vault}/${parent}` : vault;
  try {
    if (takenName(await deps.listNames(abs), leaf, own)) return refuse(`${leaf} already exists`);
    const moved = await deps.moveItem(`${abs}/${own}`, `${abs}/${leaf}`);
    if (!moved.ok) return refuse(moved.reason || "Cannot rename the item");
    return { ok: true, from: rel, to: parent ? `${parent}/${leaf}` : leaf };
  } catch (e) {
    return refuse(why(e));
  }
}
