// Files module, the questions and notices drawn at card level (R37): they guard data, so they never depend on a section being open.
// Unsaved changes (Save, Discard, Cancel), the Delete confirm, the Rename prompt and the outside-change banner.
// Pure functions of plain values plus callbacks.
import { div } from "gpui-kit";
import { Input } from "gpui-base";
import { RADIUS, TYPE, cardFill } from "./tokens.js";
import { Button, field } from "./ui.js";

// One box of the card: a title, optional lines, and a row of buttons at the right.
const box = (t, dark, id, ...children) =>
  children.reduce((el, child) => el.child(child), div().id(id).flex().flex_col().flex_none().gap(8).mx(12).mb(8).p(12)
    .rounded(RADIUS.row).border(1).border_color(t.border).bg(cardFill(t, dark)));

const title = (t, text) => div().text_size(TYPE.title).font_weight(600).text_color(t.foreground).child(text);
const note = (t, text) => div().text_size(TYPE.caption).text_color(t.muted).child(text);
const reason = (t, text) => div().text_size(TYPE.caption).text_color(t.foreground).child(text);
const wait = (busy) => (busy ? "Wait until it ends" : null);
const buttons = (...list) => list.reduce((row, b) => row.child(b), div().flex().items_center().justify_end().gap(8));

// The words under the header: a refusal, a failure or the report of a batch, one line each.
export const noticeLine = (t, text) => text.split("\n").reduce((el, line) => el.child(div().child(line)),
  div().id("files-notice").flex().flex_col().flex_none().px(16).pb(8).text_size(TYPE.caption).text_color(t.foreground));

// The file changed on disk since it was opened: nothing was written. Reload reads again (the edits go), Keep my edits stays.
export const conflictCard = (t, dark, { message, onReload, onKeep }) =>
  box(t, dark, "files-conflict", reason(t, message), buttons(
    Button("files-keep", t, { label: "Keep my edits", variant: "outline", size: "sm", onClick: onKeep }),
    Button("files-reload", t, { label: "Reload", variant: "primary", size: "sm", onClick: onReload }),
  ));

// Unsaved edits and the person wants to leave: Save, Discard or Cancel.
export const askCard = (t, dark, { name, onSave, onDiscard, onCancel }) =>
  box(t, dark, "files-ask", title(t, `Save changes to ${name}?`), note(t, "Your changes are kept until you choose."), buttons(
    Button("files-ask-cancel", t, { label: "Cancel", variant: "ghost", size: "sm", onClick: onCancel }),
    Button("files-ask-discard", t, { label: "Discard", variant: "outline", size: "sm", onClick: onDiscard }),
    Button("files-ask-save", t, { label: "Save", variant: "primary", size: "sm", onClick: onSave }),
  ));

// Delete: only the Move to Trash button deletes. Several items (`many`) have an id of their own and `lines`: the names and what the folders hold.
// `busy`: its change runs, so both buttons wait.
export const confirmCard = (t, dark, { many, title: text, lines, busy, onCancel, onConfirm }) =>
  box(t, dark, many ? "files-confirm-many" : "files-confirm", title(t, text), ...lines.map((line) => reason(t, line)),
    note(t, `You can restore ${many ? "them" : "it"} from the Trash.`), buttons(
    Button("files-confirm-cancel", t, { label: "Cancel", variant: "ghost", size: "sm", disabled: wait(busy), onClick: onCancel }),
    Button("files-confirm-ok", t, { label: "Move to Trash", variant: "outline", size: "sm", disabled: wait(busy), onClick: onConfirm }),
  ));

// Rename: a name field prefilled with the current name; a refused name shows its reason and the prompt stays.
export const renameCard = (t, dark, { name, input, error, busy, onCancel, onConfirm }) =>
  box(t, dark, "files-rename", title(t, `Rename ${name}`),
    field(t, dark, Input.new(input).flex_1().text_size(TYPE.ui).text_color(t.foreground)),
    ...(error ? [reason(t, error)] : []),
    buttons(
      Button("files-rename-cancel", t, { label: "Cancel", variant: "outline", size: "sm", disabled: wait(busy), onClick: onCancel }),
      Button("files-rename-ok", t, { label: "OK", variant: "primary", size: "sm", disabled: wait(busy), onClick: onConfirm }),
    ));
