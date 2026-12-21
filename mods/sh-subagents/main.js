// Subagents module of Slate Herdr: the subagents of the focused pane's agent session, Working and Finished, and the result or the steps
// of the one pressed (AC-SUB-1 to 21). It only reads: the session and the transcripts of the agent (what the adapter in subagents-claude.js
// reads), never a write. The one shared key is the sections record (ids and numbers, ADR-0008).
// Render reads nothing from the host and starts work with cx.spawn. Every host call goes through one chain, so one call is in flight; a
// cycle takes a ticket and an answer that is not the last ticket's (or is of another pane) is dropped. Colors come from theme() (ADR-0003).
import { View } from "gpui-kit";
import { VirtualListScrollHandle } from "gpui-base";
import { theme, focused, spaces, panes, terminals, layout, shared, setShared, window, checking } from "herdr";
import { panelState } from "./panel.js";
import { isDark } from "./tokens.js";
import { card, moduleHeader, stateLine, sectionStack } from "./ui.js";
import { fullOn, fullProps } from "./full.js";
import { sectionsKey, applyResize, endEmptyMax, foldEmpty, toggleCollapsed, toggleMax } from "./sections.js";
import { WORDS, oneLine, countWorking, readSnapshot, followTarget, targetKind } from "./subagents.js";
import { SPEC, specWith, storedSections, sectionsOf, queueOf, delayOf, detailFor, afterRead, resultOf, signature } from "./subagents-model.js";
import { deps, copyResult, openTranscript } from "./subagents-host.js";
import { listRows, listView } from "./subagents-list-view.js";
import { detailModel, detailPane, wideView } from "./subagents-detail-view.js";

const KEY = sectionsKey("subagents");
const NOTHING_PICKED = { selected: null, note: null, tab: null, failedOnly: false, step: null };
// The sections with nothing in them: no subagent of that kind.
const emptyOf = (rows) => {
  const { working, finished } = sectionsOf(rows);
  return [!working.length && "working", !finished.length && "finished"].filter(Boolean);
};
// A section is drawn open when it is neither collapsed nor hidden (the rule of panelsOf).
const isOpen = (state, id) => !state.collapsed.includes(id) && !state.hidden.includes(id);

export default class Module extends View {
  init(_props, cx) {
    this.handles = { working: VirtualListScrollHandle.new(), finished: VirtualListScrollHandle.new(), steps: VirtualListScrollHandle.new() };
    this.target = null;
    this.targetId = "";
    this.pane = null;
    this.remote = false;
    this.ticket = 0;
    this.chain = Promise.resolve();
    this.snap = null;
    this.details = {};
    this.key = null;
    Object.assign(this, NOTHING_PICKED);
    this.sig = "";
    this.missed = false;
    cx.spawn(async (cx) => {
      for (;;) {
        if (this.canRead()) {
          this.missed = false;
          await this.ask(cx);
        } else this.missed = true;
        await cx.sleep(delayOf(this.snap?.rows));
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
    this.details = {};
    this.key = null;
    Object.assign(this, NOTHING_PICKED);
  }

  // ---- reading ----

  run(job) {
    this.chain = this.chain.then(job).catch(() => {});
    return this.chain;
  }

  // One cycle on the chain. `cx` is the one of the spawn that awaits the answer.
  ask(cx) {
    this.follow();
    const ticket = ++this.ticket;
    return this.run(() => this.cycle(ticket, cx));
  }

  async cycle(ticket, cx) {
    const { target, pane, remote, targetId } = this;
    const live = () => ticket === this.ticket && targetId === this.targetId;
    if (!live()) return;
    const snap = await readSnapshot({ target, pane, remote }, deps);
    if (!live()) return;
    this.take(snap);
    if (snap.kind === "ok") await this.readSteps(snap, live);
    if (live()) this.refresh(cx);
  }

  // A key that is not the last one (another session, /clear) drops every transcript state and the selection (AC-SUB-2). A list that could
  // not be read keeps what is there; with nothing there it says the format is not readable (S9).
  take(snap) {
    if (snap.kind === "failed") {
      if (!this.snap) this.snap = { kind: "words", words: WORDS.BAD_FORMAT, key: null };
      return;
    }
    if (snap.kind === "ok" && snap.key !== this.key) Object.assign(this, { details: {}, ...NOTHING_PICKED, key: snap.key });
    this.snap = snap;
  }

  // The read queue (SUB.1 (h)), one transcript at a time.
  async readSteps(snap, live) {
    const rows = new Map(snap.rows.map((r) => [r.id, r]));
    const queue = queueOf({ rows: snap.rows, details: this.details, selected: this.selected, finishedOpen: isOpen(endEmptyMax(this.sections(), emptyOf(snap.rows)), "finished") });
    for (const id of queue) {
      const row = rows.get(id);
      const file = snap.provider.transcriptFile(snap.dir, id);
      if (!file) continue;
      const before = detailFor(this.details[id], row.size);
      const after = await snap.provider.read({ file, detail: before, size: row.size, alive: live }, deps);
      if (!live()) return;
      this.details[id] = afterRead(before, after, row.size);
    }
  }

  // A render is asked only when what is drawn changed (C4).
  refresh(cx) {
    const sig = signature(this.model(Date.now(), this.sections()));
    if (sig === this.sig) return;
    this.sig = sig;
    cx.notify();
  }

  // ---- the model: everything render draws, as plain data ----

  state() {
    const kind = targetKind({ target: this.target, pane: this.pane, remote: this.remote });
    if (kind.kind === "words") return { words: kind.words };
    if (!this.snap) return { words: WORDS.LOADING };
    if (this.snap.kind === "words") return { words: this.snap.words };
    if (this.snap.rows.length === 0) return { words: WORDS.NO_SUBAGENTS };
    return { snap: this.snap };
  }

  model(now, stored) {
    const { words, snap } = this.state();
    if (words) return { words, context: "", sections: stored };
    const parts = sectionsOf(snap.rows);
    const marked = (list) => list.map((r) => ({ ...r, selected: r.id === this.selected }));
    const views = (list) => listRows(marked(list), this.details, now);
    const picked = snap.rows.find((r) => r.id === this.selected) ?? null;
    const wide = fullOn();
    const lists = wide || !picked; // in the narrow panel the detail takes the place of the lists
    const sections = foldEmpty(stored, emptyOf(snap.rows));
    const folder = oneLine(String(snap.session.cwd ?? "").split("/").filter(Boolean).pop() ?? "");
    const version = oneLine(snap.session.version);
    return {
      words: null,
      lists,
      detail: wide || picked ? detailModel(picked, picked && views([picked])[0], picked && this.details[picked.id], now, { ...this.asked(), cwd: snap.session.cwd }) : null,
      context: [version ? `${snap.provider.name} ${version}` : snap.provider.name, folder].filter(Boolean).join(" · "),
      spec: specWith({ working: countWorking(parts.working), finished: parts.finished.length }),
      working: lists ? views(parts.working) : null,
      finished: lists && isOpen(sections, "finished") ? views(parts.finished) : null,
      sections,
    };
  }

  // What the person chose in the detail.
  asked() {
    const { tab, failedOnly, step, note } = this;
    return { tab, failedOnly, step, note };
  }

  // ---- presses ----

  // A press on a row shows its detail (AC-SUB-7). No section moves, so nothing is stored.
  pick(key, cx) {
    const row = this.snap?.rows?.find((r) => r.id === key);
    if (!row || key === this.selected) return;
    // The tab is chosen here, once: a subagent that ends while its steps are read does not change it.
    this.showSteps({ ...NOTHING_PICKED, selected: key, tab: row.state === "working" ? "steps" : "result" }, cx);
    cx.spawn((c) => this.ask(c));
  }

  set(change, cx) {
    Object.assign(this, change);
    cx.notify();
  }

  // Other steps in the list: a new handle starts at the newest one.
  showSteps(change, cx) {
    this.handles.steps = VirtualListScrollHandle.new();
    this.set(change, cx);
  }

  copy(cx) {
    const row = this.snap?.rows?.find((r) => r.id === this.selected);
    const result = row ? resultOf(row, this.details[row.id]) : { text: null };
    if (result.text !== null) copyResult(result.text, cx);
  }

  // The answer comes after the pending host call; a note shows only for the subagent it was asked for.
  openFile(cx) {
    const { snap, selected: id } = this;
    if (snap?.kind !== "ok" || id === null) return;
    cx.spawn((c) => this.run(async () => {
      const done = await openTranscript({ provider: snap.provider, dir: snap.dir, id });
      const note = done.ok ? null : done.reason;
      if (this.selected !== id || this.note === note) return;
      this.note = note;
      c.notify();
    }));
  }

  // The record as it is drawn: without a maximize of a section that is empty.
  drawn() {
    return endEmptyMax(this.sections(), emptyOf(this.snap?.rows ?? []));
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
      step: (key, c) => this.set({ step: this.step === key ? null : key }, c),
      back: m.lists ? null : (_e, c) => this.set(NOTHING_PICKED, c),
    }, this.handles.steps);
  }

  body(t, m) {
    if (m.words) return stateLine(t, m.words);
    if (!m.lists) return this.detail(t, m);
    const open = (id) => isOpen(m.sections, id);
    const onItem = (key, c) => this.pick(key, c);
    const bodies = {
      working: open("working") ? listView(t, { id: "sub-working", rows: m.working, handle: this.handles.working, onItem }) : null,
      finished: m.finished && open("finished") ? listView(t, { id: "sub-finished", rows: m.finished, handle: this.handles.finished, onItem }) : null,
    };
    const stack = sectionStack(t, {
      module: "subagents", state: m.sections, spec: m.spec, bodies,
      headers: { working: this.sectionHeader("working"), finished: this.sectionHeader("finished") },
      onResize: (sizes) => setShared(KEY, applyResize(this.drawn(), SPEC, sizes, m.sections.empty)),
    });
    return m.detail ? wideView(t, stack, this.detail(t, m)) : stack;
  }

  render(cx) {
    const t = theme(), dark = isDark(t);
    // A cycle skipped while hidden, or a pane that changed: read at once when it can (R177 m4).
    const changed = this.follow();
    if (!this.canRead()) this.missed = true;
    const appeared = this.missed && this.canRead();
    if (appeared) this.missed = false;
    if ((changed || appeared) && this.canRead()) cx.spawn((c) => this.ask(c));
    const m = this.model(Date.now(), this.sections());
    this.sig = signature(m);
    return card(t, dark, moduleHeader(t, { name: "Subagents", context: m.context, full: fullProps() }), this.body(t, m)).id("subagents");
  }
}
