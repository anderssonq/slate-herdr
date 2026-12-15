// Glass sync (plan 2.7, ADR-0004). Pure: the caller passes read and write. Never touches layout state.
export const GLASS_IDS = ["sidebar", "work", "side-panel", "rail"];

export function sheetOf(t, dark) {
  return `${t.canvas.slice(0, 7)}${dark ? "bd" : "d6"}`;
}

// R6: the 1 px root border is a glass field. Dark: foreground at 10 %; light: #121212 at 12 %.
export function borderOf(t, dark) {
  const a = Math.round((dark ? 0.1 : 0.12) * 255).toString(16).padStart(2, "0");
  return `${t.foreground.slice(0, 7)}${a}`;
}

const walk = (node, fn) => {
  if (!node || typeof node !== "object") return;
  fn(node);
  for (const child of node.children ?? []) walk(child, fn);
};

// Copy of the tree with the sheet color on the four ids; `border` (optional) rewrites root.border.color.
export function withSheet(tree, color, border) {
  const copy = JSON.parse(JSON.stringify(tree));
  walk(copy, (n) => {
    if (GLASS_IDS.includes(n.id)) n.background = color;
  });
  if (border && copy?.border && typeof copy.border === "object") copy.border.color = border;
  return copy;
}

export async function syncSheet({ path, color, border, read, write }) {
  try {
    const text = await read(path);
    const tree = JSON.parse(text);
    const ids = new Set();
    walk(tree, (n) => ids.add(n.id));
    if (!ids.has("rail") || !ids.has("side-panel")) return false;
    const next = withSheet(tree, color, border);
    if (JSON.stringify(next) === JSON.stringify(tree)) return false;
    await write(path, JSON.stringify(next, null, 2), text);
    return true;
  } catch {
    return false;
  }
}
