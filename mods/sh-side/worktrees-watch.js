// The worktrees of the focused repo (adapted from Herdsidian, ADR-0020): which there are, how many files each has changed and which ones
// changed since they were last shown. It only reads git. The list goes to shared(WORKTREES_KEY) for the bar of the modules; the pick in
// shared(PIN_KEY) is the person's: here it only ends, when its worktree is gone, or learns the new roots of its repo.
// In a folder that is no repo it looks for the repos one level down instead: shared(REPOS_KEY).
// Spec: .spec/worktrees-spec.md.
import { checking, exec, focused, notify, readTextFile, setShared, shared, spaces, window } from "herdr";
import { statusArgs, diffArgs, parseStatus, parseNumstat, sumStats, firstLine, readCollapsing, QUIET } from "./changes.js";
import { dirsArgs, parseDirs } from "./git-log.js";
import { folderOf } from "./git-model.js";
import { BASES, baseOf, countArgs, defaultBranchArgs, parseCount, parseDefaultBranch } from "./git-compare.js";
import { MAX_REPOS, REPOS_KEY, REPOS_STARTED, findArgs, foundRepos, mainOf, ownRepos } from "./repos.js";
import { PIN_KEY, STARTED, WORKTREES_KEY, deepest, placeOf, readPin, under } from "./worktrees.js";

const TICK_MS = 500;
const EVERY_MS = 15000;
const RETRY_MS = 3000;
const MAX_TREES = 12;

const listArgs = (cwd) => [...QUIET, "-C", cwd, "worktree", "list", "--porcelain", "-z"];

// Records end with an empty field; each field is "key" or "key value". The first record is the main checkout (or the bare repo).
function parseWorktrees(stdout) {
  const out = [];
  let tree = null;
  for (const field of stdout.split("\0")) {
    if (!field) { tree = null; continue; }
    const cut = field.indexOf(" "), key = cut < 0 ? field : field.slice(0, cut), value = cut < 0 ? "" : field.slice(cut + 1);
    if (key === "worktree") out.push(tree = { path: value, head: null, branch: null, bare: false, prunable: false, locked: false });
    else if (!tree) continue;
    else if (key === "HEAD") tree.head = value;
    else if (key === "branch") tree.branch = value.replace(/^refs\/heads\//, "");
    else if (["bare", "prunable", "locked"].includes(key)) tree[key] = true;
  }
  return out;
}


async function gitRead(args) {
  const r = await exec("git", args, {});
  if (r.code !== 0) throw new Error(firstLine(r.stderr) || `git exited with ${r.code}`);
  return r.stdout;
}
const dirsIn = (path) => gitRead(dirsArgs(path)).then(parseDirs, () => null);
// The text of <root>/.git (a linked worktree and the container of a bare repo have that file), null: none, undefined: no answer.
const gitFile = (root) => readTextFile(`${root}/.git`).catch(() => undefined);

// `git diff` writes the index of stat-dirty files, also with no optional locks: an agent's commit there could find it locked.
const pollDiffArgs = (root, head) => ["-c", "diff.autoRefreshIndex=false", ...diffArgs(root, head)];

// A short fingerprint of a long text: its length and two cheap 32-bit hashes, so `print` stays small for a huge status.
function fingerprint(text) {
  let h1 = 0x9e3779b9, h2 = 0x85ebca6b;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return `${text.length}.${(h1 >>> 0).toString(16)}.${(h2 >>> 0).toString(16)}`;
}

// The state of one worktree: the counts and `print`, which differs when HEAD, the branch, the files or the counts do. The status header
// is left out: a fetch moves its ahead and behind. null: the folder lost its .git and answers for the repo around it.
async function readTree({ path, head }, sticky) {
  if ((await dirsIn(path))?.root !== path) return null;
  const { read: got, sticky: keep } = await readCollapsing(async (mode) => {
    const status = await gitRead(statusArgs(path, mode));
    return { status, ...parseStatus(status) };
  }, sticky);
  const { status, branch, entries } = got;
  const numstat = await gitRead(pollDiffArgs(path, branch?.head !== false)), { add, del } = sumStats(parseNumstat(numstat));
  return { sticky: keep, count: entries.length, add, del,
    print: JSON.stringify([head, branch?.name ?? null, fingerprint(status.slice(status.indexOf("\0") + 1)), fingerprint(numstat)]) };
}

// The usable worktrees of a list, side by side, by the top level git gives for each one: git can list another spelling, a symlink, or for
// the first one its git dir. `tops`: listed path -> top level, asked once. `own`: the dirs of the focused folder.
async function usable(all, pin, tops, own) {
  const out = await Promise.all(all.map(async (listed, i) => {
    if (listed.bare || listed.prunable) return null;
    const linked = i > 0;
    // Git never calls a locked worktree prunable, and the picked one must be there.
    if (linked && (!tops.has(listed.path) || listed.locked || tops.get(listed.path) === pin) && (await gitFile(tops.get(listed.path) ?? listed.path)) === null) {
      tops.delete(listed.path);
      return null;
    }
    if (!linked && own?.gitDir === listed.path) tops.set(listed.path, own.root);
    if (!tops.has(listed.path)) {
      const top = (await dirsIn(listed.path))?.root;
      if (top) tops.set(listed.path, top);
      // The path of the first one can be a git dir: nothing to show there yet.
      else if (!linked) return null;
    }
    return { ...listed, path: tops.get(listed.path) ?? listed.path };
  }));
  return out.filter(Boolean);
}

export class WorktreesWatch {
  constructor(cx) {
    this.tops = new Map(); // listed path -> its top level
    this.sticky = new Map(); // worktree -> the new folders of its last collapsed read
    this.seen = new Map(); // worktree -> its print when it was last shown (or first read)
    this.counts = new Map(); // "base..head" -> commits
    this.last = null; // { path, at }: the worktree shown at the last read
    this.trees = null; // { repo, trees }: the last ones read
    this.asked = null;
    this.at = 0;
    this.busy = false;
    // shared() is persisted: a pick of another session must not decide where this one writes.
    if (!checking()) {
      globalThis[STARTED] = true;
      globalThis[REPOS_STARTED] = true;
      this.store(PIN_KEY, null);
      this.store(REPOS_KEY, null);
    }
    cx.spawn(async (cx) => {
      for (;;) {
        await cx.sleep(TICK_MS);
        this.tick(cx);
      }
    });
  }

  // A value that did not change is not stored: each store draws every mod again.
  store(key, value) {
    if (JSON.stringify(shared(key) ?? null) !== JSON.stringify(value)) setShared(key, value);
  }

  // The focused folder; null on another machine: these modules read this Mac only.
  folder() {
    const focus = focused();
    return spaces().find((s) => s.id === focus?.space)?.machine ? null : focus?.cwd ?? null;
  }

  // Cheap: git runs when the folder moved or the last read is old, and never behind another window.
  tick(cx) {
    if (checking() || !window()?.active || this.busy) return;
    const cwd = this.folder();
    if (cwd === this.asked && Date.now() - this.at < EVERY_MS) return;
    this.asked = cwd;
    this.at = Date.now();
    if (!cwd) { this.store(WORKTREES_KEY, null); this.store(REPOS_KEY, null); return; }
    this.busy = true;
    cx.spawn(async () => {
      try { await this.read(cwd); }
      // Git did not answer: the last state stays, and the next read comes sooner.
      catch { this.at = Date.now() - EVERY_MS + RETRY_MS; }
      finally { this.busy = false; }
    });
  }

  async read(cwd) {
    const current = () => this.folder() === cwd;
    let pin = readPin(shared(PIN_KEY));
    let r = await exec("git", listArgs(cwd), {});
    // The pane's folder can be gone with its worktree: the rest of its repo still answers.
    for (const root of r.code !== 0 && placeOf({ cwd }, pin).pin ? pin.roots : []) {
      r = await exec("git", listArgs(root), {});
      if (r.code === 0) break;
    }
    if (!current()) return;
    const all = r.code === 0 ? parseWorktrees(r.stdout) : [];
    if (!all.length) {
      this.store(WORKTREES_KEY, null);
      await this.repos(cwd, current);
      return;
    }
    this.noRepos(cwd);
    const repo = all[0].path;
    // With one worktree only the list runs, unless a pick of this folder has to be checked.
    const picked = placeOf({ cwd }, pin).pin;
    const own = all.length > 1 || picked ? await dirsIn(cwd) : null;
    const old = this.trees?.repo === repo ? this.trees.trees : [];
    const trees = (await usable(all, pin?.path, this.tops, own)).map(({ path, branch, head }) => {
      const was = old.find((tree) => tree.path === path);
      return { path, branch, head, count: was?.count ?? null, add: was?.add ?? null, del: was?.del ?? null, ahead: was?.ahead ?? null, active: was?.active ?? false };
    });
    const container = all[0].bare ? repo.slice(0, repo.lastIndexOf("/")) : null;
    const also = container && typeof (await gitFile(container)) === "string" ? [container] : [];
    if (!current()) return;
    pin = readPin(shared(PIN_KEY));
    const root = own?.root ?? deepest(trees, cwd)?.path ?? null;
    const not = this.settle({ pin, cwd, root, trees, also });
    this.trees = { repo, trees };
    const list = { cwd, root, also, not, trees };
    this.store(WORKTREES_KEY, list);
    if (trees.length < 2) return;
    const shown = this.shown(cwd, root), order = [...trees].sort((a, b) => Number(b.path === shown) - Number(a.path === shown)).slice(0, MAX_TREES);
    const base = await this.base(repo), read = new Map();
    for (const tree of order) {
      const one = await readTree(tree, this.sticky.get(tree.path)).catch(() => null);
      if (one) this.sticky.set(tree.path, one.sticky);
      if (one) read.set(tree.path, { ...one, ahead: await this.ahead(tree, base) });
      if (!current()) return;
    }
    this.apply(list, read, repo);
  }

  // The repos in the folders of `cwd`.
  async repos(cwd, current) {
    const { stdout } = await exec("sh", findArgs(cwd), {});
    const found = await Promise.all(foundRepos(stdout).map(async (root) => ({ root, main: mainOf(root, await gitFile(root)) })));
    const roots = ownRepos(found).slice(0, MAX_REPOS);
    if (!current()) return;
    if (roots.length) this.store(REPOS_KEY, { cwd, roots });
    else this.noRepos(cwd);
  }

  // An empty list says that a folder that had repos has none now; null says nothing about it yet.
  noRepos(cwd) {
    this.store(REPOS_KEY, shared(REPOS_KEY)?.cwd === cwd ? { cwd, roots: [] } : null);
  }

  // Ends a pick whose worktree is gone, and gives a pick that stays the roots of now. -> the other repos known inside this one.
  settle({ pin, cwd, root, trees, also }) {
    const mine = pin && trees.some((tree) => pin.roots.includes(tree.path));
    let not = (mine ? pin.not : shared(WORKTREES_KEY)?.not ?? []).filter((path) => [...trees.map((tree) => tree.path), ...(mine ? pin.roots : [])].some((top) => path.startsWith(`${top}/`)));
    // A folder that was another repo and is a part of this one now.
    if (trees.some((tree) => tree.path === root)) not = not.filter((path) => !under(cwd, path));
    if (!pin) return not;
    if (!mine) {
      // The focused folder is in another repo that sits inside a worktree of the picked one.
      // Both spellings: a pane can name its folder through a symlink.
      if (root && placeOf({ cwd }, pin).pin) this.store(PIN_KEY, { ...pin, not: [...new Set([...pin.not, root, ...(under(cwd, root) ? [] : [cwd])])] });
      return not;
    }
    if (!trees.some((tree) => tree.path === pin.path)) {
      this.store(PIN_KEY, null);
      notify({ title: `${folderOf(pin.path)} was removed`, body: "Following the focused pane again.", level: "warning" });
      return not;
    }
    const roots = [...new Set([...trees.map((tree) => tree.path), ...also])];
    // A spelling of the focused folder that no worktree holds was added by the press: it stays.
    roots.push(...pin.roots.filter((path) => under(cwd, path) && !deepest(roots.map((top) => ({ path: top })), cwd)));
    this.store(PIN_KEY, { path: pin.path, roots, not });
    return not;
  }

  shown(cwd, root) {
    return placeOf({ cwd }, shared(PIN_KEY)).pin ?? root;
  }

  // The commit that the branches of `repo` are compared with, or null.
  async base(repo) {
    const refs = await gitRead([...QUIET, "-C", repo, "for-each-ref", "--format=%(refname)%00%(objectname)", ...BASES, "refs/remotes/origin"]).catch(() => "");
    const head = parseDefaultBranch(await gitRead(defaultBranchArgs(repo)).catch(() => null));
    return baseOf({ head, refs: refs.split("\n").filter(Boolean).map((line) => { const [full, sha] = line.split("\0"); return { full, sha, name: full }; }) })?.sha ?? null;
  }

  // The commits of a worktree that its base has not; null when it is not known.
  async ahead({ path, head }, base) {
    const key = `${base}..${head}`, args = base && head ? countArgs(path, base, head) : null;
    if (!args) return null;
    if (!this.counts.has(key)) {
      const count = parseCount(await gitRead(args).catch(() => null));
      if (count === null) return null;
      this.counts.set(key, count);
    }
    return this.counts.get(key);
  }

  apply(list, read, repo) {
    const shown = this.shown(list.cwd, list.root), at = Date.now();
    // The worktree left a moment ago starts again from here: its last edits were on screen. Not after a time away.
    if (this.last && this.last.path !== shown && at - this.last.at < EVERY_MS + RETRY_MS) this.seen.delete(this.last.path);
    this.last = shown ? { path: shown, at } : null;
    const trees = list.trees.map((tree) => {
      const one = read.get(tree.path);
      if (!one) return tree;
      const { count, add, del, ahead, print } = one;
      if (tree.path === shown || !this.seen.has(tree.path)) this.seen.set(tree.path, print);
      return { ...tree, count, add, del, ahead, active: this.seen.get(tree.path) !== print };
    });
    this.trees = { repo, trees };
    this.store(WORKTREES_KEY, { ...list, trees });
  }
}
