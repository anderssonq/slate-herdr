// The one place a Changes write runs. WriteGate is lib's ChangesGate (Stage, Unstage, Discard: press, run, open, confirm) plus
// the writes the lib gate does not know: Stage all and Commit, which always ask first (Q1), and Stage or Unstage of one hunk.
// Every write holds the shared WriteLock from its first line, and right before it git is asked for the top level of the asked root and <root>/.git must
// exist, else it refuses in words and nothing runs (AC-MOD-6). Pure: io = { exec, readTextFile, trash } is handed in.
import { QUIET, statusArgs } from "./changes.js";
import { ChangesGate } from "./changes-gate.js";
import { classOf } from "./changes-actions.js";
import { parseEntries } from "./changes-model.js";
import { WriteLock } from "./git-lock.js";
import { dirsArgs, parseDirs } from "./git-log.js";
import { DEFAULT_TIMEOUT_MS, fullOf, linesOf, noAnswerText } from "./git-actions.js";
import { HUNK_STALE, MOVED_CODE, applyArgs, exactBody, hunkPatch, hunkPatchArgs, hunkReason, indexOid, sameHunks, sizeReason } from "./changes-hunk.js";
import { labelOf, commitCommand, stageAllCommand, commitDisabledReason, stageAllReason } from "./commit.js";

// Exit 0 when the path exists (a .git file of a linked worktree too). Unlike the Trash check in changes-io.js there is no
// `|| -L`: a dangling .git link is no repo, so it must not pass.
const EXISTS_SCRIPT = '[ -e "$1" ]';

// null when `asked` is the repo git sees from `focus` (the folder shown now) and has a .git; else the refusal in words.
async function rootProblem(io, asked, on, focus = asked) {
  try {
    const top = await io.exec("git", dirsArgs(focus), { on });
    const dirs = top.code === 0 ? parseDirs(top.stdout) : null;
    if (!dirs) return "This is not a git repository. Nothing was written.";
    if (dirs.root !== asked) return "This is not the repo you asked about. Nothing was written.";
    const there = await io.exec("sh", ["-c", EXISTS_SCRIPT, "herdsidian", `${asked}/.git`], { on });
    if (there.code !== 0) return "The repo has no .git folder now. Nothing was written.";
    return null;
  } catch {
    return "Git did not answer. Nothing was written.";
  }
}

// Outcomes of this module's own writes: the shape of lib's (changes-actions.js) with titles from this module's label map.
const outcome = (card, kind, suffix, lines, full = "") => ({
  action: card.action, root: card.root, on: card.on ?? null, path: card.path ?? null, kind, title: `${labelOf(card.action)} ${suffix}`, lines, full,
});
const notRunOf = (card, text) => outcome(card, "not-run", "did not run", [text]);
const doneOf = (card, result) => outcome(card, "done", "done", [], fullOf(result.stdout, result.stderr));
function failedOf(card, result) {
  const err = linesOf(result.stderr);
  return outcome(card, "failed", "failed", (err.length ? err : linesOf(result.stdout)).slice(0, 4), fullOf(result.stdout, result.stderr));
}
const noAnswerOf = (card, error) => outcome(card, "no-answer", "failed", [noAnswerText(DEFAULT_TIMEOUT_MS / 1000)], String(error?.message ?? error));

// The files git has staged now, as one sorted text: a rename counts as its old and its new path.
const stagedArgs = (root) => [...QUIET, "-c", "diff.autoRefreshIndex=false", "-C", root, "diff", "--cached", "--no-renames", "--name-only", "-z"];
const keyOf = (paths) => [...paths].sort().join("\0");

export class WriteGate {
  constructor(io, lock = new WriteLock()) {
    this.io = io;
    this.lock = lock;
    this.inner = new ChangesGate(io, lock);
    // The card of Stage all and Commit, and the outcome of them and of a hunk; the lib gate keeps the ones of Discard, Stage and Unstage.
    this.own = null;
    this.ownResult = null;
    // What pressHunk accepted, for runHunk: { action, root, on, path, row, at, hunks }.
    this.pendingHunk = null;
  }

  get card() { return this.own ?? this.inner.card; }
  get result() { return this.ownResult ?? this.inner.result; }

  // Stage, Unstage: "run" (then await run()); Discard: "read" (then await open()); null when refused. No command runs here.
  press(action, row, ctx) {
    if (this.lock.busy) return null;
    this.own = null;
    this.ownResult = null;
    this.pendingHunk = null;
    return this.inner.press(action, row, ctx);
  }

  // Stage or Unstage after press() answered "run". The lock is held from the first line: the root check and the write.
  async run() {
    const pending = this.inner.pending;
    if (!pending || pending.action === "discard") return null;
    this.inner.pending = null;
    if (this.lock.busy) return null;
    const { action, root, on, row, steps } = pending;
    const mark = { action, root, on };
    this.lock.running = mark;
    try {
      const problem = await rootProblem(this.io, root, on);
      if (problem) return this.inner.refuse({ action, root, on, path: row.path }, problem);
      return this.inner.finish(await this.inner.execute({ action, root, on, path: row.path }, steps));
    } finally {
      if (this.lock.running === mark) this.lock.running = null;
    }
  }

  // Stage or Unstage of hunk `at` of the `hunks` on screen: "run" (then await runHunk()) or null when refused. No command runs here.
  pressHunk(row, at, hunks, ctx) {
    if (this.lock.busy || hunkReason(row, { hunks }, at)) return null;
    this.cancel();
    this.inner.result = null;
    const press = { action: row.section === "staged" ? "unstage-hunk" : "stage-hunk", root: ctx.root, on: ctx.on ?? null, path: row.path, row, at, hunks };
    // The row must be the one of the latest read, as for Stage of a file (AC27).
    const stale = ctx.latest?.(row.path) !== row.xy;
    this.ownResult = stale ? notRunOf(press, HUNK_STALE) : null;
    this.pendingHunk = stale ? null : press;
    return stale ? null : "run";
  }

  // The write after pressHunk() answered "run". The lock is held from the first line: the root check, the second read and the apply.
  async runHunk() {
    const press = this.pendingHunk;
    this.pendingHunk = null;
    if (!press || this.lock.busy) return null;
    const mark = { action: press.action, root: press.root, on: press.on };
    this.lock.running = mark;
    try {
      const out = await this.applyHunk(press);
      // AC35: a success stores no result.
      this.ownResult = out.kind === "done" ? null : out;
      return out;
    } finally {
      if (this.lock.running === mark) this.lock.running = null;
    }
  }

  // Reads the patch again, compares it with the hunks on screen and applies the one hunk to the index. -> an outcome, never throws.
  async applyHunk(press) {
    const { root, on, path, row, at, hunks } = press;
    const reverse = press.action === "unstage-hunk";
    const problem = await rootProblem(this.io, root, on);
    if (problem) return notRunOf(press, problem);
    let read;
    try {
      read = await this.io.exec("git", hunkPatchArgs(root, row), { on });
    } catch {
      return notRunOf(press, "Git did not answer. Nothing was written.");
    }
    if (read.code !== 0) return failedOf(press, read);
    const body = exactBody(read);
    if (!sameHunks(body.hunks, hunks)) return notRunOf(press, HUNK_STALE);
    const patch = hunkPatch(read.stdout, at, reverse), oid = indexOid(read.stdout, reverse);
    if (!patch || !oid) return notRunOf(press, HUNK_STALE);
    const reason = hunkReason(row, body, at) ?? sizeReason(patch);
    if (reason) return notRunOf(press, reason);
    try {
      const result = await this.io.exec("sh", applyArgs(root, patch, { reverse, path, oid }), { on });
      if (result.code === MOVED_CODE) return notRunOf(press, HUNK_STALE);
      return result.code === 0 ? doneOf(press, result) : failedOf(press, result);
    } catch (error) {
      return noAnswerOf(press, error);
    }
  }

  open() { return this.inner.open(); }

  // Stage all asks first: "card" or null (nothing not staged, a conflict row, another write running).
  pressStageAll(ctx) {
    if (this.lock.busy) return null;
    this.cancel();
    this.ownResult = null;
    this.inner.result = null;
    if (stageAllReason({ notStaged: ctx.notStaged })) return null;
    this.own = { action: "stage-all", root: ctx.root, on: ctx.on ?? null, count: ctx.notStaged.length, paths: ctx.notStaged.map((r) => r.path) };
    return "card";
  }

  // Commit asks first: "card" or null (no message, nothing staged, another write running). The card holds the staged paths
  // the person saw; the confirm refuses when the staged set is another.
  pressCommit(message, ctx) {
    if (this.lock.busy) return null;
    this.cancel();
    this.ownResult = null;
    this.inner.result = null;
    if (commitDisabledReason({ message, staged: ctx.staged.length })) return null;
    this.own = {
      action: "commit", root: ctx.root, on: ctx.on ?? null, message, paths: ctx.staged.map((r) => r.path),
      checks: ctx.staged.flatMap((r) => (r.from ? [r.from, r.path] : [r.path])),
    };
    return "card";
  }

  // The yes. `where` = { cwd, on }: the folder focused now. -> an outcome, or null when there is no card or a write runs.
  async confirm(where, note) {
    const card = this.own;
    if (!card) return this.inner.confirm(where, note);
    if (this.lock.busy) return null;
    const mark = { action: card.action, root: card.root, on: card.on };
    this.lock.running = mark;
    const close = (text) => {
      if (this.own === card) this.own = null;
      this.ownResult = notRunOf(card, text);
      return this.ownResult;
    };
    try {
      // Another machine is another repo.
      if ((where?.on ?? null) !== card.on) return close("The repo changed. Nothing was written.");
      const problem = await rootProblem(this.io, card.root, card.on, where?.cwd ?? card.root);
      if (this.own !== card) return null;
      if (problem) return close(problem);
      const changed = await this.staleReason(card);
      if (this.own !== card) return null;
      if (changed) return close(changed);
      const command = card.action === "commit" ? commitCommand(card.root, card.message) : stageAllCommand(card.root);
      this.own = null;
      let result;
      try {
        result = await this.io.exec("git", command.args, { on: card.on });
      } catch (error) {
        return (this.ownResult = noAnswerOf(card, error));
      }
      if (result.code !== 0) return (this.ownResult = failedOf(card, result));
      this.ownResult = null;
      return doneOf(card, result);
    } finally {
      if (this.lock.running === mark) this.lock.running = null;
    }
  }

  // The re-check right before the write: a Commit takes only the files the card listed; Stage all never marks a conflict resolved.
  async staleReason(card) {
    try {
      if (card.action === "commit") {
        const staged = await this.io.exec("git", stagedArgs(card.root), { on: card.on });
        const now = String(staged.stdout ?? "").split("\0").filter(Boolean);
        if (staged.code !== 0 || keyOf(now) !== keyOf(card.checks)) return "The staged files changed since you asked. Nothing was committed.";
        return null;
      }
      // "normal" when the card lists folders (a repo past the untracked limit), so the paths are compared like for like.
      const mode = card.paths.some((p) => p.endsWith("/")) ? "normal" : "all";
      const status = await this.io.exec("git", statusArgs(card.root, mode), { on: card.on });
      if (status.code !== 0) return "Git could not read the repo. Nothing was staged.";
      const { entries } = parseEntries(status.stdout);
      if (entries.some((e) => classOf(e.xy, e.path) === "conflict")) return "Resolve the conflict first. Nothing was staged.";
      const now = entries.filter((e) => e.xy[1] !== " ").map((e) => e.path);
      if (keyOf(now) !== keyOf(card.paths)) return "The not staged files changed since you asked. Nothing was staged.";
      return null;
    } catch {
      return "Git did not answer. Nothing was written.";
    }
  }

  cancel() {
    this.own = null;
    this.pendingHunk = null;
    this.inner.cancel();
  }

  // Leaving the tab or another repo: the cards go, a running write does not stop.
  drop(root, on = null) {
    this.own = null;
    this.pendingHunk = null;
    if (root !== undefined && this.ownResult && (this.ownResult.root !== root || this.ownResult.on !== on)) this.ownResult = null;
    this.inner.drop(root, on);
  }

  dismiss() {
    this.ownResult = null;
    this.inner.dismiss();
  }
}
