// Portions derived from herdr-powertools (Stefano Ginella), commit 2ea33a149f09506cf113e819321f73fb19b4bb74, Apache-2.0; modified (see NOTICE).
// What the Refs section of Git lists (groups, their rows, what a filter leaves and how many are held back), and the two reads of
// Wave D4a: the stash list and the whole message of a commit. Canonical copy: lib/git-refs.js; mods/sh-git carries a byte copy.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it.
import { QUIET } from "./changes.js";
import { CURRENT, switchTargets } from "./git-actions.js";

const HASH = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
// A full hash, so nothing that looks like a flag, a name or a path.
export const isHash = (value) => typeof value === "string" && HASH.test(value);
// Rows of a group before "Show all": of the tags only the newest matter day to day.
const TAGS = 5;
const MOST = 100;

// -z: every field ends with NUL, the only character a message cannot hold.
export const stashListArgs = (root) => [...QUIET, "-C", root, "stash", "list", "-z", "--format=%H%x00%P%x00%ct%x00%gs"];

// The stashes, newest first. The place in the list is the N of stash@{N}; a damaged or cut record is left out.
export function parseStashList(out) {
  const parts = typeof out === "string" ? out.split("\0") : [], list = [];
  for (let i = 0; i + 4 < parts.length; i += 4) {
    const [hash, parents, at, message] = parts.slice(i, i + 4), base = parents.split(" ")[0];
    if (isHash(hash) && isHash(base) && /^\d+$/.test(at)) list.push({ ref: `stash@{${i / 4}}`, hash, at: Number(at) * 1000, message, base });
  }
  return list;
}

// null for anything but a full hash, so nothing that looks like a flag or a path reaches git.
export const messageArgs = (root, hash) => (isHash(hash)
  ? [...QUIET, "-C", root, "log", "-1", "--no-color", "--format=%s%x00%b", hash, "--"] : null);

export function parseMessage(out) {
  const [subject, ...body] = typeof out === "string" ? out.split("\0") : [""];
  return { subject: subject.trimEnd(), body: body.join("\0").trimEnd() };
}

const byDate = (a, b) => (b.at ?? -1) - (a.at ?? -1) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const rowOf = (ref, note = "") => ({ key: ref.full, kind: ref.kind, name: ref.name, sha: ref.sha, full: ref.full, current: note === CURRENT, at: ref.at ?? null, note });

// The remote branches by remote, in the order of `git remote`. A remote's name can have a slash: the longest one that fits wins.
// `note`: why a branch cannot be picked; one with a local branch of its name is not a target of a switch.
function remoteGroups(snap, targets) {
  const remotes = snap?.remotes ?? [], groups = new Map(remotes.map((name) => [name, []]));
  const reasons = new Map(targets.map((b) => [b.full, b.reason ?? ""]));
  for (const ref of (snap?.refs ?? []).filter((r) => r.kind === "remote")) {
    const owner = remotes.filter((r) => ref.name.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0] ?? ref.name.split("/")[0];
    if (!groups.has(owner)) groups.set(owner, []);
    groups.get(owner).push(rowOf(ref, reasons.get(ref.full) ?? `Use the local branch ${ref.name.slice(owner.length + 1)}`));
  }
  return groups;
}

// The groups to draw: Branches (the current one first, then the newest), Stashes, one for each remote, Tags.
// A group with no row is left out. A filter (every word, in any case) opens every group it finds something in.
export function refSections({ snap, stashes } = {}, { query, folded, all } = {}) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean), out = [];
  const add = (id, kind, label, rows) => {
    const found = rows.filter((r) => words.every((w) => r.name.toLowerCase().includes(w)));
    if (!found.length) return;
    const open = words.length > 0 || !(folded?.[id] ?? kind === "remote");
    const most = all?.[id] ? found.length : kind === "tags" ? TAGS : MOST;
    const shown = open ? found.slice(0, most) : [];
    out.push({ id, kind, label, count: found.length, open, rows: shown, more: open ? found.length - shown.length : 0 });
  };
  const targets = switchTargets(snap);
  add("branches", "branches", "Branches", targets.local.map((b) => rowOf(b, b.reason ?? "")));
  add("stashes", "stashes", "Stashes", (stashes ?? []).map((s) => rowOf({ full: s.ref, kind: "stash", name: s.message, sha: s.hash, at: s.at })));
  for (const [name, rows] of remoteGroups(snap, targets.remote)) add(`remote:${name}`, "remote", name, rows.sort(byDate));
  add("tags", "tags", "Tags", (snap?.refs ?? []).filter((r) => r.kind === "tag").map((r) => rowOf(r)).sort(byDate));
  return out;
}
