// The one place a Git write runs. GitGate is lib's ActionGate (press, run, confirm, cancel, drop, dismiss) with the six writes of
// git-ops.js, which go by the same road (`ask` opens their card, git-ops-run.js runs them), and four more rules: a Switch runs only
// while git's status text is the one that was drawn at the press (R133 to R135); every action, Fetch too, takes the shared WriteLock
// before its first await; right before the write git is asked for the top level of the asked root and <root>/.git must exist, else it
// refuses in words and nothing runs (AC-MOD-6); and a network command never prompts, not even for an SSH passphrase or a host key
// (AC-GIT-7, R23).
// Pure: io = { exec, readTextFile } is handed in, so Node tests import it.
import { ActionGate, readSnapshot } from "./git-run.js";
import { topArgs } from "./changes.js";
import { readStashes, withStatusText } from "./git-read.js";
import { GONE, asksName, isOp, isStashOp, notRunOf, opCard, opCheck, opNameError, opReason, opStale } from "./git-ops.js";
import { runOp } from "./git-ops-run.js";
import { sharedLock } from "./lock-shared.js";

// Exit 0 when the path exists, a .git file of a linked worktree too. A dangling link is no repo, so there is no `-L`.
const EXISTS_SCRIPT = '[ -e "$1" ]';
// lib's network builders turn git's own prompt off; this turns off the SSH one (a passphrase waits for the timeout otherwise).
const NO_PROMPT = "GIT_TERMINAL_PROMPT=0";
const BATCH = " -o BatchMode=yes";

const textOf = async (io, cmd, args, on) => {
  try {
    const r = await io.exec(cmd, args, { on });
    return r.code === 0 ? String(r.stdout ?? "").trim() : "";
  } catch {
    return "";
  }
};

// The ssh command git would run, in git's own order: the user's GIT_SSH_COMMAND, else the repo's core.sshCommand, else ssh.
async function sshCommand(io, root, on) {
  return (await textOf(io, "sh", ["-c", 'printf %s "$GIT_SSH_COMMAND"'], on))
    || (await textOf(io, "git", ["-C", root, "config", "--get", "core.sshCommand"], on))
    || "ssh";
}

// An io whose network commands (`env GIT_TERMINAL_PROMPT=0 git ...`) also carry that command with BatchMode, as one env word.
function batchSsh(io) {
  return {
    ...io,
    exec: async (cmd, args = [], opts) => {
      if (cmd !== "env" || args[0] !== NO_PROMPT) return io.exec(cmd, args, opts);
      const root = args[args.indexOf("-C") + 1];
      const word = `GIT_SSH_COMMAND=${await sshCommand(io, root, opts?.on ?? null)}${BATCH}`;
      return io.exec(cmd, [NO_PROMPT, word, ...args.slice(1)], opts);
    },
  };
}

// null when git names the asked root as the top level and <root>/.git is there; else the refusal in words.
async function rootProblem(io, card) {
  try {
    const top = await io.exec("git", topArgs(card.root), { on: card.on });
    if (top.code !== 0 || !top.stdout.trim()) return "This is not a git repository. Nothing was written.";
    if (top.stdout.trim() !== card.root) return "This is not the repo you asked about. Nothing was written.";
    const there = await io.exec("sh", ["-c", EXISTS_SCRIPT, "slate-herdr", `${card.root}/.git`], { on: card.on });
    return there.code === 0 ? null : "The repo has no .git folder now. Nothing was written.";
  } catch {
    return "Git did not answer. Nothing was written.";
  }
}

export class GitGate extends ActionGate {
  // With no lock the gate takes the one Changes shares (plan 2.8). Call from init, not at module top level.
  constructor(io, lock = sharedLock()) {
    super(withStatusText(batchSsh(io), (text) => { this.statusText = text; }), lock);
    this.statusText = null;
  }

  // `snap.statusText` is the text of the snapshot on screen (git-read.js): the card keeps it for the re-check.
  press(action, snap, wanted) {
    const pressed = super.press(action, snap, wanted);
    if (pressed && action === "switch") this.card.statusText = snap.statusText;
    return pressed;
  }

  // A press on one of the six writes: opens its card and runs no command. ctx = { snap, stashes, target } as they were drawn.
  // -> why it cannot run, in words, or null when the card is open.
  ask(action, ctx) {
    const asked = { ...ctx, running: this.lock.busy }, reason = opReason(action, asked);
    if (reason) return reason;
    this.cancel();
    this.card = opCard(action, asked);
    return null;
  }

  async confirm(where, input) {
    return isOp(this.card?.action) ? this.confirmOp(this.card, where, input) : super.confirm(where, input);
  }

  // lib's confirm for the six: the name, the re-check on the folder focused now, then the one write.
  async confirmOp(card, where, input) {
    if (this.lock.busy) return null;
    const isNamed = asksName(card.action);
    this.nameError = isNamed ? opNameError(card.action, input, null) : null;
    if (this.nameError) return null;
    const fresh = await this.recheckOp(card, where);
    // The card was dropped or replaced, or another action started, while the re-check ran.
    if (this.card !== card || this.lock.busy) return null;
    const found = opCheck(card, fresh);
    if (found === "ok" && isNamed) {
      this.nameError = opNameError(card.action, input, fresh.snap);
      if (this.nameError) return null;
    }
    this.card = null;
    if (found !== "ok") {
      this.result = found === "gone" ? notRunOf(card, [GONE]) : opStale(card);
      return this.result;
    }
    // No await since the re-check: execute sets `running` before anything else can run.
    return this.execute(card, input, fresh);
  }

  async recheckOp(card, where) {
    this.lock.checking = { action: card.action, root: card.root, on: card.on };
    try {
      const [snap, stashes] = await Promise.all([readSnapshot(this.io, where), isStashOp(card.action) ? readStashes(this.io, card) : null]);
      return { snap, stashes };
    } finally {
      this.lock.checking = null;
    }
  }

  // lib compares the count of changed files; a Switch needs the same files in the same state. No text on either side is a change.
  async recheck(card, where, name) {
    this.statusText = null;
    const fresh = await super.recheck(card, where, name);
    if (card.action !== "switch") return fresh;
    return this.statusText !== null && this.statusText === card.statusText ? fresh : { error: "The changed files moved" };
  }

  // lib's execute sets `running` first; the root check comes next, then the one write. A refusal frees the lock. `fresh`: the re-check of
  // one of the six.
  async execute(card, input, fresh) {
    this.result = null;
    this.running = { action: card.action, root: card.root, on: card.on };
    const problem = await rootProblem(this.io, card);
    if (!problem && !isOp(card.action)) return super.execute(card, input);
    this.result = problem ? notRunOf(card, [problem]) : await runOp(this.io, card, input, fresh);
    this.running = null;
    return this.result;
  }
}
