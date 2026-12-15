// B7: the pure Vault model (mods/sh-vault/vault-model.js). AC-VLT-1 (state words), AC-VLT-2 (context card),
// AC-VLT-3 (tree rows), AC-VLT-4 (reader), AC-VLT-5 (local graph, 1 hop), AC-VLT-8 (outside change).
// The model imports no herdr runtime; the one test that reads a context file uses a temp state folder only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const agent = { address: "t1", program: { key: "claude" }, app: "claude", focused: true };
const space = { id: "s1", name: "api" };
const notes = [{ path: "Projects/Plan.md", scope: "space" }, { path: "Ideas.md", scope: "agent" }];

// ---- AC-VLT-2: the context card (R32: removed by AC-B3-VLT-1; the Vault has no Context section, no card, no links)

// ---- AC-VLT-1 (state words)

test("AC-VLT-1 with no vault the module says 'No vault folder set' and offers the way to set it", async () => {
  const { vaultState } = await load("mods/sh-vault/vault-model.js");
  const s = vaultState({ vault: null });
  assert.equal(s.kind, "no-vault");
  assert.equal(s.text, "No vault folder set");
  assert.equal(typeof s.action, "string");
  assert.ok(s.action.length > 0);
  assert.equal(vaultState({ vault: "" }).kind, "no-vault");
});

test("AC-VLT-1 loading, error and ready states keep the words of the edge cases", async () => {
  const { vaultState } = await load("mods/sh-vault/vault-model.js");
  assert.deepEqual(vaultState({ vault: "/v", loading: true }), { kind: "loading", text: "Loading…" });
  assert.deepEqual(vaultState({ vault: "/v", error: "Cannot list the vault" }), { kind: "error", text: "Cannot list the vault", action: "Retry" });
  assert.equal(vaultState({ vault: "/v" }).kind, "ready");
});

// ---- AC-VLT-3: tree rows

const entries = new Map([
  ["", [{ name: "Projects", dir: true }, { name: "Closed", dir: true }, { name: "Ideas.md", dir: false }]],
  ["Projects", [{ name: "Plan.md", dir: false }, { name: "Notes.md", dir: false }]],
  ["Closed", [{ name: "Hidden.md", dir: false }]],
]);

test("AC-B3-VLT-3 (was AC-VLT-3 'Linked') no row shows a Linked mark: an extra `linked` argument is ignored, no row has extra text", async () => {
  const { treeRows } = await load("mods/sh-vault/vault-model.js");
  const rows = treeRows({ entries, open: new Set(["Projects"]), linked: new Set(["Projects/Plan.md"]), selected: null });
  assert.ok(rows.length > 0);
  for (const r of rows) assert.ok(!r.extra, `${r.path}: ${r.extra}`);
  assert.ok(!JSON.stringify(rows).includes("Linked"));
});

test("AC-VLT-3 rows follow the folder order, children only of open folders, notes without .md, depth by level", async () => {
  const { treeRows } = await load("mods/sh-vault/vault-model.js");
  const rows = treeRows({ entries, open: new Set(["Projects"]), selected: "Ideas.md" });
  assert.deepEqual(rows.map((r) => [r.path, r.label, r.depth, r.dir]), [
    ["Projects", "Projects", 0, true],
    ["Projects/Plan.md", "Plan", 1, false],
    ["Projects/Notes.md", "Notes", 1, false],
    ["Closed", "Closed", 0, true],
    ["Ideas.md", "Ideas", 0, false],
  ]);
  assert.equal(rows.find((r) => r.path === "Projects").open, true);
  assert.equal(rows.find((r) => r.path === "Closed").open, false);
  assert.equal(rows.find((r) => r.path === "Ideas.md").selected, true);
  assert.equal(rows.find((r) => r.path === "Projects/Plan.md").selected, false);
});

// ---- AC-VLT-4: reader (R32: the chip and the per-word paragraphs are superseded by AC-B2-VLT-9 and AC-B2-VLT-10: the body is
// Markdown for TextView, the frontmatter is a list of property rows; the `all` argument is gone because a link resolves when it is followed)

const body = "---\ntags: [a]\naliases: [P]\n---\nSee [[Plan]] and [[Ideas|my ideas]] and [[Plan#Goals]].\n\nSecond paragraph with `[[code]]` and ![[shot.png]].\n";

test("AC-VLT-4 the reader gives the title, the frontmatter as property rows (no chip) and the body without the frontmatter", async () => {
  const { readerDoc } = await load("mods/sh-vault/vault-model.js");
  const r = readerDoc("Projects/Plan.md", body);
  assert.equal(r.title, "Plan");
  assert.deepEqual(r.properties, [{ key: "tags", value: "a" }, { key: "aliases", value: "P" }]);
  assert.equal(r.chip, undefined, "no frontmatter chip any more");
  assert.equal(r.paragraphs, undefined, "no per-word paragraphs any more");
  assert.doesNotMatch(r.markdown, /---/);
  assert.doesNotMatch(r.markdown, /tags:/);
});

test("AC-VLT-4 a note without frontmatter has no property rows", async () => {
  const { readerDoc } = await load("mods/sh-vault/vault-model.js");
  assert.deepEqual(readerDoc("A.md", "Just text.\n").properties, []);
});

test("AC-VLT-4 wikilinks are note: links in the Markdown with their label; the rest is text", async () => {
  const { readerDoc } = await load("mods/sh-vault/vault-model.js");
  const [first, second] = readerDoc("Projects/Plan.md", body).markdown.split("\n\n");
  assert.equal(first, "See [Plan](note:Plan) and [my ideas](note:Ideas) and [Plan#Goals](note:Plan).");
  assert.match(second, /^Second paragraph with /);
});

test("AC-VLT-4 a link to a note that does not exist keeps its label as a note: link (the miss is reported when it is followed)", async () => {
  const { readerDoc } = await load("mods/sh-vault/vault-model.js");
  assert.equal(readerDoc("A.md", "[[Nowhere]]").markdown, "[Nowhere](note:Nowhere)");
});

test("AC-VLT-4 a wikilink inside code stays as written, and a file embed shows as its name", async () => {
  const { readerDoc } = await load("mods/sh-vault/vault-model.js");
  const second = readerDoc("Projects/Plan.md", body).markdown.split("\n\n")[1];
  assert.match(second, /`\[\[code\]\]`/);
  assert.doesNotMatch(second, /note:code/);
  assert.match(second, /shot\.png/);
  assert.doesNotMatch(second, /!\[\[/);
});

// ---- AC-VLT-5: local graph, 1 hop

const { buildIndex } = await import("../lib/graph.js");
const build = (raw) => buildIndex([...raw.keys()], raw);

test("AC-VLT-5 the graph is the open note and its direct neighbors (out and in) only", async () => {
  const { localGraph } = await load("mods/sh-vault/vault-model.js");
  const raw = new Map(Object.entries({ "A.md": ["B"], "B.md": ["D"], "C.md": ["A"], "D.md": ["E"], "E.md": [] }).map(([p, t]) => [p, { targets: t, front: [] }]));
  const g = localGraph(build(raw), "A.md");
  assert.deepEqual(g.nodes.map((n) => [n.path, n.hop]), [["A.md", 0], ["B.md", 1], ["C.md", 1]]);
  assert.deepEqual(g.nodes.map((n) => n.label), ["A", "B", "C"]);
  assert.equal(g.nodes.some((n) => n.path === "D.md" || n.path === "E.md"), false);
  assert.deepEqual([...g.edges].sort((a, b) => (a.join() < b.join() ? -1 : 1)), [["A.md", "B.md"], ["A.md", "C.md"]]);
});

test("AC-VLT-5 the open note has no mark; each neighbor takes one decorative accent 1 to 4 in turn", async () => {
  const { localGraph } = await load("mods/sh-vault/vault-model.js");
  const names = ["B", "C", "D", "E", "F", "G"];
  const raw = new Map([["A.md", { targets: names, front: [] }], ...names.map((n) => [`${n}.md`, { targets: [], front: [] }])]);
  const g = localGraph(build(raw), "A.md");
  assert.equal(g.nodes[0].mark, null);
  assert.deepEqual(g.nodes.slice(1).map((n) => n.mark), [1, 2, 3, 4, 1, 2]);
});

test("AC-VLT-5 a note with no links is alone; no open note gives an empty graph", async () => {
  const { localGraph } = await load("mods/sh-vault/vault-model.js");
  const index = build(new Map([["A.md", { targets: [], front: [] }]]));
  assert.deepEqual(localGraph(index, "A.md").nodes.map((n) => n.path), ["A.md"]);
  assert.deepEqual(localGraph(index, null).nodes, []);
});

// ---- AC-VLT-8: an outside change

test("AC-VLT-8 an outside change with no unsaved edits shows the new text", async () => {
  const { outsideChange } = await load("mods/sh-vault/vault-model.js");
  assert.deepEqual(outsideChange({ loaded: "old", disk: "new", text: "old" }), { action: "reload", loaded: "new", text: "new" });
});

test("AC-VLT-8 with unsaved edits the edits stay and the saved baseline does not move (the next save then conflicts)", async () => {
  const { outsideChange } = await load("mods/sh-vault/vault-model.js");
  assert.deepEqual(outsideChange({ loaded: "old", disk: "new", text: "my edit" }), { action: "keep", loaded: "old", text: "my edit" });
});

test("AC-VLT-8 no change, or a file that cannot be read now, does nothing", async () => {
  const { outsideChange } = await load("mods/sh-vault/vault-model.js");
  assert.equal(outsideChange({ loaded: "old", disk: "old", text: "old" }).action, "none");
  assert.equal(outsideChange({ loaded: "old", disk: "old", text: "edit" }).action, "none");
  assert.equal(outsideChange({ loaded: "old", disk: null, text: "old" }).action, "none");
});

test("AC-VLT-8 a reload of a note the person never edited keeps text equal to the new baseline (not dirty)", async () => {
  const { outsideChange } = await load("mods/sh-vault/vault-model.js");
  const r = outsideChange({ loaded: "", disk: "x", text: "" });
  assert.equal(r.action, "reload");
  assert.equal(r.text, r.loaded);
});
