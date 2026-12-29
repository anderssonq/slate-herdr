// The palette of Slate Herdr: spaces, agents and commands in one list. The "Search or run" field and its key open it. Enter goes, the
// arrows move, Esc closes. A modified copy of the palette that ships with Herdr 0.1.21 (frame/palette/main.js, Apache-2.0; see NOTICE),
// which lists commands only. The commands are in palette-commands.js, the places, the match and the order in palette-model.js.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, appHome, closeOverlay, keys, openOverlay, panes, props, run, shared, spaces, terminals, theme, window as win } from "herdr";
import { sidebarNames } from "./agent-labels.js";
import { ARCHIVE_KEY, readArchive } from "./archive.js";
import { entries, keyOf, modPalettes } from "./palette-commands.js";
import { formatShortcut } from "./shortcut.js";
import { placeEntries, rowsOf } from "./palette-model.js";
import { RADIUS, TYPE, cardFill, isDark } from "./tokens.js";

// The list keeps one height while you move: rows and group titles have fixed heights, and the window shows as many as fit in LIST_H.
const SHOWN = 10;
const ROW_H = 32;
const HEAD_H = 26;
const LIST_H = SHOWN * ROW_H;
const ICON = 15;

function readRecent() {
  try {
    const value = JSON.parse(localStorage.getItem("recent") ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch { return []; }
}

export default class Palette extends View {
  init(_props, cx) {
    this.query = "";
    this.input = InputState.new({ placeholder: "Search spaces, agents and commands…" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); this.at = 0; this.chosen = null; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.at = 0;
    this.chosen = null; // the id of the entry at `at`: the list is live, so the choice follows its entry, not its place
    this.scroll = 0; // how far the list is scrolled, px
    this.recent = readRecent();
    this.handle = cx.focus_handle();
    this.mods = [];
    cx.spawn(async (cx) => {
      const mods = await modPalettes(appHome());
      if (!mods.length) return;
      this.mods = mods;
      cx.notify();
    });
  }

  close() {
    closeOverlay(props().overlay);
  }

  go(e) {
    if (!e) return;
    if (!e.kind) {
      this.recent = [e.id, ...this.recent.filter((r) => r !== e.id)].slice(0, 20);
      localStorage.setItem("recent", JSON.stringify(this.recent));
    }
    this.close();
    if (e.name === "mod.clone" && !e.args.name) {
      openOverlay({ mod: "prompt", kind: "dialog", width: 380, props: {
        title: "Duplicate mod", hint: "Mod to copy; creates <name>-copy",
        command: { name: "mod.clone", args: {} },
      } });
    } else {
      run(e.name, e.name === "layout.clone" && !e.args.name ? { name: shared("layout") ?? "main" } : e.args);
    }
  }

  // Enter before a redraw, on an entry that just went away, runs nothing: the next draw shows the new choice.
  submit(cx) {
    const rows = this.rows();
    const e = this.chosen ? rows.find((r) => r.e.id === this.chosen)?.e : rows[this.at]?.e;
    if (e) this.go(e);
    else cx.notify();
  }

  rows() {
    const list = agents(), open = spaces(), store = readArchive(shared(ARCHIVE_KEY));
    const names = sidebarNames({ agents: list, terminals: terminals(), panes: panes(), spaces: open, store });
    const places = placeEntries({ spaces: open, agents: list, names, store });
    return rowsOf({ query: this.query, places, commands: entries(this.mods), recent: this.recent });
  }

  // The title with its matched letters in full ink and weight.
  title(t, text, hits, on) {
    const ink = on ? t.foreground : t.muted;
    if (!hits?.length) return div().truncate().text_color(ink).child(text);
    const parts = [];
    [...text].forEach((ch, i) => {
      const lit = hits.includes(i);
      if (parts.length && parts.at(-1).lit === lit) parts.at(-1).text += ch;
      else parts.push({ text: ch, lit });
    });
    return h_flex().overflow_hidden().children(parts.map(({ text, lit }) =>
      div().flex_none().text_color(lit ? t.foreground : ink).when(lit, (d) => d.font_semibold()).child(text.replace(/ /g, "\u00a0"))));
  }

  icon(t, e) {
    if (e.kind === "agent" && e.program?.icon) {
      return e.program.tint ? svg(e.program.icon).size(ICON).flex_none().text_color(t.foreground) : image(e.program.icon).size(ICON).flex_none();
    }
    return svg(`mods/sh-palette/${e.kind === "space" ? "folder" : "chevron-right"}.svg`).size(ICON).flex_none().text_color(t.muted);
  }

  row(t, r, i, key, mac) {
    const on = i === this.at;
    return h_flex().id(`pl-${i}`).mx(6).px(10).gap(10).items_center().rounded(RADIUS.row).cursor_pointer().text_size(TYPE.ui)
      .when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.go(r.e))
      .child(this.icon(t, r.e))
      .child(div().flex_1().min_w(0).child(this.title(t, r.e.title, r.hits, on)))
      .when(Boolean(r.e.note), (el) => el.child(div().flex_none().max_w(260).truncate().text_size(TYPE.caption).text_color(t.muted).child(r.e.note)))
      .when(Boolean(this.query.trim()), (el) => el.child(div().flex_none().text_size(TYPE.caption).text_color(t.dim).child(r.e.group)))
      .when(Boolean(key), (el) => el.child(div().flex_none().text_size(TYPE.caption).text_color(t.dim).child(formatShortcut(key, mac))));
  }

  render() {
    const t = theme();
    const rows = this.rows();
    const bound = keys();
    const mac = win()?.platform === "macos";
    const choose = (i) => { this.at = Math.max(0, Math.min(i, rows.length - 1)); this.chosen = rows[this.at]?.e.id ?? null; };
    const now = rows.findIndex((r) => r.e.id === this.chosen);
    choose(now < 0 ? this.at : now);
    // One continuous strip: each row (and the group title before it) at a fixed y. Scrolling moves the strip in pixels, only as far as
    // it takes to keep the selected row (and its group's title, if it opens one) in view.
    const tops = [];
    let y = 0;
    rows.forEach((r, i) => {
      const head = Boolean(r.head) && (i === 0 || r.head !== rows[i - 1].head);
      tops.push({ head, title: y, row: y + (head ? HEAD_H : 0) });
      y += (head ? HEAD_H : 0) + ROW_H;
    });
    const fixed = y > LIST_H;
    this.maxScroll = Math.max(0, y - LIST_H);
    const sel = tops[this.at];
    if (sel) {
      const from = sel.head ? sel.title : sel.row;
      if (from < this.scroll) this.scroll = from;
      if (sel.row + ROW_H > this.scroll + LIST_H) this.scroll = sel.row + ROW_H - LIST_H;
    }
    this.scroll = Math.max(0, Math.min(this.scroll, this.maxScroll));
    // In a scrolling list each item is placed at its edges from the model above, not stacked: GPUI rounds every height to whole pixels,
    // and a stack of rounded heights drifts away from the model.
    const place = (el, start, end) => fixed
      ? el.absolute().left(0).right(0).top(start - this.scroll).bottom(LIST_H - (end - this.scroll))
      : el.flex_none().h(end - start);
    const visible = (start, end) => !fixed || (end > this.scroll && start < this.scroll + LIST_H);
    const list = [];
    rows.forEach((r, i) => {
      const { head, title, row } = tops[i];
      if (head && visible(title, row)) list.push(place(h_flex(), title, row).px(14).pb(4).items_end().text_size(TYPE.caption).font_semibold().text_color(t.dim).child(r.head));
      if (visible(row, row + ROW_H)) list.push(place(this.row(t, r, i, keyOf(r.e, bound), mac), row, row + ROW_H));
    });
    return v_flex().id("palette").track_focus(this.handle).w_full().min_h(0).p(18).gap(10).bg(t.popover)
      .on_key_down((e, cx) => {
        const k = e.key;
        if (k === "escape") return this.close();
        // Stops at the ends: wrapping jumps out of sight.
        if (k === "down") choose(this.at + 1);
        else if (k === "up") choose(this.at - 1);
        else if (k === "pagedown") choose(this.at + SHOWN);
        else if (k === "pageup") choose(this.at - SHOWN);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().h(36).flex_none().px(10).gap(10).items_center().rounded(RADIUS.field).border_1().border_color(t.input).bg(cardFill(t, isDark(t)))
        .child(svg("mods/sh-palette/search.svg").size(ICON).flex_none().text_color(t.muted))
        .child(Input.new(this.input).flex_1().h_full().text_size(TYPE.ui).text_color(t.foreground))
        .child(div().flex_none().text_size(TYPE.caption).text_color(t.dim).child("Esc")))
      .child(rows.length
        ? div().id("palette-rows").relative().mb(6)
          .when(fixed, (el) => el.h(LIST_H).overflow_hidden())
          .on_scroll_wheel((e, cx) => {
            this.scroll = Math.max(0, Math.min(this.scroll - e.delta.y, this.maxScroll));
            // The selection stays on screen, so the next frame doesn't scroll back to it. A row that opens a group counts with its title.
            while (this.at < rows.length - 1 && (tops[this.at].head ? tops[this.at].title : tops[this.at].row) < this.scroll) choose(this.at + 1);
            while (this.at > 0 && tops[this.at].row + ROW_H > this.scroll + LIST_H) choose(this.at - 1);
            cx.notify();
          })
          .children(fixed ? list : [v_flex().children(list)])
        : div().px(16).py(14).text_size(TYPE.ui).text_color(t.dim).child(`Nothing matches "${this.query}"`));
  }
}
