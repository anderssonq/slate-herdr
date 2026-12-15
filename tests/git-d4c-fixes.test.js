// D4c, the fixes of the Opus review of the code (R148, R149), on real scratch repos through mods/sh-git/main.js (tests/support/d4c-kit.js):
//   - a Drop or a Pop whose own stash someone else drops in the same moment: git takes another one, which is stored again and named;
//   - the top stash, when another one is pushed right before git drops;
//   - the files with conflicts come from the index, not from git's words, which other languages change;
//   - the two names git writes beside a path on a conflict between a file and a link are looked at first (R149);
//   - a stash that is not in the list at the write: nothing runs and the lock is free.
import { after } from "node:test";
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { cleanTemps } from "./support/repo-kit.js";
import {
  BACK_NOTE, GONE, IN_WAY, KEPT, LIST_CHANGED, STARTED, calm, fakeGit, fixture, lines, mount, plain, refused, runLine, stashOf, stashSet, stashed, test,
} from "./support/d4c-kit.js";

after(cleanTemps);

const TAKERS = ["Drop…", "Pop…"];
const APPLIERS = ["Apply", "Pop…"];
// The yes of `label` on the stash at `key`, with `body` (shell) run by a git first on PATH.
const run = async (m, key, label, body = null) => {
  await m.ask("git-refs-list", key, label);
  const restore = body ? fakeGit(m, body) : () => {};
  try {
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()), m.words());
    await m.settle(150);
  } finally { restore(); }
};
// `change` runs once, inside the drop script, after its check of the place and right before git drops.
const inDrop = (change) => `case "$*" in *"stash drop"*) [ -e $B/once ] || { : > $B/once; ${change}; };; esac`;
const DROP_TOP = '$R -C $D stash drop -q "stash@{0}"';
const PUSH = "echo late > $D/late.txt; $R -C $D stash push -q -u -m late -- late.txt";
const STORE_FAILS = 'case "$*" in *"stash store"*) echo "fatal: lock" >&2; exit 1;; esac';
const commands = (m) => m.texts("git-result").filter((text) => /^git stash store -m /.test(String(text)));

// =============================== the same stash is dropped by someone else ===============================

const three = (repo, ex) => {
  Object.assign(ex, fixture(repo));
  ex.a = stashOf(repo, "work A", lines("one", "two", "three", "A"));
  ex.b = stashOf(repo, "work B", lines("one", "two", "three", "B"));
  ex.c = stashOf(repo, "work C", lines("one", "two", "three", "C"));
};

for (const label of TAKERS) {
  test(`AC-D4-OP-4 [${label}] someone else drops the same stash right before git does: the other one git took is stored again with its message and named; never "done"`, async () => {
    const m = await mount({ setup: three });
    await run(m, "stash@{0}", label, inDrop(DROP_TOP));
    assert.deepEqual(stashSet(m.world()), { [m.extra.a]: "On main: work A", [m.extra.b]: "On main: work B" }, "only the stash that was asked is gone");
    const words = m.words("git-result");
    assert.notEqual(m.outcome().kind, "done", words);
    assert.ok(words.includes("The stash list changed."), words);
    assert.doesNotMatch(words, /Nothing was dropped/);
    assert.ok(words.includes("On main: work B"), `the one git took is named: ${words}`);
    assert.deepEqual(commands(m), [`git stash store -m 'On main: work C' ${m.extra.c}`], "the way back of the stash that was asked");
    assert.equal(m.view.lock.busy, null);
  });

  test(`AC-D4-OP-4 [${label}] someone else drops the same stash and pushes a new one, which git takes: it is stored again with its message and named`, async () => {
    const m = await mount({ setup: stashed });
    await run(m, "stash@{0}", label, inDrop(`${DROP_TOP}; ${PUSH}`));
    const set = stashSet(m.world()), words = m.words("git-result");
    assert.equal(set[m.extra.a], "On main: work A");
    assert.equal(set[m.extra.b], undefined, "the fixture: the stash that was asked was dropped by someone else");
    assert.deepEqual(Object.values(set).sort(), ["On main: late", "On main: work A"], "the new one is back");
    assert.notEqual(m.outcome().kind, "done", words);
    assert.ok(words.includes("On main: late"), words);
    assert.ok(words.includes(m.extra.b), `the hash of the stash that was asked: ${words}`);
  });

  test(`AC-D4-OP-4 [${label}] the same, and the other stash cannot be stored again: the hash and the command of both are given`, async () => {
    const m = await mount({ setup: three });
    await run(m, "stash@{0}", label, `${inDrop(DROP_TOP)}\n${STORE_FAILS}`);
    assert.deepEqual(stashSet(m.world()), { [m.extra.a]: "On main: work A" }, "the fixture: B was taken and is not back");
    assert.ok(m.texts("git-result").includes(BACK_NOTE));
    assert.equal(commands(m).length, 2, m.words("git-result"));
    for (const line of commands(m)) runLine(m.repo, line);
    assert.deepEqual(stashSet(m.world()), { [m.extra.a]: "On main: work A", [m.extra.b]: "On main: work B", [m.extra.c]: "On main: work C" });
  });

  // =============================== the top stash ===============================

  test(`AC-D4-OP-4 [${label}] the top stash, and another one is pushed right before git drops: the new one, in no list, is stored again with its message`, async () => {
    const m = await mount({ setup: stashed });
    const before = m.world();
    await run(m, "stash@{0}", label, inDrop(PUSH));
    const set = stashSet(m.world()), words = m.words("git-result");
    for (const [hash, message] of before.stash) assert.equal(set[hash], message, `${message} is still there`);
    assert.equal(Object.keys(set).length, 3, words);
    assert.ok(Object.values(set).includes("On main: late"), JSON.stringify(set));
    assert.equal(m.outcome().kind, "failed");
    assert.ok(m.texts("git-result").includes(LIST_CHANGED), words);
    if (label === "Pop…") assert.match(words, KEPT);
  });
}

// =============================== conflicts ===============================

// git in German: other words, and the list of the files under another verb.
const GERMAN = `case "$*" in *"stash apply"*) out=$($R "$@" 2>&1); rc=$?; printf '%s\\n' "$out" | sed -e 's/CONFLICT (content): Merge conflict in/KONFLIKT (Inhalt): Merge-Konflikt in/' -e 's/Auto-merging/automatischer Merge von/'; exit $rc;; esac`;

for (const label of APPLIERS) {
  test(`AC-D4-OP-5 [${label}] git in another language and 4 files with conflicts: 3 are named, whole, and the stash is kept`, async () => {
    const files = ["c1.txt", "caña 2.txt", "c3.txt", "c4.txt"];
    const m = await mount({ setup: (repo, ex) => {
      Object.assign(ex, fixture(repo));
      const put = (last) => { for (const file of files) repo.put(file, lines("1", "2", "3", "4", "5", "6", "7", last)); };
      put("8");
      repo.git("add", "-A");
      repo.git("commit", "-q", "-m", "files");
      put("S8");
      repo.git("stash", "push", "-q", "-m", "s");
      put("H8");
      repo.git("commit", "-q", "-am", "head went on");
    } });
    await run(m, "stash@{0}", label, GERMAN);
    const words = m.words("git-result");
    assert.equal(m.outcome().kind, "failed", words);
    assert.equal(files.filter((file) => words.includes(file)).length, 3, words);
    assert.match(words, /CONFLICT/);
    assert.doesNotMatch(words, /KONFLIKT|automatischer/, "the files come from the index, not from git's words");
    assert.ok(m.texts("git-result").includes(STARTED), words);
    assert.equal(m.world().stash.length, 1);
  });

  // =============================== the names beside a path (R149) ===============================

  for (const beside of ["p~Updated upstream", "p~Stashed changes"]) {
    test(`AC-D4-OP-5 [${label}] a file in the stash is a link now, and an ignored "${beside}" is there: it is in the way, nothing is written`, async () => {
      const m = await mount({ setup: (repo, ex) => {
        plain(repo, ex);
        repo.put("p", "from the stash\n");
        repo.git("add", "p");
        repo.git("stash", "push", "-q", "-m", "s");
        symlinkSync("b.txt", join(repo.dir, "p"));
        repo.git("add", "p");
        repo.git("commit", "-q", "-m", "a link");
        repo.put(".git/info/exclude", "p~*\n");
        repo.put(beside, "PRECIOUS\n");
      } });
      const before = m.world(), mark = m.mark();
      await run(m, "stash@{0}", label);
      const words = m.words("git-result");
      assert.equal(m.repo.read(beside), "PRECIOUS\n", words);
      assert.equal(m.outcome().kind, "not-run", words);
      assert.ok(words.includes(beside) && IN_WAY.test(words), words);
      refused(m, before, mark);
    });
  }
}

// =============================== the lock ===============================

for (const label of ["Apply", ...TAKERS]) {
  test(`AC-D4-OP-1 [${label}] a write asked for a stash that is not in the fresh list: nothing runs, the words say it is gone, the lock is free`, async () => {
    const m = await mount({ setup: stashed });
    await m.ask("git-refs-list", "stash@{1}", label);
    const before = m.world(), mark = m.mark();
    const outcome = await m.view.gate.execute(m.card(), "", { snap: m.view.read.snap, stashes: [] }).catch((error) => error);
    assert.equal(m.view.lock.busy, null);
    assert.equal(outcome.kind, "not-run", String(outcome));
    assert.deepEqual(outcome.lines, [GONE]);
    calm(m, before, mark);
  });
}
