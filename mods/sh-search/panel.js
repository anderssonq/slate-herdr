// Rail routing (plan 2.4). Pure: state is read from layout(); commands are layout.select/show/hide/resize/toggle.
// Where the rail keeps the size the side panel had before it went full width.
export const FULL_KEY = "slate-herdr.full";
const PANEL = "side-panel";
const BODY = "side-body";
const WORK = "work";
const DEFAULT_PX = 348;
const MIN_PX = 280;
const MAX_PX = 10000;
const GUTTER = "side-gutter-left";

const find = (node, id) => {
  if (!node || typeof node !== "object") return undefined;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const hit = find(child, id);
    if (hit) return hit;
  }
  return undefined;
};

export function panelState(tree) {
  const panel = find(tree, PANEL);
  const body = find(tree, BODY);
  const work = find(tree, WORK);
  const px = panel?.size?.px;
  return {
    hidden: panel?.hidden === true,
    active: body?.active,
    modules: (body?.children ?? []).map((c) => c.id),
    full: work?.hidden === true,
    gutter: find(tree, GUTTER) !== undefined,
    px: typeof px === "number" ? px : undefined,
  };
}

/** @typedef {[name: string, args: Record<string, unknown>]} Command */
/** @returns {Command} */
const hide = () => ["layout.hide", { id: PANEL }];
/** @returns {Command} */
const show = () => ["layout.show", { id: PANEL }];
/** @param {string} child @returns {Command} */
const select = (child) => ["layout.select", { stack: BODY, child }];

/** @returns {Command[]} */
export function routeModule(state, want, record) {
  if (typeof want !== "string" || !state.modules.includes(want)) return [];
  if (state.hidden) return [select(want), show()];
  if (state.active === want) return state.full ? routeToggle(state, record) : [hide()];
  return [select(want)];
}

// Commands plus whether the caller clears the full record (the work area is back).
export function moduleCommands(state, want, record) {
  const commands = routeModule(state, want, record);
  const leaves = state.full && !state.hidden && state.active === want && state.modules.includes(want);
  return { commands, clearFull: leaves };
}

const clamp = (n) => Math.min(MAX_PX, Math.max(MIN_PX, n));

// The window buttons sit over the header when full width hides the left sidebar (macOS, no title bar).
export function headerInset(o) {
  const floor = 16;
  if (!o || !o.full || !o.sidebarHidden || o.platform !== "macos" || o.titlebar !== "none" || o.fullscreen) return floor;
  const left = o.lights?.[0];
  if (!Number.isFinite(left)) return floor;
  const zoom = Number.isFinite(o.zoom) && o.zoom > 0 ? o.zoom : 1;
  return Math.max(floor, (left + 64) / zoom);
}

/** @returns {{ commands: Command[], record: { px: number } | null }} */
export function routeFull(state, record) {
  if (!state.full) {
    const px = state.px ?? DEFAULT_PX;
    return {
      commands: [
        ...(state.hidden ? [show()] : []),
        ...(state.gutter ? [/** @type {Command} */ (["layout.show", { id: GUTTER }])] : []),
        ["layout.resize", { id: PANEL, weight: 1 }],
        ["layout.hide", { id: WORK }],
      ],
      record: { px },
    };
  }
  const saved = Number.isFinite(record?.px) ? clamp(record.px) : DEFAULT_PX;
  return {
    commands: [["layout.show", { id: WORK }], ...(state.gutter ? [/** @type {Command} */ (["layout.hide", { id: GUTTER }])] : []), ["layout.resize", { id: PANEL, px: saved }]],
    record: null,
  };
}

/** @returns {Command[]} */
export function routeToggle(state, record) {
  if (state.full) return [...routeFull(state, record).commands, hide()];
  return [["layout.toggle", { id: PANEL }]];
}

export function toggleCommands(state, record) {
  return { commands: routeToggle(state, record), clearFull: state.full };
}
