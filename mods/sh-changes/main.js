// Changes module of Slate Herdr: the files git lists for the focused space in two lists (Staged, Not staged), the diff
// of the selected file below them (beside them when the module is expanded and wide), and the Commit area, all in one view (AC-CHG-8).
// Every write goes through WriteGate (commit-gate.js) on the lock shared with the Git module; reads never write the index
// (changes-read.js).
// Colors come from theme() (ADR-0003); state is shown in words, never in a color.
import { View, div } from "gpui-kit";
import { InputState, ScrollHandle, VirtualListScrollHandle } from "gpui-base";
import { theme, focused, spaces, layout, window, checking, shared, setShared, settings, props, appHome } from "herdr";
import { panelState } from "./panel.js";
import { fullProps, fullOn } from "./full.js";
import { isDark, TYPE } from "./tokens.js";
import { card, moduleHeader, Button, sectionHeader, sectionStack, divider, stateLine } from "./ui.js";
import { ensureOpen, sectionsKey, readSections, applyResize, toggleCollapsed, toggleMax, openBodies } from "./sections.js";
import { sharedLock } from "./lock-shared.js";
import { io, watchRoot } from "./changes-io.js";
import { due } from "./idle.js";
import { readChanges, readPatch, readSignatures, sameBody, sameRead } from "./changes-read.js";
import { branchLabel, headerText, rowActions, viewState } from "./changes-model.js";
import {
  DIFF_KEY, isOneBar, isWide, readDiffPrefs, viewRows, colsOf, splitReason, viewReason, sameLayout, nextUnviewed, drawnRows, listChild, anchorIndex, titleRows,
} from "./changes-diff-model.js";
import { closedContext, wholeOff } from "./changes-context.js";
import { hunkPill } from "./changes-hunk.js";
import { DRAFT_KEY, DRAFT_MS, DraftKeeper } from "./changes-draft.js";
import { ROW_H, viewMode } from "./diff.js";
import { VIEWED_KEY, rowKey, viewedOf, withViewed, progress } from "./changes-viewed.js";
import { iconsOn } from "./file-icons.js";
import { commitDisabledReason, commitLabel, stageAllReason } from "./commit.js";
import { WriteGate } from "./commit-gate.js";
import { listRows, listView, viewedLabel } from "./changes-list-view.js";
import { diffView } from "./changes-diff-view.js";
import { wideView } from "./changes-wide-view.js";
import { FileColumn } from "./changes-column.js";
import { commitView } from "./changes-commit-view.js";
import { clickRow, keyDown, toggleWhole } from "./changes-diff-ctl.js";
import { joinCopies, leaveCopies, openRowMenu, readOpen, takeMenuRequest } from "./changes-menu-ctl.js";
import { MenuPopup } from "./menu-view.js";
import { ofPick } from "./worktrees.js";
import { REPOS_KEY, REPOS_STARTED, reposFor } from "./repos.js";
import { activeOf, arranged, childrenBefore, isOpen, repoHead, shortName, totalOf } from "./changes-repos.js";
import { WorktreeBar, placeNow } from "./worktree-bar.js";
import { NO_LINES, imageSides, pictureLayout } from "./changes-image-model.js";
import { readSides } from "./changes-image-io.js";

const POLL_MS = 5000;
// The repos that are not the active one are read again every third round.
const OTHERS_EVERY = 3;
const MAX_FAILS = 3;
const COLS_MARGIN = 1.15;
// The lists and the diff are two panels of the shared resizable stack (AC-B2-CHG-1); the commit area is below the stack.
// The lists scroll inside their panel, so the diff and the commit area stay in the view.
const SECTIONS = sectionsKey("changes");
const SPEC = [
  { id: "lists", title: "Files", size: 220, shown: true },
  { id: "diff", title: "Diff", size: null, shown: true, collapsed: true },
];

export default class Module extends View {
  init(_props, cx) {
    // The popup copy of a right-click menu draws its rows and starts nothing (ADR-0010).
    this.popup = Boolean(props()?.menu);
    if (this.popup) return;
    joinCopies(this);
    this.lock = sharedLock();
    this.gate = new WriteGate(io, this.lock);
    this.input = InputState.new({ placeholder: "Describe the change" });
    this.draft = new DraftKeeper(() => shared(DRAFT_KEY), (record) => setShared(DRAFT_KEY, record));
    this.input.on("change", (_e, c) => this.typed(c));
    this.input.on("submit", (e, c) => { if (e?.secondary) this.submit(c); });
    this.worktrees = new WorktreeBar("mods/sh-changes", cx);
    this.cwd = null;
    this.pin = null; // the picked worktree that `cwd` is
    this.read = null;
    // shared() is kept on disk: a list of an earlier session goes, also when the sidebar that looks for repos is hidden.
    if (!checking() && !globalThis[REPOS_STARTED]) {
      globalThis[REPOS_STARTED] = true;
      if (shared(REPOS_KEY)) setShared(REPOS_KEY, null);
    }
    // A folder with several repos (changes-repos.js): [{ path, read }], the path of the active one (`read` is its read), the groups the
    // person opened or folded, and the list these came from. null: `cwd` is in one repo.
    Object.assign(this, { repos: null, at: null, folds: new Map(), roots: null });
    this.loading = false;
    // Counts the reads and the patch reads started: an answer that is not the last one is dropped.
    this.readTicket = 0;
    this.patchTicket = 0;
    this.selected = null;
    this.body = null;
    // The picked hunk { body, at }: it counts only while `body` is the one on screen, so another file or a changed diff takes it off.
    this.pick = null;
    // The sides of a picture { body, sides }, read once for the body they belong to.
    this.pictures = null;
    this.hovered = null;
    this.watching = null;
    this.watchToken = 0;
    this.repoRoot = null;
    // The open request from Files (ADR-0012): the last id read, and a fresh one kept until the first read lands.
    this.openHandled = null;
    this.openPending = null;
    // The keys read around the lists and around the diff (a click gives the focus), the diff's scroll, and the module width in px.
    this.focus = cx.focus_handle();
    this.focusDiff = cx.focus_handle();
    this.lines = VirtualListScrollHandle.new();
    this.listScroll = ScrollHandle.new();
    // The rows that had no signature when a press asked for one (a folder, a submodule): Viewed is off for them until the next read.
    this.noSig = new Set();
    this.width = null;
    this.column = new FileColumn();
    this.drawn = null;
    // The signatures of the viewed rows, as read at the last read (changes-viewed.js).
    this.sigs = new Map();
    this.sigTicket = 0;
    cx.spawn(async (cx) => {
      for (let tick = 1; ; tick++) {
        await cx.sleep(POLL_MS);
        // A third of the rate while Herdr is not the app in front (idle.js); the folder watch still reads at once.
        if (!checking() && window()?.visible && due(window().active, tick) && this.cwd && this.shown() && !this.remote()) await this.refresh(cx, tick % OTHERS_EVERY === 0);
      }
    });
  }

  // Herdr closes this copy: a draft that still waits is saved now, and a menu it opened may be answered by another copy.
  async close() {
    this.draft?.save();
    leaveCopies(this);
  }

  // A key in the message field: the draft is saved after a quiet period.
  typed(cx) {
    const ticket = this.draft.typed(this.input.value());
    cx.notify();
    cx.spawn(async (c) => {
      await c.sleep(DRAFT_MS);
      this.draft.saveLater(ticket);
    });
  }

  // The state a press hands to the gate: the last read, as the person saw it.
  ctx() {
    const read = this.read;
    return Object.freeze({
      root: read.root, on: null, head: read.head, op: read.op, note: null,
      latest: (path) => read.entries.find((e) => e.path === path)?.xy ?? null,
      staged: read.staged, notStaged: read.notStaged,
    });
  }

  rows() {
    return this.read?.state === "ready" ? [...this.read.staged, ...this.read.notStaged] : [];
  }

  // Reads the repos of the folder: all of them, or the active one and those not read yet. -> [{ path, read }]
  readRepos(roots, all) {
    return Promise.all(roots.map(async (path) => {
      const old = this.repos?.find((repo) => repo.path === path);
      if (old && !all && path !== this.at) return old;
      const read = await readChanges(io, { cwd: path, on: null }), fails = (old?.fails ?? 0) + 1;
      // One read that fails is no news: the rows stay, and the writes ask git again anyway.
      return read.state !== "ready" && old?.read.state === "ready" && fails < MAX_FAILS ? { path, read: old.read, fails } : { path, read };
    }));
  }

  // The other repo of the list that holds the file `path`, or null.
  repoOf(path) {
    const repo = typeof path === "string" ? this.repos?.find(({ read }) => read.state === "ready" && path.startsWith(`${read.root}/`)) : null;
    return repo && repo.path !== this.at ? repo.path : null;
  }

  // Makes another repo of the list the active one: a press on one of its files, or an open request. What was open for the old one goes.
  // -> whether it changed; the caller reads it again: what the list says of it can be some rounds old.
  turnTo(path, cx) {
    const repo = this.repos?.find((one) => one.path === path);
    if (!repo || path === this.at || repo.read.state !== "ready") return false;
    // A read that runs is about the old one.
    this.readTicket++;
    this.loading = false;
    this.at = path;
    this.read = repo.read;
    this.adopt(cx);
    cx.notify();
    return true;
  }

  activate(path, cx) {
    if (this.turnTo(path, cx)) cx.spawn((c) => this.refresh(c, false));
  }

  // Reads the repo of the folder shown; later reads keep the old rows until the new ones land.
  async refresh(cx, all = true) {
    const { cwd, pin } = this;
    if (!cwd || this.remote()) return;
    const ticket = ++this.readTicket;
    this.loading = true;
    const roots = this.roots;
    const found = roots ? await this.readRepos(roots, all) : null;
    const alone = found ? null : ofPick(await readChanges(io, { cwd, on: null }), pin);
    if (ticket !== this.readTicket || cwd !== this.cwd || pin !== this.pin) return;
    this.loading = false;
    const repos = found && arranged(found, this.repos), active = repos && activeOf(repos, this.at, Boolean(this.gate.card) || this.input.value().trim() !== "");
    const read = alone ?? active?.read ?? { state: "norepo" };
    const sameList = JSON.stringify(repos) === JSON.stringify(this.repos);
    if (!sameList) this.repos = repos;
    this.at = active?.path ?? null;
    // The same answer as the one on screen: its objects stay and nothing is drawn again (a redraw draws the whole window).
    const same = sameRead(this.read, read), marked = this.noSig.size > 0;
    if (!same) this.read = read;
    if (read.state === "ready") this.adopt(cx);
    else {
      this.draft.save();
      this.gate.cancel();
      this.unfollow();
      this.repoRoot = null;
      this.selected = null;
      this.body = null;
      this.sigs = new Map();
    }
    if (!same || !sameList || marked) cx.notify();
    if (read.state === "ready") await Promise.all([this.selected ? this.loadBody(cx) : null, this.loadMarks(cx)]);
  }

  // What the module holds follows the repo of `this.read`.
  adopt(cx) {
    const { read } = this;
    // Another repo: the card, the press read and an old outcome go. The same repo keeps them through a poll.
    if (read.root !== this.repoRoot) {
      this.gate.drop(read.root, null);
      this.sigs = new Map();
      // The same path can be in both: its diff is of the old one.
      if (this.repos) Object.assign(this, { body: null, pick: null, selected: null });
    }
    // The field takes the draft of this repo; what was not saved of the other one is saved first.
    if (read.root !== this.draft.root) this.input.set_value(this.draft.open(read.root));
    this.noSig = new Set();
    this.repoRoot = read.root;
    this.follow(read.root, cx);
    this.keepSelection();
  }

  // The signatures of the rows that have a mark: a viewed file whose content changed loses its mark at this read. A failed read keeps
  // the mark and the file shows as not viewed. With no mark in the repo this runs no git call.
  async loadMarks(cx) {
    const root = this.read.root, marks = viewedOf(shared(VIEWED_KEY), root);
    const rows = this.rows().filter((r) => rowKey(r) in marks);
    const ticket = ++this.sigTicket;
    const sigs = rows.length ? await readSignatures(io, { root, on: null }, rows) : new Map();
    if (ticket !== this.sigTicket || this.read?.root !== root) return;
    const latest = viewedOf(shared(VIEWED_KEY), root);
    let raw = shared(VIEWED_KEY), changed = false;
    // A mark that was made or marked again while this read ran is newer than the read: its own signature stays.
    const next = new Map([...this.sigs].filter(([key]) => latest[key] !== undefined && latest[key] !== marks[key]));
    for (const [key, sig] of sigs) {
      if (latest[key] !== marks[key]) continue;
      if (marks[key] !== sig) { raw = withViewed(raw, root, key, null); changed = true; } else next.set(key, sig);
    }
    if (changed) setShared(VIEWED_KEY, raw);
    // The same signatures as before draw nothing new; a mark that went does.
    const still = next.size === this.sigs.size && [...next].every(([key, sig]) => this.sigs.get(key) === sig);
    this.sigs = next;
    if (!still || changed) cx.notify();
  }

  // The selected row of the new read: the same file and list, else the same file, else the first row.
  keepSelection() {
    const rows = this.rows();
    const key = this.selected ? rowKey(this.selected) : null;
    const same = rows.find((r) => rowKey(r) === key) ?? rows.find((r) => r.path === this.selected?.path) ?? rows[0] ?? null;
    if (!same) this.body = null;
    if (same && rowKey(same) !== key) this.lines.scroll_to_item(0);
    this.selected = same;
  }

  follow(root, cx) {
    if (this.watching === root) return;
    this.unfollow();
    this.watching = root;
    // One token per follow: a loop lives only while its token is the last one, so a switch never leaves two.
    const token = ++this.watchToken;
    // A change while Changes is not shown reads nothing; the poll reads when it is shown again.
    this.stopWatch = watchRoot(cx, root, () => this.watchToken === token, (c) => { if (this.shown()) this.refresh(c, false); });
  }

  // Ends the live watch: its token goes and the pending host watch is cancelled.
  unfollow() {
    this.watching = null;
    this.watchToken++;
    this.stopWatch?.();
    this.stopWatch = null;
  }

  // The focused space lives on another machine: Changes reads this Mac only.
  remote() {
    const space = focused()?.space;
    return Boolean(spaces().find((s) => s.id === space)?.machine);
  }

  // Whether Changes is the module shown now: the panel is visible and Changes is the active child of side-body.
  shown() {
    const { hidden, active } = panelState(layout());
    return !hidden && active === "changes";
  }

  async loadBody(cx) {
    const row = this.selected, root = this.read.root;
    const ticket = ++this.patchTicket;
    const body = await readPatch(io, { root, on: null }, row, row.section);
    if (ticket !== this.patchTicket || this.selected !== row) return;
    this.show({ key: rowKey(row), ...body, open: closedContext() }, cx);
  }

  // Shows a body that was read. The same diff of the same file changes nothing (its rows, its open context and its scroll place stay); a
  // changed one starts closed and keeps the place of the line at the top when that line is still there, else it goes to the top (R119.10).
  show(next, cx) {
    const old = this.body?.key === next.key ? this.body : null;
    if (old && sameBody(old, next)) return;
    if (old?.hunks && next.hunks) {
      const top = Math.floor(this.lines.offset().y / ROW_H), at = anchorIndex(this.rowsOf(old), this.rowsOf(next), top);
      if (at !== top) this.lines.scroll_to_item(at);
    }
    this.body = next;
    cx.notify();
    if (imageSides(this.selected).length) cx.spawn((c) => this.loadPictures(next, c));
  }

  // The sides of a picture, read after its body shows: a poll that finds the same body reads and copies nothing again (AC-D2-IMG-4).
  async loadPictures(body, cx) {
    const sides = await readSides(io, { root: this.read.root, on: null, appHome: appHome() }, this.selected);
    if (this.body !== body) return;
    this.pictures = { body, sides };
    cx.notify();
  }

  // A file click opens a closed Diff section: a maximize of another section ends, then a hidden or collapsed Diff opens.
  // An open Diff writes nothing (AC-B4-CHG-1, 3). -> whether it was closed.
  openDiff() {
    const first = this.sections();
    const state = ensureOpen(first, "diff");
    if (state === first) return false;
    setShared(SECTIONS, state);
    return true;
  }

  // The stack opens a closed Diff section; the wide layout always shows the diff and writes nothing.
  select(row, cx) {
    if (!this.wide()) this.openDiff();
    this.lines.scroll_to_item(0);
    this.selected = row;
    this.body = null;
    cx.notify();
    cx.spawn((cx) => this.loadBody(cx));
  }

  // A row chosen with a key: the list scrolls to it.
  selectByKey(row, cx) {
    this.select(row, cx);
    const at = listChild(this.read.staged, this.read.notStaged, row);
    if (this.repos) this.folds.set(this.at, true);
    if (at !== null) this.listScroll.scroll_to_item(at + (this.repos ? childrenBefore(this.repos, this.folds, this.at) : 0));
  }

  wide() {
    return isWide({ full: fullOn(), width: this.width });
  }

  // What the diff shows now: the stored choices, the layout and the rows for the width the diff has (the module less the file column),
  // or the two sides of a picture, which has no rows: Split, Wrap and Whole file are off for it.
  diffLook() {
    const { prefs, wide, column, width } = this.shape();
    const body = this.selected && this.body?.key === rowKey(this.selected) ? this.body : null;
    const picture = imageSides(this.selected).length ? { sides: body && this.pictures?.body === body ? this.pictures.sides : null, ...pictureLayout(width) } : null;
    const out = !picture && body?.hunks ? viewRows({ body, prefs, width }) : { mode: null, note: viewMode(prefs.mode, width).note, rows: null };
    // With Wrap off only the columns that show are built, and some more (a character can be narrower than CHAR_W); with it on a row fits.
    const cols = prefs.wrap || !out.rows ? Infinity : Math.ceil(colsOf(out.rows, out.mode, width) * COLS_MARGIN);
    const picked = body && this.pick?.body === body ? this.pick.at : null;
    return {
      prefs, wide, column, oneBar: isOneBar(wide, width), body, ...out, cols, picked, picture, splitReason: picture ? NO_LINES : splitReason(width, out.rows),
      wrapReason: picture ? NO_LINES : null, wholeReason: picture ? NO_LINES : wholeOff(body),
    };
  }

  // The stored choices, the layout, the width of the file column (0: not drawn) and the one of the diff (the rest); undefined until the
  // width is known.
  shape() {
    const prefs = readDiffPrefs(shared(DIFF_KEY)), wide = this.wide();
    const column = wide && prefs.files ? this.column.width(this.width) : 0;
    return { prefs, wide, column, width: this.width === null ? undefined : this.width - column };
  }

  // The rows of a body as they are drawn now.
  rowsOf(body) {
    const { prefs, width } = this.shape();
    return viewRows({ body, prefs, width }).rows;
  }

  // The one on_size_change of the module: the width is kept and the view redraws only when a layout decision or the wrap changed, or when
  // a picture shows (it fits its column).
  sized({ width }, cx) {
    const zoom = settings()?.zoom, px = width / (zoom > 0 ? zoom : 1);
    if (px === this.width) return;
    this.width = px;
    if (this.drawn && (this.drawn.picture || !sameLayout(this.drawn, this.diffLook()))) cx.notify();
  }

  // A toggle of the diff: Split or Unified, Wrap, or the file column. Kept in shared, for every repo and restart (not Whole file).
  flip(name, cx) {
    const prefs = readDiffPrefs(shared(DIFF_KEY));
    setShared(DIFF_KEY, { ...prefs, [name]: name === "mode" ? (prefs.mode === "split" ? "unified" : "split") : !prefs[name] });
    cx.notify();
  }

  // The rows that count as viewed now: a mark whose signature is the one read at the last read.
  viewed() {
    return progress(this.rows(), viewedOf(shared(VIEWED_KEY), this.read.root), this.sigs);
  }

  // Marks `row` as viewed, or takes the mark off. The mark keeps the blob ids read now; a failed read marks nothing.
  // `advance`: after a mark, select the next file that is not viewed (the key v); the header toggle never moves the selection.
  async toggleViewed(row, advance, cx) {
    const root = this.read?.root, key = rowKey(row);
    // What was seen: the diff on screen at the press. While it loads there is nothing to mark.
    const seen = this.body?.key === key ? this.body : null;
    if (!root) return;
    if (this.viewed().keys.has(key)) {
      setShared(VIEWED_KEY, withViewed(shared(VIEWED_KEY), root, key, null));
      this.sigs = new Map([...this.sigs].filter(([k]) => k !== key));
      cx.notify();
      return;
    }
    if (!seen) return;
    const sig = (await readSignatures(io, { root, on: null }, [row])).get(key);
    if (this.read?.root !== root) return;
    if (!sig) {
      this.noSig = new Set(this.noSig).add(key);
      cx.notify();
      return;
    }
    // The mark is of what is on screen: when the diff read again is not the one shown, the new one shows and nothing is marked (R119.1).
    if (await this.changedSince(seen, row, cx)) return;
    if (this.read?.root !== root) return;
    setShared(VIEWED_KEY, withViewed(shared(VIEWED_KEY), root, key, sig));
    this.sigs = new Map(this.sigs).set(key, sig);
    // The key v goes on to the next file only while the person has not picked another one meanwhile.
    const next = advance && this.selected && rowKey(this.selected) === key ? nextUnviewed(drawnRows(this.read.staged, this.read.notStaged), row, this.viewed().keys) : null;
    if (next) this.selectByKey(next, cx);
    cx.notify();
  }

  // Reads the patch of `row` again. -> whether it is not the one that was `seen`; then the diff of the selected file is read and shown.
  async changedSince(seen, row, cx) {
    const root = this.read.root;
    const next = { key: seen.key, ...(await readPatch(io, { root, on: null }, row, row.section)) };
    if (sameBody(seen, next)) return false;
    if (this.read?.root === root && this.selected) await this.loadBody(cx);
    return true;
  }

  // The outcome of a write shows only with its own repo: a slow one can end after another repo is shown.
  shownResult() {
    const { result } = this.gate;
    return result?.root === this.read.root ? result : null;
  }

  // Stage or Unstage of the picked hunk runs on press, as for a file (Q1).
  actHunk(cx) {
    const { body, picked } = this.diffLook();
    if (!this.read || picked === null) return;
    const pressed = this.gate.pressHunk(this.selected, picked, body.hunks, this.ctx());
    cx.notify();
    if (pressed === "run") cx.spawn((cx) => this.finish(this.runHunk(), cx));
  }

  // The pick goes with a write that worked or that found another diff; a failure keeps it, so the person can try again.
  async runHunk() {
    const { pick } = this;
    const out = await this.gate.runHunk();
    if (this.pick === pick && (out?.kind === "done" || out?.kind === "not-run")) this.pick = null;
  }

  hover(key, over, cx) {
    const next = over ? key : this.hovered === key ? null : this.hovered;
    if (next === this.hovered) return;
    this.hovered = next;
    cx.notify();
  }

  // Stage or Unstage of one file runs on press (Q1); Discard reads, then asks.
  act(row, action, cx) {
    if (!this.read) return;
    const pressed = this.gate.press(action, row, this.ctx());
    cx.notify();
    if (pressed === "run") cx.spawn((cx) => this.finish(this.gate.run(), cx));
  }

  discard(row, cx) {
    if (!this.read) return;
    const pressed = this.gate.press("discard", row, this.ctx());
    cx.notify();
    if (pressed === "read") cx.spawn(async (cx) => { await this.gate.open(); cx.notify(); });
  }

  stageAll(cx) {
    if (this.read) this.gate.pressStageAll(this.ctx());
    cx.notify();
  }

  commit(cx) {
    if (this.read) this.gate.pressCommit(this.input.value(), this.ctx());
    cx.notify();
  }

  // Why the Commit Button is off, or null.
  commitReason() {
    return commitDisabledReason({ message: this.input.value(), staged: this.read.staged.length, busy: this.lock.busy });
  }

  // cmd-enter in the field does what the Button does: the confirm card. The host sends the key and also fires submit, so the second one of
  // a press finds the card open and does nothing.
  submit(cx) {
    if (this.read?.state === "ready" && !this.gate.card && !this.commitReason()) this.commit(cx);
  }

  // The yes: the gate checks the folder to show now, not the one the card was made in (AC-MOD-6).
  confirm(cx) {
    const card = this.gate.card;
    const { cwd, pin } = placeNow();
    // In a folder with several repos the card is about the active one, while that folder is still the one shown.
    const where = { cwd: this.repos && cwd === this.cwd ? this.at : cwd ?? this.cwd, on: null };
    // The pick moved and this card is not drawn again yet: it was asked for another place.
    if (pin !== this.pin) { this.cancel(cx); return; }
    cx.spawn(async (cx) => {
      const pending = this.gate.confirm(where, null);
      cx.notify();
      const out = await pending;
      // The message goes with its commit; text of another repo, or written while the commit ran, stays.
      if (out?.kind === "done" && card?.action === "commit" && this.draft.committed(card.root, card.message, this.input.value())) this.input.set_value("");
      await this.finish(Promise.resolve(out), cx);
    });
  }

  cancel(cx) {
    this.gate.cancel();
    cx.notify();
  }

  dismiss(cx) {
    this.gate.dismiss();
    cx.notify();
  }

  // After a write: draw the outcome, then read again so the lists show what git did.
  async finish(pending, cx) {
    await pending;
    cx.notify();
    await this.refresh(cx);
  }

  header(t, text) {
    return moduleHeader(t, { name: "Changes", context: text, full: fullProps() });
  }

  // Refresh lives in the header of the Files section (AC-B3-UI-3).
  refreshButton(t) {
    return Button("changes-refresh", t, {
      icon: "mods/sh-changes/refresh.svg", variant: "ghost", size: "md", tip: "Refresh", onClick: (_e, c) => c.spawn((k) => this.refresh(k)),
    });
  }

  sections() {
    return readSections(shared(SECTIONS), SPEC);
  }

  // The end of a divider drag: no cx is used, so a handler that runs late is harmless.
  resize(sizes) {
    setShared(SECTIONS, applyResize(this.sections(), SPEC, sizes));
  }

  // A press on a section header: collapse or open it (a double press maximizes).
  toggle(id, max, cx) {
    const state = this.sections();
    setShared(SECTIONS, max ? toggleMax(state, id, SPEC) : toggleCollapsed(state, id));
    cx.notify();
  }

  // The groups of the repos, one after another. A press on a file of another repo makes that one active first, and then acts as on any file.
  groups(t, m, on, raw) {
    return this.repos.flatMap((repo) => {
      const open = isOpen(repo, this.folds), active = repo.path === this.at;
      const head = repoHead(t, repo, open, (c) => { this.folds.set(repo.path, !open); c.notify(); });
      if (!open || repo.read.state !== "ready") return [head];
      if (active) return [head, ...listRows(t, { ...m, grouped: true }, on)];
      const { staged, notStaged, op } = repo.read, scope = `${repo.path}:`;
      const first = (run) => (...args) => { this.activate(repo.path, args.at(-1)); if (this.at === repo.path) run(...args); };
      const acts = { ...on, select: first(raw.select), act: first(raw.act), discard: first(raw.discard), menu: first(raw.menu) };
      return [head, ...listRows(t, { ...m, grouped: true, staged, notStaged, scope, selected: null, viewed: new Set(), ctx: { ...m.ctx, op } }, acts)];
    });
  }

  ready(t, dark) {
    const ctx = { busy: this.lock.busy, op: this.read.op, on: null };
    const selected = this.selected;
    const acts = selected ? rowActions(selected, ctx) : null;
    const look = this.diffLook(), body = look.body;
    this.drawn = look;
    const viewed = this.viewed();
    const grab = () => this.focus.focus();
    // A read can change the active repo before the next draw: what was drawn for the old one does nothing then.
    const at = this.at, here = (run) => (...args) => { if (this.at === at) run(...args); };
    // What a row does; `on`: the same, only while the repo it was drawn for is the active one.
    const raw = {
      // A click on a row gives the keys to the lists; a key move selects without it.
      select: (row, c) => { grab(); this.select(row, c); }, act: (row, action, c) => this.act(row, action, c),
      discard: (row, c) => this.discard(row, c), menu: (row, e, c) => openRowMenu(this, row, e, c),
    };
    const on = {
      select: here(raw.select), act: here(raw.act), discard: here(raw.discard), menu: here(raw.menu),
      hover: (key, over, c) => this.hover(key, over, c), key: (e, c) => keyDown(this, e, c), press: grab,
    };
    // A view is built only where it is drawn: a collapsed section costs nothing.
    const model = () => ({
      staged: this.read.staged, notStaged: this.read.notStaged, selected: selected && rowKey(selected), hovered: this.hovered, viewed: viewed.keys,
      ctx, icons: iconsOn(panelState(layout()).modules), dark, focus: this.focus, scroll: this.listScroll,
    });
    const lists = () => { const m = model(); return listView(t, m, on, this.repos && this.groups(t, m, on, raw)); };
    const diff = () => diffView(t, dark, {
      file: selected, pill: acts?.pill ?? null, prefs: look.prefs, wide: look.wide, oneBar: look.oneBar, note: look.note, viewed: Boolean(selected && viewed.keys.has(rowKey(selected))),
      splitReason: look.splitReason, wrapReason: look.wrapReason, wholeReason: look.wholeReason, whole: Boolean(body?.open.whole),
      viewReason: selected ? viewReason(selected, this.noSig) : null, cols: look.cols, rows: look.rows, picture: look.picture,
      notice: body?.notice ?? (selected ? null : "No changes in this repo"), more: body?.more ?? 0, focus: this.focusDiff, handle: this.lines,
      hunk: look.picked === null ? null : {
        at: look.picked, total: body.hunks.length, row: titleRows(look.rows)[look.picked], ...hunkPill(selected, body, look.picked, this.lock.busy),
      },
    }, {
      act: on.act, hunk: here((c) => this.actHunk(c)), row: (key, c) => clickRow(this, key, c), key: on.key, press: () => this.focusDiff.focus(), files: (c) => this.flip("files", c), mode: (c) => this.flip("mode", c),
      wrap: (c) => this.flip("wrap", c), whole: (c) => c.spawn((k) => toggleWhole(this, k)), viewed: here((c) => selected && c.spawn((k) => this.toggleViewed(selected, false, k))),
    });
    const commit = commitView(t, dark, {
      input: this.input, card: this.gate.card, result: this.shownResult(), busy: this.lock.busy,
      repo: this.repos ? this.at : null, commitLabel: commitLabel(this.read.staged.length, this.repos ? shortName(this.at) : null), commitReason: this.commitReason(),
      stageAllReason: stageAllReason({ notStaged: this.read.notStaged, busy: this.lock.busy }),
    }, {
      commit: here((c) => this.commit(c)), stageAll: here((c) => this.stageAll(c)), confirm: (c) => this.confirm(c),
      cancel: (c) => this.cancel(c), dismiss: (c) => this.dismiss(c), submit: (c) => this.submit(c),
    });
    // The marks are read for the active repo only: with several, a count of them would say less than it seems.
    const buttons = [this.repos ? null : viewedLabel(t, viewed), this.refreshButton(t)];
    if (!look.column) this.column.drop();
    if (look.wide) {
      const bar = sectionHeader(t, { id: "lists", title: "Files", collapsible: false, buttons, dir: "mods/sh-changes" });
      return [wideView(t, { bar, lists: lists(), commit, diff: diff(), files: look.prefs.files, width: look.column, drag: this.column.handle(() => this.width) })];
    }
    const headers = {
      lists: { buttons, onToggle: (_e, c) => this.toggle("lists", false, c), onMax: (_e, c) => this.toggle("lists", true, c) },
      diff: { onToggle: (_e, c) => this.toggle("diff", false, c), onMax: (_e, c) => this.toggle("diff", true, c) },
    };
    const views = { lists, diff }, state = this.sections();
    const bodies = openBodies(state, SPEC, views);
    const stack = sectionStack(t, {
      module: "changes", state, spec: SPEC, bodies, headers, onResize: (sizes) => this.resize(sizes),
    });
    return [stack, divider(t), commit];
  }

  // The card of the module: the one element that tells its size.
  frame(t, dark, ...children) {
    return card(t, dark, ...children).on_size_change((size, cx) => this.sized(size, cx));
  }

  render(cx) {
    const t = theme(), dark = isDark(t);
    if (this.popup) return MenuPopup.render(t, dark, props(), cx);
    if (this.remote()) {
      // Another machine: nothing is read, watched or written from here, and no row of a local repo stays.
      this.cwd = null;
      Object.assign(this, { repos: null, at: null, roots: null });
      this.read = null;
      this.selected = null;
      this.body = null;
      this.readTicket++;
      this.loading = false;
      this.gate.cancel();
      this.unfollow();
      this.repoRoot = null;
      return this.frame(t, dark, this.header(t, ""), stateLine(t, "Works on this Mac only"));
    }
    const { cwd, pin } = placeNow();
    const roots = pin ? null : reposFor(shared(REPOS_KEY), cwd), moved = cwd !== this.cwd || pin !== this.pin;
    const listed = !moved && JSON.stringify(roots) !== JSON.stringify(this.roots);
    this.roots = roots; // before a read starts: Herdr runs the first part of a spawned task at once
    if (moved) Object.assign(this, { repos: null, at: null, folds: new Map() });
    if (listed) {
      // The list of this folder came or changed. The folder was "not a repo" until now, or stops being a group.
      if (!roots || !this.repos) Object.assign(this, { repos: null, at: null, read: null, selected: null, body: null });
      if (!checking()) { this.loading = true; cx.spawn((c) => this.refresh(c)); }
    }
    if (moved) {
      // A card belongs to the worktree it was opened in.
      if (pin !== this.pin) this.gate.cancel();
      Object.assign(this, { cwd, pin });
      this.read = null;
      this.selected = null;
      this.body = null;
      // The spawned read starts a tick later: this render already shows Loading…, not an empty list.
      if (!checking()) { this.loading = true; cx.spawn((c) => this.refresh(c)); }
    }
    readOpen(this, cx);
    if (this.read?.state === "ready") takeMenuRequest(this, cx);
    const worktrees = this.worktrees.render(t, focused()?.cwd ?? null);
    const state = viewState({ folder: this.cwd, read: this.repos && this.read?.state === "ready" ? { ...this.read, count: totalOf(this.repos) } : this.read, loading: this.loading });
    if (state.kind !== "ready") {
      const line = state.kind === "error"
        ? div().flex().flex_col().flex_1().items_center().justify_center().gap(12).px(16)
          .child(div().text_size(TYPE.ui).text_color(t.muted).child(state.text))
          .child(Button("changes-retry", t, { label: state.action, variant: "outline", size: "md", onClick: (_e, c) => c.spawn((k) => this.refresh(k)) }))
        : stateLine(t, state.text);
      // Refresh stays in every state: the same Files header bar as the ready view, without the chevron toggle.
      const bar = sectionHeader(t, { id: "lists", title: "Files", collapsible: false, buttons: [this.refreshButton(t)], dir: "mods/sh-changes" });
      return this.frame(t, dark, this.header(t, ""), worktrees, bar, line);
    }
    const context = this.repos ? `${headerText(totalOf(this.repos), null)} in ${this.repos.length} ${this.repos.length === 1 ? "repo" : "repos"}`
      : headerText(this.read.count, branchLabel(this.read.branch));
    return this.frame(t, dark, this.header(t, context), worktrees, ...this.ready(t, dark));
  }
}
