// Vault module of Slate Herdr: the notes of an Obsidian vault in the right sidebar. Three views as sections (Notes, Note,
// Graph), a right-click menu on the tree, New note, New folder, Rename and Delete, a Markdown reader, an editor and Send to
// agent for the open note. The vault folder is shared with Herdsidian (AC-VLT-1); its space links are not used (AC-B3-VLT-2).
// Colors come from theme() and palette.js (ADR-0003). Every save, create, rename and trash goes through vault-model.js.
import { View } from "gpui-kit";
import { EditorState, InputState, ScrollHandle } from "gpui-base";
import {
  theme, settings, agents, spaces, focused, run, notify, nextCommand, shared, setShared, props, checking, watchFolder, readTextFile,
  layout, window,
} from "herdr";
import { isDark } from "./tokens.js";
import { panelState } from "./panel.js";
import { fullProps } from "./full.js";
import { askLink } from "./browser-link.js";
import { Button, card, moduleHeader, sectionStack } from "./ui.js";
import { base, hidden, leafOf, linkTarget, resolve } from "./notes.js";
import { canSend, pickAgent } from "./agent-send.js";
import { backoffMs, mergeChanged, touches, underVault } from "./notes-io.js";
import { extrasOf } from "./palette.js";
import { MENU_KEY, pendingMenu } from "./menu.js";
import { MenuPopup, openMenu } from "./menu-view.js";
import { applyResize, endEmptyMax, foldEmpty, ensureOpen, openBodies, readSections, sectionsKey, toggleCollapsed, toggleHidden, toggleMax } from "./sections.js";
import { checkNoteName, folderLabel } from "./note-prompt.js";
import { movedState, removedState, safeRel } from "./note-actions.js";
import {
  REMOTE_TEXT, SORT_KEY, SORT_ORDERS, createFolder, createNote, createUntitled, deleteCard, effectiveOrder, localGraph, menuTexts,
  needsAnswer, noteMenu, openRequest, outsideChange, readerMemo, renameNote, saveNote, sendOpenNote, treeRows, trashNote, vaultState,
} from "./vault-model.js";
import {
  ABANDONED, chooseVault, directory, folderDeps, indexVault, itemsIn, kindOf, loadTree, newNoteDeps, readNote, renameDeps, saveDeps,
  sharePick, trashDeps, vaultPath,
} from "./vault-source.js";
import { askView, deleteView, flashView, namePrompt, noteButtons, stateView, viewsButton } from "./vault-card-view.js";
import { lineAtView, noteScrolls } from "./vault-scroll.js";
import { treeView } from "./vault-tree-view.js";
import { conflictView, editBar, noticeView, readerView } from "./vault-reader-view.js";
import { graphView } from "./vault-graph-view.js";

const MOD = "sh-vault";
const ICONS = "mods/sh-vault";
const SECTIONS = sectionsKey("vault");
const PROPS_KEY = "slate-herdr.vault.props";
const HANDLED_KEY = `${MENU_KEY}.handled.${MOD}`;
const KEEP_HANDLED = 16;
// The waits of lib/watch.js. Its watchRoot does not fit: it names no paths, skips folders called "build", and ends when the watch fails.
const QUIET_MS = 600;
const MAX_WAIT_MS = 2500;
const OPEN_KEY = "slate-herdr.open";
const NOT_IN_VAULT = "That note is not in the vault shown";
const HOLDS_ACTIONS = "note";
// Notes and Note show; Graph starts hidden. The Note starts collapsed (R90) and takes the rest of the height when open; it is never hidden (AC-B3-VLT-5, kept by R58a): it holds New note, Edit and Send.
const SPEC = [
  { id: "notes", title: "Notes", size: 220, shown: true },
  { id: "note", title: "Note", size: null, shown: true, collapsed: true },
  { id: "graph", title: "Graph", size: 200, shown: false },
];
const LINKS_NOT_UPDATED = "Links to this note were not updated.";

const why = (e) => e?.message ?? String(e);
const leaf = (path) => (path ?? "").split("/").filter(Boolean).pop() ?? "";
const idsOf = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);

// The name prompt, the Delete card and the one-line report are one thing for every copy of this mod: the copies share one
// runtime (full width shows a second one), and the copy that took a menu request is not always the one that is drawn (R35).
// `owner` is the copy that opened the prompt. Its field is the one drawn, and Herdr releases that field when the copy closes.
const ui = { naming: null, error: null, confirm: null, flash: null, busy: false, owner: null };

export default class Vault extends View {
  init(_props, cx) {
    // The popup copy of a right-click menu draws its rows and starts nothing (ADR-0010).
    this.popup = Boolean(props()?.menu);
    if (this.popup) return;
    this.vault = null; this.switching = false; this.declined = undefined; this.generation = 0;
    this.entries = new Map(); this.folders = new Set(); this.all = []; this.order = null; this.obsidian = null;
    this.listError = null; this.loading = false; this.again = undefined; this.watchHandle = null; this.readTicket = 0;
    this.index = null;
    // The changed paths of the quiet period that runs (or null), and the ones that wait to be read.
    this.batch = null; this.unread = new Set();
    this.note = null; this.loaded = ""; this.text = ""; this.editor = null; this.conflict = null; this.notice = null; this.asking = null;
    this.docs = readerMemo();
    // The tree and the reader are drawn anew at times (Edit, a section that opens): the handles keep where they were.
    this.treeScroll = ScrollHandle.new();
    this.readScrolls = noteScrolls(() => ScrollHandle.new());
    this.memory = {}; this.guard = { sending: false }; this.saving = null; this.width = 340;
    // A request found at start was posted before this copy lived: it never runs (shared() is persisted).
    this.menuHandled = new Set([shared(MENU_KEY)?.id].filter(Boolean));
    this.openHandled = null;
    Object.assign(ui, { naming: null, error: null, confirm: null, flash: null, busy: false, owner: null });
    this.nameField = InputState.new({ placeholder: "Name" });
    this.nameField.on("submit", (_e, cx2) => this.submitName(cx2));
    if (checking()) return;
    sharePick();
    this.setVault(vaultPath(), cx);
    cx.spawn(async (cx2) => {
      for (;;) {
        const name = await nextCommand();
        if (name === "send") this.send(cx2);
        if (name === "save") this.save(false, cx2);
        if (name === "mode") this.toggleEdit(cx2);
        cx2.notify();
      }
    });
  }

  // Herdr closes this copy and releases its name field: the prompt goes with it.
  async close() {
    if (ui.owner !== this) return;
    Object.assign(ui, { naming: null, error: null, owner: null });
  }

  // While a save runs the note is not clean, whatever its text: `loaded` is about to change.
  get dirty() { return Boolean(this.note) && (this.text !== this.loaded || this.savingThis() !== null); }
  get nameInput() { return (ui.owner ?? this).nameField; }

  // The focused space is on another machine: Vault paths are local to this Mac (Rename and Delete are refused).
  isRemote() {
    const all = spaces(), here = focused()?.space;
    return Boolean((all.find((s) => s.id === here) ?? all.find((s) => s.active))?.machine);
  }

  // ---- The vault folder, the tree and the index

  // The folder shown follows Herdsidian's: whenever it differs from ours, nothing is asked or switching, and the person did not
  // decline it while edits are unsaved, the switch runs after this render. Unsaved edits ask first (Save or Discard runs it).
  followVault(cx) {
    if (checking() || this.switching || this.asking) return;
    const path = vaultPath();
    if (path === this.vault || (this.dirty && this.declined === path)) return;
    this.switching = true;
    cx.spawn(async (cx2) => {
      await cx2.sleep(0);
      this.switching = false;
      // The pending switch reads the folder at the time it runs, so a move back to the vault shown leaves nothing to do.
      this.leave((cx3) => this.setVault(vaultPath(), cx3), cx2);
      cx2.notify();
    });
  }

  setVault(path, cx) {
    if (path === this.vault) return;
    this.watchHandle?.cancel();
    this.watchHandle = null;
    this.closeNote();
    this.readScrolls.forget();
    this.treeScroll.release();
    this.treeScroll = ScrollHandle.new();
    this.vault = path; this.generation++;
    this.entries = new Map(); this.folders = new Set(); this.all = []; this.order = null; this.obsidian = null; this.listError = null;
    this.loading = false; this.again = undefined; this.index = null;
    this.batch = null; this.unread = new Set();
    Object.assign(ui, { naming: null, error: null, confirm: null, flash: null });
    if (!path) return;
    this.load(cx);
    this.watch(cx);
  }

  // Herdsidian shows another vault, and this one stays while unsaved edits wait for Save or Discard.
  get switchHeld() {
    return Boolean(this.vault) && vaultPath() !== this.vault;
  }

  load(cx, changed = null) {
    const vault = this.vault;
    if (!vault) return;
    if (this.loading) { this.again = this.again === undefined ? changed : mergeChanged(this.again, changed); return; }
    this.loading = true;
    cx.spawn(async (cx2) => {
      try {
        // Work for a vault that is no longer the one shown stops at its next step (a left-behind copy starts no more commands).
        const still = () => this.vault === vault && vaultPath() === vault;
        const read = await loadTree(vault, [...this.folders], { last: this.obsidian, stored: shared(SORT_KEY), still });
        if (this.vault !== vault) return;
        this.order = read.order; this.obsidian = read.obsidian; this.entries = read.entries; this.all = read.listed.notes; this.listError = null;
        for (const folder of [...this.folders]) if (!read.entries.has(folder)) this.folders.delete(folder);
        cx2.notify();
        const index = await indexVault(vault, this.all, this.index, changed, still);
        if (this.vault === vault) this.index = index;
      } catch (e) {
        if (e !== ABANDONED && this.vault === vault) this.listError = why(e);
      }
      if (this.vault !== vault) return;
      this.loading = false;
      if (this.again !== undefined) { const queued = this.again; this.again = undefined; this.load(cx2, queued); }
      cx2.notify();
    });
  }

  // One watch per vault shown; a newer one (another vault) ends this one. A failed watch retries after a growing wait.
  watch(cx) {
    const vault = this.vault, generation = this.generation;
    cx.spawn(async (cx2) => {
      let failures = 0;
      while (this.generation === generation) {
        try {
          const handle = watchFolder(vault);
          this.watchHandle = handle;
          const changed = await handle;
          if (this.generation !== generation) return;
          failures = 0;
          if (!changed.length || changed.every((p) => underVault([p], vault) && hidden(vault, p))) continue;
          this.collect(cx2, changed);
        } catch {
          if (this.generation !== generation) return;
          failures++;
          await cx2.sleep(backoffMs(failures));
        }
      }
    });
  }

  // One read per quiet period, with every path of it; the wait from the first change is capped, so constant writes still show.
  collect(cx, changed) {
    const batch = this.batch ??= { paths: new Set(), since: Date.now(), turn: 0 };
    for (const path of changed) batch.paths.add(path);
    const turn = ++batch.turn, left = () => MAX_WAIT_MS - (Date.now() - batch.since);
    cx.spawn(async (cx2) => {
      await cx2.sleep(Math.max(0, Math.min(QUIET_MS, left())));
      // Read already, of another vault, or a newer change waits in its place.
      if (this.batch !== batch || (batch.turn !== turn && left() > 0)) return;
      this.batch = null;
      for (const path of batch.paths) this.unread.add(path);
      this.readUnread(cx2);
    });
  }

  // Someone can see Vault: the window is visible and Vault is the child shown of the side panel. A layout without that panel cannot say, so
  // it counts as shown.
  shown() {
    const { hidden: closed, active } = panelState(layout());
    return window()?.visible !== false && !closed && (active === undefined || active === "vault");
  }

  // Reads what changed on disk, once. Not shown: it waits, and the render that shows Vault again reads it.
  readUnread(cx) {
    if (!this.shown() || !this.unread.size) return;
    const changed = [...this.unread];
    this.unread.clear();
    this.load(cx, changed);
    this.refreshNote(cx, changed);
  }

  toggleFolder(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(`${path}/`)) { this.folders.delete(folder); this.entries.delete(folder); }
      return cx.notify();
    }
    this.folders.add(path);
    const vault = this.vault, order = this.order;
    cx.spawn(async (cx2) => {
      try {
        const list = await directory(`${vault}/${path}`, order ?? "alphabetical");
        if (this.vault === vault && this.folders.has(path)) this.entries.set(path, list);
      } catch (e) {
        if (this.vault === vault) this.listError = why(e);
      }
      cx2.notify();
    });
  }

  // ---- The open note (AC-VLT-4, 6, 8)

  closeNote() {
    this.editor?.release();
    this.editor = null; this.note = null; this.loaded = ""; this.text = ""; this.conflict = null; this.notice = null; this.asking = null;
  }

  // A note click (tree row, graph node, wikilink) shows the note: the Note section opens first when it is collapsed or covered
  // by a Maximize on another view (R55). It runs after the unsaved question, so Cancel changes nothing.
  open(path, cx, edit = false) {
    this.leave((cx2) => { this.ensureNote(); this.read(path, cx2, edit); }, cx);
  }

  ensureNote() {
    const from = this.sections();
    const next = ensureOpen(from, HOLDS_ACTIONS);
    if (next !== from) setShared(SECTIONS, next);
  }

  // Runs `next(cx)` now, or after Save or Discard when the open note has unsaved changes.
  leave(next, cx) {
    if (!this.dirty) return next(cx);
    this.asking = next;
    cx.notify();
  }

  // Only the newest read may show. Edits typed while it ran are never replaced silently: the person is asked first.
  // force: the reader asked to replace the text (Reload, Discard).
  read(path, cx, edit = false, force = false) {
    const vault = this.vault, ticket = ++this.readTicket;
    cx.spawn(async (cx2) => {
      const text = await readNote(vault, path).catch(() => null);
      if (this.vault !== vault || ticket !== this.readTicket) return;
      if (text === null) { this.notice = `Cannot read ${path}`; return cx2.notify(); }
      if (this.savingThis() || (this.dirty && !force)) {
        this.asking = (cx3) => this.read(path, cx3, edit, force);
        return cx2.notify();
      }
      const cursor = this.note === path ? this.editor?.selected_range?.() : null;
      this.closeNote();
      this.note = path; this.loaded = text; this.text = text;
      this.readScrolls.of(path);
      if (edit) { this.startEditing(); this.placeCursor(cursor); }
      cx2.notify();
    });
  }

  startEditing() {
    const t = theme();
    this.editor = EditorState.new({
      language: "markdown", value: this.text, soft_wrap: true, line_numbers: false, folding: false, font_family: settings().font_family, font_size: 13,
      syntax: { heading: t.foreground, strong: t.foreground, link: t.muted, code: t.muted, quote: t.muted, list: t.muted },
    });
    this.editor.on("change", (_e, cx2) => { this.text = this.editor.value(); cx2.notify(); });
  }

  // The editor scrolls to its cursor. Never during a render: Herdr refuses it there. The text can be shorter than it was.
  placeCursor(range) {
    if (!range) return;
    const last = this.text.length;
    this.editor.set_selected_range({ start: Math.min(range.start, last), end: Math.min(range.end, last) });
  }

  // Back to reading saves the note (the pencil, Done and the key).
  toggleEdit(cx) {
    if (!this.note) return;
    if (this.editor) {
      this.text = this.editor.value(); this.editor.release(); this.editor = null;
      this.save(false, cx);
    }
    else {
      const at = lineAtView(this.text, this.readScrolls.of(this.note).handle);
      this.startEditing();
      if (at !== null) this.placeCursor({ start: at, end: at });
    }
    cx.notify();
  }

  // Back to the text as it was loaded, then what waited for the answer. A save that runs puts that text back on disk first, and then goes on.
  discard(cx) {
    this.text = this.loaded;
    this.editor?.set_value(this.loaded);
    const running = this.savingThis();
    if (running) running.next = { text: this.loaded, force: false }; // also in place of an Overwrite that waits
    else {
      const next = this.asking;
      this.asking = null;
      next?.(cx);
    }
    cx.notify();
  }

  // The save that runs for the open note, or null.
  savingThis() {
    return this.saving?.note === this.note && this.saving?.vault === this.vault ? this.saving : null;
  }

  // One write of a note at a time: a second one would take the first for a change from outside. It waits with the newest text, also when that
  // is the old text again: the write that runs makes it a change. The writes are in a task with no owner, so closing this copy stops none.
  save(force, cx) {
    const running = this.savingThis(), text = this.text;
    if (running) { running.next = { text, force: force || Boolean(running.next?.force) }; return; }
    if (!this.note || (!this.dirty && !force)) return;
    const job = this.saving = { note: this.note, vault: this.vault, next: null, changed: null, ended: null };
    const here = () => this.note === job.note && this.vault === job.vault;
    let done;
    job.ended = new Promise((resolve) => { done = resolve; });
    cx.spawn(async () => {
      try {
        const r = await this.write(job, { text, force, loaded: this.loaded });
        if (!here()) return;
        this.loaded = r.loaded;
        if (r.ok) { this.conflict = null; this.notice = null; }
        else if (r.conflict) this.conflict = r.message;
        else this.notice = r.error;
      } finally {
        if (this.saving === job) this.saving = null;
        done();
      }
    }, { owner: null });
    cx.spawn(async (cx2) => {
      await job.ended;
      if (!here()) return;
      if (job.changed) this.refreshNote(cx2, job.changed);
      // Typing again while the save ran leaves the note dirty: the question stays and shows again (R31).
      if (this.asking && !this.dirty) {
        const next = this.asking;
        this.asking = null;
        next(cx2);
      }
      cx2.notify();
    });
  }

  // Writes `one` and then what came in while it ran. Each Overwrite forces once: after a write that worked the text on disk is known, and a
  // forced one that was refused met a newer change.
  // -> the last answer, with `loaded` = the text on disk as far as this copy knows
  async write(job, one) {
    for (;;) {
      const r = await saveNote({ vault: job.vault, note: job.note, ...one, deps: saveDeps });
      const loaded = r.ok ? r.loaded : one.loaded, next = job.next;
      job.next = null;
      if (!next || (r.ok ? next.text === loaded : one.force || !next.force)) return { ...r, loaded };
      one = { text: next.text, loaded, force: !r.ok };
    }
  }

  // The note changed on disk: the new text shows unless there are unsaved edits (AC-VLT-8).
  refreshNote(cx, changed) {
    const note = this.note, vault = this.vault;
    if (!note || !touches(changed, vault, note)) return;
    // While a save runs, what is on disk can be our own text: look again when it ends.
    const later = () => { const job = this.savingThis(); if (job) job.changed = changed; return Boolean(job); };
    if (later()) return;
    cx.spawn(async (cx2) => {
      const disk = await readTextFile(`${vault}/${note}`).catch(() => null);
      if (this.note !== note || later()) return;
      const r = outsideChange({ loaded: this.loaded, disk, text: this.text });
      if (r.action !== "reload") return;
      this.loaded = r.loaded; this.text = r.text;
      if (this.editor) {
        const cursor = this.editor.selected_range?.();
        this.editor.set_value(r.text);
        this.placeCursor(cursor);
      }
      cx2.notify();
    });
  }

  follow(seg, cx) {
    if (seg.path) return this.open(seg.path, cx);
    this.notice = `No note named "${seg.target}"`;
    cx.notify();
  }

  // A click in the reader: a wikilink (a note: URL) opens the note; a web link asks where to open.
  link(url, cx) {
    if (/^https?:/i.test(url)) return askLink(url) || cx.open_url?.(url);
    if (!url.startsWith("note:") || !this.note) return;
    const target = linkTarget(url);
    this.follow({ target, path: resolve(this.all, this.note, target) }, cx);
  }

  // ---- The name prompt: New note, New folder, Rename (AC-B2-VLT-6, 7, 16)

  // op: "note" | "folder" | "rename". `dir` is the folder it happens in; Rename names the item (rel, kind) and prefills its name.
  openPrompt(spec, cx) {
    ui.naming = spec; ui.error = null; ui.confirm = null; ui.flash = null; ui.owner = this;
    this.nameField.set_value(spec.prefill ?? "");
    cx.spawn(async (cx2) => {
      await cx2.sleep(0);
      this.nameField.focus();
      cx2.notify();
    });
  }

  startNaming(cx) {
    if (!this.vault) return;
    this.openPrompt({ op: "note", dir: "" }, cx);
    cx.notify();
  }

  // OK or Enter. A refused name keeps the prompt and the typed text, and says why; nothing is written then.
  // Every write is create-only, so a second press cannot overwrite what the first made.
  submitName(cx) {
    const p = ui.naming;
    if (!p || !this.vault) return;
    const vault = this.vault, typed = this.nameInput.value();
    cx.spawn(async (cx2) => {
      let r;
      try {
        // The save that runs writes to the old name: it ends first.
        if (p.op === "rename" && this.saving) {
          await this.saving.ended;
          if (ui.naming !== p) return;
        }
        r = await this.makeNamed(p, typed, vault);
      } catch (e) {
        r = { ok: false, reason: why(e) };
      }
      if (this.vault !== vault) return cx2.notify();
      if (r.ok) this.named(p, r, cx2);
      else if (ui.naming === p) ui.error = r.reason;
      cx2.notify();
    });
  }

  makeNamed(p, typed, vault) {
    if (p.op === "folder") return createFolder({ vault, dir: p.dir, typed, deps: folderDeps });
    if (p.op === "rename") return renameNote({ vault, rel: p.rel, kind: p.kind, typed, remote: this.isRemote(), deps: renameDeps });
    const check = checkNoteName(typed);
    if (check.kind === "refused") return { ok: false, reason: check.reason };
    if (check.kind === "untitled") return createUntitled({ vault, dir: p.dir, deps: newNoteDeps });
    return createNote({ vault, dir: p.dir, typed, deps: newNoteDeps });
  }

  // The prompt worked: close it, show the new tree and, for a note, the note.
  named(p, r, cx) {
    if (ui.naming === p) { ui.naming = null; ui.error = null; }
    if (p.op === "rename") {
      const moved = movedState({ note: this.note, selected: null, folders: this.folders, entries: this.entries, all: this.all, recent: [] }, r.from, r.to);
      this.readScrolls.moved(r.from, r.to);
      this.note = moved.note; this.folders = moved.folders; this.entries = moved.entries; this.all = moved.all;
      ui.flash = LINKS_NOT_UPDATED;
      // A save that started while the file moved had the old name.
      if (this.dirty && !this.editor) this.save(false, cx);
      this.load(cx);
      return;
    }
    if (p.dir) this.folders.add(p.dir);
    this.load(cx);
    if (p.op === "note") this.open(r.path, cx, true);
  }

  // ---- Delete and Rename from the menu (AC-B2-VLT-13 to 17)

  // The target as the menu named it: a path and a kind, or null.
  targetOf(target) {
    return typeof target?.path === "string" && typeof target?.kind === "string" ? target : null;
  }

  // Delete and Rename ask first when the open note has edits that the action would lose; a remote space refuses in words.
  guarded(tgt, then, cx) {
    if (!this.vault) return;
    if (this.isRemote()) { ui.flash = REMOTE_TEXT; return; }
    if (this.switchHeld) { ui.flash = "Rename and Delete wait: Herdsidian shows another vault now."; return; }
    if (tgt.path === "" || !safeRel(tgt.path).ok || !["note", "dir"].includes(tgt.kind)) { ui.flash = "Nothing to change there"; return; }
    const next = (cx2) => this.checked(tgt, then, cx2);
    if (needsAnswer({ note: this.note, dirty: this.dirty, rel: tgt.path })) this.asking = next;
    else next(cx);
  }

  // The item is still there and still the kind the menu said, then `then` runs.
  checked(tgt, then, cx) {
    const vault = this.vault;
    cx.spawn(async (cx2) => {
      let found = null;
      try {
        found = await kindOf(vault, tgt.path);
      } catch (e) {
        ui.flash = why(e);
        return cx2.notify();
      }
      if (this.vault !== vault || vaultPath() !== vault) return;
      if (found !== tgt.kind) ui.flash = found ? `${leaf(tgt.path)} is not a ${tgt.kind === "dir" ? "folder" : "note"}` : `${leaf(tgt.path)} is no longer there`;
      else await then(found, cx2);
      cx2.notify();
    });
  }

  requestDelete(tgt, cx) {
    this.guarded(tgt, async (kind) => {
      const count = kind === "dir" ? await itemsIn(this.vault, tgt.path).catch(() => null) : null;
      ui.naming = null; ui.flash = null; ui.confirm = { rel: tgt.path, kind, name: kind === "dir" ? leafOf(tgt.path) : base(tgt.path), count };
    }, cx);
  }

  requestRename(tgt, cx) {
    this.guarded(tgt, (kind, cx2) => {
      this.openPrompt({ op: "rename", rel: tgt.path, kind, prefill: kind === "dir" ? leafOf(tgt.path) : base(tgt.path) }, cx2);
    }, cx);
  }

  // The press on Move to Trash: the one place a delete starts.
  deleteConfirm(cx) {
    const c = ui.confirm, vault = this.vault;
    if (!c || ui.busy || !vault) return;
    ui.confirm = null;
    // Edits typed after the card opened are asked about first; Save or Discard then brings the card back, Cancel drops the delete.
    if (needsAnswer({ note: this.note, dirty: this.dirty, rel: c.rel })) {
      this.asking = (cx2) => { ui.confirm = c; cx2.notify(); };
      return cx.notify();
    }
    ui.busy = true;
    // The open note is clean here (checked just above), so it closes now: the file is about to go.
    const gone = removedState({ note: this.note, selected: null, folders: this.folders, entries: this.entries, all: this.all, recent: [] }, c.rel);
    if (this.note && gone.note === null) this.closeNote();
    cx.notify();
    cx.spawn(async (cx2) => {
      const r = await trashNote({ vault, rel: c.rel, remote: this.isRemote(), deps: trashDeps });
      ui.busy = false;
      if (this.vault !== vault) return cx2.notify();
      if (!r.ok) ui.flash = r.reason;
      else { this.readScrolls.forget(c.rel); this.folders = gone.folders; this.entries = gone.entries; this.all = gone.all; }
      this.load(cx2);
      cx2.notify();
    });
  }

  // ---- The open request from Search (ADR-0012): once, through open(), so unsaved edits are asked first and the Note section opens (R55).
  // It waits while the vault is not the one shown; a request outside the vault is said once and opens nothing. The notice clears when a note opens.
  readRequest(cx) {
    if (checking() || !this.vault || this.vault !== vaultPath()) return;
    const request = openRequest(shared(OPEN_KEY), { handled: this.openHandled, now: Date.now(), vault: this.vault });
    if (!request) return;
    this.openHandled = request.id;
    if (request.outside) {
      this.notice = NOT_IN_VAULT;
      return;
    }
    this.open(request.path, cx);
  }

  // ---- The menu: popup rows come back as one request (ADR-0010, R35)

  handledIds() {
    return new Set([...this.menuHandled, ...idsOf(shared(HANDLED_KEY))]);
  }

  // The request for this mod, once: it is marked handled in shared() in the same turn, so the other copy sees it.
  takeMenu(cx) {
    const request = pendingMenu(shared(MENU_KEY), { mod: MOD, handled: this.handledIds(), now: Date.now() });
    if (!request) return;
    this.menuHandled.add(request.id);
    setShared(HANDLED_KEY, [...idsOf(shared(HANDLED_KEY)).filter((id) => id !== request.id), request.id].slice(-KEEP_HANDLED));
    this.runMenu(request, cx);
  }

  runMenu({ op, target }, cx) {
    if (op.startsWith("view-")) return this.toggleView(op.slice("view-".length));
    if (op.startsWith("sort-")) return this.pickSort(op.slice("sort-".length), cx);
    const tgt = this.targetOf(target);
    if (!tgt) return;
    if (op === "new-note" || op === "new-folder") {
      const dir = tgt.kind === "root" ? "" : tgt.path;
      if (!this.vault || !["root", "dir"].includes(tgt.kind) || !safeRel(dir, { allowRoot: true }).ok) return;
      this.openPrompt({ op: op === "new-note" ? "note" : "folder", dir }, cx);
    } else if (op === "rename") this.requestRename(tgt, cx);
    else if (op === "delete") this.requestDelete(tgt, cx);
  }

  // The stored record, with the Note never hidden: it holds the Vault actions (a hidden Note from an old record is drawn anyway).
  sections() {
    let raw = shared(SECTIONS);
    // A B2 record that maximized the Context (a view that is gone): the maximize ends and what was before comes back.
    if (raw && typeof raw === "object" && typeof raw.max === "string" && !SPEC.some((s) => s.id === raw.max)) {
      raw = { ...raw, max: null, collapsed: raw.before?.collapsed ?? [], sizes: { ...raw.sizes, ...raw.before?.sizes }, before: null };
    }
    const stored = readSections(raw, SPEC);
    return stored.hidden.includes(HOLDS_ACTIONS) ? { ...stored, hidden: stored.hidden.filter((id) => id !== HOLDS_ACTIONS) } : stored;
  }

  storeSections(next, cx) {
    setShared(SECTIONS, next);
    cx.notify();
  }

  // The Views menu: the last shown view cannot be hidden (toggleHidden says null).
  toggleView(id) {
    if (id === HOLDS_ACTIONS || !SPEC.some((s) => s.id === id)) return;
    const next = toggleHidden(this.sections(), id, SPEC);
    if (next) setShared(SECTIONS, next);
  }

  pickSort(id, cx) {
    if (!SORT_ORDERS.some((o) => o.id === id)) return;
    setShared(SORT_KEY, id);
    this.load(cx);
  }

  viewsMenu(event, cx) {
    const hiddenIds = this.sections().hidden;
    const shown = SPEC.filter((s) => !hiddenIds.includes(s.id)).length;
    const items = SPEC.map(({ id, title }) => {
      const on = !hiddenIds.includes(id);
      const reason = id === HOLDS_ACTIONS ? "The Note view holds the Vault actions" : on && shown <= 1 ? "At least one view stays shown" : null;
      return { id: `view-${id}`, label: title, checked: on, ...(reason && { disabled: reason }) };
    });
    openMenu(event, cx, { mod: MOD, items, target: { kind: "views" }, texts: {} });
  }

  sortMenu(event, cx) {
    const now = effectiveOrder(shared(SORT_KEY), this.obsidian);
    const items = SORT_ORDERS.map((o) => ({ id: `sort-${o.id}`, label: o.label, checked: o.id === now }));
    openMenu(event, cx, { mod: MOD, items, target: { kind: "sort" }, texts: {} });
  }

  treeMenu(target, event, cx) {
    if (!this.vault) return;
    openMenu(event, cx, { mod: MOD, items: noteMenu(target.kind, { remote: this.isRemote() }), target, texts: menuTexts(this.vault, target.path) });
  }

  // ---- Send to agent (AC-B3-VLT-7): the open note's path to the focused agent

  // The focused agent and its space. The memory of the last agent per space is kept here.
  agentScene() {
    const all = spaces();
    const picked = pickAgent({ agents: agents(), focused: focused(), spaces: all, memory: this.memory });
    this.memory = picked.memory;
    return { agent: picked.agent, space: all.find((s) => s.id === picked.spaceId) ?? null };
  }

  // Why Send is off, in words, or undefined when it works.
  sendOff() {
    if (!this.note) return "Open a note to send it";
    const s = this.agentScene();
    return canSend({ agent: s.agent, space: s.space, notes: [this.note] }).reason ?? undefined;
  }

  send(cx) {
    if (!this.vault) return;
    const s = this.agentScene();
    const name = s.agent?.program?.name ?? s.agent?.app ?? "the agent";
    sendOpenNote({ cx, guard: this.guard, note: this.note, vault: this.vault, agent: s.agent, name, space: s.space, deps: { run, focused, notify } });
  }

  // ---- Render

  callbacks() {
    return this.handlers ??= {
      newNote: (_e, cx) => this.startNaming(cx),
      edit: (_e, cx) => this.toggleEdit(cx),
      views: (e, cx) => this.viewsMenu(e, cx),
      sort: (e, cx) => this.sortMenu(e, cx),
      menu: (target, e, cx) => this.treeMenu(target, e, cx),
      open: (path, cx) => this.open(path, cx),
      toggle: (path, cx) => this.toggleFolder(path, cx),
      sendToAgent: (_e, cx) => this.send(cx),
      nameOk: (_e, cx) => this.submitName(cx),
      nameCancel: (_e, cx) => { ui.naming = null; ui.error = null; cx.notify(); },
      deleteConfirm: (_e, cx) => this.deleteConfirm(cx),
      deleteCancel: (_e, cx) => { ui.confirm = null; cx.notify(); },
      flashClose: (_e, cx) => { ui.flash = null; cx.notify(); },
      cancel: (_e, cx) => { this.asking = null; this.declined = vaultPath(); cx.notify(); },
      stateAction: (kind, cx) => {
        if (kind === "no-vault") cx.spawn(async (cx2) => { this.setVault(await chooseVault(), cx2); cx2.notify(); });
        else { this.listError = null; this.load(cx); cx.notify(); }
      },
      save: (_e, cx) => this.save(false, cx),
      reload: (_e, cx) => { this.conflict = null; this.read(this.note, cx, Boolean(this.editor), true); },
      overwrite: (_e, cx) => this.save(true, cx),
      discard: (_e, cx) => this.discard(cx),
      link: (url, cx) => this.link(url, cx),
      props: (cx) => { setShared(PROPS_KEY, shared(PROPS_KEY) !== true); cx.notify(); },
      // The text of a note has 0 px until Herdr has built it: that is not its height.
      textHeight: (place, px, cx) => {
        const height = px / settings().zoom;
        if (place && height > 0 && height !== place.height) { place.height = height; cx.notify(); }
      },
      size: (width, cx) => { if (width !== this.width) { this.width = width; cx.notify(); } },
      collapse: (id, cx) => this.storeSections(toggleCollapsed(this.drawn(), id), cx),
      maximize: (id, cx) => this.storeSections(toggleMax(this.drawn(), id, SPEC), cx),
      resize: (sizes, cx) => {
        const state = this.drawn(), next = applyResize(state, SPEC, sizes, this.emptySections());
        if (next !== state) this.storeSections(next, cx);
      },
    };
  }

  // With no note open there is nothing to read and no links to draw.
  emptySections() {
    return this.note || this.editor ? [] : ["note", "graph"];
  }

  drawn() {
    return endEmptyMax(this.sections(), this.emptySections());
  }

  // The header buttons of one section: Sort in Notes, and Maximize (Restore while it is the maximized one) in every one.
  headersOf(t, sections, on) {
    return Object.fromEntries(SPEC.map(({ id }) => {
      const full = sections.max === id, empty = this.emptySections().includes(id);
      const buttons = [
        ...(id === "notes" ? [Button("vault-sort", t, { icon: `${ICONS}/sort.svg`, variant: "ghost", size: "md", tip: "Sort", onClick: on.sort })] : []),
        ...(id === "note" ? noteButtons(t, { editing: Boolean(this.editor), canEdit: Boolean(this.note), sendOff: this.sendOff() }, on) : []),
        Button(`max-${id}`, t, {
          icon: `${ICONS}/${full ? "restore" : "maximize"}.svg`, variant: "ghost", size: "md", tip: full ? "Restore" : "Maximize",
          disabled: empty ? "Open a note first" : null, onClick: (_e, cx) => on.maximize(id, cx),
        }),
      ];
      return [id, { buttons, onToggle: (_e, cx) => on.collapse(id, cx), onMax: empty ? undefined : (_e, cx) => on.maximize(id, cx) }];
    }));
  }

  render(cx) {
    const t = theme(), dark = isDark(t);
    if (this.popup) return MenuPopup.render(t, dark, props(), cx);
    const extras = extrasOf(t, dark), on = this.callbacks();
    this.followVault(cx);
    this.takeMenu(cx);
    // It runs inside this render, before the question it may ask is drawn: a notify() is not needed, and Herdr refuses it here.
    this.readRequest({ notify() {}, spawn: (...args) => cx.spawn(...args) });
    this.readUnread(cx);
    const state = vaultState({ vault: this.vault, loading: this.loading && this.all.length === 0, error: this.listError });
    const editing = Boolean(this.editor);
    // The module header holds the name, the vault name, Views and Expand (R58b); New note, Edit and Send are in the Note section header.
    // The only action in the module header is Views (R58): it opens the menu that shows and hides the sections, so it never hides.
    const buttons = this.vault ? [viewsButton(t, on)] : [];
    const header = moduleHeader(t, { name: "Vault", context: this.vault ? leaf(this.vault) : "", buttons, full: fullProps() });
    // Without a vault there is nothing to show. A listing that is loading or failed shows in the Notes view; the others stay.
    if (state.kind === "no-vault") return card(t, dark, header, stateView(t, state, on));

    // The header of Note keeps its press: it counts for the note that opens later.
    const empty = this.emptySections(), sections = { ...foldEmpty(this.sections(), empty), empty: empty.filter((id) => id !== "note") };
    const bodies = {
      notes: () => (state.kind === "ready"
        ? treeView(t, treeRows({ entries: this.entries, open: this.folders, selected: this.note }), on, this.treeScroll)
        : stateView(t, state, on)),
      note: () => readerView(t, dark, {
        note: this.note, doc: this.note && !editing ? this.docs.get(this.note, this.text) : null, editing, editor: this.editor,
        propsOpen: shared(PROPS_KEY) !== true, place: this.readScrolls.known(this.note),
      }, on),
      graph: () => graphView(t, dark, extras, { graph: this.index ? localGraph(this.index, this.note) : { nodes: [], edges: [] }, width: this.width }, on),
    };
    // Only the views that are drawn open are built: a hidden or collapsed view costs nothing.
    const open = openBodies(sections, SPEC, bodies);
    const naming = ui.naming;
    const parts = [
      header,
      ui.flash ? flashView(t, ui.flash, on) : null,
      this.switchHeld && this.declined === vaultPath() ? noticeView(t, "A switch to another vault is on hold: save or discard your edits to follow Herdsidian.") : null,
      // What guards the open note is drawn at card level, whatever the sections show (R37).
      editing ? editBar(t, { dirty: this.dirty }, on) : null,
      this.conflict ? conflictView(t, dark, this.conflict, on) : null,
      this.notice ? noticeView(t, this.notice) : null,
      this.asking ? askView(t, dark, on) : null,
      naming ? namePrompt(t, dark, {
        title: { note: "Name the note", folder: "Name the folder", rename: naming.kind === "dir" ? "Rename folder" : "Rename note" }[naming.op],
        where: naming.op === "rename" ? naming.rel : folderLabel(naming.dir), nameInput: this.nameInput, nameError: ui.error,
      }, on) : null,
      ui.confirm ? deleteView(t, dark, deleteCard(ui.confirm), on) : null,
      sectionStack(t, { module: "vault", state: sections, spec: SPEC, bodies: open, headers: this.headersOf(t, sections, on), onResize: on.resize }),
    ];
    return card(t, dark, ...parts.filter(Boolean));
  }
}
