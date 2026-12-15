// Files module, the header and the tree (plan 3.3, SIDEBAR-SPEC 11.6 and 11.7). Pure functions of plain rows plus callbacks.
// Every button is the shared Button (AC-B2-UI-2).
import { div, image, svg } from "gpui-kit";
import { Input } from "gpui-base";
import { settings } from "herdr";
import { RADIUS, SIZE, TYPE } from "./tokens.js";
import { Button, field, moduleHeader, stateLine } from "./ui.js";
import { ICON_PX, IGNORED_OPACITY } from "./file-icons.js";

const icon = (name) => `mods/sh-files/${name}.svg`;

// The editor font of the host for the small mono texts (git mark).
export const mono = (el) => {
  const family = settings()?.font_family;
  return family ? el.font_family(family) : el;
};

// 44 px: "Files", the folder name and (with `full`) the Expand button. No action button (AC-B3-UI-1).
export const filesHeader = (t, { folder, full }) => moduleHeader(t, { name: "Files", context: folder, full });

// New file and Collapse all, in the Tree section header (AC-B3-UI-2).
// A newReason disables New file: 70 % opacity, the reason in the tooltip, the click does nothing.
export const treeButtons = (t, { onNew, onCollapse, newReason }) => [
  Button("files-new", t, { icon: icon("plus"), variant: "ghost", size: "md", tip: "New file", disabled: newReason || null, onClick: onNew }),
  Button("files-collapse", t, { icon: icon("collapse-all"), variant: "ghost", size: "md", tip: "Collapse all", onClick: onCollapse }),
];

// The Material icon in its own colors (R93); an ignored row has it at 45 %.
function rowIcon(row) {
  const el = image(row.icon).size(ICON_PX).flex_none();
  return row.ignored ? div().flex_none().opacity(IGNORED_OPACITY).child(el) : el;
}

// One row: 26 px, margin 0 8, padding-left 8 + 14 per level, gap 6. The open file and the picked rows have the raised fill; the open file
// also has a bold name. A 1 px line marks the drop target, or the keyboard row while the tree has the focus; the padding gives it its pixel.
// A right click opens the menu of the row (AC-B2-FILES-3). on = treeHandlers(view) of files-tree-ctl.js.
function treeRow(t, row, { onToggle, onSelect, onMenu, onPress, onOver, focused, pressed, dragged, target }) {
  const line = row.dir && row.path === target ? t.input : focused && row.cursor ? t.ring : null;
  const edge = line ? 1 : 0;
  const el = div().id(`file-${row.path}`).flex().items_center().h(SIZE.treeRow).flex_none().mx(8).pl(8 + 14 * row.depth - edge).pr(10 - edge).gap(6)
    .rounded(RADIUS.row).cursor_pointer().on_click((e, cx) => (row.dir ? onToggle(row.path, cx, e) : onSelect(row.path, cx, e)))
    .on_mouse_down("right", (e, cx) => onMenu?.(row, e, cx))
    .on_mouse_down("left", (e, cx) => onPress?.(row, e, cx))
    .when(Boolean(pressed), (e) => e.on_mouse_move((_e, cx) => onOver(row, cx)))
    .when(Boolean(line), (e) => e.border(1).border_color(line))
    .when(Boolean(dragged?.has(row.path)), (e) => e.opacity(0.5))
    .child(row.dir ? svg(icon(row.open ? "chevron-down" : "chevron-right")).size(12).flex_none().text_color(t.muted) : div().w(12).flex_none())
    .child(rowIcon(row))
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(row.ignored ? t.muted : t.foreground)
      .when(Boolean(row.selected), (e) => e.font_weight(600)).child(row.name))
    .when(Boolean(row.mark), (e) => e.child(mono(div().flex_none().text_size(TYPE.caption).text_color(t.muted)).child(row.mark)));
  return row.selected || row.picked ? el.bg(t.raised) : el.hover((s) => s.bg(t.hover));
}

// The rows, 1 px apart, 10 px under the last one. They are the first children of the scroll area, so row i is item i of its handle.
// The area below them is the root as a drop target; `note` is a line under the rows.
export const treeList = (t, rows, on, note = null) =>
  rows.reduce((list, row) => list.child(treeRow(t, row, on)), div().id("files-tree").flex().flex_col().flex_1().min_h(0).overflow_y_scrollbar().gap(1).pb(10)
    .when(Boolean(on.scroll), (el) => el.track_scroll(on.scroll)))
    .when(Boolean(note), (el) => el.child(div().flex_none().p(8).text_size(TYPE.caption).text_color(t.muted).child(note)))
    .child(div().id("files-tree-rest").flex_1().min_h(SIZE.treeRow).mx(8).rounded(RADIUS.row)
      .when(Boolean(on.pressed), (el) => el.on_mouse_move((_e, cx) => on.onOver(null, cx)))
      .when(on.target === "", (el) => el.border(1).border_color(t.input)));

// The body of the Tree section. It takes the keyboard on a click, so its keys never reach a field or the Editor, and theirs never reach it
// (ADR-0019). A right click outside the rows is the menu of the root.
export const treeArea = (t, rows, on, { empty, note }) =>
  div().id("files-tree-area").flex().flex_col().flex_1().min_h(0).track_focus(on.focus).on_key_down(on.onKey)
    .on_mouse_down("right", (e, cx) => on.onMenu({ path: "", dir: true, root: true }, e, cx))
    .on_window_mouse_up("left", (_e, cx) => on.onRelease(cx))
    .when(on.pressed, (el) => el.on_window_mouse_move(on.onMove))
    .child(empty ? stateLine(t, "Empty folder") : treeList(t, rows, on, note));

// The name field of New file and New folder (`folder`): the reason in words under it (foreground), Escape closes it. Enter is the field's
// submit event. `where` (optional) says in which folder the item will be made.
export const newFileRow = (t, dark, { input, error, where, folder = false, onCancel }) =>
  div().id(folder ? "files-newfolder-row" : "files-new-row").flex().flex_col().flex_none().gap(4).px(8).pb(8)
    .on_key_down((e, cx) => { if (e.key === "escape") onCancel?.(cx); })
    .when(Boolean(where), (el) => el.child(div().px(4).text_size(TYPE.caption).text_color(t.muted).child(where)))
    .child(field(t, dark, Input.new(input).flex_1().text_size(TYPE.ui).text_color(t.foreground)))
    .when(Boolean(error), (el) => el.child(div().px(4).text_size(TYPE.caption).text_color(t.foreground).child(error)));

// A state in words (no folder, loading, empty, error); an error has a Retry button.
export const stateView = (t, state, onRetry) =>
  state.action
    ? div().flex().flex_col().flex_1().items_center().justify_center().gap(12).px(16)
      .child(div().text_size(TYPE.ui).text_color(t.foreground).child(state.text))
      .child(Button("files-retry", t, { label: state.action, variant: "outline", size: "sm", onClick: onRetry }))
    : stateLine(t, state.text);
