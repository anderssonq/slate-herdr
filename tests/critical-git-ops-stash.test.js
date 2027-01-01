// AC-D4-OP-1 and AC-D4-OP-4 [critical: data], part 2 of 4 (R147(10)): the three writes of a stash: Apply, Pop… and Drop… (menu of a stash row in Refs).
//   - the road of every write (see critical-git-ops-refs.test.js): the tests are `op1Tests` of tests/support/d4c-kit.js; for Apply and Pop… they
//     also hold the R147 look (a file that appears right after the re-check is seen);
//   - the last two tests of the road: a hook that refuses a ref transaction, and a repo with no commit (the six writes);
//   - R147(3), (4), (6), (7): what a Pop gives back; a stash pushed or dropped between the check and the drop (by a hook of the recorded exec,
//     and by a `git` first on PATH that does it inside the script); the words that never promise the way back; control characters as a space;
//     the copied command run for real in `sh` and in `zsh` with hostile messages.
import { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanTemps } from "./support/repo-kit.js";
import {
  OPS, OP_ROWS, op1Tests, test, mount, plain, stashed, asked, sameWorld, calm, fixture, stashOf, stashSet, world, treeOf, refsMoved, runLine, HAS_ZSH, ESC, hasControl, lines,
  LIST_CHANGED, BACK_NOTE, KEPT, isDropScript, confirmed, sha256, fakeGit, CHECK_LIST, singleQuotesOnly, listed,
} from "./support/d4c-kit.js";

after(cleanTemps);

op1Tests(OPS.filter((op) => op.id.startsWith("stash")));

test("AC-D4-OP-1 a hook that fails (reference-transaction) on a write that makes or deletes a ref: the outcome is failed, everything is as it was, the lock is free", async () => {
  for (const op of OPS.filter((o) => ["branch-at", "tag-at", "branch-delete"].includes(o.id))) {
    const m = await asked(op);
    m.repo.hook("reference-transaction", '[ "$1" = prepared ] && exit 1\nexit 0');
    const before = m.world();
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()), op.id);
    assert.equal(m.outcome().kind, "failed", op.id);
    sameWorld(before, m.world());
    assert.equal(m.view.lock.busy, null, op.id);
  }
});

test("AC-D4-OP-1 a repo with no commit: a request of the six, posted by hand, opens no card and runs nothing", async () => {
  const donor = await mount({ setup: stashed });
  const ids = OP_ROWS.map((op) => { donor.secondary(op.list, op.key(donor)); return donor.row(op.label).id; });
  const m = await mount({ commit: false, files: {} });
  assert.equal(m.view.read.snap.head, null, "the fixture: no commit yet");
  const before = m.world(), mark = m.mark(), hash = "a".repeat(40);
  for (const id of ids) {
    m.post(id, { commit: hash, key: "refs/heads/main", sha: hash, root: m.repo.dir, copy: m.view.copyId });
    await m.settle(60);
    assert.equal(m.card(), null, id);
  }
  calm(m, before, mark);
});

// =============================== R147(3): Pop gives the way back ===============================

const copyButton = (m) => m.k.walk(m.byId("git-result")).find((n) => n.onClick && m.k.texts(n).includes("Copy")) ?? null;
const backLine = (m) => m.texts("git-result").find((s) => /^git stash store -m /.test(String(s)));
// The loops below bring a stash back and drop it again with git itself. A read of the list that lands between the two shows one stash too
// many, and then `stash@{n}` on screen is another stash: wait until the list on screen is the list of git. `view.refresh` does not wait
// for it: the panel reads the stashes in a task of its own.
const listIsFresh = async (m) => {
  const real = m.world().stash.map(([h]) => h).join();
  assert.ok(await m.until(() => (m.view.refs.stashes ?? []).map((s) => s.hash).join() === real), "the list on screen is the list of git");
};
const sane = (text) => String(text).replace(/[\u0000-\u001f\u007f]/g, " ");

test("AC-D4-OP-4 Pop of a stash with a version staged apart: Pop puts back the working files only, so its outcome gives the hash and the way back, as Drop does; the command brings the staged version back", async () => {
  const m = await mount({ setup: (repo, ex) => {
    plain(repo, ex);
    repo.put("b.txt", "STAGED\n");
    repo.git("add", "b.txt");
    repo.put("b.txt", "WORK\n");
    repo.git("stash", "push", "-q", "-m", "apart");
    ex.a = repo.git("rev-parse", "stash@{0}").trim();
  } });
  assert.equal(m.repo.git("show", `${m.extra.a}^2:b.txt`), "STAGED\n", "the fixture: the stash holds a version staged apart");
  await m.ask("git-refs-list", "stash@{0}", "Pop…");
  await confirmed(m);
  await m.settle(200);
  assert.equal(m.outcome().kind, "done");
  assert.equal(m.repo.read("b.txt"), "WORK\n");
  assert.deepEqual(m.world().stash, [], "the stash is dropped");
  const words = m.words("git-result"), line = backLine(m);
  assert.ok(words.includes(m.extra.a), `the whole hash: ${words}`);
  assert.ok(line && line.endsWith(m.extra.a), `the command is drawn whole: ${words}`);
  assert.ok(m.texts("git-result").includes(BACK_NOTE), words);
  assert.ok(copyButton(m), "a Copy button");
  runLine(m.repo, line);
  assert.deepEqual(m.world().stash, [[m.extra.a, "On main: apart"]], "the same hash, the same message");
  assert.equal(m.repo.git("show", "stash@{0}^2:b.txt"), "STAGED\n", "the version that was staged apart is back");
});

// =============================== R147(4): a stash pushed or dropped between the check and the drop ===============================

const three = (repo, ex) => {
  Object.assign(ex, fixture(repo));
  ex.a = stashOf(repo, "work A", lines("one", "two", "three", "A"));
  ex.b = stashOf(repo, "work B", lines("one", "two", "three", "B"));
  ex.c = stashOf(repo, "work C", lines("one", "two", "three", "C"));
};
// What happens between the check and the drop. `target`: the stash that was shown; `mutate`: done by a hook; `shell`: done by the wrapper.
const RACES = [
  { id: "a stash is pushed", setup: stashed, key: "stash@{1}", target: (ex) => ex.a, mutate: (m) => stashOf(m.repo, "late", lines("one", "two", "three", "late")),
    shell: (git, dir) => `echo late > "${dir}/b.txt"; "${git}" -C "${dir}" stash push -q -m late >/dev/null` },
  { id: "a stash is dropped", setup: three, key: "stash@{1}", target: (ex) => ex.b, mutate: (m) => m.repo.git("stash", "drop", "-q", "stash@{0}"),
    shell: (git, dir) => `"${git}" -C "${dir}" stash drop -q "stash@{0}" >/dev/null` },
];
const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
// A `git` first on PATH that makes the change once, INSIDE the drop script: right before a `stash drop`, and right after a `rev-parse stash@{N}` has
// answered (so a script that checks the place and then drops is caught between the two).
const wrapGit = (m, shell) => {
  const bin = join(m.repo.base, "bin"), done = join(bin, "done");
  const change = `if [ ! -e "${done}" ]; then : > "${done}"; ${shell(realGit, m.repo.dir)}; fi`;
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh\ncase "$*" in\n  *"stash drop"*) ${change};;\n  *"rev-parse"*"stash@{"*) "${realGit}" "$@"; rc=$?; ${change}; exit $rc;;\nesac\nexec "${realGit}" "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  const was = process.env.PATH;
  process.env.PATH = `${bin}:${was}`;
  return () => { process.env.PATH = was; };
};

for (const race of RACES) {
  for (const [id, label] of [["stash-drop", "Drop…"], ["stash-pop", "Pop…"]]) {
    for (const how of ["the recorded exec", "a git first on PATH"]) {
      test(`AC-D4-OP-4 [${id}] ${race.id} between the check and the drop (${how}): the drop reads the hash git dropped, that one is stored again with its message, the words are "The stash list changed. Nothing was dropped.", no stash is lost`, async () => {
        const m = await mount({ setup: race.setup });
        await m.ask("git-refs-list", race.key, label);
        const shown = race.target(m.extra);
        let restore = () => {};
        if (how === "the recorded exec") m.when(isDropScript, async (real) => { m.late = race.mutate(m); return real(); }, { once: true });
        else restore = wrapGit(m, race.shell);
        const before = m.world();
        try {
          m.click(m.yes());
          assert.ok(await m.until(() => m.outcome()), m.words());
          await m.settle(150);
        } finally { restore(); }
        if (how !== "the recorded exec") m.late = world(m.repo).stash.map(([h]) => h).find((h) => !before.stash.some(([x]) => x === h)) ?? null;
        const after = m.world();
        const expected = race.id === "a stash is pushed" ? { ...Object.fromEntries(before.stash), [m.late]: "On main: late" } : null;
        const mutated = race.id === "a stash is dropped" ? Object.fromEntries(before.stash.filter(([h]) => h !== m.extra.c)) : null;
        assert.notEqual(m.outcome().kind, "done", m.words("git-result"));
        assert.ok(m.texts("git-result").includes(LIST_CHANGED), `the right words: ${m.words("git-result")}`);
        if (how === "the recorded exec" || expected) assert.deepEqual(stashSet(after), expected ?? mutated, "every stash is still there with its message (the one git dropped is stored again)");
        else {
          // The person's drop came inside the script: the one that they dropped may come back too (the two lists cannot tell), but nothing else may be lost.
          const set = stashSet(after);
          for (const [h, msg] of Object.entries(mutated)) assert.equal(set[h], msg, `${msg} is still there with its message`);
          for (const h of Object.keys(set)) assert.ok(h in Object.fromEntries(before.stash), "nothing that was not there comes");
        }
        assert.ok(stashSet(after)[shown] !== undefined, "the stash that was shown is not dropped");
        assert.equal(after.stash.length, Object.keys(stashSet(after)).length, "no stash twice");
        if (id === "stash-pop") assert.match(m.words("git-result"), KEPT);
        assert.equal(m.view.lock.busy, null);
      });
    }
  }
}

test("AC-D4-OP-4 a stash dropped between the check and the drop so that its place is not there any more: nothing is dropped, the outcome is not done", async () => {
  const m = await mount({ setup: stashed });
  await m.ask("git-refs-list", "stash@{1}", "Drop…");
  m.when(isDropScript, async (real) => { m.repo.git("stash", "drop", "-q", "stash@{0}"); return real(); }, { once: true });
  const before = m.world();
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()));
  await m.settle(150);
  assert.notEqual(m.outcome().kind, "done", m.words("git-result"));
  assert.deepEqual(stashSet(m.world()), Object.fromEntries(before.stash.filter(([h]) => h !== m.extra.b)), "only what the person dropped is gone; A is still there");
});

// =============================== R147(6) and (7): the words, and control characters ===============================

const PROMISE = /bring(s|ing)? (it|the stash|the branch) back|will be back|can always|undo|restor|never lost|safe/i;

test("AC-D4-OP-4 the words never promise the way back: the cards do not say it; the outcome of a Drop and of a Pop says \"You can bring it back until git cleans up.\"", async () => {
  for (const [label, id] of [["Drop…", "stash-drop"], ["Pop…", "stash-pop"]]) {
    const m = await mount({ setup: stashed });
    await m.ask("git-refs-list", "stash@{1}", label);
    assert.doesNotMatch(m.words("git-confirm"), PROMISE, `${id}: the card`);
    await confirmed(m);
    await m.settle(150);
    assert.ok(m.texts("git-result").includes(BACK_NOTE), `${id}: ${m.words("git-result")}`);
    const others = m.texts("git-result").filter((s) => s !== BACK_NOTE && !/^git stash store /.test(String(s)));
    assert.doesNotMatch(others.join(" "), PROMISE, `${id}: no other line promises it`);
  }
});

const HOSTILE = ["it's \"quoted\"", "$(touch pwned)", "`touch pwned`", "two\nlines", `esc${ESC}[31mred${ESC}[0m`, "semi; touch pwned2", "back\\slash", "-x --force", "100% $HOME !bang", "tab\there"];

test("AC-D4-OP-4 a control character of a message is drawn and copied as a space: no text of the card or of the outcome and no copied command holds one", async () => {
  const m = await mount({ setup: (repo, ex) => {
    Object.assign(ex, fixture(repo));
    ex.list = HOSTILE.map((msg, i) => ({ msg, hash: stashOf(repo, msg, lines("one", "two", "three", `M${i}`)) }));
  } });
  for (const [i, msg] of HOSTILE.entries()) {
    if (!hasControl(msg)) continue;
    const before = m.world();
    const entry = before.stash.find(([h]) => h === m.extra.list[i].hash);
    await m.ask("git-refs-list", `stash@{${before.stash.indexOf(entry)}}`, "Drop…");
    assert.ok(m.words("git-confirm").includes(sane(entry[1])), `the card draws the message with a space: ${JSON.stringify(m.words("git-confirm"))}`);
    assert.ok(!m.texts("git-confirm").some(hasControl), "no control character on the card");
    await confirmed(m);
    await m.settle(150);
    assert.ok(!m.texts("git-result").some(hasControl), `no control character in the outcome: ${JSON.stringify(m.texts("git-result"))}`);
    const line = backLine(m);
    assert.ok(line && !hasControl(line), `the command to copy holds no control character: ${JSON.stringify(line)}`);
    m.click(copyButton(m));
    assert.deepEqual(m.cx.clipboard.at(-1), line, "Copy copies what is drawn");
    m.view.gate.dismiss();
    await m.view.refresh(m.cx);
    m.draw();
  }
});

for (const shell of ["sh", "zsh"]) {
  test(`AC-D4-OP-4 [${shell}] the command that a Drop gives, run for real in ${shell} with messages that hold quotes, $(), backticks, a newline, a tab and ESC: the same commit is back, nothing else runs, nothing else changes`, async (t) => {
    if (shell === "zsh" && !HAS_ZSH) { t.skip("no zsh on this machine"); return; }
    const m = await mount({ setup: (repo, ex) => {
      Object.assign(ex, fixture(repo));
      ex.list = HOSTILE.map((msg, i) => ({ msg, hash: stashOf(repo, msg, lines("one", "two", "three", `M${i}`)) }));
    } });
    for (const [i, msg] of HOSTILE.entries()) {
      await listIsFresh(m);
      const before = m.world();
      const entry = before.stash.find(([h]) => h === m.extra.list[i].hash);
      assert.ok(entry, JSON.stringify(msg));
      await m.ask("git-refs-list", `stash@{${before.stash.indexOf(entry)}}`, "Drop…");
      await confirmed(m);
      await m.settle(150);
      const line = backLine(m);
      assert.ok(line && line.endsWith(entry[0]), `${JSON.stringify(msg)}: ${m.words("git-result")}`);
      assert.ok(!hasControl(line), "no control character in the command");
      const dropped = m.world(), tree = treeOf(m.repo.dir);
      runLine(m.repo, line, shell);
      const after = m.world();
      assert.ok(after.stash.some(([h, text]) => h === entry[0] && text === sane(entry[1])), `${JSON.stringify(msg)}: the same commit is back with its message (a control character as a space): ${JSON.stringify(after.stash)}`);
      assert.deepEqual(treeOf(m.repo.dir), tree, "no file was made or changed by the command");
      assert.deepEqual(m.repo.index(), dropped.index);
      const moved = refsMoved(dropped, after);
      assert.deepEqual([...Object.keys(moved.added), ...Object.keys(moved.moved), ...Object.keys(moved.removed)].filter((ref) => ref !== "refs/stash"), [], "only the stash ref moved");
      assert.equal(after.stash.length, dropped.stash.length + 1, "one stash, not two");
      for (const name of ["pwned", "pwned2"]) assert.equal(m.repo.exists(name), false, `${shell} ran the message`);
      // Back where the loop expects the others: drop it again (by git itself), so the next one is on top.
      m.repo.git("stash", "drop", "-q", "stash@{0}");
      m.view.gate.dismiss();
      await m.view.refresh(m.cx);
      m.draw();
    }
  });
}

// =============================== R148(4), (6): the drop does not read git's words ===============================

const PUSH_LATE = `case "$*" in *"stash drop"*) [ -e $B/o ] || { : > $B/o; echo late > $D/b.txt; $R -C $D stash push -q -m late; };; esac`;
// git in another language: the words of `stash drop` change (other word, full-width brackets).
const TRANSLATE = `case "$*" in *"stash drop"*) out=$($R "$@" 2>&1); rc=$?; printf '%s\\n' "$out" | sed -e 's/Dropped/Eliminado/' -e 's/(/（/' -e 's/)/）/'; exit $rc;; esac`;
const dropped = async (m, key = "stash@{1}") => {
  await m.ask("git-refs-list", key, "Drop…");
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()), m.words());
  await m.settle(150);
};
const commandFor = (m, hash) => m.texts("git-result").find((s) => /^git stash store -m /.test(String(s)) && String(s).endsWith(hash));

test("AC-D4-OP-4 a SHA-256 repo: Drop works with the long hashes, and a stash that comes between the check and the drop is told right", async () => {
  const m = await mount({ setup: (repo, ex) => { sha256(repo); ex.a = stashOf(repo, "work A", "A\n"); ex.b = stashOf(repo, "work B", "B\n"); } });
  assert.equal(m.extra.a.length, 64, "the fixture: 64 hex characters");
  const before = m.world();
  await dropped(m);
  assert.equal(m.outcome().kind, "done", m.words("git-result"));
  assert.deepEqual(m.world().stash, before.stash.filter(([h]) => h !== m.extra.a));
  assert.ok(commandFor(m, m.extra.a), m.words("git-result"));
  const n = await mount({ setup: (repo, ex) => { sha256(repo); ex.a = stashOf(repo, "work A", "A\n"); ex.b = stashOf(repo, "work B", "B\n"); } });
  n.when(isDropScript, async (real) => { n.late = stashOf(n.repo, "late", "late\n"); return real(); }, { once: true });
  const was = n.world();
  await dropped(n);
  assert.notEqual(n.outcome().kind, "done");
  assert.ok(n.texts("git-result").includes(LIST_CHANGED), n.words("git-result"));
  assert.deepEqual(stashSet(n.world()), { ...Object.fromEntries(was.stash), [n.late]: "On main: late" });
});

for (const [id, label] of [["stash-drop", "Drop…"], ["stash-pop", "Pop…"]]) {
  test(`AC-D4-OP-4 [${id}] git in another language (the words of stash drop change): a plain ${id} is done, and a stash that comes between the check and the drop is told right, no stash lost`, async () => {
    const m = await mount({ setup: stashed });
    await m.ask("git-refs-list", "stash@{1}", label);
    let restore = fakeGit(m, TRANSLATE);
    try { m.click(m.yes()); assert.ok(await m.until(() => m.outcome())); await m.settle(150); } finally { restore(); }
    assert.equal(m.outcome().kind, "done", m.words("git-result"));
    assert.ok(!listed(m, m.extra.a) && listed(m, m.extra.b), "only the stash that was shown is gone");
    const n = await mount({ setup: stashed });
    await n.ask("git-refs-list", "stash@{1}", label);
    const before = n.world();
    restore = fakeGit(n, `${PUSH_LATE}\n${TRANSLATE}`);
    try { n.click(n.yes()); assert.ok(await n.until(() => n.outcome())); await n.settle(150); } finally { restore(); }
    assert.notEqual(n.outcome().kind, "done", n.words("git-result"));
    assert.ok(n.texts("git-result").includes(LIST_CHANGED), n.words("git-result"));
    const set = stashSet(n.world());
    for (const [h, msg] of before.stash) assert.equal(set[h], msg, `${msg} is still there with its message`);
    assert.equal(Object.keys(set).length, before.stash.length + 1, "the late stash too, none twice");
  });
}

test("AC-D4-OP-4 the other stash that the drop took cannot be stored again (git store fails): its hash and the command that brings it back are shown, the stash that was asked stays", async () => {
  const m = await mount({ setup: stashed });
  await m.ask("git-refs-list", "stash@{1}", "Drop…");
  const restore = fakeGit(m, `${PUSH_LATE}\ncase "$*" in *"stash store"*) echo "fatal: lock" >&2; exit 1;; esac`);
  try { m.click(m.yes()); assert.ok(await m.until(() => m.outcome())); await m.settle(150); } finally { restore(); }
  assert.notEqual(m.outcome().kind, "done");
  assert.ok(listed(m, m.extra.a), "the stash that was asked is still there");
  assert.equal(listed(m, m.extra.b), false, "the fixture: the other one was dropped and could not be stored again");
  assert.ok(m.words("git-result").includes(m.extra.b), `its hash: ${m.words("git-result")}`);
  const line = commandFor(m, m.extra.b);
  assert.ok(line, `its command: ${m.words("git-result")}`);
  runLine(m.repo, line);
  assert.ok(m.world().stash.some(([h, msg]) => h === m.extra.b && msg === "On main: work B"), "the command brings it back with its message");
});

test("AC-D4-OP-4 a drop that gave no answer after it took another stash: the words give the hash of what was asked and \"Check the stash list.\", and the hash and command of the stash that is gone", async () => {
  const m = await mount({ setup: stashed });
  await m.ask("git-refs-list", "stash@{1}", "Drop…");
  m.when(isDropScript, async () => { stashOf(m.repo, "late", "late\n"); m.repo.git("stash", "drop", "stash@{1}"); throw new Error("timed out"); }, { once: true });
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()));
  await m.settle(150);
  assert.equal(m.outcome().kind, "no-answer");
  assert.ok(m.words("git-result").includes(m.extra.a), `the hash of what was asked: ${m.words("git-result")}`);
  assert.ok(m.texts("git-result").includes(CHECK_LIST), m.words("git-result"));
  const line = commandFor(m, m.extra.b);
  assert.ok(line, `the stash that is gone comes with its command: ${m.words("git-result")}`);
  runLine(m.repo, line);
  assert.ok(m.world().stash.some(([h, msg]) => h === m.extra.b && msg === "On main: work B"));
});

test("AC-D4-OP-4 a stash with a message of its own (not the one git made) that the drop took by mistake is stored again with that message, whole", async () => {
  for (const how of ["the recorded exec", "a git first on PATH"]) {
    const m = await mount({ setup: (repo, ex) => { stashed(repo, ex); repo.git("stash", "drop", "-q", "stash@{0}"); repo.git("stash", "store", "-m", "my renamed work, \"quoted\" and 'single'", ex.b); } });
    await m.ask("git-refs-list", "stash@{1}", "Drop…");
    const before = m.world();
    let restore = () => {};
    if (how === "the recorded exec") m.when(isDropScript, async (real) => { stashOf(m.repo, "late", "late\n"); return real(); }, { once: true });
    else restore = fakeGit(m, PUSH_LATE);
    try { m.click(m.yes()); assert.ok(await m.until(() => m.outcome())); await m.settle(150); } finally { restore(); }
    const set = stashSet(m.world());
    assert.equal(set[m.extra.b], "my renamed work, \"quoted\" and 'single'", `${how}: the message is kept whole`);
    assert.equal(Object.keys(set).length, before.stash.length + 1, how);
  }
});

test("AC-D4-OP-4 the command to copy holds single quotes only (nothing in double quotes, no backtick, no $ outside quotes); run in sh and zsh it brings the stash back", async () => {
  const messages = ["it's \"quoted\" $(touch pwned) `touch pwned` back\\slash", "plain", "'", "a''b"];
  const m = await mount({ setup: (repo, ex) => { Object.assign(ex, fixture(repo)); ex.list = messages.map((msg, i) => ({ msg, hash: stashOf(repo, msg, lines("one", "two", "three", `M${i}`)) })); } });
  for (const [i, msg] of messages.entries()) {
    await listIsFresh(m);
    const w = m.world(), at = w.stash.findIndex(([h]) => h === m.extra.list[i].hash), entry = w.stash[at];
    await m.ask("git-refs-list", `stash@{${at}}`, "Drop…");
    await confirmed(m);
    await m.settle(150);
    const line = commandFor(m, entry[0]);
    assert.ok(line && singleQuotesOnly(line), `${JSON.stringify(msg)}: ${line}`);
    for (const shell of HAS_ZSH ? ["sh", "zsh"] : ["sh"]) {
      runLine(m.repo, line, shell);
      assert.ok(m.world().stash.some(([h, text]) => h === entry[0] && text === entry[1]), `${shell}: ${JSON.stringify(msg)} is back`);
      m.repo.git("stash", "drop", "-q", "stash@{0}");
    }
    assert.equal(m.repo.exists("pwned"), false);
    m.view.gate.dismiss();
    await m.view.refresh(m.cx);
    m.draw();
  }
});
