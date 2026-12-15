// The right-click menu of a file of the Changes lists (AC-D2-MENU-1, ADR-0010). Pure: { items, texts, target }. `disabled` is the reason
// in words or null; a `local` row is a copy the popup does itself; the rest are requests the module runs (changes-menu-ctl.js).
import { rowActions } from "./changes-model.js";

const NAMES = { files: "Files", git: "Git" };

// Why another module cannot be shown, or null.
export const missingModule = (modules, id) => (modules?.includes(id) ? null : `${NAMES[id]} is not in this layout`);

const copy = (id, label) => ({ id, label, disabled: null, local: true });
const ask = (id, label, reason) => ({ id, label, disabled: reason, local: false });

// Stage or Unstage and Discard have the reasons of the row's own Buttons. ctx = { busy, op, on }; modules = the modules of the layout.
export function rowMenu({ row, root, ctx, modules }) {
  const { pill, discard } = rowActions(row, ctx);
  return {
    items: [
      ask(pill.action, pill.label, pill.reason), ask("open-files", "Open in Files", missingModule(modules, "files")),
      ask("history", "History of this file", missingModule(modules, "git")), copy("copy-path", "Copy path"), copy("copy-relative", "Copy relative path"),
      ask("discard", "Discard changes…", discard.reason),
    ],
    texts: { "copy-path": `${root}/${row.path}`, "copy-relative": row.path },
    target: { path: row.path, section: row.section },
  };
}
