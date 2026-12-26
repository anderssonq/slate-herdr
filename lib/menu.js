// The right-click menu of a module (ADR-0010): size, place, and the one request a row posts. Canonical copy: lib/menu.js.
// Each module mod carries a byte-identical copy (`npm run lint` checks it).
// Pure: no imports. The popup itself is lib/menu-view.js. A request holds ids and paths, never file text.
// Items: { id, label, disabled, checked, local }. `disabled` is the reason text, `local` = the popup does it itself (a copy).

export const MENU = { width: 200, row: 28, pad: 8, margin: 8 };
export const MENU_KEY = "slate-herdr.menu";
// A request is run only while it is younger than this (shared() is persisted).
const FRESH_MS = 5000;

const finite = (n) => typeof n === "number" && Number.isFinite(n);

// The size the popup is opened with: the width is fixed, every row adds 28 px.
export const menuSize = (items) => ({ width: MENU.width, height: (Array.isArray(items) ? items.length : 0) * MENU.row + MENU.pad });

// Where the popup opens. `at` is in window pixels at every zoom, but the surface grows with zoom, so only the room
// the menu needs is scaled; the size it reports is not. An unknown pointer or window gives "pointer".
/**
 * @param {{ width: number, height: number }} size @param {any} [zoom]
 * @returns {{ at: "pointer" | { x: number, y: number }, width: number, height: number }}
 */
export function placeAt(pointer, size, viewport, zoom = 1) {
  const { width, height } = size;
  const vw = viewport?.width, vh = viewport?.height;
  if (!finite(pointer?.x) || !finite(pointer?.y) || !finite(vw) || !finite(vh)) return { at: "pointer", width, height };
  const z = finite(zoom) && zoom > 0 ? zoom : 1;
  const place = (p, room, view) => Math.max(MENU.margin, Math.min(p, view - room - MENU.margin));
  return { at: { x: place(pointer.x, width * z, vw), y: place(pointer.y, height * z, vh) }, width, height };
}

let sequence = 0;

// The one request a popup row posts for its module: `op` is the row id, `target` names what the row acts on.
export function menuRequest({ mod, op, target, now }) {
  sequence += 1;
  const id = `m${now}-${sequence.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return { id, at: now, mod, op, target };
}

// The request, when this module may run it now: it names this module, is younger than 5 s (and not from the future)
// and was not handled before. `handled` is a Set of ids (or one id, or none). Anything else is null; it never throws.
export function pendingMenu(request, opts) {
  try {
    const { mod, handled, now } = opts ?? {};
    if (typeof request !== "object" || request === null || Array.isArray(request)) return null;
    const { id, at, op } = request;
    if (typeof id !== "string" || !id || typeof op !== "string" || !op) return null;
    if (typeof mod !== "string" || request.mod !== mod) return null;
    if (!finite(at) || !finite(now)) return null;
    const age = now - at;
    if (age < 0 || age >= FRESH_MS) return null;
    if (handled instanceof Set ? handled.has(id) : handled === id) return null;
    return request;
  } catch {
    return null;
  }
}
