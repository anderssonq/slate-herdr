// The look before Apply and Pop (AC-D4-OP-5, R147 to R149): git overwrites an ignored file that stands where a stash adds one, so every path of
// the stash must be free. Only reads. Pure: io = { exec } is handed in, so Node tests run it on a real scratch repo.
import { QUIET } from "./changes.js";

// Paths of one command: far below the size macOS lets the arguments have.
const CHUNK = 200;
// Herdr cuts an output at 8 MiB with no error. Fewer characters than this are never that many bytes.
const MOST = 2500000;

// Prints the paths that are in the way: a path that is there, and a folder (it ends with "/") whose place a file or a link has.
const LOOK_SCRIPT = [
  'root="$1"; shift',
  "for path; do",
  '  at="$root/${path%/}"',
  '  if [ "$path" = "${path%/}" ]; then',
  '    if [ -e "$at" ] || [ -L "$at" ]; then printf "%s\\0" "$path"; fi',
  '  elif [ -L "$at" ] || { [ -e "$at" ] && [ ! -d "$at" ]; }; then printf "%s\\0" "$path"; fi',
  "done",
  "exit 0",
].join("\n");

const parts = (text) => text.split("\0").filter(Boolean);
// "a/b/c" -> ["a/", "a/b/"]
const foldersOf = (path) => [...path.matchAll(/\//g)].map((m) => path.slice(0, m.index + 1));

// The paths of the stash of `card` that are not free. Throws when one read is not whole: then nobody knows.
export async function pathsInTheWay(io, { root, on, target: { hash } }) {
  const read = async (cmd, args) => {
    const { code, stdout } = await io.exec(cmd, args, { on });
    // U+FFFD stands for bytes that are no text: that path cannot be looked at.
    if (code !== 0 || stdout.length > MOST || stdout.includes("�")) throw new Error("The files of the stash cannot be read");
    return stdout;
  };
  const git = (...args) => read("git", [...QUIET, "--literal-pathspecs", "-C", root, ...args]);
  const each = async (paths, ask) => {
    const found = [];
    for (let i = 0; i < paths.length; i += CHUNK) found.push(...parts(await ask(paths.slice(i, i + CHUNK))));
    return found;
  };
  // A stash has its base, its index and, when it holds untracked files, a third parent.
  const [base, , extra] = (await git("rev-parse", `${hash}^@`)).split("\n");
  const changed = parts(await git("diff-tree", "-r", "-z", "--name-only", "--no-renames", base, hash));
  const untracked = extra ? parts(await git("ls-tree", "-r", "-z", "--name-only", extra)) : [];

  const known = new Set(await each(changed, (paths) => git("ls-files", "-z", "--", ...paths)));
  const wanted = new Set(changed);
  const dirty = (await each(changed, (paths) => git("status", "--porcelain", "-z", "--untracked-files=no", "--no-renames", "--", ...paths)))
    .map((record) => record.slice(3)).filter((path) => wanted.has(path));

  // A file that is a link on the other side: git writes both next to it, under these names, over an ignored file too.
  const beside = changed.filter((path) => known.has(path)).flatMap((path) => [`${path}~Stashed changes`, `${path}~Updated upstream`]);
  const empty = [...changed.filter((path) => !known.has(path)), ...untracked, ...beside];
  const places = [...new Set(empty.flatMap(foldersOf)), ...empty];
  const there = await each(places, (paths) => read("sh", ["-c", LOOK_SCRIPT, "slate-herdr", root, ...paths]));
  return [...new Set([...dirty, ...there.map((path) => path.replace(/\/$/, ""))])];
}
