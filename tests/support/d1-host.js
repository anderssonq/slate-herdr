// Wave D1 real-disk host (task D1-T0): exec, readTextFile and writeTextFile as Herdr gives them, on a real folder under
// the OS temp folder, plus the fakes D1 needs (Trash, clipboard, open, clock, race hooks, forced failures).
// Safety is in code, as in tests/support/real-host.js:
//   - the root must be a clean absolute path under the temp folder (also after links resolve);
//   - /usr/bin/trash, open and osascript are NEVER run: they are fakes, found by base name in any case;
//   - exec runs only sh, /bin/mv, /bin/cp, /bin/mkdir, /usr/bin/stat, find and git, and only with absolute targets
//     inside the root (the fake Trash is inside the root); everything else throws; no delete word reaches a shell.
// Exec log: `host.calls` = [[cmd, args], ...] of every call that passed the guards (forced failures included).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, existsSync, lstatSync, realpathSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";

const run = promisify(execFile);
const MAX_OUTPUT = 8 * 1024 * 1024 - 1024;
export const MIB = 1048576;
export const FAKE_TRASH = "FakeTrash";
// The vault pitfall of 2026-12-11 (P-U-1): every stale compare-and-swap case rejects with this text.
export const STALE_TEXT = "`herdr.writeTextFile`: The file changed outside Herdr. Reload before saving; your draft is still here.";
export const CLOCK_START = 1700000000000;

const ALLOWED = new Set(["sh", "/bin/mv", "/bin/cp", "/bin/mkdir", "/usr/bin/stat", "find", "git"]);
const FIND_WRITERS = new Set(["-exec", "-execdir", "-ok", "-okdir", "-delete", "-fprint", "-fprint0", "-fprintf", "-fls"]);
// These words as a whole word ANYWHERE in a script (after if, !, exec, command, -exec, a pipe...), and -delete.
const SHELL_FORBIDDEN = /(?<![\w$])(rm|rmdir|unlink|trash|open|osascript)(?![\w])|-delete\b/i;
// A script that reaches for the home folder, ~ or a .. path part could leave the test root.
const SHELL_ESCAPE = /\$\{?HOME\b|(^|[\s"'=:(])~|(^|[\s"'=:(\/])\.\.($|[\s"';)\/])/;
const escapes = (a) => /\$\{?HOME\b/.test(a) || a === "~" || a.startsWith("~/") || a.split("/").some((part) => part === "..");

const inside = (path, base) => path !== base && path.startsWith(base + sep);

const temps = [];
// Removes the temp roots this file made (and nothing else).
export const cleanup = () => { for (const t of temps.splice(0)) rmSync(t, { recursive: true, force: true }); };
// A fresh real temp root (real path, so macOS /var links do not matter).
export function tempRoot(prefix = "slate-herdr-d1-") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  temps.push(root);
  return root;
}

function assertRoot(root) {
  if (typeof root !== "string" || root !== resolve(root)) throw new Error(`d1Host: root is not a clean absolute path: ${root}`);
  const base = realpathSync(tmpdir());
  if (!inside(root, tmpdir()) && !inside(root, base)) throw new Error(`d1Host: root is not under the temp folder: ${root}`);
  if (!existsSync(root)) throw new Error(`d1Host: root does not exist: ${root}`);
  if (!inside(realpathSync(root), base)) throw new Error(`d1Host: root leads outside the temp folder: ${root}`);
}

// The nearest ancestor that exists, as a real path.
function realAncestor(path) {
  let at = path;
  while (!existsSync(at) && !isLink(at)) {
    const up = dirname(at);
    if (up === at) break;
    at = up;
  }
  return realpathSync(at);
}

function isLink(path) {
  try { return lstatSync(path).isSymbolicLink(); } catch { return false; }
}

const matcher = (match) => {
  if (match == null) return () => true;
  if (typeof match === "function") return match;
  if (match instanceof RegExp) return (cmd, args) => match.test([cmd, ...args].join(" "));
  return (cmd, args) => [cmd, ...args].join(" ").includes(String(match));
};

// options.trash: "ok" moves into <root>/FakeTrash; "fail" exits 1 and moves nothing; "silent" moves and prints nothing; "missing" moves
// and prints a place that does not exist; "stuck" exits 0 and leaves the item. options.verboseTo: "stdout" | "stderr".
export function d1Host({ root, trash = "ok", verboseTo = "stdout" } = {}) {
  assertRoot(root);
  const realRoot = realpathSync(root);
  const trashDir = resolve(root, FAKE_TRASH);
  const calls = [];
  const execOptions = []; // the options (third argument) of each entry of `calls`, in step with it
  const opened = [];
  const clipboard = { files: [], text: null };
  const rules = [];
  const hooks = { before: [], after: [] };
  let time = CLOCK_START;
  let n = 0;
  let trashMode = trash;

  const inRoot = (p, orRoot = true) => {
    if (typeof p !== "string" || p !== resolve(p)) return false;
    if (p === root) return orRoot;
    if (!inside(p, root)) return false;
    const real = realAncestor(dirname(p));
    return real === realRoot || inside(real, realRoot);
  };
  const assertUnder = (p, what) => { if (!inRoot(p)) throw new Error(`${what}: not a clean absolute path inside the test root: ${p}`); };

  const done = ({ stdout, stderr }) => ({ code: 0, stdout, stderr });
  const failed = (e) => {
    if (typeof e.code !== "number") throw e;
    return { code: e.code, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  };

  // Every positional argument must be an absolute path inside the root. `valued` flags take the next argument as a value.
  function strictTargets(name, args, valued = []) {
    let end = false;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (!end && a === "--") { end = true; continue; }
      if (!end && a.startsWith("-")) { if (valued.includes(a)) i++; continue; }
      assertUnder(a, `exec ${name}`);
    }
  }

  function checkGuards(cmd, args, opts) {
    if (opts.cwd !== undefined) assertUnder(opts.cwd, "exec cwd");
    for (const a of args) if (typeof a !== "string" || a.includes("\0")) throw new Error(`exec ${cmd}: arguments must be strings without NUL`);
    if (cmd === "/bin/mv" || cmd === "/bin/cp") strictTargets(cmd, args);
    else if (cmd === "/bin/mkdir") strictTargets(cmd, args, ["-m"]);
    else if (cmd === "/usr/bin/stat") strictTargets(cmd, args, ["-f", "-t"]);
    else if (cmd === "find") {
      const first = args.findIndex((a) => a.startsWith("-") || a === "(" || a === "!");
      const paths = first === -1 ? args : args.slice(0, first);
      if (!paths.length) throw new Error("exec find: needs an absolute folder to search");
      for (const p of paths) assertUnder(p, "exec find");
      for (const a of args) {
        if (FIND_WRITERS.has(a)) throw new Error(`exec find: ${a} is not allowed`);
        if (a.startsWith("/")) assertUnder(a, "exec find");
      }
    } else if (cmd === "git") {
      const c = args.indexOf("-C");
      const target = c !== -1 ? args[c + 1] : opts.cwd;
      if (target === undefined) throw new Error("exec git: needs cwd or -C inside the test root");
      assertUnder(target, "exec git");
      for (const a of args) if (a.startsWith("/")) assertUnder(a, "exec git");
    } else if (cmd === "sh") {
      if (!/^-[a-zA-Z]*c$/.test(args[0] ?? "") || typeof args[1] !== "string") throw new Error("exec sh: only sh -c <script> [args]");
      if (SHELL_FORBIDDEN.test(args[1])) throw new Error("exec sh: the script names a program or word the test host never runs (rm, rmdir, unlink, -delete, trash, open, osascript)");
      if (SHELL_ESCAPE.test(args[1])) throw new Error("exec sh: the script names $HOME, ~ or a .. path part (it could leave the test root)");
      for (const a of args.slice(2)) {
        if (escapes(a)) throw new Error(`exec sh: an argument names $HOME, ~ or a .. path part: ${a}`);
        if (a.startsWith("/")) assertUnder(a, "exec sh");
      }
    }
    if (cmd !== "sh") for (const a of args) if (escapes(a)) throw new Error(`exec ${cmd}: an argument names $HOME, ~ or a .. path part: ${a}`);
  }

  // The fake Trash. Takes ["-s", abs] and ["-s", "-v", abs]; the item really moves (same inode) into <root>/FakeTrash.
  function freeTrashName(name) {
    if (!existsSync(join(trashDir, name)) && !isLink(join(trashDir, name))) return name;
    const ext = extname(name);
    const stem = name.slice(0, name.length - ext.length);
    for (let i = 2; ; i++) {
      const next = `${stem} ${i}${ext}`;
      if (!existsSync(join(trashDir, next)) && !isLink(join(trashDir, next))) return next;
    }
  }

  function checkTrash(args) {
    const verbose = args.length === 3 && args[0] === "-s" && args[1] === "-v";
    if (!verbose && !(args.length === 2 && args[0] === "-s")) throw new Error(`trash: arguments must be ["-s", abs] or ["-s", "-v", abs]: ${JSON.stringify(args)}`);
    const abs = args[args.length - 1];
    if (typeof abs !== "string" || abs !== resolve(abs) || !inside(abs, root) || !inRoot(abs, false)) throw new Error(`trash: not a clean absolute path inside the test root: ${abs}`);
    if (abs === trashDir || inside(abs, trashDir)) throw new Error("trash: the item is already in the fake Trash");
  }

  function fakeTrash(args) {
    const verbose = args.length === 3;
    const abs = args[args.length - 1];
    if (trashMode === "fail") return { code: 1, stdout: "", stderr: "trash: failed" };
    if (trashMode === "stuck") return { code: 0, stdout: "", stderr: "" };
    if (!existsSync(abs) && !isLink(abs)) return { code: 1, stdout: "", stderr: "trash: no such file" };
    mkdirSync(trashDir, { recursive: true });
    const where = join(trashDir, freeTrashName(basename(abs)));
    renameSync(abs, where);
    let line = "";
    if (verbose && trashMode !== "silent") line = `# Moved "${abs}" to "${trashMode === "missing" ? join(trashDir, `missing-${n++}`) : where}"\n`;
    return { code: 0, stdout: verboseTo === "stdout" ? line : "", stderr: verboseTo === "stderr" ? line : "" };
  }

  // osascript -l JavaScript -e <script> write <abs>...   |   osascript -l JavaScript -e <script>   (read: a JSON array of paths, R102)
  function fakeOsascript(args) {
    if (args[0] !== "-l" || args[1] !== "JavaScript" || args[2] !== "-e" || typeof args[3] !== "string") throw new Error(`osascript: only -l JavaScript -e <script> [write <abs>...]: ${JSON.stringify(args.slice(0, 3))}`);
    const rest = args.slice(4);
    if (!rest.length) return { code: 0, stdout: `${JSON.stringify(clipboard.files)}\n`, stderr: "" };
    if (rest[0] !== "write") throw new Error(`osascript: the argument after the script is "write" or nothing: ${rest[0]}`);
    for (const p of rest.slice(1)) if (typeof p !== "string" || !p.startsWith("/")) throw new Error(`osascript: write takes absolute paths: ${p}`);
    clipboard.files = rest.slice(1);
    clipboard.text = null;
    return { code: 0, stdout: "", stderr: "" };
  }

  async function around(kind, cmd, args, body) {
    const call = { n: n++, kind, cmd, args };
    for (const h of hooks.before.filter((x) => !x.used && x.test(cmd, args))) { if (h.once) h.used = true; await h.fn(call); }
    const rule = rules.find((r) => !r.used && r.test(cmd, args));
    let result;
    if (rule) {
      if (rule.once) rule.used = true;
      result = { code: rule.code, stdout: rule.stdout, stderr: rule.stderr };
    } else result = await body();
    for (const h of hooks.after.filter((x) => !x.used && x.test(cmd, args))) { if (h.once) h.used = true; await h.fn(call, result); }
    return result;
  }

  async function exec(cmd, args = [], opts = {}) {
    const name = basename(cmd).toLowerCase();
    const impl = name === "trash" ? fakeTrash : name === "osascript" ? fakeOsascript : name === "open" ? "open" : null;
    if (!impl && !ALLOWED.has(cmd)) throw new Error(`exec: command not allowed in the test host: ${cmd}`);
    if (!impl) checkGuards(cmd, args, opts);
    else if (impl === fakeTrash) checkTrash(args);
    calls.push([cmd, args]);
    execOptions.push(opts);
    return around("exec", cmd, args, async () => {
      if (impl === "open") { opened.push(args); return { code: 0, stdout: "", stderr: "" }; }
      if (impl) return impl(args);
      const limit = typeof opts.timeout === "number" && opts.timeout > 0 ? { timeout: opts.timeout } : {};
      return run(cmd, args, { cwd: opts.cwd ?? root, maxBuffer: MAX_OUTPUT, encoding: "utf8", ...limit }).then(done, failed);
    });
  }

  // As Herdr: null for a missing file; a bigger file is cut at 1 MiB of bytes (the cut can split a character).
  async function readTextFile(path) {
    assertUnder(path, "read");
    return around("read", "readTextFile", [path], async () => {
      if (!existsSync(path)) return null;
      const bytes = readFileSync(path);
      return bytes.length <= MIB ? new TextDecoder("utf-8", { fatal: false }).decode(bytes) : bytes.subarray(0, MIB).toString("utf8");
    }).then((r) => (r && typeof r === "object" && "code" in r ? Promise.reject(new Error(r.stderr || "read failed")) : r));
  }

  // Compare-and-swap, atomic replace (a new inode), creates missing parent folders. Every stale case rejects with STALE_TEXT.
  async function writeTextFile(path, text, previous) {
    assertUnder(path, "write");
    if (typeof text !== "string") throw new Error("write: text must be a string");
    const r = await around("write", "writeTextFile", [path, text, previous], async () => {
      const exists = existsSync(path);
      if (previous === null) {
        if (exists) throw new Error(STALE_TEXT);
      } else {
        let current = null;
        if (exists) { try { current = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)); } catch { current = undefined; } }
        if (current !== previous) throw new Error(STALE_TEXT);
      }
      mkdirSync(dirname(path), { recursive: true });
      const temp = join(dirname(path), `.${basename(path)}.tmp-${process.pid}-${n++}`);
      writeFileSync(temp, text);
      renameSync(temp, path);
      return { code: 0, stdout: "", stderr: "" };
    });
    if (r.code !== 0) throw new Error(r.stderr || "write failed");
  }

  const clock = {
    now: () => time,
    set: (ms) => { time = ms; },
    advance: (ms) => { time += ms; return time; },
  };

  const host = {
    exec, readTextFile, writeTextFile, root, trashDir, calls, execOptions, opened, clipboard, clock,
    // Fake clipboard: the files that a Finder copy would leave there.
    setClipboardFiles(paths) { clipboard.files = [...paths]; clipboard.text = null; },
    setTrash(mode) { trashMode = mode; },
    // Race hook: runs `fn(call)` (awaited) before / after the next host call that `match` accepts (a function(cmd, args), a RegExp or a
    // substring of "cmd arg arg"; null = any call, readTextFile and writeTextFile included). `once` defaults to true. `after` also gets the result.
    before(match, fn, once = true) { hooks.before.push({ test: matcher(match), fn, once, used: false }); },
    after(match, fn, once = true) { hooks.after.push({ test: matcher(match), fn, once, used: false }); },
    // Makes the calls that `match` accepts return a failure and not run. `once` defaults to false.
    failOn(match, { code = 1, stdout = "", stderr = "forced failure", once = false } = {}) { rules.push({ test: matcher(match), code, stdout, stderr, once, used: false }); },
    clearFailures() { rules.length = 0; },
    // Fixture helpers.
    path: (...parts) => join(root, ...parts),
    make(rel, text = "") { const p = join(root, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); return p; },
    makeDir(rel) { const p = join(root, rel); mkdirSync(p, { recursive: true }); return p; },
    exists: (abs) => existsSync(abs) || isLink(abs),
    text: (abs) => readFileSync(abs, "utf8"),
    inode: (abs) => { const s = lstatSync(abs); return `${s.dev}:${s.ino}`; },
    cleanup,
  };
  return host;
}

