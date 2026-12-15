// The branch list of Git, under the pills: a filter, the local branches and the remote ones with no local branch (AC-D4-BR-1, 3).
// Modified port of Herdsidian's git-branches-view.js. A press on a row only opens the confirm card: main.js owns the gate.
// Drawn inline: a popup is another copy of this mod and cannot reach the gate (R132). Colors are theme names read from `t`.
import { div } from "gpui-kit";
import { Input, InputState } from "gpui-base";
import { RADIUS, TYPE, cardFill } from "./tokens.js";
import { field } from "./ui.js";
import { ago } from "./diff.js";
import { switchTargets } from "./git-actions.js";

const ROW = 26;
const ROWS_SHOWN = 9;
const MAX_ROWS = 50;
const DIMMED = 0.7;

// The filter box of this list and of Refs: the shared field, 28 px high.
export const filterField = (t, dark, id, input) =>
  field(t, dark, Input.new(input).flex_1().min_w(0).text_size(TYPE.ui).text_color(t.foreground)).id(id).min_h(28).py(4).flex_none();

const line = (t, text) => div().h(ROW).flex_none().flex().items_center().px(8).text_size(TYPE.caption).text_color(t.muted).child(text);

// `off`: the whole list is off (its reason is drawn above the rows). A row that cannot be picked has no press.
function branchRow(t, b, off, now, pick) {
  const row = div().id(`git-branch-row-${b.full}`).h(ROW).flex_none().flex().items_center().gap(8).px(8).rounded(RADIUS.row)
    .tooltip(b.reason ? `${b.name}: ${b.reason}` : b.name)
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(t.foreground).child(b.name))
    .child(div().flex_none().max_w(170).truncate().text_size(TYPE.caption).text_color(t.muted).child(b.reason ?? (b.at === null ? "" : ago(b.at, now))));
  return off || b.reason ? row.opacity(DIMMED) : row.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => pick(b, cx));
}

export class BranchList {
  // Made in init: the input state needs its cx.
  constructor() {
    this.open = false;
    this.filter = InputState.new({ placeholder: "Find a branch" });
    this.filter.on("change", (_e, cx) => cx.notify());
    this.snap = null;
    this.targets = null;
  }

  show() {
    this.open = true;
    this.filter.set_value("");
  }

  close() {
    this.open = false;
  }

  // Sorted once per snapshot.
  branches(snap) {
    if (this.snap !== snap) {
      const { local, remote } = switchTargets(snap);
      this.snap = snap;
      this.targets = [...local, ...remote];
    }
    return this.targets;
  }

  // reason: why the whole list is off, or null. on = { pick(branch, cx), close(cx) }.
  render(t, dark, { snap, reason, now }, on) {
    const query = this.filter.value().trim().toLowerCase();
    const found = this.branches(snap).filter((b) => b.name.toLowerCase().includes(query));
    const shown = found.slice(0, MAX_ROWS), hidden = found.length - shown.length, first = shown.findIndex((b) => b.kind === "remote");
    const rows = shown.map((b) => branchRow(t, b, Boolean(reason), now, on.pick));
    if (first >= 0) rows.splice(first, 0, line(t, "Remote"));
    if (hidden) rows.push(line(t, `${hidden} more: type to find them`).id("git-branches-more"));
    if (!found.length) rows.push(line(t, "No branch matches").id("git-branches-empty"));
    return div().id("git-branches").flex().flex_col().flex_none().gap(4).mx(12).mb(14).p(8).rounded(RADIUS.row).border(1).border_color(t.border).bg(cardFill(t, dark))
      .on_key_down((e, cx) => {
        if (e.keystroke !== "escape") return;
        on.close(cx);
        cx.stop_propagation();
      })
      .child(filterField(t, dark, "git-branches-filter", this.filter))
      .when(Boolean(reason), (el) => el.child(div().id("git-branches-reason").flex_none().px(8).text_size(TYPE.caption).text_color(t.foreground).child(reason)))
      .child(div().id("git-branches-rows").flex().flex_col().flex_none().h(Math.min(rows.length, ROWS_SHOWN) * ROW).overflow_y_scrollbar().children(rows));
  }
}
