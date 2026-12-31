// Agents module of Slate Herdr: the session of the focused pane's agent. The summary, the timeline by turns or the lists Working and Finished,
// and the detail of the one pressed: the main agent or a subagent (AC-SUB-1 to 21, AC-AG-1 to 40). It only reads: the session and the
// transcripts of the agent (what the adapter in subagents-claude.js reads), never a write. The one shared key is the sections record (ids
// and numbers, ADR-0008); the view, the folds and the filter are view memory. The main agent is one more agent of the same reader, with
// the id MAIN_ID (ADR-0023).
// Render reads nothing from the host and starts work with cx.spawn. Every read goes through one chain, so one call is in flight. A
// call that never answers is given up (oneReader) and a new chain starts; a loop that stops is started again by render. A cycle takes a
// ticket, and an answer that is not the last ticket's (or is of another pane) is dropped. Colors come from theme() (ADR-0003).
import { View, div } from "gpui-kit";
import { VirtualListScrollHandle } from "gpui-base";
import { theme, focused, spaces, panes, terminals, layout, shared, setShared, settings, window, checking } from "herdr";
import { panelState } from "./panel.js";
import { isDark } from "./tokens.js";
import { card, moduleHeader, stateLine, sectionStack } from "./ui.js";
import { fullOn, fullProps } from "./full.js";
import { sectionsKey, applyResize, endEmptyMax, foldEmpty, toggleCollapsed, toggleMax } from "./sections.js";
import { WORDS, MODULE_MS, MAIN_ID, mainState, oneLine, countWorking, oneReader, followTarget, targetKind } from "./subagents.js";
import { SPEC, specWith, storedSections, sectionsOf, queueOf, delayOf, detailFor, afterRead, resultOf, rowView, failedOf, signature } from "./subagents-model.js";
import { launchesOf, pressOf, timelineOf } from "./agents-timeline.js";
import { mainResult, mainRow, promptOf, promptPending, summaryOf, totalsQueue, viewOf } from "./agents-summary.js";
import { deps, copyResult, openTranscript } from "./subagents-host.js";
import { listRows, listView } from "./subagents-list-view.js";
import { detailModel, detailPane, wideView } from "./subagents-detail-view.js";
import { summaryView } from "./agents-summary-view.js";
import { timelineView } from "./agents-timeline-view.js";
import { mapView } from "./agents-graph-view.js";

const KEY = sectionsKey("subagents");
// A loop with no turn for this long has lost its timer.
const LOOP_LOST = 3 * MODULE_MS.idle;
// The windows of the main transcript read in one cycle: the list and the steps of the subagents go between two slices (R206).
const MAIN_WINDOWS = 3;
// The width of the summary and the view at full width.
const WIDE_LEFT = 500;
const NOTHING_PICKED = { selected: null, note: null, tab: null, failedOnly: false, step: null };
// All that is of one session: another one, or another pane, starts from here. `onlyFailed` is the filter of both views (R222); `failedOnly` is
// the one of the detail. `stepsOpen`: the numbers of the turns whose activity lines are shown (R232), `filesOpen`: whose
// changed files are (R239).
const newSession = () => ({ details: {}, reading: null, lost: new Set(), folds: {}, shownAll: [], stepsOpen: [], filesOpen: [], onlyFailed: false, ...NOTHING_PICKED });
const toggled = (turns, n) => (turns.includes(n) ? turns.filter((x) => x !== n) : [...turns, n]);
// The sections with nothing in them: no subagent of that kind.
const emptyOf = (rows) => {
  const { working, finished } = sectionsOf(rows);
  return [!working.length && "working", !finished.length && "finished"].filter(Boolean);
};
// A section is drawn open when it is neither collapsed nor hidden (the rule of panelsOf).
const isOpen = (state, id) => !state.collapsed.includes(id) && !state.hidden.includes(id);

// The main transcript as the list gave it, when its path is one of this home, or null.
const mainFileOf = (snap) => (snap.main ? snap.provider.mainFile(snap.session.home, snap.main.file) : null);
// Whether the main transcript has something to read. A failed read is tried again in each cycle (R219); one that stopped on a half line
// waits until the file grows.
const isMainBehind = (detail, size) => size > 0 && detail?.offset !== size && (detail?.failed === true || detail?.stuckAt !== size);
// Why there is no timeline to draw, or null. `ready`: the first read came to the end (readMain).
function noTimeline({ main, rows }, detail) {
  if (detail?.ready === true) return null;
  if (!main) return rows.length === 0 ? WORDS.NOTHING_YET : WORDS.CANT_READ_MAIN;
  if (main.size === 0) return WORDS.NOTHING_YET;
  return main.size === null || detail?.failed === true ? WORDS.CANT_READ_MAIN : WORDS.READING;
}
const isAtEnd = (handle) => handle.offset().y + handle.viewport_size().height >= handle.content_size().height - 1;
// One string of all that is drawn. The timeline is in it by its short key (R207), which is safe only within one session.
const signatureOf = (m) => signature({ ...m, timeline: m.timeline?.key ?? m.timeline });

export default class Module extends View {
  init(_props, cx) {
    const handle = () => VirtualListScrollHandle.new();
    this.handles = { working: handle(), finished: handle(), steps: handle(), timeline: handle() };
    this.target = null;
    this.targetId = "";
    this.pane = null;
    this.remote = false;
    this.ticket = 0;
    this.calls = oneReader(deps);
    this.newChain();
    this.snap = null;
    this.key = null;
    this.view = null; // "timeline" or "subagents" once the person chose; it stays from one session to the next (R199)
    this.placed = null; // the key of the session whose timeline was opened at its end
    this.mapWidth = null; // the measured width of the session map, in px of the screen (with the zoom): it is blank until then
    // reading = { id } of the transcript read in flight; lost = the transcripts whose last read got no answer: they are read after the others
    Object.assign(this, newSession());
    this.sig = "";
    this.missed = false;
    this.start(cx);
  }

  // The reading loop. A new one takes the place of the old one.
  start(cx) {
    const me = this.loop = { at: Date.now() };
    cx.spawn(async (cx) => {
      while (this.loop === me) {
        me.at = Date.now();
        if (this.canRead()) {
          this.missed = false;
          if (this.calls.stuck()) this.giveUp(cx);
          if (this.jobs.size === 0) this.ask(cx); // not awaited: an answer that never comes must not stop the loop
        } else this.missed = true;
        await cx.sleep(this.snap ? delayOf(this.snap.rows) : MODULE_MS.busy);
      }
    });
  }

  // Whether Subagents is the module shown now: the panel is visible and Subagents is the active child of side-body.
  shown() {
    const { hidden, active } = panelState(layout());
    return !hidden && active === "subagents";
  }

  canRead() {
    return !checking() && Boolean(window()?.visible) && this.shown();
  }

  sections() {
    return storedSections(shared(KEY));
  }

  // ---- the pane followed (AC-SUB-5) ----

  // Keeps the target by followTarget. True when the pane, its agent or its machine changed: nothing of the old one stays.
  follow() {
    const next = followTarget(this.target, focused(), terminals().map((x) => x.address));
    const pane = next ? panes().find((p) => p.terminal === next.terminal) ?? null : null;
    const remote = next ? Boolean(spaces().find((s) => s.id === next.space)?.machine) : false;
    const id = next ? [next.terminal, next.space, pane?.program?.key ?? "", remote].join("|") : "";
    const changed = id !== this.targetId;
    Object.assign(this, { target: next, pane, remote, targetId: id });
    if (changed) this.forget();
    return changed;
  }

  // The answers on their way are dropped (the ticket moves), and no row, step or selection of the old pane stays.
  forget() {
    this.ticket++;
    this.snap = null;
    this.key = null;
    Object.assign(this, newSession());
  }

  // ---- reading ----

  newChain() {
    this.chain = Promise.resolve();
    this.jobs = new Set();
  }

  // A job of a chain that was given up does not start.
  run(job) {
    const { jobs } = this;
    jobs.add(job);
    this.chain = this.chain.then(() => (jobs === this.jobs ? job() : undefined)).catch(() => {}).finally(() => jobs.delete(job));
    return this.chain;
  }

  // The call in flight is lost: the next cycle goes on a new chain. What is drawn stays; with nothing drawn the words say why.
  giveUp(cx) {
    this.calls.drop();
    this.newChain();
    if (this.reading) this.lost.add(this.reading.id);
    this.reading = null;
    if (this.snap) return;
    this.snap = { kind: "words", words: WORDS.NO_ANSWER, key: null };
    this.refresh(cx);
  }

  // One cycle on the chain, and the next one at once while the main transcript is behind. `cx` must be a long-lived one: the task that asks
  // waits for the last cycle.
  async ask(cx) {
    for (;;) {
      this.follow();
      const ticket = ++this.ticket;
      if (!(await this.run(() => this.cycle(ticket, cx)))) return;
      if (!this.canRead()) { this.missed = true; return; }
    }
  }

  // -> true when the main transcript has more to read.
  async cycle(ticket, cx) {
    const { target, pane, remote, targetId } = this;
    const live = () => ticket === this.ticket && targetId === this.targetId;
    if (!live()) return false;
    const snap = await this.calls.snapshot({ target, pane, remote }, 0); // always fresh: the rail and the pane headers use it after
    if (!live()) return false;
    this.take(snap);
    this.refresh(cx); // the list does not wait for the transcripts
    const more = snap.kind === "ok" && await this.readAll(snap, live, cx);
    if (!live()) return false;
    this.refresh(cx);
    return more;
  }

  // A key that is not the last one (another session, /clear) drops every transcript state and the selection (AC-SUB-2). A list that could
  // not be read keeps what is there; with nothing there it says the format is not readable (S9).
  take(snap) {
    if (snap.kind === "failed") {
      if (!this.snap || this.snap.words === WORDS.NO_ANSWER) this.snap = { kind: "words", words: WORDS.BAD_FORMAT, key: null };
      return;
    }
    if (snap.kind === "ok" && snap.key !== this.key) Object.assign(this, newSession(), { key: snap.key });
    this.snap = snap;
  }

  // The reads of one cycle, one transcript at a time (R205): the queue of the lists, a slice of the main transcript, then the subagents
  // never read or grown since, for the totals (R226). A main read that was lost goes last. With no main transcript the module reads what it did before (AC-AG-8).
  async readAll(snap, live, cx) {
    const { rows } = snap;
    const details = { ...this.details };
    const queue = queueOf({ rows, details, selected: this.selected, finishedOpen: isOpen(this.drawn(), "finished") });
    // The prompt of a nested subagent is in the transcript of its parent, which can be Finished with its section closed (R227).
    const picked = this.tab === "prompt" ? rows.find((r) => r.id === this.selected) : null;
    if (picked && !queue.includes(picked.parent) && promptPending(picked, rows, details, 0)) queue.push(picked.parent);
    await this.readSteps(snap, queue, live);
    if (!live() || !snap.main) return false;
    const readTotals = () => this.readSteps(snap, totalsQueue({ rows, details, taken: queue }), live);
    const mainLast = this.lost.has(MAIN_ID);
    if (mainLast) await readTotals();
    if (!live()) return false;
    const more = await this.readMain(snap, live, cx);
    if (!mainLast && live()) await readTotals();
    return more;
  }

  async readSteps(snap, ids, live) {
    const rows = new Map(snap.rows.map((r) => [r.id, r]));
    for (const id of [...ids.filter((x) => !this.lost.has(x)), ...ids.filter((x) => this.lost.has(x))]) {
      const file = snap.provider.transcriptFile(snap.dir, id);
      if (file) await this.readOne(snap, { id, file, size: rows.get(id).size }, live);
      if (!live()) return;
    }
  }

  // -> true when the slice ended before the end of the file.
  async readMain(snap, live, cx) {
    const { size } = snap.main;
    const file = mainFileOf(snap);
    if (!file || !isMainBehind(this.details[MAIN_ID], size)) return false;
    this.refresh(cx); // the steps of the subagents do not wait for the main transcript
    const before = await this.readOne(snap, { id: MAIN_ID, file, size, budget: MAIN_WINDOWS }, live);
    if (before === null) return false;
    const after = this.details[MAIN_ID];
    const whole = after.failed ? after.talk?.turns.length > 0 : after.offset >= size || after.stuckAt !== null;
    // Once it was read whole the timeline stays while new bytes come. A file that starts again (a smaller one) is not ready.
    this.details[MAIN_ID] = { ...after, ready: before.ready === true || whole };
    return live() && !after.failed && after.stuckAt === null && after.offset < size;
  }

  // One read. -> the detail it went on from, with the new one in `details`, or null when the answer does not count. A newer cycle (a press)
  // ends the read early: what it has by then is kept (R228). After another session, another pane or a lost call `reading` is not this one.
  async readOne(snap, { id, file, size, budget }, live) {
    const before = detailFor(this.details[id], size);
    const mine = this.reading = { id };
    const after = await snap.provider.read({ file, detail: before, size, alive: live, budget }, this.calls.deps);
    const isMine = this.reading === mine;
    if (isMine) this.reading = null;
    if (!live() && (!isMine || after.failed || after.offset <= before.offset)) return null;
    this.lost.delete(id);
    this.details[id] = afterRead(before, after, size);
    return before;
  }

  // A render is asked only when what is drawn changed (C4).
  refresh(cx) {
    const m = this.model(Date.now(), this.sections());
    const sig = signatureOf(m);
    const placed = this.placeAtEnd(m);
    if (sig === this.sig && !placed) return;
    // New items come below: a timeline that was at its end stays there.
    if (!placed && m.timeline?.items && isAtEnd(this.handles.timeline)) this.handles.timeline.scroll_to_bottom();
    cx.notify();
    this.sig = sig;
  }

  // The timeline opens at its end, once for each session (R212). -> true when it did now.
  placeAtEnd(m) {
    if (!m.timeline?.items || this.placed === this.key) return false;
    this.placed = this.key;
    this.handles.timeline.scroll_to_bottom();
    return true;
  }

  // ---- the model: everything render draws, as plain data ----

  state() {
    const kind = targetKind({ target: this.target, pane: this.pane, remote: this.remote });
    if (kind.kind === "words") return { words: kind.words };
    if (!this.snap) return { words: WORDS.LOADING };
    if (this.snap.kind === "words") return { words: this.snap.words };
    return { snap: this.snap };
  }

  model(now, stored) {
    const { words, snap } = this.state();
    if (words) return { words, context: "", sections: stored };
    const { selected, details } = this;
    const main = mainRow({ snap, pane: this.pane, detail: details[MAIN_ID] });
    const picked = selected === MAIN_ID ? main : snap.rows.find((r) => r.id === selected) ?? null;
    const wide = fullOn();
    const lists = wide || !picked; // in the narrow panel the detail takes the place of the summary and the view
    const view = viewOf(this.view, snap.main, details[MAIN_ID]);
    const rows = this.listed();
    const parts = sectionsOf(rows);
    const viewsOf = (list) => listRows(list.map((r) => ({ ...r, selected: r.id === selected })), details, now);
    const sections = foldEmpty(stored, emptyOf(rows));
    const folder = oneLine(String(snap.session.cwd ?? "").split("/").filter(Boolean).pop() ?? "");
    const version = oneLine(snap.session.version);
    const drawsLists = lists && view === "subagents" && snap.rows.length > 0;
    return {
      words: null,
      key: snap.key,
      lists,
      detail: wide || picked ? this.detailOf(picked, now, view) : null,
      context: [version ? `${snap.provider.name} ${version}` : snap.provider.name, folder].filter(Boolean).join(" · "),
      summary: lists ? { ...summaryOf({ snap, pane: this.pane, details }), view, failedOnly: this.filters() } : null,
      timeline: lists && view === "timeline" ? this.timelineNow(now, main) : null,
      none: snap.rows.length === 0 ? WORDS.NO_SUBAGENTS : null,
      spec: specWith({ working: countWorking(parts.working), finished: parts.finished.length }),
      working: drawsLists ? viewsOf(parts.working) : null,
      finished: drawsLists && isOpen(sections, "finished") ? viewsOf(parts.finished) : null,
      sections,
    };
  }

  // "Only failed" of the two views. With no failed step there is nothing to filter, and no button to turn it off.
  filters() {
    return this.onlyFailed === true && [MAIN_ID, ...(this.snap?.rows ?? []).map((r) => r.id)].some((id) => failedOf(this.details[id]) > 0);
  }

  // The rows of the lists.
  listed() {
    const rows = this.snap?.rows ?? [];
    return this.filters() ? rows.filter((r) => failedOf(this.details[r.id]) > 0) : rows;
  }

  detailOf(row, now, view) {
    const { snap, details, tab, failedOnly, step, note } = this;
    const detail = row && details[row.id];
    const asksPrompt = row && !row.main && tab === "prompt";
    const prompt = asksPrompt ? promptOf(row, snap.rows, details) : null;
    const promptLoading = asksPrompt ? promptPending(row, snap.rows, details, snap.main?.size ?? 0) : false;
    return detailModel(row, row && rowView(row, detail, now), detail, now, { tab, failedOnly, step, note, cwd: snap.session.cwd, prompt, promptLoading, timeline: view === "timeline" });
  }

  // -> what timelineOf gives, or { words } when there is nothing to draw.
  timelineNow(now, main) {
    const { snap, details, folds, shownAll, stepsOpen, filesOpen, selected } = this;
    const detail = details[MAIN_ID];
    const words = noTimeline(snap, detail);
    if (words) return { words };
    const timeline = timelineOf({ detail, rows: snap.rows, details, now, cwd: snap.session.cwd, live: main.state === "working", folds, shownAll, stepsOpen, filesOpen, failedOnly: this.filters(), selected });
    return timeline.items.length > 0 ? timeline : { words: WORDS.NOTHING_YET };
  }

  // ---- presses ----

  // A press on a row or a card shows its detail (AC-SUB-7), one on the summary that of the main agent. No section moves, so nothing is stored.
  pick(key, cx) {
    if (key === this.selected) return;
    if (key === MAIN_ID) { this.openMain(cx); return; }
    const row = this.snap?.rows?.find((r) => r.id === key);
    if (!row) return;
    // The tab is chosen here, once: a subagent that ends while its steps are read does not change it.
    this.showSteps({ ...NOTHING_PICKED, selected: key, tab: row.state === "working" ? "steps" : "result" }, cx);
    cx.spawn((c) => this.ask(c));
  }

  // The main agent is read in each cycle, so no read is asked for it.
  openMain(cx) {
    const state = mainState(this.pane?.status);
    this.showSteps({ ...NOTHING_PICKED, selected: MAIN_ID, tab: state === "working" || state === "blocked" ? "steps" : "result" }, cx);
  }

  // The main agent on Steps, with one step selected and in view: the list is newest first (R209).
  openStep(id, cx) {
    const steps = this.details[MAIN_ID]?.steps ?? [];
    const at = steps.findIndex((s, i) => String(s.id ?? i) === id);
    if (at < 0) return;
    this.showSteps({ ...NOTHING_PICKED, selected: MAIN_ID, tab: "steps", step: id }, cx);
    this.handles.steps.scroll_to_item(steps.length - 1 - at, "center");
  }

  // A press on an item of the timeline, as it was drawn (R197).
  pressItem(key, items, cx) {
    const press = pressOf(key);
    if (press?.kind === "agent") this.pick(press.id, cx);
    else if (press?.kind === "step") this.openStep(press.id, cx);
    else if (press?.kind === "more") this.set({ shownAll: [...this.shownAll, press.n] }, cx);
    else if (press?.kind === "steps") this.set({ stepsOpen: toggled(this.stepsOpen, press.n) }, cx);
    else if (press?.kind === "files") this.set({ filesOpen: toggled(this.filesOpen, press.n) }, cx);
    // A press on a file ("file") does nothing: the jump to Changes is not approved (R253).
    else if (press?.kind === "turn") {
      const turn = items.find((item) => item.key === key);
      if (turn) this.set({ folds: { ...this.folds, [press.n]: !turn.open } }, cx);
    }
  }

  // A press on a turn number of the map: the list goes to that turn, and nothing unfolds (R266). With "Only failed" the turn may not be drawn.
  scrollToTurn(n, items, cx) {
    const at = items.findIndex((item) => item.key === `t:${n}`);
    if (at < 0) return;
    this.handles.timeline.scroll_to_item(at, "top");
    cx.notify();
  }

  // A press on a step shows its text; the step of the main agent that launched a subagent opens that one (R208).
  pressStep(key, cx) {
    const launched = this.selected === MAIN_ID ? launchesOf(this.details[MAIN_ID]?.steps, this.snap?.rows).byStep.get(key) : null;
    if (launched) this.pick(launched.id, cx);
    else this.set({ step: this.step === key ? null : key }, cx);
  }

  set(change, cx) {
    Object.assign(this, change);
    // This press may be the first to draw the timeline.
    if (this.placed !== this.key) this.placeAtEnd(this.model(Date.now(), this.sections()));
    cx.notify();
  }

  // Other steps in the list: a new handle starts at the newest one.
  showSteps(change, cx) {
    this.handles.steps = VirtualListScrollHandle.new();
    this.set(change, cx);
  }

  copy(cx) {
    const { snap, selected: id } = this;
    const row = snap?.rows?.find((r) => r.id === id);
    let result = { text: null };
    if (id === MAIN_ID) result = mainResult(mainState(this.pane?.status), this.details[MAIN_ID]);
    else if (row) result = resultOf(row, this.details[id]);
    if (result.text !== null) copyResult(result.text, cx);
  }

  // Not on the chain: it waits for no read and no read waits for it. A note shows only for the agent it was asked for.
  openFile(cx) {
    const { snap, selected: id } = this;
    if (snap?.kind !== "ok" || id === null) return;
    cx.spawn(async (c) => {
      const done = await openTranscript({ provider: snap.provider, dir: snap.dir, id, file: id === MAIN_ID ? mainFileOf(snap) : null });
      const note = done.ok ? null : done.reason;
      if (this.selected !== id || this.note === note) return;
      this.note = note;
      c.notify();
    });
  }

  // The record as it is drawn: without a maximize of a section that is empty.
  drawn() {
    return endEmptyMax(this.sections(), emptyOf(this.listed()));
  }

  // A press on a section header collapses it, a double press maximizes it. Opening Finished starts a cycle that reads its rows.
  sectionHeader(id) {
    const press = (change) => (_e, cx) => {
      const from = this.drawn();
      const next = change(from, id, SPEC);
      if (!next) return;
      setShared(KEY, next);
      if (!isOpen(from, "finished") && isOpen(next, "finished")) cx.spawn((c) => this.ask(c));
    };
    return { onToggle: press(toggleCollapsed), onMax: press(toggleMax) };
  }

  // ---- render ----

  detail(t, m) {
    return detailPane(t, m.detail, {
      copy: (_e, c) => this.copy(c), open: (_e, c) => this.openFile(c),
      tab: (tab, c) => this.set({ tab, step: null }, c),
      failed: (_e, c) => this.showSteps({ failedOnly: !this.failedOnly, step: null }, c),
      step: (key, c) => this.pressStep(key, c),
      back: m.lists ? null : (_e, c) => this.set(NOTHING_PICKED, c),
    }, this.handles.steps);
  }

  // Working and Finished.
  sectionLists(t, m) {
    if (m.none) return stateLine(t, m.none);
    const open = (id) => isOpen(m.sections, id);
    const onItem = (key, c) => this.pick(key, c);
    const bodies = {
      working: open("working") ? listView(t, { id: "sub-working", rows: m.working, handle: this.handles.working, onItem }) : null,
      finished: m.finished && open("finished") ? listView(t, { id: "sub-finished", rows: m.finished, handle: this.handles.finished, onItem }) : null,
    };
    return sectionStack(t, {
      module: "subagents", state: m.sections, spec: m.spec, bodies,
      headers: { working: this.sectionHeader("working"), finished: this.sectionHeader("finished") },
      onResize: (sizes) => setShared(KEY, applyResize(this.drawn(), SPEC, sizes, m.sections.empty)),
    });
  }

  // The session map above the timeline (R258), or null with no subagent.
  sessionMap(t, timeline) {
    if (!timeline?.map) return null;
    const zoom = settings()?.zoom;
    return mapView(t, timeline.map, {
      width: this.mapWidth === null ? null : this.mapWidth / (zoom > 0 ? zoom : 1),
      onBranch: (id, c) => this.pick(id, c),
      onTick: (n, c) => this.scrollToTurn(n, timeline.items, c),
      onSize: (width, c) => { if (width !== this.mapWidth) this.set({ mapWidth: width }, c); },
    });
  }

  body(t, m) {
    if (m.words) return stateLine(t, m.words);
    if (!m.lists) return this.detail(t, m);
    const summary = summaryView(t, m.summary, {
      open: (c) => this.pick(MAIN_ID, c),
      view: (view, c) => this.set({ view }, c),
      failed: (c) => this.set({ onlyFailed: !m.summary.failedOnly }, c),
    });
    const view = m.timeline
      ? timelineView(t, m.timeline, { handle: this.handles.timeline, onItem: (key, c) => this.pressItem(key, m.timeline.items, c) })
      : this.sectionLists(t, m);
    const map = this.sessionMap(t, m.timeline);
    const left = div().flex().flex_col().flex_1().min_h(0).w_full().child(summary).when(map !== null, (el) => el.child(map)).child(view);
    return m.detail ? wideView(t, left, this.detail(t, m), WIDE_LEFT) : left;
  }

  render(cx) {
    const t = theme(), dark = isDark(t);
    if (Date.now() - this.loop.at > LOOP_LOST) this.start(cx);
    // A cycle skipped while hidden, or a pane that changed: read at once when it can (R177 m4).
    const changed = this.follow();
    if (!this.canRead()) this.missed = true;
    const appeared = this.missed && this.canRead();
    if (appeared) this.missed = false;
    if ((changed || appeared) && this.canRead()) cx.spawn((c) => this.ask(c));
    const m = this.model(Date.now(), this.sections());
    this.sig = signatureOf(m);
    return card(t, dark, moduleHeader(t, { name: "Agents", dir: "mods/sh-subagents", context: m.context, full: fullProps() }), this.body(t, m)).id("subagents");
  }
}
