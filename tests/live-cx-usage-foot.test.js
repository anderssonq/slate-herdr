// AC-USG-6 (live cx) with amendment A2: the footer copy of sh-usage (props { part: "foot" }) as the app drives it.
// init, every render and every handler run through tests/support/live-cx.js during(): a cx that dies when the call returns, so a
// kept cx throws "stale context". Work after the call runs in cx.spawn tasks (the pump), which get a cx that lives on.
// Ids are read from the rendered tree. The clock is the kit's: kit.advance(ms) fires timers, sleeps and Date.now together.
// A fetch is counted by knownAgents() calls (the host asks the agent list at the start of each fetch, plan 2.6).
// Written from the plan before mods/sh-usage/main.js exists: red until it does.
process.env.TZ = "UTC"; // before any Date
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { usageKit, walk, texts, callsOf, has, DIALOG_MARK } from "./support/usage-kit.js";
import { EMPTY_NONE } from "../lib/usage.js";
import { pillModel } from "../mods/sh-usage/usage-model.js";

const MAIN = "mods/sh-usage/main.js";
const FOOT = { part: "foot" };
const MIN = 60000;
const DIALOG_SPEC = { mod: "sh-usage", kind: "dialog", width: 880, height: 620, props: { role: "dialog" } };
const MACHINES_SPEC = { mod: "sheet-side", kind: "popup", width: 220, height: 320, props: { menu: "machines" } };

const fresh = async () => { const k = await usageKit(); return k; };
const mountFoot = async (k) => k.mount(MAIN, { props: FOOT });
// Herdr mounts a dialog copy for an overlay the footer opened (props { role: "dialog", overlay: <id> }); its init sets the marker (A6).
const dialogShown = async (k, index) => k.mount(MAIN, { props: { role: "dialog", overlay: k.overlays[index].id } });
const noIo = (k) => {
  assert.equal(k.counts.exec, 0, `no exec: ${JSON.stringify(k.counts.execCalls)}`);
  assert.equal(k.counts.knownAgents, 0, "no knownAgents");
  assert.deepEqual(k.counts.reads, [], "no file read");
  assert.deepEqual(k.counts.writes, [], "no file write");
};
const clean = (k, m) => assert.deepEqual(k.cleanProblems(m), [], "no stale-context error raised, swallowed or shown; no unhandled rejection or console error");

test("AC-USG-6 foot: the row draws usage-pill, usage-machines and usage-settings, read from the tree", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  for (const id of ["usage-pill", "usage-machines", "usage-settings"]) assert.ok(m.find(id), `${id}; ids: ${JSON.stringify(m.ids())}`);
  clean(k, m);
});

test("AC-USG-6 foot: nothing is fetched, executed, read or written before the first hover or click (also after 10 minutes)", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  await m.settle();
  await m.settle(10 * MIN);
  noIo(k);
  assert.deepEqual(k.overlays, []);
  clean(k, m);
});

test("AC-USG-6 foot: the first hover starts one fetch; hover out does not start another", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  m.hover("usage-pill", true);
  await m.settle();
  assert.equal(k.counts.knownAgents, 1);
  m.hover("usage-pill", false);
  await m.settle();
  assert.equal(k.counts.knownAgents, 1);
  clean(k, m);
});

test("AC-USG-6 foot (A7a): a fetch request while one is running is dropped: hover, hover out and hover again while the first fetch is still running start only one fetch", async () => {
  const k = await fresh();
  k.hangAgents();
  const m = await mountFoot(k);
  m.hover("usage-pill", true);
  m.hover("usage-pill", false);
  m.hover("usage-pill", true);
  await m.settle();
  assert.equal(k.counts.knownAgents, 1);
  clean(k, m);
});

test("AC-USG-6 foot: a click on the pill starts one fetch and opens the dialog with the exact overlay spec (A2); mod.open is not used", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  m.press("usage-pill");
  await m.settle();
  assert.equal(k.counts.knownAgents, 1);
  assert.deepEqual(k.overlays, [{ id: "overlay-1", spec: DIALOG_SPEC }]);
  assert.ok(!k.runs.some(([name]) => name === "mod.open"), `runs: ${JSON.stringify(k.runs)}`);
  assert.deepEqual(globalThis[DIALOG_MARK], { id: "overlay-1" }, "A7c: the footer writes the marker right after openOverlay returns");
  clean(k, m);
});

test("AC-USG-6 foot (A7c): two quick presses before the dialog copy has started never stack: one openOverlay", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  m.press("usage-pill");
  m.press("usage-pill");
  await m.settle();
  assert.equal(k.overlays.length, 1);
  assert.ok(k.closed.every((id) => id === "overlay-1"), `closed: ${JSON.stringify(k.closed)}`);
  clean(k, m);
});

test("AC-USG-6 foot (A7b): the palette entry is the command sh-usage.open with no args, never mod.open", async () => {
  const json = JSON.parse(readFileSync(new URL("../mods/sh-usage/mod.json", import.meta.url), "utf8"));
  assert.equal(json.palette.length, 1);
  assert.equal(json.palette[0].command, "sh-usage.open");
  assert.ok(!("args" in json.palette[0]), "no args");
  assert.ok(!JSON.stringify(json).includes("mod.open"));
});

test("AC-USG-6 foot: a second click on the pill closes the dialog with its id; it never stacks; a third click opens again", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  m.press("usage-pill");
  await m.settle();
  const first = await dialogShown(k, 0);
  m.press("usage-pill");
  await m.settle();
  assert.deepEqual(k.closed, ["overlay-1"]);
  assert.equal(k.overlays.length, 1, "no second overlay");
  await first.close(); // Herdr removes the overlay: the dialog copy clears its marker
  m.press("usage-pill");
  await m.settle();
  assert.equal(k.overlays.length, 2);
  assert.deepEqual(k.overlays[1].spec, DIALOG_SPEC);
  const second = await dialogShown(k, 1);
  m.press("usage-pill");
  await m.settle();
  assert.deepEqual(k.closed, ["overlay-1", "overlay-2"]);
  await second.close();
  clean(k, m);
});

test("AC-USG-6 foot (A6): the toggle reads the marker of the dialog copy, not an id the footer kept", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  globalThis[DIALOG_MARK] = { id: "overlay-9" };
  m.press("usage-pill");
  await m.settle();
  assert.deepEqual(k.closed, ["overlay-9"], "marker present: close its id");
  assert.deepEqual(k.overlays, [], "and open nothing");
  delete globalThis[DIALOG_MARK];
  m.press("usage-pill");
  await m.settle();
  assert.equal(k.overlays.length, 1, "marker absent: open");
  assert.deepEqual(k.closed, ["overlay-9"]);
  clean(k, m);
});

test("AC-USG-6 foot (A6): the dialog closes itself with its close button, the marker clears, the next pill click opens a new dialog (no closeOverlay on a dead id)", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  m.press("usage-pill");
  await m.settle();
  const d = await dialogShown(k, 0);
  assert.deepEqual(globalThis[DIALOG_MARK], { id: "overlay-1" }, "the dialog copy marked itself open");
  d.press("usage-close");
  await d.settle();
  assert.deepEqual(k.closed, ["overlay-1"], "the close button closed its overlay");
  await d.close();
  assert.equal(globalThis[DIALOG_MARK], undefined, "the marker is cleared");
  m.press("usage-pill");
  await m.settle();
  assert.equal(k.overlays.length, 2, "a new dialog opens");
  assert.deepEqual(k.closed, ["overlay-1"], "no closeOverlay on the dead id");
  clean(k, m);
});

test("AC-USG-6 foot (A6): Esc closes the dialog (only its close lifecycle runs), the next pill click and the next key open a new dialog", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  m.press("usage-pill");
  await m.settle();
  const d = await dialogShown(k, 0);
  await d.close();
  m.press("usage-pill");
  await m.settle();
  assert.equal(k.overlays.length, 2);
  assert.deepEqual(k.closed, [], "nothing closed: the old overlay was already gone");
  const d2 = await dialogShown(k, 1);
  await d2.close();
  k.sendCommand("open");
  await m.settle();
  assert.equal(k.overlays.length, 3, "the key opens too");
  assert.deepEqual(k.closed, []);
  clean(k, m);
});

test("AC-USG-6 foot: the left mouse down on the pill stops propagation and opens nothing", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  const before = k.cx.stopped;
  m.mouseDown("usage-pill");
  await m.settle();
  assert.equal(k.cx.stopped, before + 1);
  assert.deepEqual(k.overlays, []);
  clean(k, m);
});

// Herdr delivers the bare command ("open" for the key "sh-usage.open", AGENTS.md "<mod>.<command>" delivers <command>).
for (const name of ["open"]) {
  test(`AC-USG-7 foot: nextCommand "${name}" toggles the dialog like the pill click (key and palette reach the footer copy)`, async () => {
    const k = await fresh();
    const m = await mountFoot(k);
    k.sendCommand(name);
    await m.settle();
    assert.deepEqual(k.overlays.map((o) => o.spec), [DIALOG_SPEC]);
    const d = await dialogShown(k, 0);
    k.sendCommand(name);
    await m.settle();
    assert.deepEqual(k.closed, ["overlay-1"], "marker present: the key closes it");
    assert.equal(k.overlays.length, 1, "never stacks");
    await d.close();
    k.sendCommand(name);
    await m.settle();
    assert.equal(k.overlays.length, 2, "opens again");
    clean(k, m);
  });
}

test("AC-USG-7 foot: the pill click and the key share one toggle (open by key, close by click)", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  k.sendCommand("open");
  await m.settle();
  await dialogShown(k, 0);
  m.press("usage-pill");
  await m.settle();
  assert.deepEqual(k.closed, ["overlay-1"]);
  assert.equal(k.overlays.length, 1);
  clean(k, m);
});

test("AC-USG-7 foot (A6): the key while the marker is present closes that dialog and opens nothing", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  globalThis[DIALOG_MARK] = { id: "overlay-9" };
  k.sendCommand("open");
  await m.settle();
  assert.deepEqual(k.closed, ["overlay-9"]);
  assert.deepEqual(k.overlays, []);
  clean(k, m);
});

test("AC-USG-7 foot: a command that is not the open command opens nothing", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  k.sendCommand("something-else");
  await m.settle();
  assert.deepEqual(k.overlays, []);
  clean(k, m);
});

test("AC-USG-6 foot: the machine press opens the sheet-side machines popup spec", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  m.press("usage-machines");
  await m.settle();
  assert.deepEqual(k.overlays.map((o) => o.spec), [MACHINES_SPEC]);
  noIo(k);
  clean(k, m);
});

test("AC-USG-6 foot: the machine label is the active space's machine, else This computer", async () => {
  const k = await fresh();
  const a = await mountFoot(k);
  assert.ok(a.texts().includes("This computer"), JSON.stringify(a.texts()));
  k.spaces = [{ id: "s1", active: true, machine: "buildbox" }];
  const b = await mountFoot(k);
  assert.ok(b.texts().includes("buildbox"), JSON.stringify(b.texts()));
  clean(k, b);
});

test("AC-USG-6 foot: Settings runs app.settings", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  m.press("usage-settings");
  await m.settle();
  assert.deepEqual(k.runs.map(([name]) => name), ["app.settings"]);
  noIo(k);
  clean(k, m);
});

test("AC-USG-6 foot: the update dot shows on Settings only while an update is ready", async () => {
  const k = await fresh();
  const none = await mountFoot(k);
  assert.ok(!walk(none.need("usage-settings")).some((n) => has(n, "bg", k.theme.accent)), "no dot");
  k.updates.app.ready = "0.2.0";
  const some = await mountFoot(k);
  assert.ok(walk(some.need("usage-settings")).some((n) => has(n, "bg", k.theme.accent)), "dot");
  clean(k, some);
});

test("AC-USG-6 foot: the narrow form follows the size the root reports: 160 wide, 159 narrow", async () => {
  const k = await fresh();
  k.spaces = [{ id: "s1", active: true, machine: "buildbox" }];
  const m = await mountFoot(k);
  m.resize(160);
  m.sync();
  assert.ok(m.texts().includes("buildbox"), "160 shows the machine name");
  const before = k.cx.notifies;
  m.resize(159);
  assert.ok(k.cx.notifies > before, "a size change to the narrow form notifies");
  m.sync();
  assert.ok(!m.texts().includes("buildbox"), "159 hides it");
  clean(k, m);
});

test("AC-USG-6 foot: at 76 the machine button stays and the pill is compact; at 44 the machine button goes and its name joins the Settings tip", async () => {
  const k = await fresh();
  k.spaces = [{ id: "s1", active: true, machine: "buildbox" }];
  const m = await mountFoot(k);
  let before = k.cx.notifies;
  m.resize(76);
  assert.ok(k.cx.notifies > before, "notified");
  m.sync();
  assert.ok(m.find("usage-machines"), "machine button at 76");
  assert.ok(has(m.need("usage-pill"), "w", 22), "compact pill");
  assert.ok(m.find("usage-settings"));
  before = k.cx.notifies;
  m.resize(44);
  assert.ok(k.cx.notifies > before, "notified");
  m.sync();
  assert.equal(m.find("usage-machines"), null, "no machine button at 44");
  assert.ok(has(m.need("usage-pill"), "w", 22));
  const tip = callsOf(m.need("usage-settings"), "tooltip")[0]?.[0] ?? "";
  assert.ok(tip.includes("Settings") && tip.includes("buildbox"), `tip ${JSON.stringify(tip)}`);
  noIo(k);
  clean(k, m);
});

test("AC-USG-6 foot: after the first fetch the pill shows the primary reading (30% of the 5 h window)", async () => {
  const k = await fresh();
  k.answerClaude({ five: 30, seven: 42 });
  const m = await mountFoot(k);
  m.hover("usage-pill", true);
  await m.settle();
  m.sync();
  assert.ok(walk(m.need("usage-pill")).some((n) => n.kids.includes("30%")), JSON.stringify(texts(m.need("usage-pill"))));
  clean(k, m);
});

test("AC-USG-6 foot: the cache holds: two hovers 1 minute apart run one Claude request, a hover after 5 minutes runs a second", async () => {
  const k = await fresh();
  k.answerClaude();
  const anthropic = () => k.counts.execCalls.filter(([cmd, args]) => [cmd, ...args].join(" ").includes("api.anthropic.com")).length;
  const m = await mountFoot(k);
  m.hover("usage-pill", true);
  await m.settle();
  assert.equal(anthropic(), 1);
  await m.settle(MIN);
  m.hover("usage-pill", true);
  await m.settle();
  assert.equal(anthropic(), 1, "inside the 5 minute cache");
  await m.settle(5 * MIN);
  m.hover("usage-pill", true);
  await m.settle();
  assert.equal(anthropic(), 2, "after the cache");
  clean(k, m);
});

test("AC-USG-6 foot: a failing agent list is asked again only by the next request", async () => {
  const k = await fresh();
  k.rejectAgents();
  const m = await mountFoot(k);
  m.hover("usage-pill", true);
  await m.settle();
  assert.equal(k.counts.knownAgents, 1);
  m.hover("usage-pill", false);
  m.hover("usage-pill", true);
  await m.settle();
  assert.equal(k.counts.knownAgents, 2, "no timer chain, no retry loop: only the next request asks again");
  await m.settle(10 * MIN);
  assert.equal(k.counts.knownAgents, 2, "and nothing asks on its own");
  clean(k, m); // the host catches the rejection: nothing unhandled
});

test("AC-USG-6 foot: while checking() nothing starts: no fetch, no exec, no read, no write (hover, click and key included)", async () => {
  const k = await fresh();
  k.checking = true;
  const m = await mountFoot(k);
  m.hover("usage-pill", true);
  m.press("usage-pill");
  k.sendCommand("open");
  await m.settle();
  await m.settle(10 * MIN);
  noIo(k);
  assert.deepEqual(k.overlays, [], "the key opens nothing while checking");
  clean(k, m);
});

test("AC-USG-6 foot: a theme change (canvas or foreground) repaints within the watch; no change, no repaint; no file I/O", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  await m.settle(2000);
  const quiet = k.cx.notifies;
  await m.settle(5000);
  assert.equal(k.cx.notifies, quiet, "an unchanged theme never repaints");
  k.theme = { ...k.theme, foreground: "#ffffff" };
  await m.settle(1000);
  assert.ok(k.cx.notifies > quiet, "the changed theme repaints");
  noIo(k);
  clean(k, m);
});

// ---- plan 12 A8 ----

test("AC-USG-6 foot (A8): the footer root row has the id usage-foot and is the element that reports its size", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  const root = m.need("usage-foot");
  assert.ok(callsOf(root, "on_size_change").length > 0, "usage-foot carries on_size_change");
  assert.ok(m.find("usage-pill") && walk(root).includes(m.need("usage-pill")), "the pill is inside the row");
  clean(k, m);
});

test("AC-USG-6 foot (A8): the pill element carries a tooltip equal to the pill model's tip (before and after the reading)", async () => {
  const k = await fresh();
  const m = await mountFoot(k);
  const tipOf = () => callsOf(m.need("usage-pill"), "tooltip").map((a) => a[0]);
  assert.deepEqual(tipOf(), [EMPTY_NONE], `no reading yet: the model's tip; drawn: ${JSON.stringify(tipOf())}`);
  k.answerClaude({ five: 30, seven: 42 });
  m.hover("usage-pill", true);
  await m.settle();
  m.sync();
  const entry = {
    state: "ok", source: "api", at: k.now(),
    data: { kind: "limits", plan: null, at: null, windows: [
      { label: "5 h", percent: 30, resetsAt: k.now() + 2 * 3600000 },
      { label: "7 d", percent: 42, resetsAt: Date.parse("2026-12-14T00:00:00Z") },
    ] },
  };
  const expected = pillModel({ providers: [{ key: "claude", name: "Claude" }], view: () => entry, now: k.now() }).tip;
  assert.ok(expected.startsWith("Claude: 30%"), expected);
  assert.deepEqual(tipOf(), [expected]);
  clean(k, m);
});

test("AC-USG-6 foot (A8): after hover the card tags the focused provider's section with a focused pane text, and only that one", async () => {
  const k = await fresh();
  k.setAgents([
    { key: "claude", name: "Claude", installed: true, run: ["claude"] },
    { key: "codex", name: "Codex", installed: true, run: ["codex"] },
  ]);
  k.panes = [{ pane: "p1", terminal: "t1", program: { key: "claude" } }, { pane: "p2", terminal: "t2", program: { key: "codex" } }];
  k.focus = { pane: "p2", terminal: "t2" };
  k.answerClaude();
  const m = await mountFoot(k);
  m.hover("usage-pill", true);
  await m.settle();
  m.sync();
  const card = walk(m.tree).find((n) => n.kind === "hover_card")?.slots.content;
  assert.ok(card, "the hover card has content");
  const sectionWith = (name) => walk(card).filter((n) => { const t = texts(n); return t.includes(name) && !(name === "Codex" ? t.includes("Claude") : t.includes("Codex")); });
  const tagged = (name) => sectionWith(name).some((n) => texts(n).some((s) => /focused pane/i.test(s)));
  assert.ok(sectionWith("Codex").length > 0, "a Codex section");
  assert.ok(tagged("Codex"), "the focused provider is marked");
  assert.ok(!tagged("Claude"), "the other provider is not");
  clean(k, m);
});

test("AC-USG-6 foot (A8): a fetch that is still waiting for the agent list when the copy closes runs no exec afterwards", async () => {
  const k = await fresh();
  let answer = null;
  k.hooks.knownAgents = () => new Promise((resolve) => { answer = resolve; });
  k.answerClaude();
  const m = await k.mount(MAIN, { props: { role: "dialog", overlay: "overlay-5" } });
  await m.settle();
  assert.equal(k.counts.knownAgents, 1, "the fetch is waiting for the agent list");
  await m.close();
  answer([{ key: "claude", name: "Claude", installed: true, run: ["claude"] }]);
  await m.settle();
  await m.settle(10 * MIN);
  assert.equal(k.counts.exec, 0, `no exec after close: ${JSON.stringify(k.counts.execCalls)}`);
  assert.deepEqual(k.counts.reads, [], "no file read after close: the fetch returns when stopped after knownAgents()");
  assert.deepEqual(k.counts.writes, []);
  clean(k, m);
});
