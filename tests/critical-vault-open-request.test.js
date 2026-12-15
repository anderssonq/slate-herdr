// AC-C-SRCH-12 [critical: data] and the Vault part of AC-C-SRCH-29: Vault reads a Search open request { id, at, module: "vault", path, line }
// from shared("slate-herdr.open") and opens the note through its existing `open()` (ADR-0012, Q-C-2 = yes).
// Contract for the code author:
//   vault-model.js   openRequest(request, { handled, now, vault }) -> { id, path } | { id, outside: true } | null
//                      path: relative to the vault, no ".." part (the form `open()` takes, e.g. "sub/Gamma.md").
//                      null: not an object, no id, module is not "vault", already handled, not fresh (5 s), no string path.
//                      { id, outside: true }: a fresh, not handled vault request whose path is not below the vault, or has a ".." part.
//   main.js          readRequest(cx) called from render (where followVault runs): waits while the vault is not ready (the request stays
//                      unhandled while it is fresh), then marks it handled and calls this.open(path, cx). Outside: marked handled, says
//                      "That note is not in the vault shown" (drawn notice or toast) and opens nothing. The popup copy never reads it.
//   The line is not used (the reader has no line API).
// Live part: the real Vault mod on a real temp vault; every call through `during` (R26).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const OPEN = "slate-herdr.open";
const KEY = "slate-herdr.sections.vault";
// R90 / R90a: the Note starts collapsed with no record. The test that collapses it by its header seeds an open record first.
const VAULT_OPEN = { v: 1, sizes: {}, collapsed: [], hidden: ["graph"], max: null, before: null, epoch: 0 }; // Graph is hidden by default
const WORDS = "That note is not in the vault shown";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };

// ---- the pure reader ----
const NOW = 1_800_000_000_000;
const VAULT = "/data/me/vault";
const req = (over = {}) => ({ id: "r1", at: NOW - 100, module: "vault", path: `${VAULT}/sub/Gamma.md`, line: 4, ...over });
const read = async (request, over = {}) => (await load("mods/sh-vault/vault-model.js")).openRequest(request, { handled: null, now: NOW, vault: VAULT, ...over });

test("AC-C-SRCH-29 openRequest: a fresh vault request below the vault gives the id and the path relative to the vault", async () => {
  assert.deepEqual(await read(req()), { id: "r1", path: "sub/Gamma.md" });
  assert.deepEqual(await read(req({ path: `${VAULT}/Alpha.md` })), { id: "r1", path: "Alpha.md" });
});

test("AC-C-SRCH-29 openRequest: a stale request (5 s or older), one from the future and a handled one give null", async () => {
  assert.equal(await read(req({ at: NOW - 5000 })), null);
  assert.equal(await read(req({ at: NOW - 60_000 })), null);
  assert.equal(await read(req({ at: NOW + 1 })), null);
  assert.equal(await read(req(), { handled: "r1" }), null);
  assert.deepEqual(await read(req({ at: NOW - 4999 })), { id: "r1", path: "sub/Gamma.md" });
});

test("AC-C-SRCH-29 openRequest: a request for another module, or one that is not an object, with no id or no string path gives null", async () => {
  assert.equal(await read(req({ module: "files" })), null);
  assert.equal(await read(req({ module: "git" })), null);
  assert.equal(await read(req({ id: undefined })), null);
  assert.equal(await read(req({ path: 12 })), null);
  assert.equal(await read(req({ path: undefined })), null);
  for (const bad of [null, undefined, "x", 3, [], true]) assert.equal(await read(bad), null);
});

test("AC-C-SRCH-29 openRequest: a path outside the vault, a path with a .. part and a folder whose name only starts like the vault are outside", async () => {
  for (const path of ["/data/me/elsewhere/x.md", `${VAULT}/../secret.md`, `${VAULT}/sub/../../x.md`, `${VAULT}/sub/../Alpha.md`, `${VAULT}-evil/a.md`, "/etc/passwd"]) {
    assert.deepEqual(await read(req({ path })), { id: "r1", outside: true }, path);
  }
});

test("AC-C-SRCH-29 openRequest: the vault folder itself and an empty path are never opened (outside or null)", async () => {
  for (const path of [VAULT, `${VAULT}/`, ""]) {
    const r = await read(req({ path }));
    assert.ok(r === null || r.outside === true, `${JSON.stringify(path)} gave ${JSON.stringify(r)}`);
  }
});

test("AC-C-SRCH-29 openRequest: an outside request that is stale, handled or for another module is null (it says nothing)", async () => {
  const outside = "/data/me/elsewhere/x.md";
  assert.equal(await read(req({ path: outside, at: NOW - 9000 })), null);
  assert.equal(await read(req({ path: outside }), { handled: "r1" }), null);
  assert.equal(await read(req({ path: outside, module: "files" })), null);
});

// ---- the live Vault ----
async function boot({ early = null } = {}) {
  errors.length = 0;
  const { b2kit } = await load("tests/support/b2-kit.js");
  const { during } = await load("tests/support/live-cx.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vlopen-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [rel, text] of Object.entries(FILES)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  for (const out of [join(base, "proj", "x.md"), join(base, "x.md"), `${vault}-evil/a.md`, join(base, "secret.md")]) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, "OUTSIDE TEXT"); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => host.exec(cmd, args, opts);
  k.state.readTextFile = async (p) => { k.counts.reads.push(p); return host.readTextFile(p); };
  k.state.writeTextFile = async (p, text, expected) => { k.counts.writes.push([p, text, expected]); return host.writeTextFile(p, text, expected); };
  k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  cx.spawn = (task) => { k.counts.spawns++; return Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); }); };
  const m = { k, view, cx, during, vault, base, tree: null };
  m.request = (rel, over = {}) => {
    const request = { id: `v${Math.random().toString(36).slice(2, 8)}`, at: Date.now(), module: "vault", path: join(vault, rel), line: 2, ...over };
    k.state.shared[OPEN] = request;
    return request;
  };
  if (early) m.request(early);
  during(cx, (c) => view.init({}, c));
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  m.record = () => k.state.shared[KEY];
  m.settle = async (done, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  m.press = (id, event = {}) => {
    const node = m.node(id);
    assert.ok(node && k.handlerOf(node), `a pressable "${id}" is drawn`);
    during(k.cx(), (c) => k.handlerOf(node)(event, c));
    m.draw();
  };
  m.textView = () => k.walk(m.tree).find((n) => n.kind === "text-view") ?? null;
  m.shows = (path) => m.textView()?.arg.id === `vault-md-${path}`;
  m.drawn = () => m.words().filter((w) => w.includes(WORDS)).length;
  m.said = () => m.drawn() > 0 || k.state.toasts.some((t) => String(t.title).includes(WORDS));
  m.saidCount = () => m.drawn() + k.state.toasts.filter((t) => String(t.title).includes(WORDS)).length;
  m.outsideReads = () => k.counts.reads.filter((p) => p.includes("..") || !p.startsWith(`${vault}/`));
  m.quiet = async (turns = 4) => { for (let i = 0; i < turns; i++) { await sleep(40); m.draw(); } };
  if (!early) assert.ok(await m.settle((x) => x.words().includes("Alpha")), "the notes are listed");
  return m;
}
const noStale = (m) => {
  const all = [...errors.map((e) => String(e?.message ?? e)), ...m.words()];
  assert.deepEqual(all.filter((s) => /stale context/i.test(s)), [], "no stale-context error");
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no unhandled rejection");
};
// Opens Alpha, starts editing and types: the note is dirty.
async function dirtyAlpha(m) {
  m.press("note-Alpha.md");
  assert.ok(await m.settle((x) => x.view.note === "Alpha.md" && x.view.text !== ""));
  m.press("vault-edit");
  m.during(m.cx, (c) => m.view.editor.type("unsaved edit", c));
  m.draw();
  assert.equal(m.view.dirty, true);
}

test("AC-C-SRCH-27 a request opens that note: it shows, and a collapsed Note section opens first (R55)", async () => {
  const m = await boot();
  m.k.state.shared[KEY] = VAULT_OPEN;
  m.press("note");
  assert.ok(m.record().collapsed.includes("note"));
  m.request("sub/Gamma.md");
  assert.ok(await m.settle((x) => x.shows("sub/Gamma.md")), `shown note: ${m.view.note}`);
  assert.deepEqual(m.record().collapsed, []);
  assert.equal(m.view.text, "text of Gamma\n", "from its top: the whole text, no line jump");
  noStale(m);
});

test("AC-C-SRCH-27 a request written before the first render waits for the vault to be ready, then opens (5 s window)", async () => {
  const m = await boot({ early: "Beta.md" });
  assert.ok(await m.settle((x) => x.shows("Beta.md")), `shown note: ${m.view.note}`);
  noStale(m);
});

test("AC-C-SRCH-29 a request is applied once: after the person opens another note a later render does not open it again", async () => {
  const m = await boot();
  m.request("Beta.md");
  assert.ok(await m.settle((x) => x.shows("Beta.md")));
  m.press("note-Alpha.md");
  assert.ok(await m.settle((x) => x.shows("Alpha.md")));
  await m.quiet(6);
  assert.ok(m.shows("Alpha.md"), "Alpha stays");
  noStale(m);
});

test("AC-C-SRCH-29 a newer request replaces the older: only the newer note opens", async () => {
  const m = await boot();
  m.request("Alpha.md");
  m.request("Beta.md");
  assert.ok(await m.settle((x) => x.shows("Beta.md")));
  await m.quiet(4);
  assert.ok(m.shows("Beta.md"));
  noStale(m);
});

test("AC-C-SRCH-29 a stale request, and one for another module, open nothing and say nothing", async () => {
  const m = await boot();
  m.request("Beta.md", { at: Date.now() - 9000 });
  await m.quiet(5);
  assert.equal(m.view.note, null, "stale: nothing opened");
  m.request("Beta.md", { module: "files" });
  await m.quiet(5);
  assert.equal(m.view.note, null, "foreign module: nothing opened");
  m.request("Beta.md", { module: "git", commit: "a".repeat(40) });
  await m.quiet(3);
  assert.equal(m.view.note, null);
  assert.ok(!m.said(), "no notice for requests that are not for Vault");
  noStale(m);
});

for (const [name, path] of [["outside the vault", (m) => join(m.base, "proj", "x.md")], ["with a .. part", (m) => `${m.vault}/sub/../../x.md`], ["a folder that only starts like the vault", (m) => `${m.vault}-evil/a.md`], ["a .. part that stays inside (R65)", (m) => `${m.vault}/sub/../Alpha.md`]]) {
  test(`AC-C-SRCH-29 a request ${name} opens nothing, reads nothing and says "${WORDS}"`, async () => {
    const m = await boot();
    m.request("x", { path: path(m) });
    await m.quiet(5);
    assert.equal(m.view.note, null);
    assert.ok(m.said(), `the words: ${JSON.stringify(m.words())}`);
    assert.deepEqual(m.outsideReads(), [], "no read of a path outside the vault");
    assert.ok(!m.words().some((w) => w.includes("OUTSIDE TEXT")), "the outside text is not shown");
    assert.deepEqual(m.k.counts.writes, []);
    noStale(m);
  });
}

for (const [name, path] of [["the vault folder itself", (m) => m.vault], ["an empty path", () => ""]]) {
  test(`AC-C-SRCH-29 a request for ${name} opens no note and reads nothing outside the vault`, async () => {
    const m = await boot();
    m.request("x", { path: path(m) });
    await m.quiet(5);
    assert.equal(m.view.note, null);
    assert.deepEqual(m.outsideReads(), []);
    assert.deepEqual(m.k.counts.writes, []);
    noStale(m);
  });
}

test("AC-C-SRCH-29 R67 the outside request is handled once: the words are said once however often it renders, and the notice clears when a note opens", async () => {
  const m = await boot();
  m.request("x", { path: join(m.base, "proj", "x.md") });
  await m.quiet(6);
  assert.equal(m.saidCount(), 1, "said once, not once per render");
  m.press("note-Alpha.md");
  assert.ok(await m.settle((x) => x.shows("Alpha.md")));
  await m.quiet(4);
  assert.ok(m.shows("Alpha.md"));
  assert.equal(m.drawn(), 0, "a drawn notice is gone once a note opens");
  assert.equal(m.saidCount(), m.k.state.toasts.filter((t) => String(t.title).includes(WORDS)).length, "and nothing new was said");
  assert.ok(m.k.state.toasts.filter((t) => String(t.title).includes(WORDS)).length <= 1);
  noStale(m);
});

test("AC-C-SRCH-29 a request for A, then a fresh request for B once A shows: B opens (a reader that latched on the first request fails)", async () => {
  const m = await boot();
  m.request("Alpha.md");
  assert.ok(await m.settle((x) => x.shows("Alpha.md")), "A shows");
  m.request("Beta.md");
  assert.ok(await m.settle((x) => x.shows("Beta.md")), "B shows");
  noStale(m);
});

test("AC-C-SRCH-12 unsaved edits: the ask card (Save, Discard, Cancel) shows first at card level; the note and the edit stay; zero writes", async () => {
  const m = await boot();
  await dirtyAlpha(m);
  m.press("note");
  assert.ok(m.record().collapsed.includes("note"), "the Note section is collapsed while the note is dirty");
  const before = JSON.stringify(m.record());
  m.request("Beta.md");
  await m.quiet(4);
  assert.ok(m.words().includes("Unsaved changes."), `words: ${JSON.stringify(m.words())}`);
  for (const id of ["vault-ask-save", "vault-ask-discard", "vault-ask-cancel"]) assert.ok(m.node(id), id);
  assert.equal(m.view.note, "Alpha.md", "the old note stays");
  assert.equal(m.view.text, "unsaved edit", "and its edit");
  assert.deepEqual(m.k.counts.writes, [], "nothing written without a press");
  assert.equal(readFileSync(join(m.vault, "Alpha.md"), "utf8"), FILES["Alpha.md"], "the file on disk is untouched");
  assert.equal(JSON.stringify(m.record()), before, "the Note section state is not changed before the answer");
  noStale(m);
});

test("AC-C-SRCH-12 Cancel keeps the old note and its edits, writes nothing, and the request does not come back", async () => {
  const m = await boot();
  await dirtyAlpha(m);
  m.request("Beta.md");
  await m.quiet(3);
  m.press("vault-ask-cancel");
  await m.quiet(6);
  assert.equal(m.view.note, "Alpha.md");
  assert.equal(m.view.text, "unsaved edit");
  assert.ok(!m.words().includes("Unsaved changes.") || !m.node("vault-ask"), "the ask card is gone and does not return");
  assert.equal(m.node("vault-ask"), null);
  assert.deepEqual(m.k.counts.writes, []);
  noStale(m);
});

test("AC-C-SRCH-12 Discard opens the requested note and writes nothing; the Note section opens (R55)", async () => {
  const m = await boot();
  await dirtyAlpha(m);
  m.press("note");
  assert.ok(m.record().collapsed.includes("note"), "the Note section is collapsed while the note is dirty");
  m.request("Beta.md");
  await m.quiet(3);
  m.press("vault-ask-discard");
  assert.ok(await m.settle((x) => x.shows("Beta.md")));
  assert.deepEqual(m.record().collapsed, []);
  assert.deepEqual(m.k.counts.writes, []);
  assert.equal(readFileSync(join(m.vault, "Alpha.md"), "utf8"), FILES["Alpha.md"]);
  noStale(m);
});

test("AC-C-SRCH-12 Save writes the edited note (compare-and-swap on the text it opened) and only then opens the requested note", async () => {
  const m = await boot();
  await dirtyAlpha(m);
  m.request("Beta.md");
  await m.quiet(3);
  assert.deepEqual(m.k.counts.writes, [], "no write before the press");
  m.press("vault-ask-save");
  assert.ok(await m.settle((x) => x.shows("Beta.md")), `note: ${m.view.note}`);
  assert.deepEqual(m.k.counts.writes, [[join(m.vault, "Alpha.md"), "unsaved edit", FILES["Alpha.md"]]]);
  assert.equal(readFileSync(join(m.vault, "Alpha.md"), "utf8"), "unsaved edit");
  noStale(m);
});

test("AC-C-SRCH-12 a Save that is refused (the note changed outside) opens nothing: the old note and the outside text stay", async () => {
  const m = await boot();
  await dirtyAlpha(m);
  m.request("Beta.md");
  await m.quiet(3);
  writeFileSync(join(m.vault, "Alpha.md"), "changed by another program");
  m.press("vault-ask-save");
  await m.quiet(8);
  assert.equal(m.view.note, "Alpha.md", "Beta did not open");
  assert.ok(!m.shows("Beta.md"));
  assert.equal(readFileSync(join(m.vault, "Alpha.md"), "utf8"), "changed by another program", "the outside text was not overwritten");
  noStale(m);
});

test("AC-C-SRCH-29 the popup copy of the mod reads no request: nothing opens or is marked handled there, and the main copy still takes it", async () => {
  const m = await boot();
  const { default: Vault } = await load("mods/sh-vault/main.js");
  m.k.state.props = { menu: { mod: "sh-vault", items: [], target: null, texts: {} }, overlay: "overlay-1" };
  const popup = new Vault();
  const pcx = m.k.cx();
  m.during(pcx, (c) => popup.init({}, c));
  assert.ok(await m.settle((x) => x.view.index), "the main copy finished its own reads (the index is built)");
  await sleep(100);
  const reads = m.k.counts.reads.length;
  m.request("Beta.md");
  for (let i = 0; i < 3; i++) { m.during(pcx, (c) => popup.render(c)); await sleep(30); }
  assert.equal(popup.note ?? null, null, "the popup opened nothing");
  assert.equal(m.k.counts.reads.length, reads, "the popup read no note");
  m.k.state.props = {};
  assert.ok(await m.settle((x) => x.shows("Beta.md")), "the request was still there for the main copy");
  noStale(m);
});
