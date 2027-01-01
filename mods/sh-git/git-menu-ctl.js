// The right-click menus of Git and the one request a popup row posts (ADR-0010), plus the way to another module (AC-D1 open request).
// Functions of the module view `view` (main.js): it owns the state; the rows are in git-menu.js.
import { layout, notify, run, setShared, shared } from "herdr";
import { MENU_KEY, pendingMenu } from "./menu.js";
import { openMenu } from "./menu-view.js";
import { panelState, routeModule } from "./panel.js";
import { commitMenu, fileMenu, isBranch, missingModule, refMenu } from "./git-menu.js";
import { changedPaths, reasonOf } from "./git-view-model.js";
import { askSwitch } from "./git-branches-ctl.js";
import { showRef } from "./git-refs-ctl.js";
import { canCompare, compareBase, compareWith } from "./git-compare-ctl.js";
import { askFileHistory } from "./git-history-ctl.js";
import { marksFor, openPage } from "./git-hub-ctl.js";
import { askOp, whyNotOf } from "./git-ops-ctl.js";

export const OPEN_KEY = "slate-herdr.open";
const MOD = "sh-git";

// The copies of this mod share one runtime (R35): the live ones by id, and the requests run so far, so a request runs once, in the copy
// that opened its menu, with no write from render.
const copies = new Map();
const ran = new Set();
let sequence = 0;

// From init to close(). A request found at start is never run: shared() is persisted.
export function joinCopies(view) {
  view.copyId = `c${Date.now().toString(36)}-${++sequence}`;
  view.menuFound = shared(MENU_KEY)?.id;
  copies.set(view.copyId, view);
}

export const leaveCopies = (view) => copies.delete(view.copyId);

// The target also names the repo and the copy of the menu.
const open = (view, event, cx, menu) =>
  openMenu(event, cx, { mod: MOD, ...menu, target: { ...menu.target, root: view.read.root, copy: view.copyId } });

// Shows another module; with a path, that file in it. Words when it is not in the layout.
export function showModule(id, path = null) {
  const state = panelState(layout()), reason = missingModule(state.modules, id), at = Date.now();
  if (reason) { notify({ title: reason, level: "info" }); return; }
  if (path) setShared(OPEN_KEY, { id: `g${at.toString(36)}-${++sequence}`, at, module: id, path });
  // routeModule hides the panel when the module is the one shown.
  if (state.active === id && !state.hidden) return;
  for (const [name, args] of routeModule(state, id, null)) run(name, args);
}

export function openCommitMenu(view, hash, event, cx) {
  const commit = view.commits().find((c) => c.hash === hash);
  if (!commit) return;
  const branches = view.read.snap.refs.filter((r) => r.sha === hash && r.kind !== "tag").map((r) => r.name);
  open(view, event, cx, commitMenu({ commit, branches, agent: view.agent(), compare: canCompare(view, hash), whyNot: whyNotOf(view, { hash }) }));
}

export function openFileMenu(view, path, event, cx) {
  const { root, snap } = view.read;
  open(view, event, cx, fileMenu({ root, path, changed: changedPaths(snap.statusText).has(path), modules: panelState(layout()).modules }));
}

export function openRefMenu(view, key, event, cx) {
  const { snap } = view.read, row = view.refs.rowOf(snap, key);
  if (!row) return;
  const reason = reasonOf("switch", snap, view.lock.busy) ?? (row.note || null);
  const whyNot = whyNotOf(view, row.kind === "stash" ? { hash: row.sha } : row);
  open(view, event, cx, refMenu({ row, reason, base: view.refs.base(snap), pr: marksFor(view)[row.full], whyNot }));
}

// The target of a request is data: a path must stay below the root.
const cleanPath = (path) => typeof path === "string" && path !== "" && !path.startsWith("/") && !path.includes("\0") && !path.split("/").includes("..");
const openIn = (id) => (view, { path }) => { if (cleanPath(path)) showModule(id, `${view.read.root}/${path}`); };
// The commit of the detail for the history of one of its files; for a stash, the one it was made on.
const shownCommit = (view) => (view.stash && !view.compare ? view.stash.parents[0] : view.selectedCommit()?.hash ?? null);
const withRow = (act) => (view, { key }, cx) => {
  const row = view.refs.rowOf(view.read.snap, key);
  if (row) act(view, row, cx);
};

const atCommit = (action) => [action, (view, { commit }, cx) => { if (view.commitOf(commit)) askOp(view, action, { hash: commit }, cx); }];
const onStash = (action) => [action, (view, { sha }, cx) => askOp(view, action, { hash: sha }, cx)];

const OPS = new Map([
  ...["branch-at", "tag-at"].map(atCommit),
  ...["stash-apply", "stash-pop", "stash-drop"].map(onStash),
  ["branch-delete", (view, { key, sha }, cx) => askOp(view, "branch-delete", { full: key, sha }, cx)],
  ["send", (view, target, cx) => {
    const commit = view.commits().find((c) => c.hash === target.commit);
    if (commit) view.sendHash(cx, commit);
  }],
  ["compare", (view, { commit }, cx) => compareWith(view, commit, cx)],
  ["compare-base", withRow((view, row, cx) => { if (isBranch(row)) compareBase(view, row, cx); })],
  ["history", (view, { path }, cx) => { if (cleanPath(path)) askFileHistory(view, `${view.read.root}/${path}`, cx, shownCommit(view)); }],
  ["open-pr", withRow((view, row, cx) => openPage(marksFor(view)[row.full], cx))],
  ["open-files", openIn("files")],
  ["open-changes", openIn("changes")],
  ["show-history", withRow(showRef)],
  ["switch", withRow((view, row, cx) => askSwitch(view, row, view.read.snap, cx))],
]);

// Runs the posted request once, from a task: only one for this mod, younger than 5 s and not found at start. Called by a copy whose read is
// ready; the copy that opened the menu goes first, another one only when that one is closed. Until it runs, the request stays.
export function takeMenuRequest(view, cx) {
  const request = pendingMenu(shared(MENU_KEY), { mod: MOD, handled: new Set([...ran, view.menuFound]), now: Date.now() });
  const act = OPS.get(request?.op), target = request?.target ?? {};
  if (!act || (copies.has(target.copy) && target.copy !== view.copyId)) return;
  cx.spawn(async (c) => {
    await c.sleep(0); // Herdr starts a task inside the render that spawns it, where notify() throws
    if (ran.has(request.id) || view.read?.state !== "ready") return;
    ran.add(request.id);
    if (target.root && target.root !== view.read.root) notify({ title: "That menu was opened in another repo. Nothing was done.", level: "info" });
    else act(view, target, c);
  });
}
