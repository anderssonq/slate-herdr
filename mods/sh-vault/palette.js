// The extra colors of the Vault: the wikilink color and the four decorative accents of the local graph (plan 2.3).
// Pure: no herdr import. The theme files hold the hex (probe P1 = A); this file only picks them.

const FOUR = [1, 2, 3, 4];

// A value that may be a [dark, light] pair (a block prop) or a single color.
const pick = (value, dark) => (Array.isArray(value) ? (dark ? value[0] : value[1]) : value);

// source: theme(), a parsed theme file { colors }, or block props { link: [dark, light], marks: [4] }.
// -> { link, marks: [4] }. A source with no extra keys falls back: link = foreground (the reader underlines it), marks = muted.
export function extrasOf(source, dark) {
  const own = source && typeof source === "object" ? source : {};
  const file = own.colors && typeof own.colors === "object" ? own.colors : {};
  const get = (key) => pick(own[key] ?? file[key], dark);
  const muted = get("muted");
  const marks = Array.isArray(own.marks) && own.marks.length === FOUR.length
    ? own.marks.map((mark) => pick(mark, dark))
    : FOUR.map((n) => get(`mark_${n}`) ?? muted);
  return { link: get("link") ?? get("foreground"), marks };
}
