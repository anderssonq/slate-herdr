// repo-kit.js: a scratch git repo for gate-level tests, built on real-host.js (B3 writes it; B5 reuses it read only).
// No assertion and no product logic here. Import it first; it cleans the process before any git runs.
//
// What it does at load: removes every GIT_* variable, then sets GIT_CONFIG_GLOBAL/SYSTEM=/dev/null, HOME and
// XDG_CONFIG_HOME to an empty temp folder and a fixed author, so no user config or hook of the machine reaches a test.
//
// API
//   makeRepo({ files = {}, commit = false, trash = "ok" | "fail" | "missing" }) -> repo
//     repo.dir        real path of the repo root: <scratch>/repo. The scratch folder is real-host's root, so the fake
//                     Trash (<scratch>/FakeTrash) is outside the repo and never shows as an untracked file.
//     repo.io         { exec, readTextFile, trash, calls }: what a gate gets. exec runs real git through real-host
//                     (cwd = the scratch folder, never the repo, so a command with no -C fails). calls: [cmd, args, opts].
//                     trash(abs) -> { ok, reason }; trash.calls: every abs asked.
//     repo.git(...args)    plain git -C dir for setup and checks; stdout as text; a non-zero exit throws.
//     repo.gitCode(...args) same, never throws: { code, stdout, stderr }.
//     repo.put(path, text) / rm(path) / read(path) (text or null) / exists(path)   files under dir (folders made).
//     repo.head()     HEAD commit or null.   repo.rows()  [{ path, from, xy }] of `status --porcelain=v1 -z -uall`.
//     repo.index()    ["mode hash stage\tpath", ...]   repo.indexBytes()  the raw .git/index bytes (Buffer).
//     repo.snapshot() { files: { path: Buffer }, index } : the work tree (without .git) and the index.
//     repo.writes()   the io.calls of git whose sub-command is not a read (add, restore, rm, commit, ...).
//     repo.trashed()  [{ name, text }] of what the fake Trash holds.
//     repo.nested(name)       makes <dir>/<name>, a folder with no .git, and returns its absolute path.
//     repo.indexOnly(name, text)  an index entry with no file (a case or Unicode twin), argv kept as given.
//     repo.conflict(path)     needs <path> committed on main: leaves a merge stopped on a conflict in <path> ("UU").
//     repo.hook(name, script) writes an executable .git/hooks/<name> (script is the shell body).
//   (call makeRepo twice for a "the write went to the wrong repo" check; each repo has its own scratch folder.)
//   wrapIo(io, hook)       io whose exec asks hook(cmd, args, opts) first; a non-undefined answer is used.
//   claimRoot(io, root)    wrapIo that answers `rev-parse --show-toplevel [--absolute-git-dir]` as if root was a repo.
//   scratchDir(prefix)     an empty real temp folder (cleaned like the repos).
//   cleanTemps()           removes every folder the kit made; it also runs at process exit.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, readlinkSync, rmSync, realpathSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { realHost, FAKE_TRASH } from "./real-host.js";

for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];

const temps = [];
export function scratchDir(prefix = "sh-kit-") {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  temps.push(dir);
  return dir;
}

const homeDir = scratchDir("sh-kit-home-");
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0", HOME: homeDir, XDG_CONFIG_HOME: homeDir,
  GIT_AUTHOR_NAME: "Test Author", GIT_AUTHOR_EMAIL: "author@example.com",
  GIT_COMMITTER_NAME: "Test Committer", GIT_COMMITTER_EMAIL: "committer@example.com",
});

export function cleanTemps() {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
}
process.on("exit", cleanTemps);

const NUL = "\0";
const READ_SUBS = new Set(["rev-parse", "status", "diff", "ls-files", "hash-object", "log", "show", "cat-file", "ls-tree", "rev-list", "for-each-ref", "version"]);
const CONFIG_READS = new Set(["--get", "--get-regexp", "--get-all", "--list", "-l"]);
const basename = (cmd) => String(cmd).split("/").pop();
// `config` is a read only with a read flag (--show-origin and --show-scope only add detail to one).
const isRead = (args) => {
  const sub = subOf(args);
  if (sub === "config") return args.some((a) => CONFIG_READS.has(a));
  return READ_SUBS.has(sub);
};

// The git sub-command: the first word after the leading options (-C and -c take a value).
function subOf(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (args[i].startsWith("-")) continue;
    return args[i];
  }
  return null;
}

export function makeRepo({ files = {}, commit = false, trash = "ok" } = {}) {
  const base = scratchDir("sh-kit-repo-");
  const dir = join(base, "repo");
  mkdirSync(dir);
  const host = realHost({ root: base, trash });
  const run = (args) => execFileSync("git", ["-C", dir, ...args], { cwd: base, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 24 });
  const git = (...args) => run(args);
  const gitCode = (...args) => {
    try { return { code: 0, stdout: run(args), stderr: "" }; } catch (e) { return { code: e.status ?? -1, stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? "") }; }
  };
  const put = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  const rm = (path) => rmSync(join(dir, path), { recursive: true, force: true });
  const read = (path) => { try { return readFileSync(join(dir, path), "utf8"); } catch { return null; } };
  const exists = (path) => existsSync(join(dir, path));
  const head = () => { const r = gitCode("rev-parse", "--verify", "-q", "HEAD"); return r.code === 0 ? r.stdout.trim() : null; };
  const rows = () => {
    const parts = git("status", "--porcelain=v1", "-z", "-uall").split(NUL), out = [];
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      const xy = parts[i].slice(0, 2);
      out.push({ path: parts[i].slice(3), from: /[RC]/.test(xy) ? parts[++i] : null, xy });
    }
    return out;
  };
  const index = () => git("ls-files", "-s", "-z").split(NUL).filter(Boolean);
  const filesOf = () => {
    const out = {};
    const walk = (rel) => {
      for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
        if (e.name === ".git") continue;
        const path = rel ? `${rel}/${e.name}` : e.name;
        if (e.isSymbolicLink()) out[path] = { link: readlinkSync(join(dir, path)) };
        else if (e.isDirectory()) walk(path);
        else out[path] = readFileSync(join(dir, path));
      }
    };
    walk("");
    return out;
  };

  const calls = [];
  const exec = (cmd, args = [], opts = {}) => { calls.push([cmd, args, opts]); return host.exec(cmd, args, { ...opts, cwd: base }); };
  const trashFn = async (abs) => {
    trashFn.calls.push(abs);
    const r = await host.exec("trash", ["-s", abs]);
    return r.code === 0 ? { ok: true, reason: null } : { ok: false, reason: String(r.stderr || "").trim() || "The Trash failed" };
  };
  trashFn.calls = [];
  const io = { exec, readTextFile: host.readTextFile, trash: trashFn, calls };

  const trashed = () => {
    const folder = join(base, FAKE_TRASH);
    if (!existsSync(folder)) return [];
    return readdirSync(folder).map((name) => ({ name, text: readFileSync(join(folder, name), "utf8") }));
  };

  git("init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(files)) put(path, text);
  if (commit) { git("add", "-A"); git("commit", "-q", "--allow-empty", "-m", "base"); }

  return {
    dir, base, io, host, calls, git, gitCode, put, rm, read, exists, head, rows, index, trashed,
    indexBytes: () => readFileSync(join(dir, ".git", "index")),
    snapshot: () => ({ files: filesOf(), index: index() }),
    writes: () => calls.filter(([cmd, args]) => basename(cmd) === "git" && !isRead(args)),
    nested: (name) => { const abs = join(dir, name); mkdirSync(abs, { recursive: true }); return abs; },
    indexOnly: (name, text) => {
      writeFileSync(join(dir, ".git", "twin-blob"), text);
      const blob = git("hash-object", "-w", "--no-filters", "--", ".git/twin-blob").trim();
      git("-c", "core.precomposeunicode=false", "update-index", "--add", "--cacheinfo", `100644,${blob},${name}`);
    },
    conflict: (path) => {
      git("checkout", "-q", "-b", "other");
      put(path, "from other\n");
      git("commit", "-q", "-am", "other");
      git("checkout", "-q", "main");
      put(path, "from main\n");
      git("commit", "-q", "-am", "main");
      gitCode("merge", "other");
    },
    hook: (name, script) => {
      const file = join(dir, ".git", "hooks", name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `#!/bin/sh\n${script}\n`);
      chmodSync(file, 0o755);
    },
  };
}

export function wrapIo(io, hook) {
  return { ...io, exec: async (cmd, args = [], opts = {}) => {
    const answer = await hook(cmd, args, opts);
    if (answer === undefined) return io.exec(cmd, args, opts);
    io.calls.push([cmd, args, opts]);
    return answer;
  } };
}

export function claimRoot(io, root) {
  return wrapIo(io, (cmd, args) => {
    if (basename(cmd) !== "git" || !args.includes("rev-parse") || !args.includes("--show-toplevel")) return undefined;
    return { code: 0, stdout: `${root}\n${args.includes("--absolute-git-dir") ? `${root}/.git\n` : ""}`, stderr: "" };
  });
}
