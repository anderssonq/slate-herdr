// The copies of the sides of a picture and their size (AC-D2-IMG-1..3, R156, R159.3-4). `io` = { exec } is handed in; nothing here throws.
// A copy is $TMPDIR/slate-herdr-images/<blob id>.<ext>, made by a temporary name and a rename once its bytes hash to that id, and drawn by
// image() through the link slate-herdr-images in the app home. Lint allows no delete: macOS cleans its temp folder by itself.
import { QUIET } from "./changes.js";
import { CANNOT, MAX_BYTES, MAX_PIXELS, TOO_LARGE, extOf, imageSides } from "./changes-image-model.js";

const DIR = "slate-herdr-images";
// The copies checked or made in this run of Herdr (full paths), the newest last; a few hundred are enough for the files a person opens.
const checked = new Set();
const MAX_CHECKED = 500;
const SIPS = "/usr/bin/sips";
const OID = /^[0-9a-f]{40,64}$/;

// $1 the root, $2 the app home, $3 the copies checked before in this run of Herdr (full paths, one a line), then three arguments for each
// side: where ("head", "index" or "work"), its blob id or its path, the extension. Prints the folder of the copies, then one line for each
// side: "ok <blob id> <bytes>", "large" or "no". A copy that is there and was not checked in this run is hashed, so a wrong file under a
// right name is made again (R160 (5)). Exit 3: no folder or no link of ours, or a temp folder inside the repo; nothing is shown.
const SCRIPT = [
  'cd -- "$1" || exit 3',
  "r=$(pwd -P)",
  "t=${TMPDIR%/}",
  "case $t in /?*) ;; *) exit 3 ;; esac",
  // The real folder (macOS: /var is a link to /private/var): sips prints real paths. Never inside the repo (R160 (3)).
  'real() { (cd -P -- "$1" 2>/dev/null && pwd -P); }',
  't=$(real "$t") || exit 3',
  'case $t/ in "$r"/*) exit 3 ;; esac',
  `d=$t/${DIR}`,
  `l=$2/${DIR}`,
  '[ -d "$d" ] || mkdir -m 700 -- "$d" 2>/dev/null',
  '[ -d "$d" ] && [ ! -L "$d" ] || exit 3',
  // The link of the app home is ours when it leads to the real folder, however it is spelled (R160 (4)).
  'if [ -L "$l" ]; then [ "$(real "$l")" = "$d" ] || exit 3',
  'elif [ -e "$l" ]; then exit 3',
  // -n: a link another read just made is not followed (the new link would land inside the folder).
  'else ln -sn -- "$d" "$l" 2>/dev/null || [ "$(real "$l")" = "$d" ] || exit 3; fi',
  'printf "%s\\n" "$d"',
  "known=$3",
  "shift 3",
  "nl=$(printf '\\n_') && nl=${nl%_}",
  `g() { git ${QUIET.join(" ")} "$@"; }`,
  // A name a copy may go to: nothing, or a regular file (never a link, never a folder: R160 (2)).
  'bad() { [ -L "$1" ] || { [ -e "$1" ] && [ ! -f "$1" ]; }; }',
  'while [ "$#" -ge 3 ]; do',
  "  k=$1 v=$2 e=$3",
  "  shift 3",
  '  if [ "$k" = work ]; then',
  '    if [ -L "$v" ] || [ ! -f "$v" ]; then echo no; continue; fi',
  '    n=$(stat -f %z -- "$v") && o=$(g hash-object --no-filters -- "$v") || { echo no; continue; }',
  '  else n=$(g cat-file -s "$v") || { echo no; continue; }; o=$v; fi',
  '  if [ "$n" -eq 0 ]; then echo no; continue; fi',
  `  if [ "$n" -gt ${MAX_BYTES} ]; then echo large; continue; fi`,
  "  f=$d/$o.$e",
  '  if bad "$f"; then echo no; continue; fi',
  '  case "$nl$known$nl" in *"$nl$f$nl"*) c=1 ;; *) c= ;; esac',
  '  if [ ! -f "$f" ] || { [ -z "$c" ] && [ "$(g hash-object --no-filters -- "$f")" != "$o" ]; }; then',
  '    p=$(mktemp "$d/.part.XXXXXX") || { echo no; continue; }',
  '    if [ "$k" = work ]; then cat < "$v" > "$p"; else g cat-file blob "$v" > "$p"; fi || { echo no; continue; }',
  '    o=$(g hash-object --no-filters -- "$p") || { echo no; continue; }',
  '    if [ "$k" != work ] && [ "$o" != "$v" ]; then echo no; continue; fi',
  "    f=$d/$o.$e",
  '    if bad "$f"; then echo no; continue; fi',
  '    mv -f -- "$p" "$f" || { echo no; continue; }',
  "  fi",
  '  echo "ok $o $(stat -f %z -- "$f")"',
  "done",
].join("\n");

// The blob id of `path` in the index or in HEAD when it is a file there (not a link, not a submodule), else null.
async function blobOf(io, root, from, path, on) {
  const args = from === "index" ? ["ls-files", "-s", "-z", "--", path] : ["ls-tree", "-z", "HEAD", "--", path];
  const out = await io.exec("git", [...QUIET, "--literal-pathspecs", "-C", root, ...args], { on });
  if (out?.code !== 0) return null;
  for (const record of String(out.stdout).split("\0")) {
    const tab = record.indexOf("\t"), meta = record.slice(0, tab).split(" ");
    const oid = from === "index" ? meta[1] : meta[2];
    if (tab > 0 && record.slice(tab + 1) === path && ["100644", "100755"].includes(meta[0]) && OID.test(oid)) return oid;
  }
  return null;
}

// `sips` answers: a line with the path, then its properties. -> Map<path, { width, height }>.
function sizesOf(stdout) {
  const map = new Map();
  let at = null;
  for (const line of String(stdout).split("\n")) {
    const hit = /^\s+pixel(Width|Height): (\d+)$/.exec(line);
    if (hit && at) at[hit[1] === "Width" ? "width" : "height"] = Number(hit[2]);
    else if (line && !/^\s/.test(line)) map.set(line, (at = {}));
  }
  return map;
}

// -> one Side for each of imageSides(row), in order: { label, words: null, image, width, height, bytes, oid } or { label, words }.
// `where` = { root, on, appHome }. Not staged reads the index and the work tree, staged HEAD and the index.
export async function readSides(io, { root, on = null, appHome }, row) {
  const sides = imageSides(row);
  const words = (side, text) => ({ label: side.label, words: text });
  if (!sides.length) return sides;
  try {
    const values = await Promise.all(sides.map((s) => (s.from === "work" ? s.path : blobOf(io, root, s.from, s.path, on))));
    const asked = sides.map((side, i) => ({ side, value: values[i], ext: extOf(side.path) })).filter((x) => x.value);
    const args = [root, appHome, [...checked].join("\n"), ...asked.flatMap((x) => [x.side.from, x.value, x.ext])];
    const out = asked.length ? await io.exec("sh", ["-c", SCRIPT, "changes-images", ...args], { on }) : null;
    const lines = out?.code === 0 ? String(out.stdout).split("\n") : [];
    const dir = lines[0]?.startsWith("/") && lines[0].endsWith(`/${DIR}`) ? lines[0] : null;
    const copies = new Map(asked.flatMap((x, i) => {
      const hit = dir && /^ok ([0-9a-f]{40,64}) (\d+)$/.exec(lines[i + 1] ?? "");
      if (hit) return [[x.side, { oid: hit[1], bytes: Number(hit[2]), file: `${dir}/${hit[1]}.${x.ext}`, image: `${DIR}/${hit[1]}.${x.ext}` }]];
      return dir && lines[i + 1] === "large" ? [[x.side, TOO_LARGE]] : [];
    }));
    const files = [...copies.values()].filter((c) => typeof c === "object").map((c) => c.file);
    for (const file of files) {
      checked.delete(file);
      checked.add(file);
      if (checked.size > MAX_CHECKED) checked.delete(checked.values().next().value);
    }
    const measured = files.length ? await io.exec(SIPS, ["-g", "pixelWidth", "-g", "pixelHeight", ...files], { on }) : null;
    const sizes = measured?.code === 0 ? sizesOf(measured.stdout) : new Map();
    return sides.map((side) => {
      const copy = copies.get(side), size = typeof copy === "object" ? sizes.get(copy.file) : null;
      if (typeof copy === "string") return words(side, copy);
      if (!(size?.width > 0 && size.height > 0)) return words(side, CANNOT);
      if (size.width * size.height > MAX_PIXELS) return words(side, TOO_LARGE);
      return { label: side.label, words: null, image: copy.image, width: size.width, height: size.height, bytes: copy.bytes, oid: copy.oid };
    });
  } catch {
    return sides.map((side) => words(side, CANNOT));
  }
}
