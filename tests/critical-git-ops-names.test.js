// AC-D4-OP-2 and AC-D4-OP-3 [critical: data], part 3 of 4 (R147(10)): the names of "New branch here…" and "New tag here…", and "Delete branch…".
// The road of every write is in critical-git-ops-refs.test.js; here: what the card asks and refuses, and what is created or deleted.
//   - OP-2: the yes creates the ref exactly at the commit of the row (HEAD, index and files do not change); a name that is empty, not valid, starts
//     with "-", is HEAD or @, exists, or differs only by case or Unicode form from another one (folders too) is refused in words and the card stays.
//   - OP-3: `git branch -d` only, never a force flag; "Not merged: nothing was deleted."; the row is dimmed for the current branch, one open in
//     another worktree and (R147(5)) a branch with a twin; a branch that moves between the check and `-d` leaves a way back that holds the commit
//     git printed (R147(5)); the words never promise the way back (R147(6)).
import { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cleanTemps } from "./support/repo-kit.js";
import {
  mount, test, sleep, fixture, withRemote, plain, crowd, sameWorld, refsMoved, NOTHING, lines, STALE, NOT_MERGED, TWIN_REASON, BACK_NOTE, SETTINGS, fakeGit, full, tag,
  E_NFC, E_NFD, E_UP, N_NFC, N_NFD, CTRL, DEL, WIDE, SHELL_NAMES, FORCE, isWriteExec, mkRef, said, confirmed, runLine, calm,
} from "./support/d4c-kit.js";

after(cleanTemps);

// =============================== AC-D4-OP-2: a branch or a tag at a commit ===============================

const KINDS = [
  { id: "branch-at", label: "New branch here…", ref: full, other: tag },
  { id: "tag-at", label: "New tag here…", ref: tag, other: full },
];
const here = (kind, hash) => (m) => m.ask("git-rows", hash ?? m.extra.c1, kind.label);

for (const kind of KINDS) {
  test(`AC-D4-OP-2 [${kind.id}] the yes creates it exactly at the commit, with a modified, a staged, an untracked and an ignored file: HEAD, index and files do not change; gpg settings do not matter`, async () => {
    const m = await mount({ setup: (repo, ex) => {
      Object.assign(ex, fixture(repo));
      repo.git("config", "tag.gpgSign", "true");
      repo.git("config", "commit.gpgsign", "true");
      repo.git("config", "gpg.program", "false");
      crowd(repo);
    } });
    assert.equal(m.repo.rows().length, 3, "the fixture: three changed files");
    await here(kind)(m);
    m.type("topic");
    const before = m.world(), index = m.repo.indexBytes(), mark = m.mark();
    const writes = await confirmed(m, { mark });
    assert.equal(writes.length, 1);
    const after = m.world();
    assert.deepEqual(refsMoved(before, after), { ...NOTHING, added: { [kind.ref("topic")]: m.extra.c1 } }, "at the commit of the row, not at HEAD");
    sameWorld(before, after, { skip: ["refs"] });
    assert.ok(m.repo.indexBytes().equals(index), "the index file is byte for byte the same");
    assert.equal(m.outcome().kind, "done");
    assert.equal(m.repo.git("cat-file", "-t", kind.ref("topic")).trim(), "commit", "no tag object, no commit made");
    assert.equal(m.repo.git("stash", "list"), "");
  });

  test(`AC-D4-OP-2 [${kind.id}] the card names the first 7 characters of the commit and asks a name`, async () => {
    const m = await mount({ setup: plain });
    await here(kind)(m);
    assert.ok(m.words("git-confirm").includes(m.extra.c1.slice(0, 7)), m.words("git-confirm"));
    assert.ok(m.input(), "an Input for the name");
    assert.equal(m.input().value(), "", "the name starts empty");
  });

  const BAD = ["", "   ", "-x", "--force", "-", "--orphan", "a b", "a..b", "a~1", "a^", "a:b", "a?b", "a*b", "a[b", "a\\b", "x.lock", "a/", "/a", "a//b", ".hidden", "foo/.bar",
    "a.", "@", "@{-1}", "a@{b", "HEAD", "new\nline", "tab\tx", `${CTRL}x`, `a${DEL}b`];
  test(`AC-D4-OP-2 [${kind.id}] a name that is empty, invalid, starts with "-" or is HEAD or @ is refused in words; the card stays and nothing is written`, async () => {
    const m = await mount({ setup: plain });
    await here(kind)(m);
    const card = m.card(), before = m.world(), mark = m.mark();
    for (const name of BAD) {
      m.type(name);
      m.click(m.yes());
      await m.afterYes();
      assert.equal(m.card(), card, `the card stays for ${JSON.stringify(name)}`);
      assert.ok(m.byId("git-confirm"));
      assert.ok(m.words("git-confirm-error").replace(/[ |]/g, "") !== "", `${JSON.stringify(name)} is refused in words`);
      assert.deepEqual(m.writes(mark), [], `no write for ${JSON.stringify(name)}`);
      assert.equal(m.view.lock.busy, null);
    }
    sameWorld(before, m.world());
    // The same card is still usable.
    m.type("fine");
    const writes = await confirmed(m, { mark });
    assert.equal(writes.length, 1);
    assert.deepEqual(refsMoved(before, m.world()), { ...NOTHING, added: { [kind.ref("fine")]: m.extra.c1 } });
  });

  // Existing names: loose, packed only, NFC, NFD (written as given), a folder of a name and a name in a folder.
  const EXISTING_PACKED = ["packed", "leaf", `${N_NFD}-nfd`, "dir/x"];
  const EXISTING_LOOSE = ["topic", `${E_NFC}-nfc`, "team/x", "a/b"];
  const existing = (repo, ex) => {
    Object.assign(ex, fixture(repo));
    const { c2 } = ex;
    for (const name of EXISTING_PACKED) mkRef(repo, kind.ref(name), c2);
    repo.git("pack-refs", "--all");
    for (const name of EXISTING_LOOSE) mkRef(repo, kind.ref(name), c2);
  };
  const TWINS = [
    ["topic", "the same name"], ["Topic", "a case twin"], ["TOPIC", "a case twin"], ["packed", "the same name, packed"], ["PACKED", "a case twin of a packed ref"],
    ["Packed", "a case twin of a packed ref"], [`${E_NFD}-nfc`, "NFD of an NFC name"], [`${E_UP}-NFC`, "a case and Unicode twin"], [`${N_NFC}-nfd`, "NFC of an NFD name"],
    ["leaf/child", "inside a name that exists"], ["LEAF/child", "inside a case twin of a name"], ["a", "a folder of a name"], ["A", "a case twin of a folder"], ["team", "a folder"],
    ["Team/y", "a folder spelled another way"], ["TEAM/z", "a folder spelled another way"], ["dir", "a folder of a packed name"], ["a/b/c", "inside a name"], ["A/B", "a case twin of a name in a folder"],
  ];
  test(`AC-D4-OP-2 [${kind.id}] a name that exists, or differs only by case or Unicode form (also packed refs; folders too), is refused; nothing moves, nothing is written`, async () => {
    const m = await mount({ setup: existing });
    const refs = Object.keys(m.world().refs);
    // git writes a name as it is read from the folder: compare what it lists in one Unicode form.
    const listed = refs.map((r) => r.normalize("NFC"));
    for (const name of [...EXISTING_PACKED, ...EXISTING_LOOSE]) assert.ok(listed.includes(kind.ref(name).normalize("NFC")), `the fixture has ${name}`);
    await here(kind)(m);
    const card = m.card(), before = m.world(), mark = m.mark();
    for (const [name, why] of TWINS) {
      m.type(name);
      m.click(m.yes());
      await m.afterYes();
      assert.equal(m.card(), card, `the card stays for ${JSON.stringify(name)} (${why})`);
      assert.ok(m.words("git-confirm-error").replace(/[ |]/g, "") !== "", `${JSON.stringify(name)} is refused in words (${why})`);
      assert.deepEqual(m.writes(mark), [], `no write for ${JSON.stringify(name)} (${why})`);
    }
    sameWorld(before, m.world());
    assert.deepEqual(refsMoved(before, m.world()), NOTHING, "an existing branch or tag never moves");
    // Control: a free name at the same card.
    m.type("free");
    await confirmed(m, { mark });
    assert.deepEqual(refsMoved(before, m.world()), { ...NOTHING, added: { [kind.ref("free")]: m.extra.c1 } });
  });

  test(`AC-D4-OP-2 [${kind.id}] a name that is a branch and a tag at once is not a twin: a tag may share the name of a branch`, async () => {
    const m = await mount({ setup: (repo, ex) => { Object.assign(ex, fixture(repo)); mkRef(repo, kind.other("shared"), ex.c2); } });
    await here(kind)(m);
    m.type("shared");
    const before = m.world();
    const writes = await confirmed(m);
    assert.equal(writes.length, 1);
    assert.deepEqual(refsMoved(before, m.world()), { ...NOTHING, added: { [kind.ref("shared")]: m.extra.c1 } });
  });

  test(`AC-D4-OP-2 [${kind.id}] a name created between the card and the yes: never forced, the existing ref stays where it was`, async () => {
    const m = await mount({ setup: plain });
    await here(kind)(m);
    m.type("late");
    mkRef(m.repo, kind.ref("late"), m.extra.c2);
    const before = m.world(), mark = m.mark();
    m.click(m.yes());
    await m.settle(500);
    assert.equal(m.world().refs[kind.ref("late")], m.extra.c2, "the ref that exists was not moved");
    assert.deepEqual(refsMoved(before, m.world()), NOTHING);
    assert.deepEqual(m.writes(mark).flatMap((w) => w.args.filter((a) => FORCE.includes(a))), []);
    sameWorld(before, m.world());
    assert.equal(m.view.lock.busy, null);
  });

  test(`AC-D4-OP-2 [${kind.id}] names with quotes, shell words and Unicode reach git as one name: created literally, nothing else runs`, async () => {
    const names = [...SHELL_NAMES, WIDE];
    const m = await mount({ setup: plain });
    for (const name of names) {
      await here(kind)(m);
      m.type(name);
      const before = m.world();
      const writes = await confirmed(m);
      assert.equal(writes.length, 1, name);
      assert.deepEqual(refsMoved(before, m.world()), { ...NOTHING, added: { [kind.ref(name)]: m.extra.c1 } }, name);
      assert.equal(m.outcome().kind, "done", name);
      assert.equal(m.repo.exists("pwned") || m.repo.exists("pwned2") || m.repo.exists("pwned3"), false, "no shell ran");
      m.view.gate.dismiss();
      await m.view.refresh(m.cx);
      m.draw();
    }
  });

  test(`AC-D4-OP-2 [${kind.id}] a hook that fails (reference-transaction): the outcome is failed with git's words, nothing is created, nothing else moved`, async () => {
    const m = await mount({ setup: plain });
    await here(kind)(m);
    m.type("hooked");
    m.repo.hook("reference-transaction", '[ "$1" = prepared ] && exit 1\nexit 0');
    const before = m.world();
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    assert.equal(m.outcome().kind, "failed");
    assert.ok(m.words("git-result").replace(/[ |]/g, "") !== "");
    sameWorld(before, m.world());
    assert.equal(m.view.lock.busy, null);
  });

  test(`AC-D4-OP-2 [${kind.id}] a detached HEAD stays detached and where it was`, async () => {
    const m = await mount({ setup: (repo, ex) => { Object.assign(ex, fixture(repo)); repo.git("checkout", "-q", "--detach", ex.c2); } });
    await here(kind)(m);
    m.type("from-detached");
    const before = m.world();
    await confirmed(m);
    const after = m.world();
    assert.equal(after.branch, null, "still detached");
    assert.deepEqual(refsMoved(before, after), { ...NOTHING, added: { [kind.ref("from-detached")]: m.extra.c1 } });
    sameWorld(before, after, { skip: ["refs"] });
  });

  test(`AC-D4-OP-2 [${kind.id}] a merge in progress is not touched: files, index and MERGE_HEAD stay`, async () => {
    const m = await mount({ setup: (repo, ex) => { Object.assign(ex, fixture(repo)); repo.conflict("a.txt"); } });
    assert.ok(existsSync(`${m.repo.dir}/.git/MERGE_HEAD`), "the fixture: a merge stopped on a conflict");
    await here(kind)(m);
    m.type("during-merge");
    const before = m.world(), mark = m.mark();
    await confirmed(m, { mark });
    const after = m.world();
    sameWorld(before, after, { skip: ["refs"] });
    assert.ok(existsSync(`${m.repo.dir}/.git/MERGE_HEAD`));
    assert.deepEqual(Object.keys(refsMoved(before, after).moved), []);
  });

  test(`AC-D4-OP-2 [${kind.id}] HEAD moved after the card: a ref made is at the commit of the row; the move is all that changed besides it`, async () => {
    const m = await mount({ setup: plain });
    await here(kind)(m);
    m.type("after-move");
    m.repo.put("a.txt", "one\nmoved\nthree\n");
    m.repo.git("commit", "-q", "-am", "moved on");
    const moved = m.world(), mark = m.mark();
    m.click(m.yes());
    await m.settle(600);
    const after = m.world();
    const delta = refsMoved(moved, after);
    assert.deepEqual(delta.moved, {});
    assert.deepEqual(delta.removed, {});
    if (Object.keys(delta.added).length) assert.deepEqual(delta.added, { [kind.ref("after-move")]: m.extra.c1 });
    sameWorld(moved, after, { skip: ["refs"] });
    assert.ok(m.writes(mark).length <= 1);
    assert.equal(m.view.lock.busy, null);
  });

  test(`AC-D4-OP-2 [${kind.id}] a request for a commit that the history does not show runs nothing`, async () => {
    const m = await mount({ setup: plain });
    m.secondary("git-rows", m.extra.c1);
    const menu = m.menu();
    const bogus = { ...menu, target: { ...menu.target, commit: "f".repeat(40) } };
    const request = m.pressRow(kind.label, bogus);
    assert.ok(request);
    const before = m.world(), mark = m.mark();
    await m.settle(200);
    if (m.card()) { m.type("bogus"); m.click(m.yes()); await m.settle(300); }
    assert.deepEqual(refsMoved(before, m.world()), NOTHING);
    sameWorld(before, m.world());
    assert.deepEqual(m.writes(mark).filter((w) => !w.args.includes("f".repeat(40))), []);
  });
}

// =============================== AC-D4-OP-3: delete a local branch ===============================

const del = (m, name = "merged") => m.ask("git-refs-list", full(name), "Delete branch…");

test("AC-D4-OP-3 the card names the branch and its last commit; the yes runs git branch -d, only that, and the branch is gone", async () => {
  const m = await mount({ setup: plain });
  await del(m);
  const text = m.words("git-confirm");
  assert.ok(text.includes("merged"), text);
  assert.ok(text.includes(m.extra.c1.slice(0, 7)), `the last commit of the branch: ${text}`);
  const before = m.world(), mark = m.mark();
  const writes = await confirmed(m, { mark });
  assert.equal(writes.length, 1);
  assert.match(writes[0].args.join(" "), /\bbranch\b[^]*\s(-d|--delete)\b/, JSON.stringify(writes[0].args));
  assert.ok(writes[0].args.includes("merged") || writes[0].args.includes(full("merged")));
  assert.deepEqual(writes[0].args.filter((a) => FORCE.includes(a)), []);
  assert.deepEqual(refsMoved(before, m.world()), { ...NOTHING, removed: { [full("merged")]: m.extra.c1 } });
});

test("AC-D4-OP-3 a branch that is not merged: git refuses, nothing is deleted, the words are \"Not merged: nothing was deleted.\", no second try with force", async () => {
  const m = await mount({ setup: plain });
  await del(m, "unmerged");
  const before = m.world(), mark = m.mark();
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()));
  assert.equal(m.outcome().kind, "failed");
  assert.ok(said(m, NOT_MERGED), m.words());
  assert.equal(m.writes(mark).length, 1, "one write, no retry");
  assert.deepEqual(m.writes(mark).flatMap((w) => w.args.filter((a) => FORCE.includes(a))), [], "no -D anywhere");
  sameWorld(before, m.world());
  assert.equal(m.world().refs[full("unmerged")], m.extra.u);
});

test("AC-D4-OP-3 the branch moved after the press (still merged, or not): yes runs nothing and says the repo changed; a poll that lands does not change what was drawn", async () => {
  for (const to of ["c2", "u"]) {
    const m = await mount({ setup: plain });
    await del(m);
    m.repo.git("update-ref", full("merged"), m.extra[to]);
    await m.view.refresh(m.cx);
    m.draw();
    const before = m.world(), mark = m.mark();
    m.click(m.yes());
    assert.ok(await m.until(() => said(m, STALE)), m.words());
    await sleep(120);
    calm(m, before, mark);
    assert.equal(m.world().refs[full("merged")], m.extra[to]);
    assert.equal(m.view.lock.busy, null);
  }
});

test("AC-D4-OP-3 the branch moved between the right press and the pick of the row (a poll landed): no card opens and nothing runs", async () => {
  const m = await mount({ setup: plain });
  m.secondary("git-refs-list", full("merged"));
  const menu = m.menu();
  m.repo.git("update-ref", full("merged"), m.extra.c2);
  await m.view.refresh(m.cx);
  m.draw();
  const before = m.world(), mark = m.mark();
  assert.ok(m.pressRow("Delete branch…", menu));
  await m.settle(200);
  assert.equal(m.card(), null, "the row as it was drawn named another commit");
  calm(m, before, mark);
});

test("AC-D4-OP-3 the branch is deleted after the press: yes runs nothing", async () => {
  const m = await mount({ setup: plain });
  await del(m);
  m.repo.git("branch", "-q", "-D", "merged");
  const before = m.world(), mark = m.mark();
  m.click(m.yes());
  await m.settle(300);
  calm(m, before, mark);
  assert.equal(m.view.lock.busy, null);
  assert.ok(m.outcome() || m.card() === null);
});

test("AC-D4-OP-3 the repo moves to the branch after the press (it is current now): the branch is not deleted", async () => {
  const m = await mount({ setup: plain });
  await del(m);
  m.repo.git("checkout", "-q", "merged");
  const before = m.world(), mark = m.mark();
  m.click(m.yes());
  await m.settle(300);
  assert.deepEqual(m.writes(mark), []);
  sameWorld(before, m.world());
});

test("AC-D4-OP-3 the branch is checked out in another worktree after the press: it is not deleted", async () => {
  const m = await mount({ setup: plain });
  await del(m);
  m.repo.git("worktree", "add", "-q", `${m.repo.base}/wt-late`, "merged");
  const before = m.world();
  m.click(m.yes());
  await m.settle(400);
  assert.equal(m.world().refs[full("merged")], m.extra.c1, "the branch is still there");
  sameWorld(before, m.world());
});

test("AC-D4-OP-3 the current branch and a branch open in another worktree are dimmed with their reason; a request that is posted anyway opens no card", async () => {
  const m = await mount({ setup: (repo, ex) => { plain(repo, ex); repo.git("worktree", "add", "-q", "-b", "wtb", `${repo.base}/wt`, ex.c2); } });
  const before = m.world(), mark = m.mark();
  m.secondary("git-refs-list", full("main"));
  assert.match(m.row("Delete branch…").disabled, /Current branch/);
  const current = m.menu();
  m.secondary("git-refs-list", full("wtb"));
  assert.match(m.row("Delete branch…").disabled, /Open in wt/);
  const other = m.menu();
  m.secondary("git-refs-list", full("merged"));
  assert.equal(m.row("Delete branch…").disabled, null, "control: a merged branch can be deleted");
  assert.equal(m.pressRow("Delete branch…", current), null, "a dimmed row posts nothing");
  assert.equal(m.pressRow("Delete branch…", other), null);
  // Posted by hand (a replay): the module still opens nothing.
  const id = current.items.find((i) => i.label === "Delete branch…").id;
  m.post(id, current.target);
  m.post(id, other.target);
  await m.settle(200);
  assert.equal(m.card(), null);
  calm(m, before, mark);
});

test("AC-D4-OP-3 a detached HEAD: a merged branch is deleted, HEAD stays where it was", async () => {
  const m = await mount({ setup: (repo, ex) => { plain(repo, ex); repo.git("checkout", "-q", "--detach", ex.c2); } });
  await del(m);
  const before = m.world();
  await confirmed(m);
  const after = m.world();
  assert.deepEqual(refsMoved(before, after), { ...NOTHING, removed: { [full("merged")]: m.extra.c1 } });
  sameWorld(before, after, { skip: ["refs"] });
  assert.equal(after.branch, null);
});

test("AC-D4-OP-3 a branch that only the packed refs hold is deleted from them", async () => {
  const m = await mount({ setup: (repo, ex) => { plain(repo, ex); repo.git("pack-refs", "--all"); } });
  assert.equal(m.repo.exists(".git/refs/heads/merged"), false, "the fixture: no loose ref");
  await del(m);
  const before = m.world();
  await confirmed(m);
  assert.deepEqual(refsMoved(before, m.world()), { ...NOTHING, removed: { [full("merged")]: m.extra.c1 } });
  assert.equal(m.repo.gitCode("rev-parse", "--verify", "-q", full("merged")).code, 1);
  assert.ok(!m.repo.read(".git/packed-refs").split("\n").some((l) => l.endsWith(` ${full("merged")}`)), "gone from packed-refs too");
});

test("AC-D4-OP-3 a branch that is merged only to its upstream is deleted (R144: its commits are in the remote branch); the outcome is git's own", async () => {
  const m = await mount({ setup: (repo, ex) => { plain(repo, ex); withRemote(repo); } });
  assert.equal(m.repo.gitCode("merge-base", "--is-ancestor", m.extra.up, "main").code, 1, "the fixture: not merged to main");
  assert.equal(m.repo.git("rev-parse", "--abbrev-ref", "up@{upstream}").trim(), "origin/up", "the fixture: its upstream has the commit");
  await del(m, "up");
  const before = m.world();
  await confirmed(m);
  const after = m.world();
  assert.deepEqual(refsMoved(before, after), { ...NOTHING, removed: { [full("up")]: m.extra.up } });
  assert.equal(after.refs["refs/remotes/origin/up"], m.extra.up, "the remote branch keeps the commits");
  assert.equal(m.outcome().kind, "done");
});

test("AC-D4-OP-3 a branch whose name looks like a flag, HEAD or @ is dimmed with a reason; no request deletes it or anything else", async () => {
  const names = ["-x", "--force", "-D", "--delete", "HEAD", "@"];
  const m = await mount({ setup: (repo, ex) => { plain(repo, ex); for (const n of names) mkRef(repo, full(n), ex.c1); } });
  const before = m.world(), mark = m.mark();
  for (const n of names) {
    m.secondary("git-refs-list", full(n));
    const row = m.row("Delete branch…");
    assert.match(String(row.disabled), /terminal/i, `${n} is dimmed`);
    assert.equal(m.pressRow("Delete branch…"), null);
    m.post(row.id, m.menu().target);
    await m.settle(100);
    assert.equal(m.card(), null, n);
  }
  calm(m, before, mark);
});

test("AC-D4-OP-3 branch names with quotes, shell words and Unicode are deleted exactly, one at a time", async () => {
  const names = [...SHELL_NAMES.slice(0, 4), WIDE];
  const m = await mount({ setup: (repo, ex) => { plain(repo, ex); for (const n of names) mkRef(repo, full(n), ex.c1); } });
  for (const n of names) {
    await del(m, n);
    const before = m.world();
    await confirmed(m);
    assert.deepEqual(refsMoved(before, m.world()), { ...NOTHING, removed: { [full(n)]: m.extra.c1 } }, n);
    assert.equal(m.repo.exists("pwned") || m.repo.exists("pwned2") || m.repo.exists("pwned3"), false);
    m.view.gate.dismiss();
    await m.view.refresh(m.cx);
    m.draw();
  }
});

test("AC-D4-OP-3 the outcome of a delete gives the hash and the command that brings the branch back; run as given it restores it", async () => {
  const names = ["merged", SHELL_NAMES[0], SHELL_NAMES[1], "x;z", WIDE];
  const m = await mount({ setup: (repo, ex) => { plain(repo, ex); for (const n of names.slice(1)) mkRef(repo, full(n), ex.c1); } });
  for (const n of names) {
    await del(m, n);
    await confirmed(m);
    await m.settle(200);
    const words = m.words("git-result");
    assert.ok(words.includes(m.extra.c1), `the whole hash: ${words}`);
    const line = m.texts("git-result").find((s) => /^git branch /.test(String(s)));
    assert.ok(line, `the command is drawn whole: ${words}`);
    assert.ok(line.endsWith(m.extra.c1), line);
    assert.equal(m.repo.gitCode("rev-parse", "--verify", "-q", full(n)).code, 1, "the branch is gone");
    runLine(m.repo, line);
    assert.equal(m.repo.git("rev-parse", full(n)).trim(), m.extra.c1, `${n} is back at its commit`);
    assert.equal(m.repo.exists("pwned"), false);
    m.view.gate.dismiss();
    await m.view.refresh(m.cx);
    m.draw();
  }
});

test("AC-D4-OP-3 the delete ran and git did not answer in time: a branch that is gone comes with its hash and the way back; one that is still there does not", async () => {
  const m = await mount({ setup: plain });
  await del(m);
  m.when((cmd, args) => isWriteExec(cmd, args), async (real) => { await real(); throw new Error("timed out"); }, { once: true });
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()));
  await m.settle(150);
  assert.equal(m.outcome().kind, "no-answer");
  assert.equal(m.repo.gitCode("rev-parse", "--verify", "-q", full("merged")).code, 1, "the fixture: the delete did run");
  const line = m.texts("git-result").find((s) => /^git branch /.test(String(s)));
  assert.ok(line && line.endsWith(m.extra.c1), m.words("git-result"));
  runLine(m.repo, line);
  assert.equal(m.repo.git("rev-parse", full("merged")).trim(), m.extra.c1);
  const n = await mount({ setup: plain });
  await del(n);
  n.reject((cmd, args) => isWriteExec(cmd, args), "timed out", { once: true });
  n.click(n.yes());
  assert.ok(await n.until(() => n.outcome()));
  assert.equal(n.outcome().kind, "no-answer");
  assert.ok(!n.texts("git-result").some((s) => /^git branch /.test(String(s))), "the branch is still there: no way back is offered");
});

// ---- R147(5) and (6): twins, a branch that moves, the words ----

// A branch and a twin (it differs only by case): one packed, the other loose, or both packed. `topic` is not merged (u), `TOPIC` is (c2).
const TWIN_SETUPS = {
  "one packed, one loose": (repo, ex) => {
    plain(repo, ex);
    mkRef(repo, full("topic"), ex.u);
    repo.git("pack-refs", "--all");
    mkRef(repo, full("TOPIC"), ex.c2);
  },
  "both packed": (repo, ex) => {
    plain(repo, ex);
    mkRef(repo, full("topic"), ex.u);
    repo.git("pack-refs", "--all");
    mkRef(repo, full("TOPIC"), ex.c2);
    repo.git("pack-refs", "--all");
  },
};

test("AC-D4-OP-3 a branch with a twin (another local branch that differs only by case), loose or packed, is dimmed with the words of R147; a request posted anyway opens no card; both stay", async () => {
  for (const [how, setup] of Object.entries(TWIN_SETUPS)) {
    const m = await mount({ setup });
    const refs = Object.keys(m.world().refs).filter((r) => /^refs\/heads\/topic$/i.test(r));
    assert.equal(refs.length, 2, `${how}: the fixture has both names: ${refs.join(", ")}`);
    const before = m.world(), mark = m.mark();
    for (const key of [full("topic"), full("TOPIC")]) {
      m.secondary("git-refs-list", key);
      const row = m.row("Delete branch…");
      assert.equal(row.disabled, TWIN_REASON, `${how}: ${key}`);
      assert.equal(m.pressRow("Delete branch…"), null, `${how}: a dimmed row posts nothing`);
      m.post(row.id, m.menu().target);
      await m.settle(100);
      assert.equal(m.card(), null, `${how}: ${key}`);
    }
    calm(m, before, mark);
    // Control: a branch without a twin next to them can be deleted.
    m.secondary("git-refs-list", full("merged"));
    assert.equal(m.row("Delete branch…").disabled, null);
  }
});

test("AC-D4-OP-3 a twin that appears after the card: the yes runs nothing and says the repo changed; both branches stay where they were", async () => {
  for (const [how, setup] of Object.entries(TWIN_SETUPS)) {
    const m = await mount({ setup: (repo, ex) => { plain(repo, ex); mkRef(repo, full("solo"), ex.c2); repo.git("pack-refs", "--all"); } });
    await del(m, "solo");
    // The twin comes (loose beside the packed one), or comes and is packed too.
    mkRef(m.repo, full("SOLO"), m.extra.u);
    if (how === "both packed") m.repo.git("pack-refs", "--all");
    await m.view.refresh(m.cx);
    m.draw();
    const before = m.world(), mark = m.mark();
    m.click(m.yes());
    assert.ok(await m.until(() => said(m, STALE)), `${how}: ${m.words()}`);
    await sleep(120);
    calm(m, before, mark);
    assert.equal(m.world().refs[full("solo")], m.extra.c2);
    assert.equal(m.world().refs[full("SOLO")], m.extra.u);
  }
});

test("AC-D4-OP-3 the branch moves between the re-check and git branch -d: when git deletes it, the way back holds the commit git printed, not the one of the card", async () => {
  const m = await mount({ setup: plain });
  await del(m);
  let before = null;
  m.when((cmd, args) => isWriteExec(cmd, args), async (real) => { m.repo.git("update-ref", full("merged"), m.extra.c2); before = m.world(); return real(); }, { once: true });
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()));
  await m.settle(200);
  assert.ok(before, "the branch moved right before git branch -d");
  assert.equal(m.outcome().kind, "done", m.words("git-result"));
  const after = m.world();
  assert.deepEqual(refsMoved(before, after), { ...NOTHING, removed: { [full("merged")]: m.extra.c2 } });
  const words = m.words("git-result");
  assert.ok(words.includes(m.extra.c2), `the commit git printed, whole: ${words}`);
  assert.ok(!words.includes(m.extra.c1), "never the commit of the card");
  const line = m.texts("git-result").find((s) => /^git branch /.test(String(s)));
  assert.ok(line && line.endsWith(m.extra.c2) && !line.includes(m.extra.c1), `the way back: ${words}`);
  runLine(m.repo, line);
  assert.equal(m.repo.git("rev-parse", full("merged")).trim(), m.extra.c2, "the branch is back where it was when it was deleted");
  assert.deepEqual(refsMoved(before, m.world()), NOTHING);
});

test("AC-D4-OP-3 the branch moves to a commit that is not merged between the re-check and git branch -d: git refuses, the branch stays where it is, no way back is offered", async () => {
  const m = await mount({ setup: plain });
  await del(m);
  let before = null;
  m.when((cmd, args) => isWriteExec(cmd, args), async (real) => { m.repo.git("update-ref", full("merged"), m.extra.u); before = m.world(); return real(); }, { once: true });
  m.click(m.yes());
  assert.ok(await m.until(() => m.outcome()));
  await m.settle(150);
  assert.equal(m.outcome().kind, "failed");
  assert.ok(m.texts("git-result").includes(NOT_MERGED), m.words("git-result"));
  sameWorld(before, m.world());
  assert.equal(m.world().refs[full("merged")], m.extra.u);
  assert.ok(!m.texts("git-result").some((s) => /^git branch /.test(String(s))), "nothing was deleted: no way back");
});

test("AC-D4-OP-3 the words never promise the way back: the card does not say it, the outcome says \"You can bring it back until git cleans up.\"", async () => {
  const m = await mount({ setup: plain });
  await del(m);
  const promise = /bring(s|ing)? (it|the branch) back|will be back|can always|undo|restor|never lost|safe/i;
  assert.doesNotMatch(m.words("git-confirm"), promise, "the card");
  await confirmed(m);
  await m.settle(150);
  assert.ok(m.texts("git-result").includes(BACK_NOTE), m.words("git-result"));
  const others = m.texts("git-result").filter((s) => s !== BACK_NOTE && !/^git branch /.test(String(s)));
  assert.doesNotMatch(others.join(" "), promise, "no other line promises it");
});

test("AC-D4-OP-3 git in another language and the branch moves right before the delete: the way back holds the commit the branch was at right before it, whatever git says; the words say its settings went too", async () => {
  const m = await mount({ setup: plain });
  await del(m);
  let before = null;
  m.when((cmd, args) => isWriteExec(cmd, args), async (real) => { m.repo.git("update-ref", full("merged"), m.extra.c2); before = m.world(); return real(); }, { once: true });
  const restore = fakeGit(m, `case "$*" in *"branch"*"-d"*) out=$($R "$@" 2>&1); rc=$?; printf '%s\\n' "$out" | sed -e 's/Deleted branch/Rama eliminada/' -e 's/was/era/' -e 's/(/\uFF08/' -e 's/)/\uFF09/'; exit $rc;; esac`);
  try { m.click(m.yes()); assert.ok(await m.until(() => m.outcome())); await m.settle(200); } finally { restore(); }
  assert.ok(before, "the branch moved right before the delete");
  assert.equal(m.outcome().kind, "done", m.words("git-result"));
  const words = m.words("git-result");
  assert.ok(words.includes(m.extra.c2) && !words.includes(m.extra.c1), words);
  assert.match(words, SETTINGS);
  const line = m.texts("git-result").find((t) => /^git branch /.test(String(t)));
  assert.ok(line && line.endsWith(m.extra.c2), words);
  runLine(m.repo, line);
  assert.deepEqual(refsMoved(before, m.world()), NOTHING, "the branch is back where it was when it was deleted");
});

test("AC-D4-OP-3 a branch with an upstream: the delete takes its settings too, the outcome says so, and the way back does not bring them", async () => {
  const m = await mount({ setup: (repo, ex) => { plain(repo, ex); withRemote(repo); } });
  assert.equal(m.repo.git("config", "branch.up.remote").trim(), "origin", "the fixture: it has an upstream");
  await del(m, "up");
  await confirmed(m);
  await m.settle(150);
  assert.match(m.words("git-result"), SETTINGS);
  assert.equal(m.repo.gitCode("config", "branch.up.remote").code, 1, "the settings are gone");
  const line = m.texts("git-result").find((t) => /^git branch /.test(String(t)));
  runLine(m.repo, line);
  assert.equal(m.repo.git("rev-parse", full("up")).trim(), m.extra.up);
  assert.equal(m.repo.gitCode("config", "branch.up.remote").code, 1, "the settings do not come back: the words did not promise them");
});
