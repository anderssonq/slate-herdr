// The pure part of the Browser module: addresses, the browser's answer, local servers and the layout block.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BAR, PAGE, TERMINAL, failText, hasPage, readServers, readState, restUrl, shortAddress, toAddress, withPage } from "../mods/sh-browser/browser-model.js";

test("an address is loaded as it is, and a local one without https", () => {
  for (const [typed, want] of [
    ["https://herdr.dev/docs?a=1#b", "https://herdr.dev/docs?a=1#b"], ["  http://x.io ", "http://x.io"],
    ["localhost:4173/jobs/1", "http://localhost:4173/jobs/1"], ["127.0.0.1:80", "http://127.0.0.1:80"], ["[::1]:3000", "http://[::1]:3000"],
    ["mac.local:8080", "http://mac.local:8080"], ["app.test", "http://app.test"],
    ["3000", "http://localhost:3000/"], [":5173/admin", "http://localhost:5173/admin"],
    ["github.com/anderssonq", "https://github.com/anderssonq"], ["sub.example.co.uk:8443/x", "https://sub.example.co.uk:8443/x"], ["10.0.0.4:9000", "https://10.0.0.4:9000"],
  ]) assert.equal(toAddress(typed), want, typed);
});

test("words are a search, and no other scheme gets through", () => {
  const search = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  for (const q of ["ode to joy", "what is localhost:3000", "herdr", "99999", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi", "chrome://settings", "https://"]) assert.equal(toAddress(q), search(q), q);
  for (const nothing of ["", "   ", null, undefined]) assert.equal(toAddress(nothing), null);
});

const REST = restUrl("k1");

test("the bar shows a short address, and nothing for a blank page", () => {
  assert.equal(shortAddress("http://localhost:4173/"), "localhost:4173");
  assert.equal(shortAddress("https://a.io/b/"), "a.io/b/");
  for (const blank of ["about:blank", REST, "", null]) assert.equal(shortAddress(blank), "");
});

const tab = (id, url, active = false, title = "") => ({ id, url, title, active, targetId: `T${id}` });
const answer = (tabs, more = {}) => JSON.stringify({ id: "slate", ok: true, data: { tabs, cdpPort: 59972, loading: false, canGoBack: true, canGoForward: false, ...more } });

test("the browser's answer becomes tabs, and the blank tab of the rest is not one of them", () => {
  const state = readState(answer([tab(1, "http://a.io/", false, "A"), tab(2, REST, true)]), REST);
  assert.deepEqual(state.tabs, [{ id: 1, url: "http://a.io/", title: "A", active: false, target: "T1" }]);
  assert.deepEqual([state.active, state.restId, state.resting, state.port, state.back, state.forward], [null, 2, true, 59972, true, false]);
  const awake = readState(answer([tab(1, "http://a.io/", true), tab(2, REST), tab(3, "about:blank")]), REST);
  assert.deepEqual([awake.active.id, awake.resting, awake.tabs.map((one) => one.title)], [1, false, ["a.io", "New tab"]]);
  assert.equal(readState(answer([tab(1, restUrl("guess"), true)]), REST).tabs.length, 1, "a page cannot pass for the blank tab");
});

test("what is not an answer is null", () => {
  for (const text of ["", "{", "null", '{"ok":false,"error":"x"}', '{"ok":true}', '{"ok":true,"data":{}}']) assert.equal(readState(text), null, text);
});

test("a page that did not load says why", () => {
  assert.match(failText({ url: "http://localhost:3000/", why: "net::ERR_CONNECTION_REFUSED" }), /^localhost:3000 did not load: .*server running/);
  assert.equal(failText({ url: "http://localhost:9/", why: "net::ERR_UNSAFE_PORT" }), "localhost:9 did not load: ERR_UNSAFE_PORT.");
  assert.match(failText({ url: "https://a.io/", why: null }), /^a\.io did not load: check/);
  assert.equal(failText(undefined), null);
});

test("local servers: projects only, one row for a port, the focused folder first", () => {
  const text = ["1\t7000\tControlCenter\t/", "2\t4173\tnode\t/w/bass-tab", "2\t4173\tnode\t/w/bass-tab", "3\t8765\tPython\t/w/app/web", "4\t5432\tpostgres\t/w/app", "5\t6379\tnode\t/w/app",
    "6\t49702\tclaude\t/w/app", "7\t18789\tnode\t/h/.tool", "8\t8080\tcom.docker.backend\t/h/Library/Containers/x", "9\t80\tnginx\t/w/site", "10\t3000\tnode\t", ""].join("\n");
  assert.deepEqual(readServers(text, "/w/app").map((row) => [row.port, row.folder, row.here]), [[8765, "web", true], [4173, "bass-tab", false]]);
  assert.deepEqual(readServers(text, null).map((row) => row.port), [4173, 8765]);
  assert.deepEqual(readServers("", "/w"), []);
});

const layoutText = readFileSync(new URL("../layouts/slate-herdr.json", import.meta.url), "utf8");

test("the page goes under the bar of our layout, once, and nothing else changes", () => {
  const next = JSON.parse(withPage(layoutText));
  const column = (n) => (n.id === "browser" ? n : (n.children ?? []).map(column).find(Boolean));
  assert.deepEqual(column(next).children.map((c) => [c.id, c.content]), [[BAR, { mod: "sh-browser" }], [PAGE, { terminal: TERMINAL }]]);
  assert.equal(hasPage(next), true);
  assert.equal(withPage(JSON.stringify(next)), null);
  assert.deepEqual(JSON.parse(withPage(JSON.stringify(next), false)), JSON.parse(layoutText));
  assert.equal(withPage(layoutText, false), null);
  column(next).children.pop();
  assert.deepEqual(next, JSON.parse(layoutText));
});

test("a layout with no Browser, or a file that is not a layout, is not written", () => {
  for (const text of ['{"id":"root","children":[]}', '{"id":"browser","children":[]}', "{", "null"]) assert.equal(withPage(text), null, text);
});
