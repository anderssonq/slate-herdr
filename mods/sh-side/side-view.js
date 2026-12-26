// The two views of the sidebar, option `sidebar_view` of the layout: "split" (Spaces and Agents, the default) and "unified"
// (one list, unified-list.js). Herdr has no command that sets an option, so the button writes the value where Settings > Look
// keeps it: layouts.<layout>.sidebar_view in settings.json, which Herdr reads again at once.

import { appHome, layoutOptions, readTextFile, run, shared, writeTextFile } from "herdr";

const OPTION = "sidebar_view";
const TRIES = 3;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// A layout file from before this option has no second view, so no button either.
export const hasViews = () => OPTION in layoutOptions();
export const isUnified = () => layoutOptions()[OPTION] === "unified";

// The text of settings.json with the option set; throws when the file is not what Herdr writes.
export function withView(text, layout, value) {
  const settings = text === null ? {} : JSON.parse(text);
  const layouts = settings?.layouts ?? {};
  const own = layouts?.[layout] ?? {};
  if (![settings, layouts, own].every(isRecord)) throw new Error("settings.json has another shape");
  return `${JSON.stringify({ ...settings, layouts: { ...layouts, [layout]: { ...own, [OPTION]: value } } }, null, 2)}\n`;
}

// The write lands only on the text that was read: a change made meanwhile is read again, never lost. A file this cannot
// write is left as it is, and Settings opens for the person to choose there.
export async function switchView() {
  const value = isUnified() ? "split" : "unified";
  const path = `${appHome()}/settings.json`;
  for (let i = 0; i < TRIES; i++) {
    try {
      const text = await readTextFile(path);
      await writeTextFile(path, withView(text, shared("layout"), value), text);
      return;
    } catch {}
  }
  run("app.settings", { section: "look" });
}
