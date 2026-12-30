// The sections of a module card: sizes, collapsed, hidden and maximized (ADR-0008, AC-B2-UI-4 and 5). Canonical copy: lib/sections.js.
// Each module mod carries a byte-identical copy (`npm run lint` checks it).
// Pure: no imports. A module keeps one record in shared() under sectionsKey(module): ids and numbers only, never file text.
// The record is read in render and written only at the end of a gesture. A press that must move sizes adds 1 to `epoch`,
// which is part of the group id, so the stored sizes apply again as initial sizes (Herdr keeps panel sizes per group id).
// spec = [{ id, title, size, shown, collapsed? }]: `size` is the default px (null = takes the rest), `shown: false` starts hidden,
// the optional `collapsed: true` starts the section collapsed to its header (only a literal true counts).

// 84 = the header (28) plus two rows.
export const SECTION = { header: 28, min: 84, chevron: 12 };

export const sectionsKey = (module) => `slate-herdr.sections.${module}`;

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const idsOf = (spec) => spec.map((s) => s.id);
const shownIds = (state, spec) => idsOf(spec).filter((id) => !state.hidden.includes(id));

function defaultsOf(spec) {
  const sizes = {};
  for (const s of spec) if (finite(s.size) && s.size >= 0) sizes[s.id] = s.size;
  return { v: 1, sizes, collapsed: spec.filter((s) => s.collapsed === true).map((s) => s.id), hidden: spec.filter((s) => !s.shown).map((s) => s.id), max: null, before: null, epoch: 0 };
}

// Keeps the ids of `list` that the spec knows, once each, in the stored order.
const knownIds = (list, ids) => (Array.isArray(list) ? list.filter((id, i) => typeof id === "string" && ids.includes(id) && list.indexOf(id) === i) : null);

// Keeps the stored size of every known id; a missing or unusable one falls back to `fallback`.
function sizesOf(raw, spec, fallback) {
  const sizes = {};
  for (const s of spec) {
    const stored = isObject(raw) ? raw[s.id] : undefined;
    if (finite(stored) && stored >= 0) sizes[s.id] = stored;
    else if (fallback && finite(s.size) && s.size >= 0) sizes[s.id] = s.size;
  }
  return sizes;
}

// The record as stored, or the defaults. Damaged, old, foreign or hostile input gives the defaults and never throws.
export function readSections(raw, spec) {
  try {
    if (!isObject(raw) || raw.v !== 1) return defaultsOf(spec);
    const ids = idsOf(spec);
    const defaults = defaultsOf(spec);
    let hidden = knownIds(raw.hidden, ids) ?? defaults.hidden;
    if (ids.every((id) => hidden.includes(id))) hidden = [];
    const collapsed = knownIds(raw.collapsed, ids) ?? defaults.collapsed;
    const max = typeof raw.max === "string" && ids.includes(raw.max) && !hidden.includes(raw.max) ? raw.max : null;
    const stored = raw.before;
    const before = max !== null && isObject(stored) && isObject(stored.sizes) && Array.isArray(stored.collapsed)
      ? { sizes: sizesOf(stored.sizes, spec, false), collapsed: knownIds(stored.collapsed, ids) }
      : null;
    return {
      v: 1,
      sizes: sizesOf(raw.sizes, spec, true),
      collapsed,
      hidden,
      max,
      before,
      epoch: Number.isInteger(raw.epoch) && raw.epoch >= 0 ? raw.epoch : 0,
    };
  } catch {
    return defaultsOf(spec);
  }
}

const bumped = (state, change) => ({ ...state, ...change, epoch: state.epoch + 1 });

// Collapse or open one section. Any maximize ends.
export function toggleCollapsed(state, id) {
  const collapsed = state.collapsed.includes(id) ? state.collapsed.filter((c) => c !== id) : [...state.collapsed, id];
  return bumped(state, { collapsed, max: null, before: null });
}

// Hide or show one section. Hiding the last shown section is refused with null (something is always drawn).
export function toggleHidden(state, id, spec) {
  if (!idsOf(spec).includes(id)) return state;
  if (state.hidden.includes(id)) return bumped(state, { hidden: state.hidden.filter((h) => h !== id) });
  if (shownIds(state, spec).length <= 1) return null;
  const hidden = [...state.hidden, id];
  if (state.max !== id) return bumped(state, { hidden });
  // The maximized section goes away: the others come back as they were before.
  return bumped(state, { hidden, max: null, before: null, sizes: state.before?.sizes ?? state.sizes, collapsed: state.before?.collapsed ?? state.collapsed });
}

// Maximize one section (every other shown section collapses) or, on the second press, restore what was before.
export function toggleMax(state, id, spec) {
  if (state.max === id) {
    return bumped(state, { max: null, before: null, sizes: state.before?.sizes ?? state.sizes, collapsed: state.before?.collapsed ?? state.collapsed });
  }
  if (!shownIds(state, spec).includes(id)) return state;
  const before = state.max !== null && state.before ? state.before : { sizes: { ...state.sizes }, collapsed: [...state.collapsed] };
  return bumped(state, { max: id, before, collapsed: shownIds(state, spec).filter((s) => s !== id) });
}

// Reveal one section for a click: a Maximize on another section ends (the sizes from before come back), then a hidden or
// collapsed section opens. One epoch change for all of it. Nothing to do (open, or itself maximized) returns the same object.
export function ensureOpen(state, id) {
  if (state.max === id) return state;
  const ends = state.max !== null;
  if (!ends && !state.hidden.includes(id) && !state.collapsed.includes(id)) return state;
  const base = ends ? { sizes: state.before?.sizes ?? state.sizes, collapsed: state.before?.collapsed ?? state.collapsed } : state;
  return bumped(state, {
    max: null, before: null, sizes: base.sizes,
    hidden: state.hidden.filter((h) => h !== id),
    collapsed: base.collapsed.filter((c) => c !== id),
  });
}

// The end of a drag: `sizes` is the on_resize array, one px per drawn panel in order. Each open panel keeps its px
// (never under the minimum). A wrong-length or non-finite array changes nothing. No epoch change. `empty`: the ones foldEmpty drew folded.
export function applyResize(state, spec, sizes, empty = []) {
  const drawn = shownIds(state, spec);
  if (!Array.isArray(sizes) || sizes.length !== drawn.length || !sizes.every(finite)) return state;
  const next = { ...state.sizes };
  drawn.forEach((id, i) => { if (!state.collapsed.includes(id) && !empty.includes(id)) next[id] = Math.max(SECTION.min, sizes[i]); });
  return { ...state, sizes: next };
}

// A maximized section that is empty gives the others back. A press, a drag and "is it open" start from this state, the one that is drawn.
export function endEmptyMax(state, empty) {
  if (!empty.includes(state.max)) return state;
  return { ...state, max: null, before: null, sizes: state.before?.sizes ?? state.sizes, collapsed: state.before?.collapsed ?? state.collapsed };
}

// The state to draw when the sections `empty` have nothing in them: folded to the header, whatever the record says. It is never stored, so
// a section opens as the person left it when something comes. What is folded is part of `epoch`, so the sizes apply again.
export function foldEmpty(state, empty) {
  if (!empty.length) return state;
  const from = endEmptyMax(state, empty), folded = empty.filter((id) => !from.collapsed.includes(id) && !from.hidden.includes(id));
  const changed = folded.length > 0 || from.max !== state.max;
  return { ...from, empty, collapsed: [...from.collapsed, ...folded], epoch: changed ? `${state.epoch}-${folded.join("-")}` : state.epoch };
}

// The drawn panels in spec order. Collapsed = the header only (28 to 28). The last open panel has no size: it takes the rest.
export function panelsOf(state, spec) {
  const rows = spec.filter((s) => !state.hidden.includes(s.id)).map((s) => {
    const collapsed = state.collapsed.includes(s.id);
    if (collapsed) return { id: s.id, title: s.title, collapsed, size: SECTION.header, min: SECTION.header, max: SECTION.header };
    const stored = finite(state.sizes[s.id]) ? state.sizes[s.id] : s.size;
    return { id: s.id, title: s.title, collapsed, size: finite(stored) ? Math.max(SECTION.min, stored) : null, min: SECTION.min, max: null };
  });
  const open = rows.filter((r) => !r.collapsed);
  if (open.length) open[open.length - 1].size = null;
  return rows;
}

// The bodies of the sections that are drawn open: `views[id]()` builds one, so a collapsed or hidden section costs nothing.
export const openBodies = (state, spec, views) => Object.fromEntries(panelsOf(state, spec).filter((p) => !p.collapsed).map((p) => [p.id, views[p.id]()]));

export const groupId = (module, state) => `${module}-stack-${state.epoch}`;
