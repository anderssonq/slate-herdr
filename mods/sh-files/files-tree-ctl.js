// Files module, the pointer and the keys of the tree (plan D1.1 (d) and (j), ADR-0019). Each handler reads the selection or the drag, asks a
// pure model what comes next, and starts an action of files-actions.js. `view` is the copy of the module that was touched; its drag is its own.
// Order of a release (probe P-D1-3): the window mouse_up, then the row click, only on the row that was pressed. On a move the window comes
// first, then the row under the pointer: so the window move says "outside" and the row says "here".
import { layout, settings } from "herdr";
import { panelState } from "./panel.js";
import { openMenu } from "./menu-view.js";
import { treeRows } from "./files-model.js";
import { treeMenu } from "./files-menu-model.js";
import { isInside, leafOf } from "./files-path-model.js";
import { clickRow, forRoot, menuSelection, ordered, outermost, prune, rangeTo, toggleRow, treeKey } from "./files-selection-model.js";
import { aimed, canLand, moved, press, released, targetOf } from "./files-drag-model.js";
import { intoItselfWord } from "./files-ops-model.js";
import { MOD, startMove, startUndo, state, ui } from "./files-actions.js";

const drawn = (view) => view.rows.map((row) => row.path);

// The selection of the space and the folder this copy shows; another one starts empty (AC-D1-SEL-4, R106).
function selection(view) {
  state.selection = forRoot(state.selection, JSON.stringify([view.space, view.context.key]));
  return state.selection;
}

// The rows to draw. A picked row that is not drawn any more leaves the selection; before the first listing there is nothing to compare with.
export function drawRows(view, dark) {
  const sel = selection(view);
  const { cwd, remote } = view.context;
  view.rows = !cwd || remote ? [] : treeRows({
    root: cwd, entries: view.entries, folders: view.tree.folders, selected: view.tree.selected, marks: view.marks, ignored: view.ignored,
    picked: sel.paths, cursor: sel.cursor, dark,
  });
  if (view.entries.size) state.selection = prune(sel, drawn(view));
  return view.rows;
}

export function treeTitle() {
  const { length } = state.selection.paths;
  return length > 1 ? `Tree · ${length} selected` : "Tree";
}

// ---- click ----

export function pickRow(view, path) {
  state.selection = clickRow(selection(view), path);
}

// A plain click or Enter: a folder opens or closes, a file opens in the Preview, and the row is the selection. While the card about unsaved
// edits is open the file is not open yet: its row is picked with the answer (proceed in main.js).
function activate(view, path, dir, cx) {
  if (dir) view.toggle(path, cx);
  else view.select(path, cx);
  if (dir || !view.asking) pickRow(view, path);
}

function click(view, path, dir, e, cx) {
  const ended = view.dropClick === path;
  view.dropClick = null;
  if (ended) return;
  const keys = e?.modifiers;
  if (!keys?.platform && !keys?.shift) { activate(view, path, dir, cx); return; }
  const sel = selection(view);
  state.selection = keys.platform ? toggleRow(sel, path) : rangeTo(sel, drawn(view), path);
  cx.notify();
}

// ---- drag ----
// view.drag = the drag of files-drag-model.js plus `path` (the pressed row) and `over` (the row under the pointer, "" = the area below the
// rows, null = none yet for this move). view.dropClick = the row whose next click only ends a drag.
// A target stays marked between the window move and the row move of one step, so a drag on one row asks for no redraw (R115); only a target
// with an `over` of the last move counts at the release. Two window moves with no row between them: the pointer is outside.

function pressRow(view, row, e, cx) {
  view.dropClick = null;
  view.drag = { ...press({ path: row.path, at: e.position, sel: selection(view), drawn: drawn(view) }), path: row.path, over: null };
  cx.notify();
}

function stopDrag(view) {
  const { path, over } = view.drag;
  if (over === null || over === path) view.dropClick = path;
  view.drag = null;
}

function moveWindow(view, e, cx) {
  if (!view.drag) return;
  // The release happened where the window could not see it.
  if (e.pressed_button !== "left") { view.drag = null; cx.notify(); return; }
  const next = moved(view.drag, e.position);
  redraw(view, { ...(next.over === null ? aimed(next, null) : next), over: null }, cx);
}

// `row` null is the area below the rows: the root.
function moveOver(view, row, cx) {
  if (!view.drag?.moving) return;
  redraw(view, { ...aimed(view.drag, row ? targetOf(row) : ""), over: row ? row.path : "" }, cx);
}

// The next state of the drag; only a change that is drawn asks for a redraw.
function redraw(view, next, cx) {
  const { moving, target } = view.drag;
  view.drag = next;
  if (next.moving !== moving || next.target !== target) cx.notify();
}

function release(view, cx) {
  if (!view.drag) return;
  const drag = view.drag.over === null ? aimed(view.drag, null) : view.drag;
  const { drop, wasDrag } = released(drag);
  if (!wasDrag) { view.drag = null; return; }
  stopDrag(view);
  const own = drop || !drag.target ? null : drag.items.find((item) => isInside(drag.target, item));
  if (own) ui.notice = intoItselfWord("move", leafOf(own));
  cx.notify();
  if (drop) startMove(view, drop, cx);
}

// ---- keys ----

function keyDown(view, e, cx) {
  const action = treeKey({
    keystroke: e.keystroke, sel: selection(view), rows: view.rows, focused: view.treeFocus.is_focused() === true,
    card: Boolean(view.asking || ui.confirm || ui.renaming || ui.naming), dragging: Boolean(view.drag?.moving),
  });
  if (action.type === "none") return;
  cx.stop_propagation();
  switch (action.type) {
    case "select":
      state.selection = action.sel;
      scrollToCursor(view);
      break;
    case "activate": activate(view, action.path, action.dir, cx); break;
    case "open":
    case "close": view.toggle(action.path, cx); break;
    case "undo": startUndo(view, cx); break;
    case "cancel-drag": stopDrag(view); break;
    default: break;
  }
  cx.notify();
}

function scrollToCursor(view) {
  const at = view.rows.findIndex((row) => row.path === state.selection.cursor);
  if (at >= 0) view.treeScroll.scroll_to_item(at);
}

// ---- right click ----

// A row of 2 or more picked rows opens the menu of all of them, without the items inside a picked folder; another row becomes the selection.
// When one folder holds all the other picked rows, the menu is the one of that folder.
function openTreeMenu(view, row, event, cx) {
  view.menuAt = { pointer: event?.position, viewport: globalThis.window?.viewport_size?.(), zoom: settings()?.zoom };
  let picked = [];
  if (!row.root) {
    const menu = menuSelection(selection(view), row.path);
    state.selection = menu.sel;
    if (menu.multi) {
      const paths = new Set(outermost(ordered(menu.sel, drawn(view))));
      picked = view.rows.filter((r) => paths.has(r.path)).map(({ path, dir }) => ({ path, dir }));
    }
  }
  const { cwd, remote } = view.context;
  const one = picked.length === 1 ? picked[0] : { path: row.path, dir: row.dir, root: row.root };
  const menu = treeMenu({
    row: one, root: cwd, remote: Boolean(remote), picked, modules: panelState(layout()).modules,
    repo: view.repo, changed: view.repo === undefined ? undefined : Boolean(view.marks[`${cwd}/${one.path}`]),
  });
  openMenu(event, cx, { mod: MOD, items: menu.items, target: menu.target, texts: menu.texts });
  cx.notify();
}

// What treeArea (files-tree-view.js) draws and calls for this copy.
export function treeHandlers(view) {
  const { drag } = view;
  const moving = Boolean(drag?.moving);
  return {
    focus: view.treeFocus,
    focused: view.treeFocus.is_focused() === true,
    scroll: view.treeScroll,
    pressed: Boolean(drag),
    dragged: new Set(moving ? drag.items : []),
    target: moving && canLand(drag.items, drag.target) ? drag.target : null,
    onToggle: (path, cx, e) => click(view, path, true, e, cx),
    onSelect: (path, cx, e) => click(view, path, false, e, cx),
    onMenu: (row, e, cx) => openTreeMenu(view, row, e, cx),
    onPress: (row, e, cx) => pressRow(view, row, e, cx),
    onOver: (row, cx) => moveOver(view, row, cx),
    onMove: (e, cx) => moveWindow(view, e, cx),
    onRelease: (cx) => release(view, cx),
    onKey: (e, cx) => keyDown(view, e, cx),
  };
}
