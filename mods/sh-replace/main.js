// The Replace dialog of Slate Herdr (R98, R150 to R154): Search opens it. It reviews every match of its own ripgrep run, writes the checked
// ones after a press, and puts the last replace back. This is the only mod that writes for Search.
// The rules are in replace-model.js, the looks and the writes in replace-run.js, the search in replace-review.js, the drawing in
// replace-view.js. Render starts nothing. Nothing goes to shared(): it is on disk.
import { View } from "gpui-kit";
import { VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, exec, props, readTextFile, settings, shared, theme, writeTextFile } from "herdr";
import { isDark } from "./tokens.js";
import { card, moduleHeader, stateLine } from "./ui.js";
import { checkedPlan, fileWords, matchWords, rowsOf, selectAll, selectNone, tally, toggleRow } from "./replace-model.js";
import { passesKeepMax, replaceFiles, undoLast } from "./replace-run.js";
import { review } from "./replace-review.js";
import { reportView, reviewView, undoingView, wordsView, writeView } from "./replace-view.js";

const BUSY = "Another replace or undo is running. Wait for its end.";
// Every copy of this mod shares one runtime, so plain module memory holds these until a restart.
// last = { id, record }: the way back of the last run that wrote a file (record: null when it was too big to keep).
// running = { id, over }: the last replace or undo that started; over = it ended, or (a replace) it starts no other file.
const memory = { last: null, running: { id: 0, over: true } };

// The mods share one global: what Search left here is called after files changed, and it searches again.
const REPLACED = Symbol.for("slate-herdr.replaced");
const tellSearch = () => { for (const wake of (globalThis[REPLACED] ?? []).splice(0)) wake(); };

const host = { exec, readTextFile, writeTextFile, unsaved: () => shared("slate-herdr.files.unsaved") };

export default class Module extends View {
  init(_props, cx) {
    const { replace = null, overlay } = props() ?? {};
    this.overlay = overlay;
    this.request = replace;
    // phase: loading, words (nothing to review), review, writing, done (a report is drawn) or undoing.
    this.phase = replace ? "loading" : "done";
    // The run whose way back this copy offers.
    this.run = replace ? null : memory.last;
    const record = this.record();
    this.report = record
      ? { title: `The last replace changed ${fileWords(record.files.length)} in ${record.root}.`, lines: record.files.map((f) => f.path) }
      : { title: "There is nothing to undo.", lines: [] };
    this.at = -1;
    this.written = 0;
    this.notice = null;
    this.focus = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
    if (checking()) return;
    cx.spawn(async (c) => {
      // A run has no view of its own, so it asks for a redraw through the cx of this task.
      this.redraw = () => c.notify();
      this.focus.focus();
      if (!replace) return;
      const { words, tree, notes } = await review(host, replace);
      this.words = words;
      this.notes = notes;
      if (tree) this.setTree(tree);
      this.phase = tree ? "review" : "words";
      c.notify();
    });
  }

  // Herdr closes this copy: a run ends after the file that is being written.
  async close() {
    this.redraw = null;
    this.stop();
  }

  // For a task without an owner: a redraw that fails must never end a run.
  draw() {
    try { this.redraw?.(); } catch { /* The copy is gone. */ }
  }

  // ---- the checks ----

  setTree(tree) {
    this.tree = tree;
    this.rows = rowsOf(tree);
    this.plan = checkedPlan(this.request.root, tree);
  }

  pick(tree, cx) {
    if (this.phase !== "review") return;
    this.setTree(tree);
    cx.notify();
  }

  toggle(at, cx) {
    this.at = at;
    this.pick(toggleRow(this.tree, this.rows[at]), cx);
  }

  move(delta, cx) {
    this.at = Math.max(0, Math.min(this.rows.length - 1, this.at + delta));
    cx.spawn(async () => { this.scroll.scroll_to_item(this.at); });
    cx.notify();
  }

  // Escape does nothing while files are written: Stop is the way to end that. After Stop it closes, also when a write never answers.
  keyDown(e, cx) {
    const keys = { escape: () => { if (this.phase !== "writing" || this.run.over) this.leave(); } };
    if (this.phase === "review") Object.assign(keys, { up: () => this.move(-1, cx), down: () => this.move(1, cx), space: () => this.toggle(this.at, cx) });
    const press = keys[e.keystroke];
    if (!press) return;
    press();
    cx.stop_propagation();
  }

  leave() {
    closeOverlay(this.overlay);
  }

  // ---- the write ----

  // One replace or undo at a time for every copy. A replace that was stopped or closed does not count: its last write may never answer. An
  // undo counts until its end, also when its copy was closed: it goes on with its other files.
  // -> the run that now has the turn, or null.
  begin(cx) {
    if (!memory.running.over) {
      this.notice = BUSY;
      cx.notify();
      return null;
    }
    memory.running = { id: memory.running.id + 1, over: false };
    return memory.running;
  }

  // The task has no owner: closing this copy must not cut it between a write and its way back.
  write(cx) {
    const { plan } = this;
    const run = this.phase === "review" && plan.files.length ? this.begin(cx) : null;
    if (!run) return;
    this.run = run;
    this.phase = "writing";
    const keep = (_entry, record) => {
      // A newer run that wrote has taken the place already.
      if (!(memory.last?.id > run.id)) memory.last = { id: run.id, record };
      this.written++;
      this.draw();
    };
    cx.spawn(async () => {
      const { written, skipped } = await replaceFiles({ ...host, keep, stop: () => run.over }, plan);
      run.over = true;
      const matches = written.reduce((n, w) => n + w.count, 0);
      this.finish(`Replaced ${matchWords(matches)} in ${fileWords(written.length)}.`, skipped, written);
    }, { owner: null });
    cx.notify();
  }

  stop() {
    if (this.phase === "writing") this.run.over = true;
  }

  // ---- the way back ----

  // The way back this copy offers: the one of its run, while that run is still the last one.
  record() {
    return this.run && memory.last?.id === this.run.id ? memory.last.record : null;
  }

  undo(cx) {
    const record = this.record();
    const turn = this.phase === "done" && record ? this.begin(cx) : null;
    if (!turn) return;
    this.phase = "undoing";
    cx.spawn(async () => {
      const { restored, skipped, record: rest } = await undoLast(host, record);
      turn.over = true;
      if (this.record() === record) memory.last = { id: this.run.id, record: rest };
      this.finish(`Put back ${fileWords(restored.length)}.`, skipped, restored);
    }, { owner: null });
    cx.notify();
  }

  finish(title, skipped, changed) {
    this.report = { title, lines: skipped.map((s) => `${s.path}: ${s.reason}`) };
    this.phase = "done";
    this.notice = null;
    if (changed.length) tellSearch();
    this.draw();
  }

  // ---- render ----

  bodyView(t) {
    const close = () => this.leave();
    if (this.phase === "loading") return stateLine(t, "Searching…");
    if (this.phase === "words") return wordsView(t, this.words, close);
    if (this.phase === "writing") return writeView(t, { done: this.written, stopping: this.run.over }, (cx) => { this.stop(); cx.notify(); }, close);
    if (this.phase === "undoing") return undoingView(t, close);
    if (this.phase === "done") return reportView(t, { ...this.report, title: this.notice ?? this.report.title }, this.record() ? (cx) => this.undo(cx) : null, close);
    const notes = [...this.notes, this.notice, passesKeepMax(this.plan) ? "Too much text to keep: there will be no Undo." : null].filter(Boolean);
    return reviewView(t, { tree: this.tree, rows: this.rows, at: this.at, checked: tally(this.tree).matches, notes, font: settings()?.font_family ?? null, handle: this.scroll }, {
      row: (key, cx) => this.toggle(this.rows.findIndex((r) => r.key === key), cx),
      all: (cx) => this.pick(selectAll(this.tree), cx), none: (cx) => this.pick(selectNone(this.tree), cx),
      write: (cx) => this.write(cx), cancel: close,
    });
  }

  render() {
    const t = theme(), r = this.request;
    const context = r ? `Find "${r.query}" in ${r.folder ? `${r.root}/${r.folder}` : r.root}` : "";
    return card(t, isDark(t), moduleHeader(t, { name: "Replace", context }), this.bodyView(t))
      .id("replace-dialog").track_focus(this.focus).on_key_down((e, cx) => this.keyDown(e, cx));
  }
}
