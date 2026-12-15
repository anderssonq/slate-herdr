// AC-D4-OP-4 and AC-D4-OP-5 [critical: data], part 4 of 4 (R147(10)): one stash, and what Apply and Pop do to the files of the person.
//   - OP-4: the stash that is applied, popped or dropped is the one that was shown, whatever others do meanwhile; Pop drops only after an apply
//     that ended well; a stash that moved between the check and the drop is never lost (R147(4)).
//   - OP-5 (rewritten by R147): Apply and Pop run only when EVERY path of the stash is free: a path the index knows has no change now (staged or
//     not), and any other path has nothing on disk (file, folder, link; ignored too) and no file or link stands in the place of one of its
//     folders. Else nothing is written (no write exec at all; every file, the index and the stash stay as they were) and the words are
//     "<path> is in the way. Nothing was done." naming up to 3 paths, the outcome `not-run`. After that look git can still stop with conflicts
//     against newer commits: the stash stays, nothing is reset or unstaged by the module, the words name the files and say "Some files may have
//     changed. The stash is kept." (never "Nothing was done"). Changes of the person in other files, staged or not, are as they were (index too).
//   - a linked worktree in focus: only that worktree's files and index change (R147(8)); the look is of that worktree too.
// What changed against the first version of this file because of R146 and R147: the tests of an untracked file or a changed file "in the way"
// (git's own words, one write) now expect the look (R147(1): "<path> is in the way. Nothing was done.", no write); the words after a conflict
// are R147(2); the drop script is no more "checked by a rev-parse" but reads the hash git dropped (R147(4)); an apply may be a git exec or one script.
import { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { cleanTemps } from "./support/repo-kit.js";
import {
  mount, test, sleep, fixture, plain, stashed, STASH_ROWS, stashOf, world, sameWorld, without, viewAt, lines, BASE, GONE, KEPT, STARTED, IN_WAY, FOLDS_CASE,
  A_LINE, full, said, confirmed, calm, refused, rich, mine, RICH, isApply, isDropScript, gone, listed, runLine,
} from "./support/d4c-kit.js";

after(cleanTemps);

const APPLY_POP = STASH_ROWS.filter((o) => o.id !== "stash-drop");
// A Pop that empties the list removes refs/stash: compare the other refs.
const noStashRef = (w) => ({ ...w, refs: Object.fromEntries(Object.entries(w.refs).filter(([ref]) => ref !== "refs/stash")) });

// =============================== AC-D4-OP-4: one stash ===============================

for (const op of STASH_ROWS) {
  test(`AC-D4-OP-4 [${op.id}] the card names the message of the stash that was shown`, async () => {
    const m = await mount({ setup: stashed });
    await m.ask("git-refs-list", "stash@{1}", op.label);
    assert.ok(m.words("git-confirm").includes("work A"), m.words("git-confirm"));
    assert.ok(!m.words("git-confirm").includes("work B"));
  });

  test(`AC-D4-OP-4 [${op.id}] stashes added between the right press and the request, and between the card and the yes: the one that was shown is the one acted on`, async () => {
    for (const when of ["menu", "card"]) {
      const m = await mount({ setup: stashed });
      let c;
      if (when === "menu") {
        m.secondary("git-refs-list", "stash@{1}");
        const menu = m.menu();
        c = stashOf(m.repo, "work C", lines("one", "two", "three", "C"));
        await m.view.refresh(m.cx);
        assert.ok(await m.until(() => m.keys("git-refs-list").includes("stash@{2}")), "the new stash is listed: A is at stash@{2} now");
        assert.ok(m.pressRow(op.label, menu));
        await m.settle();
      } else {
        await m.ask("git-refs-list", "stash@{1}", op.label);
        c = stashOf(m.repo, "work C", lines("one", "two", "three", "C"));
        await m.view.refresh(m.cx);
        m.draw();
      }
      assert.ok(m.words("git-confirm").includes("work A"), `${when}: ${m.words("git-confirm")}`);
      const before = m.world(), mark = m.mark();
      const writes = await confirmed(m, { mark });
      await m.settle(200);
      const after = m.world();
      assert.equal(writes.length, op.id === "stash-pop" ? 2 : 1, when);
      if (op.id === "stash-apply") assert.ok(writes[0].args.some((a) => String(a).includes(m.extra.a)), "apply runs on the hash of the stash");
      if (op.id !== "stash-apply") assert.deepEqual(after.stash.map(([h]) => h), [c, m.extra.b], `${when}: only A is gone`);
      else assert.deepEqual(after.stash, before.stash, `${when}: apply keeps every stash`);
      if (op.id !== "stash-drop") assert.equal(m.repo.read("b.txt"), A_LINE, `${when}: the files of A, not of C or B`);
      else assert.equal(m.repo.read("b.txt"), BASE.replace("three\n", "three\nfour\n"), `${when}: nothing applied`);
    }
  });

  test(`AC-D4-OP-4 [${op.id}] a stash that is gone: nothing runs and the words are "That stash is gone. Nothing was done." (before the request, and after the card)`, async () => {
    // Before the request: the row was drawn, the stash went, a poll landed.
    let m = await mount({ setup: stashed });
    m.secondary("git-refs-list", "stash@{1}");
    const menu = m.menu();
    m.repo.git("stash", "drop", "stash@{1}");
    await m.view.refresh(m.cx);
    assert.ok(await m.until(() => !m.keys("git-refs-list").includes("stash@{1}")), "the list follows the repo");
    let before = m.world(), mark = m.mark();
    assert.ok(m.pressRow(op.label, menu));
    await m.settle(250);
    assert.equal(m.card(), null);
    assert.ok(said(m, GONE), m.words());
    calm(m, before, mark);
    // After the card: the yes finds it gone.
    m = await mount({ setup: stashed });
    await m.ask("git-refs-list", "stash@{1}", op.label);
    m.repo.git("stash", "drop", "stash@{1}");
    before = m.world();
    mark = m.mark();
    m.click(m.yes());
    assert.ok(await m.until(() => said(m, GONE)), m.words());
    await sleep(100);
    calm(m, before, mark);
    assert.equal(m.view.lock.busy, null);
  });

  test(`AC-D4-OP-4 [${op.id}] a stash that was dropped and another one with the same message now at the same place: the other one is never touched`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      Object.assign(ex, fixture(repo));
      ex.s1 = stashOf(repo, "same", lines("one", "two", "three", "X1"));
      ex.s2 = stashOf(repo, "same", lines("one", "two", "three", "X2"));
    } });
    await m.ask("git-refs-list", "stash@{1}", op.label);
    assert.equal(m.card().action, op.id);
    // S1 (stash@{1}) goes; S4 comes on top; S2 is now at stash@{1} with the very same message.
    m.repo.git("stash", "drop", "stash@{1}");
    const s4 = stashOf(m.repo, "same", lines("one", "two", "three", "X4"));
    const before = m.world(), mark = m.mark();
    assert.deepEqual(before.stash.map(([h]) => h), [s4, m.extra.s2]);
    m.click(m.yes());
    assert.ok(await m.until(() => said(m, GONE)), m.words());
    await sleep(100);
    calm(m, before, mark);
  });

  test(`AC-D4-OP-4 [${op.id}] two stashes with the same message: the one that was shown is acted on, not the first with that message`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      Object.assign(ex, fixture(repo));
      ex.s1 = stashOf(repo, "same", lines("one", "two", "three", "X1"));
      ex.s2 = stashOf(repo, "same", lines("one", "two", "three", "X2"));
    } });
    await m.ask("git-refs-list", "stash@{1}", op.label);
    const before = m.world();
    await confirmed(m);
    await m.settle(200);
    const after = m.world();
    if (op.id !== "stash-apply") assert.deepEqual(after.stash.map(([h]) => h), [m.extra.s2], "the older one (s1) is gone, the newer stays");
    if (op.id !== "stash-drop") assert.equal(m.repo.read("b.txt"), lines("one", "two", "three", "X1"), "the files of s1");
    sameWorld(before, after, { skip: ["stash", "files", "status"] });
  });
}

test("AC-D4-OP-4 Drop: the outcome gives the hash and the command that brings the stash back; run as given it restores it, with hostile messages too", async () => {
  // A newline or another control character of a message is copied as a space (R147(7)): the stash comes back with that message.
  const messages = ["plain one", "it's \"quoted\"", "$(touch pwned)", "`touch pwned`", "-x --force", "semi; touch pwned2", "two\nlines", "back\\slash", "é-日本"];
  const m = await mount({ setup: (repo, ex) => {
    Object.assign(ex, fixture(repo));
    ex.list = messages.map((msg, i) => ({ msg, hash: stashOf(repo, msg, lines("one", "two", "three", `M${i}`)) }));
  } });
  for (let i = messages.length - 1; i >= 0; i--) {
    const before = m.world();
    const entry = before.stash.find(([h]) => h === m.extra.list[i].hash);
    assert.ok(entry, `the fixture has the stash ${JSON.stringify(messages[i])}`);
    assert.ok(await m.until(() => m.view.refs.stashes?.map((x) => x.hash).join() === before.stash.map(([h]) => h).join()), "the list that is drawn is the list of the repo");
    await m.ask("git-refs-list", `stash@{${before.stash.indexOf(entry)}}`, "Drop…");
    await confirmed(m);
    await m.settle(200);
    const after = m.world();
    assert.ok(gone(after.stash, entry[0]), "dropped");
    const words = m.words("git-result");
    assert.ok(words.includes(entry[0]), `the whole hash: ${words}`);
    const line = m.texts("git-result").find((s) => /^git stash store /.test(String(s)));
    assert.ok(line, `the command is drawn whole: ${words}`);
    assert.ok(line.endsWith(entry[0]), line);
    runLine(m.repo, line);
    const back =m.world().stash.find(([h]) => h === entry[0]);
    assert.deepEqual(back, [entry[0], entry[1].replace(/[\u0000-\u001f\u007f]/g, " ")], "the same hash and the same message (a control character as a space) are back in the list");
    assert.equal(m.repo.exists("pwned") || m.repo.exists("pwned2"), false, "no shell ran the message");
    // Put it back where the loop expects the others, then drop it for real so the next one is on top again.
    m.repo.git("stash", "drop", "stash@{0}");
    m.view.gate.dismiss();
    await m.view.refresh(m.cx);
    m.draw();
  }
});

test("AC-D4-OP-4 a stash message with quotes, $(x) and a leading - is drawn as text on the card and runs nothing", async () => {
  const messages = ["it's \"quoted\"", "$(touch pwned)", "-x --force"];
  const m = await mount({ setup: (repo, ex) => { Object.assign(ex, fixture(repo)); ex.list = messages.map((msg, i) => ({ msg, hash: stashOf(repo, msg, lines("one", "two", "three", `M${i}`)) })); } });
  for (let i = 0; i < messages.length; i++) {
    const at = m.world().stash.findIndex(([h]) => h === m.extra.list[i].hash);
    for (const label of ["Apply", "Pop…", "Drop…"]) {
      await m.ask("git-refs-list", `stash@{${at}}`, label);
      assert.ok(m.words("git-confirm").includes(messages[i]), `${label}: ${m.words("git-confirm")}`);
      m.click(m.byId("git-confirm-no"));
      m.draw();
    }
  }
  assert.equal(m.repo.exists("pwned"), false);
});

test("AC-D4-OP-4 Apply keeps the stash and runs git stash apply on the hash, never on stash@{N} and never stash pop", async () => {
  const m = await mount({ setup: stashed });
  await m.ask("git-refs-list", "stash@{1}", "Apply");
  const mark = m.mark();
  const writes = await confirmed(m, { mark });
  assert.equal(writes.length, 1);
  assert.ok(writes[0].args.some((a) => String(a).includes(m.extra.a)), JSON.stringify(writes[0].args));
  assert.ok(isApply(writes[0].cmd, writes[0].args), "the one write is the apply");
  assert.ok(!writes[0].args.some((a) => /stash@\{/.test(a) || a === "pop" || a === "drop"));
  assert.ok(!/stash@\{|\bstash\s+(pop|drop)\b/.test(writes[0].args.join(" ")), "not in a script either");
});

test("AC-D4-OP-4 Pop: the apply first, the drop only after it, one script that holds the hash and the place; never stash pop", async () => {
  const m = await mount({ setup: stashed });
  await m.ask("git-refs-list", "stash@{1}", "Pop…");
  const mark = m.mark();
  const writes = await confirmed(m, { mark });
  assert.equal(writes.length, 2);
  assert.ok(isApply(writes[0].cmd, writes[0].args), "the apply is first");
  assert.ok(isDropScript(writes[1].cmd, writes[1].args), "then the drop script");
  assert.ok(!m.writes(mark).some((w) => w.args.includes("pop") || /\bstash\s+pop\b/.test(w.args.join(" "))), "never stash pop (it takes only stash@{N})");
  const script = writes[1].args.join(" ");
  assert.ok(script.includes(m.extra.a), "the hash goes to the script");
  assert.ok(!script.includes("work A"), "the message is never part of a script");
});

test("AC-D4-OP-4 Pop where the apply ends with 1 (faked): the drop never runs, the stash stays, and the words say so as R147 does, with the files that git named", async () => {
  const m = await mount({ setup: stashed });
  await m.ask("git-refs-list", "stash@{1}", "Pop…");
  m.answer(isApply, { code: 1, stdout: "", stderr: "CONFLICT (content): Merge conflict in b.txt\n" }, { once: true });
  const before = m.world(), mark = m.mark();
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()));
  assert.equal(m.writes(mark).length, 1, "only the apply");
  assert.equal(m.outcome().kind, "failed");
  assert.match(m.words("git-result"), KEPT);
  assert.ok(m.texts("git-result").includes(STARTED), `git had started: ${m.words("git-result")}`);
  assert.doesNotMatch(m.words("git-result"), /Nothing was done/);
  assert.match(m.words("git-result"), /CONFLICT/);
  sameWorld(before, m.world());
});

test("AC-D4-OP-4 Pop with a hook that refuses every reference transaction: the stash stays, the outcome is not done and says the stash was kept", async () => {
  const m = await mount({ setup: stashed });
  await m.ask("git-refs-list", "stash@{1}", "Pop…");
  m.repo.hook("reference-transaction", '[ "$1" = prepared ] && exit 1\nexit 0');
  const before = m.world();
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()));
  assert.notEqual(m.outcome().kind, "done");
  assert.match(m.words("git-result"), KEPT);
  assert.ok(!gone(m.world().stash, m.extra.a), "the stash is still in the list");
  assert.deepEqual(m.world().stash, before.stash);
});

// git can take a stash out of the list and still end with an error (a hook that refuses the update of refs/stash), or do the whole drop and
// then not answer in time. Whatever the outcome says, a stash that is not in the list any more must come with its hash and the way back.
const HOOK_STASH = '[ "$1" = prepared ] || exit 0\nwhile read old new ref; do [ "$ref" = refs/stash ] && exit 1; done\nexit 0';
const bringBack = (m, hash, message) => {
  const line = m.texts("git-result").find((s) => /^git stash store -m /.test(String(s)));
  assert.ok(line && line.endsWith(hash), `the way back is given: ${m.words("git-result")}`);
  assert.ok(m.words("git-result").includes(hash), "the whole hash");
  runLine(m.repo, line);
  assert.ok(m.world().stash.some(([h, msg]) => h === hash && msg === message), "the command brings it back with its message");
};

for (const op of STASH_ROWS.filter((o) => o.id !== "stash-apply")) {
  test(`AC-D4-OP-4 [${op.id}] a hook that refuses the update of refs/stash: not done; the stash is kept and said so, or it left the list and the outcome gives the way back`, async () => {
    // One stash: taking the last one out deletes refs/stash, which is a reference transaction.
    const m = await mount({ setup: (repo, ex) => { plain(repo, ex); ex.b = stashOf(repo, "work B", lines("one", "two", "three", "B")); } });
    await m.ask("git-refs-list", "stash@{0}", op.label);
    m.repo.hook("reference-transaction", HOOK_STASH);
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    await m.settle(150);
    assert.notEqual(m.outcome().kind, "done");
    assert.equal(m.view.lock.busy, null);
    if (listed(m, m.extra.b)) assert.match(m.words("git-result"), op.id === "stash-pop" ? KEPT : /./);
    // git removes the entry from the list and only then fails on refs/stash, which still holds the commit: `git stash store` cannot fill the list
    // again (the ref already has that value), so here the whole hash in the words is what the person needs.
    else assert.ok(m.words("git-result").includes(m.extra.b), `the whole hash is given: ${m.words("git-result")}`);
  });

  test(`AC-D4-OP-4 [${op.id}] the write ran and git did not answer in time: a stash that left the list comes with its hash and the way back`, async () => {
    const m = await mount({ setup: stashed });
    await m.ask("git-refs-list", "stash@{1}", op.label);
    m.when(isDropScript, async (real) => { await real(); throw new Error("timed out"); }, { once: true });
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    await m.settle(150);
    assert.equal(m.outcome().kind, "no-answer");
    assert.match(m.words("git-result"), /did not answer/i);
    assert.equal(listed(m, m.extra.a), false, "the fixture: the drop did run");
    bringBack(m, m.extra.a, "On main: work A");
    assert.ok(listed(m, m.extra.b));
  });
}

test("AC-D4-OP-4 Drop: a stash that comes between the re-check and the drop moves the place; the drop reads the hash git dropped, stores the other one again at once and says the list changed; no stash is lost", async () => {
  for (const id of ["stash-drop", "stash-pop"]) {
    const label = id === "stash-drop" ? "Drop…" : "Pop…";
    const m = await mount({ setup: stashed });
    await m.ask("git-refs-list", "stash@{1}", label);
    let c;
    m.when(isDropScript, async (real) => { c = stashOf(m.repo, "late", lines("one", "two", "three", "late")); return real(); }, { once: true });
    const before = m.world();
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    await m.settle(150);
    assert.ok(c, "the late stash was made right before the drop");
    const list = m.world().stash.map(([h]) => h);
    assert.ok(list.includes(m.extra.b), `${id}: B is never dropped`);
    assert.ok(list.includes(c), `${id}: the late stash is never dropped`);
    assert.equal(list.includes(m.extra.a), m.outcome().kind !== "done", `${id}: A is gone exactly when the outcome says done`);
    assert.deepEqual(m.world().stash.length, 3, `${id}: nothing was dropped`);
    assert.ok(m.texts("git-result").includes("The stash list changed. Nothing was dropped."), `${id}: ${m.words("git-result")}`);
    assert.notEqual(m.outcome().kind, "done");
    for (const [hash, message] of before.stash) assert.ok(m.world().stash.some(([h, msg]) => h === hash && msg === message), `${id}: ${message} is still there with its message`);
    if (id === "stash-pop") assert.match(m.words("git-result"), KEPT);
  }
});

test("AC-D4-OP-4 Apply and Pop: a stash that comes between the re-check and the apply moves the place; the apply takes the one that was shown (by its hash)", async () => {
  for (const id of ["stash-apply", "stash-pop"]) {
    const label = id === "stash-apply" ? "Apply" : "Pop…";
    const m = await mount({ setup: stashed });
    await m.ask("git-refs-list", "stash@{1}", label);
    let c;
    m.when(isApply, async (real) => { c = stashOf(m.repo, "late", lines("one", "two", "three", "late")); return real(); }, { once: true });
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    await m.settle(150);
    assert.ok(c, "the late stash was made right before the apply");
    assert.equal(m.repo.read("b.txt"), A_LINE, `${id}: the files of the stash that was shown, not of a neighbour`);
    const list = m.world().stash.map(([h]) => h);
    for (const hash of [m.extra.b, c]) assert.ok(list.includes(hash), `${id}: a stash that was not shown is never dropped`);
    assert.equal(list.includes(m.extra.a), id === "stash-apply" || m.outcome().kind !== "done", `${id}: A is gone exactly when a Pop says done`);
  }
});

// ---- OP-4 and OP-5: git refuses; the look of R147 ----

// A stash of b.txt (line 4 = "A") and, when asked, an untracked file.
const stash1 = (untracked, onlyUntracked) => (repo, ex) => {
  Object.assign(ex, fixture(repo));
  if (onlyUntracked) { repo.put("u.txt", "from the stash\n"); repo.git("stash", "push", "-u", "-m", "only u"); }
  else ex.a = stashOf(repo, "work A", A_LINE, untracked ? { untracked: ["u.txt", "from the stash\n"] } : {});
  ex.a = repo.git("rev-parse", "stash@{0}").trim();
};

for (const op of APPLY_POP) {
  test(`AC-D4-OP-5 [${op.id}] an untracked file in the way (the stash holds only that): nothing runs, the words are "<path> is in the way. Nothing was done.", the file keeps its content, the stash stays, everything is as it was`, async () => {
    const m = await mount({ setup: stash1(true, true) });
    m.repo.put("u.txt", "in the way\n");
    await m.view.refresh(m.cx);
    await m.ask("git-refs-list", "stash@{0}", op.label);
    const before = m.world(), mark = m.mark();
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    assert.equal(m.outcome().kind, "not-run");
    assert.ok(m.texts("git-result").includes("u.txt is in the way. Nothing was done."), m.words("git-result"));
    assert.equal(m.repo.read("u.txt"), "in the way\n");
    refused(m, before, mark);
    assert.ok(m.writes(mark).every((w) => !/\bstash\s+drop\b/.test(w.args.join(" "))), "no drop");
  });

  test(`AC-D4-OP-5 [${op.id}] an untracked file in the way of a stash that also changes a tracked file: nothing is written at all, not even the tracked part`, async () => {
    const m = await mount({ setup: stash1(true, false) });
    m.repo.put("u.txt", "in the way\n");
    await m.view.refresh(m.cx);
    await m.ask("git-refs-list", "stash@{0}", op.label);
    const before = m.world(), mark = m.mark();
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    assert.equal(m.outcome().kind, "not-run");
    assert.match(m.words("git-result"), IN_WAY);
    assert.ok(m.words("git-result").includes("u.txt"));
    assert.equal(m.repo.read("u.txt"), "in the way\n");
    assert.equal(m.repo.read("b.txt"), BASE.replace("three\n", "three\nfour\n"), "the tracked part of the stash was not applied");
    refused(m, before, mark);
  });

  test(`AC-D4-OP-5 [${op.id}] a changed file that the stash changes too (a path the index knows with a change now): nothing runs, "<path> is in the way. Nothing was done.", every file keeps its content, the stash stays`, async () => {
    const m = await mount({ setup: stash1(false, false) });
    m.repo.put("b.txt", lines("one", "two", "three", "LOCAL"));
    m.repo.put("a.txt", "one\nDIRTY\nthree\n");
    await m.view.refresh(m.cx);
    await m.ask("git-refs-list", "stash@{0}", op.label);
    const before = m.world(), mark = m.mark();
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    assert.equal(m.outcome().kind, "not-run");
    assert.ok(m.texts("git-result").includes("b.txt is in the way. Nothing was done."), m.words("git-result"));
    refused(m, before, mark);
  });

  test(`AC-D4-OP-5 [${op.id}] a changed file that is not in the way comes along: the stash applies, the file keeps its content`, async () => {
    const m = await mount({ setup: stash1(false, false) });
    m.repo.put("a.txt", "one\nDIRTY\nthree\n");
    await m.view.refresh(m.cx);
    await m.ask("git-refs-list", "stash@{0}", op.label);
    await confirmed(m);
    await m.settle(200);
    assert.equal(m.repo.read("a.txt"), "one\nDIRTY\nthree\n");
    assert.equal(m.repo.read("b.txt"), A_LINE);
    assert.equal(m.outcome().kind, "done");
    assert.equal(m.world().stash.length, op.id === "stash-pop" ? 0 : 1);
  });

  test(`AC-D4-OP-4 [${op.id}] a conflict: git's words show, the stash stays, the files keep what git made, and the words say the stash is kept`, async () => {
    const m = await mount({ setup: stash1(false, false) });
    m.repo.put("b.txt", lines("one", "two", "three", "HEAD"));
    m.repo.git("commit", "-q", "-am", "head went on");
    await m.view.refresh(m.cx);
    await m.ask("git-refs-list", "stash@{0}", op.label);
    const mark = m.mark();
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    assert.equal(m.outcome().kind, "failed");
    assert.match(m.words("git-result"), /CONFLICT/);
    assert.deepEqual(m.world().stash.map(([h]) => h), [m.extra.a], "the stash stays");
    assert.equal(m.writes(mark).length, 1, "no drop after a conflict");
    assert.match(m.words("git-result"), KEPT);
    assert.ok(m.texts("git-result").includes(STARTED), m.words("git-result"));
    assert.doesNotMatch(m.words("git-result"), /Nothing was done/, "git had started: never \"Nothing was done\"");
    assert.equal(m.view.lock.busy, null);
  });

  test(`AC-D4-OP-4 [${op.id}] the apply ran and git did not answer in time: it is said as no answer with "Some files may have changed. The stash is kept.", never "Nothing was done."`, async () => {
    const m = await mount({ setup: stash1(false, false) });
    await m.ask("git-refs-list", "stash@{0}", op.label);
    m.when(isApply, async (real) => { await real(); throw new Error("timed out"); }, { once: true });
    const mark = m.mark();
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    await m.settle(150);
    assert.equal(m.repo.read("b.txt"), A_LINE, "the fixture: the apply did run");
    assert.equal(m.outcome().kind, "no-answer");
    assert.match(m.words("git-result"), /did not answer/i);
    assert.ok(m.texts("git-result").includes(STARTED), m.words("git-result"));
    assert.doesNotMatch(m.words("git-result"), /Nothing was done/);
    assert.equal(m.writes(mark).length, 1, "a Pop does not drop after an apply that did not answer");
    assert.equal(m.world().stash.length, 1, "the stash is kept");
  });

  test(`AC-D4-OP-5 [${op.id}] a merge in progress dims it with the reason; a request posted anyway opens no card`, async () => {
    const m = await mount({ setup: (repo, ex) => { stash1(false, false)(repo, ex); repo.conflict("a.txt"); } });
    assert.ok(existsSync(`${m.repo.dir}/.git/MERGE_HEAD`));
    await m.view.refresh(m.cx);
    await m.until(() => m.keys("git-refs-list").includes("stash@{0}"));
    m.secondary("git-refs-list", "stash@{0}");
    assert.match(String(m.row(op.label).disabled), /Finish the merge first/);
    const menu = m.menu(), before = m.world(), mark = m.mark();
    assert.equal(m.pressRow(op.label, menu), null, "a dimmed row posts nothing");
    m.post(m.row(op.label).id, menu.target);
    await m.settle(200);
    assert.equal(m.card(), null);
    calm(m, before, mark);
  });

  test(`AC-D4-OP-5 [${op.id}] unresolved conflicts dim it with the reason`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      stash1(false, false)(repo, ex);
      repo.put("b.txt", lines("one", "two", "three", "HEAD"));
      repo.git("commit", "-q", "-am", "head went on");
      repo.gitCode("stash", "apply", ex.a);
    } });
    assert.ok(m.repo.git("ls-files", "-u").length > 0, "the fixture: unmerged paths");
    await m.until(() => m.keys("git-refs-list").includes("stash@{0}"));
    m.secondary("git-refs-list", "stash@{0}");
    assert.match(String(m.row(op.label).disabled), /Resolve the conflicts first/);
    const before = m.world(), mark = m.mark();
    m.post(m.row(op.label).id, m.menu().target);
    await m.settle(200);
    assert.equal(m.card(), null);
    calm(m, before, mark);
  });
}

test("AC-D4-OP-5 with a merge in progress or unresolved conflicts, Drop stays possible and drops the one stash that was shown", async () => {
  for (const how of ["merge", "conflicts"]) {
    const m = await mount({ setup: (repo, ex) => {
      stash1(false, false)(repo, ex);
      if (how === "merge") repo.conflict("a.txt");
      else { repo.put("b.txt", lines("one", "two", "three", "HEAD")); repo.git("commit", "-q", "-am", "head went on"); repo.gitCode("stash", "apply", ex.a); }
    } });
    await m.until(() => m.keys("git-refs-list").includes("stash@{0}"));
    m.secondary("git-refs-list", "stash@{0}");
    assert.equal(m.row("Drop…").disabled, null, `${how}: Drop is not dimmed`);
    await m.ask("git-refs-list", "stash@{0}", "Drop…");
    const before = m.world();
    await confirmed(m);
    await m.settle(200);
    const after = m.world();
    assert.deepEqual(after.stash, [], how);
    sameWorld(before, after, { skip: ["stash", "refs"] });
  }
});

test("AC-D4-OP-5 a detached HEAD: Apply works and the files of the stash come", async () => {
  const m = await mount({ setup: (repo, ex) => { stashed(repo, ex); repo.git("checkout", "-q", "--detach"); } });
  await m.ask("git-refs-list", "stash@{1}", "Apply");
  await confirmed(m);
  assert.equal(m.repo.read("b.txt"), A_LINE);
  assert.equal(m.world().branch, null);
});

test("AC-D4-OP-5 the lock held by Changes dims every one of the six with its reason; a request posted anyway opens no card", async () => {
  const m = await mount({ setup: stashed });
  m.view.lock.running = { action: "stage", root: m.repo.dir, on: null };
  m.draw();
  const before = m.world(), mark = m.mark();
  const rows = [["git-rows", m.extra.c1, ["New branch here…", "New tag here…"]], ["git-refs-list", full("merged"), ["Delete branch…"]], ["git-refs-list", "stash@{1}", ["Apply", "Pop…", "Drop…"]]];
  for (const [list, key, labels] of rows) {
    m.secondary(list, key);
    for (const label of labels) {
      assert.match(String(m.row(label).disabled), /running/i, `${label} is dimmed while git is busy`);
      assert.equal(m.pressRow(label), null);
      m.post(m.row(label).id, m.menu().target);
      await m.settle(80);
      assert.equal(m.card(), null, label);
    }
  }
  m.view.lock.running = null;
  calm(m, before, mark);
});

// =============================== R147(1): every path of the stash must be free ===============================

const link = (repo, to, path) => { mkdirSync(join(repo.dir, path, ".."), { recursive: true }); symlinkSync(to, join(repo.dir, path)); };
// The stash of `rich` holds b.txt (changed), new.txt (added), un.txt and d/deep.txt (untracked). Each blocker puts something where the stash writes.
const BLOCKERS = [
  { id: "an ignored file", names: ["new.txt"], build: (r) => { r.put(".git/info/exclude", "new.txt\n"); r.put("new.txt", "MINE, ignored\n"); } },
  { id: "an ignored file in a folder of the stash", names: ["d/deep.txt"], build: (r) => { r.put(".git/info/exclude", "d/deep.txt\n"); r.put("d/deep.txt", "MINE, ignored\n"); } },
  { id: "an ignored folder in the place of a file", names: ["un.txt"], build: (r) => { r.put(".git/info/exclude", "un.txt/\n"); r.put("un.txt/inner.log", "MINE, ignored\n"); } },
  { id: "an untracked file", names: ["un.txt"], build: (r) => { r.put("un.txt", "MINE\n"); } },
  { id: "an untracked folder in the place of a file", names: ["un.txt"], build: (r) => { r.put("un.txt/inner.txt", "MINE\n"); } },
  { id: "an untracked link to a file of the person", names: ["un.txt"], build: (r) => { r.put("target.dat", "PRECIOUS\n"); link(r, "target.dat", "un.txt"); } },
  { id: "a dangling link", names: ["un.txt"], build: (r) => { link(r, "nowhere.dat", "un.txt"); } },
  { id: "a file in the place of a folder of the stash", names: ["d", "d/deep.txt"], build: (r) => { r.put("d", "MINE, a file\n"); } },
  { id: "a link in the place of a folder of the stash", names: ["d", "d/deep.txt"], build: (r) => { r.put("elsewhere/keep.txt", "MINE\n"); link(r, "elsewhere", "d"); } },
  { id: "a staged change", names: ["b.txt"], build: (r) => { r.put("b.txt", "STAGED\n"); r.git("add", "b.txt"); } },
  { id: "an unstaged change", names: ["b.txt"], build: (r) => { r.put("b.txt", "UNSTAGED\n"); } },
  { id: "a staged deletion", names: ["b.txt"], build: (r) => { r.git("rm", "-q", "b.txt"); } },
  { id: "an unstaged deletion", names: ["b.txt"], build: (r) => { r.rm("b.txt"); } },
  { id: "a staged new file at a path the stash adds", names: ["new.txt"], build: (r) => { r.put("new.txt", "MINE, staged\n"); r.git("add", "new.txt"); } },
  { id: "a name that differs only by case", names: ["new.txt", "NEW.TXT"], folds: true, build: (r) => { r.put("NEW.TXT", "MINE\n"); } },
];

for (const op of APPLY_POP) {
  for (const blocker of BLOCKERS) {
    test(`AC-D4-OP-5 [${op.id}] in the way: ${blocker.id}: nothing is written; every file, the index and the stash stay as they were`, async () => {
      const m = await mount({ setup: (repo, ex) => { rich(repo, ex); blocker.build(repo); } });
      await m.ask("git-refs-list", "stash@{0}", op.label);
      const before = m.world(), mark = m.mark();
      m.click(m.yes());
      assert.ok(await m.until(() => m.outcome()), m.words());
      await m.settle(150);
      if (blocker.folds && !FOLDS_CASE) {
        // A volume that tells the two names apart: there is nothing in the way, the stash applies.
        assert.equal(m.outcome().kind, "done");
        assert.equal(m.repo.read("NEW.TXT"), "MINE\n");
        return;
      }
      const words = m.words("git-result");
      assert.equal(m.outcome().kind, "not-run", words);
      assert.match(words, IN_WAY);
      assert.ok(blocker.names.some((name) => words.includes(name)), `the words name the path: ${words}`);
      assert.doesNotMatch(words, /may have changed/);
      refused(m, before, mark);
      assert.ok(m.writes(mark).every((w) => !/\bstash\s+drop\b/.test(w.args.join(" "))), "no drop");
      assert.equal(m.view.lock.busy, null);
      assert.equal(m.card(), null);
      assert.deepEqual(m.world().stash.map(([h]) => h), [m.extra.a], "the stash stays (Pop too)");
    });
  }

  for (const count of [1, 3, 5]) {
    test(`AC-D4-OP-5 [${op.id}] ${count} of 5 paths of the stash are in the way: nothing is written; the words name ${Math.min(count, 3)} of them`, async () => {
      const paths = ["p1.txt", "p2.txt", "p3.txt", "p4.txt", "p5.txt"];
      const m = await mount({ setup: (repo, ex) => {
        Object.assign(ex, fixture(repo));
        for (const p of paths) repo.put(p, `${p} from the stash\n`);
        repo.git("stash", "push", "-u", "-q", "-m", "five");
        ex.a = repo.git("rev-parse", "stash@{0}").trim();
        for (const p of paths.slice(0, count)) repo.put(p, `${p} MINE\n`);
      } });
      await m.ask("git-refs-list", "stash@{0}", op.label);
      const before = m.world(), mark = m.mark();
      m.click(m.yes());
      assert.ok(await m.until(() => m.outcome()), m.words());
      await m.settle(150);
      const words = m.words("git-result");
      assert.equal(m.outcome().kind, "not-run", words);
      assert.match(words, IN_WAY);
      const named = paths.filter((p) => words.includes(p));
      assert.equal(named.length, Math.min(count, 3), `up to 3 paths are named: ${words}`);
      assert.ok(named.every((p) => paths.slice(0, count).includes(p)), "only paths that are in the way are named");
      if (count === 1) assert.ok(m.texts("git-result").includes("p1.txt is in the way. Nothing was done."), words);
      refused(m, before, mark);
      for (const p of paths.slice(0, count)) assert.equal(m.repo.read(p), `${p} MINE\n`);
    });
  }

  test(`AC-D4-OP-5 [${op.id}] the changes of the person in other files, staged and not, are as they were after one that works: the same content and the same index entries`, async () => {
    const m = await mount({ setup: (repo, ex) => { rich(repo, ex); mine(repo); } });
    await m.ask("git-refs-list", "stash@{0}", op.label);
    const before = m.world(), mark = m.mark();
    const writes = await confirmed(m, { mark });
    await m.settle(200);
    const after = m.world();
    assert.equal(m.outcome().kind, "done", m.words("git-result"));
    assert.equal(writes.length, op.id === "stash-pop" ? 2 : 1, "the apply (and the drop of a Pop): no reset, no read-tree, nothing else");
    assert.deepEqual(without(after, RICH), without(before, RICH), "every other file and every other index entry");
    for (const path of ["b.txt", "new.txt", "un.txt", "d/deep.txt"]) assert.ok(after.files[path], `${path} came from the stash`);
    assert.equal(m.repo.read("b.txt"), A_LINE);
    assert.equal(m.repo.read("a.txt"), "one\nDIRTY\nthree\n");
    assert.equal(m.repo.read("k1.txt"), "k1\nSTAGED\n");
    assert.equal(m.repo.read("k2.txt"), "k2\nUNSTAGED\n");
    assert.equal(m.repo.read("mine.log"), "ignored\n");
    const staged = m.repo.git("diff", "--cached", "--name-only").split("\n").filter(Boolean);
    assert.ok(staged.includes("k1.txt") && staged.includes("c.txt"), `the staged files stay staged: ${staged.join(", ")}`);
    assert.equal(m.repo.git("diff", "--name-only").split("\n").filter(Boolean).includes("k2.txt"), true, "the unstaged file stays unstaged");
    sameWorld(noStashRef(before), noStashRef(after), { skip: ["files", "status", "index", "stash"] });
    assert.deepEqual(after.stash, op.id === "stash-pop" ? [] : before.stash);
  });

  test(`AC-D4-OP-5 [${op.id}] a conflict with newer commits: the stash stays, nothing is reset or unstaged in other files, the words name the files and say "Some files may have changed. The stash is kept."`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      Object.assign(ex, fixture(repo));
      repo.put("k1.txt", "k1\n");
      repo.put("k2.txt", "k2\n");
      repo.git("add", "k1.txt", "k2.txt");
      repo.git("commit", "-q", "-m", "keep");
      ex.a = stashOf(repo, "work A", A_LINE);
      repo.put("b.txt", lines("one", "two", "three", "HEAD"));
      repo.git("commit", "-q", "-am", "head went on");
      mine(repo);
    } });
    await m.ask("git-refs-list", "stash@{0}", op.label);
    const before = m.world(), mark = m.mark();
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()), m.words());
    await m.settle(200);
    const after = m.world(), words = m.words("git-result");
    assert.equal(m.outcome().kind, "failed", words);
    assert.match(words, /CONFLICT/);
    assert.ok(words.includes("b.txt"), `the file with conflict marks is named: ${words}`);
    assert.ok(m.texts("git-result").includes(STARTED), words);
    assert.doesNotMatch(words, /Nothing was done/);
    assert.match(m.repo.read("b.txt"), /<<<<<<<[^]*>>>>>>>/, "git put its marks in the file");
    assert.equal(m.writes(mark).length, 1, "the apply only: no reset, no unstage, no checkout, no drop");
    assert.deepEqual(without(after, ["b.txt"]), without(before, ["b.txt"]), "every other file and every other index entry is as it was");
    sameWorld(before, after, { skip: ["files", "status", "index"] });
    assert.deepEqual(after.stash, before.stash, "the stash stays, Pop too");
    const staged = m.repo.git("diff", "--cached", "--name-only").split("\n").filter(Boolean);
    assert.ok(staged.includes("k1.txt") && staged.includes("c.txt"), `still staged: ${staged.join(", ")}`);
  });
}

// =============================== R147(8): a linked worktree in focus ===============================

const WT = "wt";
const withWorktree = (repo, ex) => {
  rich(repo, ex);
  repo.git("worktree", "add", "-q", "-b", "wtb", join(repo.base, WT), "HEAD");
};
// The state of both worktrees, and what each op did to which.
const both = (m) => ({ main: m.world(), wt: world(viewAt(m.repo, join(m.repo.base, WT))) });

for (const op of APPLY_POP) {
  test(`AC-D4-OP-5 [${op.id}] a linked worktree in focus: only the files and the index of that worktree change; the main worktree stays as it was`, async () => {
    const m = await mount({ setup: (repo, ex) => { withWorktree(repo, ex); mine(repo); } });
    const wt = join(m.repo.base, WT);
    await m.inWorktree(wt);
    await m.ask("git-refs-list", "stash@{0}", op.label);
    const before = both(m), mark = m.mark();
    const writes = await confirmed(m, { mark });
    await m.settle(200);
    const after = both(m);
    assert.equal(m.outcome().kind, "done", m.words("git-result"));
    assert.equal(writes.length, op.id === "stash-pop" ? 2 : 1);
    sameWorld(noStashRef(before.main), noStashRef(after.main), { skip: ["stash"] });
    const view = viewAt(m.repo, wt);
    assert.equal(view.read("b.txt"), A_LINE, "the stash came into the worktree in focus");
    assert.equal(view.read("new.txt"), "new\n");
    assert.equal(view.read("un.txt"), "untracked\n");
    assert.equal(view.read("d/deep.txt"), "deep\n");
    assert.ok(view.index().some((e) => e.endsWith("\tnew.txt")), "the added file is in the index of the worktree");
    assert.ok(!m.repo.exists("un.txt") && !m.repo.exists("new.txt") && !m.repo.exists("d"), "nothing of the stash came into the main worktree");
    assert.deepEqual(after.main.stash, op.id === "stash-pop" ? [] : before.main.stash);
  });

  test(`AC-D4-OP-5 [${op.id}] a linked worktree in focus: the look is of that worktree; a file in the way there stops it, a file in the way only in the main worktree does not`, async () => {
    for (const where of ["wt", "main"]) {
      const m = await mount({ setup: withWorktree });
      const wt = join(m.repo.base, WT);
      (where === "wt" ? viewAt(m.repo, wt) : m.repo).put("un.txt", `MINE in ${where}\n`);
      await m.inWorktree(wt);
      await m.ask("git-refs-list", "stash@{0}", op.label);
      const before = both(m), mark = m.mark();
      m.click(m.yes());
      assert.ok(await m.until(() => m.outcome()), `${where}: ${m.words()}`);
      await m.settle(200);
      const after = both(m);
      if (where === "wt") {
        assert.equal(m.outcome().kind, "not-run", m.words("git-result"));
        assert.ok(m.texts("git-result").includes("un.txt is in the way. Nothing was done."), m.words("git-result"));
        assert.ok(m.writes(mark).length <= 1 && m.writes(mark).every((w) => w.cmd !== "git" && isApply(w.cmd, w.args)), "no write but the script that looks first");
        sameWorld(before.main, after.main);
        sameWorld(before.wt, after.wt);
      } else {
        assert.equal(m.outcome().kind, "done", m.words("git-result"));
        assert.equal(m.repo.read("un.txt"), "MINE in main\n", "the main worktree keeps its file");
        sameWorld(noStashRef(before.main), noStashRef(after.main), { skip: ["stash"] });
        assert.equal(viewAt(m.repo, wt).read("un.txt"), "untracked\n");
      }
    }
  });
}

// =============================== R148(1), (2), (3): whole paths, every parent, renames, conflicts named ===============================

const sane = (text) => String(text).replace(/[\u0000-\u001f\u007f]/g, " ");
const names = (words, text) => words.includes(text) || words.includes(sane(text));
const run = async (m, label, key = "stash@{0}") => {
  await m.ask("git-refs-list", key, label);
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()), m.words());
  await m.settle(120);
};
const next = async (m) => { m.view.gate.dismiss(); await m.view.refresh(m.cx); m.draw(); };

const ODD = ["my file.env", "mañana.env", "it's \"q\".env", "a\nb.env", "[id].tsx", "x\\y.env"];
for (const op of APPLY_POP) {
  test(`AC-D4-OP-5 [${op.id}] paths with a space, an accent, quotes, a newline, glob characters and a backslash are used whole: each one that is in the way (ignored on disk) stops it, naming it; with nothing in the way all come`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      Object.assign(ex, fixture(repo));
      ODD.forEach((name, i) => { repo.put(name, `stash ${i}\n`); if (i % 2 === 0) repo.git("add", "--", name); });
      repo.git("stash", "push", "-u", "-q", "-m", "odd");
      ex.a = repo.git("rev-parse", "stash@{0}").trim();
      repo.put(".git/info/exclude", "*\n!b.txt\n!a.txt\n");
    } });
    for (const name of ODD) {
      m.repo.put(name, "PRECIOUS\n");
      await run(m, op.label);
      const words = m.words("git-result");
      assert.equal(m.outcome().kind, "not-run", `${JSON.stringify(name)}: ${words}`);
      assert.ok(names(words, name), `the path is named whole: ${JSON.stringify(name)} in ${JSON.stringify(words)}`);
      assert.equal(m.repo.read(name), "PRECIOUS\n");
      m.repo.rm(name);
      await next(m);
    }
    assert.equal(m.world().stash.length, 1);
    await run(m, op.label);
    assert.equal(m.outcome().kind, "done", m.words("git-result"));
    ODD.forEach((name, i) => assert.equal(m.repo.read(name), `stash ${i}\n`, JSON.stringify(name)));
  });

  test(`AC-D4-OP-5 [${op.id}] a path that the stash changes and the index no longer knows (taken out of the index, ignored on disk) counts as any other path: it is in the way`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      plain(repo, ex);
      repo.put("b.txt", "S\n");
      repo.git("stash", "push", "-q", "-m", "s");
      ex.a = repo.git("rev-parse", "stash@{0}").trim();
      repo.git("rm", "-q", "--cached", "b.txt");
      repo.git("commit", "-q", "-m", "untrack");
      repo.put(".git/info/exclude", "b.txt\n");
      repo.put("b.txt", "PRECIOUS\n");
    } });
    const before = m.world(), mark = m.mark();
    await run(m, op.label);
    assert.equal(m.outcome().kind, "not-run", m.words("git-result"));
    assert.ok(m.texts("git-result").includes("b.txt is in the way. Nothing was done."), m.words("git-result"));
    refused(m, before, mark);
    assert.equal(m.repo.read("b.txt"), "PRECIOUS\n");
  });

  test(`AC-D4-OP-5 [${op.id}] a file or a link in the place of a folder one, two or three levels above a path of the stash is in the way`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      plain(repo, ex);
      repo.put("p/q/r/s.txt", "stash\n");
      repo.git("stash", "push", "-u", "-q", "-m", "deep");
      ex.a = repo.git("rev-parse", "stash@{0}").trim();
    } });
    for (const where of ["p/q/r", "p/q", "p"]) {
      m.repo.put(where, "MINE, a file\n");
      const before = m.world(), mark = m.mark();
      await run(m, op.label);
      assert.equal(m.outcome().kind, "not-run", `${where}: ${m.words("git-result")}`);
      assert.match(m.words("git-result"), IN_WAY);
      refused(m, before, mark);
      m.repo.rm(where);
      m.repo.rm("p");
      await next(m);
    }
  });

  test(`AC-D4-OP-5 [${op.id}] an untracked path of the stash that is tracked now (committed since, clean) is in the way: the untracked part needs nothing on disk`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      plain(repo, ex);
      repo.put("b.txt", "T\n");
      repo.put("u", "u\n");
      repo.git("stash", "push", "-q", "-u", "-m", "s");
      ex.a = repo.git("rev-parse", "stash@{0}").trim();
      repo.put("u", "committed\n");
      repo.git("add", "u");
      repo.git("commit", "-q", "-m", "u");
    } });
    const before = m.world(), mark = m.mark();
    await run(m, op.label);
    assert.equal(m.outcome().kind, "not-run", m.words("git-result"));
    assert.ok(m.texts("git-result").includes("u is in the way. Nothing was done."), m.words("git-result"));
    refused(m, before, mark);
  });

  test(`AC-D4-OP-5 [${op.id}] a folder renamed since the stash (d to e) with an ignored e/new kept: git does not follow the rename, e/new keeps its content, the stash's d/new comes where it was asked`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      plain(repo, ex);
      for (const i of [1, 2, 3]) repo.put(`d/${i}`, `file ${i}\nl\nm\nn\n`);
      repo.git("add", "-A");
      repo.git("commit", "-q", "-m", "d");
      repo.put("d/new", "stash\n");
      repo.git("add", "d/new");
      repo.git("stash", "push", "-q", "-m", "s");
      ex.a = repo.git("rev-parse", "stash@{0}").trim();
      repo.git("mv", "d", "e");
      repo.git("commit", "-q", "-m", "ren");
      repo.put(".git/info/exclude", "new\n");
      repo.put("e/new", "PRECIOUS\n");
    } });
    const before = m.world();
    await run(m, op.label);
    assert.equal(m.repo.read("e/new"), "PRECIOUS\n", `nothing was written to a path nobody looked at: ${m.words("git-result")}`);
    assert.deepEqual(without(m.world(), ["d"]).files, without(before, ["d"]).files, "no other file changed");
    if (m.outcome().kind === "done") assert.equal(m.repo.read("d/new"), "stash\n");
    else assert.ok(listed(m, m.extra.a), "if it did not run the stash stays");
  });

  test(`AC-D4-OP-5 [${op.id}] a file renamed since the stash (a to z) gives a conflict, the stash stays, and the person's staged change in the renamed file is as it was`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      Object.assign(ex, fixture(repo));
      repo.put("a8.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
      repo.git("add", "a8.txt");
      repo.git("commit", "-q", "-m", "a8");
      repo.put("a8.txt", "1\n2\n3\n4\n5\n6\n7\nS8\n");
      repo.git("stash", "push", "-q", "-m", "s");
      ex.a = repo.git("rev-parse", "stash@{0}").trim();
      repo.git("mv", "a8.txt", "z8.txt");
      repo.git("commit", "-q", "-m", "ren");
      repo.put("z8.txt", "1\n2\n3\n4\n5\n6\n7\nMINE\n");
      repo.git("add", "z8.txt");
    } });
    const before = m.world(), mark = m.mark();
    await run(m, op.label);
    assert.equal(m.outcome().kind, "failed", m.words("git-result"));
    assert.ok(m.texts("git-result").includes(STARTED), m.words("git-result"));
    assert.equal(m.repo.read("z8.txt"), "1\n2\n3\n4\n5\n6\n7\nMINE\n", "the renamed file is not written");
    assert.deepEqual(m.world().stash, before.stash, "the stash stays");
    assert.equal(m.writes(mark).length, 1, "only the apply");
    assert.deepEqual(without(m.world(), ["a8.txt"]), without(before, ["a8.txt"]), "every other file and index entry is as it was");
  });

  for (const n of [2, 4]) {
    test(`AC-D4-OP-5 [${op.id}] ${n} files with conflicts: the words name ${Math.min(n, 3)} of them (up to 3)`, async () => {
      const files = ["c1.txt", "c2.txt", "c3.txt", "c4.txt"].slice(0, n);
      const m = await mount({ setup: (repo, ex) => {
        Object.assign(ex, fixture(repo));
        for (const f of files) repo.put(f, "1\n2\n3\n4\n5\n6\n7\n8\n");
        repo.git("add", "-A");
        repo.git("commit", "-q", "-m", "files");
        for (const f of files) repo.put(f, "1\n2\n3\n4\n5\n6\n7\nS8\n");
        repo.git("stash", "push", "-q", "-m", "s");
        ex.a = repo.git("rev-parse", "stash@{0}").trim();
        for (const f of files) repo.put(f, "1\n2\n3\n4\n5\n6\n7\nH8\n");
        repo.git("commit", "-q", "-am", "head went on");
      } });
      await run(m, op.label);
      const words = m.words("git-result");
      assert.equal(m.outcome().kind, "failed", words);
      assert.equal(files.filter((f) => words.includes(f)).length, Math.min(n, 3), words);
      assert.ok(m.texts("git-result").includes(STARTED), words);
      assert.equal(m.world().stash.length, 1);
    });
  }
}
