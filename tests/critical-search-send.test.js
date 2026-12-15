// AC-MOD-5 and AC-C-SRCH-36 [critical: data] for Search: Send to agent (the hit-menu row, or ⌘↵ on the selected hit) sends the SAME text: `path:line`
// for a Files or Vault hit, the full hash for a Commits hit. It copies the text, pastes it into the agent's terminal only after the focus reached it,
// and never sends Enter or a newline. ⌘↵ never also opens the hit. It is disabled (the row shows the reason, ⌘↵ does nothing) with no agent and in a
// remote space ("Works on this Mac only" for a Files or Commits hit, "Vault paths are local to this Mac" for a Vault hit, OD-C-4). With no hit
// selected, ⌘↵ does nothing.
// Contract fixed here for the code author:
//   search-model.js  sendPlan({ hit, root, agent, remote }) -> { ok: true, text, address, name, more: "" } | { ok: false, reason }
//                    hit = a Files, Vault or Commits hit; root = the Files folder or the vault folder; remote = the place is on another machine.
//                    Files / Vault: text = deliveryText([`${hit.path}:${hit.line}`], root, agent).text of lib/agent-send.js ("@/abs:line " for Claude Code,
//                    "/abs:line " otherwise, quoted when the path has a space, one trailing space, never \n or \r).
//                    Commits: text = the full hash, no "@", at most one trailing space (as sh-git). Reasons: hit null -> "Select a result"; no agent ->
//                    /agent/i (checked first); remote Files or Commits hit -> "Works on this Mac only"; remote Vault hit -> "Vault paths are local to this Mac";
//                    a path with a control character or a double quote, or a hash that is not 40 lowercase hex -> "Nothing to send".
//   search-io.js     sendToAgent(cx, guard, plan) -> boolean: false (nothing copied, nothing run) when !plan.ok; else lib/send.js sendText with { run, focused, notify }.
//   main.js          ⌘↵ is read once in the card on_key_down (keystroke "cmd-enter"); the Find field's submit does not send. The menu row "send" posts the
//                    ADR-0010 request (mod "sh-search", op "send"); the main copy reads it with pendingMenu and runs sendPlan from cx.spawn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, mountSearch, rgJson, commitsOut, hashOf, hit, commitHit, agentOf, place, searchSources } from "./support/search-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const model = () => load("mods/sh-search/search-model.js");
const claude = { address: "t1", program: { key: "claude", name: "claude" } };
const codex = { address: "t1", program: { key: "codex", name: "codex" } };
const names = (k) => k.state.runs.map(([n]) => n);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const ROOT = "/work/proj", VAULT = "/vaults/main";
const HASH = hashOf(0xa41c9e2);

// ---- what is sent ----

test("AC-C-SRCH-36 Files hit: the absolute path and the line, '@' for Claude Code, plain for another agent, one line, one trailing space", async () => {
  const { sendPlan } = await model();
  const h = hit("files", "src/a.js", 12);
  const c = sendPlan({ hit: h, root: ROOT, agent: claude, remote: false });
  assert.equal(c.ok, true);
  assert.equal(c.text, "@/work/proj/src/a.js:12 ");
  assert.deepEqual([c.address, c.name, c.more], ["t1", "claude", ""]);
  const o = sendPlan({ hit: h, root: ROOT, agent: codex, remote: false });
  assert.equal(o.text, "/work/proj/src/a.js:12 ");
  assert.equal(o.name, "codex");
});

test("AC-C-SRCH-36 Files hit: a path with a space is quoted and still ends in :line outside the quote's path part, one trailing space", async () => {
  const { sendPlan } = await model();
  const h = hit("files", "my docs/read me.md", 3);
  assert.equal(sendPlan({ hit: h, root: ROOT, agent: codex, remote: false }).text, '"/work/proj/my docs/read me.md:3" ');
  assert.equal(sendPlan({ hit: h, root: ROOT, agent: claude, remote: false }).text, '@"/work/proj/my docs/read me.md:3" ');
});

test("AC-C-SRCH-36 Vault hit: the path below the vault folder and the line, by the same rule", async () => {
  const { sendPlan } = await model();
  const h = hit("vault", "Projects/Plan.md", 5);
  assert.equal(sendPlan({ hit: h, root: VAULT, agent: claude, remote: false }).text, "@/vaults/main/Projects/Plan.md:5 ");
  assert.equal(sendPlan({ hit: h, root: VAULT, agent: codex, remote: false }).text, "/vaults/main/Projects/Plan.md:5 ");
});

test("AC-C-SRCH-36 Commits hit: the full hash alone: no '@' for any agent, no path, no newline", async () => {
  const { sendPlan } = await model();
  for (const agent of [claude, codex]) {
    const p = sendPlan({ hit: commitHit(0xa41c9e2), root: ROOT, agent, remote: false });
    assert.equal(p.ok, true);
    assert.equal(p.text.trim(), HASH);
    assert.match(p.text, /^[0-9a-f]{40} ?$/);
    assert.doesNotMatch(p.text, /[\r\n@]/);
    assert.deepEqual([p.address, p.name], ["t1", agent.program.name]);
  }
});

test("AC-C-SRCH-36 AC-MOD-5 no text ever holds a newline, a carriage return, a quote or a control character: such a path or hash is 'Nothing to send'", async () => {
  const { sendPlan } = await model();
  for (const path of ["a\nb.txt", "a\rb.txt", "a\u0000b", "a\u001bb", 'q"uote.txt', "tab\there.txt", "bell\u0007.txt"]) {
    for (const scope of ["files", "vault"]) {
      const p = sendPlan({ hit: hit(scope, path, 1), root: ROOT, agent: codex, remote: false });
      assert.equal(p.ok, false, JSON.stringify(path));
      assert.equal(p.reason, "Nothing to send");
      assert.equal(p.text, undefined);
    }
  }
  for (const bad of [`${HASH}\n`, `${HASH}\r`, `${"a".repeat(39)}\u0000`, "abc def", "xyz", "", "-p", HASH.toUpperCase(), `${HASH}/bin/rm`, hashOf(1).slice(1)]) {
    const p = sendPlan({ hit: { ...commitHit(1), hash: bad }, root: ROOT, agent: codex, remote: false });
    assert.equal(p.ok, false, JSON.stringify(bad));
    assert.equal(p.reason, "Nothing to send");
    assert.equal(p.text, undefined);
  }
});

test("AC-C-SRCH-36 disabled with the reason in words: no hit, no agent, a remote space (Files and Commits: this Mac only; Vault: local to this Mac)", async () => {
  const { sendPlan } = await model();
  const none = sendPlan({ hit: null, root: ROOT, agent: claude, remote: false });
  assert.deepEqual([none.ok, none.reason, none.text], [false, "Select a result", undefined]);
  for (const h of [hit("files", "a.js", 1), hit("vault", "n.md", 1), commitHit(1)]) {
    const p = sendPlan({ hit: h, root: ROOT, agent: null, remote: false });
    assert.equal(p.ok, false);
    assert.match(p.reason, /agent/i);
    assert.equal(p.text, undefined);
  }
  for (const h of [hit("files", "a.js", 1), commitHit(1)]) {
    const p = sendPlan({ hit: h, root: ROOT, agent: claude, remote: true });
    assert.deepEqual([p.ok, p.reason, p.text], [false, "Works on this Mac only", undefined]);
  }
  const vault = sendPlan({ hit: hit("vault", "n.md", 1), root: VAULT, agent: claude, remote: true });
  assert.deepEqual([vault.ok, vault.reason], [false, "Vault paths are local to this Mac"]);
  assert.equal(sendPlan({ hit: hit("vault", "n.md", 1), root: VAULT, agent: claude, remote: false }).ok, true, "a Vault hit is fine on this Mac");
});

// ---- the order: copy, focus, wait, check, paste ----

async function sender(focusTo) {
  const k = await searchKit();
  k.focus.current = focusTo ? { terminal: focusTo } : null;
  const io = await load("mods/sh-search/search-io.js");
  return { k, io, cx: k.cx() };
}

test("AC-MOD-5 Search Send: copied first, then focus, then paste only because the focus reached the agent; the toast says to press Enter", async () => {
  const { k, io, cx } = await sender("t1");
  const { sendPlan } = await model();
  const plan = sendPlan({ hit: hit("files", "src/a.js", 12), root: ROOT, agent: claude, remote: false });
  assert.equal(io.sendToAgent(cx, { sending: false }, plan), true);
  assert.deepEqual(cx.clipboard, ["@/work/proj/src/a.js:12 "], "copied at once");
  await wait(400);
  assert.deepEqual(k.state.runs[0], ["pane.focus", { terminal: "t1" }]);
  assert.deepEqual(names(k), ["pane.focus", "terminal.paste"]);
  assert.deepEqual(k.state.toasts, [{ title: "Pasted into claude. Review and press Enter.", level: "success" }]);
});

test("AC-MOD-5 Search Send: no paste when the focus went to another terminal or nowhere; the text stays copied", async () => {
  for (const to of ["t9", null]) {
    const { k, io, cx } = await sender(to);
    const { sendPlan } = await model();
    const plan = sendPlan({ hit: commitHit(0xa41c9e2), root: ROOT, agent: codex, remote: false });
    io.sendToAgent(cx, { sending: false }, plan);
    await wait(400);
    assert.equal(names(k).includes("terminal.paste"), false, String(to));
    assert.deepEqual(cx.clipboard, [plan.text]);
    assert.deepEqual(k.state.toasts, [{ title: "Copied. Press ⌘V in the agent.", level: "info" }]);
  }
});

test("AC-MOD-5 Search Send: only pane.focus and terminal.paste run; no key, no Enter, no newline in anything the host got", async () => {
  const { k, io, cx } = await sender("t1");
  const { sendPlan } = await model();
  io.sendToAgent(cx, { sending: false }, sendPlan({ hit: hit("vault", "Projects/Plan.md", 5), root: VAULT, agent: claude, remote: false }));
  await wait(400);
  assert.deepEqual(names(k), ["pane.focus", "terminal.paste"]);
  const seen = JSON.stringify([k.state.runs, cx.clipboard]).toLowerCase();
  assert.doesNotMatch(seen, /send_key|terminal\.send|enter|\\n|\\r/);
  assert.ok(cx.clipboard.every((c) => !/[\r\n]/.test(c)));
});

test("AC-MOD-5 Search Send: a plan that is not ok copies nothing and runs nothing; a second press while one send runs does nothing", async () => {
  const { k, io, cx } = await sender("t1");
  const { sendPlan } = await model();
  assert.equal(io.sendToAgent(cx, { sending: false }, sendPlan({ hit: hit("files", "a.js", 1), root: ROOT, agent: null, remote: false })), false);
  assert.equal(io.sendToAgent(cx, { sending: false }, sendPlan({ hit: null, root: ROOT, agent: claude, remote: false })), false);
  await wait(100);
  assert.deepEqual(cx.clipboard, []);
  assert.deepEqual(k.state.runs, []);
  const plan = sendPlan({ hit: hit("files", "a.js", 1), root: ROOT, agent: codex, remote: false });
  const guard = { sending: false };
  assert.equal(io.sendToAgent(cx, guard, plan), true);
  assert.equal(io.sendToAgent(cx, guard, plan), false);
  await wait(400);
  assert.equal(names(k).filter((n) => n === "pane.focus").length, 1);
  assert.equal(cx.clipboard.length, 1);
});

// ---- the card: ⌘↵ and the menu row send the same text ----

const FILE_HIT = { path: "src/a.js", line: 3, text: "let foo = 1", match: "foo" };

// A mounted card with one Files hit (`scope` files), one Vault hit or one Commits hit, an agent at t1 and the focus in the Find field.
async function card({ scope = "files", remote = false, agent = true, prefs, two = false } = {}) {
  const k = await searchKit();
  place(k, { on: remote ? "devbox" : null });
  if (agent) k.room.agents = [agentOf("claude", "t1")];
  k.state.shared["herdsidian.vault"] = VAULT;
  k.state.shared["slate-herdr.search"] = prefs ?? { v: 1, case: false, word: false, regex: false, scopes: [scope] };
  k.host.install("rg", (args) => (args[0] === "--version" ? { stdout: "ripgrep 15.2.0\n" } : { stdout: rgJson([scope === "vault" ? { ...FILE_HIT, path: "Projects/Plan.md", line: 5 } : FILE_HIT, ...(two ? [{ path: "src/b.js", line: 7, text: "foo again", match: "foo" }] : [])]) }));
  k.host.install("git", (args) => (args.includes("log") ? { stdout: commitsOut([{ hash: HASH, subject: "Fix foo" }]) } : { code: 1 }));
  const m = await mountSearch(k);
  const { hitKey } = await model();
  const expected = scope === "commits" ? commitHit(0xa41c9e2, "Fix foo") : scope === "vault" ? hit("vault", "Projects/Plan.md", 5) : hit("files", "src/a.js", 3);
  m.row = `hit-${hitKey(expected)}`;
  m.second = `hit-${hitKey(hit("files", "src/b.js", 7))}`;
  m.kb = k.kb;
  m.type("foo");
  assert.ok(await m.settle((x) => x.node(m.row) && (!two || x.node(m.second))), `the hit is drawn; drawn: ${JSON.stringify(m.words())}; ids: ${JSON.stringify(k.walk(m.tree).map((n) => n.nodeId).filter(Boolean))}`);
  return m;
}

// Right-clicks the hit row and presses `id` in the popup the way Herdr would draw it. -> the popup's rows.
async function menuPress(m, id, rowId = m.row) {
  const { MenuPopup } = await load("lib/menu-view.js");
  const { k } = m;
  const before = k.state.overlays.length;
  const { cx } = m;
  const { during } = await load("tests/support/live-cx.js");
  during(cx, (c) => k.rightClick(m.node(rowId), { position: { x: 40, y: 60 } }, c));
  assert.equal(k.state.overlays.length, before + 1, "a popup opened");
  const overlay = k.state.overlays.at(-1);
  const menu = overlay.spec.props.menu;
  assert.equal(menu.mod, "sh-search");
  const tree = MenuPopup.render(k.t, false, { overlay: overlay.id, menu }, cx);
  const row = k.walk(tree).find((n) => n.nodeId === `menu-${id}`);
  assert.ok(row, `the popup has the row ${id}`);
  k.press(row, {}, cx);
  return menu;
}

const settleSend = async (m) => { m.draw(); await wait(400); m.draw(); await wait(50); };

test("AC-C-SRCH-36 ⌘↵ on the selected hit and the menu row Send paste the same text, each once: only pane.focus and terminal.paste, nothing opened", async () => {
  for (const [scope, text] of [["files", "@/work/proj/src/a.js:3 "], ["vault", "@/vaults/main/Projects/Plan.md:5 "], ["commits", HASH]]) {
    const m = await card({ scope });
    const { k } = m;
    m.key("cmd-enter");
    await settleSend(m);
    assert.deepEqual(names(k), [], `${scope}: with no hit selected ⌘↵ does nothing`);
    assert.deepEqual(m.cx.clipboard, []);
    m.key("down");
    m.draw();
    const seen = m.key("cmd-enter");
    assert.deepEqual(seen, ["card", "submit"], "the key reaches the card first; the field's submit must not send again");
    await settleSend(m);
    assert.deepEqual(names(k), ["pane.focus", "terminal.paste"], `${scope}: ⌘↵ pasted once`);
    assert.equal(m.cx.clipboard.at(-1).trim(), text.trim(), `${scope}: the key sent ${text.trim()}`);
    const viaKey = m.cx.clipboard.at(-1);
    k.state.runs = [];
    const menu = await menuPress(m, "send");
    assert.ok(!menu.items.find((i) => i.id === "send").disabled, "the Send row is enabled");
    await settleSend(m);
    assert.deepEqual(names(k), ["pane.focus", "terminal.paste"], `${scope}: the row pasted once`);
    assert.equal(m.cx.clipboard.at(-1), viaKey, `${scope}: the row and the key send the same text`);
    assert.equal(k.state.shared["slate-herdr.open"], undefined, "sending opens nothing");
    assert.doesNotMatch(JSON.stringify([k.state.runs, m.cx.clipboard]).toLowerCase(), /send_key|terminal\.send|\\n|\\r/);
  }
});

test("AC-C-SRCH-36 the Send row sends the RIGHT-CLICKED hit, not the selected one: select the first with ↓, open the menu on the second", async () => {
  const m = await card({ scope: "files", two: true });
  const { k } = m;
  m.key("down");
  m.draw();
  await menuPress(m, "send", m.second);
  await settleSend(m);
  assert.deepEqual(names(k), ["pane.focus", "terminal.paste"]);
  assert.equal(m.cx.clipboard.at(-1), "@/work/proj/src/b.js:7 ", "the second hit, not the selected first one");
});

test("AC-C-SRCH-36 with no agent the Send row is disabled with the reason and a press posts nothing; ⌘↵ pastes nothing and copies nothing", async () => {
  const m = await card({ scope: "files", agent: false });
  const { k } = m;
  m.key("down");
  m.draw();
  m.key("cmd-enter");
  await settleSend(m);
  assert.deepEqual(names(k), []);
  assert.deepEqual(m.cx.clipboard, []);
  const menu = await menuPress(m, "send");
  const send = menu.items.find((i) => i.id === "send");
  assert.match(send.disabled, /agent/i);
  assert.equal(k.state.shared["slate-herdr.menu"], undefined, "a disabled row posts no request");
  await settleSend(m);
  assert.deepEqual(names(k), []);
});

test("AC-C-SRCH-36 in a remote space a Vault hit is not sent: the row says 'Vault paths are local to this Mac' and ⌘↵ does nothing", async () => {
  const m = await card({ scope: "vault", remote: true });
  const { k } = m;
  m.key("down");
  m.draw();
  m.key("cmd-enter");
  await settleSend(m);
  assert.deepEqual(names(k), []);
  assert.deepEqual(m.cx.clipboard, []);
  const menu = await menuPress(m, "send");
  assert.equal(menu.items.find((i) => i.id === "send").disabled, "Vault paths are local to this Mac");
  assert.equal(k.state.shared["slate-herdr.menu"], undefined);
});

// ---- the source: no other way to send ----

test("AC-MOD-5 mods/sh-search holds no key send, no Enter, no task and no newline appended to a send", () => {
  const files = searchSources();
  assert.ok(files.some(([n]) => n === "search-io.js") && files.some(([n]) => n === "search-model.js"), "the module files exist");
  for (const [file, n, line] of files) {
    assert.doesNotMatch(line, /send_key|terminal\.send\b|\bhc send\b|\bsend\s*:|\btask\s*:|terminal\.keys|["'`]enter["'`]/i, `${file}:${n}: ${line.trim()}`);
  }
});
