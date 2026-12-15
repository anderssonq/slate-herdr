// The detail card of the selected commit, stash or comparison, under the history in the same view: title, "hash · author · age ·
// N files", the rest of the message, the file rows with their mark and +N −N, the unified diff of the open file inside the card (no
// navigation, Q3), and the three key hints, which are also buttons. Pure functions of a plain model `m` and callbacks `on`;
// main.js owns the state.
// Rows come from the view model: colors are theme names, the change shows in a fill and a colored sign (AC-B4-DIFF-1).
import { div, image } from "gpui-kit";
import { RADIUS, TYPE } from "./tokens.js";
import { Button, inset } from "./ui.js";
import { ROW_H } from "./diff.js";
import { iconFor, ICON_PX } from "./file-icons.js";

const MONO = "Menlo";
const FILE_H = 24;
const SIGN_COL = 10;
const DISABLED = 0.7;

// A theme with no diff keys: no fill, the sign in foreground (AC-B4-THEME-1).
const looks = (t) => ({
  add: { mark: "+", fill: t.diff_add_bg, sign: t.diff_add },
  del: { mark: "−", fill: t.diff_del_bg, sign: t.diff_del },
  context: { mark: " ", fill: null, sign: null },
});

const mono =(el) => el.font_family(MONO).text_size(TYPE.codeSmall).flex_none();

// One row of the open file's diff. A row with no style is a notice (binary file, error, "Loading…").
function diffLine(t, row) {
  if (row.type === "notice") return div().py(4).px(4).text_size(TYPE.caption).text_color(t.muted).child(row.text);
  if (row.type === "hunk") return div().h(ROW_H).mt(6).flex().items_center().px(4).truncate().text_color(t.muted).child(row.title);
  if (row.type === "note") return div().h(ROW_H).flex().items_center().px(4).truncate().text_color(t.muted).child(row.text);
  // The same colors as Changes (AC-B4-DIFF-1): the fill and the sign carry the change; the code text stays foreground.
  const look = looks(t)[row.kind] ?? looks(t).context;
  return div().flex().items_center().h(ROW_H).flex_none().gap(4).pr(4).text_color(t.foreground)
    .when(Boolean(look.fill), (el) => el.bg(look.fill))
    .child(div().w(SIGN_COL).flex_none().flex().justify_center().text_color(look.sign ?? t.foreground).child(look.mark))
    .child(div().flex_1().min_w(0).truncate().child(row.text));
}

const diffBlock = (t, rows) =>
  div().flex().flex_col().flex_none().mb(6).font_family(MONO).text_size(TYPE.code).children(rows.map((row) => diffLine(t, row)));

// The icon of a commit file row: its own colors, never shrunk, so a cut name leaves it and the marks whole.
function fileIcon(file, dark) {
  const parts = file.path.split("/");
  parts.pop();
  return image(iconFor({ name: file.name, parent: parts.pop() ?? null, dir: false, dark })).size(ICON_PX).flex_none();
}

function fileRow(t, dark, icons, file, chosen, on) {
  return div().id(`git-file-${file.path}`).flex().items_center().h(FILE_H).flex_none().gap(10).px(4).rounded(RADIUS.row)
    .when(chosen, (el) => el.bg(t.raised)).hover((s) => s.bg(t.hover)).cursor_pointer()
    .on_click((_e, cx) => on.file(file.path, cx)).on_mouse_down("right", (e, cx) => on.fileMenu(file.path, e, cx))
    .child(mono(div()).w(12).text_color(t.muted).child(file.mark))
    .when(icons, (el) => el.child(fileIcon(file, dark)))
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(t.foreground)
      .tooltip(file.from ? `${file.from} to ${file.path}` : file.path).child(file.name))
    .child(mono(div()).text_color(t.foreground).child(file.add))
    .child(mono(div()).text_color(t.muted).child(file.del));
}

// A key hint that also works as a button. `reason` set: dimmed, no hover, no click, the reason as its tooltip.
function hint(t, id, text, reason, run) {
  const base = div().id(id).flex_none().text_size(TYPE.caption).text_color(t.muted).child(text);
  if (reason) return base.opacity(DISABLED).tooltip(reason);
  return base.hover((s) => s.text_color(t.foreground)).cursor_pointer().on_click((_e, cx) => run(cx));
}

// The message after the subject, one element a line so its line breaks stay. A blank line keeps its height.
const messageBlock = (t, message, on) => div().flex().flex_col().px(14).pt(10).text_size(TYPE.ui).text_color(t.foreground)
  .children(message.lines.map((text) => div().min_h(18).child(text)))
  .when(message.more > 0, (el) => el.child(div().flex().pt(6).child(Button("git-message-all", t, {
    label: `Show all ${message.lines.length + message.more} lines`, variant: "outline", size: "sm", onClick: (_e, cx) => on.allMessage(cx),
  }))));

// m = { detail: detailModel(...) | null (files still loading), notice: string | null, chosen: path | null,
//       message: messageModel(...), commit: { title, meta }, compare: compareWords(...) | null (no comparison),
//       openReason, sendReason: string | null, icons: boolean }
// on = { file(path, cx), fileMenu(path, event, cx), endCompare(cx), allMessage(cx), open(cx), copy(cx), sendHash(cx) }.
export function detailView(t, dark, m, on) {
  const { detail } = m;
  const hints = detail?.hints ?? ["↵ Open diff", "⌘C Copy hash", "⌘↵ Send to agent"];
  const files = detail
    ? detail.files.flatMap((file) => [fileRow(t, dark, m.icons, file, file.path === m.chosen, on), ...(file.rows ? [diffBlock(t, file.rows)] : [])])
    : [div().py(4).px(4).text_size(TYPE.caption).text_color(t.muted).child(m.notice ?? "Loading…")];
  const body = div().id("git-detail-scroll").flex().flex_col().size_full().min_h(0).overflow_y_scrollbar()
    .child(div().flex().flex_col().gap(2).px(14).pt(14)
      .child(div().flex().items_start().gap(8)
        .child(div().flex_1().min_w(0).text_size(TYPE.title).font_weight(600).text_color(t.foreground).child(m.commit.title))
        .when(Boolean(m.compare), (el) => el.child(Button("git-compare-close", t, {
          icon: "mods/sh-git/close.svg", variant: "ghost", size: "sm", tip: "Stop comparing", onClick: (_e, cx) => on.endCompare(cx),
        }))))
      .child(div().truncate().font_family(MONO).text_size(TYPE.codeSmall).text_color(t.muted).child(detail?.meta ?? m.commit.meta))
      .children((m.compare ?? []).map((words) => div().text_size(TYPE.ui).text_color(t.foreground).child(words))))
    .when(m.message?.lines.length > 0, (el) => el.child(messageBlock(t, m.message, on)))
    .child(div().flex().flex_col().gap(2).px(10).py(10).children(files))
    .child(div().flex().flex_wrap().items_center().gap(14).px(14).pb(14)
      .child(hint(t, "git-hint-open", hints[0], m.openReason, (cx) => on.open(cx)))
      .child(hint(t, "git-hint-copy", hints[1], null, (cx) => on.copy(cx)))
      .child(hint(t, "git-hint-send", hints[2], m.sendReason, (cx) => on.sendHash(cx))));
  // The card fills its panel of the shared stack; its own scroll bar takes what does not fit.
  return inset(t, dark, body).id("git-detail").flex_1().min_h(0).mb(14).overflow_hidden();
}
