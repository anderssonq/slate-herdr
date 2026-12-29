// The right-click menu of a terminal pane: the items of Herdr's own menu, and two that split the pane and start an agent in the new one.
// A modified copy of the pane part of the shipped `menu` (Apache-2.0; see NOTICE). The layout names it in `terminal_menu`.
// Two roles: the menu, with props { target, overlay }, and beside it the list of agents, a popup of the same mod with props
// { list: { agents, direction, pane, menu }, overlay }. ↑ ↓ move, ↵ runs, → opens the list, ← or Esc closes it.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, keys, knownAgents, openOverlay, panes, props, run, setShared, settings, shared, spaces, terminals, theme, window as win } from "herdr";
import { LIST, MENU, installedAgents, listHeight, listPlace, machineOf, paneRows, startAgent, step } from "./pane-menu-model.js";
import { formatShortcut } from "./shortcut.js";

const KNOWN = "slate-herdr.agents"; // the last answer of each machine, shown at once while Herdr checks again
// The open list of agents: { row, overlay, back }. Both roles share one runtime, so the list says itself that it closed (←, Esc, a click
// beside it), and `back` gives the keyboard to the menu again.
let opened = null;
const HOVER_MS = 120; // the pointer rests this long on a row before the list opens or closes: it can cross other rows on its way

// The key bound to a command, for the hint on the right. `pane.split:right` binds pane.split with { direction: "right" }.
function shortcut(command, args) {
  const value = Object.values(args)[0];
  const key = keys().find((b) => b.section === "global" && (b.action === command || b.action === `${command}:${value}`));
  return formatShortcut(key?.keys, win()?.platform === "macos");
}

const line = (t, id, picture, label, hint, selected, press) => h_flex().id(id).h(MENU.row).flex_none().px(8).gap(9).rounded(7).items_center()
  .text_color(t.foreground).when(selected, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click(press)
  .child(picture).child(div().flex_1().min_w(0).truncate().child(label)).child(hint);

export default class PaneMenu extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.list = props()?.list ?? null;
    this.overlay = props()?.overlay;
    if (this.list) return;
    opened = null;
    this.box = null; // the menu in window pixels, from the last move of the pointer over it
    this.hot = null; // the row under the pointer
    this.agents = null; // null = not known yet
    if (checking()) return;
    const on = machineOf(panes().find((p) => p.pane === props()?.target?.pane), spaces()), where = on ?? "";
    const last = shared(KNOWN)?.[where];
    if (last) this.agents = installedAgents(last);
    cx.spawn(async (cx2) => {
      try {
        const known = await knownAgents({ on });
        // `shared` is kept on disk and redraws every mod: only a new answer is written.
        if (JSON.stringify(shared(KNOWN)?.[where]) !== JSON.stringify(known)) setShared(KNOWN, { ...shared(KNOWN), [where]: known });
        this.agents = installedAgents(known);
      } catch {
        this.failed = !this.agents;
      }
      cx2.notify();
    });
  }

  async close() {
    if (!this.list) { opened = null; return; }
    if (opened?.overlay !== this.overlay) return;
    const { back } = opened;
    opened = null;
    back();
  }

  rows() {
    return paneRows({ target: props()?.target, panes: panes(), terminals: terminals() });
  }

  // ---- The menu

  closeList() {
    if (opened) closeOverlay(opened.overlay);
    opened = null;
  }

  openList(row, index) {
    if (!this.agents?.length) return;
    this.closeList();
    const count = this.agents.length;
    const at = listPlace({ box: this.box, index, count, viewport: globalThis.window?.viewport_size?.(), zoom: settings()?.zoom });
    const { target } = props();
    opened = { row: row.id, back: () => this.handle.focus(), overlay: openOverlay({ mod: "sh-menu", kind: "popup", at, width: LIST.width, height: listHeight(count),
      props: { list: { agents: this.agents, direction: row.agents, pane: target.pane, menu: this.overlay } } }) };
  }

  choose(row, index) {
    if (row.agents) return this.openList(row, index);
    this.closeList();
    closeOverlay(this.overlay);
    run(row.command, row.args);
  }

  hover(row, index, inside, cx) {
    if (!inside) { if (this.hot === row.id) this.hot = null; return; }
    this.hot = row.id;
    this.at = index;
    cx.notify();
    cx.spawn(async (cx2) => {
      await cx2.sleep(HOVER_MS);
      if (this.hot !== row.id) return;
      if (row.agents && opened?.row !== row.id) this.openList(row, index);
      else if (!row.agents && opened) { this.closeList(); this.handle.focus(); }
      cx2.notify();
    });
  }

  // Why the list of agents cannot open, in a word, or null.
  agentsWord() {
    if (this.agents?.length) return null;
    return this.failed ? "not checked" : this.agents ? "none installed" : "…";
  }

  renderMenu(t) {
    const rows = this.rows();
    const small = (text) => div().flex_none().text_size(11).text_color(t.dim).child(text);
    const hint = (row) => {
      if (!row.agents) return small(shortcut(row.command, row.args));
      const word = this.agentsWord();
      return word ? small(word) : svg("mods/workspace-chrome/chevron-right.svg").size(12).flex_none().text_color(t.dim);
    };
    return this.frame(t, "pane-menu", rows.length, (i) => this.choose(rows[i], i), {
      right: () => { if (rows[this.at]?.agents) this.openList(rows[this.at], this.at); },
    })
      .on_mouse_move((e) => { this.box = e.bounds; })
      .children(rows.map((row, i) => v_flex().flex_none()
        .when(Boolean(row.last) && i > 0, (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
        .child(line(t, `pm-${row.id}`, svg(`mods/workspace-chrome/${row.icon}.svg`).size(14).flex_none().text_color(t.muted), row.label, hint(row),
          i === this.at || opened?.row === row.id, (_e, cx) => { this.choose(row, i); cx.notify(); })
          .on_hover((inside, cx) => this.hover(row, i, inside, cx)))));
  }

  // ---- The list of agents

  start(agent) {
    const { direction, pane, menu } = this.list;
    opened = null;
    closeOverlay(this.overlay);
    closeOverlay(menu);
    run(...startAgent(agent, direction, pane));
  }

  icon(t, { icon, tint }) {
    const picture = icon ? (tint ? svg(icon).text_color(t.foreground) : image(icon)) : div();
    return picture.size(14).flex_none();
  }

  renderList(t) {
    const { agents } = this.list;
    return this.frame(t, "pane-agents", agents.length, (i) => this.start(agents[i]), {
      left: () => closeOverlay(this.overlay),
      ...Object.fromEntries(agents.slice(0, 9).map((a, i) => [i + 1, () => this.start(a)])),
    }).child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().children(agents.map((a, i) => line(t, `pa-${a.key}`,
      this.icon(t, a), a.name,
      div().flex_none().text_size(11).text_color(t.dim).child(i < 9 ? String(i + 1) : ""), i === this.at, () => this.start(a))
      .on_hover((inside, cx) => { if (inside) { this.at = i; cx.notify(); } }))));
  }

  // The surface of both roles and the keys they share. `own` holds the keys of one role.
  frame(t, id, count, choose, own) {
    const acts = {
      down: () => { this.at = step(this.at, 1, count); },
      up: () => { this.at = step(this.at, -1, count); },
      enter: () => choose(this.at),
      escape: () => closeOverlay(this.overlay),
      ...own,
    };
    return v_flex().id(id).track_focus(this.handle).w_full().min_h(0).p(MENU.pad).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.modifiers?.control || e.modifiers?.platform || e.modifiers?.alt) return;
        if (!Object.hasOwn(acts, e.key)) return;
        acts[e.key]();
        cx.stop_propagation();
        cx.notify();
      });
  }

  render() {
    const t = theme();
    return this.list ? this.renderList(t) : this.renderMenu(t);
  }
}
