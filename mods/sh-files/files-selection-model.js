// Portions derived from herdr-powertools (Stefano Ginella), commit 2ea33a149f09506cf113e819321f73fb19b4bb74, Apache-2.0; modified (see NOTICE).
// Files selection model (D1): the rows picked in the tree, the keyboard cursor and the keys of the tree.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it. Every function gives a new selection (or the same one when nothing changed).
// sel = { root, paths, anchor, cursor }; `drawn` = the paths of the rows drawn now, in order.

const NONE = { type: "none" };

export const emptySelection = (root) => ({ root, paths: [], anchor: null, cursor: null });

// The selection of this place; another place (space or folder) starts empty.
export const forRoot = (sel, root) => (sel?.root === root ? sel : emptySelection(root));

// A plain click: that row alone, the anchor and the cursor.
export const clickRow = (sel, path) => ({ ...sel, paths: [path], anchor: path, cursor: path });

// Command click: the row in or out. With nothing picked yet, the anchor row joins (a click, then a command click, picks both).
export function toggleRow(sel, path) {
  const has = sel.paths.includes(path);
  let paths = has ? sel.paths.filter((p) => p !== path) : [...sel.paths, path];
  if (!has && !sel.paths.length && sel.anchor && sel.anchor !== path) paths = [sel.anchor, path];
  return { ...sel, paths, anchor: path, cursor: path };
}

// Shift click: the drawn rows from the anchor to `path`, both ends. An anchor that is not drawn gives `path` alone.
export function rangeTo(sel, drawn, path) {
  const to = drawn.indexOf(path);
  if (to < 0) return sel;
  const from = sel.anchor === null ? -1 : drawn.indexOf(sel.anchor);
  if (from < 0) return { ...sel, paths: [path], anchor: path, cursor: path };
  return { ...sel, paths: drawn.slice(Math.min(from, to), Math.max(from, to) + 1), cursor: path };
}

// Drops what is not drawn (paths, anchor, cursor); the same object when nothing went.
export function prune(sel, drawn) {
  const shown = new Set(drawn);
  const paths = sel.paths.filter((p) => shown.has(p));
  const anchor = sel.anchor !== null && shown.has(sel.anchor) ? sel.anchor : null;
  const cursor = sel.cursor !== null && shown.has(sel.cursor) ? sel.cursor : null;
  if (paths.length === sel.paths.length && anchor === sel.anchor && cursor === sel.cursor) return sel;
  return { ...sel, paths, anchor, cursor };
}

// The selected paths in drawn order; a path that is not drawn does not act.
export function ordered(sel, drawn) {
  const picked = new Set(sel.paths);
  return drawn.filter((p) => picked.has(p));
}

// Without the paths below another path of the list (`src-old` is not below `src`).
export function outermost(paths) {
  const all = new Set(paths);
  const below = (path) => {
    for (let cut = path.lastIndexOf("/"); cut > 0; cut = path.lastIndexOf("/", cut - 1)) if (all.has(path.slice(0, cut))) return true;
    return false;
  };
  return paths.filter((p) => !below(p));
}

// A right click: a row of 2 or more picked rows keeps them; any other row becomes the selection.
export function menuSelection(sel, path) {
  if (sel.paths.length >= 2 && sel.paths.includes(path)) return { sel, multi: true };
  return { sel: clickRow(sel, path), multi: false };
}

// The cursor moves by `delta` and stops at the ends. Extend (shift) grows the range from the anchor; else the row becomes the selection.
export function stepCursor(sel, drawn, delta, extend) {
  if (!drawn.length) return sel;
  const at = sel.cursor === null ? -1 : drawn.indexOf(sel.cursor);
  const next = at < 0 ? (delta > 0 ? 0 : drawn.length - 1) : Math.min(drawn.length - 1, Math.max(0, at + delta));
  return extend ? rangeTo(sel, drawn, drawn[next]) : clickRow(sel, drawn[next]);
}

// A key of the tree -> one action. Only a tree that has the keyboard, with no card open, acts; a drag listens to Escape only.
// The keys are a table of handlers (as the keys of Search and Git are); a name that is not in it does nothing.
const KEYS = {
  up: (now, drawn) => ({ type: "select", sel: stepCursor(now, drawn, -1, false) }),
  down: (now, drawn) => ({ type: "select", sel: stepCursor(now, drawn, 1, false) }),
  "shift-up": (now, drawn) => ({ type: "select", sel: stepCursor(now, drawn, -1, true) }),
  "shift-down": (now, drawn) => ({ type: "select", sel: stepCursor(now, drawn, 1, true) }),
  enter: (_now, _drawn, row) => (row ? { type: "activate", path: row.path, dir: Boolean(row.dir) } : NONE),
  right: (_now, _drawn, row) => (row?.dir && !row.open ? { type: "open", path: row.path } : NONE),
  left: (_now, _drawn, row) => (row?.dir && row.open ? { type: "close", path: row.path } : NONE),
  escape: (now) => ({ type: "select", sel: { ...now, paths: [] } }),
  "cmd-z": () => ({ type: "undo" }),
};

export function treeKey({ keystroke, sel, rows, focused, card, dragging } = {}) {
  if (focused !== true || card || typeof keystroke !== "string") return NONE;
  if (dragging) return keystroke === "escape" ? { type: "cancel-drag" } : NONE;
  if (!Object.hasOwn(KEYS, keystroke)) return NONE;
  const list = Array.isArray(rows) ? rows : [];
  const now = sel ?? emptySelection(null);
  return KEYS[keystroke](now, list.map((r) => r.path), list.find((r) => r.path === now.cursor));
}
