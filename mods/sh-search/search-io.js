// Search host calls (ADR-0013): the only file of the module that runs a program, reads a file or reads shared().
// Every call is exec(program, argv, { cwd or -C, timeout }): no shell, no `on:` (the machine is never passed, R22). The programs are rg, git
// (grep, log, show, rev-parse: reads) and /usr/bin/wc (a file size). Nothing is written, moved or deleted.
import { exec, readTextFile, shared, run, focused, notify } from "herdr";
import {
  engineOf, rgArgs, gitGrepArgs, commitArgs, showArgs, parseRg, parseGitGrep, parseCommits, parseSize, errorText, rejectText,
} from "./search.js";
import { PREVIEW_LIMIT } from "./file-kit.js";
import { sendText } from "./send.js";

const RUN_TIMEOUT = 10000;
const REPO_TTL = 30000;
// The rev-parse that picks --untracked or --no-index is short, so one scope run stays near 10 s (R72-4).
const PROBE_TIMEOUT = 3000;
const QUIET = ["--no-optional-locks", "-c", "core.fsmonitor=false"];
const NONE = () => ({ ok: true, hits: [], capped: false, cut: false });

// `rg --version` with a 3 s limit: rg, or git grep when it does not run. Never throws. The caller keeps the answer on its view.
export async function detectEngine() {
  let outcome = null;
  try {
    outcome = await exec("rg", ["--version"], { timeout: 3000 });
  } catch {
    outcome = null;
  }
  return engineOf(outcome);
}

// Whether `root` is inside a git work tree: asked once per folder and kept for a short while (a folder can become a repo).
const repos = new Map();
async function isRepo(root) {
  const known = repos.get(root);
  if (known && Date.now() - known.at < REPO_TTL) return known.repo;
  const out = await exec("git", [...QUIET, "-C", root, "rev-parse", "--is-inside-work-tree"], { timeout: PROBE_TIMEOUT });
  const repo = out.code === 0 && out.stdout.trim() === "true";
  repos.set(root, { repo, at: Date.now() });
  return repo;
}

// One scope: -> { ok: true, hits (each with its scope), capped, cut } or { ok: false, text } in words. Never throws.
// An empty query runs nothing (an empty pattern would match every line); a query with a line break is refused in words for every scope.
// `replace` (a string, Files scope on rg only): the hits come with the new text.
export async function runScope({ scope, root, engine, prefs, query, folder, replace }) {
  const q = typeof query === "string" ? query : "";
  if (q.trim() === "") return NONE();
  if (/[\r\n]/.test(q)) return { ok: false, text: "A search cannot hold a line break" };
  const o = { query: q, case: prefs.case, word: prefs.word, regex: prefs.regex };
  if (scope === "files" && /[\r\n]/.test(replace ?? "")) return { ok: false, text: "The new text cannot hold a line break" };
  // The folder filter and the new text are for the Files scope only.
  const where = scope === "files" ? { folder, replace } : {};
  try {
    let out, parsed;
    if (scope === "commits") {
      out = await exec("git", commitArgs({ root, ...o }), { timeout: RUN_TIMEOUT });
      if (out.code !== 0) {
        if (/not a git repository/i.test(out.stderr)) return { ok: false, text: "Not a git repository" };
        if (/does not have any commits/i.test(out.stderr)) return NONE();
        const text = errorText("git", out.code, out.stderr, prefs.regex);
        return text ? { ok: false, text } : NONE();
      }
      parsed = parseCommits(out.stdout, o);
    } else if (engine === "rg") {
      out = await exec("rg", rgArgs({ ...o, ...where, vault: scope === "vault" }), { cwd: root, timeout: RUN_TIMEOUT });
      parsed = parseRg(out.stdout);
      // rg exits 2 when it could not read one file, and still prints the hits it found.
      if (out.code > 1 && parsed.hits.length === 0) return { ok: false, text: errorText("rg", out.code, out.stderr, prefs.regex) };
    } else {
      const repo = await isRepo(root);
      out = await exec("git", gitGrepArgs({ root, ...o, ...where, vault: scope === "vault", repo }), { timeout: RUN_TIMEOUT });
      if (out.code > 1) return { ok: false, text: errorText("git", out.code, out.stderr, prefs.regex) };
      parsed = parseGitGrep(out.stdout, o);
    }
    return { ok: true, hits: parsed.hits.map((h) => ({ ...h, scope, root })), capped: parsed.capped, cut: parsed.cut };
  } catch (error) {
    return { ok: false, text: rejectText(error) };
  }
}

// The file for the ⇥ expansion: its size first (`wc -c`), then ONE readTextFile, and none for a file over the limit or one that is gone.
// -> { path, size, text }; `size` and `text` are null when the file is not there.
export async function readPreview(abs) {
  let size = null, ran = false;
  try {
    const out = await exec("/usr/bin/wc", ["-c", abs], { timeout: RUN_TIMEOUT });
    ran = true;
    size = out.code === 0 ? parseSize(out.stdout) : null;
  } catch {
    size = null;
  }
  if (ran && size === null) return { path: abs, size: null, text: null };
  if (size !== null && size > PREVIEW_LIMIT) return { path: abs, size, text: null };
  let text = null;
  try {
    text = await readTextFile(abs);
  } catch {
    text = null;
  }
  return { path: abs, size, text };
}

// The message of a commit for the ⇥ expansion, by `git show -s`. A hash that is not 40 hex runs nothing.
export async function readCommit(root, hash) {
  const args = showArgs({ root, hash });
  if (!args) return { ok: false, text: "" };
  try {
    const out = await exec("git", args, { timeout: RUN_TIMEOUT });
    return out.code === 0 ? { ok: true, text: out.stdout } : { ok: false, text: "" };
  } catch {
    return { ok: false, text: "" };
  }
}

// The vault folder, in the order of the Vault module: the one of Herdsidian, then the pick Vault shares (vault-source.js).
export function vaultRoot() {
  return [shared("herdsidian.vault"), shared("slate-herdr.vault")].find((v) => typeof v === "string" && v) ?? null;
}

// Copies the text, focuses the agent and pastes it when the focus arrived. Paste only: the person reviews and submits.
export function sendToAgent(cx, guard, plan) {
  if (!plan?.ok) return false;
  return sendText(cx, guard, plan, { run, focused, notify });
}
