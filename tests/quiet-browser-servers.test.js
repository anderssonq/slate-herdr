// The start page of the Browser looks for local servers (two `lsof`) when it appears and then every 30 s, not at every poll of 5 s.
// The browser itself is still asked at every poll. The host is a stand-in that counts the calls of browser.sh.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { state, walk, fakeCx } from "./support/mod-stubs.js";
import { during } from "./support/live-cx.js";

// No page is asked anything here: the DevTools socket never opens.
registerHooks({
  resolve: (name, context, next) => (name === "websocket" ? { url: "fake-ws:", shortCircuit: true } : next(name, context)),
  load: (url, context, next) => (url === "fake-ws:" ? { format: "module", shortCircuit: true, source: "export const WebSocket = {};" } : next(url, context)),
});
const herdr = globalThis.__herdsidianStubs.herdr;
let clock, visible, calls, lines, open, cwd, fails;
const realNow = Date.now;
Date.now = () => realNow() + clock;

// Before the import: a mod takes its functions once.
Object.assign(herdr, {
  appHome: () => "/app", home: () => "/home-x", checking: () => false, window: () => ({ visible }), focused: () => ({ cwd }),
  hc: async () => ({ code: 1, stdout: "", stderr: "" }),
});
const { default: Browser } = await import("../mods/sh-browser/main.js");

beforeEach(() => {
  clock = 0; visible = true; calls = []; lines = "9\t4173\tnode\t/w/one\n"; open = false; cwd = "/w/one"; fails = false;
  Object.assign(state, { shared: {}, runs: [], props: {}, layout: { id: "root", children: [{ id: "side-panel", children: [{ id: "side-body", active: "browser", children: [{ id: "browser" }] }] }] } });
  state.exec = async (_program, [, verb]) => {
    calls.push(verb);
    if (verb === "stop") open = false;
    if (verb === "servers" && fails) throw new Error("no lsof");
    if (verb === "ctl") {
      if (!open) return { code: 4, stdout: "", stderr: "" };
      return { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, data: { tabs: [{ id: 1, url: "https://a.io", title: "A", targetId: null, active: true }] } }) };
    }
    return { code: 0, stderr: "", stdout: verb === "servers" ? lines : "" };
  };
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
const scans = () => calls.filter((verb) => verb === "servers").length;
const asks = () => calls.filter((verb) => verb === "ctl").length;
async function mount() {
  const loops = [];
  const cx = Object.assign(fakeCx(), { sleep: (ms) => new Promise((resolve) => { if (ms === 500) loops.push(resolve); }) });
  const view = new Browser();
  during(cx, (c) => view.init({}, c));
  await settle();
  return {
    view, cx,
    async tick(ms = 500) { clock += ms; loops.shift()?.(); await settle(); },
    show(child) { state.layout.children[0].children[0].active = child; },
    words: () => walk(during(cx, (c) => view.render(c))).flatMap((n) => n.kids.filter((k) => typeof k === "string")),
  };
}

test("the servers are read when the start page appears and then every 30 s; the browser is asked every 5 s", async () => {
  const m = await mount();
  assert.equal(scans(), 1);
  assert.ok(m.words().includes("localhost:4173"));
  lines = "9\t5173\tnode\t/w/one\n";
  for (let i = 0; i < 5; i++) await m.tick(5000);
  assert.deepEqual([scans(), asks()], [1, 6]);
  assert.ok(m.words().includes("localhost:4173"), "the list stays between two reads");
  await m.tick(5000);
  assert.equal(scans(), 2);
  assert.ok(m.words().includes("localhost:5173"));
  for (let i = 0; i < 6; i++) await m.tick(5000);
  assert.equal(scans(), 3);
});

test("hidden: no read; shown again: one at once", async () => {
  const m = await mount();
  m.show("files");
  for (let i = 0; i < 4; i++) await m.tick(20000);
  assert.equal(scans(), 1);
  m.show("browser");
  await m.tick();
  assert.equal(scans(), 2);
  await m.tick(5000);
  assert.equal(scans(), 2);
});

test("the browser ends: the start page appears with a fresh list", async () => {
  const m = await mount();
  open = true;
  await m.tick(5000);
  assert.equal(m.view.phase, "open");
  open = false;
  lines = "9\t5173\tnode\t/w/one\n";
  await m.tick(5000);
  assert.equal(scans(), 2);
  assert.ok(m.words().includes("localhost:5173"));
});

test("a read that failed is tried again at the next poll", async () => {
  fails = true;
  const m = await mount();
  fails = false;
  await m.tick(5000);
  assert.equal(scans(), 2);
  assert.ok(m.words().includes("localhost:4173"));
});

test("the servers of the folder in focus still come first at the next poll, with no new read", async () => {
  lines = "9\t4173\tnode\t/w/one\n8\t5173\tnode\t/w/two\n";
  const m = await mount();
  assert.deepEqual(m.view.list.map((s) => s.port), [4173, 5173]);
  cwd = "/w/two";
  await m.tick(5000);
  assert.deepEqual([m.view.list.map((s) => s.port), scans()], [[5173, 4173], 1]);
});
