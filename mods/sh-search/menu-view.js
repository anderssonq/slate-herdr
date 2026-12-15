// The right-click menu popup of a module (ADR-0010). Canonical copy: lib/menu-view.js.
// Each module mod carries a byte-identical copy (`npm run lint` checks it).
// openMenu opens a frameless popup overlay of the SAME mod with the rows in props. MenuPopup draws it: a `local` row
// (a copy) acts here, every other row posts one request in shared() that the owning mod runs from its render.
// Imports gpui-kit and herdr, so Node tests do not import it without the stubs.
import { div, svg } from "gpui-kit";
import { openOverlay, closeOverlay, setShared, settings } from "herdr";
import { MENU, MENU_KEY, menuRequest, menuSize, placeAt } from "./menu.js";
import { RADIUS, SIZE, TYPE } from "./tokens.js";

// A right-click handler body: `event.position` is the pointer. `items` are the rows, `target` names what they act on,
// `texts` holds the text each `local` row copies (by row id). The click stops here, so no row below it reacts.
export function openMenu(event, cx, { mod, items, target, texts }) {
  cx.stop_propagation();
  if (!items?.length) return;
  const place = placeAt(event?.position, menuSize(items), globalThis.window?.viewport_size?.(), settings()?.zoom);
  openOverlay({ mod, kind: "popup", frame: "none", ...place, props: { menu: { mod, items, target, texts } } });
}

const row = (t, item, menu, overlay) => {
  const el = div().id(`menu-${item.id}`).flex().items_center().h(MENU.row).w_full().px(8).gap(8).rounded(RADIUS.row)
    .text_size(TYPE.ui).text_color(t.foreground)
    .child(item.checked ? svg(`mods/${menu.mod}/check.svg`).size(SIZE.icon).flex_none() : div().w(SIZE.icon).flex_none())
    .child(div().flex_1().min_w(0).truncate().child(item.label));
  if (item.disabled) {
    // A disabled row is drawn at 70 %, its reason is the tooltip, and a press does nothing (the popup stays).
    const reason = typeof item.disabled === "string" ? item.disabled : "";
    return (reason ? el.tooltip(reason) : el).opacity(0.7).on_click((_e, cx) => { cx?.stop_propagation?.(); });
  }
  return el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => {
    cx?.stop_propagation?.();
    if (item.local) {
      const text = menu.texts?.[item.id];
      if (typeof text === "string") cx.write_to_clipboard(text);
    } else {
      setShared(MENU_KEY, menuRequest({ mod: menu.mod, op: item.id, target: menu.target, now: Date.now() }));
    }
    closeOverlay(overlay);
  });
};

// `p` = the popup's props: { overlay, menu: { mod, items, target, texts } }. The root has an explicit size: a size_full
// root paints nothing on a frame "none" surface.
export const MenuPopup = {
  render(t, _dark, p, _cx) {
    const menu = p?.menu ?? { items: [] };
    const items = menu.items ?? [];
    const list = items.reduce((acc, item) => acc.child(row(t, item, menu, p?.overlay)), div().flex().flex_col().size_full());
    return div().w(MENU.width).h(menuSize(items).height).overflow_hidden().px(3).py(3).rounded(RADIUS.card)
      .border(1).border_color(t.border).bg(t.popover).child(list);
  },
};
