// The two lists of the Changes module: "Staged · N" and "Not staged · N", each file a 28 px row with its +N, −N and mark.
// A hovered row shows its actions at the right: the Discard icon and the Stage or Unstage pill (Q1, Q5). Pure functions of a
// plain model `m` and callbacks `on`; main.js owns the state. Colors are theme names read from `t`.
import { div, image, svg } from "gpui-kit";
import { RADIUS, SIZE, TYPE } from "./tokens.js";
import { Button } from "./ui.js";
import { MAX_ROWS } from "./changes.js";
import { iconFor, ICON_PX } from "./file-icons.js";
import { numberText, rowActions, sectionTitle } from "./changes-model.js";
import { rowKey } from "./changes-viewed.js";

const MONO = "Menlo";

const CHECK = "mods/sh-changes/check.svg";

// Under the header of a repo: the titles start where its name does, and the files one step further in.
const INSET = { title: 18, file: 30 }, FLAT = { title: 0, file: 0 };
const insetOf = (m) => (m.grouped ? INSET : FLAT);

const sectionHead = (t, m, section, count) =>
  div().id(`changes-title-${m.scope ?? ""}${section}`).flex().items_end().h(SIZE.changeRow).flex_none().pl(16 + insetOf(m).title).pr(16).pb(4).text_size(TYPE.overline).text_color(t.muted)
    .child(sectionTitle(section, count));

// The icon of a file row: its own colors, never shrunk, so a cut name leaves it and the marks whole.
function fileIcon(row, dark) {
  const parts = row.path.split("/");
  const name = parts.pop();
  return image(iconFor({ name, parent: parts.pop() ?? null, dir: false, dark })).size(ICON_PX).flex_none();
}

function fileRow(t, m, on, row) {
  // Two repos can have a change in the same path: the rows of the others carry the repo in their ids.
  const key = `${m.scope ?? ""}${rowKey(row)}`;
  const selected = m.selected === key, hovered = m.hovered === key, viewed = m.viewed.has(rowKey(row));
  const fill = selected ? t.raised : t.hover;
  const numbers = numberText(row.add, row.del);
  const mono = (el) => el.font_family(MONO).text_size(TYPE.caption).flex_none();
  const acts = rowActions(row, m.ctx);
  return div().id(`change-${key}`).relative().flex().items_center().h(SIZE.changeRow).flex_none().mx(8).pl(8 + insetOf(m).file).pr(8).gap(10).rounded(RADIUS.row)
    .when(selected, (el) => el.bg(t.raised)).hover((s) => s.bg(fill)).cursor_pointer()
    .on_hover((over, cx) => on.hover(key, over, cx)).on_click((_e, cx) => on.select(row, cx)).on_mouse_down("right", (e, cx) => on.menu(row, e, cx))
    .when(m.icons, (el) => el.child(fileIcon(row, m.dark)))
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(viewed ? t.muted : t.foreground).when(Boolean(row.from), (el) => el.tooltip(`Renamed from ${row.from}`)).child(row.path))
    .when(viewed, (el) => el.child(svg(CHECK).size(12).flex_none().text_color(t.muted)))
    .child(mono(div()).text_color(t.foreground).child(numbers.add))
    .child(mono(div()).text_color(t.muted).child(numbers.del))
    .child(mono(div()).w(12).flex().justify_center().text_color(t.muted).child(row.mark))
    .when(hovered, (el) => el.child(
      div().absolute().top(0).right(0).h(SIZE.changeRow).flex().items_center().gap(4).px(8).rounded(RADIUS.row).bg(fill)
        // Discard: the shared Button, ghost icon-only; disabled it is dimmed and says why. Stage or Unstage: outline sm.
        .child(Button(`discard-${key}`, t, { icon: "mods/sh-changes/discard.svg", variant: "ghost", size: "sm", tip: "Discard changes", disabled: acts.discard.reason, onClick: (_e, cx) => on.discard(row, cx) }))
        .child(Button(`pill-${key}`, t, { label: acts.pill.label, variant: "outline", size: "sm", tip: acts.pill.label, disabled: acts.pill.reason, onClick: (_e, cx) => on.act(row, acts.pill.action, cx) }))));
}

// The two lists of one repo. m.scope: the prefix of its ids, none for the active repo. m.grouped: under the header of its repo.
export function listRows(t, m, on) {
  const rows = (list) => list.slice(0, MAX_ROWS).map((row) => fileRow(t, m, on, row));
  const capped = Math.max(m.staged.length, m.notStaged.length) > MAX_ROWS;
  return [sectionHead(t, m, "staged", m.staged.length), ...rows(m.staged), sectionHead(t, m, "not-staged", m.notStaged.length), ...rows(m.notStaged),
    ...(capped ? [div().pl(16 + insetOf(m).title).pr(16).text_size(TYPE.caption).text_color(t.muted).child(`Showing the first ${MAX_ROWS} files of each list`)] : [])];
}

// "N of M viewed" for the header of the Files section, or null while nothing is viewed.
export const viewedLabel = (t, { done, total }) =>
  (done > 0 ? div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(`${done} of ${total} viewed`) : null);

// m = { staged, notStaged, selected: key | null, hovered: key | null, viewed: Set of keys, ctx: { busy, op, on }, icons: boolean, dark: boolean,
//   focus: FocusHandle, scroll: ScrollHandle }; on = { select, hover, act, discard, menu, key, press }: menu(row, event, cx) is a right press.
// The keys of the lists (j, k, s, w, v) are read around the lists only: with the focus anywhere else they are text.
// `children`: what to draw in place of the two lists of `m`: the groups of several repos (listRows).
export function listView(t, m, on, children = null) {
  return div().id("changes-keys").size_full().min_h(0).track_focus(m.focus).on_key_down((e, cx) => on.key(e, cx)).on_mouse_down("left", (_e, cx) => on.press(cx))
    .child(div().id("changes-lists").flex().flex_col().size_full().min_h(0).overflow_y_scrollbar().track_scroll(m.scroll).gap(1).pb(10)
      .children(children ?? listRows(t, m, on)));
}
