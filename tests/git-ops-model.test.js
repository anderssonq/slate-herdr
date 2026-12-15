// D4c, the pure part (R145): lib/git-ops.js and its byte copy in mods/sh-git. No git runs in the module under test; where a test needs git's
// own answer (a script that must really refuse, a command that must really restore) it runs the module's commands on a scratch repo.
// Shapes FIXED HERE for the code author (the spec names none; the tests assert what the functions return, nothing about how):
//   OPS                                  the six ids, in this order: branch-at, tag-at, branch-delete, stash-apply, stash-pop, stash-drop.
//   isOp(action)                         true for those six only (switch, pull, ... are not).
//   ctx = { snap, stashes, target, running }   snap: lib's snapshot (readSnapshot); stashes: parseStashList() or null (unknown);
//                                        target: branch-at | tag-at { hash }, branch-delete { full, sha } (as drawn), stash-* { hash } (as drawn);
//                                        running: the lock's { action, root, on } or null.
//   opReason(action, ctx) -> string | null   why the write cannot run, in words; null when it can. A stash that is not in `stashes` says
//                                        "That stash is gone. Nothing was done."; the other words are lib's (Current branch, Open in <folder>,
//                                        Use a terminal for this name, Finish the <op> first, Resolve the conflicts first, No commits yet,
//                                        Cannot read the repo state, "... is running"). A name that is not a write of this module is never null.
//   opNameError(action, name, snap) -> string | null   branch-at | tag-at only. With `snap` null only the checks that need no refs.
//   opCard(action, ctx) -> card | null         null when opReason is not null. A plain JSON record with action, root (snap.root), on (snap.on ?? null).
//   opText(card, input) -> string[]            the words of the card, the first line names what is asked (the name typed, the commit's first
//                                        7 characters, the branch, the stash message as it is).
//   opSteps(card, input, fresh) -> [{ cmd, args, timeout?, after? }] | null   fresh = { snap, stashes } of the re-check; `after: "ok"` = runs
//                                        only when the step before ended with 0; null when the stash is not in fresh.stashes.
//   opCheck(card, fresh) -> "ok" | "stale" | "gone"   the compare of the re-check ("gone": the stash is not in the list).
//   opOutcome(card, results, { error, input, after }) -> { action, root, on, kind: done | failed | no-answer, title, lines, full, back? }
//                                        results = the exec results of the steps that ran; error = an exec that rejected; back = { hash, command }
//                                        after a delete or a drop: the shell line that brings it back (`git branch <name> <hash>`,
//                                        `git stash store -m <message> <hash>`), quoted so that `sh -c <command>` restores it.
//                                        after = what the gate read again after a write that did not end with 0 (git can take a stash out of the list
//                                        and still end with an error; an exec can ruin the answer of a write that ran): { stashes } for a Drop or a
//                                        Pop (parseStashList or null), { snap } for a Delete. A stash or a branch that is not there any more comes
//                                        with `back` and its whole hash in the words, whatever the kind; one that is there says nothing of the kind
//                                        ("The stash was kept" after a Pop); an `after` that is missing or unreadable claims nothing.
//   words: "Not merged: nothing was deleted.", "The stash is kept." (a Pop that did not drop), "That stash is gone. Nothing was done.".
// R148: only effects are asserted of a script (no words, no exit code but 0 for a drop that did its work); the Delete outcome takes `was` (the hash read right before).
// R147 (the shapes it needs, FIXED HERE): the apply of Apply and Pop is `git -C <root> stash apply <hash>` or ONE `sh -c` script that looks first
//   (root and hash as data); after a start that git stops (a conflict) the lines name git's CONFLICT files and are followed by "Some files may have
//   changed. The stash is kept."; Pop gives `back` as Drop does; the drop script stores again the stash it took by mistake (an effect only); a
//   Delete outcome never reads git's words: its `back` holds `opts.was` (read right before the delete), else the card's hash; a branch with a twin is dimmed with "Another branch has almost the same name: use a terminal"; a control character of a message is
//   drawn and copied as a space; the outcome of a Drop, a Pop or a Delete adds "You can bring it back until git cleans up." and promises nothing else.
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { cleanTemps, makeRepo } from "./support/repo-kit.js";
import { load, sameCopy } from "./support/d4b-kit.js";
import { stashOf, mkRef, runLine, world, refsMoved, NOTHING, E_NFC, E_NFD, E_UP, N_NFC, N_NFD, N_UP_NFD, WIDE, SHELL_NAMES, HAS_ZSH, TWIN_REASON } from "./support/d4c-kit.js";

after(cleanTemps);

const GONE = "That stash is gone. Nothing was done.";
const NOT_MERGED = "Not merged: nothing was deleted.";
const SIX = ["branch-at", "tag-at", "branch-delete", "stash-apply", "stash-pop", "stash-drop"];
const ops = () => load("lib/git-ops.js");
const H = (n) => n.toString(16).padStart(40, "0");
const ref = (kind, name, sha, over = {}) => ({ full: `refs/${kind === "local" ? "heads" : kind === "tag" ? "tags" : "remotes"}/${name}`, name, kind, sha, current: false, ...over });
const stash = (n, hash, message) => ({ ref: `stash@{${n}}`, hash, at: 1000, message, base: H(1) });
const snap = (over = {}) => ({
  root: "/r", on: null, head: H(1), branch: "main", upstream: null, ahead: 0, behind: 0, remotes: ["origin"], changed: 0, unmerged: 0, op: null, stash: null,
  refs: [ref("local", "main", H(1), { current: true }), ref("local", "merged", H(2)), ref("local", "wt", H(3), { worktree: "/x/wt" }), ref("local", "feature/x", H(4)),
    ref("tag", "v1", H(5)), ref("remote", "origin/main", H(1))],
  ...over,
});
const STASHES = [stash(0, H(10), "On main: work C"), stash(1, H(11), "On main: work B"), stash(2, H(12), "On main: work A")];
const A = H(12);
const ctxOf = {
  "branch-at": (over = {}) => ({ snap: snap(), target: { hash: H(2) }, ...over }),
  "tag-at": (over = {}) => ({ snap: snap(), target: { hash: H(2) }, ...over }),
  "branch-delete": (over = {}) => ({ snap: snap(), target: { full: "refs/heads/merged", sha: H(2) }, ...over }),
  "stash-apply": (over = {}) => ({ snap: snap(), stashes: STASHES, target: { hash: A }, ...over }),
  "stash-pop": (over = {}) => ({ snap: snap(), stashes: STASHES, target: { hash: A }, ...over }),
  "stash-drop": (over = {}) => ({ snap: snap(), stashes: STASHES, target: { hash: A }, ...over }),
};
const FORCE = ["-D", "-f", "--force", "-B", "-M", "--force-create", "--no-verify", "--hard"];
const CONTROLS = /[\u0000-\u001f\u007f]/;
const sane = (text) => String(text).replace(/[\u0000-\u001f\u007f]/g, " ");
// R146/R147: the apply of Apply and Pop is `git -C <root> stash apply <hash>`, or ONE `sh -c` script that looks first and then applies (the root and the
// hash go to it as data). The drop is one `sh -c` script (R144(1)). `text` = every word of a step, for a scan.
const textOf = (step) => [step.cmd, ...step.args].join("\n");
const isApplyStep = (step, root, hash) => (step.cmd === "git" ? has(step.args, "-C", root, "stash", "apply", hash)
  : step.cmd === "sh" && step.args[0] === "-c" && /\bstash\s+apply\b/.test(step.args[1]) && has(step.args.slice(2), root, hash));
const isDropStep = (step, root, hash) => step.cmd === "sh" && step.args[0] === "-c" && /\bstash\s+drop\b/.test(step.args[1]) && has(step.args.slice(2), root, hash);

test("D4c the copy of lib/git-ops.js in mods/sh-git is the same file", () => {
  assert.ok(sameCopy("git-ops.js"), "mods/sh-git/git-ops.js differs from lib/git-ops.js (copy it with cp)");
});

test("D4c the six ids and isOp", async () => {
  const lib = await ops();
  assert.deepEqual(lib.OPS, SIX);
  for (const id of SIX) assert.equal(lib.isOp(id), true, id);
  for (const id of ["switch", "pull", "push", "fetch", "stash", "pop", "branch", "stage", "", undefined, "__proto__"]) assert.equal(lib.isOp(id), false, String(id));
});

test("D4c a name that is not one of the six is never runnable: opReason is words, opCard and opSteps give nothing", async () => {
  const lib = await ops();
  for (const id of ["switch", "pull", "nonsense", undefined]) {
    assert.equal(typeof lib.opReason(id, ctxOf["stash-drop"]()), "string", String(id));
    assert.ok(!lib.opCard(id, ctxOf["stash-drop"]()), String(id));
  }
});

// ---------------- opReason ----------------

test("D4c opReason: a runnable write is null", async () => {
  const lib = await ops();
  for (const id of SIX) assert.equal(lib.opReason(id, ctxOf[id]()), null, id);
});

test("D4c opReason: a write that is running says so, whatever the six (the lock is one for the whole mod)", async () => {
  const lib = await ops();
  for (const id of SIX) {
    for (const running of [{ action: "stage", root: "/r", on: null }, { action: "branch-at", root: "/r", on: null }, { action: "commit", root: "/r", on: null }]) {
      assert.match(String(lib.opReason(id, ctxOf[id]({ running }))), /running/i, `${id} while ${running.action}`);
    }
  }
});

test("D4c opReason: the repo cannot be read, or has no commit: nothing runs", async () => {
  const lib = await ops();
  for (const id of SIX) {
    assert.equal(lib.opReason(id, ctxOf[id]({ snap: { error: "boom" } })), "Cannot read the repo state", id);
    assert.equal(lib.opReason(id, ctxOf[id]({ snap: null })), "Cannot read the repo state", id);
    assert.equal(lib.opReason(id, ctxOf[id]({ snap: snap({ head: null, branch: "main", refs: [] }) })), "No commits yet", id);
  }
});

test("D4c opReason of Delete: the current branch, one in another worktree, a name that looks like a flag, HEAD or @, a branch that is not as drawn", async () => {
  const lib = await ops();
  const withRef = (name, sha, over = {}) => ({ snap: snap({ refs: [ref("local", "main", H(1), { current: true }), ref("local", name, sha, over)] }), target: { full: `refs/heads/${name}`, sha } });
  assert.equal(lib.opReason("branch-delete", ctxOf["branch-delete"]({ target: { full: "refs/heads/main", sha: H(1) } })), "Current branch");
  assert.match(String(lib.opReason("branch-delete", ctxOf["branch-delete"]({ target: { full: "refs/heads/wt", sha: H(3) } }))), /Open in wt/);
  for (const name of ["-x", "--force", "-D", "--delete", "HEAD", "@"]) assert.match(String(lib.opReason("branch-delete", withRef(name, H(9)))), /terminal/i, name);
  for (const name of ["feature/x", "$(x)", "a\"b'c", WIDE]) assert.equal(lib.opReason("branch-delete", withRef(name, H(9))), null, name);
  assert.notEqual(lib.opReason("branch-delete", ctxOf["branch-delete"]({ target: { full: "refs/heads/merged", sha: H(99) } })), null, "the branch moved since it was drawn");
  assert.notEqual(lib.opReason("branch-delete", ctxOf["branch-delete"]({ target: { full: "refs/heads/gone", sha: H(2) } })), null, "the branch is not there");
  assert.notEqual(lib.opReason("branch-delete", ctxOf["branch-delete"]({ target: { full: "refs/remotes/origin/main", sha: H(1) } })), null, "only local branches");
  assert.notEqual(lib.opReason("branch-delete", ctxOf["branch-delete"]({ target: { full: "refs/tags/v1", sha: H(5) } })), null, "never a tag");
});

test("D4c opReason of Delete (R147(5)): a branch with a twin (another local branch that differs only by case or Unicode form) cannot be deleted, a remote branch or a tag of that name is no twin; opCard gives nothing and opCheck says stale when the twin comes after the card", async () => {
  const lib = await ops();
  const main = ref("local", "main", H(1), { current: true });
  const pair = (a, b) => snap({ refs: [main, ref("local", a, H(2)), ref("local", b, H(3))] });
  const delta = (name, sha, s) => ({ snap: s, target: { full: `refs/heads/${name}`, sha } });
  for (const [a, b] of [["topic", "Topic"], ["topic", "TOPIC"], [`${E_NFC}-x`, `${E_NFD}-x`], [`${E_UP}-x`, `${E_NFD}-x`], [N_NFC, N_UP_NFD]]) {
    const s = pair(a, b);
    assert.equal(lib.opReason("branch-delete", delta(a, H(2), s)), TWIN_REASON, `${a} next to ${b}`);
    assert.equal(lib.opReason("branch-delete", delta(b, H(3), s)), TWIN_REASON, `${b} next to ${a}`);
    assert.equal(lib.opCard("branch-delete", delta(a, H(2), s)), null);
  }
  const alone = snap({ refs: [main, ref("local", "topic", H(2)), ref("remote", "origin/Topic", H(3)), ref("tag", "TOPIC", H(4)), ref("local", "topic2", H(5))] });
  assert.equal(lib.opReason("branch-delete", delta("topic", H(2), alone)), null, "a remote branch and a tag are no twin");
  const card = lib.opCard("branch-delete", delta("topic", H(2), alone));
  assert.ok(card);
  assert.equal(lib.opCheck(card, { snap: alone, stashes: [] }), "ok");
  assert.equal(lib.opCheck(card, { snap: snap({ refs: [main, ref("local", "topic", H(2)), ref("local", "TOPIC", H(6))] }), stashes: [] }), "stale", "a twin came after the card");
});

test("D4c opReason of Apply and Pop: an operation in progress or unresolved conflicts; Drop stays possible", async () => {
  const lib = await ops();
  for (const id of ["stash-apply", "stash-pop"]) {
    assert.equal(lib.opReason(id, ctxOf[id]({ snap: snap({ op: "merge" }) })), "Finish the merge first", id);
    assert.equal(lib.opReason(id, ctxOf[id]({ snap: snap({ op: "rebase" }) })), "Finish the rebase first", id);
    assert.equal(lib.opReason(id, ctxOf[id]({ snap: snap({ unmerged: 2 }) })), "Resolve the conflicts first", id);
  }
  for (const over of [{ op: "merge" }, { op: "rebase" }, { unmerged: 2 }]) assert.equal(lib.opReason("stash-drop", ctxOf["stash-drop"]({ snap: snap(over) })), null, JSON.stringify(over));
});

test("D4c opReason of a stash: gone is said in the words of the spec; unknown stashes (null) are not a runnable stash; a name that is not a hash is no stash", async () => {
  const lib = await ops();
  for (const id of ["stash-apply", "stash-pop", "stash-drop"]) {
    assert.equal(lib.opReason(id, ctxOf[id]({ target: { hash: H(77) } })), GONE, id);
    assert.equal(lib.opReason(id, ctxOf[id]({ stashes: [] })), GONE, id);
    assert.notEqual(lib.opReason(id, ctxOf[id]({ stashes: null })), null, id);
    for (const hash of ["stash@{0}", "--all", "", undefined, "abc", `${A}\n`]) assert.notEqual(lib.opReason(id, ctxOf[id]({ target: { hash } })), null, `${id} ${JSON.stringify(hash)}`);
  }
});

test("D4c opReason of a commit: a hash only, never a name or a flag", async () => {
  const lib = await ops();
  for (const id of ["branch-at", "tag-at"]) {
    for (const hash of ["HEAD", "main", "--all", "", undefined, "abc123", "../x"]) assert.notEqual(lib.opReason(id, ctxOf[id]({ target: { hash } })), null, `${id} ${JSON.stringify(hash)}`);
  }
});

// ---------------- opNameError ----------------

const BAD = ["", "   ", "-x", "--force", "-", "a b", "a..b", "a~1", "a^", "a:b", "a?b", "a*b", "a[b", "a\\b", "x.lock", "a/", "/a", "a//b", ".hidden", "foo/.bar", "a.",
  "@", "@{-1}", "a@{b", "HEAD", "new\nline", "tab\tx", "\u0001x", "a\u007fb"];
const GOOD = ["topic", "feature/y", "v1.2.3", "$(x)", "a\"b'c", "x;y", WIDE, "a%s", "{x}", "!bang", "a&b", "UPPER", "a-b_c"];

test("D4c opNameError: empty, invalid, a leading -, HEAD, @ and @{ are refused with words; a name that git takes is not (hostile ones too)", async () => {
  const lib = await ops();
  for (const id of ["branch-at", "tag-at"]) {
    for (const name of BAD) {
      for (const s of [null, snap()]) assert.equal(typeof lib.opNameError(id, name, s), "string", `${id} ${JSON.stringify(name)}`);
    }
    for (const name of GOOD) for (const s of [null, snap()]) assert.equal(lib.opNameError(id, name, s), null, `${id} ${JSON.stringify(name)}`);
  }
});

test("D4c opNameError: a name that exists or differs only by case or Unicode form is refused; folders too; a tag and a branch do not clash", async () => {
  const lib = await ops();
  const refs = [ref("local", "main", H(1), { current: true }), ref("local", "topic", H(2)), ref("local", `${E_NFC}-nfc`, H(2)), ref("local", `${N_NFD}-nfd`, H(2)),
    ref("local", "team/x", H(2)), ref("local", "leaf", H(2)), ref("tag", "v1", H(2)), ref("tag", "rel/1", H(2)), ref("remote", "origin/remote-only", H(2))];
  const s = snap({ refs });
  const branchClash = ["topic", "Topic", "TOPIC", `${E_NFD}-nfc`, `${E_UP}-NFC`, `${N_NFC}-nfd`, `${N_UP_NFD}-NFD`, "team", "Team", "team/x", "TEAM/X", "Team/y", "leaf/child", "LEAF/c", "main", "MAIN", "main/x"];
  for (const name of branchClash) assert.equal(typeof lib.opNameError("branch-at", name, s), "string", `branch ${name}`);
  const tagClash = ["v1", "V1", "v1/x", "rel", "REL", "rel/1", "Rel/2"];
  for (const name of tagClash) assert.equal(typeof lib.opNameError("tag-at", name, s), "string", `tag ${name}`);
  // Not clashes: the other kind, a remote-only name, a free name.
  for (const name of ["v1", "rel", "rel/1"]) assert.equal(lib.opNameError("branch-at", name, s), null, `a branch ${name} next to a tag`);
  for (const name of ["topic", "team", "team/x", "main"]) assert.equal(lib.opNameError("tag-at", name, s), null, `a tag ${name} next to a branch`);
  for (const name of ["remote-only", "free", "team2", "topical"]) for (const id of ["branch-at", "tag-at"]) assert.equal(lib.opNameError(id, name, s), null, `${id} ${name}`);
});

test("D4c opNameError: surrounding spaces do not make a name that exists a new one", async () => {
  const lib = await ops();
  const s = snap();
  assert.equal(typeof lib.opNameError("branch-at", "  merged  ", s), "string");
  assert.equal(lib.opNameError("branch-at", "  fresh  ", s), null);
});

// ---------------- opCard and opText ----------------

test("D4c opCard: a plain record of the root, the machine, the action and what the card names; null when it cannot run", async () => {
  const lib = await ops();
  for (const id of SIX) {
    const c = ctxOf[id](), before = structuredClone(c);
    const card = lib.opCard(id, c);
    assert.ok(card, id);
    assert.equal(card.action, id);
    assert.equal(card.root, "/r");
    assert.equal(card.on, null);
    assert.deepEqual(JSON.parse(JSON.stringify(card)), card, `${id}: a plain record`);
    assert.deepEqual(c, before, `${id}: the context is not changed`);
    assert.equal(lib.opCard(id, ctxOf[id]({ running: { action: "stage", root: "/r", on: null } })), null, id);
  }
  assert.equal(lib.opCard("stash-drop", ctxOf["stash-drop"]({ target: { hash: H(77) } })), null);
  assert.equal(lib.opCard("branch-delete", ctxOf["branch-delete"]({ target: { full: "refs/heads/main", sha: H(1) } })), null);
  assert.equal(lib.opCard("branch-at", ctxOf["branch-at"]({ snap: snap({ on: "ssh:box" }) })).on, "ssh:box");
});

test("D4c opText: the card names what is asked; a message with quotes, $(x) and a leading - is text", async () => {
  const lib = await ops();
  const first = (id, input, c = ctxOf[id]()) => { const t = lib.opText(lib.opCard(id, c), input); assert.ok(Array.isArray(t) && t.length >= 1 && t.every((l) => typeof l === "string"), id); return t[0]; };
  assert.ok(first("branch-at", "topic").includes("topic") && first("branch-at", "topic").includes(H(2).slice(0, 7)));
  assert.ok(first("tag-at", " v1 ").includes("v1") && first("tag-at", " v1 ").includes(H(2).slice(0, 7)));
  const del = first("branch-delete");
  assert.ok(del.includes("merged") && del.includes(H(2).slice(0, 7)), del);
  // R147(7): a control character of a message is drawn as a space.
  for (const message of ["On main: work A", "it's \"q\" $(x) `y` -x", "it's \"q\" $(x) `y` -x \u001b[31m", "two\nlines"]) {
    const stashes = [stash(0, A, message)];
    for (const id of ["stash-apply", "stash-pop", "stash-drop"]) {
      const drawn = lib.opText(lib.opCard(id, { snap: snap(), stashes, target: { hash: A } }), "");
      assert.ok(drawn[0].includes(sane(message)), `${id}: ${JSON.stringify(message)}`);
      assert.ok(!drawn.some((line) => CONTROLS.test(line)), `${id}: no control character is drawn: ${JSON.stringify(drawn)}`);
    }
  }
  for (const id of SIX) assert.doesNotMatch(first(id, "x"), /undefined|null|\[object/, id);
});

// ---------------- opSteps ----------------

const has = (args, ...words) => words.every((w) => args.includes(w));

test("D4c opSteps of New branch: one git branch <name> <hash> on the root, no force, no switch, the name as one argument, hostile names too", async () => {
  const lib = await ops();
  const card = lib.opCard("branch-at", ctxOf["branch-at"]());
  for (const name of ["topic", "$(touch$IFS$9x)", "a\"b'c", "x;y", WIDE, "a%s"]) {
    const steps = lib.opSteps(card, name, { snap: snap(), stashes: [] });
    assert.equal(steps.length, 1, name);
    assert.equal(steps[0].cmd, "git");
    assert.ok(has(steps[0].args, "-C", "/r", "branch", name, H(2)), JSON.stringify(steps[0].args));
    assert.deepEqual(steps[0].args.filter((a) => FORCE.includes(a)), []);
    assert.ok(!steps[0].args.some((a) => ["switch", "checkout", "-c", "-b"].includes(a)));
    assert.equal(steps[0].after, undefined);
  }
  assert.equal(lib.opSteps(card, "  spaced  ", {})[0].args.includes("spaced"), true, "the name is trimmed");
});

test("D4c opSteps of New tag: one light tag, no signature, no annotation, no force", async () => {
  const lib = await ops();
  const card = lib.opCard("tag-at", ctxOf["tag-at"]());
  const steps = lib.opSteps(card, "v1", {});
  assert.equal(steps.length, 1);
  assert.equal(steps[0].cmd, "git");
  assert.ok(has(steps[0].args, "-C", "/r", "tag", "--no-sign", "v1", H(2)), JSON.stringify(steps[0].args));
  assert.deepEqual(steps[0].args.filter((a) => [...FORCE, "-a", "-s", "-m", "-u", "--annotate", "--sign", "--local-user"].includes(a)), []);
});

test("D4c opSteps of Delete: `git branch -d <name>` alone or in the one script that reads the hash right before (R148(5)); never -D, never --force", async () => {
  const lib = await ops();
  const card = lib.opCard("branch-delete", ctxOf["branch-delete"]());
  const steps = lib.opSteps(card, "", {});
  assert.equal(steps.length, 1);
  const [step] = steps;
  if (step.cmd === "git") {
    assert.ok(has(step.args, "-C", "/r", "branch", "merged"), JSON.stringify(step.args));
    assert.ok(step.args.includes("-d") || step.args.includes("--delete"));
  } else {
    assert.equal(step.cmd, "sh");
    assert.ok(/\bbranch\s+(-d|--delete)\b/.test(step.args[1]) && has(step.args.slice(2), "/r", "merged"), JSON.stringify(step.args));
  }
  assert.deepEqual(step.args.filter((a) => FORCE.includes(a)), []);
  assert.doesNotMatch(step.args.join("\n"), /branch\s+-D\b|--force/);
});

test("D4c opSteps of Apply: git stash apply <hash> (alone or in the one script that looks first, R146), never stash@{N}, never pop or drop", async () => {
  const lib = await ops();
  const card = lib.opCard("stash-apply", ctxOf["stash-apply"]());
  const steps = lib.opSteps(card, "", { snap: snap(), stashes: STASHES });
  assert.equal(steps.length, 1);
  assert.ok(isApplyStep(steps[0], "/r", A), JSON.stringify(steps[0]));
  assert.ok(!/stash@\{|\bstash\s+(pop|drop|clear)\b/.test(textOf(steps[0])), "no place, no pop, no drop");
  assert.equal(steps[0].after, undefined);
});

test("D4c opSteps of Drop and Pop: the place is found in the fresh list; one sh script that holds the hash; Pop is that apply and then the drop only after 0", async () => {
  const lib = await ops();
  for (const message of ["On main: work A", "it's \"q\" $(touch pwned) `y` -x"]) {
    const stashes = [stash(0, H(10), "On main: work C"), stash(1, H(11), "On main: work B"), stash(2, A, message)];
    const fresh = { snap: snap(), stashes };
    const drop = lib.opSteps(lib.opCard("stash-drop", { snap: snap(), stashes, target: { hash: A } }), "", fresh);
    assert.equal(drop.length, 1);
    assert.equal(drop[0].cmd, "sh");
    assert.equal(drop[0].args[0], "-c");
    const text = drop[0].args.join("\n");
    assert.ok(isDropStep(drop[0], "/r", A), "one script that drops; the hash and the root go to it as data");
    assert.ok(drop[0].args.slice(2).some((a) => a === "2") || /stash@\{2\}/.test(text), "the place (2) is found in the fresh list");
    assert.ok(!text.includes(message), "the message is never part of a command");
    const pop = lib.opSteps(lib.opCard("stash-pop", { snap: snap(), stashes, target: { hash: A } }), "", fresh);
    assert.equal(pop.length, 2);
    assert.ok(isApplyStep(pop[0], "/r", A), "the apply is first");
    assert.equal(pop[0].after, undefined, "the apply runs first, always");
    assert.equal(pop[1].after, "ok", "the drop runs only after an apply that ended with 0");
    assert.ok(isDropStep(pop[1], "/r", A));
    assert.ok(!pop.some((s) => s.args.includes("pop") || /\bstash\s+pop\b/.test(textOf(s))), "never stash pop");
  }
});

test("D4c opSteps of Drop and Pop: a stash that is not in the fresh list gives no steps", async () => {
  const lib = await ops();
  for (const id of ["stash-drop", "stash-pop"]) {
    const card = lib.opCard(id, ctxOf[id]());
    assert.equal(lib.opSteps(card, "", { snap: snap(), stashes: [stash(0, H(10), "x")] }), null, id);
    assert.equal(lib.opSteps(card, "", { snap: snap(), stashes: [] }), null, id);
  }
});

test("D4c opSteps: no step of any of the six holds a force flag, a hard reset, a push, a stash clear or a tag delete", async () => {
  const lib = await ops();
  const fresh = { snap: snap(), stashes: STASHES };
  for (const id of SIX) {
    const card = lib.opCard(id, ctxOf[id]());
    for (const step of lib.opSteps(card, "free", fresh)) {
      const all = step.args.join("\n");
      assert.deepEqual(step.args.filter((a) => FORCE.includes(a)), [], id);
      assert.doesNotMatch(all, /\bpush\b|\bclear\b|\breset\b|\bcheckout\b|\bswitch\b|--hard|--force|\btag\s+-d\b/, id);
      assert.ok(step.cmd === "git" || step.cmd === "sh", `${id}: ${step.cmd}`);
    }
  }
});

// The script, run for real: it drops the stash that was shown and nothing else. R147(4): right after a stash came it drops what git says it dropped,
// stores that one again at once with its message, and ends with a code that is not 0, so that nothing counts as dropped.
test("D4c the drop script run for real: only the stash of the hash goes; when the place moved (a stash came meanwhile) the one git dropped is stored again and no stash is lost", async () => {
  const lib = await ops();
  const repo = makeRepo({ files: { "b.txt": "x\n" }, commit: true });
  const a = stashOf(repo, "work A", "A\n"), b = stashOf(repo, "work B", "B\n"), c = stashOf(repo, "work C", "C\n");
  const fresh = (list) => ({ snap: snap({ root: repo.dir }), stashes: list.map((h, i) => stash(i, h, `On main: ${h.slice(0, 4)}`)) });
  const take = (list, target) => lib.opSteps(lib.opCard("stash-drop", { snap: snap({ root: repo.dir }), stashes: fresh(list).stashes, target: { hash: target } }), "", fresh(list))[0];
  const run = (step) => { try { execFileSync(step.cmd, step.args, { stdio: "pipe", cwd: repo.base }); return 0; } catch (e) { return e.status; } };
  const names = () => repo.git("stash", "list", "--format=%H").split("\n").filter(Boolean);
  const entries = () => Object.fromEntries(repo.git("stash", "list", "-z", "--format=%H%x00%gs").split("\0").reduce((all, part, i, parts) => (i % 2 === 0 && part ? [...all, [part, parts[i + 1]]] : all), []));
  const sorted = (list) => [...list].sort();
  // The place moved: a stash came after the list was read.
  const stale = take([c, b, a], b);
  const d = stashOf(repo, "work D", "D\n");
  assert.deepEqual(names(), [d, c, b, a]);
  const was = entries();
  run(stale);
  assert.deepEqual(entries(), was, "nothing was dropped: every stash is still there with its message (git may have stored one again on top)");
  assert.deepEqual(sorted(names()), sorted([d, c, b, a]));
  // The place right: only that stash goes.
  assert.equal(run(take(names(), b)), 0);
  assert.ok(!names().includes(b) && names().includes(d) && names().includes(c) && names().includes(a), "only b went");
  // A place that is gone altogether: the same step again drops nothing.
  const last = take(names(), a);
  assert.equal(run(last), 0);
  assert.ok(!names().includes(a));
  const rest = entries();
  run(last);
  assert.deepEqual(entries(), rest);
});

// ---------------- opCheck ----------------

test("D4c opCheck: nothing read, another repo or another machine is stale; the same card on the same repo is ok", async () => {
  const lib = await ops();
  for (const id of SIX) {
    const card = lib.opCard(id, ctxOf[id]());
    const same = { snap: snap(), stashes: STASHES };
    assert.equal(lib.opCheck(card, same), "ok", id);
    for (const fresh of [null, undefined, {}, { snap: { error: "x" }, stashes: STASHES }, { snap: snap({ root: "/other" }), stashes: STASHES }, { snap: snap({ on: "ssh:box" }), stashes: STASHES }]) {
      assert.equal(lib.opCheck(card, fresh), "stale", `${id} ${JSON.stringify(fresh)}`);
    }
  }
});

test("D4c opCheck of a stash: found by its hash wherever it is; gone when the hash is not in the list, also when another one has its message and its place", async () => {
  const lib = await ops();
  for (const id of ["stash-apply", "stash-pop", "stash-drop"]) {
    const card = lib.opCard(id, ctxOf[id]());
    const moved = [stash(0, H(20), "On main: new"), ...STASHES];
    assert.equal(lib.opCheck(card, { snap: snap(), stashes: moved }), "ok", `${id}: others came before it`);
    assert.equal(lib.opCheck(card, { snap: snap(), stashes: STASHES.slice(0, 2) }), "gone", id);
    assert.equal(lib.opCheck(card, { snap: snap(), stashes: [] }), "gone", id);
    assert.equal(lib.opCheck(card, { snap: snap(), stashes: [...STASHES.slice(0, 2), stash(2, H(99), "On main: work A")] }), "gone", `${id}: same message, same place, other hash`);
    assert.equal(lib.opCheck(card, { snap: snap(), stashes: null }), "stale", `${id}: the list could not be read`);
  }
});

test("D4c opCheck of Apply and Pop: an operation that began, or conflicts that appeared, since the card was asked make it stale; Drop does not care", async () => {
  const lib = await ops();
  for (const id of ["stash-apply", "stash-pop"]) {
    const card = lib.opCard(id, ctxOf[id]());
    assert.equal(lib.opCheck(card, { snap: snap({ op: "merge" }), stashes: STASHES }), "stale", id);
    assert.equal(lib.opCheck(card, { snap: snap({ unmerged: 1 }), stashes: STASHES }), "stale", id);
  }
  const drop = lib.opCard("stash-drop", ctxOf["stash-drop"]());
  assert.equal(lib.opCheck(drop, { snap: snap({ op: "merge", unmerged: 1 }), stashes: STASHES }), "ok");
});

test("D4c opCheck of Delete: the branch must be as drawn (same commit), not current, not open in a worktree", async () => {
  const lib = await ops();
  const card = lib.opCard("branch-delete", ctxOf["branch-delete"]());
  const refs = (over) => [ref("local", "main", H(1), { current: true }), ...over];
  assert.equal(lib.opCheck(card, { snap: snap(), stashes: [] }), "ok");
  assert.equal(lib.opCheck(card, { snap: snap({ refs: refs([ref("local", "merged", H(50))]) }), stashes: [] }), "stale", "it moved");
  assert.equal(lib.opCheck(card, { snap: snap({ refs: refs([]) }), stashes: [] }), "stale", "it is gone");
  assert.equal(lib.opCheck(card, { snap: snap({ refs: [ref("local", "main", H(1)), ref("local", "merged", H(2), { current: true })], branch: "merged" }), stashes: [] }), "stale", "it is current");
  assert.equal(lib.opCheck(card, { snap: snap({ refs: refs([ref("local", "merged", H(2), { worktree: "/x/wt2" })]) }), stashes: [] }), "stale", "a worktree has it");
  assert.equal(lib.opCheck(card, { snap: snap({ branch: "other", head: H(7) }), stashes: [] }), "stale", "HEAD went elsewhere");
});

// ---------------- opOutcome ----------------

const ok = (stdout = "", stderr = "") => ({ code: 0, stdout, stderr });
const bad = (stderr, code = 1) => ({ code, stdout: "", stderr });

test("D4c opOutcome: exit 0 is done, anything else is failed with git's words, a rejection is no-answer; never done after a failure", async () => {
  const lib = await ops();
  for (const id of SIX) {
    const card = lib.opCard(id, ctxOf[id]());
    const steps = id === "stash-pop" ? 2 : 1;
    const done = lib.opOutcome(card, Array.from({ length: steps }, () => ok("Done line\n")), { input: "x" });
    assert.equal(done.kind, "done", id);
    assert.equal(done.action, id);
    assert.equal(done.root, "/r");
    assert.equal(done.on, null);
    assert.equal(typeof done.title, "string");
    assert.ok(Array.isArray(done.lines));
    assert.deepEqual(JSON.parse(JSON.stringify(done)), done, id);
    const failed = lib.opOutcome(card, [bad("fatal: cannot lock ref 'x': File exists.\n", 128)], { input: "x" });
    assert.equal(failed.kind, "failed", id);
    assert.ok(failed.lines.some((l) => /cannot lock ref/.test(l)), `${id}: git's words`);
    assert.doesNotMatch(failed.title, /done/i, id);
    assert.equal(failed.back, undefined, `${id}: nothing was removed, nothing to bring back`);
    const none = lib.opOutcome(card, [], { error: new Error("timed out"), input: "x" });
    assert.equal(none.kind, "no-answer", id);
    assert.ok(none.lines.some((l) => /did not answer/i.test(l)), id);
    assert.equal(none.back, undefined, id);
    for (const code of [1, 2, 128, 129, 255]) assert.equal(lib.opOutcome(card, [bad("x", code)], { input: "x" }).kind, "failed", `${id} exit ${code}`);
  }
});

test("D4c opOutcome of Delete: git refusing an unmerged branch says \"Not merged: nothing was deleted.\"; its other failures are git's own", async () => {
  const lib = await ops();
  const card = lib.opCard("branch-delete", ctxOf["branch-delete"]());
  const refused = lib.opOutcome(card, [bad("error: the branch 'merged' is not fully merged.\nIf you are sure you want to delete it, run 'git branch -D merged'.\n")]);
  assert.equal(refused.kind, "failed");
  assert.ok(refused.lines.includes(NOT_MERGED), JSON.stringify(refused.lines));
  assert.ok(!refused.lines.some((l) => /branch -D/.test(l)), "the module never offers the force command");
  assert.equal(refused.back, undefined);
  const other = lib.opOutcome(card, [bad("error: Cannot delete branch 'merged' checked out at '/x/wt'\n", 1)]);
  assert.ok(other.lines.some((l) => /Cannot delete branch/.test(l)));
  assert.ok(!other.lines.includes(NOT_MERGED));
});

const STARTED = "Some files may have changed. The stash is kept.";

test("D4c opOutcome of Delete (R148(5)): the way back holds the hash that was read right before the delete (`was`), never one that git's words give or the card shows; the words say its settings went too", async () => {
  const lib = await ops();
  const X = "abcdef1".padEnd(40, "0"), Y = "1234567".padEnd(40, "0");
  const target = { full: "refs/heads/merged", sha: X };
  const card = lib.opCard("branch-delete", { snap: snap({ refs: [ref("local", "main", H(1), { current: true }), ref("local", "merged", X)] }), target });
  const moved = lib.opOutcome(card, [ok("Deleted branch merged (was abcdef1).\n")], { was: Y });
  assert.equal(moved.kind, "done");
  assert.equal(moved.back.hash, Y, "what was read, not what git printed and not the card");
  assert.ok(moved.back.command.startsWith("git branch ") && moved.back.command.endsWith(Y), moved.back.command);
  assert.ok(moved.lines.join("\n").includes(Y) && !moved.lines.join("\n").includes(X), JSON.stringify(moved.lines));
  assert.ok(moved.lines.some((l) => /settings[^]*upstream/i.test(l)), `its settings went too: ${JSON.stringify(moved.lines)}`);
  for (const words of ["Deleted branch merged (was 1234567).\n", "Rama eliminada merged (era 9999999).\n", ""]) {
    assert.equal(lib.opOutcome(card, [ok(words)], { was: Y }).back.hash, Y, `git's words are never read: ${JSON.stringify(words)}`);
  }
});

test("D4c opOutcome of Pop: a failed apply keeps the stash and says so (R147(2)); an apply that ended well and a drop that failed says both; neither is done", async () => {
  const lib = await ops();
  const card = lib.opCard("stash-pop", ctxOf["stash-pop"]());
  const conflict = lib.opOutcome(card, [bad("CONFLICT (content): Merge conflict in b.txt\n")]);
  assert.equal(conflict.kind, "failed");
  assert.ok(conflict.lines.some((l) => /CONFLICT/.test(l) && l.includes("b.txt")), "the file with conflict marks is named");
  assert.ok(conflict.lines.includes(STARTED), JSON.stringify(conflict.lines));
  assert.ok(!conflict.lines.some((l) => /Nothing was done/.test(l)), "git had started: never \"Nothing was done\"");
  const half = lib.opOutcome(card, [ok("applied\n"), bad("fatal: ref update aborted by hook\n", 128)]);
  assert.equal(half.kind, "failed");
  assert.ok(half.lines.some((l) => /stash is kept/i.test(l)), JSON.stringify(half.lines));
  assert.ok(half.lines.some((l) => /applied/i.test(l)), "the files of the apply stay: say it");
  assert.ok(half.lines.some((l) => /aborted by hook/.test(l)));
  assert.ok(!half.lines.some((l) => /Nothing was done/.test(l)), "a half-applied stash is never \"Nothing was done\"");
  const apply = lib.opOutcome(lib.opCard("stash-apply", ctxOf["stash-apply"]()), [bad("CONFLICT (content): Merge conflict in a.txt\n")]);
  assert.equal(apply.kind, "failed");
  assert.ok(apply.lines.includes(STARTED), JSON.stringify(apply.lines));
  assert.ok(!apply.lines.some((l) => /Nothing was done/.test(l)));
});

test("D4c opOutcome after a Drop, a Pop (R147(3): it puts back the working files, not a version staged apart) or a Delete: the whole hash and the command that brings it back, and the words that never promise it (R147(6)); none after Apply, New branch, New tag", async () => {
  const lib = await ops();
  const drop = lib.opOutcome(lib.opCard("stash-drop", ctxOf["stash-drop"]()), [ok("Dropped stash@{2}\n")]);
  assert.equal(drop.back.hash, A);
  assert.ok(drop.back.command.startsWith("git stash store -m ") && drop.back.command.endsWith(A), drop.back.command);
  assert.ok(drop.lines.join("\n").includes(A), "the whole hash is in the words");
  const del = lib.opOutcome(lib.opCard("branch-delete", ctxOf["branch-delete"]()), [ok(`Deleted branch merged (was ${H(2).slice(0, 7)}).\n`)]);
  assert.equal(del.back.hash, H(2));
  assert.ok(del.back.command.startsWith("git branch ") && del.back.command.endsWith(H(2)), del.back.command);
  assert.ok(del.lines.join("\n").includes(H(2)), "the whole hash is in the words");
  for (const id of ["stash-apply", "branch-at", "tag-at"]) assert.equal(lib.opOutcome(lib.opCard(id, ctxOf[id]()), [ok("")], { input: "x" }).back, undefined, id);
  const pop = lib.opOutcome(lib.opCard("stash-pop", ctxOf["stash-pop"]()), [ok(""), ok("Dropped stash@{2}\n")]);
  assert.equal(pop.kind, "done");
  assert.equal(pop.back.hash, A);
  assert.ok(pop.back.command.startsWith("git stash store -m ") && pop.back.command.endsWith(A), pop.back.command);
  assert.ok(pop.lines.join("\n").includes(A), "the whole hash is in the words");
  const NOTE = "You can bring it back until git cleans up.";
  for (const o of [drop, del, pop]) assert.ok(o.lines.includes(NOTE), JSON.stringify(o.lines));
  for (const o of [drop, del, pop]) assert.ok(!o.lines.some((l) => l !== NOTE && /bring(s|ing)? (it|the stash|the branch) back|will be back|can always|undo|restor|never lost|safe/i.test(l)), JSON.stringify(o.lines));
});

test("D4c opOutcome after a Drop, Pop or Delete that did not end with 0, or did not answer: what left the list or the repo comes with its hash and the way back", async () => {
  const lib = await ops();
  const drop = lib.opCard("stash-drop", ctxOf["stash-drop"]()), pop = lib.opCard("stash-pop", ctxOf["stash-pop"]()), del = lib.opCard("branch-delete", ctxOf["branch-delete"]());
  const still = STASHES, left = STASHES.filter((s) => s.hash !== A);
  for (const [card, results] of [[drop, [bad("fatal: ref updates aborted by hook\n", 128)]], [pop, [ok("applied\n"), bad("fatal: ref updates aborted by hook\n", 128)]]]) {
    const kept = lib.opOutcome(card, results, { after: { stashes: still } });
    assert.equal(kept.kind, "failed");
    assert.equal(kept.back, undefined, "it is still in the list: nothing to bring back");
    const lost = lib.opOutcome(card, results, { after: { stashes: left } });
    assert.equal(lost.kind, "failed", "git did not say done");
    assert.equal(lost.back.hash, A);
    assert.ok(lost.back.command.startsWith("git stash store -m ") && lost.back.command.endsWith(A));
    assert.ok(lost.lines.join("\n").includes(A), "the whole hash is in the words");
    assert.ok(!lost.lines.some((l) => /stash (was|is) kept/i.test(l)), "it is not kept: do not say it is");
    for (const after of [undefined, null, {}, { stashes: null }]) assert.equal(lib.opOutcome(card, results, { after }).back, undefined, JSON.stringify(after));
    const none = lib.opOutcome(card, [], { error: new Error("timed out"), after: { stashes: left } });
    assert.equal(none.kind, "no-answer");
    assert.equal(none.back.hash, A);
    assert.equal(lib.opOutcome(card, [], { error: new Error("timed out"), after: { stashes: still } }).back, undefined);
  }
  const gone = snap({ refs: [ref("local", "main", H(1), { current: true })] });
  for (const results of [[bad("error: x\n", 128)], []]) {
    const o = lib.opOutcome(del, results, { error: results.length ? undefined : new Error("timed out"), after: { snap: gone } });
    assert.equal(o.back.hash, H(2));
    assert.ok(o.back.command.startsWith("git branch ") && o.back.command.endsWith(H(2)));
    assert.ok(o.lines.join("\n").includes(H(2)));
    assert.equal(lib.opOutcome(del, results, { error: results.length ? undefined : new Error("timed out"), after: { snap: snap() } }).back, undefined, "the branch is still there");
    assert.equal(lib.opOutcome(del, results, { error: results.length ? undefined : new Error("timed out"), after: { snap: { error: "x" } } }).back, undefined, "unreadable: no claim");
  }
  assert.equal(lib.opOutcome(lib.opCard("stash-apply", ctxOf["stash-apply"]()), [bad("x")], { after: { stashes: left } }).back, undefined, "Apply never removes a stash");
});

// Run as given, the command restores what was removed, whatever the name or the message holds.
test("D4c opOutcome: the command that brings a deleted branch back restores it exactly, hostile names too", async () => {
  const lib = await ops();
  const names = ["merged", ...SHELL_NAMES, WIDE, "$HOME", "feature/x"];
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  const sha = repo.head();
  for (const name of names) {
    mkRef(repo, `refs/heads/${name}`, sha);
    const s = snap({ root: repo.dir, refs: [ref("local", "main", sha, { current: true }), ref("local", name, sha)] });
    const card = lib.opCard("branch-delete", { snap: s, target: { full: `refs/heads/${name}`, sha } });
    const before = world(repo);
    repo.git("branch", "-d", "--", name);
    const outcome = lib.opOutcome(card, [ok("Deleted\n")]);
    runLine(repo, outcome.back.command);
    const after = world(repo);
    assert.deepEqual(refsMoved(before, after), NOTHING, `${name} is back at its commit`);
    assert.equal(repo.exists("pwned") || repo.exists("pwned2") || repo.exists("pwned3"), false, "no shell ran the name");
  }
});

test("D4c opOutcome: the command that brings a dropped stash back restores the same hash and the same message in sh and in zsh (R147(7): a control character as a space), hostile messages too", async () => {
  const lib = await ops();
  const messages = ["plain", "it's \"q\"", "$(touch pwned)", "`touch pwned`", "-x --force", "semi; touch pwned2", "two\nlines", "back\\slash", WIDE, "100% $HOME", "  padded  ",
    `esc\u001b[31mred`, "tab\there", "bell\u0007x", "del\u007fx", "cr\rx"];
  const repo = makeRepo({ files: { "b.txt": "x\n" }, commit: true });
  for (const shell of HAS_ZSH ? ["sh", "zsh"] : ["sh"]) {
    for (const [i, message] of messages.entries()) {
      const hash = stashOf(repo, message, `v${shell}${i}\n`);
      const entry = world(repo).stash.find(([h]) => h === hash);
      const s = snap({ root: repo.dir });
      const card = lib.opCard("stash-drop", { snap: s, stashes: [stash(0, hash, entry[1])], target: { hash } });
      assert.ok(card, "the fixture is a runnable card");
      repo.git("stash", "drop", "stash@{0}");
      assert.equal(world(repo).stash.length, 0);
      const outcome = lib.opOutcome(card, [ok("Dropped\n")]);
      assert.ok(!CONTROLS.test(outcome.back.command), `${shell}: no control character in the command: ${JSON.stringify(outcome.back.command)}`);
      assert.ok(!outcome.lines.some((l) => CONTROLS.test(l)), "no control character in the words");
      runLine(repo, outcome.back.command, shell);
      assert.deepEqual(world(repo).stash, [[entry[0], sane(entry[1])]], `${shell}: ${JSON.stringify(message)} is back with its hash and its message (a control character as a space)`);
      assert.equal(repo.exists("pwned") || repo.exists("pwned2"), false, "no shell ran the message");
      repo.git("stash", "drop", "stash@{0}");
    }
  }
});

// ---------------- source scan ----------------

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const code = (text) => text.replace(/\/\*[^]*?\*\//g, "").split("\n").map((l) => l.replace(/(^|\s)\/\/.*$/, "")).join("\n");

test("D4c source scan: no force flag, no stash clear and no tag or remote deletion exists in the code of the six writes", () => {
  const files = ["lib/git-ops.js", "mods/sh-git/git-ops.js", "mods/sh-git/git-gate.js",
    ...readdirSync(new URL("../mods/sh-git/", import.meta.url)).filter((f) => /^git-.*ops.*\.js$/.test(f)).map((f) => `mods/sh-git/${f}`)];
  const unique = [...new Set(files)];
  assert.ok(unique.includes("lib/git-ops.js"));
  for (const file of unique) {
    const text = code(read(file));
    assert.doesNotMatch(text, /(^|[\s"'`(\[,])(-D|-f|--force|--force-create|-B|-M|--hard|--no-verify|--force-with-lease)([\s"'`)\],]|$)/, `${file}: a force flag`);
    assert.doesNotMatch(text, /stash\s+clear|"clear"/, `${file}: stash clear`);
    assert.doesNotMatch(text, /\bpush\b[^\n]*(--delete|:refs)/, `${file}: a remote deletion`);
    assert.doesNotMatch(text, /"tag",\s*"-d"|tag\s+-d\b|"--delete",\s*"refs\/tags/, `${file}: a tag deletion`);
  }
});

test("D4c source scan: lib/git-ops.js imports no herdr, gpui-kit or gpui-base (pure)", () => {
  assert.doesNotMatch(read("lib/git-ops.js"), /from\s+"(herdr|gpui-kit|gpui-base)"/);
});
