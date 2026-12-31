// Changes over a folder with several repos (lib/repos.js): which one is the active one, and the header of each group. The module works on
// the active repo as on the only one, so its diff, its message and its writes never mix two repos.
import { div, svg } from "gpui-kit";
import { RADIUS, SIZE, TYPE } from "./tokens.js";
import { MAX_ROWS } from "./changes.js";
import { branchLabel, headerText, readError } from "./changes-model.js";
import { folderOf } from "./git-model.js";

const NAME_MAX = 24;
export const shortName = (path) => { const name = folderOf(path); return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name; };

const countOf = ({ read }) => (read.state === "ready" ? read.count : 0);
export const totalOf = (repos) => repos.reduce((sum, repo) => sum + countOf(repo), 0);

// repos: [{ path, read }]. The first list has the ones with changes first; later ones keep their places, so nothing moves under the pointer.
export function arranged(repos, before) {
  const known = repos.filter(({ read }) => read.state !== "norepo");
  const place = ({ path }) => { const at = before?.findIndex((repo) => repo.path === path) ?? -1; return at < 0 ? Infinity : at; };
  return known.sort((a, b) => (before ? (place(a) === place(b) ? 0 : place(a) - place(b)) : Number(countOf(b) > 0) - Number(countOf(a) > 0)));
}

// The active repo stays while it has changes, or while the person is at work in it (`held`: a text in the message field, a card); else the first one with changes, then the first that git could read.
export function activeOf(repos, path, held = false) {
  const now = repos.find((repo) => repo.path === path);
  if (now && (countOf(now) > 0 || (held && now.read.state === "ready"))) return now;
  return repos.find((repo) => countOf(repo) > 0) ?? (now?.read.state === "ready" ? now : null) ?? repos.find(({ read }) => read.state === "ready") ?? repos[0] ?? null;
}

// `folds`: path -> what the person chose. A repo with no changes starts folded.
export const isOpen = (repo, folds) => folds.get(repo.path) ?? countOf(repo) > 0;

// How many children of the list are drawn before the rows of `path`, its own header too: the place a key scrolls to.
export function childrenBefore(repos, folds, path) {
  let n = 0;
  for (const repo of repos) {
    n++;
    if (repo.path === path) return n;
    if (repo.read.state !== "ready" || !isOpen(repo, folds)) continue;
    const { staged, notStaged } = repo.read;
    n += 2 + Math.min(staged.length, MAX_ROWS) + Math.min(notStaged.length, MAX_ROWS) + (Math.max(staged.length, notStaged.length) > MAX_ROWS ? 1 : 0);
  }
  return n;
}

const statusText = ({ read }) => (read.state !== "ready" ? readError(read) : read.count === 0 ? "No changes" : headerText(read.count, null));

export function repoHead(t, repo, open, toggle) {
  const branch = repo.read.state === "ready" ? branchLabel(repo.read.branch) : null;
  return div().id(`repo-${repo.path}`).flex().items_center().h(SIZE.changeRow).flex_none().mx(8).px(8).gap(6).rounded(RADIUS.row).cursor_pointer()
    .hover((s) => s.bg(t.hover)).tooltip(repo.path).on_click((_e, cx) => toggle(cx))
    .child(svg(`mods/sh-changes/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted))
    .child(div().min_w(0).truncate().text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(folderOf(repo.path)))
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.caption).text_color(t.muted).child(branch ?? ""))
    .child(div().flex_none().max_w(160).truncate().text_size(TYPE.caption).text_color(t.muted).child(statusText(repo)));
}
