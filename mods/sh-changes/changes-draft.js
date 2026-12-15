// The draft of the commit message, kept per repo (AC-D2-MSG-1). Pure: main.js hands in the functions that read and write the record.
// Stored in shared(DRAFT_KEY): { v: 1, repos: { [root]: text } }.
import { plain } from "./changes-viewed.js";

export const DRAFT_KEY = "slate-herdr.changes.draft";
export const DRAFT_MS = 600; // the wait after the last key before a save

const MAX_TEXT = 10000;
const MAX_REPOS = 20;

// The drafts of a stored record as [[root, text]]; anything that is not a good record or text is left out.
const entriesOf = (raw) => (plain(raw) && raw.v === 1 && plain(raw.repos)
  ? Object.entries(raw.repos).filter(([, text]) => typeof text === "string" && text !== "") : []);

// What is stored of a text: its first MAX_TEXT characters, never half of one.
const cut = (text) => (text.length > MAX_TEXT ? text.slice(0, MAX_TEXT).replace(/[\ud800-\udbff]$/, "") : text);

// The draft of one repo, "" when it has none.
export const draftOf = (raw, root) => entriesOf(raw).find(([r]) => r === root)?.[1] ?? "";

// The record with the draft of `root`; empty text removes the repo. A new record: the old one is never changed. At most 20 repos: the
// oldest go, and a repo written again is the newest.
export function withDraft(raw, root, text) {
  const repos = entriesOf(raw).filter(([r]) => r !== root);
  if (text !== "") repos.push([root, cut(text)]);
  return { v: 1, repos: Object.fromEntries(repos.slice(-MAX_REPOS)) };
}

// The draft of the field: the repo its text belongs to and the text not saved yet. `read()` gives the stored record and `write(record)`
// stores it; every write redraws every mod, so only a real change is written.
export class DraftKeeper {
  constructor(read, write) {
    this.read = read;
    this.write = write;
    this.root = null;
    this.text = null;
    // What this keeper knows as the stored text of `root`: another copy of Changes can have stored a newer one.
    this.stored = "";
    this.ticket = 0;
  }

  // A change of the field. -> the ticket for saveLater.
  typed(text) {
    this.text = text;
    this.ticket += 1;
    return this.ticket;
  }

  // The save after the wait: only the last key saves.
  saveLater(ticket) {
    if (ticket === this.ticket) this.save();
  }

  // Saves the text not saved yet, for the repo it was written in.
  save() {
    const { root, text } = this;
    if (root === null || text === null) return;
    this.text = null;
    this.store(root, text);
  }

  store(root, text) {
    if (root === this.root) this.stored = cut(text);
    const raw = this.read();
    if (draftOf(raw, root) !== cut(text)) this.write(withDraft(raw, root, text));
  }

  // Another repo is shown: the old draft is saved at once. -> the text for the field.
  open(root) {
    this.save();
    this.root = root;
    this.text = null;
    this.stored = draftOf(this.read(), root);
    return this.stored;
  }

  // A commit of `message` in `root` worked: its draft goes, but not a text written after it. `shown` is the text in the field now.
  // -> whether the field is to be emptied.
  committed(root, message, shown) {
    const here = root === this.root;
    if (here && shown !== message) return false;
    const now = draftOf(this.read(), root);
    const mine = now === cut(message) || (here && now === this.stored);
    if (here) this.text = null;
    // A newer draft of another copy stays.
    if (mine) this.store(root, "");
    return here;
  }
}
