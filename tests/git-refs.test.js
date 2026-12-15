// D4a (AC-D4-REF-1, AC-D4-REF-2, AC-D4-READ-1): the pure refs layer lib/git-refs.js and its byte copy mods/sh-git/git-refs.js.
// Contracts the spec names: stashListArgs(root), parseStashList(out) -> [{ ref, hash, at, message, base }]; messageArgs(root, hash),
// parseMessage(out) -> { subject, body }; refSections({ snap, stashes }, { query, folded, all }) -> [{ id, kind, label, count, open, rows, more }].
// Shapes FIXED HERE (the spec leaves them open); the tests assert them in one place:
//   - stashListArgs: [...QUIET, "-C", root, "stash", "list", ...] (a read, QUIET = --no-optional-locks first). parseStashList(stdout) is run on
//     what git prints for those args; newest first; ref "stash@{N}", hash the stash commit, base its FIRST parent, at in ms, message = the
//     reflog subject as git prints it ("On main: wip"). A hostile or damaged text (not a string, a cut record) gives [] and never throws.
//   - messageArgs(root, hash): [...QUIET, "-C", root, ...] naming the commit once; a hash that is not 40 or 64 hex digits gives null (a hash
//     that looks like a flag never reaches git). parseMessage(stdout): subject = git's %s, body = git's %b with trailing white space cut,
//     line breaks kept, any control character kept. A non-string gives { subject: "", body: "" }.
//   - refSections: ids "branches", "stashes", "remote:<name>", "tags", in that order (remotes in the order of snap.remotes). label: "Branches",
//     "Stashes", the remote's name, "Tags". Row: { key, kind: "local"|"remote"|"tag"|"stash", name, sha, full, current, at, note }; key = full
//     for a ref and "stash@{N}" for a stash; name = the ref's name as the snapshot has it ("origin/main") and the message of a stash;
//     note = the reason a branch cannot be picked ("Current branch", ...) or "". count = rows that match the query; rows = what is drawn
//     ([] when the group is not open); more = count - rows.length when open, else 0. `folded` and `all` are plain objects { [id]: true|false };
//     a group not named in `folded` is open except the remotes. A group with no match (no row at all) is not in the list. A query opens
//     every group that has a match. Caps: tags 5, any other group 100, until all[id] is true. The input is never changed.
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const refs = () => load("lib/git-refs.js");
const read = (rel) => readFileSync(new URL(rel, root), "utf8");
const run = (repo, args) => repo.io.exec("git", args, {});
const when = (iso, fn) => {
  process.env.GIT_COMMITTER_DATE = iso; process.env.GIT_AUTHOR_DATE = iso;
  try { return fn(); } finally { delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE; }
};
const commitAt = (repo, msg, iso) => when(iso, () => repo.git("commit", "-q", "--allow-empty", "-m", msg));
const freeze = (v) => { if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) freeze(v[k]); } return v; };

// ---- the byte copy and purity ----

test("AC-D4-REF-1 the copy in mods/sh-git is byte for byte lib/git-refs.js, and the file is pure", () => {
  assert.equal(read("mods/sh-git/git-refs.js"), read("lib/git-refs.js"));
  assert.doesNotMatch(read("lib/git-refs.js"), /from\s+"(herdr|gpui-kit|gpui-base)"/);
});

test("AC-D4-REF-1 the mods/sh-git copy loads and has the same exports", async () => {
  const a = await refs(), b = await load("mods/sh-git/git-refs.js");
  assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort());
  for (const name of ["stashListArgs", "parseStashList", "messageArgs", "parseMessage", "refSections"]) assert.equal(typeof a[name], "function", name);
});

// ---- stash list on real git output ----

function stashRepo() {
  const repo = makeRepo({ files: { "a.txt": "one\n", "b.txt": "bee\n" }, commit: true });
  repo.put("a.txt", "one\nfirst\n");
  repo.git("stash", "push", "-m", "my work");
  repo.put("a.txt", "one\nsecond\n");
  repo.put("u.txt", "untracked\n");
  repo.git("stash", "push", "-u", "-m", "weird \"q\" 's' $(id) `x` ; %s %x00 \u001b[31mred\u001b[0m\ttab é 日本");
  repo.put("b.txt", "bee\nthird\n");
  repo.git("stash", "push");
  return repo;
}

test("AC-D4-READ-1 stashListArgs is a read: QUIET first, -C root, stash list, and no write verb", async () => {
  const { stashListArgs } = await refs();
  const args = stashListArgs("/tmp/some repo/x");
  assert.ok(Array.isArray(args) && args.every((a) => typeof a === "string"));
  assert.equal(args[0], "--no-optional-locks");
  assert.deepEqual(args.slice(args.indexOf("-C"), args.indexOf("-C") + 2), ["-C", "/tmp/some repo/x"]);
  const at = args.indexOf("stash");
  assert.equal(args[at + 1], "list");
  for (const bad of ["push", "pop", "drop", "apply", "clear", "save", "branch"]) assert.ok(!args.includes(bad), bad);
});

test("AC-D4-REF-1 parseStashList on real git output: newest first, ref, hash, base, time, message", async () => {
  const { stashListArgs, parseStashList } = await refs();
  const repo = stashRepo();
  const out = await run(repo, stashListArgs(repo.dir));
  assert.equal(out.code, 0, out.stderr);
  const list = parseStashList(out.stdout);
  assert.equal(list.length, 3, JSON.stringify(list));
  assert.deepEqual(list.map((s) => s.ref), ["stash@{0}", "stash@{1}", "stash@{2}"]);
  list.forEach((s, i) => {
    assert.equal(s.hash, repo.git("rev-parse", `stash@{${i}}`).trim(), `hash ${i}`);
    assert.equal(s.base, repo.git("rev-parse", `stash@{${i}}^1`).trim(), `base ${i}`);
    assert.ok(Number.isFinite(s.at) && Math.abs(s.at - Date.now()) < 120000, `at ${i}: ${s.at}`);
    assert.equal(typeof s.message, "string");
  });
  assert.match(list[0].message, /^WIP on main: /);
  assert.equal(list[2].message, "On main: my work");
  const shown = repo.git("stash", "list", "--format=%gs").split("\n");
  assert.equal(list[1].message, shown[1], "a hostile message comes back as git prints it");
  assert.ok(list[1].message.includes("\u001b[31mred") && list[1].message.includes("'s' $(id)") && list[1].message.includes("日本"), list[1].message);
});

test("AC-D4-READ-1 a stash message with a line break is one stash, never two", async () => {
  const { stashListArgs, parseStashList } = await refs();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "x\n");
  repo.git("stash", "push", "-m", "line one\nstash@{9} fake\u0000line three".replace("\u0000", ""));
  repo.put("a.txt", "y\n");
  repo.git("stash", "push", "-m", "second");
  const list = parseStashList((await run(repo, stashListArgs(repo.dir))).stdout);
  assert.equal(list.length, 2, JSON.stringify(list));
  assert.deepEqual(list.map((s) => s.ref), ["stash@{0}", "stash@{1}"]);
  assert.match(list[1].message, /line one/);
});

test("AC-D4-READ-1 no stash, no commit and no repo: [] and an honest code", async () => {
  const { stashListArgs, parseStashList } = await refs();
  const clean = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  const a = await run(clean, stashListArgs(clean.dir));
  assert.equal(a.code, 0);
  assert.deepEqual(parseStashList(a.stdout), []);
  const unborn = makeRepo();
  const b = await run(unborn, stashListArgs(unborn.dir));
  assert.deepEqual(parseStashList(b.stdout), [], "no commits yet");
  const nowhere = await run(clean, stashListArgs(join(clean.base, "missing")));
  assert.notEqual(nowhere.code, 0, "git fails on a folder that is not there (128)");
  assert.deepEqual(parseStashList(nowhere.stdout), []);
});

test("AC-D4-READ-1 parseStashList never throws on damaged or hostile text", async () => {
  const { parseStashList } = await refs();
  for (const bad of [undefined, null, 5, {}, [], "", "\n", "\0", "\0\0\0\0\0", "garbage", "a\0b", "stash@{0}\0nothex\0x\0y\0z", "\u001b[31m", "x".repeat(200000)]) {
    let out;
    assert.doesNotThrow(() => { out = parseStashList(bad); }, JSON.stringify(String(bad).slice(0, 20)));
    assert.ok(Array.isArray(out));
    for (const s of out) assert.match(s.ref, /^stash@\{\d+\}$/);
  }
});

// ---- message on real git output ----

function messages() {
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  const make = (text) => {
    writeFileSync(join(repo.base, "msg.txt"), text);
    repo.put("a.txt", `${text.length}\n`);
    repo.git("commit", "-q", "-a", "-F", join(repo.base, "msg.txt"));
    return repo.head();
  };
  const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
  return { repo, make, cases: {
    plain: { text: "only a subject\n", subject: "only a subject", body: "" },
    body: { text: "the subject\n\nfirst paragraph\nsecond line\n\nsecond paragraph\n", subject: "the subject", body: "first paragraph\nsecond line\n\nsecond paragraph" },
    long: { text: `long one\n\n${long}\n`, subject: "long one", body: long },
    hostile: {
      text: "sub \"q\" 'x' $(rm -rf) `y` %s %x00\u001b[31m red\n\nbody \u001f unit \u001e record \u0001 one\ttab \u001b[0m end %n %H\n# not a comment\n$(x)\n",
      subject: "sub \"q\" 'x' $(rm -rf) `y` %s %x00\u001b[31m red",
      body: "body \u001f unit \u001e record \u0001 one\ttab \u001b[0m end %n %H\n# not a comment\n$(x)",
    },
    unicode: { text: "日本語 é 😀\n\nüñí body\n", subject: "日本語 é 😀", body: "üñí body" },
    huge: { text: `huge\n\n${"x".repeat(60000)}\n`, subject: "huge", body: "x".repeat(60000) },
  } };
}

test("AC-D4-HIST-3 messageArgs and parseMessage on real commits: the subject and the whole body, line breaks and control characters kept", async () => {
  const { messageArgs, parseMessage } = await refs();
  const { repo, make, cases } = messages();
  for (const [name, c] of Object.entries(cases)) {
    const hash = make(c.text);
    const args = messageArgs(repo.dir, hash);
    assert.ok(Array.isArray(args), name);
    assert.equal(args[0], "--no-optional-locks", name);
    assert.ok(args.includes(hash), name);
    const out = await run(repo, args);
    assert.equal(out.code, 0, `${name}: ${out.stderr}`);
    const got = parseMessage(out.stdout);
    assert.equal(got.subject, c.subject, `${name} subject`);
    assert.equal(got.body, c.body, `${name} body`);
  }
});

test("AC-D4-HIST-3 a commit with an empty message gives an empty subject and body", async () => {
  const { messageArgs, parseMessage } = await refs();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "two\n");
  repo.git("commit", "-q", "-a", "--allow-empty-message", "-m", "");
  const out = await run(repo, messageArgs(repo.dir, repo.head()));
  assert.deepEqual(parseMessage(out.stdout), { subject: "", body: "" });
});

test("AC-D4-READ-1 messageArgs: a hash that is not hex (a flag, a path, a newline, an option) gives null, never an argument", async () => {
  const { messageArgs } = await refs();
  for (const bad of ["--output=/tmp/x", "-n1", "HEAD", "main", "abc", "", `${"a".repeat(40)}\n`, `${"a".repeat(39)}g`, "--all", `${"a".repeat(40)} --stat`, null, undefined, 5, "../x"]) {
    assert.equal(messageArgs("/repo", bad), null, JSON.stringify(bad));
  }
  assert.ok(Array.isArray(messageArgs("/repo", "a".repeat(40))));
  assert.ok(Array.isArray(messageArgs("/repo", "b".repeat(64))), "a sha-256 repo");
});

test("AC-D4-READ-1 parseMessage never throws on damaged text", async () => {
  const { parseMessage } = await refs();
  for (const bad of [undefined, null, 5, {}, [], "", "\0", "no separator", "\0\0\0", "a\0b\0c", "\u001b[31m\0\u001b[0m"]) {
    let out;
    assert.doesNotThrow(() => { out = parseMessage(bad); }, JSON.stringify(String(bad)));
    assert.equal(typeof out.subject, "string");
    assert.equal(typeof out.body, "string");
  }
  assert.deepEqual(parseMessage(undefined), { subject: "", body: "" });
});

// ---- refSections on a real repository ----

const snapOf = async (repo) => { const { readSnapshot } = await load("lib/git-run.js"); return readSnapshot(repo.io, { cwd: repo.dir, on: null }); };

function rich() {
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  const c1 = repo.head();
  repo.put("a.txt", "two\n");
  when("2024-01-02T10:00:00Z", () => repo.git("commit", "-q", "-am", "c2"));
  repo.git("branch", "topic");
  repo.git("checkout", "-q", "-b", "feature", c1);
  commitAt(repo, "f1", "2024-03-01T10:00:00Z");
  repo.git("checkout", "-q", "-b", "lots", "main");
  for (let i = 1; i <= 8; i++) {
    commitAt(repo, `t${i}`, `2024-06-0${i}T10:00:00Z`);
    repo.git("tag", `v${i}`);
  }
  repo.git("tag", "-a", "-m", "release", "rel", c1);
  repo.git("checkout", "-q", "main");
  for (const name of ["origin", "upstream"]) {
    const bare = join(repo.base, `${name}.git`);
    repo.git("init", "-q", "--bare", "-b", "main", bare);
    repo.git("remote", "add", name, bare);
  }
  repo.git("push", "-q", "origin", "main", "feature");
  repo.git("push", "-q", "upstream", "main");
  commitAt(repo, "r1", "2024-05-01T10:00:00Z");
  repo.git("push", "-q", "origin", "HEAD:refs/heads/remote-only");
  repo.git("reset", "-q", "--hard", "HEAD~1");
  repo.git("fetch", "-q", "--all");
  repo.git("remote", "set-head", "origin", "main");
  repo.put("a.txt", "three\n");
  repo.git("stash", "push", "-m", "one");
  repo.put("a.txt", "four\n");
  repo.git("stash", "push", "-m", "two");
  return repo;
}

async function richSections(opts = {}) {
  const { refSections, stashListArgs, parseStashList } = await refs();
  const repo = rich();
  const snap = await snapOf(repo);
  const stashes = parseStashList((await run(repo, stashListArgs(repo.dir))).stdout);
  return { repo, snap, stashes, sections: refSections({ snap, stashes }, opts), refSections };
}
const byId = (sections, id) => sections.find((s) => s.id === id);

test("AC-D4-REF-1 the groups: Branches, Stashes, one for each remote, Tags, each with count and fold; remotes start folded", async () => {
  const { sections } = await richSections();
  assert.deepEqual(sections.map((s) => s.id), ["branches", "stashes", "remote:origin", "remote:upstream", "tags"]);
  assert.deepEqual(sections.map((s) => s.label), ["Branches", "Stashes", "origin", "upstream", "Tags"]);
  assert.deepEqual(sections.map((s) => s.kind), ["branches", "stashes", "remote", "remote", "tags"]);
  assert.deepEqual(sections.map((s) => s.open), [true, true, false, false, true]);
  assert.deepEqual(sections.map((s) => s.count), [4, 2, 3, 1, 9], "origin: main, feature, remote-only (the HEAD symref is no row); tags: v1 to v8 and rel");
});

test("AC-D4-REF-1 the Branches group: the current branch first, then the newest, with the reason a row cannot be picked", async () => {
  const { sections, snap } = await richSections();
  const rows = byId(sections, "branches").rows;
  assert.deepEqual(rows.map((r) => r.name).sort(), ["feature", "lots", "main", "topic"]);
  assert.equal(rows[0].name, "main");
  assert.equal(rows[0].current, true);
  assert.equal(rows[0].note, "Current branch");
  assert.ok(rows.slice(1).every((r) => r.current === false && r.note === ""), "only the current one has a note here");
  const at = rows.slice(1).map((r) => r.at);
  assert.deepEqual([...at].sort((a, b) => b - a), at, "newest first after the current branch");
  for (const r of rows) {
    assert.equal(r.kind, "local");
    assert.equal(r.key, r.full);
    assert.equal(r.full, `refs/heads/${r.name}`);
    assert.equal(r.sha, snap.refs.find((x) => x.full === r.full).sha);
  }
});

test("AC-D4-REF-1 the remote groups hold every remote branch (also one that has a local twin), never the origin/HEAD symref", async () => {
  const all = (await richSections({ folded: { "remote:origin": false, "remote:upstream": false } })).sections;
  const names = byId(all, "remote:origin").rows.map((r) => r.name).sort();
  assert.deepEqual(names, ["origin/feature", "origin/main", "origin/remote-only"]);
  assert.ok(!names.includes("origin/HEAD"));
  assert.deepEqual(byId(all, "remote:upstream").rows.map((r) => r.name), ["upstream/main"]);
  for (const r of byId(all, "remote:origin").rows) assert.deepEqual([r.kind, r.key, r.full], ["remote", r.full, `refs/remotes/${r.name}`]);
  assert.equal(byId(all, "remote:origin").rows[0].name, "origin/remote-only", "newest first");
});

test("AC-D4-REF-1 a folded remote draws no rows but keeps its count; opening it draws them", async () => {
  const closed = (await richSections()).sections;
  const origin = byId(closed, "remote:origin");
  assert.equal(origin.open, false);
  assert.deepEqual(origin.rows, []);
  assert.equal(origin.more, 0);
  assert.equal(origin.count, 3);
  const open = byId((await richSections({ folded: { "remote:origin": false } })).sections, "remote:origin");
  assert.equal(open.open, true);
  assert.equal(open.rows.length, 3);
  const fold = byId((await richSections({ folded: { branches: true } })).sections, "branches");
  assert.deepEqual([fold.open, fold.rows.length, fold.count], [false, 0, 4]);
});

test("AC-D4-REF-1 the Stashes group: a row for each stash, key stash@{N}, the message as its name", async () => {
  const { sections, stashes } = await richSections();
  const group = byId(sections, "stashes");
  assert.equal(group.count, 2);
  assert.deepEqual(group.rows.map((r) => [r.key, r.kind, r.name, r.sha, r.at]), stashes.map((s) => [s.ref, "stash", s.message, s.hash, s.at]));
  assert.deepEqual(group.rows.map((r) => r.name), ["On main: two", "On main: one"]);
});

test("AC-D4-REF-1 Tags: the 5 newest and the rest behind Show all; an annotated tag stands for its commit", async () => {
  const { sections, repo, refSections, snap, stashes } = await richSections();
  const tags = byId(sections, "tags");
  assert.equal(tags.count, 9);
  assert.deepEqual(tags.rows.map((r) => r.name), ["v8", "v7", "v6", "v5", "v4"]);
  assert.equal(tags.more, 4);
  const all = byId(refSections({ snap, stashes }, { all: { tags: true } }), "tags");
  assert.equal(all.rows.length, 9);
  assert.equal(all.more, 0);
  const rel = all.rows.find((r) => r.name === "rel");
  assert.ok(rel, "the annotated tag is listed");
  assert.equal(rel.sha, repo.git("rev-parse", "rel^{commit}").trim(), "its commit, not the tag object");
  assert.equal(rel.kind, "tag");
  assert.equal(rel.full, "refs/tags/rel");
});

test("AC-D4-REF-1 a group shows 100 rows at most before Show all", async () => {
  const { refSections } = await refs();
  const many = Array.from({ length: 130 }, (_, i) => ({ full: `refs/heads/b${i}`, name: `b${i}`, kind: "local", sha: String(i).padStart(40, "0"), current: i === 0, at: 1700000000000 + i * 1000 }));
  const snap = { branch: "b0", head: "0".repeat(40), remotes: [], refs: many };
  const group = byId(refSections({ snap, stashes: [] }, {}), "branches");
  assert.equal(group.count, 130);
  assert.equal(group.rows.length, 100);
  assert.equal(group.more, 30);
  assert.equal(group.rows[0].name, "b0", "the current one first");
  const full = byId(refSections({ snap, stashes: [] }, { all: { branches: true } }), "branches");
  assert.deepEqual([full.rows.length, full.more], [130, 0]);
});

test("AC-D4-REF-1 an empty group is not in the list: no remote, no tag, no stash, no branch", async () => {
  const { refSections } = await refs();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  const snap = await snapOf(repo);
  assert.deepEqual(refSections({ snap, stashes: [] }, {}).map((s) => s.id), ["branches"]);
  assert.deepEqual(refSections({ snap, stashes: undefined }, {}).map((s) => s.id), ["branches"], "stashes not read: nothing is drawn for them");
  assert.deepEqual(refSections({ snap, stashes: null }, {}).map((s) => s.id), ["branches"]);
  const unborn = makeRepo();
  assert.deepEqual(refSections({ snap: await snapOf(unborn), stashes: [] }, {}), [], "a repo with no commit has no ref");
  for (const snapshot of [null, undefined, {}, { refs: null }, { error: "x" }]) assert.deepEqual(refSections({ snap: snapshot, stashes: [] }, {}), []);
  assert.doesNotThrow(() => refSections(undefined, undefined));
  assert.deepEqual(refSections({}, {}), []);
});

test("AC-D4-REF-1 the filter finds by every word, in any case, and opens the groups that match", async () => {
  const { refSections, snap, stashes } = await richSections();
  const ids = (q) => refSections({ snap, stashes }, { query: q }).map((s) => s.id);
  assert.deepEqual(ids("FEATURE"), ["branches", "remote:origin"], "a remote group is opened by a match");
  const hit = refSections({ snap, stashes }, { query: "origin FEAT" });
  assert.deepEqual(hit.map((s) => s.id), ["remote:origin"], "every word must be in the name: the local feature has no 'origin'");
  assert.deepEqual([hit[0].open, hit[0].count, hit[0].rows.map((r) => r.name)], [true, 1, ["origin/feature"]]);
  assert.deepEqual(ids("  two  "), ["stashes"], "a stash is found by its message");
  assert.deepEqual(ids("v5 V6"), [], "every word, not any word");
  assert.deepEqual(ids("zzz-nothing"), []);
  assert.equal(refSections({ snap, stashes }, { query: "   " }).length, 5, "a blank query is no query");
  const folded = refSections({ snap, stashes }, { query: "main", folded: { branches: true } });
  assert.equal(byId(folded, "branches").open, true, "the filter opens a group the person folded");
  assert.equal(byId(folded, "branches").rows.length, 1);
  assert.equal(byId(folded, "remote:upstream").open, true);
  const counts = refSections({ snap, stashes }, { query: "v" });
  assert.equal(byId(counts, "tags").count, 8, "count = the rows that match (v1 to v8; rel has no v)");
  assert.equal(byId(counts, "tags").rows.length, 5);
});

test("AC-D4-REF-1 a query with regular-expression or glob characters is plain text", async () => {
  const { refSections } = await refs();
  const mk = (name) => ({ full: `refs/heads/${name}`, name, kind: "local", sha: "a".repeat(40), current: false, at: 1 });
  const snap = { branch: "x", head: "a".repeat(40), remotes: [], refs: [mk("a(b"), mk("a.b"), mk("axb"), mk("c[1]"), mk("x*y")] };
  const names = (q) => byId(refSections({ snap, stashes: [] }, { query: q }), "branches")?.rows.map((r) => r.name) ?? [];
  assert.deepEqual(names("a(b"), ["a(b"]);
  assert.deepEqual(names("a.b"), ["a.b"]);
  assert.deepEqual(names("c[1]"), ["c[1]"]);
  assert.deepEqual(names("x*"), ["x*y"]);
  for (const q of ["(", "[", "\\", "+", "?", "^$", "(?<", "%s", "\u001b[31m"]) assert.doesNotThrow(() => refSections({ snap, stashes: [] }, { query: q }), q);
});

test("AC-D4-READ-1 hostile names are rows as they are: quotes, shell words, unicode, a leading dash, a tag with a branch's name", async () => {
  const { refSections } = await refs();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  const sha = repo.head();
  const names = ["a\"b'c", "$(id)", "x;y", "%s", "{a}", "é-日本", "`z`", "dash-ok"];
  for (const n of names) repo.git("update-ref", `refs/heads/${n}`, sha);
  repo.git("update-ref", "refs/heads/-x", sha);
  repo.git("update-ref", "refs/tags/dash-ok", sha);
  repo.git("update-ref", "refs/remotes/origin/-y", sha);
  repo.git("remote", "add", "origin", join(repo.base, "nowhere.git"));
  const snap = await snapOf(repo);
  const sections = refSections({ snap, stashes: [] }, { folded: { "remote:origin": false } });
  const rows = sections.flatMap((s) => s.rows);
  for (const n of [...names, "-x"]) assert.ok(rows.some((r) => r.kind === "local" && r.name === n), n);
  assert.ok(rows.some((r) => r.kind === "remote" && r.name === "origin/-y"));
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, "keys are unique, even when a tag and a branch share a name");
  assert.deepEqual(rows.filter((r) => r.name === "dash-ok").map((r) => r.kind).sort(), ["local", "tag"]);
});

test("AC-D4-REF-1 a remote with a slash in its name takes its own branches (the longest name wins); an unknown remote is still drawn", async () => {
  const { refSections } = await refs();
  const mk = (full, name) => ({ full, name, kind: "remote", sha: "a".repeat(40), current: false, at: 1 });
  const snap = { branch: null, head: "a".repeat(40), remotes: ["a", "a/b"], refs: [mk("refs/remotes/a/b/main", "a/b/main"), mk("refs/remotes/a/x", "a/x"), mk("refs/remotes/gone/y", "gone/y")] };
  const sections = refSections({ snap, stashes: [] }, { folded: { "remote:a": false, "remote:a/b": false, "remote:gone": false } });
  assert.deepEqual(byId(sections, "remote:a/b").rows.map((r) => r.name), ["a/b/main"]);
  assert.deepEqual(byId(sections, "remote:a").rows.map((r) => r.name), ["a/x"]);
  assert.ok(sections.flatMap((s) => s.rows).some((r) => r.name === "gone/y"), "a remote that is not listed any more still shows its branch");
});

test("AC-D4-REF-1 a detached HEAD has no current branch; refSections never changes its input", async () => {
  const { sections: _s, repo, refSections, stashes } = await richSections();
  repo.git("checkout", "-q", "--detach");
  const snap = freeze(await snapOf(repo));
  const frozen = freeze(structuredClone(stashes));
  const out = refSections({ snap, stashes: frozen }, { query: "", folded: freeze({ tags: true }), all: freeze({}) });
  assert.ok(byId(out, "branches").rows.every((r) => r.current === false));
  assert.equal(byId(out, "tags").open, false);
  assert.deepEqual(JSON.parse(JSON.stringify(snap)), JSON.parse(JSON.stringify(await snapOf(repo))), "the snapshot is as it was");
});

test("AC-D4-REF-1 the same input gives the same list (no hidden state between calls)", async () => {
  const { refSections, snap, stashes } = await richSections();
  const a = refSections({ snap, stashes }, { query: "o" }), b = refSections({ snap, stashes }, { query: "o" });
  assert.deepEqual(a, b);
  refSections({ snap, stashes }, { all: { tags: true }, folded: { branches: true } });
  assert.deepEqual(refSections({ snap, stashes }, { query: "o" }), a);
});
