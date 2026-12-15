// D4a (AC-D4-HIST-1, AC-D4-HIST-2, AC-D4-HIST-3, AC-D4-MENU-1, AC-D4-BR-2 words): the pure parts of the view model.
// Contracts the spec names: initials of the author in the history row, the "Uncommitted changes" row, the whole message, the menu rows of
// mods/sh-git/git-menu.js. Shapes FIXED HERE (the spec leaves them open):
//   - historyModel({ commits, snap, hasMore, now, selected, uncommitted }) (git-view-model.js; `uncommitted` is new, main.js passes
//     snap.changed; without it the model is as before D4) -> every row has `key` (the hash of a commit),
//     `kind: "commit" | "uncommitted"`, `initials` (initialsOf(author)), `author` (the full name, for the detail and a tooltip).
//     With uncommitted > 0 the FIRST row is { key: "uncommitted", kind: "uncommitted", hash: null, message: "Uncommitted changes",
//     meta: "N files" (or "1 file"), dot: "dashed", selected: false }; it is never selected, whatever `selected` is. With uncommitted 0, null
//     or missing there is no such row. The rows after it are exactly the rows the model has without it (same lanes), in the same order.
//   - messageModel({ body, all }) -> { lines, more }: the lines of the body (line breaks kept, a blank line is ""), at most 12 unless `all`;
//     `more` = the lines left out. No body: { lines: [], more: 0 }.
//   - git-menu.js: commitMenu({ commit, branches, agent }), fileMenu({ root, path, changed, modules }), refMenu({ row, reason }); each gives
//     { items, texts, target }; item = { id, label, disabled: null | reason, local } (ADR-0010: lib/menu.js); `texts[id]` holds what a
//     local row copies. Ids: commit "copy-hash" "copy-short" "copy-subject" "copy-branch-<n>" "send"; file "copy-path" "open-files"
//     "open-changes"; ref "copy-name" "show-history" "switch". Targets: { commit }, { path }, { key } (a ref row's key).
//   - yesLabel({ action: "switch" }) is "Switch".
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const model = () => load("mods/sh-git/git-view-model.js");
const menus = () => load("mods/sh-git/git-menu.js");
const H = (n) => String(n).padStart(40, "0");
const commit = (n, author = "Test Author", subject = `commit ${n}`) => ({ hash: H(n), parents: n > 1 ? [H(n - 1)] : [], author, email: "a@example.com", at: 1700000000000 + n * 1000, subject });
const snapOf = (over = {}) => ({ head: H(3), branch: "main", refs: [], changed: 0, ...over });
const input = (over = {}) => ({ commits: [commit(3), commit(2), commit(1)], snap: snapOf(), hasMore: false, now: 1700001000000, selected: H(3), uncommitted: over.snap?.changed, ...over });

test("AC-D4-HIST-1 the menu, refs and model copies are byte for byte their lib files", () => {
  for (const name of ["menu.js", "menu-view.js", "git-refs.js"]) {
    assert.equal(readFileSync(new URL(`mods/sh-git/${name}`, root), "utf8"), readFileSync(new URL(`lib/${name}`, root), "utf8"), name);
  }
});

// ---- initials ----

test("AC-D4-HIST-1 each commit row carries the initials of its author and the full name", async () => {
  const { historyModel } = await model();
  const { initialsOf } = await load("mods/sh-git/git-model.js");
  const authors = ["Test Author", "madonna", "李 小龍", "", "  ", "😀", "\u001b[31mEvil\u001b[0m Name", "Ana María de la Cruz", "x".repeat(500), "o'brien-smith jr."];
  const commits = authors.map((a, i) => commit(authors.length - i, a));
  const rows = historyModel(input({ commits, snap: snapOf({ head: commits[0].hash }), selected: null })).rows;
  rows.forEach((r, i) => {
    assert.equal(r.initials, initialsOf(authors[i]), JSON.stringify(authors[i]));
    assert.equal(r.author, authors[i]);
    assert.equal(r.kind, "commit");
    assert.equal(r.key, commits[i].hash);
    assert.ok(r.initials.length >= 1 && r.initials.length <= 4);
  });
  assert.equal(rows[0].initials, "TA");
  assert.equal(rows[1].initials, "M");
  assert.equal(rows[3].initials, "?");
});

test("AC-D4-HIST-1 the age and the hash stay in the row", async () => {
  const { historyModel } = await model();
  const row = historyModel(input()).rows[0];
  assert.match(row.meta, /^[0-9a-f]{7}/);
  assert.match(row.meta, /\d|now|ago/i);
  assert.ok(row.short.length === 7 && H(3).startsWith(row.short));
});

// ---- the Uncommitted changes row ----

test("AC-D4-HIST-2 with changes the first row says Uncommitted changes and N files, with a dashed mark", async () => {
  const { historyModel } = await model();
  const m = historyModel(input({ snap: snapOf({ changed: 3 }) }));
  assert.equal(m.rows.length, 4);
  const [wip, ...rest] = m.rows;
  assert.deepEqual([wip.key, wip.kind, wip.hash, wip.message, wip.dot, wip.selected], ["uncommitted", "uncommitted", null, "Uncommitted changes", "dashed", false]);
  assert.match(wip.meta, /\b3 files\b/);
  assert.match(historyModel(input({ snap: snapOf({ changed: 1 }) })).rows[0].meta, /\b1 file\b(?!s)/);
  assert.deepEqual(rest.map((r) => r.key), [H(3), H(2), H(1)]);
  assert.equal(rest[0].dot, "head");
});

test("AC-D4-HIST-2 the rows after it are exactly the rows the model has without it, lanes included", async () => {
  const { historyModel } = await model();
  const fork = [commit(5), { ...commit(4), parents: [H(2)] }, commit(3), commit(2), commit(1)];
  const plain = historyModel(input({ commits: fork, snap: snapOf({ head: H(5) }) }));
  const withWip = historyModel(input({ commits: fork, snap: snapOf({ head: H(5), changed: 7 }) }));
  assert.deepEqual(withWip.rows.slice(1), plain.rows);
  // Against lib's own layout, not against the model itself: a shift that hits both would pass the line above.
  const { layoutLanes } = await load("mods/sh-git/git-lanes.js");
  const expected = layoutLanes(fork.map((c) => ({ hash: c.hash, parents: c.parents }))).rows;
  assert.deepEqual(plain.rows.map((r) => r.lane), expected);
  assert.deepEqual(withWip.rows.slice(1).map((r) => r.lane), expected);
  assert.equal(withWip.width, plain.width);
  assert.deepEqual(withWip.footer, plain.footer);
});

test("AC-D4-HIST-2 it is never selected, whatever is asked", async () => {
  const { historyModel } = await model();
  for (const selected of ["uncommitted", null, undefined, "", H(2)]) {
    const m = historyModel(input({ snap: snapOf({ changed: 2 }), selected }));
    assert.equal(m.rows[0].key, "uncommitted", "the row is there");
    assert.equal(m.rows[0].selected, false, JSON.stringify(selected));
    assert.equal(m.rows.filter((r) => r.selected).length, selected === H(2) ? 1 : 0);
  }
});

test("AC-D4-HIST-2 with no change (0, null, missing, NaN, a damaged value) there is no such row", async () => {
  const { historyModel } = await model();
  for (const changed of [0, null, undefined, NaN, -1, "3", {}]) {
    const m = historyModel(input({ snap: snapOf({ changed }) }));
    assert.ok(!m.rows.some((r) => r.kind === "uncommitted"), JSON.stringify(changed));
    assert.equal(m.rows.length, 3);
  }
  const bare = snapOf();
  delete bare.changed;
  assert.equal(historyModel(input({ snap: bare })).rows.length, 3);
});

test("AC-D4-HIST-2 stepCommit skips it: it works on commits only", async () => {
  const { stepCommit, historyModel } = await model();
  const commits = [commit(3), commit(2), commit(1)];
  assert.equal(stepCommit(commits, null, 1), H(3));
  assert.equal(stepCommit(commits, H(3), 1), H(2));
  assert.equal(stepCommit(commits, H(3), -1), H(3));
  assert.equal(stepCommit(commits, "uncommitted", 1), H(3), "a key that is no commit starts at the first commit");
  assert.doesNotThrow(() => historyModel({ commits: [], snap: snapOf({ changed: 2, head: null }), hasMore: false, now: 1, selected: null, uncommitted: 2 }));
});

// ---- the whole message ----

const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

test("AC-D4-HIST-3 messageModel: at most 12 lines before Show all, then all of them", async () => {
  const { messageModel } = await model();
  const few = messageModel({ body: lines(12), all: false });
  assert.deepEqual([few.lines.length, few.more], [12, 0]);
  const many = messageModel({ body: lines(30), all: false });
  assert.deepEqual([many.lines.length, many.more], [12, 18]);
  assert.deepEqual(many.lines, Array.from({ length: 12 }, (_, i) => `line ${i + 1}`));
  const all = messageModel({ body: lines(30), all: true });
  assert.deepEqual([all.lines.length, all.more], [30, 0]);
});

test("AC-D4-HIST-3 messageModel keeps line breaks, blank lines and every character as text", async () => {
  const { messageModel } = await model();
  const body = "first\n\nsecond \u001b[31mred\u001b[0m \"q\" 'x'\n\ttabbed\n$(rm -rf)";
  assert.deepEqual(messageModel({ body, all: false }).lines, ["first", "", "second \u001b[31mred\u001b[0m \"q\" 'x'", "\ttabbed", "$(rm -rf)"]);
  for (const bad of ["", undefined, null, 5]) assert.deepEqual(messageModel({ body: bad, all: false }), { lines: [], more: 0 }, JSON.stringify(bad));
  assert.doesNotThrow(() => messageModel(undefined));
});

// ---- the yes of a switch ----

test("AC-D4-BR-2 the yes of the Switch card is Switch", async () => {
  const { yesLabel } = await model();
  assert.equal(yesLabel({ action: "switch" }), "Switch");
  assert.equal(yesLabel({ action: "branch" }), "Create branch", "the others are as they were");
});

// ---- menu rows (git-menu.js, ADR-0010) ----

const claude = { address: "t1", program: { key: "claude", name: "claude" } };
const wellFormed = (menu) => {
  assert.ok(Array.isArray(menu.items) && menu.items.length > 0);
  assert.equal(new Set(menu.items.map((i) => i.id)).size, menu.items.length, "unique ids");
  for (const i of menu.items) {
    assert.equal(typeof i.id, "string");
    assert.equal(typeof i.label, "string");
    assert.ok(i.disabled === null || (typeof i.disabled === "string" && i.disabled.length > 3), `a disabled row says why: ${i.id}`);
    assert.equal(typeof i.local, "boolean");
    if (i.local) assert.equal(typeof menu.texts[i.id], "string", `a local row has its text: ${i.id}`);
  }
  assert.ok(menu.target && typeof menu.target === "object");
  assert.doesNotThrow(() => JSON.stringify(menu), "a request holds ids and text only");
};

test("AC-D4-MENU-1 commit menu: Copy hash, Copy short hash, Copy subject, Copy branch name, Send to agent, in this order", async () => {
  const { commitMenu } = await menus();
  const c = commit(3, "Test Author", "the subject \"q\" $(x) \u001b[31m");
  const menu = commitMenu({ commit: c, branches: ["main"], agent: claude });
  wellFormed(menu);
  assert.deepEqual(menu.items.map((i) => i.id), ["copy-hash", "copy-short", "copy-subject", "copy-branch-0", "send"]);
  assert.deepEqual(menu.items.map((i) => i.label).filter((l) => !l.startsWith("Copy branch name")), ["Copy hash", "Copy short hash", "Copy subject", "Send to agent"]);
  assert.equal(menu.texts["copy-hash"], c.hash);
  assert.equal(menu.texts["copy-short"], c.hash.slice(0, 7));
  assert.equal(menu.texts["copy-subject"], c.subject);
  assert.equal(menu.texts["copy-branch-0"], "main");
  assert.deepEqual(menu.target, { commit: c.hash });
  assert.deepEqual(menu.items.map((i) => [i.id, i.local]), [["copy-hash", true], ["copy-short", true], ["copy-subject", true], ["copy-branch-0", true], ["send", false]]);
  assert.equal(menu.items.at(-1).disabled, null);
});

test("AC-D4-MENU-1 Copy branch name: one row for each branch on the commit, five at most, none without one", async () => {
  const { commitMenu } = await menus();
  const c = commit(3);
  const names = ["main", "feature/x", "a\"b'c", "$(id)", "é-日本", "six", "seven"];
  const rows = (b) => commitMenu({ commit: c, branches: b, agent: claude }).items.filter((i) => i.id.startsWith("copy-branch"));
  assert.equal(rows(names).length, 5);
  assert.equal(rows(names.slice(0, 2)).length, 2);
  assert.equal(rows([]).length, 0);
  const menu = commitMenu({ commit: c, branches: names, agent: claude });
  assert.deepEqual(menu.items.filter((i) => i.id.startsWith("copy-branch")).map((i) => menu.texts[i.id]), names.slice(0, 5));
  for (const i of menu.items.filter((r) => r.id.startsWith("copy-branch"))) {
    assert.match(i.label, /^Copy branch name/);
    assert.ok(names.slice(0, 5).some((n) => n === menu.texts[i.id] && (names.length < 2 || i.label.includes(n))), `with several branches the label names the branch: ${i.label}`);
  }
  assert.deepEqual(commitMenu({ commit: c, branches: undefined, agent: claude }).items.map((i) => i.id), ["copy-hash", "copy-short", "copy-subject", "send"]);
});

test("AC-D4-MENU-1 Send to agent is dimmed with its reason when it cannot run", async () => {
  const { commitMenu } = await menus();
  const send = (args) => commitMenu({ branches: [], ...args }).items.find((i) => i.id === "send");
  assert.match(send({ commit: commit(3), agent: null }).disabled, /agent/i);
  assert.equal(send({ commit: commit(3), agent: claude }).disabled, null);
  assert.equal(send({ commit: { ...commit(3), hash: "not-a-hash\n" }, agent: claude }).disabled, "Nothing to send", "a hash that is not hex is never sent");
  assert.doesNotThrow(() => commitMenu({ commit: commit(3), agent: undefined }));
});

const ALL = ["files", "search", "changes", "git", "vault"];

test("AC-D4-MENU-1 file menu: Copy path, Open in Files, Open in Changes (only with changes now)", async () => {
  const { fileMenu } = await menus();
  const menu = fileMenu({ root: "/work/repo", path: "src/a b/\"q\".txt", changed: true, modules: ALL });
  wellFormed(menu);
  assert.deepEqual(menu.items.map((i) => [i.id, i.label, i.disabled, i.local]), [
    ["copy-path", "Copy path", null, true], ["open-files", "Open in Files", null, false], ["open-changes", "Open in Changes", null, false],
    ["history", "History of this file", null, false]]);
  assert.equal(menu.texts["copy-path"], "/work/repo/src/a b/\"q\".txt");
  assert.deepEqual(menu.target, { path: "src/a b/\"q\".txt" });
  const clean = fileMenu({ root: "/work/repo", path: "a.txt", changed: false, modules: ALL });
  assert.equal(clean.items.find((i) => i.id === "open-changes").disabled, "No changes in this file");
  assert.equal(clean.items.find((i) => i.id === "open-files").disabled, null);
});

test("AC-D4-MENU-1 a module that is not in the layout dims only its own row, in words", async () => {
  const { fileMenu } = await menus();
  const dims = (modules) => Object.fromEntries(fileMenu({ root: "/r", path: "a.txt", changed: true, modules }).items.map((i) => [i.id, i.disabled]));
  assert.deepEqual(dims(["git", "changes"]), { "copy-path": null, "open-files": "Files is not in this layout", "open-changes": null, history: null });
  assert.deepEqual(dims(["git", "files"]), { "copy-path": null, "open-files": null, "open-changes": "Changes is not in this layout", history: null });
  assert.deepEqual(dims([]), { "copy-path": null, "open-files": "Files is not in this layout", "open-changes": "Changes is not in this layout", history: null });
  assert.doesNotThrow(() => fileMenu({ root: "/r", path: "a.txt", changed: true, modules: undefined }));
});

const row = (kind, name, over = {}) => ({ key: kind === "stash" ? "stash@{0}" : `refs/${kind}/${name}`, kind, name, sha: H(2), full: kind === "stash" ? "stash@{0}" : `refs/${kind}/${name}`, current: false, at: 1, note: "", ...over });

test("AC-D4-MENU-1 ref menu: Copy name, Show in history, Switch to it… on a branch", async () => {
  const { refMenu } = await menus();
  for (const kind of ["local", "remote"]) {
    const r = row(kind, kind === "remote" ? "origin/x\"y" : "feature/x\"y");
    const menu = refMenu({ row: r, reason: null });
    wellFormed(menu);
    assert.deepEqual(menu.items.map((i) => [i.id, i.label, i.disabled, i.local]), [
      ["copy-name", "Copy name", null, true], ["show-history", "Show in history", null, false], ["switch", "Switch to it…", null, false]]);
    assert.equal(menu.texts["copy-name"], r.name);
    assert.deepEqual(menu.target, { key: r.key });
  }
});

test("AC-D4-MENU-1 a branch that cannot be picked: Switch to it… is dimmed with the reason, the other rows work", async () => {
  const { refMenu } = await menus();
  const menu = refMenu({ row: row("local", "main", { current: true }), reason: "Current branch" });
  assert.equal(menu.items.find((i) => i.id === "switch").disabled, "Current branch");
  assert.equal(menu.items.find((i) => i.id === "copy-name").disabled, null);
  assert.equal(menu.items.find((i) => i.id === "show-history").disabled, null);
});

test("AC-D4-MENU-1 a tag and a stash have no Switch to it…", async () => {
  const { refMenu } = await menus();
  const tag = refMenu({ row: row("tag", "v1"), reason: null });
  wellFormed(tag);
  assert.deepEqual(tag.items.map((i) => i.id), ["copy-name", "show-history"]);
  const stash = refMenu({ row: row("stash", "On main: wip"), reason: null });
  wellFormed(stash);
  assert.ok(!stash.items.some((i) => i.id === "switch"));
  assert.ok(stash.items.some((i) => i.id === "copy-name"));
  assert.equal(stash.texts["copy-name"], "On main: wip");
  for (const i of stash.items) assert.ok(i.disabled === null || typeof i.disabled === "string");
});
