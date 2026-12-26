// Checks the package before a release (plan section 3.5, rules L1 to L15). Run it from the repo root:
// `node scripts/lint.js`. Exit 1 and one line per fault ("<relative file>: <fault>") when something is wrong.
// The root is the folder above this script, so a copy of it in a fixture repo lints that fixture.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const errors = [];
const SKIP = [".git", "node_modules", ".kit-backup", ".spec", "_to_delete"];
const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (SKIP.includes(n)) return [];
  // Local agent settings, never published: only a real top-level folder is skipped (not a file, not a link).
  if (p === join(root, ".claude") && lstatSync(p).isDirectory()) return [];
  return statSync(p).isDirectory() ? files(p) : [p];
});
const all = files(root).filter((p) => !p.endsWith("jsconfig.json"));
const rel = (p) => relative(root, p);
const fail = (p, msg) => errors.push(`${rel(p)}: ${msg}`);
const textOf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const at = (r) => join(root, r);
const list = (dir) => { try { return readdirSync(join(root, dir)); } catch { return []; } };

// ---- L1: every .js passes a syntax check (as an ES module), every .json parses ----
for (const p of all.filter((p) => p.endsWith(".js"))) {
  try { execFileSync(process.execPath, ["--check", "--input-type=module"], { input: readFileSync(p), stdio: "pipe" }); }
  catch (e) { fail(p, `syntax error: ${String(e.stderr).trim().split("\n").slice(0, 6).join(" | ")}`); }
}
const json = {};
for (const p of all.filter((p) => p.endsWith(".json"))) {
  try { json[rel(p)] = JSON.parse(readFileSync(p, "utf8")); }
  catch (e) { fail(p, `invalid JSON: ${e.message}`); }
}

// ---- Mods that exist here or ship with Herdr ----
const ours = list("mods");
const shipped = ["agents", "changes", "confirm", "files", "help", "machine-add", "menu", "new-menu", "pane", "peek", "picker", "prompt", "sheet-pane", "sheet-side", "sheet-tabs", "spaces", "tabs", "terminals-bar", "terminals-pane", "toast", "workspace-chrome", "workspace-status", "worktree"];
const known = (m) => ours.includes(m) || shipped.includes(m);

// ---- L2, L3, L4: layouts ----
const layouts = Object.entries(json).filter(([p]) => /^layouts\/[^/]+\.json$/.test(p));
const nodesOf = (n, out = []) => {
  if (!n || typeof n !== "object") return out;
  out.push(n);
  for (const c of [...(Array.isArray(n.children) ? n.children : []), ...(Array.isArray(n.floating) ? n.floating : [])]) nodesOf(c, out);
  return out;
};
const modRefs = (v, parent, out = []) => {
  if (Array.isArray(v)) v.forEach((x) => modRefs(x, parent, out));
  else if (v && typeof v === "object") {
    if (parent === "content" && typeof v.mod === "string") out.push(v.mod);
    for (const [k, x] of Object.entries(v)) modRefs(x, k, out);
  }
  return out;
};
for (const [p, l] of layouts) {
  const file = at(p);
  const nodes = nodesOf(l);
  const ids = new Set();
  for (const n of nodes) {
    if (typeof n.id !== "string") continue;
    if (ids.has(n.id)) fail(file, `duplicate node id "${n.id}" (ids must be unique)`);
    ids.add(n.id);
  }
  for (const [key, o] of Object.entries(l.options ?? {})) {
    if (!/^[a-z_][a-z0-9_]*$/.test(key)) fail(file, `option key "${key}" must match ^[a-z_][a-z0-9_]*$`);
    const choices = Array.isArray(o?.choices) ? o.choices : null;
    if (!choices || choices.length < 2 || choices.length > 6) fail(file, `option "${key}": choices must be 2 to 6 (got ${choices ? choices.length : "none"})`);
    else if (!choices.some((c) => c?.value === o.default)) fail(file, `option "${key}": default ${JSON.stringify(o.default)} is not one of the choice values`);
    for (const [value, patch] of Object.entries(o?.set ?? {})) {
      for (const id of Object.keys(patch ?? {})) if (!ids.has(id)) fail(file, `option "${key}": set "${value}" names unknown node id "${id}"`);
    }
  }
  for (const m of new Set(modRefs(l))) if (!known(m)) fail(file, `mod ${m} is used but not in mods/ nor shipped by Herdr`);
  const themes = typeof l.theme === "string" ? [l.theme] : Object.values(l.theme ?? {});
  for (const t of themes) if (typeof t === "string" && !json[`themes/${t}.json`]) fail(file, `theme ${t} has no themes/${t}.json`);
  if (l.preview != null && !existsSync(at(String(l.preview)))) fail(file, `preview ${l.preview} does not exist`);
}
// keys.json: `<mod>.<command>` and `mod.open:<name>` name a mod that exists.
const builtin = ["space", "agent", "tab", "pane", "layout", "app", "terminal", "window"];
for (const [section, actions] of Object.entries(json["keys.json"] ?? {})) for (const [key, a] of Object.entries(actions ?? {})) {
  const open = /^mod\.open:(.+)$/.exec(a);
  const m = /^([a-z0-9-]+)\.[a-z0-9-]+$/.exec(a);
  if (open && !known(open[1])) errors.push(`keys.json: ${section} ${key}: mod.open:${open[1]} names a mod that is not in mods/ nor shipped by Herdr`);
  else if (!open && m && !builtin.includes(m[1]) && m[1] !== "mod" && !known(m[1])) errors.push(`keys.json: ${section} ${key}: mod ${m[1]} is not in mods/ nor shipped by Herdr`);
}

// ---- L4: theme files: #rrggbb only (Herdr refuses alpha there) and 16 ANSI colors ----
const hex = /^#[0-9a-f]{6}$/i;
for (const [p, t] of Object.entries(json).filter(([p]) => p.startsWith("themes/"))) {
  for (const k of ["background", "foreground", "selection"]) if (!hex.test(t[k] ?? "")) fail(at(p), `${k} must be #rrggbb`);
  if (!Array.isArray(t.ansi) || t.ansi.length !== 16 || !t.ansi.every((c) => hex.test(c))) fail(at(p), "ansi must be 16 #rrggbb colors");
  for (const [k, c] of Object.entries(t.colors ?? {})) if (!hex.test(c)) fail(at(p), `colors.${k} must be #rrggbb (no alpha)`);
}

// ---- Source files of the own mods (and the lib/ files for the purity rule) ----
const modFiles = all.filter((p) => rel(p).startsWith("mods/"));
const modJs = modFiles.filter((p) => p.endsWith(".js"));
const libFiles = list("lib").filter((n) => n.endsWith(".js"));
const CLONES = ["sh-tabs", "sh-side"];
const modOf = (p) => rel(p).split("/")[1];
const base = (p) => p.split("/").pop();

// ---- L6: shared copies ----
for (const p of modFiles) {
  const name = base(p);
  if (name === "main.js" || name === "mod.json") continue;
  const r = rel(p);
  const inIcons = name.endsWith(".svg") && r.split("/").length === 3 && existsSync(at(`lib/icons/${name}`));
  const canonical = libFiles.includes(name) && r.split("/").length === 3 ? textOf(at(`lib/${name}`)) : inIcons ? textOf(at(`lib/icons/${name}`)) : null;
  if (canonical !== null && readFileSync(p, "utf8") !== canonical) fail(p, `differs from lib/${inIcons ? "icons/" : ""}${name} (copy it with cp)`);
}
const byName = new Map();
for (const p of modJs.filter((p) => rel(p).split("/").length === 3 && !CLONES.includes(modOf(p)) && base(p) !== "main.js")) {
  byName.set(base(p), [...(byName.get(base(p)) ?? []), p]);
}
for (const [name, ps] of byName) {
  if (ps.length >= 2 && !libFiles.includes(name)) for (const p of ps) fail(p, `${name} is in ${ps.length} mods but not in lib/ (move the canonical copy to lib/)`);
}
const upstream = json["scripts/upstream.json"];
if (!upstream && existsSync(at("lib"))) errors.push("scripts/upstream.json: missing or invalid (the upstream hashes of the lib/ copies)");
for (const [name, want] of Object.entries(upstream ?? {})) {
  const text = textOf(at(`lib/${name}`));
  if (text === null) errors.push(`scripts/upstream.json: lib/${name} is listed but missing`);
  else if (createHash("sha256").update(text).digest("hex") !== want) errors.push(`lib/${name}: differs from its upstream copy (restore the original file)`);
}

// ---- Per-line guards on the mod sources ----
// Comments are not code: whole-line and trailing comments are dropped before the code rules (not before L15).
const codeOf = (line) => line.replace(/\/\*.*?\*\//g, "").replace(/^\s*(\/\/|\*|\/\*).*$/, "").replace(/\s\/\/.*$/, "");
const names = (text) => [...text.matchAll(/"([a-z][a-z0-9_]*)"/g)].map((m) => m[1]);
const tokensText = textOf(at("lib/tokens.js")) ?? "";
const colorsDecl = /COLORS\s*=\s*\[([^\]]*)\]/.exec(tokensText);
const COLORS = new Set(colorsDecl ? names(colorsDecl[1]) : ["canvas", "chrome", "surface", "popover", "raised", "hover", "selected", "border", "input", "muted", "dim", "accent", "accent_foreground", "solid", "solid_foreground", "ring", "working", "blocked", "done", "idle", "unknown", "foreground", "selection", "cursor"]);
const DIFF_NAMES = ["diff_add", "diff_del", "diff_add_bg", "diff_del_bg"];
const DIFF_FILES = ["mods/sh-changes/changes-diff-view.js", "mods/sh-git/git-detail-view.js"];
const LINK_FILES = ["mods/sh-vault/palette.js", "mods/sh-vault/vault-reader-view.js"];
// The literals the two shipped clones carry (U4): nothing else may hold a hex.
const ALLOWED_HEX = {
  "mods/sh-tabs/main.js": ["#000000", "#ffffff"],
  "mods/sh-side/spaces.js": ["#1b8a7e", "#c8653a", "#3f74d9", "#7461e0", "#2f8f55", "#c24f84", "#1b1b1b", "#ffffff"],
};
// The lib files that talk to Herdr or gpui (L14 lets them import the host); every other lib file stays pure.
const HOST_LIB = ["ui.js", "io.js", "browser-link.js", "vault-io.js", "note-fs.js", "menu-view.js", "full.js", "worktree-bar.js", "motion.js"];
const pure = (r) => {
  const name = base(r);
  if (r.startsWith("lib/")) return !HOST_LIB.includes(name);
  if (name.endsWith("-model.js") || ["search.js", "commit.js", "badge.js", "palette.js"].includes(name)) return true;
  return libFiles.includes(name) && !HOST_LIB.includes(name);
};
// L16: the module mods draw every button through Button of their ui.js copy (ADR-0006). The rail and the clones are outside.
const MODULE_MODS = ["sh-files", "sh-search", "sh-changes", "sh-git", "sh-vault", "sh-replace", "sh-subagents", "sh-browser"];
const clickable = /\.id\(|\.on_click\(/;
const roundLine = /\.rounded_full\(\)/;
const heightLiteral = /\.h\((\d+(?:\.\d+)?)\)/;
const hostImport = /\bfrom\s*["'](herdr|gpui-kit|gpui-base)["']|\bimport\s*["'](herdr|gpui-kit|gpui-base)["']/;
const importPath = /\b(?:from|import)\s*\(?\s*["'`]([^"'`]+)["'`]/g;
const layoutSet = /layout\.set\b/;
const stateName = /["'`\/]\.state\b/;
const sendCall = /terminal\.send\w*|\bhc send\b|\bsend\s*:|["'`]enter["'`]|\btask\s*:/i;
const force = /--force(?:-with-lease)?\b/;
const shortForce = /(?:["'`]|\s)-f(?=["'`\s,)\]]|$)/;
const gitFlags = /--amend\b|--no-verify\b|--allow-empty\b/;
const commitAll = /\bcommit\s+-a\w*\b|["'`]commit["'`]\s*,\s*["'`]-a\w*["'`]/;
// L12 targets delete calls and commands, not the bare word (an event type or a label passes).
const destructive = [
  /(?<![\w$])(?:rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync)\s*\(/,
  /\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|run)\s*\(\s*["'`](?:[\w.\/-]*\/)?(?:rm|rmdir|unlink)["'`]/,
  // An argv array that starts with the command: a data list of plain words (["unlink", "rename"]) passes.
  /\[\s*["'`](?:[\w.\/-]*\/)?(?:rm|rmdir|unlink)["'`]\s*,(?!\s*["'`][A-Za-z]\w*["'`]\s*[,\]])/,
  /["'`](?:[^"'`\n]*[\s;&|(])?(?:rm|rmdir|unlink)\s+["'$\/\w{-]/,
];
const fsPromises = /fs\/promises/;
const findDelete = /["'`](?:[^"'`\n]*\s)?-delete\b/;
const paintPath = /(?<!globalThis\.)\bwindow\.paint_path/;
const quickjs = [/(?<![\w$])(structuredClone)\s*\(/, /(?<![\w$.])(Intl)\./, /(?<![\w$])(localeCompare)\s*\(/];
const themeName = /(?<![\w$.])(?:t|theme\(\))\.([A-Za-z_]\w*)(?!\s*\()/g;
const dropped = ["background", "red", "green", "yellow", "success", "danger", "warning", "error"];

// R12: in the two clones, a line byte-identical to a line of the shipped original (same file name) is exempt from L5 (alpha glue) and L10 only.
const unchanged = (p) => {
  const want = upstream?.[base(p)];
  const text = textOf(p);
  return typeof want === "string" && text !== null && createHash("sha256").update(text).digest("hex") === want;
};
const SHIPPED = { "sh-tabs": "sheet-tabs", "sh-side": "sheet-side" };
const shippedLines = (p) => {
  const orig = SHIPPED[modOf(p)];
  const text = orig ? textOf(join(process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app"), "mods", orig, base(p))) : null;
  return new Set(text === null ? [] : text.split("\n"));
};

for (const p of [...modJs, ...all.filter((p) => rel(p).startsWith("scripts/") && p.endsWith(".js"))]) {
  const r = rel(p);
  const inMod = r.startsWith("mods/");
  const copy = inMod && unchanged(p);
  const shippedSet = inMod ? shippedLines(p) : new Set();
  const allowed = new Set((ALLOWED_HEX[r] ?? []).map((h) => h.toLowerCase()));
  readFileSync(p, "utf8").split("\n").forEach((line, i) => {
    const code = codeOf(line);
    const shippedLine = shippedSet.has(line);
    const f = (msg) => fail(p, `line ${i + 1}: ${msg}`);
    // L8: no layout.set (it rewrites the file and deletes the saved clicks), no write to the layout state folder.
    if (layoutSet.test(code)) f(["layout", "set"].join(".") + " is forbidden (it deletes the saved clicks, AC-FND-12): use select, show, hide, resize or toggle");
    if (stateName.test(code)) f("a string names " + ["", "state"].join(".") + ": mods and scripts never touch the layout state folder (AC-FND-12)");
    if (!inMod) return;
    const codeR = copy ? "" : code; // R20: an unchanged upstream copy skips L5, L9, L10, L11, L12
    // L5: no hex literal and no alpha glued to a color string (tokens.js holds the base values).
    if (base(p) !== "tokens.js") {
      for (const lit of codeR.match(/#[0-9a-f]{6}(?:[0-9a-f]{2})?(?![0-9a-f])/gi) ?? []) {
        if (!allowed.has(lit.toLowerCase())) f(`hex literal ${lit} (derive it from theme() / tokens.js)`);
      }
      for (const lit of codeR.match(/(?<![\w&])#[0-9a-f]{3,4}(?![0-9a-f])/gi) ?? []) f(`short hex literal ${lit} (derive it from theme() / tokens.js)`);
      if (!shippedLine && /\+\s*["'][0-9a-f]{2}["']|\}[0-9a-f]{2}(?![0-9a-z_])|\.concat\(\s*["'][0-9a-f]{2}["']/i.test(codeR)) f("alpha glued to a color string (use alpha() from tokens.js)");
    }
    // L7: no import that leaves the mod folder.
    for (const m of code.matchAll(importPath)) {
      if (m[1].startsWith("../") || m[1].startsWith("/") || /(^|\/)mods\//.test(m[1])) f(`import "${m[1]}" leaves the mod folder (copy the file into the mod instead)`);
    }
    // L9: closed color names.
    for (const m of codeR.matchAll(themeName)) {
      const n = m[1];
      if (n === "link") { if (!LINK_FILES.includes(r)) f("color name link is only for mods/sh-vault/palette.js and vault-reader-view.js"); }
      else if (DIFF_NAMES.includes(n)) { if (!DIFF_FILES.includes(r)) f(`color name ${n} is only for ${DIFF_FILES.join(" and ")}`); }
      else if (dropped.includes(n) || /^ansi\d*$/.test(n)) f(`color name ${n} is not allowed (use the closed list of tokens.js COLORS)`);
      else if (!COLORS.has(n)) f(`color name ${n} is not in COLORS (tokens.js)`);
    }
    // L9 (R56c): a quoted diff key is a name table by another road; only the two diff files read them.
    const quoted = /(["'`])(diff_(?:add|del)(?:_bg)?)\1/.exec(codeR);
    if (quoted && !DIFF_FILES.includes(r)) f(`color name ${quoted[2]} is only for ${DIFF_FILES.join(" and ")} (read t.${quoted[2]} there, no quoted name)`);
    // L10: Send never submits.
    const send = sendCall.exec(codeR);
    if (send && !shippedLine) f(`${send[0].trim()}: Send to agent must paste, never submit (AC-MOD-5)`);
    // L11: git writes.
    const pushLine = /(?:^|[\s\[,"'`])push(?:$|[\s,\]"'`])/.test(codeR); // force flags matter only in a push
    const ff = pushLine ? force.exec(codeR) : null;
    if (ff) f(`${ff[0]}: no force push`);
    if (pushLine && shortForce.test(codeR)) f("force flag -f: no force push");
    const gf = gitFlags.exec(codeR);
    if (gf) f(`${gf[0]}: not allowed in a git write`);
    if (commitAll.test(codeR) || (/\bcommit\b/.test(codeR) && /["'`]-am?["'`]/.test(codeR))) f("commit -a (or -am) stages everything: stage named files, then commit -m");
    // L12: no deletes (they go to the Trash through the copied codeR).
    const del = destructive.map((re) => re.exec(codeR)).find(Boolean);
    if (del) f(`${del[0]}: no rm, rmdir or unlink (deletes go to the Trash)`);
    if (fsPromises.test(codeR)) f("fs/promises is not allowed (it follows links on unlink)");
    if (findDelete.test(codeR)) f("find -delete is not allowed");
    // L13: QuickJS.
    for (const re of quickjs) { const q = re.exec(code); if (q) f(`${q[1]} is not in Herdr's QuickJS`); }
    if (paintPath.test(code)) f("use globalThis.window.paint_path (herdr's window import shadows the gpui global): paint_path");
    // L16: no button or pill of its own in a module mod (outside its ui.js copy): no round control with an id or a click,
    // and no clickable control with a literal height above 28.
    if (MODULE_MODS.includes(modOf(p)) && base(p) !== "ui.js" && clickable.test(code)) {
      const tall = heightLiteral.exec(code);
      if (roundLine.test(code)) f("a round control of its own: draw buttons and pills with Button from ui.js (L16)");
      else if (tall && Number(tall[1]) > 28 && /\.on_click\(|\.cursor_pointer\(\)/.test(code)) f(`a clickable control ${tall[1]} px high: draw buttons with Button from ui.js, 28 px at most (L16)`);
    }
  });
}

// ---- L14: pure files do not import herdr, gpui-kit or gpui-base ----
for (const p of all.filter((p) => p.endsWith(".js") && (rel(p).startsWith("mods/") || rel(p).startsWith("lib/")))) {
  if (!pure(rel(p)) || unchanged(p)) continue;
  readFileSync(p, "utf8").split("\n").forEach((line, i) => {
    if (hostImport.test(codeOf(line))) fail(p, `line ${i + 1}: pure file must not import herdr, gpui-kit or gpui-base`);
  });
}

// ---- L17: a named import from a runtime module is an export of its `declare module` block (R36) ----
{
  const appHome = process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app");
  const dts = ["gpui-kit.d.ts", "herdr.d.ts"].map((n) => textOf(join(appHome, n)));
  if (dts.some((t) => t === null)) console.log("note: L17 skipped (gpui-kit.d.ts or herdr.d.ts not found in the Herdr app home)");
  else {
    const blocks = new Map();
    for (const text of dts) {
      for (const m of text.matchAll(/^declare module "([^"]+)" \{\n([\s\S]*?)^\}/gm)) blocks.set(m[1], m[2]);
    }
    // herdr.d.ts has no declare module block: its top-level exports are the module "herdr".
    if (!blocks.has("herdr")) blocks.set("herdr", dts[1]);
    const exportsOf = (mod, seen = new Set()) => {
      const out = new Set();
      if (seen.has(mod) || !blocks.has(mod)) return out;
      seen.add(mod);
      const body = blocks.get(mod);
      for (const m of body.matchAll(/^\s*export\s+(?:declare\s+)?(?:abstract\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm)) out.add(m[1]);
      for (const m of body.matchAll(/^\s*export\s*\*\s*from\s*"([^"]+)"/gm)) for (const n of exportsOf(m[1], seen)) out.add(n);
      return out;
    };
    const named = /\bimport\s*(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g;
    for (const p of all.filter((p) => p.endsWith(".js") && (rel(p).startsWith("mods/") || rel(p).startsWith("lib/")))) {
      const text = readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/^\s*\/\/.*$/gm, "");
      for (const m of text.matchAll(named)) {
        if (!blocks.has(m[2])) continue;
        const have = exportsOf(m[2]);
        const line = text.slice(0, m.index).split("\n").length;
        for (const part of m[1].split(",")) {
          const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim();
          if (!name || have.has(name)) continue;
          const elsewhere = [...blocks.keys()].filter((k) => k !== m[2] && exportsOf(k).has(name));
          fail(p, `line ${line}: ${name} is not exported by "${m[2]}"${elsewhere.length ? ` (exported by ${elsewhere.map((k) => `"${k}"`).join(", ")})` : ""} (L17)`);
        }
      }
    }
  }
}

// ---- L18: every icon path mods/<mod>/<name>.svg that a mod or lib file draws exists in that mod folder (R43) ----
{
  const iconPath = /mods\/([A-Za-z0-9_-]+(?:\$\{[^}]*\}[A-Za-z0-9_-]*)*)\/([A-Za-z0-9_.-]+)\.svg/g;
  const calls = /(?<!function\s)(?<![\w$])(?:sectionStack|sectionHeader)\s*\(/;
  const dynamic = new Set(); // file names under mods/<module>/ drawn for the calling mod (the sectionHeader chevrons)
  const callers = new Set();
  for (const p of all.filter((p) => p.endsWith(".js") && (rel(p).startsWith("mods/") || rel(p).startsWith("lib/")))) {
    const lines = readFileSync(p, "utf8").split("\n").map(codeOf);
    lines.forEach((code, i) => {
      for (const m of code.matchAll(iconPath)) {
        if (m[1].includes("${")) dynamic.add(`${m[2]}.svg`);
        else if (!(shipped.includes(m[1]) && !ours.includes(m[1])) && !existsSync(at(`mods/${m[1]}/${m[2]}.svg`))) fail(p, `line ${i + 1}: icon mods/${m[1]}/${m[2]}.svg does not exist (mod ${m[1]}, file ${m[2]}.svg) (L18)`);
      }
      if (rel(p).startsWith("mods/") && calls.test(code)) callers.add(modOf(p));
    });
  }
  for (const mod of callers) for (const name of dynamic) {
    if (!existsSync(at(`mods/${mod}/${name}`))) errors.push(`mods/${mod}: icon ${name} is missing (mod ${mod}, file ${name}; sectionHeader draws it) (L18)`);
  }
}

// ---- L19: a fork equals its upstream file except its import and re-export lines (R52) ----
{
  const stripped = (t) => t.replace(/^(?:import|export)\s[^;]*?\bfrom\s*["'][^"']+["'];?[ \t]*$/gm, "");
  for (const [fork, up] of [["note-actions.js", "actions.js"], ["note-fs.js", "vault-io.js"], ["note-prompt.js", "note-name.js"]]) {
    const f = textOf(at(`lib/${fork}`));
    if (f === null) continue;
    const u = textOf(at(`lib/${up}`));
    if (u === null) errors.push(`lib/${fork}: its upstream lib/${up} is missing (L19)`);
    else if (stripped(f) !== stripped(u)) errors.push(`lib/${fork}: differs from its upstream lib/${up} in a line that is not an import or a re-export (L19)`);
  }
}

// ---- L20 to L23: the usage mod (plan section 3). Code lines only (codeOf), never comments ----
{
  const credentials = /Bearer|accessToken|find-generic-password|\.credentials\.json/;
  const fetchCall = /(?<![\w$.])fetch\s*\(/;
  const curlString = /["'`][^"'`\n]*\bcurl\b/;
  const consoleCall = /(?<![\w$])console\./;
  const writeName = /\bwriteTextFile\b/;
  const bareWrite = /(?<!\bdeps\.)\bwriteTextFile\b/;
  for (const p of all.filter((p) => p.endsWith(".js"))) {
    const r = rel(p);
    const inUsage = /^mods\/sh-usage\/[^/]+\.js$/.test(r);
    const inUsageLib = /^lib\/usage-[^/]+\.js$/.test(r);
    if (!inUsage && !inUsageLib) continue;
    const copy = unchanged(p);
    const writeOk = inUsage && base(r) === "usage-host.js";
    const historyOnly = base(r) === "usage-history.js";
    readFileSync(p, "utf8").split("\n").forEach((line, i) => {
      const code = codeOf(line);
      const f = (msg) => fail(p, `line ${i + 1}: ${msg}`);
      if (!(base(r) === "usage.js" && copy) && credentials.test(code)) f("a credential word (Bearer, accessToken, find-generic-password, .credentials.json) is only for an unchanged usage.js copy (L20)");
      if (inUsage && !copy) {
        if (fetchCall.test(code)) f("fetch( is not allowed in a usage mod file (L21)");
        if (curlString.test(code)) f("curl in a string is not allowed in a usage mod file (L21)");
        if (consoleCall.test(code)) f("console. is not allowed in a usage mod file (L21)");
      }
      if (inUsage && !writeOk && !historyOnly && writeName.test(code)) f("writeTextFile is only for usage-host.js and usage-history.js (L22)");
      if (historyOnly && bareWrite.test(code)) f("usage-history.js may only call deps.writeTextFile (L22)");
    });
  }
  if (existsSync(at("lib/pace.js")) || existsSync(at("lib/usage-limits.js"))) {
    const notice = textOf(at("NOTICE"));
    if (notice === null) errors.push("NOTICE: missing (lib/pace.js or lib/usage-limits.js exists) (L23)");
    else for (const n of ["pace.js", "usage-limits.js"]) if (!notice.includes(n)) errors.push(`NOTICE: does not name ${n} (L23)`);
    if (!existsSync(at("LICENSES/Apache-2.0.txt"))) errors.push("LICENSES/Apache-2.0.txt: missing (lib/pace.js or lib/usage-limits.js exists) (L23)");
  }
}

// ---- L15: nothing personal in what gets shared ----
for (const p of all.filter((p) => /\.(js|json|md)$/.test(p))) {
  if (/\/Users\/|\/home\/[a-z]/.test(readFileSync(p, "utf8"))) fail(p, "contains an absolute home path");
}

if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
console.log(`lint ok: ${all.length} files`);
