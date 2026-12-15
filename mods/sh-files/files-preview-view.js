// Files module, the preview under the tree (plan 3.3, AC-B2-FILES-2, 4, 5). Pure functions of the preview model plus callbacks.
// The lines are drawn by Herdr's Editor; the file name and "Preview" / "Edited" are the title of the preview section.
import { div } from "gpui-kit";
import { Editor } from "gpui-base";
import { TYPE } from "./tokens.js";
import { Button, footer, inset, stateLine } from "./ui.js";

const icon = (name) => `mods/sh-files/${name}.svg`;

// The buttons at the right of the preview section header: Edit (a pressed toggle, disabled with the reason in words), Save
// while editing, Copy path and Send to agent. A disabled button has 70 % opacity and the reason in its tooltip.
export function previewButtons(t, { onCopy, onSend, sendReason, onEdit, editing, editReason, onSave, edited }) {
  const list = [Button("files-edit", t, { label: "Edit", variant: "outline", size: "sm", pressed: Boolean(editing), tip: "Edit", disabled: editReason || null, onClick: onEdit })];
  if (editing) list.push(Button("files-save", t, { label: "Save", variant: "primary", size: "sm", tip: "Save", disabled: edited ? null : "No changes to save", onClick: onSave }));
  list.push(Button("files-copy-path", t, { icon: icon("copy"), variant: "ghost", size: "md", tip: "Copy path", onClick: onCopy }));
  list.push(Button("files-send", t, { icon: icon("send"), variant: "ghost", size: "md", tip: "Send to agent", disabled: sendReason || null, onClick: onSend }));
  return list;
}

// "Preview" while reading, "Edited" while there are unsaved edits (in words).
export const previewCaption = (t, edited) => div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(edited ? "Edited" : "Preview");

// The inset box that takes the remaining height. A text file is Herdr's Editor inside a wrapper that takes the right click (the
// Editor itself never reports it); binary, too large and empty files are one message.
export function previewBody(t, dark, model, { state, onMenu } = {}) {
  if (model.kind !== "text" || !state) return inset(t, dark, stateLine(t, model.message)).flex().flex_col().flex_1().min_h(0);
  return inset(t, dark, Editor.new(state).size_full()).id("files-preview").flex().flex_col().flex_1().min_h(0).overflow_hidden()
    .on_mouse_down("right", (e, cx) => onMenu?.(e, cx));
}

// 32 px: type and size at the left, the legend at the right.
export const previewFooter = (t, model) =>
  footer(t, div().flex_1().min_w(0).truncate().child(model.footer), div().flex_none().child(model.legend));
