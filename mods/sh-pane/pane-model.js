// The pane header as data: its name and folder, the buttons it offers and when it may read. Pure.
import { badgeText } from "./subagents.js";

// A program that sets no title leaves the terminal's address ("t16"): that isn't a name.
export function nameOf(p) {
  const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
  return p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "terminal";
}

export function folderLabel({ cwd, branch }, home) {
  const folder = !cwd ? "" : cwd === home ? "~" : cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
  return branch ? `${folder} · ${branch}` : folder;
}

// Every pane has its own header, so only a pane that is on screen reads (not behind another tab or a zoomed pane), and only on this Mac.
export function readable(pane, spaces) {
  const space = spaces.find((s) => s.active);
  return Boolean(pane && space && !space.machine && space.tabs.some((tab) => tab.active && tab.id === pane.tab && (!tab.zoomed || pane.zoomed)));
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The buttons at the right, each one only while there is something to see. `wide` = there is room for the words.
export function chipsOf({ subagents, changes, wide }) {
  return [
    { module: "subagents", n: subagents, words: count(subagents, "subagent", "subagents"), tip: `${count(subagents, "subagent", "subagents")} working. Show Subagents` },
    { module: "changes", n: changes, words: count(changes, "change", "changes"), tip: `${count(changes, "changed file", "changed files")}. Show Changes` },
  ].filter((c) => c.n > 0).map(({ module, n, words, tip }) => ({ module, text: wide ? words : badgeText(n), tip }));
}
