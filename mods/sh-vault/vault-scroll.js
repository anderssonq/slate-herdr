// Where the reader of each note was scrolled to, and the line to show when its editor opens. Pure: `make()` gives a new scroll handle.
import { movePath, under } from "./note-actions.js";

export const KEEP_SCROLLS = 50;

// One place for each note, so a note opens where it was left: { handle, height }. `height` is the px of its text when it was last drawn:
// Herdr builds the Markdown after the first frame, and with no height kept for it the scroll would be cut to 0 there.
// The note asked for last is the newest; over KEEP_SCROLLS the oldest is released.
export function noteScrolls(make) {
  let places = new Map();
  const drop = (note) => {
    places.get(note).handle.release();
    places.delete(note);
  };
  return {
    // For a render, where Herdr refuses to make a handle: the place of a note that was opened, or null.
    known: (note) => places.get(note) ?? null,
    of(note) {
      const place = places.get(note) ?? { handle: make(), height: 0 };
      places.delete(note);
      places.set(note, place);
      if (places.size > KEEP_SCROLLS) {
        drop(places.keys().next().value);
      }
      return place;
    },
    // A rename of a note or of a folder above it. What the new name held before (a note deleted outside Herdr) is dropped.
    moved(from, to) {
      for (const note of [...places.keys()]) if (under(note, to) && !under(note, from)) drop(note);
      places = new Map([...places].map(([note, place]) => [movePath(note, from, to), place]));
    },
    // Without an item: every note (another vault).
    forget(item = null) {
      for (const note of [...places.keys()]) if (item === null || under(note, item)) drop(note);
    },
  };
}

// The start of the line of `text` at the bottom of the reader's view, or null at the top: an editor scrolls just enough to show its
// cursor, so that line ends up at the bottom there too. Close, not exact: a line has another height in the reader.
export function lineAtView(text, handle) {
  const top = handle.offset().y, whole = handle.content_size().height;
  if (!(top > 0) || !(whole > 0)) return null;
  const lines = text.split("\n");
  const line = Math.min(lines.length - 1, Math.floor(((top + handle.viewport_size().height) / whole) * lines.length));
  return lines.slice(0, line).reduce((at, l) => at + l.length + 1, 0);
}
