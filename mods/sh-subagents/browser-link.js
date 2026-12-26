// A web link pressed anywhere in the layout: asks where to open it. The menu is a part of the Browser module. Canonical copy: lib/browser-link.js.
import { layout, openOverlay } from "herdr";
import { panelState } from "./panel.js";

// The question at the pointer. False when there is nothing to ask: no web address, or a layout with no Browser.
export function askLink(url) {
  if (!/^https?:\/\/[^\s/]/i.test(url) || !panelState(layout()).modules.includes("browser")) return false;
  openOverlay({ mod: "sh-browser", kind: "popup", props: { part: "ask", url }, width: 300, height: 178 });
  return true;
}
