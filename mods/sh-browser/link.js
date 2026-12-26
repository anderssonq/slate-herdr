// A Cmd-click on a web link in a terminal: ask where to open it.
import { askLink } from "./browser-link.js";

export function handleLink(click) {
  return click.link.kind === "url" && askLink(click.link.url) ? "handled" : "pass";
}
