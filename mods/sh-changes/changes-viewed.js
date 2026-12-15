// The Viewed marks of Changes: a person marks a file as read; the mark keeps the signature (blob ids) of what was read, so a changed
// file loses it. Pure: no git and no Herdr here (changes-read.js reads the signatures).
// Stored in shared(VIEWED_KEY): { v: 1, repos: { [root]: { [rowKey]: signature } } }, rowKey = "<section>:<path>".
export const VIEWED_KEY = "slate-herdr.changes.viewed";

const MAX_FILES = 300;
const MAX_REPOS = 20;

export const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// The key of a list row: the section and the path (a file in both lists is two rows).
export const rowKey = (row) => `${row.section}:${row.path}`;

// The marks of a stored record as [[root, Map(key, signature)]]; anything that is not a good record or mark is left out.
function entriesOf(raw) {
  if (!plain(raw) || raw.v !== 1 || !plain(raw.repos)) return [];
  return Object.entries(raw.repos).filter(([, marks]) => plain(marks))
    .map(([root, marks]) => [root, new Map(Object.entries(marks).filter(([, sig]) => typeof sig === "string" && sig !== ""))]);
}

// { [rowKey]: signature } of one repo.
export function viewedOf(raw, root) {
  if (typeof root !== "string" || !plain(raw) || !plain(raw.repos) || !own(raw.repos, root)) return {};
  return Object.fromEntries(entriesOf(raw).find(([r]) => r === root)?.[1] ?? []);
}

// The record with `key` marked by `signature`, or unmarked when it is null. A new record: the old one is never changed.
// At most 300 marks a repo and 20 repos: the oldest go. A repo that is touched moves to the end.
export function withViewed(raw, root, key, signature) {
  const repos = new Map(entriesOf(raw));
  const marks = new Map(repos.get(root) ?? []);
  marks.delete(key);
  if (signature !== null && signature !== undefined && signature !== "") marks.set(key, signature);
  repos.delete(root);
  if (marks.size > 0) repos.set(root, marks);
  while (marks.size > MAX_FILES) marks.delete(marks.keys().next().value);
  while (repos.size > MAX_REPOS) repos.delete(repos.keys().next().value);
  return { v: 1, repos: Object.fromEntries([...repos].map(([r, m]) => [r, Object.fromEntries(m)])) };
}

// How many of `rows` are viewed: a mark counts when the signature read now is the stored one. A row with no signature (a failed
// read) or a changed one does not count, and nothing is changed here.
export function progress(rows, viewed, signatures) {
  const marks = plain(viewed) ? viewed : {};
  const keys = new Set();
  for (const row of rows) {
    const key = rowKey(row);
    if (own(marks, key) && marks[key] === signatures.get(key)) keys.add(key);
  }
  return { done: keys.size, total: rows.length, keys };
}
