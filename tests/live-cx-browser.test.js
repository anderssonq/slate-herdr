// The Browser module with a stand-in for the browser: its answers have the shape of terminal-browser 0.19.0 (`browser.sh ctl`) and of
// Chromium's DevTools. Handlers get a cx that dies when the call returns, as in Herdr.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { state, findById, walk, fakeCx } from "./support/mod-stubs.js";
import { during } from "./support/live-cx.js";

registerHooks({
  resolve: (name, context, next) => (name === "websocket" ? { url: "fake-ws:", shortCircuit: true } : next(name, context)),
  load: (url, context, next) => (url === "fake-ws:" ? { format: "module", shortCircuit: true, source: "export const WebSocket = { connect: (url) => globalThis.__connect(url) };" } : next(url, context)),
});
const herdr = globalThis.__herdsidianStubs.herdr;
const isRest = (url) => /^about:blank#slate-rest-\w+$/.test(url);
const FILE = "/app/layouts/slate-herdr.json";
const layoutText = readFileSync(new URL("../layouts/slate-herdr.json", import.meta.url), "utf8");
const find = (n, id) => (n?.id === id ? n : (n?.children ?? []).map((c) => find(c, id)).find(Boolean));

let web, clock, visible;
const realNow = Date.now;
Date.now = () => realNow() + clock;

// The browser: tabs, the requests it got, and what Chromium says for an address that fails.
function browser() {
  const b = { open: false, installed: true, tabs: [], seq: 0, asked: [], cdp: [], fails: {}, lose: false };
  b.front = (id) => { for (const tab of b.tabs) tab.active = tab.id === id; };
  b.add = (url) => { b.tabs.push({ id: ++b.seq, url, title: `Title ${b.seq}`, targetId: `T${b.seq}` }); b.front(b.seq); };
  b.answer = (request) => {
    b.asked.push(request);
    if (!b.open) return { code: 4, stdout: "", stderr: "" };
    if (request.cmd === "open-tab") b.add(request.url);
    if (request.cmd === "activate-tab") b.front(request.tab);
    if (request.cmd === "close-tab") { b.tabs = b.tabs.filter((tab) => tab.id !== request.tab); if (b.tabs.length) b.front(b.tabs.at(-1).id); }
    return { code: 0, stderr: "", stdout: JSON.stringify({ id: request.id, ok: true, data: { loading: false, canGoBack: b.back === true, canGoForward: b.forward === true, cdpPort: 5999, tabs: b.tabs } }) };
  };
  return b;
}
const connect = async () => {
  const inbox = [];
  let wake = null;
  const push = (message) => { inbox.push(JSON.stringify(message)); wake?.(); };
  return {
    async read() { while (!inbox.length) await new Promise((r) => { wake = r; }); return inbox.shift(); },
    async write(text) {
      const { id, method, params, sessionId } = JSON.parse(text);
      web.cdp.push([method, params, sessionId]);
      if (web.stuck && /^Page\.(enable|getFrameTree)$/.test(method)) return; // no answer until the page is free
      let result = {};
      if (method === "Target.attachToTarget") result = { sessionId: `S-${params.targetId}` };
      if (method === "Page.getFrameTree") result = { frameTree: { frame: { id: "F", url: "http://x/" } } };
      if (method === "Page.getNavigationHistory") result = { currentIndex: 1, entries: [{ id: 10 }, { id: 11 }, { id: 12 }] };
      if (method === "Page.navigate") {
        const why = web.fails[params.url];
        web.tabs.find((tab) => `S-${tab.targetId}` === sessionId).url = params.url;
        push({ method: "Page.frameNavigated", sessionId, params: { frame: why ? { id: "F", url: "chrome-error://chromewebdata/", unreachableUrl: `${params.url}/` } : { id: "F", url: params.url } } });
        if (why) result = { errorText: why };
      }
      push({ id, result });
    },
    async close() {},
  };
};

// Before the import: a mod takes its functions once.
Object.assign(herdr, {
  appHome: () => "/app", home: () => "/home-x", checking: () => false, window: () => ({ visible }), focused: () => ({ cwd: "/w/app" }),
  hc: async (argv) => { if (argv[0] === "get") return { code: web.dies ? 3 : 1, stdout: "", stderr: "" }; state.launched.push(argv); if (web.loseRun) { web.loseRun = false; return new Promise(() => {}); } if (web.dies) return { code: 0, stdout: "{}", stderr: "" }; web.open = true; web.add(argv.at(-1)); return { code: 0, stdout: "{}", stderr: "" }; },
});
const { default: Browser } = await import("../mods/sh-browser/main.js");
const { handleLink } = await import("../mods/sh-browser/link.js");

beforeEach(() => {
  web = browser(); clock = 0; visible = true;
  const tree = JSON.parse(layoutText);
  find(tree, "side-body").active = "browser";
  Object.assign(state, { shared: { layout: "slate-herdr" }, runs: [], layout: tree, files: { [FILE]: layoutText }, props: {}, overlays: [], closed: [], launched: [], kills: [], stops: 0 });
  state.exec = async (program, [script, verb, arg]) => {
    if (program === "hc") { state.kills.push([script, verb]); return { code: 0, stdout: "", stderr: "" }; }
    assert.deepEqual([program, script], ["/bin/sh", "/app/mods/sh-browser/browser.sh"]);
    if (verb === "ctl" && web.lose) { web.lose = false; return new Promise(() => {}); }
    // A busy page: the browser does what it is asked and only then waits for the page. `state` does not ask the pages.
    if (verb === "ctl") { const out = web.answer(JSON.parse(arg)); return web.busy && out.code === 0 && JSON.parse(arg).cmd !== "state" ? { code: 6, stdout: "", stderr: "" } : out; }
    if (verb === "stop") { state.stops++; web.open = false; web.tabs = []; }
    return { code: verb === "find" && !web.installed ? 3 : 0, stderr: "", stdout: verb === "servers" ? "9\t4173\tnode\t/w/bass-tab\n" : "" };
  };
  globalThis.__connect = connect;
  globalThis.fetch = async () => ({ json: async () => ({ webSocketDebuggerUrl: "ws://127.0.0.1:5999/devtools/browser/x" }) });
});

const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
// A mounted module. tick() is one turn of its loop; `limits` ends the time limit of the jobs that run.
async function mount() {
  const loops = [], limits = [];
  const cx = Object.assign(fakeCx(), { opened: [], open_url: (url) => cx.opened.push(url) });
  cx.sleep = (ms) => new Promise((resolve) => { if (ms === 500) loops.push(resolve); else if (ms >= 10000) limits.push(resolve); else setTimeout(resolve, 1); });
  const view = new Browser();
  during(cx, (c) => view.init({}, c));
  if (view.input) view.input.blur = () => {};
  const m = {
    view, cx, limits,
    draw: () => during(cx, (c) => view.render(c)),
    async tick(ms = 0) { clock += ms; loops.shift()?.(); await settle(); m.draw(); },
    async press(id) { const node = findById(m.draw(), id); assert.ok(node?.onClick, `no button ${id}`); during(cx, (c) => node.onClick({}, c)); await settle(); },
    async type(text) { view.input.set_value(text); during(cx, (c) => view.input.fire("submit", {}, c)); await settle(); },
    show(child) { find(state.layout, "side-body").active = child; },
    words: () => walk(m.draw()).flatMap((n) => n.kids.filter((k) => typeof k === "string")),
  };
  await settle();
  return m;
}
const bar = () => state.runs.filter(([name, args]) => name === "layout.resize" && args.id === "browser-bar").map(([, { px, weight }]) => px ?? `w${weight}`);
const fronts = () => web.tabs.find((tab) => tab.active)?.url;

test("with no page open: the local servers, and no browser is started", async () => {
  const m = await mount();
  assert.ok(m.words().includes("localhost:4173"));
  assert.deepEqual([state.launched, web.asked.map((r) => r.cmd)], [[], ["targets"]]);
  await m.press("server-4173");
  assert.equal(fronts(), "http://localhost:4173/");
});

test("an address starts the browser in a terminal of its own, under the bar", async () => {
  const m = await mount();
  await m.type("localhost:3000");
  assert.deepEqual(state.launched, [["run", "--bg", "--rm", "--no-parent", "--no-notify", "--name", "slate-browser", "--cwd", "/home-x", "/bin/sh", "/app/mods/sh-browser/browser.sh", "start", "http://localhost:3000"]]);
  assert.deepEqual(find(JSON.parse(state.files[FILE]), "browser-page").content, { terminal: "slate-browser" });
  assert.equal(bar().at(-1), 84);
  assert.ok(findById(m.draw(), "tab-1"));
  assert.equal(m.view.input.value(), "localhost:3000");
});

test("the terminal of the page is in its place before the browser answers", async () => {
  const m = await mount();
  const answer = web.answer;
  let placed = null;
  web.answer = (request) => { if (web.open) placed ??= [find(JSON.parse(state.files[FILE]), "browser-page") !== undefined, bar().at(-1)]; return answer(request); };
  await m.type("a.io");
  assert.deepEqual(placed, [true, 84]);
});

test("terminal-browser is missing: it says how to install it, and tries again after that", async () => {
  web.installed = false;
  const m = await mount();
  await m.type("a.io");
  assert.ok(m.words().includes("brew install terminal-browser"));
  assert.deepEqual(state.launched, []);
  web.installed = true;
  await m.type("a.io");
  assert.equal(state.launched.length, 1);
});

test("the next address goes to the same tab, and one that fails says why in a line of its own", async () => {
  const m = await mount();
  await m.type("localhost:3000");
  web.fails["http://localhost:9999"] = "net::ERR_CONNECTION_REFUSED";
  await m.type("localhost:9999");
  await settle();
  assert.equal(web.tabs.length, 1);
  assert.ok(m.words().some((w) => /^localhost:9999 did not load: nothing answers/.test(w)), m.words().join("|"));
  assert.equal(bar().at(-1), 112);
  assert.ok(m.words().includes("localhost:9999"), "the tab has the address, not the old title");
  await m.type("localhost:3000");
  await settle();
  assert.equal(findById(m.draw(), "notice"), null);
  assert.equal(bar().at(-1), 84);
});

test("nobody looks for 3 seconds: a blank tab goes to the front, once; then the same page comes back", async () => {
  const m = await mount();
  await m.type("a.io");
  await m.press("new-tab");
  await m.press("tab-1");
  m.show("files");
  await m.tick();
  assert.equal(fronts(), "https://a.io");
  await m.tick(3100);
  assert.ok(isRest(fronts()));
  await m.tick(9000);
  assert.equal(web.tabs.filter((tab) => isRest(tab.url)).length, 1);
  m.show("browser");
  await m.tick(500);
  assert.equal(fronts(), "https://a.io");
  assert.equal(findById(m.draw(), "tab-3"), null, "the blank tab is not drawn");
  // The second rest uses the same blank tab.
  visible = false;
  await m.tick();
  await m.tick(3100);
  assert.deepEqual([isRest(fronts()), web.tabs.length], [true, 3]);
});

test("closing the tab in front never leaves the blank one in front; closing the last page ends the browser", async () => {
  const m = await mount();
  await m.type("a.io");
  m.show("files");
  await m.tick();
  await m.tick(3100);
  m.show("browser");
  await m.tick(500);
  await m.press("new-tab");
  web.tabs.sort((a, b) => Number(isRest(a.url)) - Number(isRest(b.url)));
  await m.press("close-3");
  assert.equal(fronts(), "https://a.io");
  await m.press("close-1");
  assert.equal(state.stops, 1);
  assert.ok(m.words().includes("Local servers"));
  assert.equal(bar().at(-1), "w1");
});

test("the browser ended by itself: the start page comes back", async () => {
  const m = await mount();
  await m.type("a.io");
  web.open = false;
  await m.tick(5100);
  assert.ok(m.words().includes("Local servers"));
  assert.equal(bar().at(-1), "w1");
});

test("a lost answer does not stop the module", async () => {
  const m = await mount();
  await m.type("a.io");
  web.lose = true;
  await m.press("new-tab");
  assert.equal(web.tabs.length, 1);
  for (const end of m.limits.splice(0)) end();
  await settle();
  await m.press("new-tab");
  assert.equal(web.tabs.length, 2);
});

for (const what of ["lose", "loseRun"]) test(`a lost call during the start (${what}): it says so, and the next address works`, async () => {
  const m = await mount();
  web[what] = true;
  await m.type("a.io");
  assert.ok(m.words().includes("Opening…"));
  for (const end of m.limits.splice(0)) end();
  await settle();
  assert.ok(m.words().includes("The browser does not answer."));
  web.open = false; web.tabs = [];
  await m.type("b.io");
  assert.equal(fronts(), "https://b.io");
  assert.ok(findById(m.draw(), "address") && findById(m.draw(), "quit"));
});

test("a page too busy to answer keeps the tabs and the close button, and says so", async () => {
  const m = await mount();
  await m.type("a.io");
  web.busy = true;
  await m.tick(5100);
  assert.ok(m.words().some((w) => /too busy/.test(w)));
  assert.ok(findById(m.draw(), "tab-1"));
  web.busy = false;
  await m.tick(5100);
  assert.equal(findById(m.draw(), "notice"), null);
  web.busy = true;
  await m.press("quit");
  assert.equal(state.stops, 1);
});

test("a busy page gets one blank tab, and a new tab that is asked for shows", async () => {
  const m = await mount();
  await m.type("a.io");
  web.busy = true;
  await m.press("new-tab");
  assert.ok(findById(m.draw(), "tab-2"));
  m.show("files");
  await m.tick();
  for (let i = 0; i < 5; i++) await m.tick(8000);
  assert.equal(web.tabs.filter((tab) => isRest(tab.url)).length, 1);
});

test("the first page is busy from the start: the tabs, the page and the close button are there", async () => {
  const m = await mount();
  web.busy = true;
  await m.type("a.io");
  assert.ok(findById(m.draw(), "tab-1") && findById(m.draw(), "quit"));
  assert.ok(find(JSON.parse(state.files[FILE]), "browser-page"));
});

test("a page that answers nothing to DevTools does not hold the module, and the next address leaves it", async () => {
  const m = await mount();
  web.stuck = true;
  await m.type("a.io");
  await m.type("b.io");
  assert.equal(fronts(), "https://b.io");
  m.show("files");
  await m.tick();
  await m.tick(3100);
  assert.ok(isRest(fronts()));
});

test("the close button does not wait for an answer that does not come", async () => {
  const m = await mount();
  await m.type("a.io");
  web.lose = true;
  await m.press("new-tab");
  await m.press("tab-1"); // waits behind the lost one
  await m.press("quit");
  assert.equal(state.stops, 1);
  assert.ok(m.words().includes("Local servers"));
  const old = m.limits.splice(0);
  await m.type("b.io");
  web.asked.length = 0;
  for (const end of old) end();
  await settle();
  assert.deepEqual(web.asked, [], "what waited for the closed browser never reaches the new one");
  assert.deepEqual([fronts(), m.view.notice(), m.view.phase], ["https://b.io", null, "open"]);
});

test("a browser that ends as it starts: it says so at once, and leaves no block behind", async () => {
  const m = await mount();
  web.dies = true;
  await m.type("a.io");
  assert.ok(m.words().includes("The browser ended as soon as it started."));
  state.layout = JSON.parse(state.files[FILE]); // Herdr loads the file that was written
  assert.ok(find(state.layout, "browser-page"));
  find(state.layout, "side-body").active = "browser";
  await m.tick();
  assert.equal(find(JSON.parse(state.files[FILE]), "browser-page"), undefined);
  assert.ok(m.words().includes("The browser ended as soon as it started."));
  assert.equal(bar().at(-1), "w1");
});

test("hc fails while the browser is slow to start: that is not an end", async () => {
  const m = await mount();
  const answer = web.answer;
  let early = 3;
  web.answer = (request) => (web.open && early-- > 0 ? { code: 4, stdout: "", stderr: "" } : answer(request));
  await m.type("a.io");
  await settle();
  assert.deepEqual([m.view.phase, m.view.notice()], ["open", null]);
});

test("a poll that was waiting does not hide the start", async () => {
  const m = await mount();
  web.loseRun = true;
  clock += 5100;
  during(m.cx, (c) => { m.view.watch(c); m.view.open("https://a.io/", c); });
  await settle();
  assert.ok(m.words().includes("Opening…"));
});

test("a rest that failed is tried again", async () => {
  const m = await mount();
  await m.type("a.io");
  m.show("files");
  await m.tick();
  web.lose = true;
  await m.tick(3100);
  for (const end of m.limits.splice(0)) end();
  await settle();
  assert.equal(fronts(), "https://a.io");
  await m.tick(1);
  await m.tick(3100);
  assert.ok(isRest(fronts()));
});

test("an error of the start stays until the person does something", async () => {
  const m = await mount();
  web.loseRun = true;
  await m.type("a.io");
  for (const end of m.limits.splice(0)) end();
  web.open = false; web.tabs = [];
  await settle();
  await m.tick(5100);
  assert.ok(m.words().includes("The browser does not answer."));
});

test("a link that comes while the browser starts opens after it", async () => {
  const m = await mount();
  const cx = m.cx;
  during(cx, (c) => { m.view.open("https://a.io/", c); m.view.open("https://b.io/", c, true); });
  await settle(120);
  assert.deepEqual(web.tabs.map((tab) => tab.url), ["https://a.io/", "https://b.io/"]);
});

test("a new tab empties the address, also when the answer of the browser comes later", async () => {
  const m = await mount();
  await m.type("a.io");
  await m.press("new-tab");
  assert.equal(m.view.input.value(), "");
});

test("a page with news all the time: one read at a time", async () => {
  const m = await mount();
  await m.type("a.io");
  const before = web.asked.length;
  for (let i = 0; i < 200; i++) m.view.news(m.cx);
  await settle();
  assert.ok(web.asked.length - before <= 3, String(web.asked.length - before));
});

test("back, forward and reload go to the page in front", async () => {
  const m = await mount();
  await m.type("a.io");
  Object.assign(web, { back: true, forward: true });
  await m.tick(5100);
  web.cdp.length = 0;
  for (const id of ["back", "forward", "reload"]) await m.press(id);
  assert.deepEqual(web.cdp.filter(([name]) => /navigateTo|reload/.test(name)), [["Page.navigateToHistoryEntry", { entryId: 10 }, "S-T1"], ["Page.navigateToHistoryEntry", { entryId: 12 }, "S-T1"], ["Page.reload", {}, "S-T1"]]);
});

test("a write of the layout that came late is tried again", async () => {
  const write = state.writeTextFile;
  let late = 1;
  state.writeTextFile = async (...args) => { if (late-- > 0) throw new Error("The file changed outside Herdr."); return write(...args); };
  try {
    const m = await mount();
    await m.type("a.io");
    assert.ok(find(JSON.parse(state.files[FILE]), "browser-page"));
    assert.equal(m.view.notice(), null);
  } finally { state.writeTextFile = write; }
});

test("the window closes: the browser is stopped; the menu of a link stops nothing", async () => {
  const m = await mount();
  await m.view.close();
  assert.equal(state.stops, 1);
  assert.deepEqual(state.kills, [["kill", "slate-browser"]], "a browser that is still starting has only its terminal");
  state.props = { part: "ask", url: "https://a.io/" };
  const menu = await mount();
  await menu.view.close();
  assert.equal(state.stops, 1);
});

const click = (url) => ({ link: { kind: "url", raw: url, url }, source: {} });

test("a web link in a terminal asks; other links, and a layout with no Browser, pass", () => {
  assert.equal(handleLink(click("https://a.io/x")), "handled");
  assert.deepEqual([state.overlays[0].spec.mod, state.overlays[0].spec.props], ["sh-browser", { part: "ask", url: "https://a.io/x" }]);
  assert.equal(handleLink({ link: { kind: "file", raw: "a.js", path: "/a.js" }, source: {} }), "pass");
  state.layout = { id: "root", children: [] };
  assert.equal(handleLink(click("https://a.io/x")), "pass");
  assert.equal(state.overlays.length, 1);
});

test("the menu: here, outside or copy, and it closes", async () => {
  const url = "https://a.io/x";
  state.props = { part: "ask", url, overlay: "o1" };
  const menu = await mount();
  await menu.press("ask-external");
  await menu.press("ask-copy");
  assert.deepEqual([menu.cx.opened, menu.cx.clipboard, state.closed], [[url], [url], ["o1", "o1"]]);
  find(state.layout, "side-panel").hidden = true;
  await menu.press("ask-here");
  assert.deepEqual(state.runs, [["layout.select", { stack: "side-body", child: "browser" }], ["layout.show", { id: "side-panel" }]]);
  // The module draws: it opens the address in a tab of its own, once.
  state.props = {};
  find(state.layout, "side-panel").hidden = false;
  web.open = true;
  web.add("https://first.io/");
  const m = await mount();
  m.draw(); m.draw();
  await settle();
  assert.deepEqual(web.tabs.map((tab) => tab.url), ["https://first.io/", url]);
  assert.equal(state.shared["slate-herdr.browser-open"], null);
});
