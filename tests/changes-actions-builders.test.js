// The Changes builders (AC16 names, AC18, AC19, AC22, AC23, AC24; critical: data and access): the exact step list of
// every cell of the plan's row table, a name matrix that no path can escape, no deleting or forcing argument, the
// safe-path rules and the Trash target. Written from the spec and the plan's `changes-actions.js` contract and its
// binding argument arrays. The module loads lazily, so a missing export fails one test, not the file.
import { test } from "node:test";
import assert from "node:assert/strict";

const api = () => import("../lib/changes-actions.js");

const ROOT = "/work/repo";
// The HEAD commit a read gives; null is a repo with no commit yet.
const HEAD = "1f".repeat(20);
const ON = "build-box";
const G = ["-C", ROOT, "--literal-pathspecs"];

// The plan's arrays S1, U1, U2, U3, W1, T1, word for word.
const S1 = (path) => ({ kind: "git", args: [...G, "add", "--", path] });
const U1 = (path) => ({ kind: "git", args: [...G, "restore", "--source=HEAD", "--staged", "--", path] });
const U2 = (from, path) => ({ kind: "git", args: [...G, "restore", "--source=HEAD", "--staged", "--", from, path] });
const U3 = (path) => ({ kind: "git", args: [...G, "rm", "--cached", "--", path] });
const W1 = (path) => ({ kind: "git", args: [...G, "restore", "--worktree", "--", path] });
const T1 = (path) => ({ kind: "trash", abs: `${ROOT}/${path}` });

// Inputs are frozen: a builder that writes into the row or the options throws here.
const rowOf = (xy, path, from = null) => Object.freeze({ path, from, xy });
const optsOf = (head, on, onDisk) => Object.freeze({ head, on, onDisk });
const show = (value) => (value === undefined ? "undefined" : JSON.stringify(value));

const PATH = "notes/plan v2.md";
const FROM = "notes/old plan.md";
const FOLDER = "notes/drafts/";

// The plan's row table, one entry per XY pair. `head`: the HEAD states the cell exists in (a modified, deleted,
// renamed or copied row needs a HEAD). `disk`: the onDisk values the cell can have. Each expectation takes
// (path, from, onDisk) and gives the exact step list, or null.
const when = (yes, steps) => (yes ? steps : null);
const trashIf = (onDisk, path) => (onDisk ? [T1(path)] : []);
const ROWS = [];
const add = (cls, xys, cell) => { for (const xy of xys) ROWS.push({ cls, xy, ...cell(xy) }); };

add("modified", [" M", " T", "M ", "T ", "MM", "MT", "TM", "TT"], (xy) => ({
  head: [HEAD], disk: [true],
  stage: (p) => when(xy[1] !== " ", [S1(p)]),
  unstage: (p) => when(xy[0] !== " ", [U1(p)]),
  discard: (p) => [U1(p), W1(p)],
  remote: (p) => [U1(p), W1(p)],
}));
add("deleted", [" D", "D ", "MD", "TD"], (xy) => ({
  head: [HEAD], disk: [false],
  stage: (p) => when(xy[1] !== " ", [S1(p)]),
  unstage: (p) => when(xy[0] !== " ", [U1(p)]),
  discard: (p) => [U1(p), W1(p)],
  remote: (p) => [U1(p), W1(p)],
}));
add("added", ["A ", "AM", "AT", "AD", " A"], (xy) => ({
  head: [HEAD], disk: xy === "A " ? [true, false] : [xy[1] !== "D"],
  stage: (p) => when(xy[1] !== " ", [S1(p)]),
  unstage: (p) => when(xy !== " A", [U1(p)]),
  discard: (p, _f, onDisk) => [U1(p), ...trashIf(onDisk, p)],
  remote: () => null,
}));
add("added", ["A ", "AD", " A"], (xy) => ({
  head: [null], disk: xy === "A " ? [true, false] : [xy[1] !== "D"],
  stage: (p) => when(xy[1] !== " ", [S1(p)]),
  unstage: (p) => when(xy !== " A", [U3(p)]),
  discard: (p, _f, onDisk) => [U3(p), ...trashIf(onDisk, p)],
  remote: () => null,
}));
add("added", ["AM", "AT"], () => ({
  head: [null], disk: [true],
  stage: (p) => [S1(p)],
  unstage: (p) => [S1(p), U3(p)],
  discard: (p) => [S1(p), U3(p), T1(p)],
  remote: () => null,
}));
add("renamed", ["R ", "RM", "RT", "RD"], (xy) => ({
  head: [HEAD], disk: xy === "R " ? [true, false] : [xy[1] !== "D"], from: true,
  stage: (p) => when(xy[1] !== " ", [S1(p)]),
  unstage: (p, f) => [U2(f, p)],
  discard: (p, f, onDisk) => [U2(f, p), W1(f), ...trashIf(onDisk, p)],
  remote: () => null,
}));
add("copied", ["C ", "CM", "CT", "CD"], (xy) => ({
  head: [HEAD], disk: xy === "C " ? [true, false] : [xy[1] !== "D"], from: true,
  stage: (p) => when(xy[1] !== " ", [S1(p)]),
  unstage: (p) => [U1(p)],
  discard: (p, _f, onDisk) => [U1(p), ...trashIf(onDisk, p)],
  remote: () => null,
}));
add("untracked", ["??"], () => ({
  head: [HEAD, null], disk: [true],
  stage: (p) => [S1(p)],
  unstage: () => null,
  discard: (p) => [T1(p)],
  remote: () => null,
}));
add("conflict", ["DD", "AU", "UD", "UA", "DU", "AA", "UU"], () => ({
  head: [HEAD, null], disk: [true, false],
  stage: () => null, unstage: () => null, discard: () => null, remote: () => null,
}));

// ---- The exact step list of every cell (AC18, AC22, AC24; plan `### The exact argument arrays`) ----

for (const cell of ROWS) {
  const from = cell.from ? FROM : null;
  for (const head of cell.head) {
    const where = head ? "HEAD" : "no commit";
    test(`AC22 ${cell.cls} ${show(cell.xy)}, ${where}: stageSteps and unstageSteps, exact`, async () => {
      const { stageSteps, unstageSteps } = await api();
      const row = rowOf(cell.xy, PATH, from);
      assert.deepEqual(stageSteps(ROOT, row), cell.stage(PATH, from), "stage");
      assert.deepEqual(unstageSteps(ROOT, row, head), cell.unstage(PATH, from), "unstage");
    });
    for (const onDisk of cell.disk) {
      test(`AC18 AC24 ${cell.cls} ${show(cell.xy)}, ${where}, file ${onDisk ? "on disk" : "not on disk"}: discardSteps local and remote, exact`, async () => {
        const { discardSteps } = await api();
        const row = rowOf(cell.xy, PATH, from);
        assert.deepEqual(discardSteps(ROOT, row, optsOf(head, null, onDisk)), cell.discard(PATH, from, onDisk), "local");
        assert.deepEqual(discardSteps(ROOT, row, optsOf(head, ON, onDisk)), cell.remote(PATH, from, onDisk), `on ${ON}`);
      });
    }
  }
}

for (const head of [HEAD, null]) {
  test(`AC19 folder "?? ${FOLDER}", ${head ? "HEAD" : "no commit"}: Stage adds the folder with its /, no Unstage, no Discard local or remote`, async () => {
    const { stageSteps, unstageSteps, discardSteps } = await api();
    const row = rowOf("??", FOLDER);
    assert.deepEqual(stageSteps(ROOT, row), [S1(FOLDER)]);
    assert.equal(unstageSteps(ROOT, row, head), null);
    assert.equal(discardSteps(ROOT, row, optsOf(head, null, true)), null);
    assert.equal(discardSteps(ROOT, row, optsOf(head, ON, true)), null);
  });
}

// ---- Unknown input (lesson 6): a pair outside the table gives no command ----

const UNKNOWN = [" R", " C", "!!", "XX", "", undefined];

for (const xy of UNKNOWN) {
  test(`AC22 unknown XY ${show(xy)}: all three builders give null, with HEAD and with no commit, local and remote`, async () => {
    const { stageSteps, unstageSteps, discardSteps } = await api();
    const row = rowOf(xy, PATH, FROM);
    assert.equal(stageSteps(ROOT, row), null, "stage");
    for (const head of [HEAD, null]) {
      assert.equal(unstageSteps(ROOT, row, head), null, `unstage, head ${head}`);
      for (const on of [null, ON]) assert.equal(discardSteps(ROOT, row, optsOf(head, on, true)), null, `discard, head ${head}, on ${on}`);
    }
  });
}

test("AC22 control for the unknown pairs: \" M\" stages and discards, \"M \" unstages", async () => {
  const { stageSteps, unstageSteps, discardSteps } = await api();
  assert.deepEqual(stageSteps(ROOT, rowOf(" M", PATH)), [S1(PATH)]);
  assert.deepEqual(discardSteps(ROOT, rowOf(" M", PATH), optsOf(HEAD, null, true)), [U1(PATH), W1(PATH)]);
  assert.deepEqual(unstageSteps(ROOT, rowOf("M ", PATH), HEAD), [U1(PATH)]);
});

// ---- The name matrix (AC16 names; AC22) ----

const NFC = "ñandú.md".normalize("NFC");
const NFD = "ñandú.md".normalize("NFD");
const NAMES = ["a.txt", "a.txt.bak", "A.txt", "*.txt", "a?.txt", "[ab].txt", ":(top)x", ":/x", "with space.txt",
  "it's \"quoted\".txt", "$(x)", "-rf", "--force", "line\nbreak.txt", NFC, NFD, "sub dir/-rf", "a..b", "..a"];

const FORCE = ["--force", "--hard", "--no-verify"];
const WORDS = ["reset", "clean", "checkout", "stash"];

// Every output of every builder over the matrix: { label, cls, path, from, steps } with steps not null.
async function outputs() {
  const { stageSteps, unstageSteps, discardSteps } = await api();
  const out = [];
  NAMES.forEach((path, i) => {
    const other = NAMES[(i + 1) % NAMES.length];
    for (const cell of ROWS) {
      const from = cell.from ? other : null;
      const row = rowOf(cell.xy, path, from);
      const push = (label, steps) => { if (steps !== null) out.push({ label: `${label} ${cell.cls} ${show(cell.xy)} ${show(path)}`, cls: cell.cls, path, from, steps }); };
      push("stage", stageSteps(ROOT, row));
      for (const head of cell.head) {
        push(`unstage (head ${head})`, unstageSteps(ROOT, row, head));
        for (const onDisk of [true, false]) {
          for (const on of [null, ON]) push(`discard (head ${head}, on ${on}, onDisk ${onDisk})`, discardSteps(ROOT, row, optsOf(head, on, onDisk)));
        }
      }
    }
    // The folder entry of the same name ("?? <name>/"): only Stage may give steps.
    const folder = rowOf("??", `${path}/`);
    const pushFolder = (label, steps) => { if (steps !== null) out.push({ label: `${label} folder ${show(`${path}/`)}`, cls: "folder", path: `${path}/`, from: null, steps }); };
    pushFolder("stage", stageSteps(ROOT, folder));
    for (const head of [HEAD, null]) {
      pushFolder(`unstage (head ${head})`, unstageSteps(ROOT, folder, head));
      for (const on of [null, ON]) pushFolder(`discard (head ${head}, on ${on}, onDisk true)`, discardSteps(ROOT, folder, optsOf(head, on, true)));
    }
  });
  return out;
}

test("AC22 matrix: the builders give steps for every name (the matrix is not empty)", async () => {
  const out = await outputs();
  for (const name of NAMES) {
    for (const cls of ["modified", "deleted", "added", "renamed", "copied", "untracked"]) {
      assert.ok(out.some((o) => o.path === name && o.cls === cls), `${show(name)} ${cls} has steps`);
    }
    assert.ok(out.some((o) => o.path === `${name}/` && o.cls === "folder"), `${show(name)}/ folder has Stage steps`);
  }
});

test("AC16 AC22 matrix: every name gives the plan's exact arrays in every cell", async () => {
  const { stageSteps, unstageSteps, discardSteps } = await api();
  NAMES.forEach((path, i) => {
    const other = NAMES[(i + 1) % NAMES.length];
    for (const cell of ROWS) {
      const from = cell.from ? other : null, row = rowOf(cell.xy, path, from), l = `${cell.cls} ${show(cell.xy)} ${show(path)}`;
      assert.deepEqual(stageSteps(ROOT, row), cell.stage(path, from), `stage ${l}`);
      for (const head of cell.head) {
        assert.deepEqual(unstageSteps(ROOT, row, head), cell.unstage(path, from), `unstage ${l} ${head}`);
        for (const onDisk of cell.disk) {
          assert.deepEqual(discardSteps(ROOT, row, optsOf(head, null, onDisk)), cell.discard(path, from, onDisk), `discard ${l} ${head} ${onDisk}`);
          assert.deepEqual(discardSteps(ROOT, row, optsOf(head, ON, onDisk)), cell.remote(path, from, onDisk), `remote ${l} ${head} ${onDisk}`);
        }
      }
    }
    assert.deepEqual(stageSteps(ROOT, rowOf("??", `${path}/`)), [S1(`${path}/`)], `folder ${show(path)}`);
  });
});

test("AC22 matrix: each step is a git step or a Trash step, and a git step is an array of strings", async () => {
  for (const { label, steps } of await outputs()) {
    assert.ok(Array.isArray(steps) && steps.length > 0, label);
    for (const step of steps) {
      assert.ok(step.kind === "git" || step.kind === "trash", `${label}: kind ${step.kind}`);
      if (step.kind === "git") assert.ok(Array.isArray(step.args) && step.args.every((a) => typeof a === "string"), label);
    }
  }
});

test("AC16 AC22 matrix: every git step starts with -C <root> --literal-pathspecs and has one --, then each path as one whole argument", async () => {
  for (const { label, path, from, steps } of await outputs()) {
    for (const { kind, args } of steps) {
      if (kind !== "git") continue;
      assert.deepEqual(args.slice(0, 3), G, label);
      assert.ok(["add", "restore", "rm"].includes(args[3]), `${label}: sub-command ${show(args[3])}`);
      assert.equal(args.filter((a) => a === "--").length, 1, `${label}: one -- in ${show(args)}`);
      const after = args.slice(args.indexOf("--") + 1);
      assert.ok(after.length >= 1, `${label}: a path after --`);
      // Exact code units: a path that was normalized, split or joined is not equal.
      for (const a of after) assert.ok(a === path || (from !== null && a === from), `${label}: ${show(a)} is not a whole path of the row`);
    }
  }
});

test("AC16 AC22 matrix: no argument before -- equals or holds a path of the row", async () => {
  for (const { label, path, from, steps } of await outputs()) {
    for (const { kind, args } of steps) {
      if (kind !== "git") continue;
      for (const a of args.slice(0, args.indexOf("--"))) {
        for (const p of [path, from].filter((x) => x !== null)) assert.equal(a.includes(p), false, `${label}: ${show(a)} holds ${show(p)}`);
      }
    }
  }
});

test("AC18 AC22 matrix: no step holds a force, hard, no-verify, -f or -c argument, nor reset, clean, checkout, stash, core.hooksPath", async () => {
  for (const { label, steps } of await outputs()) {
    for (const { kind, args } of steps) {
      if (kind !== "git") continue;
      // The paths after -- are names, not options: --force and -rf are file names there.
      for (const a of args.slice(0, args.indexOf("--"))) {
        assert.equal(FORCE.some((f) => a === f || a.startsWith(`${f}=`)), false, `${label}: ${show(a)}`);
        // Any --force… option (update-index --force-remove too).
        assert.equal(a.startsWith("--force"), false, `${label}: ${show(a)}`);
        assert.equal(/^-[A-Za-z]*f/.test(a), false, `${label}: short -f in ${show(a)}`);
        assert.equal(/^-[A-Za-z]*c/.test(a), false, `${label}: -c in ${show(a)}`);
        assert.equal(WORDS.includes(a), false, `${label}: ${show(a)}`);
        assert.equal(a.includes("hooksPath"), false, `${label}: ${show(a)}`);
      }
    }
  }
});

test("AC22 matrix: a --source argument is exactly --source=HEAD, and no -s", async () => {
  for (const { label, steps } of await outputs()) {
    for (const { kind, args } of steps) {
      if (kind !== "git") continue;
      for (const a of args.slice(0, args.indexOf("--"))) {
        if (a.startsWith("--source")) assert.equal(a, "--source=HEAD", label);
        assert.notEqual(a, "-s", label);
      }
    }
  }
});

test("AC18 matrix: rm is always followed by --cached", async () => {
  let seen = 0;
  for (const { label, steps } of await outputs()) {
    for (const { kind, args } of steps) {
      if (kind !== "git") continue;
      const before = args.slice(0, args.indexOf("--"));
      before.forEach((a, i) => { if (a === "rm") { seen++; assert.equal(before[i + 1], "--cached", `${label}: ${show(args)}`); } });
    }
  }
  assert.ok(seen > 0, "the matrix has rm steps (added rows with no commit)");
});

test("AC18 matrix: no step holds --staged and --worktree together (nor -S with -W)", async () => {
  for (const { label, steps } of await outputs()) {
    for (const { kind, args } of steps) {
      if (kind !== "git") continue;
      const before = args.slice(0, args.indexOf("--"));
      const staged = before.includes("--staged") || before.includes("-S");
      const worktree = before.includes("--worktree") || before.includes("-W");
      assert.equal(staged && worktree, false, `${label}: ${show(args)}`);
    }
  }
});

test("AC25 matrix: no write step holds --no-optional-locks", async () => {
  for (const { label, steps } of await outputs()) {
    for (const { kind, args } of steps) if (kind === "git") assert.equal(args.includes("--no-optional-locks"), false, label);
  }
});

test("AC18 matrix: --worktree only for the path of a modified or deleted row and for the from of a renamed row", async () => {
  let seen = 0;
  for (const { label, cls, path, from, steps } of await outputs()) {
    for (const { kind, args } of steps) {
      if (kind !== "git" || !args.includes("--worktree")) continue;
      seen++;
      assert.ok(["modified", "deleted", "renamed"].includes(cls), `${label}: --worktree in a ${cls} row`);
      assert.deepEqual(args.slice(args.indexOf("--") + 1), [cls === "renamed" ? from : path], label);
    }
  }
  assert.ok(seen > 0, "the matrix has --worktree steps");
});

test("AC17 matrix: the from of a copied row is in no step of any builder", async () => {
  let seen = 0;
  for (const { label, cls, from, steps } of await outputs()) {
    if (cls !== "copied") continue;
    seen++;
    for (const step of steps) {
      if (step.kind === "git") assert.equal(step.args.includes(from), false, `${label}: ${show(step.args)}`);
      else assert.notEqual(step.abs, `${ROOT}/${from}`, label);
    }
  }
  assert.ok(seen > 0, "the matrix has copied rows");
});

test("AC19 AC23 matrix: every Trash target is <root>/<path> of the row's path and never ends with /", async () => {
  let seen = 0;
  for (const { label, path, steps } of await outputs()) {
    for (const step of steps) {
      if (step.kind !== "trash") continue;
      seen++;
      assert.equal(step.abs, `${ROOT}/${path}`, label);
      assert.equal(step.abs.endsWith("/"), false, label);
    }
  }
  assert.ok(seen > 0, "the matrix has Trash steps");
});

test("AC24 matrix: with on set no step list holds a Trash step", async () => {
  for (const { label, steps } of await outputs()) {
    if (!label.includes(`on ${ON}`)) continue;
    assert.equal(steps.some((s) => s.kind === "trash"), false, label);
  }
});

test("AC18 matrix: a Trash step is always the last step", async () => {
  for (const { label, steps } of await outputs()) {
    const at = steps.findIndex((s) => s.kind === "trash");
    if (at >= 0) assert.equal(at, steps.length - 1, label);
  }
});

// ---- AC24: the remote rules, named ----

for (const [cls, xy, from] of [["untracked", "??", null], ["added", "A ", null], ["added", "AM", null], ["copied", "C ", FROM], ["renamed", "R ", FROM]]) {
  test(`AC24 with on set, Discard of ${cls} ${show(xy)} is null (on disk or not, with HEAD or not)`, async () => {
    const { discardSteps } = await api();
    for (const head of [HEAD, null]) {
      for (const onDisk of [true, false]) assert.equal(discardSteps(ROOT, rowOf(xy, PATH, from), optsOf(head, ON, onDisk)), null, `head ${head}, onDisk ${onDisk}`);
    }
  });
}

test("AC24 with on set, the tracked Discard is the same two git steps as on the local machine", async () => {
  const { discardSteps } = await api();
  for (const xy of [" M", "MM", " D", "MD"]) {
    const row = rowOf(xy, PATH);
    const local = discardSteps(ROOT, row, optsOf(HEAD, null, xy[1] !== "D"));
    assert.deepEqual(local, [U1(PATH), W1(PATH)], `local ${xy}`);
    assert.deepEqual(discardSteps(ROOT, row, optsOf(HEAD, ON, xy[1] !== "D")), local, `on ${ON} ${xy}`);
  }
});

// ---- AC23: safe paths and the Trash target ----

const UNSAFE = ["", "/etc/hosts", "/work/repo/a.txt", "a\0b", "..", "a/../b", "../x", "x/..", "./../x"];
const ALLOWED = ["a..b", "..a", "notes/a..b.md", "notes/..a"];

for (const path of UNSAFE) {
  test(`AC23 safePath is false and every builder gives null for ${show(path)}`, async () => {
    const { safePath, stageSteps, unstageSteps, discardSteps } = await api();
    assert.equal(safePath(path), false);
    assert.equal(stageSteps(ROOT, rowOf(" M", path)), null, "stage");
    assert.equal(stageSteps(ROOT, rowOf("??", path)), null, "stage untracked");
    for (const head of [HEAD, null]) {
      assert.equal(unstageSteps(ROOT, rowOf("M ", path), head), null, `unstage, head ${head}`);
      assert.equal(unstageSteps(ROOT, rowOf("A ", path), head), null, `unstage added, head ${head}`);
      assert.equal(discardSteps(ROOT, rowOf(" M", path), optsOf(head, null, true)), null, `discard, head ${head}`);
      assert.equal(discardSteps(ROOT, rowOf("??", path), optsOf(head, null, true)), null, `discard untracked, head ${head}`);
      assert.equal(discardSteps(ROOT, rowOf("A ", path), optsOf(head, null, true)), null, `discard added, head ${head}`);
    }
  });
}

for (const from of ["", "/etc/hosts", "a\0b", "../x", "a/../b", null, undefined]) {
  test(`AC23 a renamed row whose from is ${show(from)} gives null from unstageSteps and discardSteps`, async () => {
    const { unstageSteps, discardSteps } = await api();
    // Built by hand so an undefined from stays undefined (rowOf defaults it to null).
    const row = Object.freeze({ path: PATH, from, xy: "R " });
    assert.equal(unstageSteps(ROOT, row, HEAD), null);
    assert.equal(discardSteps(ROOT, row, optsOf(HEAD, null, true)), null);
  });
}

test("AC23 safePath is false for a value that is not a string", async () => {
  const { safePath } = await api();
  for (const value of [undefined, null, 42, ["a.txt"], { path: "a.txt" }]) assert.equal(safePath(value), false, show(value));
});

for (const path of ALLOWED) {
  test(`AC23 ${show(path)} is a safe path: safePath is true and the builders give the plan's arrays`, async () => {
    const { safePath, stageSteps, unstageSteps, discardSteps } = await api();
    assert.equal(safePath(path), true);
    assert.deepEqual(stageSteps(ROOT, rowOf(" M", path)), [S1(path)]);
    assert.deepEqual(unstageSteps(ROOT, rowOf("M ", path), HEAD), [U1(path)]);
    assert.deepEqual(discardSteps(ROOT, rowOf(" M", path), optsOf(HEAD, null, true)), [U1(path), W1(path)]);
    assert.deepEqual(discardSteps(ROOT, rowOf("??", path), optsOf(HEAD, null, true)), [T1(path)]);
  });
}

test("AC23 trashTarget gives <root>/<path> for a safe path", async () => {
  const { trashTarget } = await api();
  assert.equal(trashTarget(ROOT, "notes/plan v2.md"), "/work/repo/notes/plan v2.md");
  assert.equal(trashTarget(ROOT, "-rf"), "/work/repo/-rf");
  assert.equal(trashTarget(ROOT, "a..b"), "/work/repo/a..b");
  assert.equal(trashTarget(ROOT, NFD), `/work/repo/${NFD}`);
});

test("AC23 trashTarget gives null for an unsafe path", async () => {
  const { trashTarget } = await api();
  for (const path of [...UNSAFE, undefined, null]) assert.equal(trashTarget(ROOT, path), null, show(path));
});

test("AC19 AC23 trashTarget gives null for a path that ends with /", async () => {
  const { trashTarget } = await api();
  for (const path of [FOLDER, "dir/", "a b/"]) assert.equal(trashTarget(ROOT, path), null, show(path));
});

test("AC23 trashTarget gives null for a root that is not absolute", async () => {
  const { trashTarget } = await api();
  for (const root of ["work/repo", "./repo", "", undefined, null]) assert.equal(trashTarget(root, "a.txt"), null, show(root));
  // Control: the same path under an absolute root.
  assert.equal(trashTarget("/r", "a.txt"), "/r/a.txt");
});
