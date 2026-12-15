// The pictures of the Changes diff (AC-D2-IMG-1, IMG-2, R156): which files are pictures, where the bytes of each side come from, the
// size text, the drawn size and the layout. Pure: no Herdr and no gpui.
import { viewMode } from "./diff.js";

const KINDS = ["png", "jpg", "jpeg", "gif", "webp"];
export const CANNOT = "Cannot show this picture";
export const TOO_LARGE = "Too large to show";
// Why Split, Wrap and Whole file are off for a picture.
export const NO_LINES = "A picture has no lines of text";
export const MAX_BYTES = 10 * 1048576;
export const MAX_PIXELS = 40000000;
// The diff box (inset and border) and the padding around the pictures, and the room between two of them.
const ROOM = 50;
const GAP = 12;

// The last extension of the name, in small letters ("" with none).
export function extOf(path) {
  const name = String(path).split("/").pop(), dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export const isPicture = (path) => typeof path === "string" && KINDS.includes(extOf(path));

// The sides of a list row: [{ label, from: "head" | "index" | "work", path }]. Not staged: the index against the work tree; staged: HEAD
// against the index (a rename: Before has the old name). Added or untracked: New; deleted: Deleted. No picture, a conflict: none.
export function imageSides(row) {
  if (!row || typeof row.xy !== "string" || !isPicture(row.path) || row.conflict) return [];
  const side = (label, from, path = row.path) => ({ label, from, path });
  if (row.section === "staged") {
    if (row.xy[0] === "A") return [side("New", "index")];
    if (row.xy[0] === "D") return [side("Deleted", "head")];
    return [side("Before", "head", row.from ?? row.path), side("After", "index")];
  }
  if (row.xy === "??") return [side("New", "work")];
  if (row.xy[1] === "D") return [side("Deleted", "index")];
  return [side("Before", "index"), side("After", "work")];
}

export const imageSizeText = ({ width, height, bytes }) => `${width} × ${height} px · ${bytes} ${bytes === 1 ? "byte" : "bytes"}`;

// The size drawn: the real one, cut down to the column with the same ratio, never up.
export function fitSize({ width, height }, column) {
  const scale = column > 0 && width > column ? column / width : 1;
  return { width: width * scale, height: height * scale };
}

// Side by side when Split fits the diff, else one above the other; `column` is the width each picture may take (NaN while not known).
export function pictureLayout(width) {
  const row = viewMode("split", width).mode === "split";
  return { row, column: row ? (width - ROOM - GAP) / 2 : width - ROOM };
}
