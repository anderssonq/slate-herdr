// Portions derived from herdr-powertools (Stefano Ginella), packages/spaces-sidebar/mods/spaces-sidebar/model.js, commit 2ea33a149f09506cf113e819321f73fb19b4bb74, Apache-2.0; modified (see NOTICE).
// Folders of the Spaces list, the pure part. Stored in the powertools format:
//   shared "space.folders"          { root: [spaceId | { id, name, folded, on, spaces: [spaceId] }], projects }
//   shared "space.folders.parents"  { folderId: parentFolderId }
// Every folder is in `root`, in order; the parents map nests them. A folder is on one machine (`on`, null: this
// computer) and holds only its spaces. A model is { record, parents }; a function gives a new one, or the same one
// when it changes nothing. Fields this code does not know (`projects` too) stay as they are stored.

import { machineOf } from "./archive.js";

export const NAME_MAX = 60;

const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const refOf = (e) => (isRecord(e) ? e.id : e);
const nameOn = (v) => (typeof v === "string" && v !== "" ? v : null);

export const cleanName = (name) => String(name ?? "").replace(/\s+/g, " ").trim();
const limitedName = (name) => [...cleanName(name)].slice(0, NAME_MAX).join("");

const foldersOf = (m) => m.record.root.filter(isRecord);
export const folderById = (m, id) => foldersOf(m).find((f) => f.id === id) ?? null;
export const parentOf = (m, id) => m.parents[id] ?? null;
// The folders right inside one (null: at the top), in order.
export const subfolders = (m, id) => foldersOf(m).filter((f) => parentOf(m, f.id) === id);
export const folderOf = (m, space) => foldersOf(m).find((f) => f.spaces.includes(space)) ?? null;
// The stored ids, in stored order.
export const storedSpaces = (m) => m.record.root.flatMap((e) => (isRecord(e) ? e.spaces : [e]));

// Folder `id` and the ones above it, the nearest first.
function lineOf(m, id) {
  const line = [];
  for (let f = folderById(m, id); f; f = folderById(m, parentOf(m, f.id))) line.push(f);
  return line;
}
export const pathOf = (m, id) => lineOf(m, id).map((f) => f.name).reverse().join(" / ");
// The folders that folder `id` can go into: its machine's, not itself nor one inside it.
export const homesOf = (m, id) => foldersOf(m).filter((f) => f.on === folderById(m, id)?.on && !lineOf(m, f.id).some((up) => up.id === id));
export const foldersOn = (m, on) => foldersOf(m).filter((f) => f.on === on);

// The links that hold: both folders there, on one machine, and no loop (the link that closes one goes).
function validParents(root, raw) {
  const byId = new Map(root.filter(isRecord).map((f) => [f.id, f]));
  const out = {};
  for (const [id, up] of Object.entries(isRecord(raw) ? raw : {})) {
    if (!byId.has(id) || !byId.has(up) || byId.get(id).on !== byId.get(up).on) continue;
    let at = up;
    while (at !== undefined && at !== id) at = out[at];
    if (at === undefined) out[id] = up;
  }
  return out;
}

// The stored values, repaired: what is malformed is dropped, a space listed twice stays where it is first, and a
// space of another machine than its folder's goes to the top, right after that folder.
export function readFolders(raw, parents) {
  const stored = isRecord(raw) ? raw : {};
  const spacesSeen = new Set(), ids = new Set();
  const isNew = (seen) => (id) => typeof id === "string" && id !== "" && !seen.has(id) && Boolean(seen.add(id));
  const newSpace = isNew(spacesSeen), newFolder = isNew(ids);
  const root = (Array.isArray(stored.root) ? stored.root : []).flatMap((e) => {
    if (!isRecord(e)) return newSpace(e) ? [e] : [];
    if (!newFolder(e.id)) return [];
    const spaces = (Array.isArray(e.spaces) ? e.spaces : []).filter(newSpace);
    const on = "on" in e || !spaces.length ? nameOn(e.on) : machineOf(spaces[0]);
    const folder = { ...e, name: typeof e.name === "string" && cleanName(e.name) ? e.name : "Folder", folded: Boolean(e.folded), on, spaces: spaces.filter((s) => machineOf(s) === on) };
    return [folder, ...spaces.filter((s) => machineOf(s) !== on)];
  });
  return { record: { ...stored, root, projects: stored.projects ?? {} }, parents: validParents(root, parents) };
}

export const foldersRecord = (m) => m.record;

const withRoot = (m, root, parents = m.parents) => ({ record: { ...m.record, root }, parents });
const editFolder = (m, id, patch) => withRoot(m, m.record.root.map((e) => (isRecord(e) && e.id === id ? { ...e, ...patch(e) } : e)));
const withoutLink = (parents, id) => Object.fromEntries(Object.entries(parents).filter(([k]) => k !== id));

// `list` with `item` at { start } | { before: ref } | { after: ref }; an unknown place is the end.
function inserted(list, item, { start, before, after } = {}) {
  const near = list.findIndex((e) => refOf(e) === (before ?? after));
  const at = start ? 0 : near < 0 ? list.length : before !== undefined ? near : near + 1;
  return [...list.slice(0, at), item, ...list.slice(at)];
}

export function addFolder(m, { id, name, on, parent, dest }) {
  const up = parent ? folderById(m, parent) : null;
  if (!cleanName(name) || (parent && !up)) return m;
  const folder = { id, name: limitedName(name), folded: false, on: up ? up.on : nameOn(on), spaces: [] };
  return withRoot(m, inserted(m.record.root, folder, dest), up ? { ...m.parents, [id]: up.id } : m.parents);
}

export const renameFolder = (m, id, name) => (cleanName(name) && folderById(m, id) ? editFolder(m, id, () => ({ name: limitedName(name) })) : m);
export const setFolded = (m, id, folded) => (folderById(m, id) ? editFolder(m, id, () => ({ folded })) : m);

// What the folder held takes its place, subfolders first as they are drawn. Nothing is closed.
export function removeFolder(m, id) {
  const gone = folderById(m, id);
  if (!gone) return m;
  const up = folderById(m, parentOf(m, id));
  const kids = subfolders(m, id);
  const root = m.record.root.filter((e) => !kids.includes(e)).flatMap((e) => {
    if (e === gone) return up ? kids : [...kids, ...gone.spaces];
    return up && e === up ? [{ ...up, spaces: [...gone.spaces, ...up.spaces] }] : [e];
  });
  const links = Object.entries(withoutLink(m.parents, id)).flatMap(([kid, p]) => (p !== id ? [[kid, p]] : up ? [[kid, up.id]] : []));
  return withRoot(m, root, Object.fromEntries(links));
}

// dest: { into: folderId | null } is the last one in that folder (null: at the top); { before } | { after } is beside a folder.
export function moveFolder(m, id, dest) {
  const folder = folderById(m, id);
  const near = dest.before ?? dest.after;
  if (!folder || near === id || (near !== undefined && !folderById(m, near))) return m;
  const parent = near === undefined ? dest.into ?? null : parentOf(m, near);
  if (parent !== null && !homesOf(m, id).some((f) => f.id === parent)) return m;
  const rest = m.record.root.filter((e) => e !== folder);
  const links = withoutLink(m.parents, id);
  return withRoot(m, inserted(rest, folder, dest), parent === null ? links : { ...links, [id]: parent });
}

// dest: { folder: folderId | null (the top), start | before | after }. A folder of another machine is refused.
export function moveSpace(m, space, dest) {
  const folder = dest.folder ? folderById(m, dest.folder) : null;
  if (dest.folder && folder?.on !== machineOf(space)) return m;
  const root = m.record.root.filter((e) => e !== space).map((e) => (isRecord(e) && e.spaces.includes(space) ? { ...e, spaces: e.spaces.filter((s) => s !== space) } : e));
  const out = withRoot(m, root);
  return folder ? editFolder(out, folder.id, (f) => ({ spaces: inserted(f.spaces, space, dest) })) : withRoot(m, inserted(root, space, dest));
}

// The spaces the store does not list go last at the top, as they are drawn: a place beside one of them needs them there.
export function listSpaces(m, ids) {
  const known = new Set(storedSpaces(m));
  const added = ids.filter((id) => !known.has(id));
  return added.length ? withRoot(m, [...m.record.root, ...added]) : m;
}

// Drops closed spaces, only on a machine whose layout is ready (one that is away still has spaces we cannot see).
export function pruneFolders(m, machineList, spaceList) {
  const ready = new Set(machineList.filter((k) => k.layout === "ready").map((k) => k.name ?? null));
  const open = new Set(spaceList.map((s) => s.id));
  const isGone = (id) => !open.has(id) && ready.has(machineOf(id));
  if (!storedSpaces(m).some(isGone)) return m;
  return withRoot(m, m.record.root.flatMap((e) => (isRecord(e) ? [{ ...e, spaces: e.spaces.filter((s) => !isGone(s)) }] : isGone(e) ? [] : [e])));
}
