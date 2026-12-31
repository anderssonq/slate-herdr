// The requests between Changes and the other modules: the right-click menu of a file and the one request a popup row posts (ADR-0010,
// AC-D2-MENU-1), the way to Files and Git (R137), and the open request from Files (ADR-0012). Functions of the module view `view` (main.js).
import { layout, notify, run, setShared, shared } from "herdr";
import { MENU_KEY, pendingMenu } from "./menu.js";
import { openMenu } from "./menu-view.js";
import { panelState, routeModule } from "./panel.js";
import { missingModule, rowMenu } from "./changes-menu.js";
import { safePath } from "./changes-actions.js";
import { changesOpenRequest, openFresh } from "./changes-model.js";

const MOD = "sh-changes";
const OPEN_KEY = "slate-herdr.open";
const PENDING_MS = 60000;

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

// A right press on a file of the lists. The target names the repo and the copy of the menu.
export function openRowMenu(view, row, event, cx) {
  const { root, op } = view.read, menu = rowMenu({ row, root, ctx: { busy: view.lock.busy, op, on: null }, modules: panelState(layout()).modules });
  openMenu(event, cx, { mod: MOD, ...menu, target: { ...menu.target, root, copy: view.copyId } });
}

// Shows another module with a request for one file in it; words when it is not in the layout.
function showModule(id, request) {
  const state = panelState(layout()), reason = missingModule(state.modules, id), at = Date.now();
  if (reason) { notify({ title: reason, level: "info" }); return; }
  setShared(OPEN_KEY, { id: `c${at.toString(36)}-${++sequence}`, at, module: id, ...request });
  // routeModule hides the panel when the module is the one shown.
  if (state.active === id && !state.hidden) return;
  for (const [name, args] of routeModule(state, id, null)) run(name, args);
}

// The row of a target in the last read: the same path in the list the menu was opened on. A path that leaves the repo is none.
const rowOf = (view, { path, section }) => (safePath(path) ? view.rows().find((r) => r.path === path && r.section === section) : undefined);
const write = (action, section) => (view, target, cx) => {
  const row = rowOf(view, target);
  if (row?.section === section) view.act(row, action, cx);
};
const openIn = (id, field) => (view, { path }) => { if (safePath(path)) showModule(id, { [field]: `${view.read.root}/${path}` }); };

const OPS = new Map([
  ["stage", write("stage", "not-staged")],
  ["unstage", write("unstage", "staged")],
  ["discard", (view, target, cx) => { const row = rowOf(view, target); if (row) view.discard(row, cx); }],
  ["open-files", openIn("files", "path")],
  ["history", openIn("git", "historyOf")],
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

// Files asks Changes to show a file with shared("slate-herdr.open"). A fresh request is kept on first sight and applied once
// the read is ready, for at most 60 s. The row is selected from a task: the render cx dies after render.
export function readOpen(view, cx) {
  const now = Date.now(), raw = shared(OPEN_KEY);
  if (raw?.module === "changes" && raw.id != null && raw.id !== view.openHandled && raw.id !== view.openPending?.raw.id && openFresh(raw, now)) {
    view.openPending = { raw, seen: now };
  }
  const pending = view.openPending;
  if (!pending) return;
  if (now - pending.seen >= PENDING_MS) {
    view.openHandled = pending.raw.id;
    view.openPending = null;
    return;
  }
  if (view.read?.state !== "ready") return;
  view.openHandled = pending.raw.id;
  view.openPending = null;
  // Only after the first wait of the task: Herdr starts it inside this render, where notify() throws.
  const find = () => changesOpenRequest({ ...pending.raw, at: now }, { handled: null, now, root: view.read.root, rows: view.rows() });
  // The file can be in another of the repos shown.
  const other = view.repoOf(pending.raw.path);
  if (!other && !find()) return;
  const { cwd } = view;
  cx.spawn(async (c) => {
    await c.sleep(0);
    // The rows of a repo that was not the active one can be some rounds old, and the file can be new.
    if (other && view.turnTo(other, c)) await view.refresh(c, false);
    // The person went to another folder in between: the request was not about it.
    if (view.cwd !== cwd || view.read?.state !== "ready") return;
    const out = find() ?? { row: null };
    if (out.row && view.repos) view.selectByKey(out.row, c);
    else if (out.row) view.select(out.row, c);
    else notify({ title: "No changes in this file", level: "info" });
  });
}
