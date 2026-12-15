// Wave B2, Vault reader (AC-B2-VLT-9, 10, 11; R34: TextView's link color is Herdr's, note: URLs arrive URL-encoded, text ignores the
// frame color). The reader body is Herdr's TextView.markdown; the frontmatter is a Properties block above it; the Markdown is built
// once per text change.
// Contract fixed here for the code author (mods/sh-vault/vault-model.js, pure, no herdr import):
//   readerDoc(note, text) -> { title, properties: [{ key, value }], markdown, cut }
//     title = base(note); markdown = render(body) of lib/notes.js with the frontmatter REMOVED (no yaml fence); cut = the text holds
//     1 MiB or more (Herdr cuts a bigger file at 1 MiB).
//   propertiesOf(yaml) -> [{ key, value }]: `key: value` lines; `[a, b]` and `- item` lists joined with ", "; quotes removed; a nested
//     or unreadable block keeps its raw text as the value; never throws.
//   readerMemo(build = readerDoc) -> { get(note, text) }: calls build only when (note, text) differs from the last call; same object back.
// Contract of mods/sh-vault/main.js: `this.docs = readerMemo()` made in init, `this.docs.get(note, text)` is the ONLY way the render builds
//   the doc (a test replaces `view.docs` with a counting memo). Reader: `TextView.markdown("vault-md-" + note, doc.markdown)` with
//   selectable(true) and on_link_click; Properties block: element id "vault-properties", its toggle "vault-props-toggle"; each row has the
//   key as its own text (size 11, color muted) and the value as its own text (size 13). `note:` URLs decode with linkTarget.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const model = () => load("mods/sh-vault/vault-model.js");

// ---- pure: readerDoc, propertiesOf, readerMemo ----

const NOTE = "---\ntags: [a, b]\nstatus: draft\n---\n# Plan\n\nSee [[Beta]] and [[My Note|mine]] and [[Plan#Goals]].\n\nCode `[[code]]` and ![[shot.png]].\n";

test("AC-B2-VLT-9 readerDoc: title, Markdown with wikilinks as note: links, no frontmatter and no yaml fence", async () => {
  const { readerDoc } = await model();
  const doc = readerDoc("Projects/Plan.md", NOTE);
  assert.equal(doc.title, "Plan");
  assert.equal(doc.markdown, "# Plan\n\nSee [Beta](note:Beta) and [mine](note:My%20Note) and [Plan#Goals](note:Plan).\n\nCode `[[code]]` and `shot.png`.\n");
  assert.doesNotMatch(doc.markdown, /tags:|status:|---|```yaml/);
  assert.equal(doc.cut, false);
});

test("AC-B2-VLT-9 readerDoc: headings, lists, task boxes, code blocks and tables reach TextView as written", async () => {
  const { readerDoc } = await model();
  const body = "# H\n\n- one\n- [ ] open\n- [x] done\n\n```js\nconst a = [[1]];\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quote\n";
  assert.equal(readerDoc("A.md", body).markdown, body);
});

test("AC-B2-VLT-9 readerDoc: a link with parentheses is one link (escaped), a CRLF frontmatter is removed too", async () => {
  const { readerDoc } = await model();
  assert.equal(readerDoc("A.md", "[[Note (draft)]]").markdown, "[Note (draft)](note:Note%20%28draft%29)");
  const doc = readerDoc("A.md", "---\r\ntags: [a]\r\n---\r\nBody\r\n");
  assert.doesNotMatch(doc.markdown, /tags|---/);
  assert.match(doc.markdown, /Body/);
  assert.deepEqual(doc.properties, [{ key: "tags", value: "a" }]);
});

test("AC-B2-VLT-10 readerDoc: the frontmatter becomes one property row per key, in order; a note without frontmatter has none", async () => {
  const { readerDoc } = await model();
  assert.deepEqual(readerDoc("Plan.md", NOTE).properties, [{ key: "tags", value: "a, b" }, { key: "status", value: "draft" }]);
  assert.deepEqual(readerDoc("Plan.md", "Just text.\n").properties, []);
  assert.deepEqual(readerDoc("Plan.md", "").properties, []);
});

test("AC-B2-VLT-10 propertiesOf: inline lists and - item lists join with a comma; quotes go; a colon inside a value stays", async () => {
  const { propertiesOf } = await model();
  assert.deepEqual(propertiesOf("tags: [a, b]\nstatus: draft"), [{ key: "tags", value: "a, b" }, { key: "status", value: "draft" }]);
  assert.deepEqual(propertiesOf("aliases:\n  - P\n  - Q\nowner: me"), [{ key: "aliases", value: "P, Q" }, { key: "owner", value: "me" }]);
  assert.deepEqual(propertiesOf("aliases:\n- P\n- Q"), [{ key: "aliases", value: "P, Q" }]);
  assert.deepEqual(propertiesOf('title: "Plan: v2"\nname: \'Zed\''), [{ key: "title", value: "Plan: v2" }, { key: "name", value: "Zed" }]);
  assert.deepEqual(propertiesOf("at: 10:30"), [{ key: "at", value: "10:30" }]);
  assert.deepEqual(propertiesOf("tags: [a]\r\nstatus: x"), [{ key: "tags", value: "a" }, { key: "status", value: "x" }]);
});

test("AC-B2-VLT-10 propertiesOf: an empty value keeps its key; a nested block keeps its raw text; unreadable input never throws", async () => {
  const { propertiesOf } = await model();
  assert.deepEqual(propertiesOf("draft:"), [{ key: "draft", value: "" }]);
  const rows = propertiesOf("meta:\n  a: 1\n  b: 2\nafter: x");
  assert.deepEqual(rows.map((r) => r.key), ["meta", "after"]);
  assert.match(rows[0].value, /a: 1/);
  assert.match(rows[0].value, /b: 2/);
  assert.equal(rows[1].value, "x");
  assert.deepEqual(propertiesOf(""), []);
  for (const junk of ["::: \n -- ", "\u0000\n:\n:::", "- - -", "key"]) assert.doesNotThrow(() => propertiesOf(junk), JSON.stringify(junk));
});

test("AC-B2-VLT-9 readerDoc.cut: true for a text of 1 MiB or more (Herdr cuts there), false for a normal note", async () => {
  const { readerDoc } = await model();
  assert.equal(readerDoc("Big.md", "a".repeat(1048576)).cut, true);
  assert.equal(readerDoc("Big.md", "a".repeat(1000)).cut, false);
  assert.equal(readerDoc("Big.md", "é".repeat(600000)).cut, true, "counted in bytes, not characters");
});

test("AC-B2-VLT-11 readerMemo: builds once per (note, text); a new text or a new note builds again; the same doc object comes back", async () => {
  const { readerMemo } = await model();
  let builds = 0;
  const memo = readerMemo((note, text) => { builds++; return { note, text }; });
  const first = memo.get("A.md", "one");
  for (let i = 0; i < 20; i++) assert.equal(memo.get("A.md", "one"), first);
  assert.equal(builds, 1);
  memo.get("A.md", "two");
  assert.equal(builds, 2);
  memo.get("B.md", "two");
  assert.equal(builds, 3);
  memo.get("B.md", "two");
  assert.equal(builds, 3);
});

// ---- the module: a real scratch vault answers through real exec and reads ----

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha [[Beta]]\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n", "My Note.md": "the note with a space\n" };

async function boot(files = FILES) {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vb2-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => {
    k.counts.exec++; k.counts.execCalls.push([cmd, args]);
    if (cmd === "sh" && String(args[1]).includes("XDG_STATE_HOME")) return Promise.resolve({ code: 0, stdout: join(base, "state"), stderr: "" });
    return host.exec(cmd, args, opts);
  };
  k.state.readTextFile = async (p) => { k.counts.reads.push(p); return host.readTextFile(p); };
  k.state.writeTextFile = async (p, text, expected) => { k.counts.writes.push([p, text, expected]); return host.writeTextFile(p, text, expected); };
  k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  return { k, base, vault };
}

async function mount(k) {
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  view.init({}, cx);
  const m = { k, view, cx, tree: null };
  m.draw = () => (m.tree = view.render(cx));
  m.settle = async (done, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  assert.ok(await m.settle((x) => x.words().includes("Alpha")), `the notes are listed; drawn: ${JSON.stringify(m.words())}`);
  return m;
}

async function openNote(m, path) {
  m.k.press(m.node(`note-${path}`), {}, m.cx);
  assert.ok(await m.settle((x) => x.view.note === path && x.view.text !== ""), `${path} opens`);
}
const textView = (m) => m.k.walk(m.tree).find((n) => n.kind === "text-view") ?? null;

test("AC-B2-VLT-9 the open note is drawn by TextView.markdown (id vault-md-<note>) with the readerDoc Markdown, selectable, with a link handler", async () => {
  const { k } = await boot();
  const m = await mount(k);
  assert.equal(textView(m), null, "no note open: no TextView");
  await openNote(m, "Alpha.md");
  const tv = textView(m);
  assert.ok(tv, "a TextView is drawn");
  const { readerDoc } = await model();
  assert.equal(tv.arg.id, "vault-md-Alpha.md");
  assert.equal(tv.arg.markdown, readerDoc("Alpha.md", "text of Alpha [[Beta]]\n").markdown);
  assert.match(tv.arg.markdown, /\[Beta\]\(note:Beta\)/);
  assert.ok(k.has(tv, "selectable", true), "text is selectable (⌘C copies it)");
  assert.equal(k.callsOf(tv, "on_link_click").length, 1);
});

test("AC-B2-VLT-9 no per-word elements: a long note adds no div per word (the old reader drew one div for each word)", async () => {
  const words = Array.from({ length: 300 }, (_, i) => `quokka${i}`).join(" ");
  const { k } = await boot({ ...FILES, "Long.md": `${words}\n\n${words}\n` });
  const m = await mount(k);
  await openNote(m, "Long.md");
  assert.ok(m.words().every((w) => !/quokka/.test(w)), "no drawn text holds a word of the note: it lives in the TextView string");
  assert.match(textView(m).arg.markdown, /quokka299/);
  assert.ok(k.walk(m.tree).length < 400, `the tree stays small; nodes: ${k.walk(m.tree).length}`);
});

test("AC-B2-VLT-9 (R34) the reader frame gives the TextView a theme background (text ignores the frame color)", async () => {
  const { k } = await boot();
  const m = await mount(k);
  await openNote(m, "Alpha.md");
  const tv = textView(m);
  const path = (node, target, trail = []) => (node === target ? [...trail, node] : node.kids?.map?.((c) => (c && typeof c === "object" ? path(c, target, [...trail, node]) : null)).find(Boolean) ?? null);
  const chain = path(m.tree, tv);
  assert.ok(chain, "the TextView is reachable from the tree root");
  assert.ok(chain.some((n) => k.callsOf(n, "bg").some(([c]) => typeof c === "string" && c.startsWith("c:"))), "an ancestor paints a theme color under the text");
});

test("AC-B2-VLT-9 (R34) a note: link click opens the note: URL-encoded names decode, a #heading is dropped, an unknown name says so", async () => {
  const { k } = await boot();
  const m = await mount(k);
  await openNote(m, "Alpha.md");
  k.linkClick(textView(m), "note:Beta", m.cx);
  assert.ok(await m.settle((x) => x.view.note === "Beta.md"), "note:Beta opens Beta.md");
  k.linkClick(textView(m), "note:My%20Note", m.cx);
  assert.ok(await m.settle((x) => x.view.note === "My Note.md"), "note:My%20Note opens 'My Note.md' (decoded)");
  k.linkClick(textView(m), "note:Alpha#Goals", m.cx);
  assert.ok(await m.settle((x) => x.view.note === "Alpha.md"), "note:Alpha#Goals opens Alpha.md");
  k.linkClick(textView(m), "note:Nowhere", m.cx);
  m.draw();
  assert.equal(m.view.note, "Alpha.md", "an unknown note changes nothing");
  assert.ok(m.words().some((w) => w.includes("Nowhere")), `the reader says no note has that name; drawn: ${JSON.stringify(m.words())}`);
});

test("AC-B2-VLT-9 (R34) an http(s) link is left to Herdr's default open: no note opens and the module runs nothing", async () => {
  const { k } = await boot();
  const m = await mount(k);
  await openNote(m, "Alpha.md");
  const execs = k.counts.exec, spawns = k.counts.spawns, overlays = k.state.overlays.length;
  for (const url of ["https://example.com/x", "http://example.com"]) k.linkClick(textView(m), url, m.cx);
  await sleep(100);
  m.draw();
  assert.equal(m.view.note, "Alpha.md");
  assert.equal(k.counts.exec, execs, "no command");
  assert.equal(k.counts.spawns, spawns, "no task");
  assert.equal(k.state.overlays.length, overlays);
});

test("AC-B2-VLT-10 a note with frontmatter shows a Properties block above the body: key muted 11, value 13, no raw YAML", async () => {
  const { k } = await boot({ ...FILES, "Plan.md": "---\ntags: [a, b]\nstatus: draft\n---\nBody of the plan\n" });
  const m = await mount(k);
  assert.equal(m.node("vault-properties"), null, "no note open: no block");
  await openNote(m, "Plan.md");
  const block = m.node("vault-properties");
  assert.ok(block, "the Properties block is drawn");
  const order = k.walk(m.tree);
  assert.ok(order.indexOf(block) < order.indexOf(textView(m)), "above the body");
  const textNode = (value) => k.walk(block).find((n) => n.kids.includes(value));
  for (const [key, value] of [["tags", "a, b"], ["status", "draft"]]) {
    const keyNode = textNode(key), valueNode = textNode(value);
    assert.ok(keyNode && valueNode, `row ${key}: ${value}`);
    assert.ok(k.has(keyNode, "text_size", 11), "key size 11");
    assert.ok(k.has(keyNode, "text_color", "c:muted"), "key muted");
    assert.ok(k.has(valueNode, "text_size", 13), "value size 13");
  }
  assert.doesNotMatch(textView(m).arg.markdown, /tags|status|---/);
  assert.ok(m.words().every((w) => !w.includes("---")), "no raw YAML fence is drawn");
});

test("AC-B2-VLT-10 the Properties block is collapsible (its toggle hides and shows the rows); a note without frontmatter has no block", async () => {
  const { k } = await boot({ ...FILES, "Plan.md": "---\nstatus: draft\n---\nBody\n" });
  const m = await mount(k);
  await openNote(m, "Plan.md");
  assert.ok(m.words().includes("draft"));
  k.press(m.node("vault-props-toggle"), {}, m.cx);
  m.draw();
  assert.ok(!m.words().includes("draft") && !m.words().includes("status"), "the rows are hidden");
  assert.ok(m.node("vault-props-toggle"), "the toggle stays so it can open again");
  k.press(m.node("vault-props-toggle"), {}, m.cx);
  m.draw();
  assert.ok(m.words().includes("draft"), "open again");
  await openNote(m, "Alpha.md");
  assert.equal(m.node("vault-properties"), null, "no frontmatter, no block");
});

test("AC-B2-VLT-11 the Markdown is built once per text change: repeated renders and typing in another view do not parse again", async () => {
  const { k } = await boot();
  const m = await mount(k);
  const { readerMemo, readerDoc } = await model();
  let builds = 0;
  m.view.docs = readerMemo((note, text) => { builds++; return readerDoc(note, text); });
  await openNote(m, "Alpha.md");
  assert.equal(builds, 1, "built once when the note opened");
  for (let i = 0; i < 6; i++) m.draw();
  assert.equal(builds, 1, "six more renders");
  m.view.nameInput.set_value("typing");
  m.view.nameInput.fire("change", {}, m.cx);
  m.draw();
  assert.equal(builds, 1, "typing in the name box");
  m.view.text = "text of Alpha, changed\n";
  m.draw();
  m.draw();
  assert.equal(builds, 2, "one build for the new text");
});
