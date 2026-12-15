// What Spaces and Agents share of Archived: the header of the section, the button on a row and the two writes (archive.js).
// Nothing here closes a space or stops an agent.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shared, setShared } from "herdr";
import { ARCHIVE_KEY, readArchive, withArchived, withoutArchived } from "./archive.js";

export const loadArchive = () => readArchive(shared(ARCHIVE_KEY));
// `kind`: "spaces" | "agents".
export const archive = (kind, id) => setShared(ARCHIVE_KEY, withArchived(shared(ARCHIVE_KEY), kind, id));
export const restore = (kind, id) => setShared(ARCHIVE_KEY, withoutArchived(shared(ARCHIVE_KEY), kind, id));

export const needsMark = (t) => svg("mods/sh-side/triangle.svg").size(12).flex_none().text_color(t.foreground);

export function archivedHeader(t, { id, count, needs, open, toggle }) {
  return h_flex().id(id).mt(4).h(26).px(8).gap(7).flex_none().items_center().rounded(7).text_size(11.5).text_color(t.muted)
    .hover(s => s.bg(t.hover)).cursor_pointer().tooltip(open ? "Hide the archived ones" : "Show the archived ones")
    .on_click((_e, cx) => { toggle(); cx.notify(); })
    .child(svg("mods/workspace-chrome/archive.svg").size(13).flex_none())
    .child(div().font_medium().child("Archived"))
    .child(div().text_color(t.dim).child(String(count)))
    .child(div().flex_1())
    .when(needs, el => el.child(needsMark(t)).child(div().flex_none().text_size(10.5).font_semibold().text_color(t.foreground).child("Needs you")))
    .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).flex_none().text_color(t.dim));
}

// On a hovered row. The row selects and drags with the same press, so the button keeps it.
export function archiveButton(t, id, isArchived, action) {
  return div().id(id).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .tooltip(isArchived ? "Restore" : "Archive: hide it here, nothing closes")
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      action(cx);
      cx.notify();
    })
    .child(svg(isArchived ? "mods/sh-side/put-back.svg" : "mods/workspace-chrome/archive.svg").size(13));
}
