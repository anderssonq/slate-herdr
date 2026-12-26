// AC-LSB-1..5 and AC-C-LSB-1 on mods/sh-side (clone of the shipped sheet-side, Wave C task C3).
// mods/sh-side does not exist until the orchestrator runs `mod.clone sheet-side` (U8); every test that reads the clone fails
// with "mods/sh-side does not exist yet" until then. The shipped sheet-side is only read, never written.
//   AC-LSB-1  the "Search or run" field: 28 px, radius 4, fill cardFill (surface / canvas), 1 px border, "⌘K" 11 muted at the right
//   AC-LSB-2  the space mark in the Spaces list is size(10) with radius 2 (the shipped one is size(9), radius 3)
//   AC-LSB-3  no text field of the clone keeps the shipped radius 7 (buttons, toggles and badges are not text fields)
//   AC-LSB-4  agent status is a shape mark in the text color (4 svg files), not a colored dot
//   AC-LSB-5  the clone keeps the upstream structure; the 4 sidebar blocks of the layout use it; the shipped sheet-side hash = baseline
//   AC-C-LSB-1  (the lint side is in tests/lint-c.test.js)
// Assumed contract: the clone is edited in place, so the method names and exports of the shipped files stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const repo = (rel) => new URL(`../${rel}`, import.meta.url);
const appHome = process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app");
const shippedDir = join(appHome, "mods", "sheet-side");

function clone(file) {
  const url = repo(`mods/sh-side/${file}`);
  if (!existsSync(repo("mods/sh-side"))) throw new Error("mods/sh-side does not exist yet (the orchestrator runs mod.clone sheet-side, U8)");
  if (!existsSync(url)) throw new Error(`mods/sh-side/${file} is missing`);
  return readFileSync(url, "utf8");
}
const shipped = (file) => readFileSync(join(shippedDir, file), "utf8");
const exportsOf = (text) => [...text.matchAll(/^export\s+(?:default\s+)?(?:async\s+)?(?:const|let|function|class)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]).sort();
const methodsOf = (text) => [...text.matchAll(/^ {2}(?:async\s+)?([A-Za-z_$][\w$]*)\([^)]*\)\s*\{$/gm)].map((m) => m[1]).sort();
const codeOf = (line) => line.replace(/\/\*.*?\*\//g, "").replace(/^\s*(\/\/|\*|\/\*).*$/, "").replace(/\s\/\/.*$/, "");

// The text of the `search(` method of main.js, split into the chain of the field and the rest.
function searchMethod(text) {
  const start = text.search(/^ {2}search\(/m);
  assert.ok(start >= 0, "main.js has no search() method (the upstream structure is kept)");
  const end = text.indexOf("\n  }\n", start);
  return text.slice(start, end < 0 ? undefined : end);
}
function fieldChain(text) {
  const body = searchMethod(text);
  const at = body.indexOf('id("sheet-search")');
  assert.ok(at >= 0, 'the search field keeps the id "sheet-search"');
  const kids = body.indexOf(".child(", at);
  return body.slice(at, kids < 0 ? undefined : kids);
}

test("AC-LSB-1 the Search or run field is 28 px high with radius 4 (not the shipped radius 7)", () => {
  const chain = fieldChain(clone("main.js"));
  assert.match(chain, /\.h\(28\)/, "the field is 28 px high");
  assert.match(chain, /\.rounded\(4\)/, "the field has radius 4");
  assert.doesNotMatch(chain, /\.rounded\(7\)/, "the shipped radius 7 is gone");
});

test("AC-LSB-1 the field fill is cardFill (surface in dark, canvas in light), not the shipped hover fill", () => {
  const chain = fieldChain(clone("main.js"));
  const rest = chain.split(".hover(")[0];
  assert.doesNotMatch(rest, /\.bg\(\s*t\.hover\b/, "the resting fill is no longer t.hover");
  assert.match(rest, /\.bg\([^)]*\b(surface|canvas|cardFill)\b/, "the resting fill is surface / canvas (cardFill)");
});

test("AC-LSB-1 the field has a 1 px border in the border color", () => {
  const rest = fieldChain(clone("main.js")).split(".hover(")[0];
  assert.match(rest, /\.border_1\(\)|\.border\(\s*1\s*\)/, "a 1 px border");
  assert.match(rest, /\.border_color\(\s*t\.border\b/, "the border color is t.border");
});

test("AC-LSB-1 the shortcut hint at the right is 11 px and muted", () => {
  const body = searchMethod(clone("main.js"));
  const hint = body.split("\n").find((l) => /hint/.test(l) && /text_size\(/.test(l));
  assert.ok(hint, "the hint child is still drawn at the right of the field");
  assert.match(hint, /text_size\(11\)/);
  assert.match(hint, /text_color\(\s*t\.muted\b/);
});

test("AC-LSB-2 the space mark in the Spaces list is 10 x 10 with radius 2", () => {
  const src = clone("spaces.js").split("\n").map(codeOf).join("\n");
  assert.match(src, /div\(\)\.size\(10\)\.rounded\(2\)\.bg\(fill\)/, "the color mark is size(10).rounded(2)");
  assert.doesNotMatch(src, /div\(\)\.size\(9\)\.rounded\(3\)\.bg\(fill\)/, "the shipped 9 px radius 3 mark is gone");
});

test("AC-LSB-3 no text field keeps radius 7: the only field of the clone is the search field and it has radius 4", () => {
  const src = clone("main.js");
  const chain = fieldChain(src);
  assert.doesNotMatch(chain, /\.rounded\(7\)/);
  assert.match(chain, /\.rounded\(4\)/);
  // The icon buttons and the machines row are not text fields: they keep the shipped radius 7.
  assert.match(src, /\.rounded\(7\)/, "buttons keep their shipped radius 7");
});

test("AC-LSB-4 the status mark is a shape in the text color, with no status color and no round dot", () => {
  const src = clone("agents.js");
  const start = src.indexOf("function mark(");
  assert.ok(start >= 0, "agents.js keeps function mark()");
  const body = src.slice(start, src.indexOf("\n}\n", start));
  assert.doesNotMatch(body, /\bt\.(working|blocked|done|idle)\b/, "the mark reads no status color");
  assert.doesNotMatch(body, /rounded_full\(\)/, "the round dot is gone");
  assert.match(body, /svg\(/, "the mark is an svg shape");
});

test("AC-LSB-4 the clone holds the shape files (pulse, triangle, check, pause, and the arc that turns), which draw in the text color", () => {
  if (!existsSync(repo("mods/sh-side"))) throw new Error("mods/sh-side does not exist yet (the orchestrator runs mod.clone sheet-side, U8)");
  const svgs = readdirSync(repo("mods/sh-side")).filter((n) => n.endsWith(".svg"));
  const shape = svgs.filter((n) => /turning|working|triangle|blocked|check|done|pause|idle/i.test(n));
  assert.ok(shape.length >= 5, `expected 5 status shape svg files, found: ${shape.join(", ") || "none"}`);
  for (const n of svgs) {
    const text = clone(n);
    assert.doesNotMatch(text, /#[0-9a-f]{3,8}\b|rgb\(/i, `${n} holds a fixed color (it must use currentColor)`);
  }
  const agents = clone("agents.js");
  for (const n of shape) assert.ok(agents.includes(`mods/sh-side/${n}`), `agents.js does not draw mods/sh-side/${n}`);
});

test("AC-LSB-4 the status word is still drawn with the mark (the word 'Needs you' is kept)", () => {
  assert.match(clone("agents.js"), /Needs you/);
});

test("AC-LSB-5 the clone keeps the upstream file set", () => {
  const want = readdirSync(shippedDir).sort();
  if (!existsSync(repo("mods/sh-side"))) throw new Error("mods/sh-side does not exist yet (the orchestrator runs mod.clone sheet-side, U8)");
  const have = readdirSync(repo("mods/sh-side"));
  for (const n of want) assert.ok(have.includes(n), `mods/sh-side/${n} is missing (upstream has it)`);
});

test("AC-LSB-5 the clone keeps the exports and the class methods of every upstream .js file", () => {
  for (const n of readdirSync(shippedDir).filter((n) => n.endsWith(".js"))) {
    assert.deepEqual(exportsOf(clone(n)), exportsOf(shipped(n)), `${n}: the exports changed`);
    for (const m of methodsOf(shipped(n))) assert.ok(methodsOf(clone(n)).includes(m), `${n}: method ${m}() is gone`);
  }
});

test("AC-LSB-5 the typing files are byte copies of upstream", () => {
  for (const n of ["gpui-kit.d.ts", "jsconfig.json"]) assert.equal(clone(n), shipped(n), `${n} differs from the shipped one`);
});

test("AC-LSB-5 mod.json records the clone: place none, cloned_from sheet-side", () => {
  const m = JSON.parse(clone("mod.json"));
  assert.equal(m.place, "none");
  assert.equal(m.cloned_from?.name, "sheet-side");
  assert.equal(typeof m.cloned_from?.version, "string");
});

test("AC-LSB-5 the clone never names its own mod folder as sheet-side", () => {
  for (const n of readdirSync(shippedDir).filter((n) => n.endsWith(".js"))) {
    assert.doesNotMatch(clone(n), /mod:\s*"sheet-side"/, `${n} still opens overlays as mod sheet-side`);
  }
});

// R76/R77: the footer is sh-usage (another branch); until it merges it stays sheet-side and is never sh-side.
test("AC-LSB-5 sidebar-top, spaces and agents use sh-side; the footer is sh-usage or sheet-side, never sh-side; no other block uses sheet-side", () => {
  const layout = JSON.parse(readFileSync(repo("layouts/slate-herdr.json"), "utf8"));
  const walk = (n, out = []) => { out.push(n); for (const c of n.children ?? []) walk(c, out); return out; };
  const nodes = walk(layout);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const id of ["sidebar-top", "spaces", "agents"]) {
    assert.equal(byId.get(id)?.content?.mod, "sh-side", `block ${id} does not use sh-side`);
  }
  assert.ok(["sh-usage", "sheet-side"].includes(byId.get("sidebar-footer")?.content?.mod), `sidebar-footer must be sh-usage or sheet-side, found ${byId.get("sidebar-footer")?.content?.mod}`);
  const others = nodes.filter((n) => n.content?.mod === "sheet-side" && n.id !== "sidebar-footer").map((n) => n.id);
  assert.deepEqual(others, [], `blocks that still use sheet-side: ${others.join(", ")}`);
});

// The baseline is a private file of the owner's Mac: without it (a public clone) there is nothing to compare with. With it, the test runs.
const baseline = repo(".spec/baseline.sha256");
const noBaseline = !existsSync(baseline) && "needs the owner's private .spec/baseline.sha256";
test("AC-LSB-5 the shipped sheet-side is byte-identical to the baseline (no file added, none changed)", { skip: noBaseline }, () => {
  const lines = readFileSync(baseline, "utf8").split("\n").filter((l) => l.includes("/mods/sheet-side/"));
  assert.ok(lines.length >= 8, "baseline lists the sheet-side files");
  for (const l of lines) {
    const [hash, ...path] = l.split(/\s+/);
    const file = path.join(" ");
    assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), hash, `${file} differs from the baseline`);
  }
  const listed = lines.map((l) => l.split("/").pop()).sort();
  assert.deepEqual(readdirSync(shippedDir).sort(), listed, "a file was added to or removed from the shipped sheet-side");
});

test("AC-LSB-5 the clone does not copy the shipped files byte for byte where AC-LSB edits them", () => {
  assert.notEqual(clone("spaces.js"), shipped("spaces.js"), "spaces.js still holds the 9 px mark");
  assert.notEqual(clone("main.js"), shipped("main.js"), "main.js still holds the shipped field");
});

// R72-7: no file of the clone reads a status color, by name or by a key computed from a status.
test("AC-LSB-4 no file of mods/sh-side reads a status color (named or computed from a status; tone and helperStatus are guarded against coming back)", () => {
  if (!existsSync(repo("mods/sh-side"))) throw new Error("mods/sh-side does not exist yet (the orchestrator runs mod.clone sheet-side, U8)");
  const named = /\bt\.(working|blocked|done|idle|unknown)\b/;
  const computed = /\bt\[\s*(?:status|state|helperStatus|w\.status|a\.status)\b|(?<![\w$.])tone\(\s*t\s*,/;
  const found = [];
  for (const n of readdirSync(repo("mods/sh-side")).filter((n) => n.endsWith(".js"))) {
    clone(n).split("\n").forEach((line, i) => {
      const code = codeOf(line);
      if (named.test(code) || computed.test(code)) found.push(`${n}:${i + 1}`);
    });
  }
  assert.deepEqual(found, [], `status colors are read at: ${found.join(", ")} (use t.foreground / t.dim)`);
});
