// U2f: scripts/lint.js rules L20 to L23 for the usage mod (plan section 3). Run as a child process on fixture repos
// (tests/support/lint-fixture.js). Rules read code lines (codeOf), not comments.
//   L20  no Bearer / accessToken / find-generic-password / .credentials.json in mods/sh-usage/*.js or lib/usage-*.js
//   L21  in mods/sh-usage/*.js: no fetch( call, no curl in a string, no console. call
//   L22  writeTextFile only in mods/sh-usage/usage-host.js and lib/usage-history.js
//   L23  when lib/pace.js or lib/usage-limits.js exists, NOTICE and LICENSES/Apache-2.0.txt exist and NOTICE names both files
import { test } from "node:test";
import { createHash } from "node:crypto";
import { MAIN, fails, json, passes } from "./support/lint-fixture.js";

const mod = { "mods/sh-usage/mod.json": json({ name: "sh-usage" }) };
const inUsage = (src, file = "mods/sh-usage/usage-view.js") => ({ ...mod, [file]: MAIN + src + "\n" });
const inLib = (src, file = "lib/usage-source.js") => ({ [file]: src + "\n" });

test("U2f a clean fixture with a usage mod passes, so every failure below is the seeded fault", () => passes(inUsage("export const ok = 1;")));

// L20
test("U2f L20: Bearer, accessToken, find-generic-password and .credentials.json in code fail", () => {
  for (const src of [
    'export const h = { authorization: "Bearer " + t };',
    "export const t = (o) => o.accessToken;",
    'export const c = "find-generic-password";',
    'export const p = home + "/.credentials.json";',
  ]) {
    fails(inUsage(src), /L20/);
    fails(inLib(src), /L20/);
  }
});
test("U2f L20: a comment that names a credential word passes", () => {
  passes(inUsage("// never read the accessToken or a Bearer header\nexport const ok = 1;"));
  passes(inLib("// find-generic-password and .credentials.json are not used here\nexport const ok = 1;"));
});

// L21
test("U2f L21: fetch(, curl in a string and console. in a usage mod file fail", () => {
  fails(inUsage('export const go = () => fetch("https://x.test");'), /L21/);
  fails(inUsage('export const go = () => run("curl -s https://x.test");'), /L21/);
  fails(inUsage('export const go = () => console.log("x");'), /L21/);
});
test("U2f L21: a comment that names fetch, curl or console passes", () => {
  passes(inUsage("// we never fetch( or curl or console.log here\nexport const ok = 1;"));
});

// L22
test("U2f L22: writeTextFile in a usage mod file other than usage-host.js fails", () => {
  fails(inUsage('export const save = (w) => w.writeTextFile("x", "y");'), /L22/);
  fails(inUsage('import { writeTextFile } from "herdr";\nexport const save = writeTextFile;', "mods/sh-usage/usage-view.js"), /L22/);
});
test("U2f L22: writeTextFile in usage-host.js (the import) passes", () => {
  passes(inUsage('import { writeTextFile } from "herdr";\nexport const deps = { writeTextFile };', "mods/sh-usage/usage-host.js"));
});
test("U2f L22: a comment that names writeTextFile passes", () => {
  passes(inUsage("// only usage-host.js hands writeTextFile to saveSamples\nexport const ok = 1;"));
});

// L23
const PACE = { "lib/pace.js": "export const pace = 1;\n" };
const LIMITS = { "lib/usage-limits.js": 'import "./pace.js";\nexport const limits = 1;\n' };
const LICENSE = { "LICENSES/Apache-2.0.txt": "Apache License Version 2.0\n" };
test("U2f L23: lib/pace.js with no NOTICE fails", () => fails({ ...PACE, ...LICENSE }, /L23/));
test("U2f L23: lib/usage-limits.js with no license text fails", () => fails({ ...PACE, ...LIMITS, NOTICE: "lib/pace.js\nlib/usage-limits.js\n" }, /L23/));
test("U2f L23: a NOTICE that does not name usage-limits.js fails", () => fails({ ...PACE, ...LIMITS, ...LICENSE, NOTICE: "lib/pace.js\n" }, /L23/));
test("U2f L23: a NOTICE that does not name pace.js fails", () => fails({ ...PACE, ...LIMITS, ...LICENSE, NOTICE: "lib/usage-limits.js\n" }, /L23/));
test("U2f L23: NOTICE naming both files and the license text pass", () => {
  passes({ ...PACE, ...LIMITS, ...LICENSE, NOTICE: "lib/pace.js\nlib/usage-limits.js\n" });
});
test("U2f L23: with neither file in lib, no NOTICE is needed", () => passes({}));

// m4 additions
test("U2f L22: deps.writeTextFile in usage-history.js (the one call, lib and mod copy) passes", () => {
  const src = "export const saveSamples = (deps, text) => deps.writeTextFile(HISTORY_REL, text);\nconst HISTORY_REL = 'h.json';";
  passes({ ...mod, "mods/sh-usage/usage-history.js": src + "\n", "lib/usage-history.js": src + "\n" });
});
test("U2f L20/L21: an unchanged usage.js copy listed in upstream.json may hold accessToken and fetch", () => {
  const text = 'export const t = (o) => o.accessToken;\nexport const go = () => fetch("https://x.test");\n';
  const sha = createHash("sha256").update(text).digest("hex");
  passes({ ...mod, "lib/usage.js": text, "mods/sh-usage/usage.js": text, "scripts/upstream.json": json({ "usage.js": sha }) });
});
test("U2f L20: a changed usage.js copy (sha differs) with accessToken fails", () => {
  const text = 'export const t = (o) => o.accessToken;\n';
  const sha = createHash("sha256").update(text).digest("hex");
  fails({ ...mod, "lib/usage.js": text, "mods/sh-usage/usage.js": text + "// edited\nexport const x = (o) => o.accessToken;\n", "scripts/upstream.json": json({ "usage.js": sha }) }, /L20/);
});
