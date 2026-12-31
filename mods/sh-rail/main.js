// Right rail of Slate Herdr: six module buttons, the side panel toggle, the Changes count and the Subagents count (plan 2.4, 2.7).
// The rail keeps no copy of the panel state: every click and key reads layout() again.
import { View, div, svg } from "gpui-kit";
import { exec, run, layout, theme, shared, setShared, nextCommand, window, focused, spaces, panes, terminals, hc, home, notify, appHome, readTextFile, writeTextFile, checking } from "herdr";
import { FULL_KEY, panelState, moduleCommands, toggleCommands, routeModule } from "./panel.js";
import { RAIL_MS, followTarget, oneReader, noticeStep, countWorking, badgeText, showCommands } from "./subagents.js";
import { toggleFull } from "./full.js";
import { syncSheet, sheetOf, borderOf, GLASS_IDS } from "./glass.js";
import { RAIL_ORDER_KEY, RAIL_GEOMETRY, readRailOrder, storedOrder, moveRail, railTarget } from "./rail-order.js";
import { changedIn, statusArgs } from "./badge.js";
import { REPOS_KEY, reposFor } from "./repos.js";
import { isDark } from "./tokens.js";
import { due } from "./idle.js";
import { terminalOpen } from "./open-host.js";
import { openId } from "./open-request.js";
import { PIN_KEY, WORKTREES_KEY, changedElsewhere, listFor, placeOf, rootOf } from "./worktrees.js";

const MODULES = [["files", "Files"], ["search", "Search"], ["changes", "Changes"], ["git", "Git"], ["vault", "Vault"], ["subagents", "Agents"], ["browser", "Browser"]];
const POLL_MS = 10000;
const DRAG_PX = 4;
const THEME_MS = 500;
const themeKey = (t) => `${t?.canvas}|${t?.foreground}`;
const HEX = /^#[0-9a-f]{6}/i;

export default class Rail extends View {
  init(_props, cx) {
    this.count = 0;
    this.cwd = null;
    this.remote = false;
    this.ticket = 0;
    this.normal = new Set();
    this.synced = null;
    this.syncing = false;
    this.tried = null;
    this.drag = null;
    this.opener = terminalOpen();
    // Subagents: view memory only. The target is the followed terminal; a ticket drops the answer of an old target or cycle.
    this.subTarget = null;
    this.subTicket = 0;
    this.subCount = 0;
    this.subPrev = null;
    this.subReader = oneReader({ hc, exec, readTextFile, home });
    cx.spawn(async (cx) => {
      for (;;) {
        this.subagents(cx); // not awaited: an answer that never comes must not stop the loop
        await cx.sleep(RAIL_MS);
      }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const name = await nextCommand(), open = openId(name);
        if (open) cx.spawn((c) => this.opener.take(open, c));
        else { this.command(name); cx.notify(); }
      }
    });
    cx.spawn(async (cx) => {
      // A third of the rate while Herdr is not the app in front (idle.js). The first round always reads.
      for (let tick = 0; ; tick++) {
        if (!checking() && window()?.visible && (tick === 0 || due(window().active, tick))) await this.refresh(cx);
        await cx.sleep(POLL_MS);
      }
    });
    // An appearance change does not render the rail: watch the theme colors (no file I/O) and sync on a change.
    cx.spawn(async (cx) => {
      for (;;) {
        await cx.sleep(THEME_MS);
        if (checking()) continue;
        this.opener.tick();
        const t = theme();
        if (themeKey(t) !== this.themeKey) { this.sync(t); cx.notify(); }
      }
    });
  }

  // Runs the commands of one route in one turn, in order.
  go(commands) {
    for (const [name, args] of commands) run(name, args);
  }

  full() {
    toggleFull();
  }

  toggle(state) {
    const { commands, clearFull } = toggleCommands(state, shared(FULL_KEY));
    if (clearFull) setShared(FULL_KEY, null);
    this.go(commands);
  }

  module(state, name) {
    const { commands, clearFull } = moduleCommands(state, name, shared(FULL_KEY));
    if (clearFull) setShared(FULL_KEY, null);
    this.go(commands);
  }

  command(name) {
    const state = panelState(layout());
    if (name === "full") this.full();
    else if (name === "toggle") this.toggle(state);
    else if (name === "show-subagents") this.go(showCommands(state, "subagents", routeModule));
    else this.module(state, name);
  }

  // Follows the focus (a focus with no terminal keeps the last one). True when the followed terminal changed: the old answer is dropped.
  follow() {
    const next = followTarget(this.subTarget, focused(), terminals().map((one) => one.address));
    if ((next?.terminal ?? null) === (this.subTarget?.terminal ?? null)) return false;
    this.subTarget = next;
    this.subTicket++;
    this.subCount = 0;
    this.subPrev = null;
    return true;
  }

  // The Subagents read is allowed: visible window, not checking, and the layout has the module (R170).
  subAllowed() {
    return !checking() && Boolean(window()?.visible) && panelState(layout()).modules.includes("subagents");
  }

  // `cx` must be a long-lived one.
  subagents(cx) {
    return this.subReader.once(async () => {
      this.follow();
      if (this.subAllowed()) await this.subRead(cx);
    });
  }

  // The rail lists only: the count and the notice come from the rows, no transcript is read.
  async subRead(cx) {
    const ticket = ++this.subTicket;
    const target = this.subTarget;
    const pane = target ? panes().find((p) => p.terminal === target.terminal) ?? null : null;
    // Always a new read, or the one in flight: the number and the notices of the rail never come from an answer made before
    // a /clear or before the focus came. The pane headers use what the rail reads.
    const snap = await this.subReader.snapshot({ target, pane, remote: this.isRemote() }, 0);
    if (ticket !== this.subTicket) return;
    if (snap.kind === "failed") return;
    const count = snap.kind === "ok" ? countWorking(snap.rows) : 0;
    const { next, notice } = noticeStep(this.subPrev, snap);
    this.subPrev = next;
    if (notice) notify({ title: notice.title, ...(notice.body ? { body: notice.body } : {}), level: "info", action: { name: "sh-rail.show-subagents" } });
    if (count !== this.subCount) { this.subCount = count; cx.notify(); }
  }

  // The focused space lives on another machine: the rail reads this Mac only and shows no count.
  isRemote() {
    const space = focused()?.space;
    return Boolean(space) && Boolean(spaces().find((s) => s.id === space)?.machine);
  }

  async read(cwd, mode) {
    const out = await exec("git", statusArgs(cwd, mode), { cwd });
    return out.code === 0 ? out.stdout : "";
  }

  // Starts the status read at once (the exec call is made before the first await). The ticket tells refresh if a newer read started.
  query(cwd) {
    // The newest read for this folder is still running: share it (the poll and a render can start together).
    const roots = this.rootsOf(cwd), key = JSON.stringify([cwd, roots]);
    if (this.latest?.key === key && this.latest.busy) return this.latest.promise;
    const entry = { key, busy: true, promise: null };
    entry.promise = this.run(cwd, roots).finally(() => { entry.busy = false; });
    this.latest = entry;
    return entry.promise;
  }

  // The folder, or the repos in it when it is none itself.
  rootsOf(cwd) { return reposFor(shared(REPOS_KEY), cwd) ?? [cwd]; }

  async run(cwd, roots) {
    const ticket = ++this.ticket;
    if (!cwd || this.isRemote()) return { count: 0, ticket };
    return { count: await changedIn(roots, this.normal, (root, mode) => this.read(root, mode)), ticket };
  }

  // `cx` must be a long-lived one (from cx.spawn), not the cx of a render: it is used after the await.
  async refresh(cx, cwd = this.cwd, pending = this.query(cwd)) {
    const { count, ticket } = await pending;
    if (cwd !== this.cwd || ticket !== this.ticket) return;
    if (count !== this.count) { this.count = count; cx.notify(); }
  }

  // Rewrites the glass fields of the installed layout when the appearance changes (compare-and-swap).
  sync(t) {
    if (checking()) return;
    const seen = themeKey(t);
    if (!HEX.test(t.canvas ?? "") || !HEX.test(t.foreground ?? "")) { this.themeKey = seen; return; }
    const dark = isDark(t);
    const color = sheetOf(t, dark), border = borderOf(t, dark);
    const key = `${color}|${border}`;
    const sig = `${key}|${this.fields()}`;
    if (sig === this.tried || (key === this.synced && !this.stale(color, border))) { this.themeKey = seen; return; }
    // An in-flight sync keeps the old key: the theme loop sees the change on a later tick.
    if (this.syncing) return;
    this.themeKey = seen;
    this.syncing = true;
    let wrote = false;
    const path = `${appHome()}/layouts/${shared("layout")}.json`;
    syncSheet({ path, color, border, read: (p) => readTextFile(p), write: (p, text, expected) => { wrote = true; return writeTextFile(p, text, expected); } })
      .then((ok) => { if (ok) this.synced = key; else if (!wrote) this.tried = sig; })
      .finally(() => { this.syncing = false; });
  }

  // The glass fields of layout() as one string: a nothing-to-write attempt is not repeated until it changes.
  fields() {
    const out = [];
    const walk = (n) => {
      if (!n || typeof n !== "object") return;
      if (GLASS_IDS.includes(n.id)) out.push(n.background);
      for (const c of n.children ?? []) walk(c);
    };
    const tree = layout();
    walk(tree);
    return `${out.join(",")}|${tree?.border?.color}`;
  }

  // True when the loaded layout has glass fields that differ from the target (Herdr reloaded an older file).
  stale(color, border) {
    const tree = layout();
    let differs = false;
    const walk = (n) => {
      if (!n || typeof n !== "object") return;
      if (GLASS_IDS.includes(n.id) && typeof n.background === "string" && n.background.toLowerCase() !== color.toLowerCase()) differs = true;
      for (const c of n.children ?? []) walk(c);
    };
    walk(tree);
    const b = tree?.border?.color;
    if (typeof b === "string" && b.toLowerCase() !== border.toLowerCase()) differs = true;
    return differs;
  }

  // A module button: the press only stores it; the window mouse up on the rail root decides click or reorder (R47).
  button(t, id, label, icon, active, onDown, ghost = false) {
    return div().id(`rail-${id}`).relative().size(RAIL_GEOMETRY.button).flex_none().flex().items_center().justify_center().rounded_full()
      .when(active, (el) => el.bg(t.raised)).text_color(active ? t.foreground : t.muted)
      .when(ghost, (el) => el.opacity(0.35))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .accessibility_label(label).tooltip(label)
      .when(Boolean(onDown), (el) => el.on_mouse_down("left", onDown))
      .child(svg(`mods/sh-rail/${icon}.svg`).size(18));
  }

  // The ids of the module buttons drawn now, in the stored order.
  ids(state) {
    return readRailOrder(shared(RAIL_ORDER_KEY), state.modules);
  }

  pressDown(id, e, cx) {
    this.drag = { id, x: e.position.x, y: e.position.y, dragging: false, target: -1 };
    cx.notify();
  }

  dragMove(e, cx) {
    const d = this.drag;
    if (!d) return;
    // The button was released where nobody saw it: forget the press.
    if (e.pressed_button !== "left") { this.drag = null; cx.notify(); return; }
    if (!d.dragging && Math.hypot(e.position.x - d.x, e.position.y - d.y) < DRAG_PX) return;
    const target = railTarget(e.local_position, this.ids(panelState(layout())).length);
    if (!d.dragging || target !== d.target) { d.dragging = true; d.target = target; cx.notify(); }
  }

  release(e, cx) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    cx.notify();
    const state = panelState(layout());
    const ids = this.ids(state);
    const target = e.local_position ? railTarget(e.local_position, ids.length) : ids.indexOf(d.id);
    if (!d.dragging) {
      if (target === ids.indexOf(d.id)) this.command(d.id);
      return;
    }
    const to = ids[target];
    if (!to || to === d.id) return;
    // Move within the full stored order, so a module missing from this layout keeps its place.
    setShared(RAIL_ORDER_KEY, moveRail(storedOrder(shared(RAIL_ORDER_KEY), state.modules), d.id, to));
  }

  // Another worktree of the repo changed since it was last shown.
  activity(t) {
    return div().id("rail-worktrees").absolute().bottom(1).right(1).size(6).rounded_full().bg(t.foreground);
  }

  badge(t, text) {
    return div().absolute().top(-2).right(-2).h(15).min_w(15).px(4).flex().items_center().justify_center().rounded_full()
      .bg(t.solid).text_color(t.solid_foreground).text_size(10).child(text);
  }

  render(cx) {
    this.opener.drawn();
    const t = theme();
    this.sync(t);
    const tree = layout();
    const state = panelState(tree);
    // The Changes count is of the folder the modules show: the focused one, or the picked worktree.
    const focus = focused()?.cwd ?? null, { cwd, pin } = placeOf({ cwd: focus, on: null }, shared(PIN_KEY));
    const remote = this.isRemote();
    if (remote !== this.remote) { this.remote = remote; this.cwd = undefined; }
    const roots = this.rootsOf(cwd).join("\0");
    if (cwd !== this.cwd || roots !== this.roots) { Object.assign(this, { cwd, roots }); if (!checking()) { const pending = this.query(cwd); cx.spawn((c) => this.refresh(c, cwd, pending)); } }
    // A new followed terminal reads at once (render reads nothing itself).
    if (this.follow() && this.subAllowed()) cx.spawn((c) => this.subagents(c));
    // A module button draws only for a module in the layout tree (F12). No active fill while the panel is hidden.
    const ids = this.ids(state);
    const names = new Map(MODULES);
    const lifted = this.drag?.dragging ? this.drag : null;
    const list = remote ? null : listFor(shared(WORKTREES_KEY), focus);
    const active = list !== null && changedElsewhere(list, pin ?? rootOf(list, focus)).length > 0;
    const marks = { changes: badgeText(this.count), subagents: badgeText(this.subCount) };
    const buttons = ids.map((id) =>
      this.button(t, id, names.get(id), id, !state.hidden && state.active === id, (e, cx) => this.pressDown(id, e, cx), lifted?.id === id)
        .when(marks[id] != null, (el) => el.child(this.badge(t, marks[id])))
        .when(id === "changes" && active, (el) => el.child(this.activity(t))));
    // Drop mark: below the target when moving down, above it when moving up.
    const from = lifted ? ids.indexOf(lifted.id) : -1;
    const { width, top, pitch, button } = RAIL_GEOMETRY;
    const markAt = lifted && lifted.target >= 0 && lifted.target !== from
      ? top + lifted.target * pitch + (lifted.target > from ? button + 1 : -3)
      : null;
    return div().relative().flex().flex_col().items_center().size_full().gap(pitch - button).py(top).px((width - button) / 2)
      .on_window_mouse_move((e, cx) => this.dragMove(e, cx))
      .on_window_mouse_up("left", (e, cx) => this.release(e, cx))
      .children(buttons)
      .child(div().flex_1())
      .child(this.button(t, "toggle", "Side panel", "sidebar-right", false).on_click(() => this.command("toggle")))
      .when(markAt !== null, (el) => el.child(div().absolute().top(markAt).left(0).w(button).h(2).rounded_full().bg(t.foreground)));
  }
}
