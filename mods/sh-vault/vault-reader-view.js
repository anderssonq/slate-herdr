// The reader of the Vault: the title, the Properties block (the frontmatter, collapsible) and the body drawn by Herdr's TextView
// (Markdown with selection; its link color is Herdr's), or the editor. The conflict banner and the edit bar. Pure functions of
// a plain model and callbacks `on`. The unsaved question is not here: it is drawn at card level (vault-card-view.js).
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Editor, TextView } from "gpui-base";
import { RADIUS, TYPE, cardFill } from "./tokens.js";
import { Button, stateLine } from "./ui.js";

const TITLE = 22;
const ICONS = "mods/sh-vault";

// The frontmatter as one row per key: key muted 11, value 13. The header folds the rows.
function properties(t, doc, open, on) {
  return v_flex().id("vault-properties").flex_none().gap(2).px(10).py(4).rounded(RADIUS.row).border(1).border_color(t.border)
    .child(h_flex().id("vault-props-toggle").h(24).gap(6).items_center().cursor_pointer().on_click((_e, cx) => on.props(cx))
      .child(svg(`${ICONS}/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted))
      .child(div().text_size(TYPE.overline).text_color(t.muted).child("PROPERTIES")))
    .when(open, (el) => el.children(doc.properties.map((p) => h_flex().gap(8).items_start()
      .child(div().w(84).flex_none().truncate().text_size(TYPE.caption).text_color(t.muted).child(p.key))
      .child(div().flex_1().min_w(0).text_size(TYPE.ui).text_color(t.foreground).child(p.value)))));
}

// The outside-change banner: Reload or Overwrite. Drawn at card level (R37), like the edit bar and the notice.
export function conflictView(t, dark, text, on) {
  return v_flex().flex_none().mx(12).mb(6).px(10).py(8).gap(6).rounded(RADIUS.row).border(1).border_color(t.border).bg(cardFill(t, dark))
    .child(div().text_size(TYPE.overline).text_color(t.foreground).child(text))
    .child(h_flex().gap(6)
      .child(Button("vault-reload", t, { label: "Reload", variant: "primary", size: "sm", onClick: on.reload }))
      .child(Button("vault-overwrite", t, { label: "Overwrite", variant: "outline", size: "sm", onClick: on.overwrite })));
}

export function editBar(t, m, on) {
  return h_flex().h(34).flex_none().px(12).gap(6).items_center()
    .child(Button("vault-save", t, { label: "Save", variant: "primary", size: "sm", disabled: m.dirty ? undefined : "Nothing to save", onClick: on.save }))
    .child(Button("vault-done", t, { label: "Done", variant: "outline", size: "sm", onClick: on.edit }))
    .child(div().flex_1())
    .when(m.dirty, (el) => el.child(div().text_size(TYPE.caption).text_color(t.muted).child("Unsaved changes")));
}

// m: { note, doc (readerDoc), editing, editor, propsOpen, place (of this note, vault-scroll.js, or null) }
export function readerView(t, dark, m, on) {
  if (!m.note) return div().flex_1().min_h(0).flex().child(stateLine(t, "Open a note from the tree"));
  const body = m.editing
    ? div().id("vault-edit").flex_1().min_h(0).px(6).child(Editor.new(m.editor).size_full())
    : v_flex().id("vault-read").flex_1().min_h(0).gap(10).px(16).pt(12).pb(8).overflow_y_scrollbar().bg(cardFill(t, dark))
      .when(Boolean(m.place), (el) => el.track_scroll(m.place.handle))
      .child(div().text_size(TITLE).text_color(t.foreground).child(m.doc.title))
      .when(m.doc.properties.length > 0, (el) => el.child(properties(t, m.doc, m.propsOpen, on)))
      .child(div().flex_none().min_h(m.place && m.doc.markdown.trim() ? m.place.height : 0)
        .child(div().id("vault-md-size").on_size_change((size, cx) => on.textHeight(m.place, size.height, cx))
          .child(TextView.markdown(`vault-md-${m.note}`, m.doc.markdown).selectable(true).on_link_click((url, cx) => on.link(url, cx)))))
      .when(m.doc.cut, (el) => el.child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child("Showing the first 1 MB of this note.")));
  return v_flex().flex_1().min_h(0).child(body);
}

export const noticeView = (t, text) => div().flex_none().px(16).pb(6).text_size(TYPE.caption).text_color(t.foreground).child(text);
