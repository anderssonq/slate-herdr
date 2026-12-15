// The folder chosen in the Vault module is searched too (1.0.1; it ends the limit OD-C-2). localStorage belongs to one mod, so Vault shares
// its own pick in shared("slate-herdr.vault"): when it is chosen, and at each start for a pick made before. Search asks in the order
// Vault does: the vault of Herdsidian, then that pick.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mountSearch, rgJson, searchKit } from "./support/search-kit.js";

const PICK = "slate-herdr.vault", HERDSIDIAN = "herdsidian.vault", OWN = "sh-vault.vault";
// The module takes pickFolder once, when it loads: this one stays in place and gives the answer of the test.
let answer = null, inCheck = false;

async function start({ own = null } = {}) {
  const k = await searchKit();
  const kept = new Map(own ? [[OWN, own]] : []);
  globalThis.localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); }, removeItem: (key) => { kept.delete(key); } };
  answer = null;
  inCheck = false;
  Object.assign(globalThis.__herdsidianStubs.herdr, { pickFolder: async () => answer, checking: () => inCheck });
  const { vaultRoot } = await import(new URL("../mods/sh-search/search-io.js", import.meta.url));
  const source = await import(new URL("../mods/sh-vault/vault-source.js", import.meta.url));
  return { k, kept, vaultRoot, source, shared: k.state.shared };
}

test("a vault chosen in the Vault module is the one Search reads", async () => {
  const m = await start();
  assert.equal(m.vaultRoot(), null);
  answer = "/notes/mine";
  assert.equal(await m.source.chooseVault(), "/notes/mine");
  assert.equal(m.kept.get(OWN), "/notes/mine", "still kept as the own pick");
  assert.equal(m.vaultRoot(), "/notes/mine");
  assert.equal(m.vaultRoot(), m.source.vaultPath(), "both modules show the same vault");
});

test("a cancelled picker changes nothing", async () => {
  const m = await start({ own: "/notes/old" });
  m.source.sharePick();
  answer = null;
  assert.equal(await m.source.chooseVault(), null);
  assert.equal(m.vaultRoot(), "/notes/old");
});

test("a pick made before this version is shared at the start of Vault; with no pick nothing is written", async () => {
  const old = await start({ own: "/notes/old" });
  assert.equal(old.vaultRoot(), null);
  old.source.sharePick();
  assert.equal(old.vaultRoot(), "/notes/old");
  const none = await start();
  none.source.sharePick();
  assert.equal(PICK in none.shared, false);
});

test("the vault of Herdsidian comes first, as in the Vault module", async () => {
  const m = await start({ own: "/notes/mine" });
  m.source.sharePick();
  m.shared[HERDSIDIAN] = "/notes/herdsidian";
  assert.equal(m.vaultRoot(), "/notes/herdsidian");
  assert.equal(m.source.vaultPath(), "/notes/herdsidian");
  m.shared[HERDSIDIAN] = "";
  assert.equal(m.vaultRoot(), "/notes/mine");
});

test("a damaged value of the shared pick is no vault", async () => {
  const m = await start();
  for (const bad of ["", 7, {}, null]) { m.shared[PICK] = bad; assert.equal(m.vaultRoot(), null, JSON.stringify(bad)); }
});

test("the Vault module shares an older pick when it starts", async () => {
  const m = await start({ own: "/notes/old" });
  const { default: Vault } = await import(new URL("../mods/sh-vault/main.js", import.meta.url));
  const cx = m.k.cx();
  cx.spawn = () => Promise.resolve();
  new Vault().init({}, cx);
  assert.equal(m.vaultRoot(), "/notes/old");
});

test("a check and the popup copy of a menu share nothing", async () => {
  const checked = await start({ own: "/notes/old" });
  const { default: Vault } = await import(new URL("../mods/sh-vault/main.js", import.meta.url));
  inCheck = true;
  new Vault().init({}, checked.k.cx());
  assert.equal(PICK in checked.shared, false, "herdr-app check");
  const popup = await start({ own: "/notes/old" });
  popup.k.state.props = { menu: { items: [] } };
  new Vault().init({}, popup.k.cx());
  assert.equal(PICK in popup.shared, false, "popup copy");
});

test("a vault chosen while a query is on screen is searched by itself, once", async () => {
  const { k, shared } = await start();
  const runs = [];
  k.host.install("rg", (args, o) => {
    if (args.includes("--version")) return { stdout: "ripgrep 15.2.0\n" };
    runs.push(o.cwd);
    return o.cwd === "/notes/mine" ? { stdout: rgJson([{ path: "idea.md", line: 1, text: "a needle", match: "needle" }]) } : { stdout: "", code: 1 };
  });
  shared["slate-herdr.search"] = { v: 1, case: false, word: false, regex: false, scopes: ["vault"] };
  const m = await mountSearch(k);
  m.type("needle");
  assert.ok(await m.settle((x) => x.words().some((w) => w.includes("No vault folder set"))), "no vault yet");
  shared[PICK] = "/notes/mine";
  assert.ok(await m.settle((x) => x.words().some((w) => w.includes("idea.md"))), "the hit of the new vault, with no key pressed");
  for (let i = 0; i < 5; i++) { m.draw(); await new Promise((r) => { setTimeout(r, 20); }); }
  assert.deepEqual(runs, ["/notes/mine"], "one run for one change");
});

test("the Vault scope turned on after the vault changed searches each place once", async () => {
  const { k, shared } = await start();
  const runs = [];
  k.host.install("rg", (args, o) => {
    if (args.includes("--version")) return { stdout: "ripgrep 15.2.0\n" };
    runs.push(o.cwd);
    return { stdout: rgJson([{ path: "idea.md", line: 1, text: "a needle", match: "needle" }]) };
  });
  shared[PICK] = "/notes/a";
  const m = await mountSearch(k);
  m.type("needle");
  assert.ok(await m.settle((x) => x.words().some((w) => w.includes("idea.md"))), "the files answer");
  shared[PICK] = "/notes/b";
  m.draw();
  runs.length = 0;
  m.click(m.node("scope-vault"));
  for (let i = 0; i < 10; i++) { m.draw(); await new Promise((r) => { setTimeout(r, 20); }); }
  assert.deepEqual(runs.toSorted(), ["/notes/b", "/work/proj"]);
});
