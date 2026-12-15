// The Find area of the Search card (SIDEBAR-SPEC 11.8, the #modules Search scenes): the Find field, the toggle row (Match case, Whole word,
// Regex, Replace), the Replace field with its buttons while it is open, and the scope row ("In" + Files, Vault, Commits). It acts on the whole body and never collapses. Every button is the shared Button.
// Pure functions of a plain model plus callbacks; main.js owns the state.
import { div } from "gpui-kit";
import { Input } from "gpui-base";
import { RADIUS, TYPE, cardFill } from "./tokens.js";
import { Button } from "./ui.js";

// The field box keeps the 28 px of the #modules scene: lib field() is 40 px high, too tall for this one-line query.
// The field box: 28 px high at least, a 1 px input outline, the editor font (the query is code).
const fieldBox = (t, dark, state, font) => {
  const input = Input.new(state).flex_1().min_w(0).text_size(TYPE.ui).text_color(t.foreground);
  return div().flex().items_center().min_h(28).px(10).rounded(RADIUS.field).border(1).border_color(t.input).bg(cardFill(t, dark))
    .child(font ? input.font_family(font) : input);
};

// m = { field: InputState, font, toggles: [{ id, label, pressed }], scopes: [{ id, label, pressed, disabled }], folder: "" or the relative folder,
//   replace: null (closed) or { field: InputState, reason: why the review cannot open | null } }
// on = { toggle(id, cx), scope(id, cx), clearFolder(cx), replace(cx), review(cx), undo(cx) }.
export function findArea(t, dark, m, on) {
  const toggles = m.toggles.map((b) => Button(`toggle-${b.id}`, t, {
    label: b.label, variant: "outline", size: "sm", pressed: b.pressed, onClick: (_e, cx) => on.toggle(b.id, cx),
  }));
  toggles.push(Button("replace-toggle", t, {
    label: "Replace", variant: "outline", size: "sm", pressed: Boolean(m.replace), tip: m.replace ? "Close the Replace field" : "Replace in files", onClick: (_e, cx) => on.replace(cx),
  }));
  const replace = m.replace ? [
    div().flex_none().px(16).pt(8).child(fieldBox(t, dark, m.replace.field, m.font)),
    div().id("search-replace").flex().flex_wrap().flex_none().items_center().gap(6).px(16).pt(8)
      .child(Button("replace-review", t, { label: "Review…", variant: "secondary", size: "sm", disabled: m.replace.reason, tip: "See every change before it is written", onClick: (_e, cx) => on.review(cx) }))
      .child(Button("replace-undo-last", t, { label: "Undo last replace…", variant: "ghost", size: "sm", tip: "Put the files of the last replace back", onClick: (_e, cx) => on.undo(cx) })),
  ] : [];
  const scopes = m.scopes.map((p) => Button(`scope-${p.id}`, t, {
    label: p.label, variant: "outline", size: "sm", pressed: p.pressed, disabled: p.disabled ?? false, onClick: (_e, cx) => on.scope(p.id, cx),
  }));
  const scopeRow = div().id("search-scopes").flex().flex_wrap().flex_none().items_center().gap(6).px(16).pt(8).pb(m.folder ? 8 : 14)
    .child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child("In"))
    .children(scopes);
  // The folder filter (Find in folder): its name and a button that searches the whole folder again.
  const filter = m.folder ? div().id("search-folder").flex().flex_none().items_center().gap(6).px(16).pb(14)
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.caption).text_color(t.muted).child(`In ${m.folder}`))
    .child(Button("search-folder-clear", t, { label: "Clear", variant: "ghost", size: "sm", tip: "Search the whole folder", onClick: (_e, cx) => on.clearFolder(cx) })) : null;
  return div().id("search-find").flex().flex_col().flex_none().w_full()
    .child(div().flex_none().px(16).child(fieldBox(t, dark, m.field, m.font)))
    .children(replace)
    .child(div().id("search-toggles").flex().flex_wrap().flex_none().items_center().gap(6).px(16).pt(12).children(toggles))
    .child(scopeRow)
    .children(filter ? [filter] : []);
}
