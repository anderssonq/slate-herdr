// Real file operations for the temp-folder tests: exec, readTextFile and writeTextFile as Herdr gives
// them, on a real disk. Safety is in code: root must be under the temp folder, and /usr/bin/trash is
// never run. A fake moves the item into <root>/FakeTrash. Only one opt-in path reaches the real Trash.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, lstatSync, realpathSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, resolve, sep } from "node:path";

const run = promisify(execFile);
const MAX_OUTPUT = 8 * 1024 * 1024 - 1024;
const MAX_TEXT = 1024 * 1024;
export const FAKE_TRASH = "FakeTrash";

const inside = (path, base) => path !== base && path.startsWith(base + sep);

// The one place a path is checked against root: lexical and real, so a link cannot lead out.
function assertUnder(path, root, what) {
  if (typeof path !== "string" || path !== resolve(path)) throw new Error(`${what}: not a clean absolute path: ${path}`);
  if (!inside(path, root)) throw new Error(`${what}: outside the test root: ${path}`);
  const parent = realpathSync(dirname(path));
  if (!(parent === realpathSync(root) || inside(parent, realpathSync(root)))) throw new Error(`${what}: leads outside the test root: ${path}`);
}

function assertRoot(root) {
  if (typeof root !== "string" || root !== resolve(root)) throw new Error(`realHost: root is not a clean absolute path: ${root}`);
  const base = realpathSync(tmpdir());
  if (!inside(root, tmpdir()) && !inside(root, base)) throw new Error(`realHost: root is not under the temp folder: ${root}`);
  if (!inside(realpathSync(root), base)) throw new Error(`realHost: root leads outside the temp folder: ${root}`);
}

// options.trash: "ok" moves into FakeTrash; "fail" exits 1; "stuck" exits 0 and leaves the item; "missing"
// exits 1 as if it was never there. options.realTrash needs HERDSIDIAN_REAL_TRASH=1 on darwin.
export function realHost({ root, trash = "ok", realTrash = false } = {}) {
  assertRoot(root);
  if (realTrash && (process.env.HERDSIDIAN_REAL_TRASH !== "1" || process.platform !== "darwin")) {
    throw new Error("realHost: the real Trash needs HERDSIDIAN_REAL_TRASH=1 on darwin");
  }
  const calls = [];
  let n = 0;

  function checkTrash(args) {
    // Files runs ["-s", "-v", abs] (D1, it reads the Trash place); Vault runs ["-s", abs]. Nothing else passes.
    const verbose = args.length === 3 && args[0] === "-s" && args[1] === "-v";
    if (!verbose && (args.length !== 2 || args[0] !== "-s")) {
      throw new Error(`trash: arguments must be exactly ["-s", abs] or ["-s", "-v", abs]: ${JSON.stringify(args)}`);
    }
    const abs = args[args.length - 1];
    assertUnder(abs, root, "trash");
    if (inside(abs, resolve(root, FAKE_TRASH))) throw new Error("trash: the item is already in FakeTrash");
    return abs;
  }

  async function fakeTrash(args) {
    const abs = checkTrash(args);
    calls.push(["trash", ...args]);
    if (trash === "fail") return { code: 1, stdout: "", stderr: "trash: failed" };
    if (trash === "missing") return { code: 1, stdout: "", stderr: "trash: no such file" };
    if (trash === "stuck") return { code: 0, stdout: "", stderr: "" };
    if (!existsSync(abs) && !isLink(abs)) return { code: 1, stdout: "", stderr: "trash: no such file" };
    const dir = resolve(root, FAKE_TRASH);
    mkdirSync(dir, { recursive: true });
    const place = `${dir}/${n++}-${basename(abs)}`;
    const moved = await exec("/bin/mv", [abs, place]);
    // As the real program with -v: one line on stdout.
    return args[1] === "-v" && moved.code === 0 ? { ...moved, stdout: `# Moved "${abs}" to "${place}"\n` } : moved;
  }

  // One temp file named herdsidian-test-*, nothing else, and only when opted in.
  async function realTrashCall(args) {
    const abs = checkTrash(args);
    if (!basename(abs).startsWith("herdsidian-test-") || !lstatSync(abs).isFile()) {
      throw new Error("trash: the real Trash takes one herdsidian-test-* file only");
    }
    calls.push(["real-trash", ...args]);
    return run("/usr/bin/trash", args).then(done, failed);
  }

  const done = ({ stdout, stderr }) => ({ code: 0, stdout, stderr });
  const failed = (e) => {
    if (typeof e.code !== "number") throw e;
    return { code: e.code, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  };

  async function exec(cmd, args = [], opts = {}) {
    // Names in any case: macOS finds /usr/bin/Trash and TRASH as the Trash program.
    const name = basename(cmd).toLowerCase();
    if (name === "trash") return realTrash ? realTrashCall(args) : fakeTrash(args);
    // No shell may reach the Trash behind the guard.
    if (SHELLS.includes(name) && shellCallsTrash(args)) throw new Error("exec: a shell may not call trash");
    // Nor another program that runs its arguments (env, find -exec, xargs).
    if (!SHELLS.includes(name) && args.some(namesTrash)) throw new Error("exec: an argument may not call trash");
    return run(cmd, args, { cwd: opts.cwd, maxBuffer: MAX_OUTPUT, encoding: "utf8" }).then(done, failed);
  }

  // As Herdr: a missing file resolves null; a file too large or not UTF-8 rejects.
  async function readTextFile(path) {
    if (!existsSync(path)) return null;
    if (statSync(path).size > MAX_TEXT) throw new Error("Text file exceeds 1 MiB");
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
    } catch {
      throw new Error("stream did not contain valid UTF-8");
    }
  }

  // Compare-and-swap: null creates and fails if the file exists; a string must equal what is on disk.
  async function writeTextFile(path, text, previous) {
    assertUnder(path, root, "write");
    if (previous === null) {
      writeFileSync(path, text, { flag: "wx" });
      return;
    }
    let current = null;
    try { current = await readTextFile(path); } catch { /* unreadable counts as changed, like missing */ }
    if (current !== previous) throw new Error("The file changed outside Herdr");
    writeFileSync(path, text);
  }

  return { exec, readTextFile, writeTextFile, root, calls };
}

const SHELLS = ["sh", "bash", "zsh", "dash", "ksh", "fish"];
// A word that is the Trash program, alone or by path, in any case ("trash f", "/usr/bin/Trash"); "trash/x.png" is not one.
const TRASH_WORD = /(^|\s)(\S*\/)?trash(\s|$)/i;

// An argument that is the Trash program (basename "trash" in any case) or holds it as a word (a script word
// split from "$1"); a data path passes.
const namesTrash = (a) => typeof a === "string" && (basename(a).toLowerCase() === "trash" || TRASH_WORD.test(a));

// Script text (the argument after -c, or every argument without -c) may not name trash; of the other
// arguments namesTrash() decides.
function shellCallsTrash(args) {
  const c = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
  const script = c === -1 ? args : [args[c + 1] ?? ""];
  if (script.some((a) => /\btrash\b/i.test(a))) return true;
  return c !== -1 && args.some((a, i) => i !== c + 1 && namesTrash(a));
}

function isLink(path) {
  try { return lstatSync(path).isSymbolicLink(); } catch { return false; }
}
