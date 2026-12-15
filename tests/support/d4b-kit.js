// d4b-kit.js: what the D4b tests share (compare, file history, GitHub reads). Scratch repos only; no assertion on product code.
// Import it after (or instead of) repo-kit.js: it imports it first, so no GIT_* variable and no user config reaches git.
//   when(iso, fn)                              run git with a fixed author and committer date
//   D(n)                                       "2024-01-NNT10:00:00Z", n = 1..28: dates that grow with n
//   chain(repo)                                five commits on main with files a.txt, b.txt, c.txt; -> { c1..c5 } (full hashes)
//   branchy(repo)                              chain + branch feat (f1, f2) from c3; main goes on to c5; -> { c1..c5, f1, f2 }
//   orphan(repo, name)                         a branch with its own root commit (unrelated history), back on main; -> its hash
//   shallowClone(repo, depth, { all })         a shallow clone (file:// URL) of repo; -> its folder
//   fastImport(repo, lines)                    many commits in one call (a .test uses it for 300+ commits)
//   body(name)                                 a text no other name shares (--follow takes similar files for copies)
//   HOSTILE                                    file names git accepts and a pathspec or a shell would not take literally
//   load(rel), sameCopy(name)                  import a repo file; byte copy check of lib/<name> in mods/sh-git
import "./repo-kit.js";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { scratchDir } from "./repo-kit.js";

process.env.LC_ALL = "C";

const root = new URL("../../", import.meta.url);
export async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const read = (rel) => readFileSync(new URL(rel, root), "utf8");
export const sameCopy = (name) => read(`mods/sh-git/${name}`) === read(`lib/${name}`);

export const D = (n) => `2024-01-${String(n).padStart(2, "0")}T10:00:00Z`;
export const when = (iso, fn) => {
  process.env.GIT_COMMITTER_DATE = iso;
  process.env.GIT_AUTHOR_DATE = iso;
  try { return fn(); } finally { delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE; }
};

const commitAll = (repo, n, subject) => {
  repo.git("add", "-A");
  when(D(n), () => repo.git("commit", "-q", "-m", subject));
  return repo.head();
};

// c1 a.txt "l1", b.txt "b1"; c2 a.txt +l2; c3 b.txt "b3", c.txt "c3"; c4 a.txt +l4, c.txt removed; c5 a.txt +l5.
// c1..c4: a.txt +2, b.txt +1 -1, and no c.txt (it came and went).
export function chain(repo) {
  const out = {};
  repo.put("a.txt", "l1\n"); repo.put("b.txt", "b1\n");
  out.c1 = commitAll(repo, 1, "c1");
  repo.put("a.txt", "l1\nl2\n");
  out.c2 = commitAll(repo, 2, "c2");
  repo.put("b.txt", "b3\n"); repo.put("c.txt", "c3\n");
  out.c3 = commitAll(repo, 3, "c3");
  repo.put("a.txt", "l1\nl2\nl4\n"); repo.rm("c.txt");
  out.c4 = commitAll(repo, 4, "c4");
  repo.put("a.txt", "l1\nl2\nl4\nl5\n");
  out.c5 = commitAll(repo, 5, "c5");
  return out;
}

// feat leaves main at c3 and adds f1 (f.txt) and f2 (f.txt, a.txt untouched); main goes on to c4, c5.
export function branchy(repo) {
  const out = {};
  repo.put("a.txt", "l1\n"); repo.put("b.txt", "b1\n");
  out.c1 = commitAll(repo, 1, "c1");
  repo.put("a.txt", "l1\nl2\n");
  out.c2 = commitAll(repo, 2, "c2");
  repo.put("b.txt", "b3\n");
  out.c3 = commitAll(repo, 3, "c3");
  repo.git("checkout", "-q", "-b", "feat");
  repo.put("f.txt", "f1\n");
  out.f1 = commitAll(repo, 10, "f1");
  repo.put("f.txt", "f1\nf2\n");
  out.f2 = commitAll(repo, 11, "f2");
  repo.git("checkout", "-q", "main");
  repo.put("a.txt", "l1\nl2\nl4\n");
  out.c4 = commitAll(repo, 4, "c4");
  repo.put("a.txt", "l1\nl2\nl4\nl5\n");
  out.c5 = commitAll(repo, 5, "c5");
  return out;
}

export function orphan(repo, name = "lone") {
  repo.git("checkout", "-q", "--orphan", name);
  repo.git("rm", "-rf", "-q", "--ignore-unmatch", ".");
  repo.put("lone.txt", "alone\n");
  repo.git("add", "-A");
  when(D(20), () => repo.git("commit", "-q", "-m", "lone root"));
  const hash = repo.head();
  repo.git("checkout", "-q", "-f", "main");
  return hash;
}

// `all`: every branch comes, each cut at `depth` (the default is the one branch HEAD names).
export function shallowClone(repo, depth = 1, { all = false } = {}) {
  const dir = join(scratchDir("d4b-shallow-"), "clone");
  execFileSync("git", ["clone", "-q", "--depth", String(depth), ...(all ? ["--no-single-branch"] : []), "--no-local", `file://${repo.dir}`, dir], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return dir;
}

// Lines are `commit` blocks of git fast-import; the caller builds them. The branch is reset to its last commit.
export function fastImport(repo, input) {
  execFileSync("git", ["-C", repo.dir, "fast-import", "--quiet", "--force"], { input });
  repo.git("reset", "-q", "--hard", "main");
}

// A text of `lines` lines that no other name shares: git's --follow finds a copy when two files look alike, and a test of names must not.
export const body = (name, lines = 12) => `${Array.from({ length: lines }, (_, k) => createHash("sha1").update(`${name}:${k}`).digest("hex")).join("\n")}\n`;

// Names git takes and a pathspec, a shell or a parser might not: a leading "-", spaces, quotes, a newline, pathspec magic, a glob.
export const HOSTILE = ["-rf.txt", "two words.txt", "q\"uote'.txt", "new\nline.txt", ":(top)magic.txt", "*.txt", "tab\there.txt", "$(touch x).txt", "é中.txt"];
