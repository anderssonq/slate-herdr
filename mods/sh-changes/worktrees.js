// The worktrees of one repo: which one a folder or an agent is in, and the place that Files, Search, Changes and Git show: the focused
// folder, or the worktree a person picked. Canonical copy: lib/worktrees.js.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it.

// True for a folder and everything below it, not for a sibling with the same start.
export const under = (path, root) => path === root || path.startsWith(`${root}/`);

// shared(): the last list (sh-side writes it) and the pick { path, roots, not }.
export const WORKTREES_KEY = "slate-herdr.worktrees";
export const PIN_KEY = "slate-herdr.worktree-pin";
// The flag on globalThis (the mods share it) that says this run of Herdr dropped the list and the pick of the last one.
export const STARTED = Symbol.for("slate-herdr.worktrees-started");

// A worktree can sit in a folder of the main checkout (agents make them there): the deepest root wins.
export const deepest = (trees, cwd) => trees.reduce((best, tree) =>
  (typeof cwd === "string" && under(cwd, tree.path) && tree.path.length > (best?.path.length ?? -1) ? tree : best), null);

// Map of worktree path -> the agents whose pane is inside it, on the repo's machine.
export function agentsOf(trees, { agents, panes, spaces, on }) {
  const out = new Map();
  for (const agent of agents) {
    if ((spaces.find((s) => s.id === agent.space)?.machine ?? null) !== (on ?? null)) continue;
    const tree = deepest(trees, panes.find((p) => p.pane === agent.pane)?.cwd);
    if (tree) out.set(tree.path, [...(out.get(tree.path) ?? []), agent]);
  }
  return out;
}

export const agentName = (agent) => agent.program?.name ?? agent.app ?? "Agent";

// What the list and the bar call a worktree.
export const nameOf = (tree) => tree.branch ?? (tree.head ? tree.head.slice(0, 7) : "detached");

const isAbs = (path) => typeof path === "string" && path.startsWith("/");
const paths = (value) => (Array.isArray(value) ? value.filter(isAbs) : []);

// Whether `cwd` is in one of `roots` and not in another repo (`not`) inside it. Text only, no git.
function holds(roots, not, cwd) {
  const best = deepest([...roots.map((path) => ({ path, own: true })), ...not.map((path) => ({ path, own: false }))], cwd);
  return best?.own === true;
}

// The stored pick, or null when it is not one.
export function readPin(raw) {
  const ok = isAbs(raw?.path) && Array.isArray(raw.roots) && raw.roots.every(isAbs) && raw.roots.includes(raw.path);
  return ok ? { path: raw.path, roots: raw.roots, not: paths(raw.not) } : null;
}

// Where a module looks and where its writes go, decided in the same turn: a `cd` must not drop the pick until git answers.
export function placeOf(where, raw) {
  const pin = (where.on ?? null) === null ? readPin(raw) : null;
  return pin && holds(pin.roots, pin.not, where.cwd) ? { ...where, cwd: pin.path, pin: pin.path } : { ...where, pin: null };
}

// The read of a module, of the picked worktree `pin`. One that lost its .git answers for the repo around it: that one was not picked.
export const ofPick = (read, pin) => (pin && read.state === "ready" && read.root !== pin ? { state: "norepo" } : read);

// What a press on the worktree `path` stores, or null when the list does not have it.
export function pinOf(list, path, cwd) {
  if (!list?.trees?.some((tree) => tree.path === path)) return null;
  const roots = [...list.trees.map((tree) => tree.path), ...paths(list.also)], not = paths(list.not);
  return { path, roots: isAbs(cwd) && !deepest(roots.map((root) => ({ path: root })), cwd) ? [...roots, cwd] : roots, not };
}

// The worktree of `cwd`, also before sh-side read that folder; null in none (the container of a bare repo).
export const rootOf = (list, cwd) => (list.cwd === cwd ? list.root : deepest(list.trees, cwd)?.path ?? null);

// The worktrees other than `shown` that changed since they were last shown.
export const changedElsewhere = (list, shown) => (list?.trees ?? []).filter((tree) => tree.active && tree.path !== shown);

// The stored list when there is something to choose for `cwd`, or null.
export function listFor(raw, cwd) {
  const trees = raw?.trees;
  if (!Array.isArray(trees) || trees.length < 2 || !trees.every((tree) => isAbs(tree?.path)) || !isAbs(cwd)) return null;
  return raw.cwd === cwd || holds([...trees.map((tree) => tree.path), ...paths(raw.also)], paths(raw.not), cwd) ? raw : null;
}
