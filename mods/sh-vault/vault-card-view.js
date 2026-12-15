// The Vault card outside the sections: the Note header actions, the name prompt of New note, New folder and Rename, the Delete
// confirm card, the unsaved question, a one-line report and the module states. Pure functions of a plain model and callbacks
// `on`; main.js owns the state. Every button is the shared Button.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { RADIUS, TYPE, cardFill } from "./tokens.js";
import { Button, field } from "./ui.js";

const ICONS = "mods/sh-vault";

// The Views button of the module header (AC-B5-VLT-1): it opens the Views menu, so it stays whatever the sections show.
export const viewsButton = (t, on) => Button("vault-views", t, { icon: `${ICONS}/views.svg`, variant: "ghost", size: "md", tip: "Views", onClick: on.views });

// The actions of the Note section header (AC-B3-VLT-4): New note, Edit and Send to agent, ghost icon-only md. Edit is
// pressed (the toggle look) while a note is being edited; Send says why it is off.
export const noteButtons = (t, m, on) => [
  Button("vault-new", t, { icon: `${ICONS}/plus.svg`, variant: "ghost", size: "md", tip: "New note", onClick: on.newNote }),
  Button("vault-edit", t, {
    icon: `${ICONS}/edit.svg`, variant: "ghost", size: "md", pressed: m.editing || undefined,
    tip: m.editing ? "Back to reading" : "Edit note", disabled: m.canEdit ? undefined : "Open a note to edit it", onClick: on.edit,
  }),
  Button("vault-send", t, {
    icon: `${ICONS}/send.svg`, variant: "ghost", size: "md", tip: "Send to agent", disabled: m.sendOff, onClick: on.sendToAgent,
  }),
];

// A box of the card level (R37): it is drawn whatever the sections show.
const box = (t, dark) => v_flex().flex_none().mx(12).mb(8).px(10).py(8).gap(6).rounded(RADIUS.row).border(1).border_color(t.border).bg(cardFill(t, dark));

// The name prompt of New note, New folder and Rename: what is asked, the folder, one field, OK and Cancel, and the reason in
// words when the name is refused. m: { title, where, nameInput, nameError }.
export function namePrompt(t, dark, m, on) {
  return box(t, dark).id("vault-name-prompt")
    .child(h_flex().gap(8).items_center()
      .child(div().text_size(TYPE.overline).text_color(t.foreground).child(m.title))
      .when(Boolean(m.where), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(TYPE.caption).text_color(t.muted).child(m.where))))
    .child(field(t, dark, Input.new(m.nameInput).flex_1().text_size(TYPE.ui).text_color(t.foreground)))
    .child(h_flex().gap(6).items_center()
      .child(Button("name-ok", t, { label: "OK", variant: "primary", size: "sm", onClick: on.nameOk }))
      .child(Button("name-cancel", t, { label: "Cancel", variant: "outline", size: "sm", onClick: on.nameCancel })))
    .when(Boolean(m.nameError), (el) => el.child(div().text_size(TYPE.caption).text_color(t.foreground).child(m.nameError)));
}

// The Delete confirm card (deleteCard of vault-model.js): only a press on Move to Trash deletes.
export function deleteView(t, dark, card, on) {
  return box(t, dark).id("vault-delete-card")
    .child(div().text_size(TYPE.overline).text_color(t.foreground).child(card.title))
    .child(div().text_size(TYPE.caption).text_color(t.muted).child(card.detail))
    .child(h_flex().gap(6).items_center()
      .child(Button("delete-confirm", t, { label: card.confirm, variant: "primary", size: "sm", onClick: on.deleteConfirm }))
      .child(Button("delete-cancel", t, { label: card.cancel, variant: "outline", size: "sm", onClick: on.deleteCancel })));
}

// The unsaved question (Save, Discard, Cancel) before an action that would drop edits.
export function askView(t, dark, on) {
  return box(t, dark).id("vault-ask")
    .child(div().text_size(TYPE.overline).text_color(t.foreground).child("Unsaved changes."))
    .child(h_flex().gap(6)
      .child(Button("vault-ask-save", t, { label: "Save", variant: "primary", size: "sm", onClick: on.save }))
      .child(Button("vault-ask-discard", t, { label: "Discard", variant: "secondary", size: "sm", onClick: on.discard }))
      .child(Button("vault-ask-cancel", t, { label: "Cancel", variant: "outline", size: "sm", onClick: on.cancel })));
}

// One line of words about what just happened (a refusal, a failed Trash, "Links to this note were not updated.").
export const flashView = (t, text, on) => h_flex().id("vault-flash").flex_none().px(12).pb(6).gap(8).items_center()
  .child(div().flex_1().min_w(0).text_size(TYPE.caption).text_color(t.foreground).child(text))
  .child(Button("flash-close", t, { icon: `${ICONS}/close.svg`, variant: "ghost", size: "sm", tip: "Dismiss", onClick: on.flashClose }));

// A state in words, with its one action as a button (Choose folder, Retry).
export function stateView(t, state, on) {
  return v_flex().flex_1().items_center().justify_center().gap(12).px(16)
    .child(div().text_size(TYPE.ui).text_color(t.muted).text_center().child(state.text))
    .when(Boolean(state.action), (el) => el.child(Button("vault-state-action", t, {
      label: state.action, variant: "primary", size: "md", onClick: (_e, cx) => on.stateAction(state.kind, cx),
    })));
}
