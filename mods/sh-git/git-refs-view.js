// The Refs section of Git (AC-D4-REF-1, 2): a filter and one virtual list with the groups of lib refSections (Branches, Stashes,
// each remote, Tags). It owns what the person folded, opened and typed, and the stash list and the branch origin/HEAD points to, which are
// read only while Refs is open.
// main.js decides what a press on a row does. Colors are theme names read from `t`.
import { div, svg } from "gpui-kit";
import { InputState, Scrollbar, v_virtual_list } from "gpui-base";
import { SECTION } from "./sections.js";
import { RADIUS, TYPE } from "./tokens.js";
import { stateLine } from "./ui.js";
import { ago } from "./diff.js";
import { refSections } from "./git-refs.js";
import { baseOf } from "./git-compare.js";
import { readDefaultBranch, readStashes } from "./git-read.js";
import { prState } from "./git-hub-view.js";
import { filterField } from "./git-branches-view.js";

const ROW = 26;

const groupRow = (t, g) => div().w_full().h(ROW).flex().items_center().gap(6).px(8)
  .child(svg(`mods/sh-git/${g.open ? "chevron-down" : "chevron-right"}.svg`).size(SECTION.chevron).flex_none().text_color(t.muted))
  .child(div().min_w(0).truncate().text_size(TYPE.overline).font_weight(600).text_color(t.foreground).child(g.label))
  .child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(String(g.count)));

// mark: the pull request of a local branch. It takes the place of the age; a reason stays.
const refRow = (t, r, selected, now, mark) => div().w_full().h(ROW).flex().items_center().gap(8).pl(26).pr(12).rounded(RADIUS.row)
  .when(selected, (el) => el.bg(t.raised))
  .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(t.foreground).child(r.name || r.key))
  .when(Boolean(mark), (el) => el.child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(`#${mark.number}`)).child(prState(t, mark)))
  .child(div().flex_none().max_w(150).truncate().text_size(TYPE.caption).text_color(t.muted).child(r.note || (mark || r.at === null ? "" : ago(r.at, now))));

const allRow = (t, g) =>
  div().w_full().h(ROW).flex().items_center().pl(26).text_size(TYPE.caption).text_color(t.foreground).child(`Show all ${g.count}`);

export class RefsPanel {
  // Made in init: the input state needs its cx.
  constructor() {
    this.filter = InputState.new({ placeholder: "Find a branch, stash or tag" });
    this.filter.on("change", (_e, cx) => cx.notify());
    this.built = null;
    this.ticket = 0;
    this.reset();
  }

  // Another repo: only the filter stays (it is drawn in its field); a read still on its way is dropped. Runs in render too.
  reset() {
    this.ticket++;
    this.reading = false;
    this.again = false;
    this.stashes = null;
    this.head = null;
    this.folded = {};
    this.all = {};
  }

  // Starts the read in this call, while `isOpen()`, and lands it from a task. One read at a time: asked again while it runs, the list is
  // read once more after it, so a slow git is never cut off by the polls. A stash read that fails keeps the list drawn now.
  read(io, root, isOpen, cx) {
    if (!isOpen()) return;
    if (this.reading) { this.again = true; return; }
    this.reading = true;
    const { ticket } = this, where = { root, on: null };
    const start = () => Promise.all([readStashes(io, where), readDefaultBranch(io, where)]), first = start();
    cx.spawn(async (c) => {
      for (let running = first; running;) {
        const [stashes, head] = await running;
        if (ticket !== this.ticket) return;
        this.stashes = stashes ?? this.stashes;
        this.head = head;
        c.notify();
        running = this.again && isOpen() ? start() : null;
        this.again = false;
      }
      this.reading = false;
    });
  }

  // What a branch is compared with, or null.
  base(snap) {
    return baseOf({ refs: snap.refs, head: this.head });
  }

  // The groups, built again only when something they depend on changed.
  groups(snap) {
    const from = [snap, this.stashes, this.filter.value(), this.folded, this.all];
    if (!this.built || from.some((v, i) => v !== this.built.from[i])) {
      const [, stashes, query, folded, all] = from;
      this.built = { from, groups: refSections({ snap, stashes }, { query, folded, all }) };
    }
    return this.built.groups;
  }

  // The row of a list key, or null for a group header and Show all. Looked up in every row there is, not only in the drawn ones.
  rowOf(snap, key) {
    const from = { snap, stashes: this.stashes }, ids = refSections(from).map((g) => g.id);
    const set = (value) => Object.fromEntries(ids.map((id) => [id, value]));
    return refSections(from, { folded: set(false), all: set(true) }).flatMap((g) => g.rows).find((r) => r.key === key) ?? null;
  }

  // A press on a group header folds or opens it (a filter keeps every group open), on Show all shows the rest. True when it was one of them.
  toggle(snap, key) {
    for (const g of this.groups(snap)) {
      if (key === `section:${g.id}`) {
        if (!this.filter.value().trim()) this.folded = { ...this.folded, [g.id]: g.open };
        return true;
      }
      if (key === `all:${g.id}`) {
        this.all = { ...this.all, [g.id]: true };
        return true;
      }
    }
    return false;
  }

  // selected: the hash the detail shows. marks: the pull requests by full ref name. on = { item(key, cx), menu(key, event, cx) }: rows of a virtual list take no handler.
  render(t, dark, { snap, selected, now, marks }, on) {
    const items = this.groups(snap).flatMap((g) => [
      { key: `section:${g.id}`, draw: () => groupRow(t, g) },
      ...g.rows.map((r) => ({ key: r.key, draw: () => refRow(t, r, r.sha === selected, now, marks[r.full]) })),
      ...(g.more ? [{ key: `all:${g.id}`, draw: () => allRow(t, g) }] : []),
    ]);
    const list = v_virtual_list("git-refs-list", items.length, items.map(() => ROW), (i) => items[i].key,
      (range) => items.slice(range.start, range.end).map((i) => i.draw()))
      .id("git-refs-list").size_full().on_item_click((key, cx) => on.item(key, cx)).on_item_secondary_click((key, e, cx) => on.menu(key, e, cx));
    const empty = this.filter.value().trim() ? "Nothing matches" : "No branches, stashes or tags yet";
    return div().id("git-refs").flex().flex_col().flex_1().min_h(0).gap(6).pt(4).pb(8)
      .child(div().flex_none().px(12).child(filterField(t, dark, "git-refs-filter", this.filter)))
      .child(items.length
        ? div().relative().flex_1().min_h(0).child(list).child(Scrollbar.vertical("git-refs-list").absolute().inset_0())
        : stateLine(t, empty));
  }
}
