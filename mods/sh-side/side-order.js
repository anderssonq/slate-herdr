// The order of the Spaces list, the pure part: what is drawn, the real order that follows from it, and where a drag lands.
// rows = [{ w: space, i: its real place, tree }], a worktree row (tree: true) right after its main checkout's.
// folders = a model of side-folders.js; archived = the store of archive.js.

import { machineOf } from "./archive.js";
import { folderById, folderOf, foldersOn, listSpaces, parentOf, storedSpaces, subfolders } from "./side-folders.js";

const machineOfRow = (row) => row.w.machine ?? null;

// Sorts rows by their place in the store; one the store does not list comes after, by its real place, and the archived ones last.
// A repo's worktrees go under the first of its spaces in this order, so that does not depend on the real order set from it.
export function storedOrder(folders, archived) {
  const places = new Map(storedSpaces(folders).map((id, at) => [id, at]));
  const hidden = new Set(archived.spaces);
  const place = ({ w, i }) => places.get(w.id) ?? places.size + i;
  return (a, b) => Number(hidden.has(a.w.id)) - Number(hidden.has(b.w.id)) || place(a) - place(b);
}

// What moves as one: a row with the worktree rows under it. A worktree whose main is archived stands alone.
function groupsOf(rows, archived) {
  const hidden = new Set(archived.spaces);
  const groups = [];
  let main = null;
  for (const row of rows) {
    if (!row.tree) main = null;
    if (hidden.has(row.w.id)) continue;
    if (row.tree && main) { main.kids.push(row); continue; }
    const group = { row: { ...row, tree: false }, kids: [] };
    if (!row.tree) main = group;
    groups.push(group);
  }
  return groups;
}

export function archivedRows(rows, archived) {
  const hidden = new Set(archived.spaces);
  return rows.filter((row) => hidden.has(row.w.id)).map((row) => ({ ...row, tree: false }));
}

// The drawn list of one machine, top to bottom. A folder item also has its `name` and `held`, the rows in it at every level.
export function sideTree({ rows, folders, archived, machine }) {
  const loose = new Map(groupsOf(rows, archived).filter((g) => machineOfRow(g.row) === machine).map((g) => [g.row.w.id, g]));
  const take = (id, depth) => {
    const group = loose.get(id);
    loose.delete(id);
    return group ? [group.row, ...group.kids].map((row) => ({ type: "space", row, depth })) : [];
  };
  const build = (folder, depth) => {
    const subs = subfolders(folders, folder.id).map((f) => build(f, depth + 1));
    const own = folder.spaces.flatMap((id) => take(id, depth + 1));
    const held = [...subs.flatMap((s) => s.held), ...own.map((item) => item.row)];
    const shown = folder.folded
      ? held.filter((row) => row.w.active).map((row) => ({ type: "space", row, depth: depth + 1 }))
      : [...subs.flatMap((s) => s.items), ...own];
    const head = { type: "folder", id: folder.id, name: folder.name, depth, folded: folder.folded, count: held.length, needs: held.some((row) => row.w.status === "blocked"), held };
    return { held, items: [head, ...shown] };
  };
  const listed = folders.record.root.flatMap((e) => {
    if (typeof e === "string") return take(e, 0);
    return e.on === machine && parentOf(folders, e.id) === null ? build(e, 0).items : [];
  });
  const rest = [...loose.values()].sort((a, b) => a.row.i - b.row.i);
  return [...listed, ...rest.flatMap((g) => take(g.row.w.id, 0))];
}

// Every row of a drawn list in order, also the ones inside a folded folder.
export const treeRows = (items) => [...new Set(items.flatMap((item) => (item.type === "folder" ? item.held : [item.row])))];

// Every space id in the real order: this computer, then the others by name; the archived ones last in their machine's block.
// `trees`: machine name -> its sideTree, when it is built already.
export function sideOrder({ rows, folders, archived, machines, trees = new Map() }) {
  const names = machines.map((m) => m.name ?? null);
  const away = archivedRows(rows, archived);
  return [null, ...names.filter((name) => name !== null).sort()].flatMap((machine) => {
    const drawn = treeRows(trees.get(machine) ?? sideTree({ rows, folders, archived, machine }));
    return [...drawn, ...away.filter((row) => machineOfRow(row) === machine)].map((row) => row.w.id);
  });
}

// A drop takes the place of what it lands on: after it when it comes from above it in the same list, else before it.
const beside = (list, from, to) => (list.includes(from) && list.indexOf(from) < list.indexOf(to) ? "after" : "before");

// Where a drag lands: null (refused) or { dest, edge }. `dest` is for moveSpace or moveFolder; `edge` ("into", "before",
// "after") is how the place is marked. A worktree row counts as its main; another machine is refused.
export function dropTarget({ source, over, rows, folders, archived }) {
  if (source.kind === "folder") {
    const from = folderById(folders, source.id), to = over.kind === "folder" ? folderById(folders, over.id) : null;
    if (!from || !to || from === to || from.on !== to.on || parentOf(folders, from.id) !== parentOf(folders, to.id)) return null;
    const edge = beside(foldersOn(folders, to.on), from, to);
    return { dest: { [edge]: to.id }, edge };
  }
  const groups = groupsOf(rows, archived);
  if (!groups.some((g) => g.row.w.id === source.id)) return null;
  if (over.kind === "folder") {
    return folderById(folders, over.id)?.on === machineOf(source.id) ? { dest: { folder: over.id }, edge: "into" } : null;
  }
  const to = groups.find((g) => [g.row, ...g.kids].some((row) => row.w.id === over.id))?.row.w.id;
  if (to === undefined || to === source.id || machineOf(to) !== machineOf(source.id)) return null;
  const listed = listSpaces(folders, rows.map((row) => row.w.id));
  const folder = folderOf(listed, to);
  const edge = beside(folder ? folder.spaces : listed.record.root, source.id, to);
  return { dest: { folder: folder?.id ?? null, [edge]: to }, edge };
}
