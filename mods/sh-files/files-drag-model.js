// Files drag model (D1): what a press on a row drags, when it becomes a drag, and where a release drops it.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it. A drag is { items, at, moving, target }; paths are relative, "" is the root.
import { ordered, outermost } from "./files-selection-model.js";
import { dirOf, isInside } from "./files-path-model.js";

export const DRAG_PX = 4;

// A press on `path`: the whole selection (outermost drawn rows) when the row is in it, else the row alone.
export function press({ path, at, sel, drawn }) {
  const picked = sel.paths.includes(path) ? outermost(ordered(sel, drawn)) : [];
  return { items: picked.length ? picked : [path], at, moving: false, target: null };
}

// A press that moves 4 px or more (on one axis) is a drag; less stays a click.
export function moved(drag, at) {
  if (!drag || drag.moving) return drag;
  const far = Math.abs(at.x - drag.at.x) >= DRAG_PX || Math.abs(at.y - drag.at.y) >= DRAG_PX;
  return far ? { ...drag, moving: true } : drag;
}

// The folder a drop on a row goes to: the folder itself, or the folder of a file.
export const targetOf = (row) => (row.dir ? row.path : dirOf(row.path));

// `target`: a folder path, "" for the root, null for outside the tree.
export const aimed = (drag, target) => ({ ...drag, target });

// Not into an item or below it, and not where every item already is.
export function canLand(items, dir) {
  if (typeof dir !== "string" || !items.length) return false;
  if (items.some((item) => isInside(dir, item))) return false;
  return items.some((item) => dirOf(item) !== dir);
}

// The end of a press: what to drop, and whether it was a drag (so the click that follows is dropped).
export function released(drag) {
  if (!drag) return { drop: null, wasDrag: false };
  const drop = drag.moving && canLand(drag.items, drag.target) ? { items: drag.items, dir: drag.target } : null;
  return { drop, wasDrag: drag.moving === true };
}
