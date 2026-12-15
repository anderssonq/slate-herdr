// D1 (R93, ADR-0017) AC-D1-ICON-1 to 4: the Material icon lookup of lib/file-icons.js (pure; it imports lib/icon-map.js) and the
// assets it points at. Contract of the code author (plan "D1.2 Contracts", lib/file-icons.js):
//   ICON_PX = 16, ICON_DIR = "mods/sh-files/icons", IGNORED_OPACITY = 0.45
//   fileIconName(name, parent, dark)          -> icon name; order: "<parent>/<name>", "<name>", each extension from the longest, then "file";
//                                                lower case; light: the light table first, then the dark one; a non-string name gives "file"
//   folderIconName(name, parent, open, dark)  -> closed = table or "folder"; open = OPEN[closed] or "<closed>-open"
//   iconFor({ name, parent, dir, open, dark }) -> "mods/sh-files/icons/<icon>.svg"
//   allIconNames()                            -> every name the table can return, sorted, no doubles
//   iconsOn(modules)                          -> true only for an array that holds "files"
// The svg files, LICENSES/material-icon-theme-MIT.txt and NOTICE are checked against the tables of lib/icon-map.js read directly,
// so a gap in allIconNames() cannot hide a missing file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as map from "../lib/icon-map.js";

const repo = new URL("../", import.meta.url);
const iconsDir = new URL("mods/sh-files/icons/", repo);

async function icons() {
  try { return await import(new URL("lib/file-icons.js", repo)); } catch (e) { throw new Error(`cannot load lib/file-icons.js: ${e.message}`); }
}
const fn = (lib, name) => {
  assert.equal(typeof lib[name], "function", `lib/file-icons.js exports ${name}`);
  return lib[name];
};

// ---- AC-D1-ICON-1: files ----

test("AC-D1-ICON-1 constants: 16 px, the icon folder of Files, 45 % opacity for an ignored row", async () => {
  const lib = await icons();
  assert.equal(lib.ICON_PX, 16);
  assert.equal(lib.ICON_DIR, "mods/sh-files/icons");
  assert.equal(lib.IGNORED_OPACITY, 0.45);
});

test("AC-D1-ICON-1 a full name wins over its extension (package.json is nodejs, not json)", async () => {
  const fileIconName = fn(await icons(), "fileIconName");
  assert.equal(fileIconName("package.json", null, true), "nodejs");
  assert.equal(fileIconName("notes.json", null, true), "json");
  assert.equal(fileIconName(".gitignore", null, true), "git");
});

test("AC-D1-ICON-1 the longest extension first: a.d.ts is typescript-def, a.ts is typescript, a.js is javascript", async () => {
  const fileIconName = fn(await icons(), "fileIconName");
  assert.equal(fileIconName("a.d.ts", null, true), "typescript-def");
  assert.equal(fileIconName("a.ts", null, true), "typescript");
  assert.equal(fileIconName("a.js", null, true), "javascript");
  assert.equal(fileIconName("a.b.c.ts", null, true), "typescript", "no entry for b.c.ts or c.ts: the last extension is used");
  assert.equal(fileIconName("a.tar.gz", null, true), "zip");
});

test("AC-D1-ICON-1 parent folder + full name comes first (.github/funding.yml), and another parent or none falls to the extension", async () => {
  const fileIconName = fn(await icons(), "fileIconName");
  assert.equal(fileIconName("funding.yml", ".github", true), "github-sponsors");
  assert.equal(fileIconName("funding.yml", "src", true), "yaml");
  assert.equal(fileIconName("funding.yml", null, true), "yaml");
  assert.equal(fileIconName("babelrc", ".config", true), "babel");
  assert.equal(fileIconName("babelrc", "src", true), "file", "no entry for the bare name outside .config");
});

test("AC-D1-ICON-1 case does not matter: README.MD is readme.md, A.D.TS is a.d.ts, the parent too", async () => {
  const fileIconName = fn(await icons(), "fileIconName");
  assert.equal(fileIconName("README.MD", null, true), fileIconName("readme.md", null, true));
  assert.equal(fileIconName("README.MD", null, true), "readme");
  assert.equal(fileIconName("A.D.TS", null, true), "typescript-def");
  assert.equal(fileIconName("FUNDING.YML", ".GitHub", true), "github-sponsors");
});

test("AC-D1-ICON-1 a dotfile with no entry, a name with no extension and an unknown extension get the default file icon", async () => {
  const fileIconName = fn(await icons(), "fileIconName");
  assert.equal(fileIconName(".unknownrc", null, true), "file");
  assert.equal(fileIconName("zzznoextension", null, true), "file");
  assert.equal(fileIconName("a.zzzunknownext", null, true), "file");
  assert.equal(map.FILE, "file");
});

test("AC-D1-ICON-1 never throws: empty, odd and non-string names give the default icon", async () => {
  const fileIconName = fn(await icons(), "fileIconName");
  for (const name of ["", ".", "..", "a.", ".a.", "a..b", " ", "\n", "\0", "é.ts", null, undefined, 5, {}, [], true]) {
    for (const parent of [null, undefined, "", "src", 7]) {
      for (const dark of [true, false]) {
        let got;
        assert.doesNotThrow(() => { got = fileIconName(name, parent, dark); }, `name ${JSON.stringify(name)}`);
        assert.equal(typeof got, "string", `name ${JSON.stringify(name)} gives a string`);
      }
    }
  }
  for (const name of [null, undefined, 5, {}, [], true]) assert.equal(fileIconName(name, null, true), "file");
});

// ---- AC-D1-ICON-2: folders ----

test("AC-D1-ICON-2 a known folder name has its own icon (src, node_modules), closed and open", async () => {
  const folderIconName = fn(await icons(), "folderIconName");
  assert.equal(folderIconName("src", null, false, true), "folder-src");
  assert.equal(folderIconName("src", null, true, true), "folder-src-open");
  assert.equal(folderIconName("node_modules", null, false, true), "folder-node");
  assert.equal(folderIconName("node_modules", null, true, true), "folder-node-open");
});

test("AC-D1-ICON-2 another name shows the default folder: closed folder, open folder-open", async () => {
  const folderIconName = fn(await icons(), "folderIconName");
  assert.equal(folderIconName("zzz-no-such-folder", null, false, true), "folder");
  assert.equal(folderIconName("zzz-no-such-folder", null, true, true), "folder-open");
  assert.equal(folderIconName("", null, false, true), "folder");
});

test("AC-D1-ICON-2 case does not matter and the parent folder is used for the .github entries", async () => {
  const folderIconName = fn(await icons(), "folderIconName");
  assert.equal(folderIconName("SRC", null, false, true), "folder-src");
  assert.equal(folderIconName("workflows", ".github", false, true), "folder-gh-workflows");
  assert.equal(folderIconName("workflows", "src", false, true), "folder");
});

test("AC-D1-ICON-2 never throws: a non-string name gives the default folder", async () => {
  const folderIconName = fn(await icons(), "folderIconName");
  for (const name of [null, undefined, 5, {}, []]) {
    assert.doesNotThrow(() => folderIconName(name, null, false, true));
    assert.equal(folderIconName(name, null, false, true), "folder");
    assert.equal(folderIconName(name, null, true, false), "folder-open");
  }
});

test("AC-D1-ICON-2 iconFor gives the path of the svg for a file, a closed folder and an open folder", async () => {
  const iconFor = fn(await icons(), "iconFor");
  assert.equal(iconFor({ name: "a.ts", parent: null, dir: false, open: false, dark: true }), "mods/sh-files/icons/typescript.svg");
  assert.equal(iconFor({ name: "package.json", parent: "src", dir: false, open: false, dark: true }), "mods/sh-files/icons/nodejs.svg");
  assert.equal(iconFor({ name: "src", parent: null, dir: true, open: false, dark: true }), "mods/sh-files/icons/folder-src.svg");
  assert.equal(iconFor({ name: "src", parent: null, dir: true, open: true, dark: true }), "mods/sh-files/icons/folder-src-open.svg");
  assert.equal(iconFor({ name: "zzz", parent: null, dir: true, open: true, dark: true }), "mods/sh-files/icons/folder-open.svg");
  assert.equal(iconFor({ name: "zzz", parent: null, dir: false, open: false, dark: true }), "mods/sh-files/icons/file.svg");
  assert.equal(iconFor({ name: "funding.yml", parent: ".github", dir: false, open: false, dark: true }), "mods/sh-files/icons/github-sponsors.svg");
});

test("AC-D1-ICON-2 an open flag on a file changes nothing", async () => {
  const iconFor = fn(await icons(), "iconFor");
  assert.equal(iconFor({ name: "a.ts", parent: null, dir: false, open: true, dark: true }), iconFor({ name: "a.ts", parent: null, dir: false, open: false, dark: true }));
});

// ---- AC-D1-ICON-3: light appearance ----

test("AC-D1-ICON-3 light: a name, an extension and a folder with a light variant use it; dark uses the plain icon", async () => {
  const lib = await icons();
  const fileIconName = fn(lib, "fileIconName"), folderIconName = fn(lib, "folderIconName");
  assert.equal(fileIconName(".autorc", null, false), "auto_light");
  assert.equal(fileIconName(".autorc", null, true), "auto");
  assert.equal(fileIconName("logo.ai", null, false), "adobe-illustrator_light");
  assert.equal(fileIconName("logo.ai", null, true), "adobe-illustrator");
  assert.equal(folderIconName(".cursor", null, false, false), "folder-cursor_light");
  assert.equal(folderIconName(".cursor", null, false, true), "folder-cursor");
  assert.equal(folderIconName(".cursor", null, true, false), "folder-cursor-open_light");
  assert.equal(folderIconName(".cursor", null, true, true), "folder-cursor-open");
});

test("AC-D1-ICON-3 light: an icon with no light variant uses the same file as dark", async () => {
  const lib = await icons();
  const fileIconName = fn(lib, "fileIconName"), folderIconName = fn(lib, "folderIconName");
  for (const name of ["a.ts", "package.json", "a.d.ts", "README.md", "zzz.unknown", ".unknownrc"]) assert.equal(fileIconName(name, null, false), fileIconName(name, null, true), name);
  for (const [name, open] of [["src", false], ["src", true], ["node_modules", false], ["zzz", false], ["zzz", true]]) {
    assert.equal(folderIconName(name, null, open, false), folderIconName(name, null, open, true), `${name} ${open}`);
  }
});

test("AC-D1-ICON-3 every light entry of the table is used in light, none of them is ever used in dark", async () => {
  const lib = await icons();
  const fileIconName = fn(lib, "fileIconName"), folderIconName = fn(lib, "folderIconName");
  const light = (table) => Object.entries(table).filter(([k]) => !k.includes("/"));
  for (const [key, icon] of light(map.LIGHT.names)) {
    assert.equal(fileIconName(key, null, false), icon, `light name ${key}`);
    assert.doesNotMatch(fileIconName(key, null, true), /_light$/, `dark name ${key}`);
  }
  for (const [key, icon] of light(map.LIGHT.exts)) {
    const name = `x.${key}`;
    // A full-name entry for "x.<ext>" is not in the tables; a longer extension would win, so only the plain case is exact.
    if (!key.includes(".")) assert.equal(fileIconName(name, null, false), icon, `light ext ${key}`);
    assert.doesNotMatch(fileIconName(name, null, true), /_light$/, `dark ext ${key}`);
  }
  for (const [key, icon] of light(map.LIGHT.folders)) {
    assert.equal(folderIconName(key, null, false, false), icon, `light folder ${key}`);
    assert.doesNotMatch(folderIconName(key, null, false, true), /_light$/, `dark folder ${key}`);
    assert.doesNotMatch(folderIconName(key, null, true, true), /_light$/, `dark open folder ${key}`);
  }
});

test("AC-D1-ICON-3 dark never returns a light variant for any name, extension or folder of the tables", async () => {
  const lib = await icons();
  const fileIconName = fn(lib, "fileIconName"), folderIconName = fn(lib, "folderIconName");
  const bad = [];
  for (const key of Object.keys(map.NAMES)) if (!key.includes("/") && /_light$/.test(fileIconName(key, null, true))) bad.push(`name ${key}`);
  for (const key of Object.keys(map.EXTS)) if (/_light$/.test(fileIconName(`x.${key}`, null, true))) bad.push(`ext ${key}`);
  for (const key of Object.keys(map.FOLDERS)) {
    if (key.includes("/")) continue;
    for (const open of [false, true]) if (/_light$/.test(folderIconName(key, null, open, true))) bad.push(`folder ${key} ${open}`);
  }
  assert.deepEqual(bad, []);
});

// ---- iconsOn, allIconNames ----

test("AC-D1-ICON-4 iconsOn is true only for an array that holds files (ADR-0017)", async () => {
  const iconsOn = fn(await icons(), "iconsOn");
  assert.equal(iconsOn(["files", "search", "changes"]), true);
  assert.equal(iconsOn(["files"]), true);
  assert.equal(iconsOn(["search", "changes", "git", "vault"]), false);
  assert.equal(iconsOn([]), false);
  for (const bad of ["files", undefined, null, 1, {}, { includes: () => true }]) assert.equal(iconsOn(bad), false, String(bad));
});

test("AC-D1-ICON-4 allIconNames is an array of strings, sorted, with no doubles, and holds both defaults", async () => {
  const names = fn(await icons(), "allIconNames")();
  assert.ok(Array.isArray(names));
  assert.ok(names.every((n) => typeof n === "string" && n.length > 0));
  assert.deepEqual(names, [...names].sort(), "sorted");
  assert.equal(new Set(names).size, names.length, "no doubles");
  assert.ok(names.includes("file") && names.includes("folder") && names.includes("folder-open"));
});

// ---- AC-D1-ICON-4: the tables, read directly ----

// Every name the table can return, computed here from lib/icon-map.js alone.
function tableNames() {
  const all = new Set([map.FILE, map.FOLDER]);
  for (const t of [map.NAMES, map.EXTS, map.FOLDERS]) for (const v of Object.values(t)) all.add(v);
  for (const t of Object.values(map.LIGHT)) for (const v of Object.values(t)) all.add(v);
  for (const closed of new Set([map.FOLDER, ...Object.values(map.FOLDERS), ...Object.values(map.LIGHT.folders)])) all.add(map.OPEN[closed] ?? `${closed}-open`);
  for (const v of Object.values(map.OPEN)) all.add(v);
  return [...all].sort();
}

test("AC-D1-ICON-4 every icon the tables of lib/icon-map.js can return has its svg in mods/sh-files/icons", () => {
  const missing = tableNames().filter((n) => !existsSync(new URL(`${n}.svg`, iconsDir))).map((n) => `mods/sh-files/icons/${n}.svg`);
  assert.deepEqual(missing, [], `missing icon files:\n${missing.join("\n")}`);
});

test("AC-D1-ICON-4 allIconNames covers every icon the tables can return (no name left out)", async () => {
  const listed = new Set(fn(await icons(), "allIconNames")());
  const left = tableNames().filter((n) => !listed.has(n));
  assert.deepEqual(left, [], `allIconNames leaves out: ${left.join(", ")}`);
});

test("AC-D1-ICON-4 every name of allIconNames() has its svg; each missing file is named", async () => {
  const missing = fn(await icons(), "allIconNames")().filter((n) => !existsSync(new URL(`${n}.svg`, iconsDir))).map((n) => `mods/sh-files/icons/${n}.svg`);
  assert.deepEqual(missing, [], `missing icon files:\n${missing.join("\n")}`);
});

test("AC-D1-ICON-4 the icon path of every file and folder row exists (iconFor of every table key, light and dark, open and closed)", async () => {
  const iconFor = fn(await icons(), "iconFor");
  const missing = new Set();
  const check = (args) => { const p = iconFor(args); if (!existsSync(new URL(p, repo))) missing.add(p); };
  for (const dark of [true, false]) {
    for (const key of Object.keys(map.NAMES)) if (!key.includes("/")) check({ name: key, parent: null, dir: false, open: false, dark });
    for (const key of Object.keys(map.EXTS)) check({ name: `x.${key}`, parent: null, dir: false, open: false, dark });
    for (const key of Object.keys(map.FOLDERS)) if (!key.includes("/")) for (const open of [false, true]) check({ name: key, parent: null, dir: true, open, dark });
  }
  assert.deepEqual([...missing], [], `missing icon files:\n${[...missing].join("\n")}`);
});

test("AC-D1-ICON-4 the icon folder holds svg files only and the set has the 1256 files of Material Icon Theme 5.40.0", async () => {
  const { readdirSync } = await import("node:fs");
  const files = readdirSync(iconsDir);
  assert.ok(files.every((f) => f.endsWith(".svg")), "only svg files");
  assert.equal(files.length, 1256);
  assert.equal(map.VERSION, "5.40.0");
});

test("AC-D1-ICON-4 LICENSES/material-icon-theme-MIT.txt exists and is the MIT license of the set", () => {
  const file = new URL("LICENSES/material-icon-theme-MIT.txt", repo);
  assert.ok(existsSync(file), "LICENSES/material-icon-theme-MIT.txt is missing");
  const text = readFileSync(file, "utf8");
  assert.match(text, /MIT License/);
  assert.match(text, /Material Extensions/);
  assert.match(text, /Permission is hereby granted, free of charge/);
});

test("AC-D1-ICON-4 NOTICE names the icon set, its license file, herdr-powertools and its commit", () => {
  const text = readFileSync(new URL("NOTICE", repo), "utf8");
  assert.match(text, /Material Icon Theme 5\.40\.0/);
  assert.match(text, /LICENSES\/material-icon-theme-MIT\.txt/);
  assert.match(text, /herdr-powertools/);
  assert.match(text, /2ea33a149f09506cf113e819321f73fb19b4bb74/);
  assert.match(text, /mods\/sh-files\/icons/);
});
