// Files module, the changes a person asks for (plan D1.2, ADR-0018): move, paste, duplicate, New file, New folder, Rename, Delete, undo,
// Copy, Open with, Reveal, and the requests to Search, Changes and Git. The rules are in the pure models, the host calls in files-ops-io.js
// and files-io.js; this file holds the flows and the state they share. `view` is the copy of the module that acts.
// Every copy of the mod shares one JS runtime (R35), so the state is plain module memory: never shared(), which Herdr keeps on disk.
import { layout, notify, openOverlay, run, setShared, shared } from "herdr";
import { relativeTo } from "./files-tree.js";
import { panelState } from "./panel.js";
import { menuSize, placeAt } from "./menu.js";
import { confirmText, folderName } from "./files-model.js";
import { absOf, dirOf, isInside, leafOf } from "./files-path-model.js";
import { countInside, createFile, identityOf, listFolder, renameItem, trashItem } from "./files-io.js";
import {
  clipboardRead, clipboardWrite, copyItem, folderNames, installedApps, makeFolder, moveBack, moveItem, openItem, restoreItem, revealItem,
} from "./files-ops-io.js";
import { MAC_ONLY, NO_CLIP, batchReport, confirmMany, planMove, planPaste, runBatch } from "./files-ops-model.js";
import { blockedBy, recordOf, restorable, undoPlan } from "./files-undo-model.js";
import { changesRequest, findRequest, historyRequest, openWithMenu, readTargets } from "./files-menu-model.js";
import { emptySelection } from "./files-selection-model.js";
import { targetOf } from "./files-drag-model.js";

export const MOD = "sh-files";
export const OPEN_KEY = "slate-herdr.open";
export const BUSY = "Files is busy: wait for the change that is running";
const NEW_LABEL = { file: "New file", folder: "New folder" };

// One selection, one undo record and one running change for every copy (AC-D1-MOVE-9). A restart forgets them (AC-D1-UNDO-1).
// selection = files-selection-model.js, its `root` is the place key (R106); undo = files-undo-model.js; busy = the change that runs.
// copies = the open copies of the module: each one is in it from init to close(), so a change sees the open file of every copy (R115). What it
// reads of a copy: context, doc { path, edited }; what it calls: save, dropEdits, moved, removed, redraw.
// saves = how many Saves are writing now, also of a copy that closed meanwhile (R116). working = the words of a change that takes long.
export const state = { selection: emptySelection(null), undo: null, busy: null, copies: new Set(), saves: 0, working: null };

// The words of a change that still runs after SLOW_MS; a quick one shows only its report.
const SLOW_MS = 600;
const WORKING = { move: "Moving…", undo: "Undoing…", paste: "Copying…", duplicate: "Copying…", rename: "Renaming…", trash: "Moving to the Trash…" };

// The card state that every copy draws. naming = { kind: "file" | "folder", dir, menu }: the open name row.
// confirm = { items, ctx, count, busy }: the Delete card. renaming = { path, name, ctx, error, busy }: the Rename prompt.
// `owner` is the copy that draws last; a field's submit goes to it. The `view` of naming and renaming is the copy that opened the row or the
// prompt: its field is the one drawn, and Herdr releases that field when the copy closes.
export const ui = { epoch: 0, naming: null, nameError: null, confirm: null, renaming: null, notice: null, owner: null };

const folderWord = (dir) => dir || "the folder root";

// ---- the lock, the questions and the words ----

// The tree and the preview of `view` show the place of `ctx`. A batch keeps the place it started in; the view may have moved on.
const shows = (view, ctx) => view.context?.key === ctx.key;

// What the person reads, with the folder name first when the view shows another place by now.
const tell = (view, ctx, text) => { ui.notice = `${shows(view, ctx) ? "" : `In ${folderName(ctx.cwd)}: `}${text}`; };
// The report of a batch. One item that failed needs only its reason.
function report(view, ctx, fields) {
  if (fields.total === 1 && fields.failed.length) tell(view, ctx, fields.failed[0].reason);
  else ui.notice = batchReport({ ...fields, where: shows(view, ctx) ? null : folderName(ctx.cwd) }).join("\n");
}

// A Save that is still writing, in any copy, counts as a change too: a move between its check and its write would bring the old path back.
function refusedBusy(cx) {
  if (!state.busy && !state.saves) return false;
  ui.notice = BUSY;
  cx.notify();
  return true;
}

// Whether this copy may start something now: a folder of this Mac, no change running, no open question about unsaved edits.
function ready(view, cx) {
  if (view.context?.remote) { ui.notice = MAC_ONLY; cx.notify(); return false; }
  return Boolean(view.context?.cwd) && !view.asking && !refusedBusy(cx);
}

// Runs `work` in a task with no owner: closing the copy that started it cannot stop it half way. -> a promise of its result
export const detached = (cx, work) => new Promise((resolve, reject) => {
  cx.spawn(async () => {
    try {
      resolve(await work());
    } catch (e) {
      reject(e);
    }
  }, { owner: null });
});

// Tells the Replace dialog which file has unsaved edits (AC-D5-REV-2): its path only, never its text. Called after everything that can change
// the open file of a copy or its edits, and written only when the answer changed. At the start of Files this drops what a restart left.
const UNSAVED_KEY = "slate-herdr.files.unsaved";
export function tellUnsaved() {
  const copy = localCopies().find(({ doc }) => doc?.edited);
  const path = copy ? absOf(copy.context.cwd, copy.doc.path) : null;
  const told = shared(UNSAVED_KEY);
  if (told === undefined || (told?.path ?? null) !== path) setShared(UNSAVED_KEY, path && { path });
}

// The other copies draw the shared state again.
function redrawOthers(view) {
  for (const copy of state.copies) if (copy !== view) copy.redraw?.();
}

// Runs one change under the lock. The lock is taken now, before the first host call, and goes when `change` ends, however it ends, also when
// this copy closes. What needs a cx (the redraw, and the function `change` may return) runs in a task of the view.
// -> false when the lock was not free.
function locked(view, op, cx, change) {
  if (refusedBusy(cx)) return false;
  state.busy = op;
  ui.notice = null;
  let running = true;
  const ended = detached(cx, async () => {
    try {
      return await change();
    } catch (e) {
      ui.notice = String(e?.message ?? e);
      return null;
    } finally {
      running = false;
      state.busy = null;
      state.working = null;
      if (ui.notice === BUSY) ui.notice = null;
      // Also when the copy that acts closed meanwhile: the others drop the words of the change.
      redrawOthers(view);
    }
  });
  if (WORKING[op]) cx.spawn(async (cx2) => {
    await cx2.sleep(SLOW_MS);
    if (!running) return;
    state.working = WORKING[op];
    redrawOthers(view);
    cx2.notify();
  });
  cx.spawn(async (cx2) => {
    const after = await ended;
    after?.(cx2);
    view.refresh(cx2);
    redrawOthers(view);
    cx2.notify();
  });
  cx.notify();
  return true;
}

// The copies that show a folder of this Mac.
const localCopies = () => [...state.copies].filter(({ context }) => context?.cwd && !context.remote);

// A copy whose open file has unsaved edits and is one of `paths` (absolute) or below one of them; the copy that acts comes first.
const editedIn = (view, paths) => localCopies().sort((a, b) => (b === view) - (a === view))
  .find(({ doc, context }) => doc?.edited && paths.some((path) => isInside(absOf(context.cwd, doc.path), path)));

// The Save / Discard / Cancel card shows in the copy that acts. Its answer acts on `doc` of `copy`, the one that holds the edits.
function ask(view, copy, run, cx) {
  view.asking = { type: "batch", copy, doc: copy.doc, run };
  cx.notify();
}

// Asks when edits are at stake (AC-D1-MOVE-7). -> true: the change does not run now; after the answer `again` starts it from the top, so
// the edits of another copy, the lock and the undo record are all looked at once more.
function askFirst(view, paths, cx, again) {
  const copy = editedIn(view, paths);
  if (copy) ask(view, copy, again, cx);
  return Boolean(copy);
}

// Opens the card of a change, after one answer when edits are at stake (AC-B2-FILES-13). Its button looks at the edits of every copy again.
function openCard(view, paths, cx, open) {
  if (!askFirst(view, paths, cx, open)) open(cx);
}

// The undo record of a batch that did something; a batch that did nothing keeps the old one.
function keep(kind, ctx, done) {
  const record = recordOf({ kind, root: ctx.cwd, at: Date.now(), done });
  if (record) state.undo = record;
  return record;
}

// The open file and the open folders of every copy follow the items to their new paths. moves = [[from, to]], absolute.
function follow(moves) {
  for (const copy of localCopies()) {
    for (const [from, to] of moves) {
      const [old, now] = [from, to].map((path) => relativeTo(copy.context.cwd, path));
      if (old && now) copy.moved(old, now);
    }
  }
}

// ---- move (a drop) and undo ----

// Moves the items `items` (paths) into the folder `dir`. All of them are checked before the first one moves (AC-D1-MOVE-4).
export function startMove(view, { items, dir }, cx) {
  if (!ready(view, cx)) return;
  const ctx = view.context, root = ctx.cwd, toDir = absOf(root, dir);
  if (askFirst(view, items.map((path) => absOf(root, path)), cx, (cx2) => startMove(view, { items, dir }, cx2))) return;
  locked(view, "move", cx, async () => {
    const folder = await folderNames({ root, dir: toDir });
    const plan = folder.ok ? planMove({ items: items.map((path) => ({ path })), dir: folder.rel, names: folder.names }) : folder;
    if (!plan.ok) { tell(view, ctx, plan.reason); return; }
    if (!plan.moves.length) return;
    const steps = plan.moves.map(({ from }) => ({ name: leafOf(from), from: absOf(root, from) }));
    const out = await runBatch({ steps, run: ({ from }) => moveItem({ root, from, toDir, remote: ctx.remote }) });
    keep("move", ctx, out.done.map(({ step, result }) => ({ from: step.from, to: result.path, id: result.id })));
    follow(out.done.map(({ step, result }) => [step.from, result.path]));
    report(view, ctx, { verb: "Moved", total: steps.length, target: folderWord(dir), ...out });
  });
}

const UNDO_VERB = { move: "Moved back", rename: "Renamed back", trash: "Restored" };

// Takes the last batch back, last item first. The record goes when the undo starts: there is one level and no redo.
export function startUndo(view, cx) {
  if (!ready(view, cx)) return;
  const ctx = view.context, root = ctx.cwd, record = state.undo;
  const plan = undoPlan(record, { root, now: Date.now() });
  if (!plan.ok) {
    if (!plan.keep) state.undo = null;
    ui.notice = plan.reason;
    cx.notify();
    return;
  }
  const trash = record.kind === "trash";
  const places = plan.steps.map((s) => (trash ? s.from : s.to));
  if (askFirst(view, places, cx, (cx2) => startUndo(view, cx2))) return;
  locked(view, "undo", cx, async () => {
    state.undo = null;
    const steps = plan.steps.map((s, i) => ({ ...s, name: leafOf(places[i]) }));
    const out = await runBatch({
      steps,
      run: (s) => (trash
        ? restoreItem({ root, trashed: s.trashed, to: s.from, id: s.id, remote: ctx.remote })
        : moveBack({ root, from: s.to, to: s.from, id: s.id, remote: ctx.remote })),
    });
    if (!trash) follow(out.done.map(({ step }) => [step.to, step.from]));
    // The person did not pick the items of an undo, so one that failed is named too.
    const failed = steps.length === 1 ? out.failed.map((f) => ({ ...f, reason: `${f.name}: ${f.reason}` })) : out.failed;
    report(view, ctx, { verb: UNDO_VERB[record.kind], total: steps.length, ...out, failed });
  });
}

// Files' own Save replaced the file at `abs`: it is a new item on disk, so the undo record takes its new identity (J10, C2).
export async function afterSave(abs) {
  const step = state.undo?.steps?.find((s) => s.to === abs);
  if (step) step.id = (await identityOf(abs)) ?? step.id;
}

// ---- Copy, Paste, Duplicate ----

function startCopy(view, paths, cx) {
  if (!ready(view, cx)) return;
  const ctx = view.context;
  locked(view, "copy", cx, async () => {
    const r = await clipboardWrite(paths.map((path) => absOf(ctx.cwd, path)));
    if (r.ok) notify({ title: paths.length === 1 ? `Copied ${leafOf(paths[0])}` : `Copied ${paths.length} items`, level: "success" });
    else tell(view, ctx, r.reason);
  });
}

// The files on the clipboard (from here or from Finder) are copied into the folder `dir`.
function startPaste(view, dir, cx) {
  if (!ready(view, cx)) return;
  const ctx = view.context, root = ctx.cwd, toDir = absOf(root, dir);
  locked(view, "paste", cx, async () => {
    const clip = await clipboardRead();
    if (!clip.ok || !clip.paths.length) { tell(view, ctx, NO_CLIP); return; }
    const folder = await folderNames({ root, dir: toDir });
    const plan = folder.ok ? planPaste({ sources: clip.paths, rootAbs: root, dir: folder.rel, names: folder.names }) : folder;
    if (!plan.ok) { tell(view, ctx, plan.reason); return; }
    const steps = plan.copies.map(({ source, mode }) => ({ name: leafOf(source), from: source, mode }));
    const out = await runBatch({ steps, run: ({ from, mode }) => copyItem({ root, source: from, toDir, mode, remote: ctx.remote }) });
    if (out.done.length) state.undo = blockedBy("Paste");
    report(view, ctx, { verb: "Pasted", total: steps.length, target: folderWord(dir), ...out });
  });
}

function startDuplicate(view, path, cx) {
  if (!ready(view, cx)) return;
  const ctx = view.context, root = ctx.cwd;
  locked(view, "duplicate", cx, async () => {
    const r = await copyItem({ root, source: absOf(root, path), toDir: absOf(root, dirOf(path)), mode: "duplicate", remote: ctx.remote });
    if (r.ok) state.undo = blockedBy("Duplicate");
    tell(view, ctx, r.ok ? `Duplicated ${leafOf(path)} as ${r.name}` : r.reason);
  });
}

// ---- New file and New folder: a name row, then a create-only write ----

// The name row opens for the folder `dir` ("" = the root). The field is set from a task: render must not touch it.
export function openNaming(view, naming, cx) {
  ui.naming = { ...naming, view };
  ui.nameError = null;
  focusField(view.nameField, "", cx);
}

// The copy `view` closes: the name row and the prompt that use its fields go with it.
export function dropFields(view) {
  if (ui.naming?.view === view) { ui.naming = null; ui.nameError = null; }
  if (ui.renaming?.view === view) ui.renaming = null;
  redrawOthers(view);
}

function focusField(input, text, cx) {
  const epoch = ui.epoch;
  cx.spawn(async (cx2) => {
    if (ui.epoch !== epoch) return;
    input.set_value(text);
    await cx2.sleep(30);
    input.focus();
    cx2.notify(); // after the wait: Herdr starts a task inside the render that spawns it, where notify() throws
  });
}

export function confirmNaming(view, cx) {
  const naming = ui.naming;
  if (!naming || !ready(view, cx)) return;
  const ctx = view.context, root = ctx.cwd, dir = absOf(root, naming.dir);
  const name = naming.view.nameField.value().trim();
  locked(view, "new", cx, async () => {
    let siblings = view.entries.get(naming.dir);
    if (!siblings) {
      try {
        siblings = await listFolder(dir);
      } catch {
        siblings = [];
      }
    }
    const names = siblings.map((e) => e.name);
    // A menu names its folder, which must be inside the real root (R108).
    const r = naming.kind === "folder"
      ? await makeFolder({ root, dir, name, siblings: names, remote: ctx.remote })
      : await createFile({ root: naming.menu ? root : undefined, dir, name, siblings: names });
    if (!r.ok) {
      if (ui.naming === naming) ui.nameError = r.reason;
      else tell(view, ctx, r.reason);
      return null;
    }
    state.undo = blockedBy(NEW_LABEL[naming.kind]);
    if (ui.naming === naming) { ui.naming = null; ui.nameError = null; }
    return shows(view, ctx) ? (cx2) => view.made(naming.dir ? `${naming.dir}/${name}` : name, naming.kind, cx2) : null;
  });
}

// ---- Rename: a name prompt, then a create-only move ----

function openRename(view, path, cx) {
  if (!ready(view, cx)) return;
  const ctx = view.context;
  openCard(view, [absOf(ctx.cwd, path)], cx, (cx2) => {
    ui.confirm = null;
    ui.renaming = { view, path, name: leafOf(path), ctx, error: null, busy: false };
    focusField(view.renameField, leafOf(path), cx2);
  });
}

export function confirmRename(view, cx) {
  const renaming = ui.renaming;
  if (!renaming || renaming.busy || !ready(view, cx)) return;
  const { path, ctx } = renaming, root = ctx.cwd, abs = absOf(root, path);
  const name = renaming.view.renameField.value().trim();
  // Edits typed after the prompt opened are asked about here (R110). A prompt that was cancelled meanwhile renames nothing.
  if (askFirst(view, [abs], cx, (cx2) => { if (ui.renaming === renaming) confirmRename(view, cx2); })) return;
  renaming.error = null;
  renaming.busy = locked(view, "rename", cx, async () => {
    const id = await identityOf(abs);
    const r = await renameItem({ root, abs, name, remote: ctx.remote });
    renaming.busy = false;
    if (!r.ok) {
      if (ui.renaming === renaming) renaming.error = r.reason;
      else tell(view, ctx, r.reason);
      return;
    }
    if (ui.renaming === renaming) ui.renaming = null;
    keep("rename", ctx, [{ from: abs, to: r.path, id }]);
    follow([[abs, r.path]]);
  });
}

// ---- Delete: a confirm card with a fixed list, then the Trash ----

function openDelete(view, items, cx) {
  if (!ready(view, cx)) return;
  openCard(view, items.map((i) => absOf(view.context.cwd, i.path)), cx, (cx2) => showDelete(view, items, cx2));
}

// The card opens when the items inside the folders are counted. Its list is fixed here: a later click or refresh does not change it.
function showDelete(view, items, cx) {
  const ctx = view.context, epoch = ui.epoch;
  ui.renaming = null;
  const folders = items.filter((i) => i.dir);
  const show = (count) => { ui.confirm = { items, ctx, count, busy: false }; };
  if (!folders.length) { show(null); return; }
  cx.spawn(async (cx2) => {
    let count = 0;
    for (const { path } of folders) {
      const inside = await countInside({ abs: absOf(ctx.cwd, path) });
      count = inside === null || count === null ? null : count + inside;
    }
    if (!view.current(ctx) || ui.epoch !== epoch) return;
    show(count);
    cx2.notify();
  });
}

// What the Delete card says: { many, title, lines }.
export function deleteWords({ items, count }) {
  if (items.length > 1) return { many: true, ...confirmMany({ items, inside: count }) };
  return { many: false, title: confirmText({ name: leafOf(items[0].path), dir: items[0].dir, count }), lines: [] };
}

export function confirmDelete(view, cx) {
  const confirm = ui.confirm;
  if (!confirm || confirm.busy) return;
  const { items, ctx } = confirm, root = ctx.cwd;
  // Edits typed after the card appeared are asked about first; the card comes back with the same list (R43, R110).
  const paths = items.map((i) => absOf(root, i.path));
  if (askFirst(view, paths, cx, (cx2) => showDelete(view, items, cx2))) { ui.confirm = null; return; }
  confirm.busy = locked(view, "trash", cx, async () => {
    const steps = paths.map((from) => ({ name: leafOf(from), from }));
    const out = await runBatch({
      steps,
      // Edits can also be typed while the batch runs: that item stays.
      run: ({ from }) => (editedIn(view, [from]) ? { ok: false, reason: "It has unsaved edits" } : trashItem({ root, abs: from, remote: ctx.remote })),
    });
    if (ui.confirm === confirm) ui.confirm = null;
    const record = keep("trash", ctx, out.done.map(({ step, result }) => ({ from: step.from, trashed: result.trashed, id: result.id })));
    for (const copy of localCopies()) {
      for (const path of out.done.map(({ step }) => relativeTo(copy.context.cwd, step.from))) if (path) copy.removed(path);
    }
    report(view, ctx, { verb: "Moved", total: steps.length, target: "the Trash", restorable: restorable(record), ...out });
  });
}

// ---- Open in a Slate window, Open with, Reveal, Find in folder, Open in Changes, History of this file ----

// A dialog gets a fixed root and file: it never follows the focused pane. Its native backdrop is the same one Settings uses.
function startOpenWindow(view, target, cx) {
  if (target.dir || !ready(view, cx)) return;
  const root = view.context.cwd, file = absOf(root, target.path);
  cx.spawn(async () => {
    openOverlay({ mod: MOD, kind: "dialog", modal: true, width: 0.8, height: 0.8, props: { fileWindow: { root, file } } });
  });
}

// The apps found are offered in a second popup, at the place of the right click.
function startOpenWith(view, target, cx) {
  if (!ready(view, cx)) return;
  locked(view, "open with", cx, async () => {
    const items = openWithMenu({ dir: target.dir, installed: await installedApps() });
    const { pointer, viewport, zoom } = view.menuAt ?? {};
    const place = placeAt(pointer, menuSize(items), viewport, zoom);
    openOverlay({ mod: MOD, kind: "popup", frame: "none", ...place, props: { menu: { mod: MOD, items, target, texts: {} } } });
  });
}

// One call to `open`; only a failure has words.
function startOpen(view, open, cx) {
  if (!ready(view, cx)) return;
  const ctx = view.context;
  locked(view, "open", cx, async () => {
    const r = await open(ctx);
    if (!r.ok) tell(view, ctx, r.reason);
  });
}

// Writes the request another module reads, then shows that module.
function startRequest(view, make, path, cx) {
  const r = make({ root: view.context.cwd, path, state: panelState(layout()), now: Date.now() });
  if (!r.ok) { ui.notice = r.reason; cx.notify(); return; }
  cx.spawn(async () => {
    setShared(OPEN_KEY, r.request);
    for (const [name, args] of r.commands) run(name, args);
  });
}

// ---- The request a menu row posted ----

const APP = "app-";
// The rows of the menu of the root and of the empty area; every other one needs an item.
const ROOT_OPS = ["new-file", "new-folder", "paste", "find", "reveal"];
const OPS = {
  "new-file": (view, item, cx) => openNaming(view, { kind: "file", dir: targetOf(item), menu: true }, cx),
  "new-folder": (view, item, cx) => openNaming(view, { kind: "folder", dir: targetOf(item), menu: true }, cx),
  paste: (view, item, cx) => startPaste(view, targetOf(item), cx),
  duplicate: (view, item, cx) => startDuplicate(view, item.path, cx),
  rename: (view, item, cx) => openRename(view, item.path, cx),
  "open-window": startOpenWindow,
  "open-with": startOpenWith,
  reveal: (view, item, cx) => startOpen(view, ({ cwd, remote }) => revealItem({ abs: absOf(cwd, item.path), remote }), cx),
  find: (view, item, cx) => startRequest(view, findRequest, targetOf(item), cx),
  "open-changes": (view, item, cx) => startRequest(view, changesRequest, item.path, cx),
  history: (view, item, cx) => { if (!item.dir) startRequest(view, historyRequest, item.path, cx); },
};

// One target as the menu posts it: a clean path below the folder shown, or "" for the folder itself.
const readTarget = (raw) => (raw?.path === "" ? { path: "", dir: true } : readTargets([raw])?.[0] ?? null);

// Why the item is not the one that was right-clicked any more, or null.
function changedWord(view, item) {
  if (item.path === "") return null;
  const name = leafOf(item.path);
  const found = (view.entries.get(dirOf(item.path)) ?? []).find((e) => e.name === name);
  if (!found) return `${name} is no longer there`;
  return Boolean(found.dir) === item.dir ? null : `${name} has changed: right-click it again`;
}

// `request` = a fresh menu request of this mod, not run before. A row of several items has { paths } as its target.
export function runMenu(view, { op, target }, cx) {
  const many = Array.isArray(target?.paths);
  const items = many ? readTargets(target.paths) : [readTarget(target)];
  if (!items?.[0]) return;
  const [item] = items;
  const needsItem = !ROOT_OPS.includes(op);
  ui.notice = items.map((i) => (needsItem && i.path === "" ? "The item is no longer there" : changedWord(view, i))).find(Boolean) ?? null;
  if (ui.notice) return;
  if (op === "copy") startCopy(view, items.map((i) => i.path), cx);
  else if (op === "delete") openDelete(view, items, cx);
  else if (many) return;
  else if (op.startsWith(APP)) startOpen(view, ({ cwd, remote }) => openItem({ app: op.slice(APP.length), abs: absOf(cwd, item.path), remote }), cx);
  else if (Object.hasOwn(OPS, op)) OPS[op](view, item, cx);
}
