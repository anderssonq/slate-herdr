// R64 (4), the P-C-3 finding: Herdr's `.child(value)` throws "child(value) expects an element, a string, or an entity" for null, undefined
// and false (sh-git never rendered: `noticeView` returns null). lib/ui.js `withChildren` must skip null, undefined and false, so a view can
// write `card(t, dark, header, cond && x, maybe)`. Tested through card() and moduleHeader() of lib/ui.js and of every mod's byte copy.
// The stub element here is as strict as the host: a child that is not a string or one of its own elements throws, as the app does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { b2kit } from "./support/b2-kit.js";

const k = await b2kit();
const MARK = Symbol("strict element");

// An element like the host's: every builder returns it, `child` checks its argument, `when` runs its branch.
function strict(kind, arg) {
  const node = { [MARK]: true, kind, arg, kids: [], calls: [] };
  const self = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === "symbol" || key === "then") return undefined;
      return (...args) => {
        target.calls.push([key, args]);
        if (key === "child") {
          const [value] = args;
          if (typeof value !== "string" && !(value && typeof value === "object" && value[MARK])) {
            throw new Error("child(value) expects an element, a string, or an entity");
          }
          target.kids.push(value);
        } else if (key === "when") return args[0] ? args[1](self) : self;
        return self;
      };
    },
  });
  return self;
}
const g = globalThis.__herdsidianStubs;
g["gpui-kit"].div = () => strict("div");
g["gpui-kit"].svg = (path) => strict("svg", path);
g["gpui-base"].v_resizable = (id) => strict("v_resizable", id);
g["gpui-base"].resizable_panel = () => strict("resizable_panel");

const COPIES = ["lib/ui.js", "mods/sh-changes/ui.js", "mods/sh-files/ui.js", "mods/sh-git/ui.js", "mods/sh-search/ui.js", "mods/sh-vault/ui.js"];
const load = async (rel) => {
  try { return await import(new URL(`../${rel}`, import.meta.url)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
};
const t = k.t;

for (const rel of COPIES) {
  test(`R64-4 ${rel}: card() skips null, undefined and false children and keeps the others in order`, async () => {
    const { card } = await load(rel);
    const out = card(t, true, "a", null, "b", undefined, false, "c");
    assert.deepEqual(out.kids, ["a", "b", "c"]);
  });

  test(`R64-4 ${rel}: card() with a child element between skipped values keeps the element`, async () => {
    const { card } = await load(rel);
    const inner = strict("div");
    const out = card(t, false, null, inner, false);
    assert.equal(out.kids.length, 1);
    assert.equal(out.kids[0], inner);
  });

  test(`R64-4 ${rel}: card() of nothing but skipped values does not throw`, async () => {
    const { card } = await load(rel);
    assert.deepEqual(card(t, true, null, undefined, false).kids, []);
  });

  test(`R64-4 ${rel}: moduleHeader() skips null, undefined and false buttons and keeps the real ones`, async () => {
    const { moduleHeader } = await load(rel);
    const real = strict("div");
    const out = moduleHeader(t, { name: "Mod", context: "ctx", buttons: [null, real, undefined, false] });
    // name + context, then the one real button
    assert.equal(out.kids.length, 3);
    assert.equal(out.kids.at(-1), real);
  });

  test(`R64-4 ${rel}: moduleHeader() with only skipped buttons and no Expand draws just the name and the context`, async () => {
    const { moduleHeader } = await load(rel);
    assert.equal(moduleHeader(t, { name: "Mod", context: "", buttons: [null, false] }).kids.length, 2);
  });
}

for (const rel of COPIES) {
  test(`R72-8 ${rel}: card() skips a 0 child (a count that is 0 draws nothing, not a throw)`, async () => {
    const { card } = await load(rel);
    assert.deepEqual(card(t, true, "a", 0, "b", null).kids, ["a", "b"]);
  });

  test(`R72-8 ${rel}: moduleHeader() skips a 0 button`, async () => {
    const { moduleHeader } = await load(rel);
    const real = strict("div");
    const out = moduleHeader(t, { name: "Mod", context: "ctx", buttons: [0, real, false] });
    assert.equal(out.kids.length, 3);
    assert.equal(out.kids.at(-1), real);
  });
}
