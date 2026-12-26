// Solo home for one module: node scripts/solo.js <module> [--home dir]
// Makes a temp home with that module, sh-rail, sh-tabs, sh-side, the themes, the cut layout, keys.json, shared.json and run.sh (AC-MOD-1, AC-C-SOLO-1, 2).
// It never starts Herdr, never deletes and never reads the real home. Every write of solo.js goes through put(); run.sh makes its own folders when it runs (R83).
import { closeSync, constants, existsSync, fstatSync, ftruncateSync, fchmodSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const MARKER = ".slate-herdr-solo";
const MODULES = ["files", "search", "changes", "git", "vault", "subagents", "browser"];

const below = (parent, child) => child !== parent && child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
const overlaps = (a, b) => a === b || below(a, b) || below(b, a);
const exists = (p) => { try { lstatSync(p); return true; } catch { return false; } };

// The real path of p, also when p does not exist yet: the real path of the deepest existing parent plus the rest.
function realOf(p) {
  let cur = resolve(p);
  const rest = [];
  while (!exists(cur)) {
    const up = dirname(cur);
    if (up === cur) break;
    rest.unshift(cur.slice(up.length + (up.endsWith(sep) ? 0 : 1)));
    cur = up;
  }
  return join(realpathSync(cur), ...rest);
}

// The three places a real Herdr app home can be, built from the environment and homedir() (no literal path).
function appHomes(env = process.env) {
  const out = [];
  if (env.HERDR_APP_HOME) out.push(env.HERDR_APP_HOME);
  if (env.XDG_CONFIG_HOME) out.push(join(env.XDG_CONFIG_HOME, "herdr-app"));
  out.push(join(homedir(), ".config", "herdr-app"));
  return out;
}

// Pure guard: { ok: true, target: <real path> } or { ok: false, reason }. It writes nothing.
export function soloTarget({ target, tmp, homes }) {
  const raw = String(target ?? "");
  if (!raw) return { ok: false, reason: "No target folder was given" };
  if (raw.split(/[\\/]/).includes("..")) return { ok: false, reason: `Refused: ${raw} has a .. part; the target must be a plain path below the temp folder` };
  if (exists(resolve(raw)) && lstatSync(resolve(raw)).isSymbolicLink()) return { ok: false, reason: `Refused: ${raw} is a link; give the real folder` };
  let real, base;
  try { real = realOf(raw); base = realOf(tmp); } catch (e) { return { ok: false, reason: `Refused: cannot resolve ${raw} (${e.message})` }; }
  for (const h of homes ?? []) {
    let hr;
    try { hr = realOf(h); } catch { continue; }
    if (overlaps(real, hr)) return { ok: false, reason: `Refused: ${raw} is, is inside or holds the Herdr app home ${hr}` };
  }
  if (!below(base, real)) return { ok: false, reason: `Refused: ${raw} is not strictly below the temp folder ${base} (a link or .. part may lead out of it)` };
  if (exists(real)) {
    if (!lstatSync(real).isDirectory()) return { ok: false, reason: `Refused: ${raw} exists and is not a folder` };
    if (readdirSync(real).length > 0 && !exists(join(real, MARKER))) return { ok: false, reason: `Refused: ${raw} is not empty and has no ${MARKER} marker` };
  }
  return { ok: true, target: real };
}

// Pure: a deep copy of the layout where side-body holds only that module, active.
export function soloLayout(tree, module) {
  const copy = JSON.parse(JSON.stringify(tree));
  const find = (n) => (n.id === "side-body" ? n : (n.children ?? []).map(find).find(Boolean));
  const body = find(copy);
  const block = body?.children?.find((c) => c.id === module);
  if (!block) throw new Error(`module ${module} is not in side-body of the layout`);
  body.children = [block];
  body.active = module;
  return copy;
}

const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

function runScript(home, module) {
  const cfg = join(".config", "herdr-app");
  const q = quote(home);
  return [
    "#!/bin/sh",
    "# Runs a command with every Herdr folder inside this solo home. Usage: run.sh herdr-app check <mod>",
    'ORIG_HOME="$HOME"',
    `SOLO_HOME=${q}`,
    'if [ ! -f "$SOLO_HOME/' + MARKER + '" ]; then echo "solo marker missing in $SOLO_HOME; stopping" >&2; exit 1; fi',
    `case "$SOLO_HOME" in "$ORIG_HOME/${cfg}"|"$ORIG_HOME/${cfg}"/*) echo "SOLO_HOME is inside the real app home; stopping" >&2; exit 1;; esac`,
    'if [ -n "$HERDR_APP_HOME" ]; then case "$SOLO_HOME" in "$HERDR_APP_HOME"|"$HERDR_APP_HOME"/*) echo "SOLO_HOME is inside the caller app home; stopping" >&2; exit 1;; esac; fi',
    'if [ "$#" -eq 0 ]; then echo "usage: run.sh <command> [args]" >&2; exit 2; fi',
    // A short private socket folder: the macOS socket path limit is 103 bytes and the solo home path is too long for it (R83).
    "D=$(mktemp -d /private/tmp/shs.XXXXXX) || exit 1",
    'export XDG_RUNTIME_DIR="$D"',
    'echo "solo runtime folder: $D" >&2',
    "unset HC_TERMINAL_SOCKET HC_TERMINAL_ID HC_RUNTIME HC_SCOPE",
    `export HC_SESSION=solo-${module}`,
    "export HERDR_RELEASES_URL=http://127.0.0.1:9",
    "export DO_NOT_TRACK=1",
    "export HERDR_TELEMETRY=0",
    'export HOME="$SOLO_HOME/home"',
    'export HERDR_APP_HOME="$SOLO_HOME"',
    'export XDG_CONFIG_HOME="$SOLO_HOME/xdg-config"',
    'export XDG_STATE_HOME="$SOLO_HOME/xdg-state"',
    'export XDG_DATA_HOME="$SOLO_HOME/xdg-data"',
    'export XDG_CACHE_HOME="$SOLO_HOME/xdg-cache"',
    'if [ "$HERDR_APP_HOME" != ' + q + ' ]; then echo "HERDR_APP_HOME is not the solo home; stopping" >&2; exit 1; fi',
    'if [ -n "$HC_TERMINAL_SOCKET" ]; then echo "a terminal socket is still set; stopping" >&2; exit 1; fi',
    'mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_STATE_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME"',
    'exec "$@"',
    "",
  ].join("\n");
}

// Source files of a repo folder, read from the repo only.
function filesOf(dir, rel = "") {
  const out = [];
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...filesOf(dir, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

function main(argv) {
  const args = argv.slice(2);
  let module = null, homeArg = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--home") homeArg = args[++i] ?? "";
    else if (module == null) module = args[i];
    else throw new Error(`Unexpected argument ${args[i]}`);
  }
  if (!MODULES.includes(module)) throw new Error(`Usage: node scripts/solo.js <${MODULES.join("|")}> [--home dir]`);
  if (homeArg === "") throw new Error("--home needs a folder");

  const tree = JSON.parse(readFileSync(join(REPO, "layouts", "slate-herdr.json"), "utf8"));
  const layout = soloLayout(tree, module);
  const text = JSON.stringify(layout, null, 2) + "\n";
  const mods = [...new Set([...text.matchAll(/"mod":\s*"(sh-[a-z0-9-]+)"/g)].map((m) => m[1]))];
  const missing = mods.filter((m) => !existsSync(join(REPO, "mods", m)));
  const themes = [layout.theme?.dark, layout.theme?.light].filter(Boolean);

  const tmp = realpathSync(tmpdir());
  const homes = appHomes();
  // The temp folder itself must not be, be inside or hold an app home: checked before any folder is made.
  for (const h of homes) {
    let hr;
    try { hr = realOf(h); } catch { continue; }
    if (overlaps(tmp, hr)) throw new Error(`Refused: the temp folder ${tmp} is, is inside or holds the Herdr app home ${hr}`);
  }
  const pick = (target) => {
    const v = soloTarget({ target, tmp, homes });
    if (!v.ok) throw new Error(v.reason);
    return v.target;
  };
  let home;
  let isNew = false;
  if (homeArg) { home = pick(homeArg); isNew = !exists(home); }
  else home = pick(mkdtempSync(join(tmp, "slate-herdr-solo-")));

  // The home is made without recursion, so a missing parent is an error, never a new tree.
  if (isNew) {
    try { mkdirSync(home, { mode: 0o700 }); } catch (e) { throw new Error(`Refused: cannot make ${homeArg} (${e.code ?? e.message}); its parent folder must exist`); }
  }
  if (!isNew && exists(join(home, MARKER))) {
    const st = lstatSync(home);
    if (st.uid !== process.getuid()) throw new Error(`Refused: the home ${home} is not owned by the current user`);
    if ((st.mode & 0o022) !== 0) throw new Error(`Refused: the home ${home} is writable by other users (mode ${(st.mode & 0o777).toString(8)}); use chmod 755 or 700`);
  }
  if (lstatSync(home).isSymbolicLink() || realpathSync(home) !== home) throw new Error(`Refused: the home ${home} is a link or changed under us`);

  // The only write path. Every check compares the real target with the vetted home, before and after the folders are made.
  function put(rel, data, mode = 0o644) {
    const dest = resolve(home, rel);
    if (!below(home, dest)) throw new Error(`Refused write outside the home: ${rel}`);
    if (!below(home, realOf(dest))) throw new Error(`Refused write through a link: ${rel}`);
    mkdirSync(dirname(dest), { recursive: true });
    if (!below(home, realOf(dest))) throw new Error(`Refused write through a link: ${rel}`);
    if (exists(dest)) {
      const st = lstatSync(dest);
      if (st.isSymbolicLink()) throw new Error(`Refused write to a link: ${rel}`);
      if (st.nlink > 1) throw new Error(`Refused write: ${rel} has more than one hard link`);
    }
    const fd = openSync(dest, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, mode);
    try {
      if (fstatSync(fd).nlink > 1) throw new Error(`Refused write: ${rel} has more than one hard link`);
      ftruncateSync(fd, 0);
      writeFileSync(fd, data);
      fchmodSync(fd, mode);
    } finally { closeSync(fd); }
    if (!below(home, realOf(dest))) throw new Error(`Write left the home: ${rel}`);
  }

  put(MARKER, "");
  for (const m of mods) {
    if (missing.includes(m)) continue;
    const src = join(REPO, "mods", m);
    for (const f of filesOf(src)) put(`mods/${m}/${f}`, readFileSync(join(src, f)));
  }
  for (const t of themes) put(`themes/${t}.json`, readFileSync(join(REPO, "themes", `${t}.json`)));
  put("layouts/slate-herdr.json", text);
  put("keys.json", readFileSync(join(REPO, "keys.json")));
  put("shared.json", JSON.stringify({ layout: "slate-herdr" }, null, 2) + "\n");
  put("run.sh", runScript(home, module), 0o755);

  for (const m of missing) console.error(`Warning: the layout names ${m} but the repo has no mods/${m}; check will fail for it`);
  const run = join(home, "run.sh");
  console.log(`Solo home for ${module}: ${home}`);
  console.log(`Start: ${quote(run)} herdr-app > ${quote(join(home, "app.log"))} 2>&1 &`);
  console.log(`Stop: ${quote(run)} herdr-app do app.quit`);
  console.log(`Switch: ${quote(run)} herdr-app do layout.switch '{"name":"slate-herdr"}'`);
  console.log(`Check: ${quote(run)} herdr-app check ${quote(join(home, "mods", `sh-${module}`))}`);
}

let direct = false;
try { direct = Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { direct = false; }
if (direct) {
  try { main(process.argv); } catch (e) { console.error(e.message); process.exit(1); }
}
