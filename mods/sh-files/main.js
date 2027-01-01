// Files module of Slate Herdr (plan 3.3, Wave B2): the tree of the focused folder with git marks, and under it the preview, which is
// Herdr's native Editor (read-only, or editable with Edit). Colors come from theme() (ADR-0003).
// The pure parts are in files-*-model.js, the host calls in files-io.js and files-ops-io.js, the drawing in files-*-view.js, the changes a
// person asks for in files-actions.js, and the pointer and keys of the tree in files-tree-ctl.js.
// Everything that starts async work from render or from a handler goes through cx.spawn with the task's own cx.
import { View, div } from "gpui-kit";
import { InputState, EditorState, ScrollHandle } from "gpui-base";
import {
  spaces, panes, focused, agents, shared, setShared, theme, notify, watchFolder, layout, props, checking, nextCommand, writeTextFile, closeOverlay, window,
} from "herdr";
import { isDark } from "./tokens.js";
import { Button, card, sectionStack, stateLine } from "./ui.js";
import { locate, capEntries, ancestors, languageOf, relativeTo } from "./files-tree.js";
import { watchRoot } from "./watch.js";
import { due } from "./idle.js";
import { panelState } from "./panel.js";
import { pickAgent } from "./context.js";
import { PIN_KEY, placeOf, readPin } from "./worktrees.js";
import { WorktreeBar } from "./worktree-bar.js";
import { fullProps } from "./full.js";
import { MENU_KEY, pendingMenu } from "./menu.js";
import { MenuPopup, openMenu } from "./menu-view.js";
import { applyResize, endEmptyMax, foldEmpty, ensureOpen, openBodies, readSections, sectionsKey, toggleCollapsed, toggleMax } from "./sections.js";
import {
  emptyTree, toggleFolder, collapseAll, selectFile, revealPath, filesState, previewModel, copyPathText, folderName,
  sendPlan, openRequest, requestOutside, nextPlace, syntaxOf, previewMenu, hitRange, movedPath, editGuard, saveFile, leavePlan,
  footerOf, utf8Length, sameEntries, sameMarks, sameSet,
} from "./files-model.js";
import { listFolder, readStatus, readFile, sendToAgent } from "./files-io.js";
import { MAC_ONLY } from "./files-ops-model.js";
import {
  BUSY, MOD, OPEN_KEY, state, ui, afterSave, confirmDelete, confirmNaming, confirmRename, deleteWords, detached, dropFields, openNaming, runMenu, tellUnsaved,
} from "./files-actions.js";
import { dirOf, isInside, leafOf } from "./files-path-model.js";
import { drawRows, pickRow, treeHandlers, treeTitle } from "./files-tree-ctl.js";
import { filesHeader, treeArea, treeButtons, newFileRow, stateView } from "./files-tree-view.js";
import { previewButtons, previewCaption, previewBody, previewFooter } from "./files-preview-view.js";
import { askCard, confirmCard, conflictCard, noticeLine, renameCard } from "./files-cards-view.js";
import { fileWindowView } from "./file-window-view.js";

const POLL_MS = 10000;
const KEEP_MS = 60000;
// The ids of the menu requests this mod ran: a second copy of the mod (full width) shares the runtime and must not run them again.
const MENU_DONE_KEY = "slate-herdr.menu.done";
// The sections of the card: the tree (240 px at first) and the preview (the rest). Titles are set per draw.
const SPEC = [{ id: "tree", title: "Tree", size: 240, shown: true }, { id: "preview", title: "Preview", size: null, shown: true, collapsed: true }];

const themeKey = (t) => `${t.canvas}|${t.foreground}`;

export default class Module extends View {
  init(_props, cx) {
    // A popup copy of this mod (a right-click menu) draws the menu only: nothing is read, watched or timed.
    const own = props();
    this.popup = Boolean(own?.menu);
    if (this.popup) return;
    // A window copy owns one fixed file. It shares the editor and Save below, but none of the tree's focus, watch or poll work.
    this.fileWindow = own?.fileWindow ?? null;
    this.overlay = own?.overlay ?? null;
    this.dead = false;
    this.worktrees = this.fileWindow ? null : new WorktreeBar("mods/sh-files", cx);
    this.context = null;
    this.tree = emptyTree();
    this.polls = 0;
    this.entries = new Map();
    this.marks = {};
    this.repo = undefined;
    this.ignored = new Set();
    // The rows drawn last, the press or drag that runs, the row whose next click only ends a drag, and the place of the last right click.
    this.rows = [];
    this.drag = null;
    this.dropClick = null;
    this.menuAt = null;
    this.treeFocus = cx.focus_handle();
    if (this.fileWindow) this.windowFocus = cx.focus_handle();
    this.treeScroll = ScrollHandle.new();
    this.loading = false;
    // The read asked while one runs: null, "quiet" or "loud" (see refresh). drewLoading: the last render showed "Loading…".
    this.next = null;
    this.drewLoading = false;
    this.error = null;
    this.limited = false;
    this.doc = null;
    this.asking = null;
    this.declined = null;
    this.wasShown = true;
    this.handled = null;
    this.kept = null;
    this.memory = {};
    this.guard = { sending: false };
    // The questions of the card are shared by the copies of this mod (they share one runtime, R35). The name fields are not: each copy has its own.
    Object.assign(ui, { epoch: ui.epoch + 1, naming: null, nameError: null, confirm: null, renaming: null, notice: null });
    this.nameField = InputState.new({ placeholder: "Name" });
    this.nameField.on("submit", (_e, cx2) => { if (ui.owner) confirmNaming(ui.owner, cx2); });
    this.renameField = InputState.new({ placeholder: "New name" });
    this.renameField.on("submit", (_e, cx2) => { if (ui.owner) confirmRename(ui.owner, cx2); });
    state.copies.add(this);
    if (this.fileWindow) {
      const { root, file } = this.fileWindow;
      const relative = typeof root === "string" && root.startsWith("/") && typeof file === "string" && file.startsWith("/") ? relativeTo(root, file) : null;
      const path = relative && !relative.includes("\0") && !relative.split("/").includes("..") ? relative : null;
      this.context = { cwd: typeof root === "string" ? root : null, remote: false, key: `window:${file}` };
      this.tree = path ? selectFile(this.tree, path) : this.tree;
      if (!path) this.doc = { name: leafOf(String(file ?? "file")), loading: false, loaded: "", size: 0, edited: false, editing: false, conflict: null, state: null, model: null, error: "Cannot preview this file", guard: { ok: false, reason: "Invalid file path" }, themeKey: null, saving: false };
      this.windowFocus.focus();
      cx.timer.after(600, () => { if (!this.dead) this.windowFocus.focus(); });
      if (!checking()) { tellUnsaved(); if (path) this.loadDoc(path, cx); this.listenCommands(cx); }
      return;
    }
    // A request found at start is never run: shared() is persisted.
    const found = shared(MENU_KEY);
    this.menuHandled = new Set(typeof found?.id === "string" ? [found.id] : []);
    cx.timer.every(POLL_MS, (cx2) => this.poll(cx2));
    if (checking()) return;
    tellUnsaved();
    this.listenCommands(cx);
  }

  listenCommands(cx) {
    cx.spawn(async (cx2) => {
      // Another copy that changed what this one shows asks for a redraw.
      this.redraw = () => cx2.notify();
      for (;;) {
        let name;
        try {
          name = await nextCommand();
        } catch {
          return;
        }
        // A second copy of the mod also waits for commands: Save goes to the copy that holds the edits.
        if (name === "save") (this.doc?.editing ? this : ui.owner)?.save(cx2);
        cx2.notify();
      }
    });
  }

  // Herdr closes this copy: its open file stops counting for the others.
  async close() {
    this.dead = true;
    state.copies.delete(this);
    this.redraw = null;
    this.doc?.state?.release();
    this.doc = null;
    if (ui.owner === this) ui.owner = null;
    dropFields(this);
    tellUnsaved();
  }

  // Files is the shown child of the side panel and the panel is visible.
  shown() {
    const state = panelState(layout());
    return !state.hidden && state.active === "files";
  }

  // The poll runs only while shown, in a window that is visible, and at a third of its rate while Herdr is not the app in front
  // (idle.js): the folder watch still reads at once.
  poll(cx) {
    if (window()?.visible && due(window().active, ++this.polls) && this.shown()) this.refresh(cx, { quiet: true });
  }

  // The folder located from the focus, or the picked worktree of its repo; a remote space is not read (R22).
  place() {
    const raw = shared(PIN_KEY), located = locate({ space: spaces().find((s) => s.active), focus: focused(), panes: panes() });
    const place = placeOf(located, raw);
    return { ...place, focus: located.cwd, asked: readPin(raw)?.path ?? null, remote: place.on != null, key: JSON.stringify([place.cwd ?? null, place.on ?? null]) };
  }

  // The place shown follows the focus, but a click inside a mod does not move it (AC-B2-FILES-1). Unsaved edits cannot veto a
  // change of space or folder: the module stays on the old place and asks, with the new place as the pending intent.
  follow(located, cx) {
    if (!this.context) { this.switchTo(located, cx); return; }
    const next = nextPlace(this.context, located, focused());
    if (next === this.context) { this.declined = null; return; }
    const plan = leavePlan({ edited: Boolean(this.doc?.edited), intent: { type: "place", key: next.key, place: next } });
    if (!plan.ask) { this.switchTo(next, cx); return; }
    if (!this.asking && this.declined !== next.key) this.asking = plan.pending;
  }

  switchTo(place, cx) {
    this.context?.stopWatch?.();
    // The cards of the old place go. A copy that only now opens its first place keeps the cards of the other copies.
    if (this.context) Object.assign(ui, { confirm: null, renaming: null, notice: null, naming: null, nameError: null });
    this.context = place;
    this.tree = emptyTree();
    this.entries = new Map();
    this.marks = {};
    this.repo = undefined;
    this.ignored = new Set();
    this.drag = null;
    this.dropClick = null;
    this.closeDoc();
    this.asking = null;
    this.declined = null;
    this.error = null;
    this.limited = false;
    this.loading = false;
    this.next = null;
    this.refresh(cx);
    this.watch(place, cx);
  }

  current(context) {
    return !this.dead && this.context === context;
  }

  watch(context, cx) {
    if (!context.cwd || context.remote) return;
    // Not shown: the next render or poll that finds it shown reads again.
    context.stopWatch = watchRoot(cx, context.cwd, () => this.current(context), (cx2) => {
      if (this.shown()) this.refresh(cx2, { quiet: true });
      else context.stale = true;
    }, watchFolder);
  }

  // Lists the root and the open folders again, then the marks, then looks at the open file. A read asked while one runs happens right after it.
  // `quiet` (the poll and the watch): redraws only when something changed, because a redraw is the whole window. Any other read always does.
  refresh(cx, { quiet = false } = {}) {
    const context = this.context;
    if (!context?.cwd || context.remote) return;
    if (this.loading) { this.next = quiet ? this.next ?? "quiet" : "loud"; return; }
    this.loading = true;
    cx.spawn(async (cx2) => {
      let changed = !quiet;
      // The marks are asked together with the first listing: both calls start at once.
      const statusRead = readStatus(context.cwd);
      try {
        const entries = new Map();
        let used = 0, limited = false;
        for (const path of ["", ...this.tree.folders]) {
          if (!this.current(context)) return;
          let listed;
          try {
            listed = await listFolder(path ? `${context.cwd}/${path}` : context.cwd);
          } catch (e) {
            if (!path) throw e;
            continue;
          }
          const { list, limited: cut } = capEntries(listed, used);
          entries.set(path, list);
          used += list.length;
          limited = limited || cut;
        }
        const { repo, marks, ignored } = await statusRead;
        if (!this.current(context)) return;
        if (this.keepRead({ entries, marks, repo, ignored: new Set(ignored), limited, error: null })) changed = true;
        this.syncDoc(cx2);
      } catch (e) {
        if (this.current(context) && this.keepRead({ error: String(e?.message ?? e) })) changed = true;
      } finally {
        if (this.current(context)) {
          // Herdr can draw at any time: a "Loading…" that was drawn during this read must go.
          if (this.drewLoading) changed = true;
          this.loading = false;
          const { next } = this;
          this.next = null;
          if (next) this.refresh(cx2, { quiet: next === "quiet" });
        }
        if (changed) cx2.notify();
      }
    });
  }

  // Takes what a read found. A part that is the same keeps its old object. -> whether something changed
  keepRead(read) {
    const same = { entries: sameEntries, marks: sameMarks, ignored: sameSet };
    const changed = Object.keys(read).filter((key) => !(same[key] ?? Object.is)(this[key], read[key]));
    for (const key of changed) this[key] = read[key];
    return changed.length > 0;
  }

  // Reads the folders that are open in the tree and not listed yet.
  loadFolders(paths, cx) {
    const context = this.context;
    const missing = paths.filter((p) => !this.entries.has(p));
    if (!missing.length) return;
    cx.spawn(async (cx2) => {
      try {
        for (const path of missing) {
          const listed = await listFolder(`${context.cwd}/${path}`);
          if (!this.current(context) || !this.tree.folders.has(path)) continue;
          const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
          const { list, limited } = capEntries(listed, used);
          this.entries.set(path, list);
          if (limited) this.limited = true;
        }
      } catch {
        // A folder that went away is not an error of the module: the next read drops it.
      } finally {
        cx2.notify();
      }
    });
  }

  toggle(path, cx) {
    this.tree = toggleFolder(this.tree, path);
    if (this.tree.folders.has(path)) this.loadFolders([path], cx);
    else for (const key of [...this.entries.keys()]) if (key === path || key.startsWith(`${path}/`)) this.entries.delete(key);
    cx.notify();
  }

  collapse(cx) {
    this.tree = collapseAll(this.tree);
    this.entries = new Map([["", this.entries.get("") ?? []]]);
    cx.notify();
  }

  // ---- The open file (AC-B2-FILES-1, 2, 5 to 8) ----

  closeDoc() {
    this.doc?.state?.release();
    this.doc = null;
    tellUnsaved();
  }

  // One Editor state per loaded file. The syntax colors come from the theme now; Herdr has no set_readonly, so Edit makes a new state.
  makeState(doc, { readonly, value }) {
    const t = theme();
    const state = EditorState.new({
      language: languageOf(doc.path), value, readonly, line_numbers: true, folding: false, soft_wrap: true, font_size: 12, syntax: syntaxOf(t, isDark(t)),
    });
    doc.themeKey = themeKey(t);
    // `change` fires on typing, not on set_value. Typing the saved text back is not an edit.
    if (!readonly) {
      state.on("change", (_e, cx) => {
        if (this.doc !== doc || doc.state !== state) return;
        const edited = state.value() !== doc.loaded;
        if (edited !== doc.edited) { doc.edited = edited; tellUnsaved(); cx.notify(); }
      });
    }
    return state;
  }

  swapState(doc, readonly, value) {
    const old = doc.state;
    doc.state = this.makeState(doc, { readonly, value });
    old?.release();
  }

  // Reads the file and draws it. `quiet` keeps the old preview until the new one lands; `changed` drops the read when the text is
  // the same as the one shown; `replaceEdits` replaces even edited text (Reload).
  loadDoc(path, cx, { line = null, editing = false, quiet = false, changed = false, replaceEdits = false } = {}) {
    const context = this.context, previous = this.doc;
    const doc = { path, name: leafOf(path), loading: true, loaded: "", gone: false, size: 0, edited: false, editing: false, conflict: null, state: null, model: null, error: null, guard: { ok: false }, themeKey: null, line, saving: false };
    if (!quiet) { this.closeDoc(); this.doc = doc; }
    cx.spawn(async (cx2) => {
      let read = null;
      try {
        read = await readFile(`${context.cwd}/${path}`);
      } catch {
        read = null;
      }
      if (!this.current(context)) return;
      if (quiet) {
        // An item that moved while it was read has another path by now: the old path says nothing about it.
        if (this.doc !== previous || previous.path !== path || (previous.edited && !replaceEdits)) return;
        // A file that is gone (text null) and an empty one both have "" as `loaded`.
        if (changed && read && read.text === (previous.gone ? null : previous.loaded)) return;
      } else if (this.doc !== doc) {
        return;
      }
      if (!read) {
        doc.error = "Cannot preview this file";
      } else {
        const model = previewModel({ name: doc.name, text: read.text, size: read.size });
        doc.model = model;
        doc.size = read.size;
        doc.loaded = read.text ?? "";
        doc.gone = read.text === null;
        doc.guard = editGuard({ kind: model.kind, size: read.size, remote: false, text: read.text });
        if (model.kind === "text") {
          const edit = editing && doc.guard.ok;
          doc.state = this.makeState(doc, { readonly: !edit, value: read.text });
          doc.editing = edit;
          const range = doc.line ? hitRange(read.text, doc.line) : null;
          if (range) doc.state.set_selected_range(range);
        }
      }
      doc.loading = false;
      if (quiet) { this.closeDoc(); this.doc = doc; }
      cx2.notify();
    });
  }

  // The file may have changed on disk: the new text shows, unless there are unsaved edits (never replaced). While a change runs the file may
  // be on its way to another path: the read after the change looks at it.
  syncDoc(cx) {
    const doc = this.doc;
    if (!doc || doc.loading || doc.edited || doc.error || state.busy) return;
    this.loadDoc(doc.path, cx, { editing: doc.editing, quiet: true, changed: true });
  }

  // Reload (the banner, or after a question): reads the disk again and drops the edits.
  reload(cx) {
    const doc = this.doc;
    if (!doc) return;
    doc.conflict = null;
    this.loadDoc(doc.path, cx, { editing: doc.editing, quiet: true, replaceEdits: true });
  }

  // Shows the line a Search hit named: it is selected, and the Editor scrolls to a selection.
  // A request is read in render, and Herdr refuses set_selected_range there: the selection runs from a task (R64), after a wait, because the
  // task starts inside that render.
  showLine(doc, line, cx) {
    if (doc.loading) { doc.line = line; return; }
    cx.spawn(async (cx2) => {
      await null;
      if (this.doc !== doc || !doc.state) return;
      const range = hitRange(doc.state.value(), line);
      if (range) doc.state.set_selected_range(range);
      cx2.notify();
    });
  }

  // The theme changed: the Editor takes its colors at creation, so the state is made again with the same text.
  retheme(t, cx) {
    const doc = this.doc;
    if (!doc?.state || doc.loading || doc.themeKey === themeKey(t)) return;
    doc.themeKey = themeKey(t);
    cx.spawn(async (cx2) => {
      if (this.doc !== doc || !doc.state) return;
      this.swapState(doc, !doc.editing, doc.state.value());
      cx2.notify();
    });
  }

  // ---- Select, and the question that guards unsaved edits ----

  select(path, cx, line = null, type = "select") {
    if (this.asking) return;
    ui.notice = null;
    if (this.doc?.path === path) {
      if (line) this.showLine(this.doc, line, cx);
      this.ensurePreview();
      this.tree = selectFile(this.tree, path);
      cx.notify();
      return;
    }
    const plan = leavePlan({ edited: Boolean(this.doc?.edited), intent: { type, path, line } });
    if (plan.ask) { this.asking = plan.pending; cx.notify(); return; }
    this.openFile(path, cx, line);
  }

  // A file click shows the Preview: it opens when it was collapsed, hidden or collapsed by Maximize on the Tree (AC-B3-FILES-1).
  ensurePreview() {
    const from = this.sections();
    const next = ensureOpen(from, "preview");
    if (next !== from) this.writeSections(next);
  }

  openFile(path, cx, line = null) {
    this.ensurePreview();
    ui.notice = null;
    this.tree = selectFile(this.tree, path);
    this.loadDoc(path, cx, { line });
    cx.notify();
  }

  // Runs what the person wanted once the edits are saved or dropped.
  proceed(intent, cx) {
    switch (intent.type) {
      case "select": pickRow(this, intent.path); this.openFile(intent.path, cx, intent.line ?? null); break;
      case "open-request": this.openFile(intent.path, cx, intent.line ?? null); break;
      case "leave-edit": this.leaveEdit(cx); break;
      case "place": this.switchTo(intent.place, cx); break;
      case "reload": this.reload(cx); break;
      case "batch": intent.run(cx); break;
      case "close-window": closeOverlay(this.overlay); break;
      default: break;
    }
  }

  dropEdits() {
    const doc = this.doc;
    if (doc?.state && doc.edited) doc.state.set_value(doc.loaded);
    if (doc) { doc.edited = false; doc.conflict = null; }
    tellUnsaved();
  }

  // A question is answered once, and only while it is the one on the card: after Cancel a Save that ends late starts nothing (R115). `copy` and
  // `doc` of the question name the edits, which can be in another copy of the module.
  askSave(cx) {
    const pending = this.asking;
    if (!pending) return;
    const { copy = this, doc = this.doc } = pending;
    const answered = (cx2) => { this.asking = null; this.proceed(pending, cx2); cx2.notify(); };
    // The edits went away meanwhile (saved, or closed, in their own copy).
    if (copy.doc !== doc || !doc?.edited) { answered(cx); return; }
    copy.save(cx, {
      onOk: (cx2) => { if (this.asking === pending) answered(cx2); },
      onFail: () => {
        if (this.asking !== pending) return;
        this.asking = null;
        this.dropRequest();
        // The card of a conflict shows in the copy with the edits.
        if (copy !== this && doc.conflict) ui.notice = doc.conflict;
      },
    });
  }

  askDiscard(cx) {
    const pending = this.asking;
    if (!pending) return;
    const { copy = this, doc = this.doc } = pending;
    if (doc?.saving) { ui.notice = BUSY; cx.notify(); return; }
    this.asking = null;
    if (copy.doc === doc) copy.dropEdits();
    if (copy !== this) copy.redraw?.();
    this.proceed(pending, cx);
    cx.notify();
  }

  // Cancel and a failed Save drop the request kept while the card was open (R72-10, R74). Only a Files request is marked.
  dropRequest() {
    const raw = shared(OPEN_KEY);
    if (raw?.module === "files" && raw.id != null) this.handled = raw.id;
    this.kept = null;
  }

  askCancel(cx) {
    const pending = this.asking;
    this.asking = null;
    if (pending?.type === "place") this.declined = pending.key;
    this.dropRequest();
    cx.notify();
  }

  // A native window has no Escape or close-veto of its own. Its own Close and Escape use the same unsaved question as the panel.
  closeWindow(cx) {
    const doc = this.doc;
    if (doc?.saving) { ui.notice = BUSY; cx.notify(); return; }
    const plan = leavePlan({ edited: Boolean(doc?.edited), intent: { type: "close-window" } });
    if (plan.ask) this.asking = plan.pending;
    else closeOverlay(this.overlay);
    cx.notify();
  }

  windowKey(event, cx) {
    if (event.key !== "escape") return;
    cx.stop_propagation();
    this.closeWindow(cx);
  }

  // ---- Edit and Save ----

  toggleEdit(cx) {
    const doc = this.doc;
    if (!doc?.state || !doc.model || this.asking) return;
    if (!doc.editing) {
      if (!doc.guard.ok || this.context.remote) return;
      this.swapState(doc, false, doc.loaded);
      doc.editing = true;
      cx.notify();
      return;
    }
    const plan = leavePlan({ edited: doc.edited, intent: { type: "leave-edit" } });
    if (plan.ask) { this.asking = plan.pending; cx.notify(); return; }
    this.leaveEdit(cx);
  }

  leaveEdit(cx) {
    const doc = this.doc;
    if (!doc?.state) return;
    this.swapState(doc, true, doc.loaded);
    doc.editing = false;
    doc.edited = false;
    doc.conflict = null;
    tellUnsaved();
    cx.notify();
  }

  // Save: one compare-and-swap write against the text as it was loaded. A file changed outside is never overwritten.
  save(cx, then = {}) {
    const doc = this.doc, context = this.context;
    if (!doc?.state || !doc.editing || doc.saving) return;
    // The file may be on its way to another path.
    if (state.busy) { ui.notice = BUSY; cx.notify(); return; }
    const text = doc.state.value(), loaded = doc.loaded, abs = `${context.cwd}/${doc.path}`;
    const guard = context.remote ? editGuard({ kind: "text", size: 0, remote: true, text }) : doc.guard;
    doc.saving = true;
    state.saves += 1;
    // The write ends also when the copy that asked for it closes, so neither mark can stay on.
    const written = detached(cx, async () => {
      let r;
      try {
        r = await saveFile({ abs, text, loaded, guard, deps: { writeTextFile } });
        if (r.wrote) await afterSave(abs);
      } finally {
        doc.saving = false;
        state.saves -= 1;
      }
      if (this.doc !== doc || !this.current(context)) return null;
      if (r.ok) {
        doc.loaded = text;
        doc.edited = doc.state.value() !== text;
        tellUnsaved();
        doc.conflict = null;
        ui.notice = null;
        doc.size = utf8Length(text);
        doc.model = { ...doc.model, footer: footerOf(doc.name, doc.size) };
      } else if (r.conflict) {
        doc.conflict = r.message;
        if (ui.notice === BUSY) ui.notice = null;
      } else ui.notice = r.message ?? r.reason;
      return r;
    });
    cx.spawn(async (cx2) => {
      const r = await written;
      if (r && !r.ok) then.onFail?.(cx2);
      else if (r && !doc.edited) then.onOk?.(cx2);
      this.redraw?.();
      cx2.notify();
    });
  }

  // ---- Search asked to open a file (plan 2.6): open its folders, select it and show the line ----

  readRequest(cx) {
    if (this.context?.remote) return;
    // The unsaved-edit card comes first: the request stays unhandled until the answer (R72-10).
    // It is kept on first sight (id + seen) and applied after Save or Discard, whatever its age, for at most 60 s (R73).
    const now = Date.now(), current = shared(OPEN_KEY);
    if (this.asking) {
      const live = { handled: this.handled, now, root: this.context?.cwd };
      if (current?.id !== this.kept?.raw.id && (openRequest(current, live) || requestOutside(current, live))) this.kept = { raw: current, seen: now };
      return;
    }
    let at = now;
    if (this.kept) {
      const { raw: old, seen } = this.kept;
      this.kept = null;
      if (current?.id === old.id) {
        if (now - seen > KEEP_MS) { this.handled = old.id; return; }
        at = old.at;
      }
    }
    const raw = current;
    const args = { handled: this.handled, now: at, root: this.context?.cwd };
    if (requestOutside(raw, args)) {
      this.handled = raw.id;
      ui.notice = "That file is not in the folder Files shows";
      return;
    }
    const request = openRequest(raw, args);
    if (!request) return;
    this.handled = request.id;
    this.tree = { ...this.tree, folders: revealPath(this.tree, request.path).folders };
    this.loadFolders(ancestors(request.path), cx);
    this.select(request.path, cx, request.line, "open-request");
  }

  // ---- Copy path, Send to agent ----

  copy(cx) {
    const path = this.tree.selected;
    if (!path) return;
    cx.write_to_clipboard(copyPathText({ root: this.context.cwd, path }));
    notify({ title: "Path copied", level: "success" });
  }

  // The plan for the selected file and the focused agent; the same call gives the reason a disabled button shows.
  plan() {
    const pick = pickAgent({ agents: agents(), focused: focused(), spaces: spaces(), memory: this.memory });
    this.memory = pick.memory;
    return sendPlan({ root: this.context.cwd, path: this.tree.selected, agent: pick.agent, space: spaces().find((s) => s.id === pick.spaceId) });
  }

  send(cx) {
    const plan = this.plan();
    if (!plan.ok) { notify({ title: plan.reason, level: "info" }); return; }
    sendToAgent(cx, this.guard, plan);
  }

  // ---- New file ----

  // New file goes in the folder of the selected file, else in the root.
  newDir() {
    return this.tree.selected ? dirOf(this.tree.selected) : "";
  }

  startNaming(cx) {
    if (ui.naming) { this.cancelNaming(cx); return; }
    openNaming(this, { kind: "file", dir: this.newDir(), menu: false }, cx);
    cx.notify();
  }

  cancelNaming(cx) {
    ui.naming = null;
    ui.nameError = null;
    cx.notify();
  }

  // A new item shows in the tree; a new file also opens in the Preview.
  made(path, kind, cx) {
    this.tree = { ...this.tree, folders: revealPath(this.tree, path).folders };
    this.loadFolders(ancestors(path), cx);
    if (kind === "file") this.select(path, cx);
  }

  // ---- Right-click menus and their requests (ADR-0010) ----

  openPreviewMenu(event, cx) {
    const doc = this.doc;
    if (!doc?.state) return;
    const menu = previewMenu({
      value: doc.state.value(), range: doc.state.selected_range?.() ?? { start: 0, end: 0 }, abs: `${this.context.cwd}/${doc.path}`, root: this.context.cwd,
    });
    openMenu(event, cx, { mod: MOD, items: menu.items, target: { path: doc.path, dir: false }, texts: menu.texts });
  }

  // The one request a popup row posted, run once: only for this mod, younger than 5 s, not run before (by this copy or another).
  consumeMenu(cx) {
    const done = (Array.isArray(shared(MENU_DONE_KEY)) ? shared(MENU_DONE_KEY) : []).filter((id) => typeof id === "string");
    const request = pendingMenu(shared(MENU_KEY), { mod: MOD, handled: new Set([...this.menuHandled, ...done]), now: Date.now() });
    if (!request) return;
    this.menuHandled.add(request.id);
    setShared(MENU_DONE_KEY, [...done, request.id].slice(-8));
    if (!this.context?.cwd || this.context.remote) return;
    runMenu(this, request, cx);
  }

  // The item is in the Trash: the preview and the tree let go of it.
  removed(path) {
    if (this.doc && isInside(this.doc.path, path)) this.closeDoc();
    const selected = this.tree.selected && isInside(this.tree.selected, path) ? null : this.tree.selected;
    this.tree = { folders: new Set([...this.tree.folders].filter((p) => !isInside(p, path))), selected };
    this.dropEntries(path);
  }

  // The item has a new path: the open file follows it, with the same Edit state (AC-B2-FILES-15, AC-D1-MOVE-7).
  moved(from, to) {
    this.tree = {
      folders: new Set([...this.tree.folders].map((p) => movedPath(p, from, to))),
      selected: this.tree.selected ? movedPath(this.tree.selected, from, to) : null,
    };
    if (this.doc) { this.doc.path = movedPath(this.doc.path, from, to); this.doc.name = leafOf(this.doc.path); tellUnsaved(); }
    this.dropEntries(from);
  }

  // The row of an item that went away leaves the tree now; the read after the change lists the folders again.
  dropEntries(path) {
    for (const key of [...this.entries.keys()]) if (isInside(key, path)) this.entries.delete(key);
    const parent = dirOf(path);
    if (this.entries.has(parent)) this.entries.set(parent, this.entries.get(parent).filter((e) => e.name !== leafOf(path)));
  }

  // ---- The sections of the card (ADR-0008): read in render, written only at the end of a gesture ----

  sections() {
    return readSections(shared(sectionsKey("files")), SPEC);
  }

  writeSections(next) {
    setShared(sectionsKey("files"), next);
  }

  // ---- Render ----

  render(cx) {
    const t = theme(), dark = isDark(t);
    if (this.popup) return MenuPopup.render(t, dark, props(), cx);
    if (this.fileWindow) return this.renderFileWindow(t, dark, cx);
    ui.owner = this;
    const place = this.place();
    this.space = place.space ?? null;
    this.follow(place, cx);
    const shown = this.shown();
    // The panel shows again (or this module) while edits are unsaved: the card asks first (R38).
    if (shown && !this.wasShown && this.doc?.edited && !this.asking) this.asking = leavePlan({ edited: true, intent: { type: "reload" } }).pending;
    this.wasShown = shown;
    if (this.context.stale && shown) { this.context.stale = false; this.refresh(cx); }
    // Both act while this render runs, before it draws what they change: a notify() is not needed, and Herdr refuses it here.
    const quiet = { notify() {}, spawn: (...args) => cx.spawn(...args) };
    this.readRequest(quiet);
    this.consumeMenu(quiet);
    this.retheme(t, cx);
    const cwd = this.context.cwd;
    const rows = drawRows(this, dark);
    const remote = Boolean(this.context.remote);
    const shows = filesState({ folder: cwd, remote, loading: this.loading, error: this.error, rowCount: this.entries.get("")?.length ?? 0 });
    this.drewLoading = shows.kind === "loading";
    const header = filesHeader(t, { folder: folderName(cwd), full: fullProps() });
    const cards = [this.context.remote ? null : this.worktrees.render(t, place.focus, this.context.cwd ?? null), ...this.cards(t, dark)];
    if (shows.kind !== "ready" && shows.kind !== "empty") return card(t, dark, header, ...cards, stateView(t, shows, (_e, cx2) => { this.error = null; this.refresh(cx2); cx2.notify(); }));
    return card(t, dark, header, ...cards, this.stack(t, dark, rows, shows.kind === "empty"));
  }

  renderFileWindow(t, dark, cx) {
    ui.owner = this;
    this.retheme(t, cx);
    const doc = this.doc;
    const close = Button("files-window-close", t, { label: "Close", variant: "outline", size: "sm", tip: "Close window", onClick: (_e, cx2) => this.closeWindow(cx2) });
    return fileWindowView(t, {
      name: doc?.name ?? "File", path: this.fileWindow.file, focus: this.windowFocus, onKey: (e, cx2) => this.windowKey(e, cx2),
      buttons: [...(doc?.state ? this.previewControls(t) : []), close], cards: this.cards(t, dark, true), body: this.previewSection(t, dark),
    });
  }

  previewControls(t) {
    const doc = this.doc;
    return previewButtons(t, {
      onCopy: (_e, cx) => this.copy(cx),
      onSend: (_e, cx) => this.send(cx),
      sendReason: this.plan().reason ?? null,
      onEdit: (_e, cx) => this.toggleEdit(cx),
      editing: doc.editing,
      editReason: doc.loading ? "Loading…" : doc.guard?.ok ? null : doc.guard?.reason ?? "This file cannot be edited",
      onSave: (_e, cx) => this.save(cx),
      edited: doc.edited,
    });
  }

  // The questions and notices of the card; they are drawn whatever the sections show (R37).
  cards(t, dark, standalone = false) {
    const doc = this.doc, out = [];
    const words = [ui.notice, state.working].filter(Boolean).join("\n");
    if (words) out.push(noticeLine(t, words));
    if (doc?.conflict) out.push(conflictCard(t, dark, { message: doc.conflict, onReload: (_e, cx) => { this.reload(cx); cx.notify(); }, onKeep: (_e, cx) => { doc.conflict = null; cx.notify(); } }));
    if (this.asking) {
      out.push(askCard(t, dark, { name: (this.asking.doc ?? doc)?.name ?? "", onSave: (_e, cx) => this.askSave(cx), onDiscard: (_e, cx) => this.askDiscard(cx), onCancel: (_e, cx) => this.askCancel(cx) }));
    }
    if (standalone) return out;
    if (ui.confirm) {
      out.push(confirmCard(t, dark, {
        ...deleteWords(ui.confirm),
        busy: ui.confirm.busy,
        onCancel: (_e, cx) => { ui.confirm = null; cx.notify(); },
        onConfirm: (_e, cx) => confirmDelete(this, cx),
      }));
    }
    if (ui.renaming) {
      out.push(renameCard(t, dark, {
        name: ui.renaming.name, input: ui.renaming.view.renameField, error: ui.renaming.error, busy: ui.renaming.busy,
        onCancel: (_e, cx) => { ui.renaming = null; cx.notify(); },
        onConfirm: (_e, cx) => confirmRename(this, cx),
      }));
    }
    if (ui.naming) {
      const { dir, kind } = ui.naming, folder = kind === "folder";
      const where = `${folder ? "New folder in" : "In"} ${dir || "the folder root"}`;
      out.push(newFileRow(t, dark, { input: ui.naming.view.nameField, error: ui.nameError, where, folder, onCancel: (cx) => this.cancelNaming(cx) }));
    }
    return out;
  }

  // The resizable stack: the tree and the preview, each under a header of its own.
  // `empty`: the folder has nothing in it; the stack still draws so New file stays reachable (R52).
  stack(t, dark, rows, empty = false) {
    const doc = this.doc;
    const titles = { tree: treeTitle(), preview: doc?.name ?? "Preview" };
    const spec = SPEC.map((s) => ({ ...s, title: titles[s.id] }));
    // With no file open there is nothing to preview.
    const still = doc ? [] : ["preview"], drawn = () => endEmptyMax(this.sections(), still);
    const on = (id) => ({
      onToggle: () => this.writeSections(toggleCollapsed(drawn(), id)),
      onMax: () => this.writeSections(toggleMax(drawn(), id, SPEC)),
    });
    const buttons = doc ? [previewCaption(t, doc.edited), ...this.previewControls(t)] : [];
    const state = foldEmpty(this.sections(), still);
    const bodies = {
      tree: () => treeArea(t, rows, treeHandlers(this), { empty, note: this.limited ? "File list limited to 500 entries per folder and 5000 in total" : null }),
      preview: () => this.previewSection(t, dark),
    };
    return sectionStack(t, {
      module: "files",
      state,
      spec,
      // Only the sections that are drawn open are built.
      bodies: openBodies(state, spec, bodies),
      headers: { tree: { ...on("tree"), buttons: treeButtons(t, { newReason: this.context.remote ? MAC_ONLY : null, onNew: (_e, cx) => this.startNaming(cx), onCollapse: (_e, cx) => this.collapse(cx) }) }, preview: { ...on("preview"), buttons } },
      onResize: (sizes) => this.writeSections(applyResize(drawn(), SPEC, sizes, still)),
    });
  }

  // The box of the selected file: the Editor (or a message) and the footer.
  previewSection(t, dark) {
    const doc = this.doc;
    if (!doc) return stateLine(t, "Select a file to preview");
    if (doc.loading) return stateLine(t, "Loading…");
    if (doc.error || !doc.model) return stateLine(t, doc.error ?? "Cannot preview this file");
    return div().flex().flex_col().flex_1().min_h(0)
      .child(previewBody(t, dark, doc.model, { state: doc.state, onMenu: (e, cx) => this.openPreviewMenu(e, cx) }))
      .child(previewFooter(t, doc.model));
  }
}
