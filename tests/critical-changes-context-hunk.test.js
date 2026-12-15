// AC-D2-CTX-3 [critical: data]: the hunk that is picked, staged and unstaged with context open (some gaps, or the whole file) is EXACTLY the one it
// is with the gaps closed. The module is driven through mods/sh-changes/main.js (tests/support/d2c-kit.js) on real scratch repos; for every file,
// every hunk, every direction and three states of the view (closed, some gaps open, the whole file) the index and the work tree are compared
// byte for byte with what plain `git apply --cached` (-R to unstage) of that hunk gives in a copy of the same repo. The expected bytes are made
// by git in the copy, never by the code under test; the work tree, HEAD, the modes and every other index entry must not move.
// ASSUMPTIONS: the ids and row words of the header of tests/support/d2c-kit.js; a pick is a press on a title row of the list (on_item_click);
//   the Button `diff-hunk-pill` runs the write; the title of the picked hunk says "Hunk i of n" in every state, and the titles name the same lines.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  mount, put, doc, scratchDir, openFile, click, key, pressTitle, pressGap, titlesOf, gapsOfView, hunkNo, noErrors, applies, world, indexBlob, byId, need, textOf, settle,
} from "./support/d2c-kit.js";
import { cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

// ---- the corpus: base (committed), idx (staged, optional), work ----

const repeated = (edits) => {
  const lines = [];
  for (let copy = 0; copy < 4; copy++) for (let i = 0; i < 12; i++) lines.push(edits.includes(copy) && i === 6 ? "changed here" : `para line ${String(i).padStart(2, "0")}`);
  return lines.join("\n") + "\n";
};

const CORPUS = {
  "many.txt": { base: doc(120), work: doc(120, { 3: "changed 03", 20: "changed 20", 40: "changed 40", 41: "changed 41", 80: "changed 80", 117: "changed 117" }) },
  "shapes.txt": { base: doc(110), work: doc(110, { 30: ["line 30", "inserted a", "inserted b"], 70: null, 71: null, 100: "changed 100" }) },
  "nonl.txt": { base: doc(100, {}, { eof: false }), work: doc(100, { 10: "changed 10", 60: "changed 60", 100: "changed 100" }, { eof: false }) },
  "crlf.txt": { base: doc(100, {}, { eol: "\r\n" }), work: doc(100, { 8: "changed 08", 50: "changed 50", 100: "changed 100" }, { eol: "\r\n" }) },
  "tabs.txt": { base: doc(100, { 20: "\tindented\tline" }), work: doc(100, { 20: "\tindented\tline", 5: "\tnew\ttab", 55: "x\t", 90: "\t\tdeep" }) },
  "dup.txt": { base: repeated([]), work: repeated([1, 3]) },
  "dir with space/m.txt": { base: doc(90), idx: doc(90, { 10: "staged 10", 80: "staged 80" }), work: doc(90, { 10: "staged 10", 80: "staged 80", 40: "worktree 40", 60: "worktree 60" }) },
  "gaps.txt": { base: doc(200), work: doc(200, { 10: "changed 10", 57: "changed 57", 104: "changed 104", 152: "changed 152", 198: "changed 198" }) },
  "diffy.txt": { base: doc(70, { 20: "", 21: "@@ -1,2 +3,4 @@ fake", 22: "--- a/x", 23: "+++ b/x" }), work: doc(70, { 20: "", 21: "@@ -1,2 +3,4 @@ fake", 22: "--- a/x", 23: "+++ b/x", 5: "changed 05", 60: "changed 60" }) },
};

// ---- the control: plain git in a copy ----

const git = (dir, ...args) => execFileSync("git", ["--no-optional-locks", "-C", dir, ...args], { maxBuffer: 1 << 26, encoding: "utf8" });

// The hunks of `git diff` as separate patches: the header, then one hunk each.
function splitPatch(patch) {
  const lines = patch.split("\n");
  const at = lines.map((l, i) => (l.startsWith("@@ ") ? i : -1)).filter((i) => i >= 0);
  const header = lines.slice(0, at[0]).join("\n") + "\n";
  return at.map((from, k) => header + lines.slice(from, at[k + 1] ?? lines.length).join("\n").replace(/\n*$/, "\n"));
}

// What plain git leaves in the index when hunk `n` of `path` is applied: the whole index (ls-files -s) in a copy of the repo.
function expectedIndex(repo, path, staged, n) {
  const copy = scratchDir("d2c-copy-");
  execFileSync("cp", ["-R", `${repo.dir}/.`, copy]);
  const patches = splitPatch(git(copy, "diff", ...(staged ? ["--cached"] : []), "--", path));
  const file = join(scratchDir("d2c-patch-"), "one.patch");
  writeFileSync(file, patches[n]);
  git(copy, "apply", "--cached", "--whitespace=nowarn", ...(staged ? ["-R"] : []), file);
  const index = git(copy, "ls-files", "-s", "-z").split("\0").filter(Boolean);
  const entry = index.find((e) => e.endsWith(`\t${path}`));
  // The bytes git left in the copy, to compare with the bytes the module left (not the module's index with itself).
  const blob = entry ? execFileSync("git", ["-C", copy, "cat-file", "blob", entry.split(" ")[1]], { maxBuffer: 1 << 26 }) : Buffer.alloc(0);
  return { index, blob, count: patches.length };
}

// ---- the drive ----

// "pick-then-some" and "pick-then-all": the hunk is picked with the gaps closed, then the gaps are opened, then it is staged (R159 C3).
const STATES = ["closed", "some", "all", "pick-then-some", "pick-then-all"];

async function setState(m, state) {
  if (state === "some") {
    await m.until(() => gapsOfView(m).length > 0 || titlesOf(m).length > 0);
    if (gapsOfView(m).length) {
      await pressGap(m, 0);
      if (gapsOfView(m).length > 1) await pressGap(m, gapsOfView(m).length - 1);
    }
  } else if (state === "all") {
    await m.until(() => byId(m, "diff-whole"));
    click(m, "diff-whole");
    await m.until(() => gapsOfView(m).length === 0);
  }
}

async function run(direction) {
  const staged = direction === "unstage";
  const files = Object.fromEntries(Object.entries(CORPUS).map(([p, c]) => [p, c.base]));
  const m = await mount({
    setup: {
      files,
      edit: (repo) => {
        for (const [p, c] of Object.entries(CORPUS)) {
          if (staged) { put(repo, p, c.idx ?? c.work); repo.git("add", "--", p); put(repo, p, c.work); } else {
            if (c.idx) { put(repo, p, c.idx); repo.git("add", "--", p); }
            put(repo, p, c.work);
          }
        }
      },
    },
    first: "many.txt",
  });
  const saved = readFileSync(join(m.repo.dir, ".git", "index"));
  const section = staged ? "staged" : "not-staged";
  let done = 0;
  for (const path of Object.keys(CORPUS)) {
    let lines = null;
    const total = expectedIndex(m.repo, path, staged, 0).count;
    for (let n = 0; n < total; n++) {
      writeFileSync(join(m.repo.dir, ".git", "index"), saved);
      const control = expectedIndex(m.repo, path, staged, n), expected = control.index;
      for (const state of STATES) {
        writeFileSync(join(m.repo.dir, ".git", "index"), saved);
        await m.view.refresh(m.cx);
        const before = world(m.repo);
        const mark = applies(m).length;
        await openFile(m, path, section);
        await m.until(() => titlesOf(m).length === total);
        if (lines === null) lines = titlesOf(m).map((t) => t.line);
        const late = state.startsWith("pick-then-");
        if (late) pressTitle(m, n);
        await setState(m, late ? state.slice(10) : state);
        assert.deepEqual(titlesOf(m).map((t) => t.line), lines, `${direction} ${path} hunk ${n + 1} ${state}: the titles name the same lines as with the gaps closed`);
        if (!late) pressTitle(m, n);
        assert.equal(hunkNo(m), n + 1, `${direction} ${path} ${state}: the title says Hunk ${n + 1} of ${total}`);
        assert.equal(titlesOf(m).filter((t) => t.picked).length, 1);
        // The Button of the diff header (not any other text of the view that says the same).
        const tree = m.draw(), pill = need(m, "diff-hunk-pill", tree);
        assert.equal(textOf(m, pill), staged ? "Unstage hunk" : "Stage hunk");
        assert.ok(m.k.walk(need(m, "diff-header", tree)).includes(pill), "it sits in the header of the diff");
        click(m, "diff-hunk-pill");
        const ok = await m.until(() => applies(m).length === mark + 1 && JSON.stringify(m.repo.index()) === JSON.stringify(expected), 8000);
        const after = world(m.repo);
        assert.ok(ok, `${direction} ${path} hunk ${n + 1} ${state}: the index is what plain git apply gives.\n got ${JSON.stringify(m.repo.index())}\n want ${JSON.stringify(expected)}`);
        assert.equal(applies(m).length, mark + 1, "one apply");
        assert.deepEqual(after.files, before.files, `${direction} ${path} hunk ${n + 1} ${state}: the work tree, byte for byte, with its modes`);
        assert.equal(after.head, before.head, "HEAD");
        assert.deepEqual(indexBlob(m.repo, path) ?? Buffer.alloc(0), control.blob, `${direction} ${path} hunk ${n + 1} ${state}: the bytes of the index blob are the bytes git left in the copy`);
        done += 1;
        await m.until(() => true);
      }
    }
  }
  noErrors();
  return done;
}

test("AC-D2-CTX-3 [critical] Stage hunk with the gaps closed, some open and the whole file: the index is exactly what plain git apply --cached of that hunk gives", async () => {
  const done = await run("stage");
  assert.ok(done >= 5 * 20, `many cases ran: ${done}`);
});

test("AC-D2-CTX-3 [critical] Unstage hunk with the gaps closed, some open and the whole file: the index is exactly what plain git apply --cached -R of that hunk gives", async () => {
  const done = await run("unstage");
  assert.ok(done >= 5 * 20, `many cases ran: ${done}`);
});

test("AC-D2-CTX-3 [critical] n, p, [ and ] go hunk by hunk with the gaps closed, some open and the whole file; Esc takes the pick off", async () => {
  const m = await mount({ setup: { files: { "many.txt": CORPUS["many.txt"].base }, edit: (r) => put(r, "many.txt", CORPUS["many.txt"].work) } });
  for (const state of STATES) {
    await openFile(m, "many.txt", "not-staged");
    await m.until(() => titlesOf(m).length > 0);
    const total = titlesOf(m).length;
    await setState(m, state);
    assert.equal(titlesOf(m).length, total, `${state}: context rows are not titles`);
    m.view.focusDiff.focus();
    pressTitle(m, 0);
    for (const forward of ["]", "n"]) {
      pressTitle(m, 0);
      const seen = [hunkNo(m)];
      for (let i = 0; i < total + 1; i++) { key(m, forward); seen.push(hunkNo(m)); }
      assert.deepEqual(seen, [...Array.from({ length: total }, (_v, i) => i + 1), total, total], `${state} ${forward}`);
    }
    for (const back of ["[", "p"]) {
      pressTitle(m, total - 1);
      const seen = [hunkNo(m)];
      for (let i = 0; i < total + 1; i++) { key(m, back); seen.push(hunkNo(m)); }
      assert.deepEqual(seen.slice(0, total), Array.from({ length: total }, (_v, i) => total - i), `${state} ${back}`);
      assert.equal(seen.at(-1), 1, "stays at the first");
    }
    key(m, "escape");
    assert.equal(hunkNo(m), null);
  }
  noErrors();
});

test("AC-D2-CTX-3 [critical] R159 (1) a context read that finds another diff takes the pick away before anything else; a later pick stages the NEW hunk, as git apply does", async () => {
  const base = doc(120);
  const m = await mount({ setup: { files: { "p.txt": base }, edit: (r) => put(r, "p.txt", doc(120, { 20: "changed 20", 60: "changed 60", 100: "changed 100" })) } });
  await openFile(m, "p.txt", "not-staged");
  await m.until(() => titlesOf(m).length === 3 && gapsOfView(m).length > 0);
  pressTitle(m, 1);
  assert.equal(hunkNo(m), 2);
  assert.ok(byId(m, "diff-hunk-pill"), "control: the pill shows for the pick");
  // An agent adds a change above the picked hunk; the diff on screen is still the old one.
  put(m.repo, "p.txt", doc(120, { 5: "agent change 05", 20: "changed 20", 60: "changed 60", 100: "changed 100" }));
  const mark = applies(m).length;
  await pressGap(m, 0);
  await m.until(() => titlesOf(m).length === 4);
  await settle(m);
  assert.equal(hunkNo(m), null, "the pick is gone");
  assert.equal(byId(m, "diff-hunk-pill"), null, "and so is the pill");
  assert.equal(titlesOf(m).filter((t) => t.picked).length, 0, "no title is drawn as picked");
  assert.equal(applies(m).length, mark, "nothing was written");
  // A later pick of the hunk that was hunk 2 (now hunk 3) stages exactly what git apply gives for the new diff.
  const control = expectedIndex(m.repo, "p.txt", false, 2);
  pressTitle(m, 2);
  assert.equal(hunkNo(m), 3);
  click(m, "diff-hunk-pill");
  assert.ok(await m.until(() => JSON.stringify(m.repo.index()) === JSON.stringify(control.index), 8000), "the index is what git apply of the new hunk gives");
  assert.deepEqual(indexBlob(m.repo, "p.txt"), control.blob);
  assert.deepEqual(world(m.repo).files["p.txt"].bytes, Buffer.from(doc(120, { 5: "agent change 05", 20: "changed 20", 60: "changed 60", 100: "changed 100" })).toString("base64"), "the work tree is the agent's file");
  noErrors();
});
