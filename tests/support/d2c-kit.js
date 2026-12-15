// d2c-kit.js: what the D2c tests share (context between hunks, whole file, pictures, the row menu of Changes). No product logic here.
// Import it first in a test file: it loads repo-kit.js (no GIT_* variable and no user config reaches git) and sets LC_ALL=C.
//
// THE CONTRACT THE D2c TESTS FIX (the spec, R156/R157, names no shape here; the code author reads these lines, and the tests assert EFFECTS):
//
//   mods/sh-changes/changes-context.js (pure)
//     CONTEXT_STEP = 40                      lines a press of "Show N unchanged lines" opens
//     gapsOf(hunks, total, { more } = {})    hunks = the hunks of the diff on screen (parseExact), total = lines of the NEW side of the file;
//                                            `total` null/undefined/NaN (before the read of R158): no gap after the last hunk, the others as ever;
//                                            `more` > 0: the diff was cut (2,000 lines), so there is no gap after the last hunk, and none after
//                                            a hunk whose lines are fewer than its counts.
//                                            -> [{ at, count, old, new }] the gaps with count > 0, in order. `at` 0..hunks.length: the gap
//                                            before hunk `at` (hunks.length = after the last one); `old` and `new` = number of its first line
//                                            on each side (1-based). A hunk with a side of 0 lines has the number of the line BEFORE it
//                                            (git's rule), so the gap after it starts one line later. No hunks -> [].
//     contextRows(full, gap, shown)          full = the hunks of the big read (parseExact of `-U<large>`). -> the first `shown` lines of the
//                                            gap (the last `shown` when gap.at === 0: the ones next to the first hunk), in file order, each
//                                            { kind: "context", old, new, text, cr? } (cr: true for a line that ended in CR). shown > count
//                                            gives the whole gap; shown <= 0 gives [].
//     nextShown(gap, shown)                  min(gap.count, shown + CONTEXT_STEP): the state after one more press.
//     matchesHunks(full, hunks, { more } = {}) true only when every line of every hunk of `hunks` is in `full` (kind, text, cr, old, new),
//                                            contiguous and in order, AND the changed lines (add, del) of `hunks`, in order, are ALL the
//                                            changed lines of `full` (the first ones only when `more` > 0: a cut diff). So a change that
//                                            came between two hunks, or after the last, is no match. Never throws (null, [], junk -> false).
//     wholeReason({ lines, bytes })          null, or "Too large to show whole" for a file over 20,000 lines or over 1 MiB (1,048,576 bytes).
//   mods/sh-changes/changes-image-model.js (pure)
//     isPicture(path)                        png, jpg, jpeg, gif, webp by the LAST extension of the name, any case. svg and "x.png.txt": false.
//     imageSides(row)                        row = a list row { path, from, xy, section }. -> [] for a name that is no picture or a conflict;
//                                            else [{ label, from, path }]: label "Before" | "After" | "New" | "Deleted", from "head" | "index"
//                                            | "work" (where the bytes come from), path = the name on that side (a staged rename: Before has
//                                            row.from). Not staged: Before = index, After = work. Staged: Before = HEAD, After = index.
//                                            Added or untracked: [New]. Deleted: [Deleted].
//     imageSizeText({ width, height, bytes }) "120 × 80 px · 1234 bytes" ("1 byte" for one); no grouping of digits.
//     fitSize({ width, height }, column)     the size drawn: the real size, cut down to `column` px of width with the same ratio, never up.
//   mods/sh-changes/changes-image-io.js
//     readSides(io, { root, on, appHome }, row) -> Promise<Side[]>, one for each of imageSides(row), same order, never throws. A Side is
//       { label, words: null, image, width, height, bytes, oid } or { label, words: "Too large to show" | "Cannot show this picture" }.
//       `image` is what image() is given: "slate-herdr-images/<blob id>.<ext>" (relative to the app home). The copy lives at
//       $TMPDIR/slate-herdr-images/<blob id>.<ext> and the app home holds the link `slate-herdr-images` to that folder (R156).
//       An absolute path is never given to image().
//   Views (ids): diff-whole = the "Whole file" toggle (key f), tooltip "Too large to show whole" when it is off for that reason.
//     R158: the context read is lazy. Before the first press (or Whole file) a gap row before the first hunk and between two says the number
//     the hunk numbers give; the row after the last hunk says "Show more lines" (no number) and only when the last hunk ends with 3 lines of
//     context (else the hunk may reach the end of the file); one press makes the one read (-U at least 20,000) and no press after it reads again.
//     In the diff list: a gap row says "Show N unchanged lines" (N = the lines still hidden; "line" for 1) and, while some of its lines show, a row
//     "Hide ..." follows; a hunk title says "Line N" or, when picked, "Hunk i of n · Line N"; the lines shown have their sign and
//     both numbers in the model (the unified row draws the new one). Picture: nodes `image` with the path above, the words "Before",
//     "After", "New" or "Deleted", the size text above. Rows of the lists: right press = on_mouse_down("right", handler) on `change-<key>`.
//   Menu (ADR-0010): the right press opens a popup with mod "sh-changes", rows by id: stage | unstage, open-files, history, copy-path,
//     copy-relative, discard (labels "Stage"/"Unstage", "Open in Files", "History of this file", "Copy path", "Copy relative path",
//     "Discard changes…"); `texts`: copy-path = <root>/<path>, copy-relative = <path>; target = { path, section, root, copy }.
//
// What this file gives: doc(), png()/gif()/webp()/jpeg(), git helpers, and `mount()`: the module drawn through mods/sh-changes/main.js on a
// real scratch repo with a cx that dies after each call, a virtual list that draws its rows as the host does (row key = id, a press =
// on_item_click(key); it THROWS when a row has an id, a handler or a tooltip of its own, or when a key repeats), `image`, popups and a
// scratch app home. See the exports below.
import "./repo-kit.js";
import { execFile, execFileSync } from "node:child_process";
import { deflateSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, readlinkSync, existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeRepo as makeRepoRaw, scratchDir as scratchDirRaw } from "./repo-kit.js";
import { b2kit } from "./b2-kit.js";
import { during } from "./live-cx.js";
import { MENU_KEY, menuRequest } from "../../lib/menu.js";

process.env.LC_ALL = "C";

// Some tests give git a TMPDIR that is missing or a file: the scratch folders of the kit must not follow it.
const ORIGINAL_TMP = process.env.TMPDIR;
const withRealTmp = (fn) => (...args) => {
  const now = process.env.TMPDIR;
  if (ORIGINAL_TMP === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = ORIGINAL_TMP;
  try { return fn(...args); } finally { if (now === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = now; }
};
export const makeRepo = withRealTmp(makeRepoRaw);
export const scratchDir = withRealTmp(scratchDirRaw);

export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export const base = (cmd) => String(cmd).split("/").pop();
const root = new URL("../../", import.meta.url);

// ---- content ----

// `n` lines "line 01", "line 02", ...; `over[i]` replaces line i (null drops it, an array gives several). Every line starts with a letter.
export const doc = (n, over = {}, { eol = "\n", eof = true } = {}) => {
  const out = [];
  for (let i = 1; i <= n; i++) {
    const v = i in over ? over[i] : `line ${String(i).padStart(2, "0")}`;
    if (v === null) continue;
    out.push(...(Array.isArray(v) ? v : [v]));
  }
  return out.join(eol) + (eof && out.length ? eol : "");
};

const crcTable = Array.from({ length: 256 }, (_v, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), 8 + data.length);
  return out;
};
// A real PNG. `gray`: 8-bit grayscale (a small file for a huge size). `pad`: bytes of a text chunk before the end (a bigger file).
// `shade`: a number 0..255 that makes two pictures differ.
export function png({ width = 4, height = 3, shade = 200, gray = false, pad = 0 } = {}) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = gray ? 0 : 2;
  const px = gray ? 1 : 3;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * px, shade)]);
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y++) row.copy(raw, y * row.length);
  const extra = pad ? [chunk("tEXt", Buffer.concat([Buffer.from("k\0"), Buffer.alloc(pad, 97)]))] : [];
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), ...extra, chunk("IEND", Buffer.alloc(0))]);
}
export const gif = () => Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
export const webp = () => Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
// A JPEG made by sips from a PNG.
export function jpeg({ width = 5, height = 4 } = {}) {
  const dir = scratchDir("d2c-jpeg-");
  writeFileSync(join(dir, "in.png"), png({ width, height }));
  execFileSync("/usr/bin/sips", ["-s", "format", "jpeg", join(dir, "in.png"), "--out", join(dir, "out.jpg")], { stdio: "ignore" });
  return readFileSync(join(dir, "out.jpg"));
}

// ---- git and files ----

export const put = (repo, path, data) => {
  mkdirSync(dirname(join(repo.dir, path)), { recursive: true });
  writeFileSync(join(repo.dir, path), data);
};
export const commitAll = (repo, message = "base") => { repo.git("add", "-A"); repo.git("commit", "-q", "-m", message); };
const gitBytes = (repo, ...args) => execFileSync("git", ["--no-optional-locks", "-C", repo.dir, ...args], { maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
export const indexBlob = (repo, path) => {
  const entry = repo.index().find((e) => e.endsWith(`\t${path}`));
  return entry ? gitBytes(repo, "cat-file", "blob", entry.split(" ")[1]) : null;
};
export const headBlob = (repo, path) => { try { return gitBytes(repo, "show", `HEAD:${path}`); } catch { return null; } };
export const blobId = (data) => execFileSync("git", ["hash-object", "--stdin", "--no-filters"], { input: data, encoding: "utf8" }).trim();

// The work tree (no .git) and the index, for "nothing else moved" checks.
export function world(repo) {
  const files = {};
  const walk = (rel) => {
    for (const e of readdirSync(join(repo.dir, rel), { withFileTypes: true })) {
      if (e.name === ".git") continue;
      const p = rel ? `${rel}/${e.name}` : e.name, abs = join(repo.dir, p), st = lstatSync(abs);
      if (e.isSymbolicLink()) files[p] = { mode: st.mode, link: readlinkSync(abs) };
      else if (e.isDirectory()) walk(p);
      else files[p] = { mode: st.mode, bytes: readFileSync(abs).toString("base64") };
    }
  };
  walk("");
  return { files, index: repo.index(), head: repo.head() };
}

// What `git` (not the module) says is changed: the repo-kit rows.
export const everyFile = (dir) => {
  const out = [];
  const walk = (rel) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p); else out.push(p);
    }
  };
  walk("");
  return out;
};

const run = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 28, encoding: "utf8" }, (err, stdout, stderr) => {
    resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
  });
});

export const realExec = run;

// The `-U<n>` of a git diff call, or 0. A "big read" asks for far more context than a hunk needs.
export const unifiedOf = (args) => Math.max(0, ...args.map((a) => /^-U(\d+)$/.exec(String(a))?.[1]).filter(Boolean).map(Number));
export const isBigRead = (cmd, args) => base(cmd) === "git" && args.includes("diff") && unifiedOf(args) >= 20000;
export const isDiffRead = (cmd, args) => base(cmd) === "git" && args.includes("diff") && !args.includes("--numstat");

// ---- the harness ----

export const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
export const noErrors = () => { const seen = errors.map((e) => String(e?.message ?? e)); errors.length = 0; if (seen.length) throw new Error(`error in a started task: ${seen.join(" | ")}`); };

const OPEN = { v: 1, sizes: { lists: 220 }, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };
const ROW_HANDLERS = ["id", "on_click", "on_mouse_down", "on_mouse_up", "on_hover", "tooltip", "on_key_down"];
const world_ = { appHome: "/nowhere/app" };
export const spies = { diff: { to: [], y: 0 }, list: { to: [] } };

let patched = false;
function patchStubs(k) {
  if (patched) return;
  patched = true;
  const g = globalThis.__herdsidianStubs;
  g.herdr.theme = () => new Proxy({}, { get: (_t, key) => (key === "then" ? undefined : `c:${String(key)}`) });
  g.herdr.appHome = () => world_.appHome;
  g["gpui-kit"].image = (arg) => k.el("image", arg);
  // The host draws the rows of a virtual list from its own closure: a row has no id, no handler and no tooltip, and a press arrives as
  // on_item_click(key) with the key of the row. A key twice, or a count that is not the number of rows, is an error. A row, or anything
  // inside it, made by a constructor that takes an id (Button.new(id), a nested list, an editor...) is the same error. A part of the list
  // (a sub-range, as the host asks while it scrolls) must draw the same rows as the same part of the whole.
  const KINDS_WITHOUT_ID = new Set(["div", "svg", "image"]);
  g["gpui-base"].v_virtual_list = (id, count, _size, keyOf, rows) => {
    const node = k.el("virtual", id);
    node.keyOf = keyOf;
    const keys = Array.from({ length: count }, (_v, i) => String(keyOf(i)));
    if (new Set(keys).size !== keys.length) throw new Error(`virtual list ${id}: a row key repeats`);
    const check = (list) => {
      for (const row of list) {
        for (const n of k.walk(row)) {
          const bad = n.calls?.find(([name]) => ROW_HANDLERS.includes(name));
          if (bad) throw new Error(`virtual list ${id}: a row has its own "${bad[0]}" (the host throws)`);
          if (!KINDS_WITHOUT_ID.has(n.kind) && n.arg !== undefined) throw new Error(`virtual list ${id}: a row holds a "${n.kind}" made with an id (the host throws)`);
        }
      }
    };
    const drawn = rows({ start: 0, end: count });
    if (drawn.length !== count) throw new Error(`virtual list ${id}: ${drawn.length} rows drawn for ${count}`);
    check(drawn);
    const text = (row) => k.texts(row).join("|");
    for (const [start, end] of [[0, Math.min(count, 3)], [Math.floor(count / 3), Math.min(count, Math.floor(count / 3) + 5)], [Math.max(0, count - 2), count]]) {
      if (end <= start) continue;
      const part = rows({ start, end });
      if (part.length !== end - start) throw new Error(`virtual list ${id}: ${part.length} rows drawn for the range ${start}..${end}`);
      check(part);
      part.forEach((row, i) => {
        if (text(row) !== text(drawn[start + i])) throw new Error(`virtual list ${id}: row ${start + i} drawn alone differs from the same row of the whole draw`);
      });
    }
    return node.children(drawn);
  };
  // The scroll handles record every scroll_to_item; `spies.diff.y` is the offset the diff list reports (ROW_H = 20 px a row).
  g["gpui-base"].ScrollHandle = { new: () => ({ scroll_to_item: (i) => spies.list.to.push(i), offset: () => ({ x: 0, y: 0 }), release: () => true }) };
  g["gpui-base"].VirtualListScrollHandle = { new: () => ({ scroll_to_item: (i) => spies.diff.to.push(i), offset: () => ({ x: 0, y: spies.diff.y }), release: () => true }) };
}

const layoutOf = () => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", hidden: false, children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "changes", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

function handleGroup() {
  const group = [];
  return { make() {
    const h = { focused: false, focus() { for (const o of group) o.focused = false; h.focused = true; }, blur() { h.focused = false; }, is_focused: () => h.focused };
    group.push(h);
    return h;
  } };
}

// A world with one repo in the focused space and the module drawn on it.
//   setup = { files, edit(repo) }: the committed files and the edits after the commit.   first = a path that shows in the lists.
//   width: px of the module (340: one column, unified; 800: split fits).   tmp / appHome: scratch folders (TMPDIR is set to `tmp`).
export async function mount({ setup, first, width = 340, seed = {}, repo: given = null, tmp = null, appHome = null } = {}) {
  errors.length = 0;
  spies.diff.to = []; spies.diff.y = 0; spies.list.to = [];
  const k = await b2kit();
  patchStubs(k);
  const dirs = { tmp: tmp ?? scratchDir("d2c-tmp-"), appHome: appHome ?? scratchDir("d2c-app-") };
  process.env.TMPDIR = dirs.tmp;
  world_.appHome = dirs.appHome;
  const repo = given ?? makeRepo({ files: setup?.files ?? {}, commit: true });
  if (!given) setup?.edit?.(repo);
  const m = { k, repo, log: [], hook: null, width, ...dirs, views: [] };
  m.exec = (cmd, args, opts) => {
    m.log.push([cmd, args]);
    const hooked = m.hook?.(cmd, args);
    return hooked === undefined ? run(cmd, args, opts) : Promise.resolve(hooked);
  };
  k.state.exec = m.exec;
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf();
  k.state.shared = new Proxy({}, { set(target, key, value) { target[key] = structuredClone(value); return true; } });
  k.state.shared["slate-herdr.sections.changes"] = OPEN;
  for (const [key, value] of Object.entries(seed)) k.state.shared[key] = value;
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  Object.assign(m, await openView(m));
  const want = first ?? Object.keys(setup?.files ?? {})[0];
  if (want) assert_(await m.until((t) => !k.texts(t).includes("Loading…") && k.texts(t).includes(want)), `the lists are drawn (${want})`);
  m.size(width);
  return m;
}

const assert_ = (ok, text) => { if (!ok) throw new Error(`assertion: ${text}`); };

// A view of the module on the world of `m`; a second one is a restart of Herdr on the same shared records, or a second copy.
export async function openView(m) {
  const { k } = m;
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", root));
  const handles = handleGroup();
  const cx = k.cx();
  cx.focus_handle = () => handles.make();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const state = { view, cx, tree: null };
  const draw = () => (state.tree = during(cx, (c) => view.render(c)));
  draw();
  const until = async (done, ms = 8000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      if (done(draw())) return true;
      if (Date.now() > deadline) return false;
      await sleep(30);
    }
  };
  const size = (width, height = 900) => {
    m.width = width;
    for (const fn of k.walk(draw()).flatMap((n) => k.callsOf(n, "on_size_change").map((a) => a[0]))) during(cx, (c) => fn({ width, height }, c));
    return draw();
  };
  m.views.push(state);
  return { view, cx, draw, until, size };
}

// A second copy of the module on the same world (its own handles and cx). -> { view, cx, draw, until, size }, sized like `m`.
export async function second(m) {
  const other = await openView({ ...m, views: m.views });
  other.size(m.width);
  await other.until((t) => !m.k.texts(t).includes("Loading…") && m.k.texts(t).length > 3);
  return { ...other, k: m.k, repo: m.repo, log: m.log };
}

// ---- reading the tree ----

export const byId = (m, id, tree = m.draw()) => m.k.walk(tree).find((n) => n.nodeId === id) ?? null;
export const need = (m, id, tree = m.draw()) => { const n = byId(m, id, tree); if (!n) throw new Error(`"${id}" is drawn`); return n; };
export const textOf = (m, node) => m.k.texts(node).join("");
export const tips = (m, id) => m.k.callsOf(need(m, id), "tooltip").map((a) => String(a[0])).join("|");
const pathTo = (rootNode, target) => {
  const visit = (n, trail) => {
    const next = [...trail, n];
    if (n === target) return next;
    for (const c of n.kids ?? []) if (c && typeof c === "object" && "kids" in c) { const hit = visit(c, next); if (hit) return hit; }
    return null;
  };
  return visit(rootNode, []);
};
// A press on `id`, or on the nearest element above it that has a press handler.
export function pressAt(m, id) {
  const tree = m.draw(), node = need(m, id, tree);
  const hit = pathTo(tree, node).reverse().find((n) => m.k.handlerOf(n));
  if (!hit) throw new Error(`a press handler on "${id}"`);
  during(m.cx, (c) => m.k.handlerOf(hit)({ click_count: 1 }, c));
  return m.draw();
}
export const click = (m, id) => { during(m.cx, (c) => m.k.handlerOf(need(m, id))({ click_count: 1 }, c)); return m.draw(); };
export function key(m, keystroke) {
  const holder = m.k.walk(m.draw()).find((n) => m.k.callsOf(n, "on_key_down").length > 0);
  if (!holder) throw new Error("an element with on_key_down is drawn");
  const [fn] = m.k.callsOf(holder, "on_key_down")[0];
  during(m.cx, (c) => fn({ keystroke, key: keystroke }, c));
  return m.draw();
}
export const settle = async (m) => { await m.until(() => true); await sleep(150); await m.until(() => true); };

// Select a file and wait for its diff.
export async function openFile(m, path, section) {
  pressAt(m, `change-${section}:${path}`);
  if (!(await m.until(() => m.view.body?.key === `${section}:${path}` && byId(m, "diff-lines")))) throw new Error(`the diff of ${path} is drawn`);
}

// ---- the rows of the diff list ----

// Every row of `diff-lines` read as text. Unified rows (a module under 520 px) read "<number><sign><code>", sign "" | "+" | "−".
// -> [{ i, text, kind: "title" | "gap" | "hide" | "line" | "other", ... }].
export function rowsOf(m, list = need(m, "diff-lines")) {
  return list.kids.map((kid, i) => {
    const text = m.k.texts(kid).join("");
    let hit;
    if ((hit = /^Hunk (\d+) of (\d+) · Line (\d+)/.exec(text))) return { i, kid, text, kind: "title", picked: true, at: Number(hit[1]) - 1, line: Number(hit[3]) };
    if ((hit = /^Line (\d+)/.exec(text))) return { i, kid, text, kind: "title", picked: false, line: Number(hit[1]) };
    if ((hit = /^Show (\d+) unchanged lines?/.exec(text))) return { i, kid, text, kind: "gap", hidden: Number(hit[1]) };
    if (/^Show more lines$/.test(text)) return { i, kid, text, kind: "gap", hidden: null };
    if (/^Hide\b/.test(text)) return { i, kid, text, kind: "hide" };
    if ((hit = /^(\d+)([+−]?)([A-Za-z].*)$/.exec(text))) return { i, kid, text, kind: "line", n: Number(hit[1]), sign: hit[2], code: hit[3] };
    return { i, kid, text, kind: "other" };
  }).map((r) => ({ ...r, key: list.keyOf?.(r.i) }));
}
export const titlesOf = (m) => rowsOf(m).filter((r) => r.kind === "title");
export const gapsOfView = (m) => rowsOf(m).filter((r) => r.kind === "gap");
export const hideRows = (m) => rowsOf(m).filter((r) => r.kind === "hide");
export const contextLines = (m) => rowsOf(m).filter((r) => r.kind === "line" && r.sign === "");
export const hunkNo = (m) => { const hit = titlesOf(m).find((t) => t.picked); return hit ? hit.at + 1 : null; };

// A press on a row of the list: on_item_click(key of the row), as the host does.
export function pressRow(m, row) {
  const list = need(m, "diff-lines"), handlers = m.k.callsOf(list, "on_item_click");
  if (handlers.length === 0) throw new Error("the list has an on_item_click handler");
  during(m.cx, (c) => handlers[0][0](list.keyOf(row.i), c));
  return m.draw();
}
export const pressTitle = (m, n) => pressRow(m, titlesOf(m)[n]);
// A press that must change the rows (a Show or Hide row): the code may read the diff again first, so this waits for the rows to change and
// throws when they do not within `ms`.
const rowsSig = (m) => rowsOf(m).map((r) => r.text).join("\n");
export async function pressAndWait(m, row, ms = 5000) {
  if (!row) throw new Error("a row to press");
  const sig = rowsSig(m);
  pressRow(m, row);
  if (!(await m.until(() => rowsSig(m) !== sig, ms))) throw new Error(`a press on "${row.text}" changed no row`);
}
export const pressGap = (m, n = 0) => pressAndWait(m, gapsOfView(m)[n]);
export const pressHide = (m, n = 0) => pressAndWait(m, hideRows(m)[n]);

// The text of the work tree file as lines (no line ending), the oracle of a row: line `n` of the side it names.
export const linesOfFile = (text) => { const out = text.split("\n"); if (out.at(-1) === "") out.pop(); return out.map((l) => l.replace(/\r$/, "")); };

// Every numbered row of the list must say what the file says: a context or added row names a line of the NEW text (the work tree for a not staged
// diff, the index for a staged one), a deleted row a line of the OLD text. -> the list of faults (empty when all is true).
export function faults(m, { newText, oldText }) {
  const news = linesOfFile(newText), olds = linesOfFile(oldText ?? "");
  const out = [];
  for (const r of rowsOf(m)) {
    if (r.kind !== "line") continue;
    const side = r.sign === "−" ? olds : news;
    // The view draws a tab as spaces (4).
    if (!side[r.n - 1]?.replaceAll("\t", "    ").startsWith(r.code)) out.push(`${r.text} (line ${r.n} is ${JSON.stringify(side[r.n - 1])})`);
  }
  return out;
}

// ---- images, menus ----

export const imagesOf = (m, tree = m.draw()) => m.k.walk(tree).filter((n) => n.kind === "image" && /slate-herdr-images/.test(String(n.arg)));
export const imagePaths = (m) => imagesOf(m).map((n) => String(n.arg));
export const allImagePaths = (m, tree = m.draw()) => m.k.walk(tree).filter((n) => n.kind === "image").map((n) => String(n.arg));

export const menuOf = (m) => m.k.state.overlays.at(-1)?.spec?.props?.menu ?? null;
// The right press on the row `id` of a list.
export function rightPress(m, id, position = { x: 5, y: 5 }) {
  const node = need(m, id);
  const found = m.k.callsOf(node, "on_mouse_down").find((a) => a[0] === "right");
  if (!found) throw new Error(`a right press handler on "${id}"`);
  during(m.cx, (c) => found[1]({ position }, c));
  return menuOf(m);
}
// What the popup posts for a row: the request, in shared().
export function post(m, op, target, mod = "sh-changes") {
  m.k.state.shared[MENU_KEY] = menuRequest({ mod, op, target, now: Date.now() });
}
// The popup as the host draws it: the module's own popup copy (props().menu), as the Git kits do; and a press on one of its rows (a
// disabled row does nothing but stop the click).
export async function popup(m, menu = menuOf(m)) {
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", root));
  m.k.state.props = { menu, overlay: "ov-test" };
  let tree;
  try {
    const cx = m.k.cx();
    const view = new Module();
    during(cx, (c) => view.init({}, c));
    tree = during(cx, (c) => view.render(c));
  } finally {
    m.k.state.props = {};
  }
  const row = (id) => m.k.walk(tree).find((n) => n.nodeId === `menu-${id}`) ?? null;
  const press = (id) => { const c = m.k.cx(); const h = m.k.handlerOf(row(id)); h({}, c); return c; };
  return { tree, row, press, dimmed: (id) => m.k.callsOf(row(id), "opacity").length > 0, tip: (id) => m.k.callsOf(row(id), "tooltip").map((a) => String(a[0])).join("|") };
}
// A press with a key taken earlier: the host sends the key of the row that was clicked.
export const pressKey = (m, key) => {
  const list = need(m, "diff-lines"), handlers = m.k.callsOf(list, "on_item_click");
  during(m.cx, (c) => handlers[0][0](key, c));
  return m.draw();
};
export const gitLog = (m, name) => m.log.filter(([cmd, args]) => base(cmd) === "git" && args.includes(name));
export const writes = (m) => m.log.filter(([cmd, args]) => (base(cmd) === "git" && ["add", "apply", "restore", "update-index", "reset", "rm", "checkout"].some((w) => args.includes(w))) || (base(cmd) === "sh" && args[2] === "changes-apply"));
export const applies = (m) => m.log.filter(([cmd, args]) => base(cmd) === "sh" && args[2] === "changes-apply");
export { during, existsSync, realpathSync, MENU_KEY };
