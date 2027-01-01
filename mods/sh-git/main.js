// Git module of Slate Herdr: the branch (a button for the branch list) and its ahead or behind in words, the five actions (Fetch,
// Pull, Push, Branch, Stash), the history with its lane graph and ref chips, the detail card of the selected commit or stash, and
// Refs, all in one view (AC-GIT-1 to 9, AC-D4). What each part does is in the git-*-ctl.js files.
// Every write goes through GitGate (git-gate.js) on the lock shared with the Changes module; reads never write the index
// (git-read.js). Colors come from theme() (ADR-0003); state is shown in words, never in a color.
import { View, div } from "gpui-kit";
import { InputState, VirtualListScrollHandle } from "gpui-base";
import { theme, focused, spaces, agents, props, layout, shared, setShared, notify, window, checking, watchFolder } from "herdr";
import { panelState } from "./panel.js";
import { isDark, TYPE } from "./tokens.js";
import { Button, card, moduleHeader, divider, stateLine, sectionStack } from "./ui.js";
import { fullProps } from "./full.js";
import { ensureOpen, readSections, sectionsKey, applyResize, endEmptyMax, foldEmpty, toggleCollapsed, toggleMax } from "./sections.js";
import { sharedLock } from "./lock-shared.js";
import { pickAgent } from "./context.js";
import { ofPick } from "./worktrees.js";
import { WorktreeBar, placeNow } from "./worktree-bar.js";
import { GitGate } from "./git-gate.js";
import { io, sendToAgent } from "./git-io.js";
import { watchRoot } from "./watch.js";
import { due } from "./idle.js";
import { readGit, readCommitFiles, readCommitPatch, readBody, readStashFiles } from "./git-read.js";
import {
  headerModel, pillsOf, yesLabel, historyModel, stepCommit, stepFile, detailModel, nextOpen, hashText, sendPlan, gitState,
  UNCOMMITTED, compareWords, messageModel, withRefsClosed, settle, openStack,
} from "./git-view-model.js";
import { headerContext, pillRow, historyView, fileLogBar } from "./git-history-view.js";
import { noticeView } from "./git-confirm-view.js";
import { detailView } from "./git-detail-view.js";
import { BranchList } from "./git-branches-view.js";
import { RefsPanel } from "./git-refs-view.js";
import { branchList, toggleBranches } from "./git-branches-ctl.js";
import { refsSection } from "./git-refs-ctl.js";
import { checkCompare, compareWith, endCompare, isComparing } from "./git-compare-ctl.js";
import { cardWords, copyBack } from "./git-ops-ctl.js";
import { askFileHistory, closeFileHistory, loadMore, openLogFile, refreshFileHistory } from "./git-history-ctl.js";
import { canAnswer, dropRequest, noteRequest, readRequest } from "./git-request-ctl.js";
import { askHub, askHubSoon, marksFor, openPage } from "./git-hub-ctl.js";
import { prLine } from "./git-hub-view.js";
import { MenuPopup } from "./menu-view.js";
import { joinCopies, leaveCopies, openCommitMenu, openFileMenu, openRefMenu, showModule, takeMenuRequest } from "./git-menu-ctl.js";
import { iconsOn } from "./file-icons.js";

const POLL_MS = 5000;
const MORE = "more";
// The sections of the stack: the history takes 300 px by default, the detail card takes the rest, Refs is below it.
const SPEC = [
  { id: "history", title: "History", size: 300, shown: true }, { id: "detail", title: "Commit", size: null, shown: true, collapsed: true },
  { id: "refs", title: "Refs", size: 200, shown: true, collapsed: true },
];

export default class Module extends View {
  init(_props, cx) {
    // The popup copy of a right-click menu draws its rows and starts nothing (ADR-0010).
    this.popup = Boolean(props()?.menu);
    if (this.popup) return;
    joinCopies(this);
    this.lock = sharedLock();
    this.gate = new GitGate(io, this.lock);
    this.branchInput = InputState.new({ placeholder: "Branch name" });
    this.stashInput = InputState.new({ placeholder: "Stash message (optional)" });
    this.tagInput = InputState.new({ placeholder: "Tag name" });
    for (const input of [this.branchInput, this.tagInput, this.stashInput]) {
      input.on("change", (_e, c) => c.notify());
      input.on("submit", (_e, c) => this.confirm(c));
    }
    this.branches = new BranchList();
    this.refs = new RefsPanel();
    this.focus = cx.focus_handle();
    this.handle = VirtualListScrollHandle.new();
    this.guard = { sending: false };
    this.memory = {};
    this.handled = null;
    this.pending = null;
    this.worktrees = new WorktreeBar("mods/sh-git", cx);
    Object.assign(this, { cwd: null, pin: null }); // `pin`: the picked worktree that `cwd` is
    this.loading = false;
    this.narrow = false;
    // Counts the reads of each kind that started: an answer that is not the last one is dropped.
    Object.assign(this, { readTicket: 0, detailTicket: 0, patchTicket: 0, moreTicket: 0, compareTicket: 0, logTicket: 0, rereadTicket: 0 });
    // The compareTicket of a comparison that is being read.
    this.compareAsked = null;
    // The press on the list that comes next has cmd or shift.
    this.modified = false;
    this.chosen = null;
    this.watching = null;
    this.watchToken = 0;
    this.stopWatch = null;
    this.shape = null;
    this.forget();
    cx.spawn(async (cx) => {
      for (let tick = 1; ; tick++) {
        await cx.sleep(POLL_MS);
        if (!checking() && window()?.visible && due(window().active, tick) && this.cwd && this.shown() && !this.remote()) await this.refresh(cx);
      }
    });
  }

  // Herdr closes this copy: a menu it opened may be answered by another one.
  close() {
    leaveCopies(this);
  }

  // The focused space lives on another machine: Git reads this Mac only (R22).
  remote() {
    const space = focused()?.space;
    return Boolean(spaces().find((s) => s.id === space)?.machine);
  }

  // Whether Git is the module shown now: the panel is visible and Git is the active child of side-body.
  shown() {
    const { hidden, active } = panelState(layout());
    return !hidden && active === "git";
  }

  // The commits of the rows drawn.
  commits() {
    return (this.fileLog ?? this.read)?.commits ?? [];
  }

  // A commit that the rows drawn or the whole history have loaded.
  commitOf(hash) {
    const is = (c) => c.hash === hash;
    return this.commits().find(is) ?? this.read?.commits?.find(is) ?? null;
  }

  // Nothing of one repo stays for the next: the selection and its detail, the branch list, the stashes. Answers on their way are dropped.
  forget() {
    this.read = null;
    this.selected = null;
    this.stash = null;
    this.compare = null;
    this.fileLog = null;
    this.detail = null;
    this.body = null;
    this.allBody = false;
    this.open = null;
    this.branches.close();
    this.refs.reset();
    this.moreTicket++;
    this.detailTicket++;
    this.patchTicket++;
    this.compareTicket++;
    this.logTicket++;
  }

  // The commit the detail shows; a comparison and a stash from Refs stand in for one (hash, parents, subject, at).
  selectedCommit() {
    return this.compare?.commit ?? this.stash ?? this.commitOf(this.selected);
  }

  // Reads the repo of the folder shown. Later reads keep the rows (and the pages loaded by Load more) until the new ones land. `whole` (after a write): the history is read also when no ref moved.
  async refresh(cx, whole = false) {
    const { cwd, pin } = this;
    if (!cwd || this.remote()) return;
    const ticket = ++this.readTicket, shown = this.read;
    this.loading = true;
    const read = ofPick(await readGit(io, { cwd, on: null }, { last: whole ? null : shown }), pin);
    if (ticket !== this.readTicket || cwd !== this.cwd || pin !== this.pin) return;
    this.loading = false;
    noteRequest(this);
    try {
      if (read.state === "ready") this.take(read, cx);
      else this.lose(read);
    } catch (error) {
      this.lose({ state: "error", error: String(error?.message ?? error) });
    }
    readRequest(this, cx);
    // The same read stayed on screen (take): nothing is drawn again, a redraw draws the whole window. A new minute draws the ages.
    if (this.read !== shown || this.shape?.from[4] !== Math.floor(Date.now() / 60000)) cx.notify();
  }

  take(read, cx) {
    const old = this.read?.state === "ready" ? this.read : null;
    const same = old?.root === read.root;
    // Another repo: the card, the press read and an old outcome go. The same repo keeps them through a poll.
    if (!same) {
      this.gate.drop(read.root, null);
      this.forget();
    }
    const { still, read: next } = settle(same ? old : null, read);
    this.read = next;
    this.follow(read.root, cx);
    if (!still) {
      checkCompare(this, cx);
      refreshFileHistory(this, cx);
    }
    // A kept request picks the first commit shown, so no read for the head commit is started and dropped.
    const asked = this.pending && this.read.commits.some((c) => c.hash === this.pending.commit) ? this.pending.commit : null;
    this.reselect(cx, asked);
    this.readRefs(cx);
    askHub(this, cx);
  }

  // The stashes and the base of the branches, only while Refs is open (AC-D4-READ-1).
  readRefs(cx) {
    this.refs.read(io, this.read.root, () => this.refsOpen(), cx);
  }

  lose(read) {
    this.forget();
    this.read = read;
    this.gate.cancel();
    this.unfollow();
  }

  follow(root, cx) {
    if (this.watching === root) return;
    this.unfollow();
    this.watching = root;
    // One token per follow: a loop lives only while its token is the last one, so a switch never leaves two.
    const token = ++this.watchToken;
    // A change while Git is not shown reads nothing; the poll reads when it is shown again.
    this.stopWatch = watchRoot(cx, root, () => this.watchToken === token, (c) => { if (this.shown()) this.refresh(c); }, watchFolder);
  }

  // Ends the live watch: its token goes and the pending host watch is cancelled.
  unfollow() {
    this.watching = null;
    this.watchToken++;
    this.stopWatch?.();
    this.stopWatch = null;
  }

  // ---- history, detail and the diff inside it ----

  // A person, or a request, asks for a commit: it wins over a file history that is still being read (R142).
  select(hash, cx, stash = null) {
    this.logTicket++;
    this.pick(hash, cx, stash);
  }

  // `stash`: the stash that stands in for a commit, when `hash` is one. A comparison ends, also one that is still being read.
  pick(hash, cx, stash = null) {
    const shown = hash === this.selected && !this.compare;
    this.compareTicket++;
    if (shown) return;
    this.selected = hash;
    this.stash = stash;
    this.compare = null;
    this.load(cx);
  }

  // A selection that is gone gives way to `first`, or to the first commit drawn.
  reselect(cx, first = null) {
    if (!this.selectedCommit()) this.pick(first ?? this.commits()[0]?.hash ?? null, cx);
  }

  // Reads what the detail shows now.
  load(cx) {
    this.detail = null;
    this.body = null;
    this.allBody = false;
    this.chosen = null;
    this.open = null;
    this.patchTicket++;
    const ticket = ++this.detailTicket;
    const commit = this.selectedCommit(), isStash = commit === this.stash;
    if (!commit) return;
    if (this.compare?.empty) { this.detail = { notice: this.compare.empty }; return; }
    const where = { root: this.read.root, on: null };
    cx.spawn(async (cx) => {
      const out = await (isStash ? readStashFiles : readCommitFiles)(io, where, commit);
      if (ticket !== this.detailTicket) return;
      this.detail = { hash: commit.hash, ...out };
      this.chosen = out.files?.[0]?.path ?? null;
      openLogFile(this, cx);
      cx.notify();
    });
    // A stash and a comparison have their one line only. Read on its own: a message that never comes leaves the subject and the files.
    if (isStash || this.compare) return;
    cx.spawn(async (cx) => {
      const body = await readBody(io, where, commit.hash);
      if (ticket !== this.detailTicket) return;
      this.body = body;
      cx.notify();
    });
  }

  // A click on a row of the list: a commit (with cmd or shift: the one to compare with), the Load more row, or the uncommitted changes,
  // which Changes shows.
  item(key, cx) {
    const { modified } = this;
    this.modified = false;
    this.focus.focus();
    if (key === MORE) loadMore(this, cx);
    else if (key === UNCOMMITTED) showModule("changes");
    else if (modified) compareWith(this, key, cx);
    else if (this.commits().some((c) => c.hash === key)) {
      this.select(key, cx);
      openLogFile(this, cx);
      this.openDetail(cx);
    }
    cx.notify();
  }

  // Selects a commit, opens its detail and brings its row into view; words when the history has not loaded it. The history of a file
  // that has no such row gives way to the whole one.
  showCommit(hash, cx, history = false) {
    if (!this.commitOf(hash)) {
      notify({ title: "That commit is not loaded. Use Load more.", level: "info" });
      return;
    }
    if (!this.commits().some((c) => c.hash === hash)) closeFileHistory(this, cx);
    this.select(hash, cx);
    this.openDetail(cx, history);
    this.reveal(hash, cx);
  }

  // Up and down move the selected commit and keep it in view.
  move(step, cx) {
    const hash = stepCommit(this.commits(), this.selected, step);
    this.select(hash, cx);
    this.reveal(hash, cx);
  }

  reveal(hash, cx) {
    const at = this.historyOf(this.read).rows.findIndex((r) => r.key === hash);
    if (at >= 0) cx.spawn(async () => this.handle.scroll_to_item(at));
  }

  // The file rows of the detail card: left and right choose a file, ↵ opens or closes its diff.
  chooseFile(step, cx) {
    this.chosen = stepFile(this.detail?.files ?? [], this.chosen, step);
    cx.notify();
  }

  clickFile(path, cx) {
    this.chosen = path;
    this.toggleOpen(cx);
  }

  toggleOpen(cx) {
    const path = nextOpen(this.open?.path ?? null, this.chosen);
    const commit = this.selectedCommit();
    const file = this.detail?.files?.find((f) => f.path === path);
    this.open = file ? { path, body: null } : null;
    const ticket = ++this.patchTicket;
    cx.notify();
    if (!file || !commit) return;
    const root = this.read.root;
    cx.spawn(async (cx) => {
      const body = await readCommitPatch(io, { root, on: null }, commit, file);
      if (ticket !== this.patchTicket) return;
      this.open = { path, body };
      cx.notify();
    });
  }

  showBody(cx) {
    this.allBody = true;
    cx.notify();
  }

  copyHash(cx) {
    const text = hashText(this.selectedCommit());
    if (!text) return;
    cx.write_to_clipboard(text);
    notify({ title: "Hash copied", level: "success" });
  }

  agent() {
    const pick = pickAgent({ agents: agents(), focused: focused(), spaces: spaces(), memory: this.memory });
    this.memory = pick.memory;
    return pick.agent;
  }

  sendHash(cx, commit = this.selectedCommit()) {
    const plan = sendPlan({ commit, agent: this.agent() });
    if (!plan.ok) { notify({ title: plan.reason, level: "info" }); return; }
    sendToAgent(cx, this.guard, plan);
  }

  // The keys of the module. A card with a field open keeps the keyboard for the field, and so do the filters.
  keyDown(e, cx) {
    if (this.gate.card || this.read?.state !== "ready" || !this.focus.is_focused()) return;
    const keys = {
      up: () => this.move(-1, cx), down: () => this.move(1, cx), left: () => this.chooseFile(-1, cx), right: () => this.chooseFile(1, cx),
      enter: () => this.toggleOpen(cx), "cmd-c": () => this.copyHash(cx), "cmd-enter": () => this.sendHash(cx),
    };
    // Escape ends the comparison first, the history of a file at the next press.
    if (isComparing(this)) keys.escape = () => endCompare(this, cx);
    else if (this.fileLog) keys.escape = () => closeFileHistory(this, cx);
    const act = keys[e.keystroke];
    if (!act) return;
    act();
    cx.stop_propagation();
  }

  // ---- the five actions ----

  press(action, cx) {
    if (this.read?.state !== "ready" || this.remote()) return;
    const pressed = this.gate.press(action, this.read.snap);
    if (pressed) this.branches.close();
    if (pressed && action === "fetch") askHubSoon(this);
    this.startInput(cx);
    cx.notify();
    if (pressed === "run") cx.spawn((cx) => this.finish(this.gate.run(), cx));
  }

  // The field of the card that just opened, when it has one: empty, with the keyboard.
  startInput(cx) {
    const input = this.inputOf(this.gate.card);
    if (!input) return;
    input.set_value("");
    this.focusSoon(input, cx);
  }

  // A field takes the keyboard once it is drawn.
  focusSoon(input, cx) {
    cx.spawn(async (cx) => {
      await cx.sleep(30);
      input.focus();
    });
  }

  inputOf(open) {
    return { branch: this.branchInput, "branch-at": this.branchInput, "tag-at": this.tagInput, stash: this.stashInput }[open?.action] ?? null;
  }

  // The yes: the gate checks the folder to show now, not the one the card was made in (AC-MOD-6).
  confirm(cx) {
    const open = this.gate.card;
    if (!open || this.remote()) return;
    const input = this.inputOf(open)?.value() ?? "";
    const { cwd, pin } = placeNow(), where = { cwd: cwd ?? this.cwd, on: null };
    // The pick moved and this card is not drawn again yet: it was asked for another place.
    if (pin !== this.pin) { this.cancel(cx); return; }
    cx.spawn(async (cx) => {
      const pending = this.gate.confirm(where, input);
      cx.notify();
      await this.finish(pending, cx);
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

  // After a write: draw the outcome, then read again so the header, the pills and the history show what git did.
  async finish(pending, cx) {
    const outcome = await pending;
    cx.notify();
    if (outcome) await this.refresh(cx, true);
  }

  // ---- render ----

  // The history model, kept while what it shows and the minute are the same: a repeated render builds no lanes.
  historyOf(read) {
    const { fileLog, compare, selected } = this, now = Date.now(), from = [read, fileLog, compare, selected, Math.floor(now / 60000)];
    if (!this.shape || from.some((v, i) => v !== this.shape.from[i])) {
      this.shape = { from, model: historyModel({
        commits: this.commits(), snap: read.snap, hasMore: (fileLog ?? read).hasMore, now, selected, oneLine: Boolean(fileLog),
        uncommitted: fileLog ? 0 : read.snap.changed, compare: compare && !compare.empty ? { from: compare.commit.parents[0], to: compare.commit.hash } : null,
      }) };
    }
    return this.shape.model;
  }

  header(t, model) {
    return moduleHeader(t, { name: "Git", context: model ? headerContext(t, model, (c) => toggleBranches(this, c)) : "", full: fullProps() });
  }

  notice(t, dark, snap) {
    const open = this.gate.card;
    const busy = this.lock.busy;
    const confirmCard = open ? {
      ...cardWords(open, this.inputOf(open)?.value()), yes: yesLabel(open), input: this.inputOf(open), error: this.gate.nameError,
      busyReason: busy ? pillsOf(snap, busy)[0].reason : null,
    } : null;
    return noticeView(t, dark, { card: confirmCard, result: this.gate.result }, {
      confirm: (c) => this.confirm(c), cancel: (c) => this.cancel(c), dismiss: (c) => this.dismiss(c), copy: copyBack,
    });
  }

  detailCard(t, dark, read) {
    const commit = this.selectedCommit();
    if (!commit) return null;
    const files = this.detail?.files;
    const detail = files ? detailModel({
      commit, files, count: this.detail.count, now: Date.now(),
      open: this.open ? { path: this.open.path, body: this.open.body ?? { notice: "Loading…" } } : null,
    }) : null;
    return detailView(t, dark, {
      detail, notice: this.detail?.notice ?? null, chosen: this.chosen, message: messageModel({ body: this.body, all: this.allBody }),
      commit: { title: commit.subject, meta: commit.hash.slice(0, 7) }, compare: this.compare && compareWords(this.compare),
      openReason: files?.length ? null : "No file to open", sendReason: sendPlan({ commit, agent: this.agent() }).reason ?? null,
      icons: iconsOn(panelState(layout()).modules),
    }, {
      file: (path, c) => this.clickFile(path, c), fileMenu: (path, e, c) => openFileMenu(this, path, e, c), endCompare: (c) => endCompare(this, c), allMessage: (c) => this.showBody(c),
      open: (c) => this.toggleOpen(c), copy: (c) => this.copyHash(c), sendHash: (c) => this.sendHash(c),
    });
  }

  ready(t, dark, read) {
    const header = this.header(t, headerModel(read.snap));
    const pills = pillRow(t, pillsOf(read.snap, this.lock.busy), { press: (action, c) => this.press(action, c) });
    const history = this.historyOf(read), pr = marksFor(this)[`refs/heads/${read.snap.branch}`];
    const bar = this.fileLog && fileLogBar(t, dark, this.fileLog.path, (c) => closeFileHistory(this, c));
    const list = () => (history.empty
      ? div().flex().flex_col().flex_1().min_h(0).child(stateLine(t, history.empty))
      : historyView(t, dark, history, this.handle, this.narrow, bar, {
        down: ({ modifiers }) => { this.modified = Boolean(modifiers.platform || modifiers.shift); },
        item: (key, c) => this.item(key, c), menu: (key, e, c) => openCommitMenu(this, key, e, c),
        narrow: (is, c) => { if (is !== this.narrow) { this.narrow = is; c.notify(); } },
      }));
    const empty = this.empty = [!this.selectedCommit() && "detail", !read.snap.refs.length && this.refs.stashes?.length === 0 && "refs"].filter(Boolean);
    const stack = sectionStack(t, {
      module: "git", ...openStack(foldEmpty(this.sections(), empty), SPEC, { history: list, detail: () => this.detailCard(t, dark, read), refs: () => refsSection(this, t, dark, read.snap, (key, e, c) => openRefMenu(this, key, e, c)) }),
      headers: { history: this.sectionHeader("history"), detail: this.sectionHeader("detail"), refs: this.sectionHeader("refs") },
      onResize: (sizes) => setShared(sectionsKey("git"), applyResize(endEmptyMax(this.sections(), empty), SPEC, sizes, empty)),
    });
    const below = this.branches.open ? branchList(this, t, dark, read.snap) : this.notice(t, dark, read.snap);
    return [header, this.worktrees.render(t, focused()?.cwd ?? null), pills, pr && prLine(t, pr, openPage), below, divider(t), stack];
  }

  // ---- sections: the history, the detail and Refs are the panels of the shared stack (AC-B2-GIT-2) ----

  sections() {
    const raw = shared(sectionsKey("git"));
    return withRefsClosed(readSections(raw, SPEC), raw);
  }

  refsOpen() {
    const { collapsed, hidden } = endEmptyMax(this.sections(), this.empty ?? []);
    return !collapsed.includes("refs") && !hidden.includes("refs");
  }

  // The lists of Refs are read when a press opens it; while it stays open, take() reads it again (AC-D4-READ-1).
  store(state, cx) {
    const was = this.refsOpen();
    setShared(sectionsKey("git"), state);
    if (!was && this.read?.state === "ready") this.readRefs(cx);
  }

  // Opens the detail section when it is closed (collapsed, hidden or pushed away by a maximize): AC-B4-GIT-1. `history`: that one too.
  openDetail(cx, history = false) {
    const from = this.sections();
    const state = ensureOpen(history ? ensureOpen(from, "history") : from, "detail");
    if (state !== from) this.store(state, cx);
  }

  // A press on a section header collapses it, a double press maximizes it.
  sectionHeader(id) {
    const press = (change) => (_e, cx) => {
      const next = change(endEmptyMax(this.sections(), this.empty ?? []), id, SPEC);
      if (next) this.store(next, cx);
    };
    return { onToggle: press(toggleCollapsed), onMax: press(toggleMax) };
  }

  render(cx) {
    const t = theme(), dark = isDark(t);
    if (this.popup) return MenuPopup.render(t, dark, props(), cx);
    const frame = (...children) => card(t, dark, ...children).id("git").track_focus(this.focus).on_key_down((e, c) => this.keyDown(e, c));
    if (this.remote()) {
      // Another machine: nothing is read, watched or written from here, and no row of a local repo stays.
      this.cwd = null;
      this.forget();
      this.readTicket++;
      this.loading = false;
      this.gate.cancel();
      this.unfollow();
      return frame(this.header(t, null), stateLine(t, "Works on this Mac only"));
    }
    const { cwd, pin } = placeNow();
    if (cwd !== this.cwd || pin !== this.pin) {
      // A card belongs to the worktree it was opened in.
      if (pin !== this.pin) this.gate.cancel();
      Object.assign(this, { cwd, pin });
      dropRequest(this);
      this.forget();
      this.unfollow();
      if (!checking()) { this.loading = true; cx.spawn((c) => this.refresh(c)); }
    }
    // Applied from a task: it can select, store sections and read, and render does none of these. Herdr starts the task inside this render,
    // where notify() throws: so it waits first.
    noteRequest(this);
    if (canAnswer(this)) cx.spawn(async (c) => { await c.sleep(0); readRequest(this, c); c.notify(); });
    const state = gitState({ folder: this.cwd, read: this.read, loading: this.loading });
    if (state.kind !== "ready") {
      const line = state.kind === "error"
        ? div().flex().flex_col().flex_1().items_center().justify_center().gap(12).px(16)
          .child(div().text_size(TYPE.ui).text_color(t.muted).child(state.text))
          .child(Button("git-retry", t, { label: state.action, variant: "outline", size: "md", onClick: (_e, c) => c.spawn((k) => this.refresh(k)) }))
        : stateLine(t, state.text);
      return frame(this.header(t, null), this.worktrees.render(t, focused()?.cwd ?? null), line);
    }
    takeMenuRequest(this, cx);
    return frame(...this.ready(t, dark, this.read));
  }
}
