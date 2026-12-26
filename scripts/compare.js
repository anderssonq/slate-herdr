// Compares the installed layout with the repo layout (AC-FND-11): same content, keys sorted (the same as `jq -S`).
// `sh-rail` rewrites the glass fields of the installed copy when the appearance changes, so they are set to one
// value before the compare: the `background` of the 4 glass nodes and the root `border` (ADR-0004).
// Usage: node scripts/compare.js [installed-layout-path]. Exit 0 equal, 1 different, 2 a file is missing.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const GLASS_IDS = ["sidebar", "work", "side-panel", "rail"];
const GLASS = "<glass>";
const repoPath = new URL("../layouts/slate-herdr.json", import.meta.url).pathname;
const home = process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app");
const installedPath = process.argv[2] ?? join(home, "layouts", "slate-herdr.json");

const sorted = (v) => {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])]));
  return v;
};
const normalize = (tree) => {
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (GLASS_IDS.includes(n.id) && "background" in n) n.background = GLASS;
    // The page of the Browser is in the installed layout only while it is open.
    if (n.id === "browser") n.children = n.children.filter((c) => c.id !== "browser-page");
    for (const c of [...(Array.isArray(n.children) ? n.children : []), ...(Array.isArray(n.floating) ? n.floating : [])]) walk(c);
  };
  walk(tree);
  if ("border" in tree) tree.border = GLASS;
  return sorted(tree);
};
const load = (p) => {
  try { return normalize(JSON.parse(readFileSync(p, "utf8"))); }
  catch (e) { console.error(`${p}: ${e.message}`); process.exit(2); }
};

const diffs = [];
const diff = (a, b, path) => {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  const object = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (object(a) && object(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], `${path}.${k}`);
  } else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    a.forEach((x, i) => diff(x, b[i], `${path}[${i}]`));
  } else {
    diffs.push(`${path}: installed ${JSON.stringify(a) ?? "missing"} vs repo ${JSON.stringify(b) ?? "missing"}`);
  }
};
const installed = load(installedPath), repo = load(repoPath);
// R77: the installed footer is sh-usage (another branch) while the repo footer stays sheet-side. Only that one value is accepted.
const footer = (n) => (n?.id === "sidebar-footer" ? n : (Array.isArray(n?.children) ? n.children : []).map(footer).find(Boolean));
let accepted = null;
const fi = footer(installed), fr = footer(repo);
if (fi?.content?.mod === "sh-usage" && fr?.content?.mod === "sheet-side") {
  accepted = "sidebar-footer content.mod: installed sh-usage vs repo sheet-side";
  fi.content.mod = fr.content.mod = "<accepted R77>";
}
diff(installed, repo, "$");

if (diffs.length) {
  console.error(`installed layout differs from the repo layout (${diffs.length}):\n${diffs.map((d) => `  ${d}`).join("\n")}`);
  process.exit(1);
}
if (accepted) console.log(`accepted (R77): ${accepted}`);
console.log("compare ok: installed layout equals the repo layout (glass fields ignored)");
