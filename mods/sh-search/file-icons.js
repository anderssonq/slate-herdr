// Portions derived from herdr-powertools (Stefano Ginella), commit 2ea33a149f09506cf113e819321f73fb19b4bb74, Apache-2.0; modified (see NOTICE).
// Which Material icon a file or a folder gets, as VS Code picks it: the whole name first, then each extension from the longest, then the default.
// Pure: it imports only icon-map.js. Tables are read with own properties only, so a file named `constructor` gets the default icon.

import { FILE, FOLDER, NAMES, EXTS, FOLDERS, LIGHT, OPEN } from "./icon-map.js";

export const ICON_PX = 16;
export const ICON_DIR = "mods/sh-files/icons";
export const IGNORED_OPACITY = 0.45;

const own = (table, key) => (typeof key === "string" && Object.hasOwn(table, key) ? table[key] : null);

// `parent`: the name of the folder it is in, for the few entries that name one (".github/workflows").
function find(table, light, name, parent) {
  for (const t of light ? [light, table] : [table]) {
    const hit = (typeof parent === "string" && parent ? own(t, `${parent.toLowerCase()}/${name}`) : null) ?? own(t, name);
    if (hit) return hit;
  }
  return null;
}

export function fileIconName(name, parent, dark) {
  if (typeof name !== "string") return FILE;
  const n = name.toLowerCase();
  const light = dark ? null : LIGHT;
  const named = find(NAMES, light?.names, n, parent);
  if (named) return named;
  for (let dot = n.indexOf("."); dot !== -1; dot = n.indexOf(".", dot + 1)) {
    const ext = find(EXTS, light?.exts, n.slice(dot + 1));
    if (ext) return ext;
  }
  return FILE;
}

export function folderIconName(name, parent, open, dark) {
  const n = typeof name === "string" ? name.toLowerCase() : "";
  const closed = find(FOLDERS, dark ? null : LIGHT.folders, n, parent) ?? FOLDER;
  return open ? (own(OPEN, closed) ?? `${closed}-open`) : closed;
}

export function iconFor({ name, parent, dir, open, dark }) {
  return `${ICON_DIR}/${dir ? folderIconName(name, parent, open, dark) : fileIconName(name, parent, dark)}.svg`;
}

export function allIconNames() {
  const all = new Set([FILE, FOLDER]);
  const closed = new Set([FOLDER]);
  for (const t of [NAMES, EXTS, FOLDERS, ...Object.values(LIGHT)]) for (const v of Object.values(t)) all.add(v);
  for (const t of [FOLDERS, LIGHT.folders]) for (const v of Object.values(t)) closed.add(v);
  for (const v of closed) all.add(own(OPEN, v) ?? `${v}-open`);
  for (const v of Object.values(OPEN)) all.add(v);
  return [...all].sort();
}

export function iconsOn(modules) {
  return Array.isArray(modules) && modules.includes("files");
}
