// Rail button order (Wave B3, AC-B3-RAIL-1, 4). Pure: the caller reads and stores the value (setShared only).
export const RAIL_ORDER_KEY = "slate-herdr.rail-order";
export const DEFAULT_ORDER = ["files", "search", "changes", "git", "vault", "subagents"];

// The 40 px rail: buttons 32 px, 4 px gap, 8 px of padding above the first one and at the right. With the 8 px gutter of the panel at the
// left, the buttons sit in the middle of the strip. The gap under a button belongs to it.
export const RAIL_GEOMETRY = { width: 40, top: 8, button: 32, pitch: 36 };

// Known ids in stored order, then the missing ids in default order. Unknown and repeated ids are dropped; ids not in `present` are skipped.
export function readRailOrder(stored, present = DEFAULT_ORDER) {
  const list = Array.isArray(stored) ? stored : [];
  const seen = new Set();
  const out = [];
  for (const id of [...list, ...DEFAULT_ORDER]) {
    if (typeof id !== "string" || seen.has(id) || !DEFAULT_ORDER.includes(id)) continue;
    seen.add(id);
    if (present.includes(id)) out.push(id);
  }
  return out;
}

// The order to store (ADR-0022): the known ids of `stored` in stored order (kept even when not in `present`), then the ids of `present`
// that are not stored, in default order. A new array; unknown and repeated ids are dropped.
export function storedOrder(stored, present = DEFAULT_ORDER) {
  const list = Array.isArray(stored) ? stored : [];
  const seen = new Set();
  const out = [];
  for (const id of list) {
    if (typeof id !== "string" || seen.has(id) || !DEFAULT_ORDER.includes(id)) continue;
    seen.add(id);
    out.push(id);
  }
  for (const id of DEFAULT_ORDER) if (!seen.has(id) && present.includes(id)) out.push(id);
  return out;
}

// Herdsidian moveTab rule: remove `from`, insert it at the index `to` had. A new array; unknown ids change nothing.
export function moveRail(order, from, to) {
  const next = [...order];
  const a = next.indexOf(from), b = next.indexOf(to);
  if (a < 0 || b < 0 || a === b) return next;
  next.splice(a, 1);
  next.splice(b, 0, from);
  return next;
}

// The slot index of the module button under `local` (relative to the rail root); -1 outside the rail or past the last module.
export function railTarget(local, count) {
  const { width, top, pitch } = RAIL_GEOMETRY;
  if (!local || !Number.isFinite(local.x) || !Number.isFinite(local.y)) return -1;
  if (local.x < 0 || local.x > width || local.y < top) return -1;
  const i = Math.floor((local.y - top) / pitch);
  return i < count ? i : -1;
}
