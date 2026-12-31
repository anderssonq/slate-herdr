// Workspace spaces adapted from Herdr's shipped spaces mod. Worktrees sit under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Its agents fold under it (space-agents.js). Click to
// switch, right-click for its menu, drag to reorder or to file it in a folder (side-folders.js). Hover a row for
// Archive: archived spaces wait in a folded section at the end (archive.js), never closed.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, shared, setShared, setAgentOrder, watchFolder, window, checking, layoutOptions } from "herdr";
import { ARCHIVE_KEY, machineOf, prunedSpaces } from "./archive.js";
import { agesOf, haveAged, hoverable, topState } from "./agent-rows.js";
import { AgentList } from "./agents.js";
import { archiveButton, archivedHeader, loadArchive, restore } from "./side-archive-view.js";
import { arrangeFolders, archiveSpace, changeFolders, fileNewSpaces, folderRow, indent, loadFolders } from "./side-folder-view.js";
import { foldersRecord, moveFolder, moveSpace, pruneFolders, setFolded } from "./side-folders.js";
import { agentMembers, agentsSeal, bySpace, shownAgents, spaceAgentRow, stateOf, withLegs } from "./space-agents.js";
import { archivedRows, dropTarget, sideOrder, sideTree, storedOrder, treeRows } from "./side-order.js";
import { isWhereYouAre, strip, stripMembers, unifiedAgentRows } from "./unified-list.js";
import { watchRoot } from "./watch.js";

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
export function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

function spaceLocations(sp, ps) {
  const spaceByTab = new Map();
  const cwdBySpace = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) spaceByTab.set(tab.id, s.id);
  // Pane order decides the first live folder, even for a space with multiple tabs.
  for (const pane of ps) {
    const id = spaceByTab.get(pane.tab);
    if (id && pane.cwd && !cwdBySpace.has(id)) cwdBySpace.set(id, pane.cwd);
  }
  const locations = sp.map(s => {
    const machine = s.machine ?? null;
    const cwd = cwdBySpace.get(s.id) ?? s.folder;
    return { machine, cwd, key: JSON.stringify([machine, cwd]) };
  });
  return { spaceByTab, locations };
}
const RAIL_CELL = 32;
// A space's name never shrinks below this.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;
// How long the order of a machine waits for a first look at the git of its spaces (a git run is stopped after 30 s).
const GIT_WAIT = 35000;
// The real order: how long it must be still after a part of a batch of moves landed, how long a batch with no echo is
// waited for, how many batches one wanted order gets (a move the core drops, another window or layout that sorts in
// its own way), and how long it must hold before it gets them again.
const SETTLE = 1000;
const ECHO = 10000;
const MAX_TRIES = 2;
const HELD = 60000;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// Whether a batch of changed paths in a repo's git folder can change a row: its branch or its counts. Git's objects, its lock
// files and the index of a checkout cannot; an agent that runs git writes them in bursts. The repo itself, or no path, means anything.
const UNSEEN = /^objects\/|\.lock$|^(?:worktrees\/[^/]+\/)?index$/;
const movesRefs = (changed, repo) => !changed?.length
  || changed.some((path) => !path.startsWith(`${repo}/`) || !UNSEEN.test(path.slice(repo.length + 1)));

export const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
export const DEFAULT_COLOR = PALETTE[0][0];
// A colored square with the space's first letter, or its leading emoji. Theme colors can be
// too pale under a letter, so color names map to one strong color per hue, light and dark alike.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const lettersOn = () => layoutOptions().space_marks === "letter";
// The color a space shows: the swatches in its menu use the same one.
export const markFill = (t, color) => lettersOn() && STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color);
const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const letterMark = (name, fill, size, text) => h_flex().size(size).flex_none().rounded(5).bg(fill)
  .items_center().justify_center().text_size(text).font_bold()
  // White on the strong colors; on a custom color, whichever of white or near-black reads better.
  .text_color(/^#[0-9a-f]{6}$/i.test(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff")
  .child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));

const colorFill = (t, color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

// Where the lines to the agents of a space go: from the middle of its mark, or of its branch icon in the `tree` of a repo. They are the
// color of the space, softer: mixed with the background, because lines that cross would show through an alpha.
const isHex = (color) => /^#[0-9a-f]{6}/i.test(color);
const softer = (color, ground) => (isHex(color) && isHex(ground)
  ? `#${[1, 3, 5].map((i) => Math.round(parseInt(color.slice(i, i + 2), 16) * 0.6 + parseInt(ground.slice(i, i + 2), 16) * 0.4).toString(16).padStart(2, "0")).join("")}` : color);
function legsOf(t, fill, depth, tree) {
  const middle = tree ? 28 : lettersOn() ? 9 : 7; // the mark with a letter is wider
  return { color: softer(fill, t.canvas), x: indent(depth) + middle, reach: (tree ? 41 : 19) - middle };
}

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

const isSame = (a, b) => a?.kind === b.kind && a.id === b.id;
// Two lists of space ids in the same order; a space that only one of them has does not count.
function isSameOrder(a, b) {
  const inA = new Set(a), inB = new Set(b);
  const rest = b.filter((id) => inA.has(id));
  return a.filter((id) => inB.has(id)).every((id, i) => id === rest[i]);
}

// The spaces whose agents the person opened (two lists: they start closed) or folded (one list: they start open).
const OPENED = "spaces.agentsOpen";
const FOLDED = "spaces.agentsFolded";
// Read fresh: another window can have changed it.
function loadSpaceIds(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
  } catch { return new Set(); }
}

export async function coreMachines() {
  const result = await hc(["machine", "ls", "--json"]);
  return result.code === 0 ? (JSON.parse(result.stdout).machines ?? []).filter(m => !m.temporary) : null;
}

export class SpaceList {
  constructor(cx, persist) {
    this.persist = persist;
    this.git = {}; // location key -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // location key -> when it was last looked at
    this.unsure = new Set(); // locations git couldn't answer for (a machine away)
    this.pending = new Set(); // locations to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its location key at the last look
    this.isGitNews = false; // a look at git changed something a row shows, not drawn yet
    this.watching = new Map(); // local repo -> its folder watch: { stop }
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null; // what the mouse went down on: { kind: "space" | "folder", id }
    this.over = null; // what the drag is on: the same, with its `target` (dropTarget, null: refused)
    this.hovered = null; // the space whose Archive or Restore button shows
    this.archivedOpen = false; // the Archived section: folded at each start
    this.known = new Map(); // space -> its git at the last place that answered
    this.waits = new Map(); // space -> since when the order waits for its first answer
    this.waitsUntil = null; // when that stops at the latest
    this.ordering = null; // the real order being set: { key, tries, settledAt }
    this.flight = null; // the last batch, until it lands: { from, expected, seen, seenAt }
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    this.machinesLoaded = false;
    this.ages = []; // the ages of the agents the last rows() drew (agesOf)
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    this.agentList = null; // the AgentList behind the one-list view (unified-list.js); null: the two lists
    this.toggled = new Set(); // the spaces the person opened or folded (OPENED, FOLDED), read once for each drawing
    this.agents = new Map(); // space -> its agents, read once for each drawing (bySpace)
    this.awayAgents = []; // the agents archived on their own, read with them
    this.order = []; // every space id in the drawn order, the archived ones last on their machine
    this.drawn = { spaces: 0, members: [], strip: { needs: [], pinned: [] } }; // the one-list view as last drawn, without Archived
    if (checking()) return;
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => { if (window()?.visible) this.refreshMachines(cx); });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, cx => { if (window()?.visible) this.checkNew(cx); });
    // The Agents list draws only itself, so the ages under the spaces have their own timer.
    cx.timer.every(30000, cx => { if (window()?.visible && haveAged(this.ages)) cx.notify(); });
  }

  save(key, value) {
    if (this.persist) localStorage.setItem(key, JSON.stringify(value));
  }

  agentsIn(id) { return this.agents.get(id) ?? []; }

  // A closed space leaves the stored list; one on a machine that is away stays.
  toggleAgents(id) {
    const key = this.agentList ? FOLDED : OPENED;
    const ids = loadSpaceIds(key);
    if (!ids.delete(id)) ids.add(id);
    this.save(key, prunedSpaces({ spaces: [...ids] }, machines(), spaces()).spaces);
  }

  isOpen(id) { return this.toggled.has(id) !== Boolean(this.agentList); }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces(), ms = machines();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    this.tidy(now, sp, ms);
    const due = this.due(now, sp, panes(), ms);
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // From the timer, never from a render: files the spaces made with "New space here" and forgets the closed ones.
  tidy(now, sp, ms) {
    changeFolders((m) => pruneFolders(fileNewSpaces(m, sp, now), ms, sp));
    const stored = loadArchive(), kept = prunedSpaces(stored, ms, sp);
    if (kept !== stored) setShared(ARCHIVE_KEY, kept);
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps, ms) {
    // Moved there: what it knew of that place may be old.
    const { spaceByTab, locations } = spaceLocations(sp, ps);
    const at = Object.fromEntries(sp.map((s, i) => [s.id, locations[i].key]));
    const placeByKey = new Map();
    for (const loc of locations) if (loc.cwd) placeByKey.set(loc.key, loc.machine);
    const keys = new Set(placeByKey.keys());
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, watch] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      watch.stop();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) {
      due.add(k);
      this.isGitNews = true; // its row shows another place, also when the git there is the same as before
    }
    this.at = at;
    const busy = {};
    for (const p of ps) {
      const space = spaceByTab.get(p.tab);
      if (!p.terminal || !space) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[space], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    const returned = new Set();
    for (const m of ms) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) returned.add(m.name);
      this.ready[m.name] = ready;
    }
    const active = window()?.active;
    for (const [key, machine] of placeByKey) {
      if (returned.has(machine)) due.add(key);
      if (active && (this.git[key] || this.unsure.has(key)) && !this.folded.has(machine)
        && now - (this.checked[key] ?? 0) > FALLBACK) due.add(key);
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      let isNews = false, repaired = false;
      try {
        const known = await coreMachines();
        if (known) {
          isNews = !this.machinesLoaded || JSON.stringify(known) !== JSON.stringify(this.machines);
          this.machines = known;
          this.machinesLoaded = true;
          // Another version may have re-paired the machine while this store was inactive.
          for (const machine of known) {
            if (machine.state !== "connected" || !Object.hasOwn(this.reconnecting, machine.name)) continue;
            if (this.reconnecting[machine.name].busy) continue;
            delete this.reconnecting[machine.name];
            repaired = true;
          }
          if (repaired) this.save("machines.reconnecting", this.reconnecting);
        }
      } catch {}
      if (isNews || repaired) cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    this.save("machines.reconnecting", this.reconnecting);
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          this.save("machines.reconnecting", this.reconnecting);
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        this.save("machines.folded", [...this.folded]);
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      this.save("machines.reconnecting", this.reconnecting);
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) {
            const key = keys[next++], before = this.gitSeen(key);
            await this.check(key, cx);
            if (this.gitSeen(key) !== before) this.isGitNews = true;
          }
        }));
      }
      this.refreshing = false;
      if (!this.isGitNews) return;
      this.isGitNews = false;
      cx.notify();
    });
  }

  // All the list uses of one place's git, to compare two looks: also whether it has answered, which the order waits for.
  gitSeen(key) { return JSON.stringify([key in this.git, this.git[key], this.unsure.has(key)]); }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // 128 is git's own "no" (no repo, or one it refuses), in any language; anything else is asked again.
        if ((r.code !== 0 ? r.code : common.code) === 128) {
          this.git[key] = null;
          this.unsure.delete(key);
        } else {
          this.unsure.add(key);
          this.git[key] ??= null;
        }
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      this.unsure.delete(key);
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const watch = { stop: null };
    const isOn = () => this.watching.get(repo) === watch;
    this.watching.set(repo, watch);
    // The next batch that can change a row. A watch that fails is forgotten, so the next look at the repo starts another.
    const nextChange = () => {
      let pending = null;
      const next = async () => {
        try {
          for (;;) {
            pending = watchFolder(repo);
            const changed = await pending;
            if (!isOn() || movesRefs(changed, repo)) return []; // watchRoot's own filter is for a checkout: [] passes it
          }
        } catch (e) {
          if (isOn()) this.watching.delete(repo);
          throw e;
        }
      };
      return Object.assign(next(), { cancel: () => pending?.cancel() });
    };
    watch.stop = watchRoot(cx, repo, isOn, (cx) => {
      const mine = JSON.stringify([null, repo]);
      this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
    }, nextChange);
  }

  // The height is only the most: a popup is as tall as its items.
  menu({ w, tree }) {
    openOverlay({ mod: "sh-side", kind: "popup", width: 216, height: 420, props: { menu: "space", space: w.id, worktree: tree } });
  }

  // Whether a wait of setOrder() or ordered() is over, so the list must draw again.
  orderingDue(now) {
    const { ordering: o, flight: f } = this;
    if (this.waitsUntil !== null && now >= this.waitsUntil) return true;
    return Boolean(o && f) && o.settledAt === null && o.tries < MAX_TRIES && this.landed(f, now);
  }

  // A batch has landed when the order is the one it makes, or has been still long enough.
  landed(f, now) {
    return isSameOrder(f.seen, f.expected) || now - f.seenAt >= (isSameOrder(f.seen, f.from) ? ECHO : SETTLE);
  }

  // Every space with its git, each worktree space under its main checkout's, and the drawn list of each machine
  // (side-order.js). Sets the real order to the drawn one.
  ordered(sp, ms, machineNames) {
    const { locations } = spaceLocations(sp, panes());
    const now = Date.now();
    const folders = loadFolders(), archived = loadArchive();
    const ready = new Set(ms.filter(m => m.layout === "ready").map(m => m.name ?? null));
    const known = new Map(), waits = new Map();
    const list = sp.map((w, i) => {
      const { key, cwd, machine } = locations[i];
      if (!this.shown.has(w.id) && (key in this.git || now - (this.born[w.id] ??= now) > 1500))
        this.shown.add(w.id);
      // Until its place has answered, a space has the git it had before: a cd must not take a worktree from its main.
      if (key in this.git && !this.unsure.has(key)) known.set(w.id, this.git[key]);
      else if (this.known.has(w.id)) known.set(w.id, this.known.get(w.id));
      else if (w.tabs?.length && cwd && ready.has(machine) && !this.unsure.has(key)) waits.set(w.id, this.waits.get(w.id) ?? now);
      return { w, i, g: known.get(w.id) ?? this.git[key] ?? null };
    });
    this.known = known;
    this.waits = waits;
    // A machine with a space that never answered keeps its order: that space could be a worktree.
    const open = [...waits].filter(([, at]) => now - at < GIT_WAIT);
    this.waitsUntil = open.length ? Math.min(...open.map(([, at]) => at)) + GIT_WAIT : null;
    const waiting = new Set(open.map(([id]) => machineOf(id)));
    const movable = [...ready].filter(machine => !waiting.has(machine));
    list.sort(storedOrder(folders, archived));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const worktrees = new Map();
    for (const r of list) {
      if (!nested(r)) continue;
      if (!worktrees.has(r.g.repo)) worktrees.set(r.g.repo, []);
      worktrees.get(r.g.repo).push({ ...r, tree: true });
    }
    const rows = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      rows.push({ ...r, tree: false });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      for (const k of worktrees.get(r.g.repo) ?? []) rows.push(k);
    }
    const trees = new Map(machineNames.map((machine) => [machine, sideTree({ rows, folders, archived, machine })]));
    this.arranged = { rows, folders, archived };
    this.order = sideOrder({ rows, folders, archived, machines: machineNames.map((name) => ({ name })), trees });
    this.setOrder(sp, movable, this.order, now);
    return trees;
  }

  // Moves the real spaces to `wanted`, each machine inside its own places; one that is not in `movable` keeps its order.
  setOrder(sp, movable, wanted, now) {
    const machineOfId = new Map(sp.map(w => [w.id, w.machine ?? null]));
    const queues = new Map();
    for (const id of wanted) {
      const machine = machineOfId.get(id);
      if (!queues.has(machine)) queues.set(machine, []);
      queues.get(machine).push(id);
    }
    const order = sp.map(w => w.id);
    const target = sp.map(w => movable.includes(w.machine ?? null) ? queues.get(w.machine ?? null).shift() : w.id);
    // What asks for this order, without the real order itself: another window that sorts in its own way must not count as news.
    const { rows, folders, archived } = this.arranged;
    const key = JSON.stringify([foldersRecord(folders).root, folders.parents, archived.spaces, rows.map(r => `${r.w.id} ${r.tree}`).sort(), movable]);
    if (this.ordering?.key !== key) this.ordering = { key, tries: 0, settledAt: null };
    const o = this.ordering;
    // The moves are places in the order they were made from: a batch made before the last one landed would be wrong, and a try lost.
    const f = this.flight;
    if (f && !isSameOrder(f.seen, order)) Object.assign(f, { seen: order.slice(), seenAt: now });
    if (f && this.landed(f, now)) this.flight = null;
    if (order.every((id, i) => id === target[i])) { o.settledAt ??= now; return; }
    if (o.settledAt !== null && now - o.settledAt >= HELD) o.tries = 0;
    o.settledAt = null;
    if (this.flight || o.tries >= MAX_TRIES) return;
    o.tries += 1;
    this.flight = { from: order.slice(), expected: target, seen: order.slice(), seenAt: now };
    // Simulate the batch so later indexes include earlier moves.
    for (let i = 0; i < target.length; i++) {
      const from = order.indexOf(target[i]);
      if (from === i) continue;
      run("space.move", { id: target[i], index: i + 1 });
      order.splice(i, 0, order.splice(from, 1)[0]);
    }
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed, sp, ms, colors) {
    const remote = [...new Set([...sp.map(s => s.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const machineNames = [null, ...remote];
    const trees = this.ordered(sp, ms, machineNames);
    // The narrow rail has no folders: every space that is not archived, in the same order.
    const itemsOf = m => (collapsed ? treeRows(trees.get(m)).map(row => ({ type: "space", row, depth: 0 })) : trees.get(m))
      .filter(item => item.type === "folder" || this.shown.has(item.row.w.id));
    const activeIn = items => items.findIndex(item => item.type === "space" && item.row.w.active);
    const draw = item => {
      if (item.type === "folder") return this.folder(item, t);
      const fill = markFill(t, colors[item.row.w.id]);
      return collapsed ? this.compact(item.row, t, fill) : this.withAgents(item, t, fill);
    };
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const loading = m => {
      const layout = ms.find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || sp.some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      const items = itemsOf(null);
      if (loading(null) && !items.length) return [loadingRow(null)];
      this.activeAt = activeIn(items);
      return items.map(draw);
    }
    return machineNames.flatMap((m) => {
      const mine = itemsOf(m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.foreground : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          this.save("machines.folded", [...this.folded]);
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.foreground).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.foreground : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.foreground : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.foreground).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const items = [cell(head), ...guidance, ...(folded ? [] : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = folded ? -1 : activeIn(mine);
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one.
  gitPlace(g, tree, name) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    return [repo, branch].filter(Boolean).join(" \u00b7 ");
  }

  // The place takes only what the name leaves, so the name is whole when it fits. The counts never shrink: a cut number is a wrong one.
  gitTail(where, t) {
    return h_flex().flex_1().min_w(0).justify_end().child(div().min_w(0).max_w(110).truncate().tooltip(where).text_size(11.5).text_color(t.dim).child(where));
  }

  gitCounts(g, t) {
    return h_flex().flex_none().gap(5).text_size(11.5).text_color(t.dim)
      .when(g.ahead > 0, (el) => el.child(div().child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().child(`\u2193${g.behind}`)));
  }

  // Spaces hidden from the list, of every machine; a click still shows one.
  archivedSection(t, colors) {
    const { rows, archived } = this.arranged;
    const hidden = archivedRows(rows, archived).filter((row) => this.shown.has(row.w.id));
    // With one list, the agents have no Archived section of their own.
    const away = this.agentList ? this.awayAgents : [];
    if (!hidden.length && !away.length) return [];
    const inside = (row) => (this.agentList ? this.agentsIn(row.w.id) : []);
    const head = archivedHeader(t, { id: "spaces-archived", count: hidden.length + away.length,
      needs: hidden.some((row) => row.w.status === "blocked" || stateOf(inside(row)) === "blocked") || stateOf(away) === "blocked",
      open: this.archivedOpen, toggle: () => { this.archivedOpen = !this.archivedOpen; } });
    if (!this.archivedOpen) return [head];
    this.noteAges([...hidden.flatMap(inside), ...away]);
    return [head,
      ...hidden.flatMap((row) => [this.row({ row, depth: 0 }, t, markFill(t, colors[row.w.id]), true),
        ...withLegs(inside(row).map((m) => unifiedAgentRows(t, this.agentList, m, indent(0) + 24, "space")), legsOf(t, markFill(t, colors[row.w.id]), 0, false))]),
      ...away.flatMap((m) => unifiedAgentRows(t, this.agentList, m, indent(0), "agent"))];
  }

  // Called before the rows are made: an age that turns in between is then drawn once more, not left behind.
  noteAges(members) { this.ages.push(...agesOf(members.map((m) => m.since))); }

  // Keeps what the title and the strip say. The keys for the next agent follow the drawing: the strip, then the spaces.
  noteDrawn(collapsed) {
    const { spaces: archived } = this.arranged.archived;
    const ids = this.order.filter((id) => !archived.includes(id));
    const members = ids.flatMap((id) => this.agentsIn(id)), top = stripMembers(members);
    this.drawn = { spaces: ids.length, members, strip: top };
    if (!collapsed) this.noteAges([...top.needs, ...top.pinned]);
    setAgentOrder([...new Set([...top.needs, ...top.pinned, ...members].map((m) => m.agent.address))]);
  }

  // The strip over the one-list view; null when no agent needs you and none is pinned.
  attention(t) {
    const rows = new Map(this.arranged.rows.map((row) => [row.w.id, row]));
    const placeOf = (a) => {
      const row = rows.get(a.space);
      return [a.space_name, row?.g ? this.gitPlace(row.g, row.tree, row.w.name) : "", machineOf(a.space)].filter(Boolean).join(" \u00b7 ");
    };
    return strip(t, this.agentList, this.drawn.strip, placeOf);
  }

  folder(item, t) {
    const here = { kind: "folder", id: item.id };
    // The active space keeps its row in a folded folder, so its agents are not hidden.
    const state = item.needs ? "blocked" : stateOf(item.held.filter(({ w }) => !w.active).flatMap(({ w }) => this.agentsIn(w.id)));
    return this.draggable(folderRow(t, { ...item, state }, this.edgeOn(here) === "into"), here, item.depth, t,
      () => changeFolders((m) => setFolded(m, item.id, !item.folded)))
      .on_mouse_down("right", () => openOverlay({ mod: "sh-side", kind: "popup", width: 216, height: 320, props: { menu: "folder", folder: item.id } }));
  }

  // How the drag marks a row: "before", "after" or "into"; null when it is not on it or the place is refused.
  edgeOn(here) {
    return this.pressed !== null && isSame(this.over, here) ? this.over.target?.edge ?? null : null;
  }

  // A row that can be pressed (`click`) and dropped on, and dragged when it `canMove`. `isWhole`: no agents show under it.
  draggable(el, here, depth, t, click, canMove = true, isWhole = true) {
    const edge = this.edgeOn(here);
    return this.droppable(el, here, click)
      .when(canMove && isSame(this.pressed, here) && !isSame(this.over, here), (el) => el.opacity(0.5))
      .when(edge === "before" || (edge === "after" && isWhole), (el) => el.child(this.dropLine(edge, depth, t)))
      .on_mouse_down("left", () => {
        this.pressed = here;
        this.over = here;
      });
  }

  dropLine(edge, depth, t) {
    return div().absolute().left(indent(depth) - 8).right(0).h(2).bg(t.accent)
      .when(edge === "after", line => line.bottom(0))
      .when(edge === "before", line => line.top(0));
  }

  // What is dragged can be dropped on it, as on `here`.
  droppable(el, here, click = () => {}) {
    return el.relative()
      .on_mouse_move((_e, cx) => {
        if (this.pressed === null || isSame(this.over, here)) return;
        this.over = { ...here, target: dropTarget({ source: this.pressed, over: here, ...this.arranged }) };
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed, target = isSame(this.over, here) ? this.over.target : null;
        this.pressed = null;
        this.over = null;
        if (isSame(from, here)) click();
        else if (from !== null && target) arrangeFolders((m) => (from.kind === "space" ? moveSpace : moveFolder)(m, from.id, target.dest));
        cx.notify();
      });
  }

  // A space and the agents that show under it, as one child of the list: `activeAt` counts children. A drop on an agent is
  // a drop on its space, and the line of a drop after the space is under the last agent.
  withAgents(item, t, fill) {
    const { row: { w, tree }, depth } = item;
    const members = shownAgents(this.agentsIn(w.id), this.isOpen(w.id));
    const row = this.row(item, t, fill);
    if (!members.length) return row;
    this.noteAges(members);
    const here = { kind: "space", id: w.id };
    const left = indent(depth) + (tree ? 46 : 24);
    const isAfter = this.edgeOn(here) === "after";
    const groups = members.map((m) => (this.agentList ? unifiedAgentRows(t, this.agentList, m, left) : [spaceAgentRow(t, m, left)]));
    const rows = withLegs(groups, legsOf(t, fill, depth, tree));
    return v_flex().flex_none().child(row).children(rows.map((el, i) => this.droppable(el, here)
      .when(isAfter && i === rows.length - 1, (el) => el.child(this.dropLine("after", depth, t)))));
  }

  row({ row: r, depth }, t, fill, isArchived = false) {
    const { w, g, tree } = r;
    const on = w.active;
    const emoji = EMOJI.exec(w.name)?.[0];
    const letters = lettersOn();
    const where = g ? this.gitPlace(g, tree, w.name) : "";
    const members = isArchived ? [] : this.agentsIn(w.id);
    const open = this.isOpen(w.id);
    // The mark of where you are goes down to the agent when its row shows.
    const shown = shownAgents(members, open);
    const isHead = this.agentList !== null && members.length > 0; // with one list, a space is the heading of its agents
    const isHere = on && !shown.some((m) => (this.agentList ? isWhereYouAre(this.agentList, m) : m.agent.focused));
    const el = v_flex()
      .id(`space-${w.id}`)
      .pl(indent(depth))
      .pr(8)
      .h(tree ? 28 : 30)
      .flex_none()
      .justify_center()
      .rounded(7)
      .when(isHere, (el) => el.bg(t.selected))
      .when(!isHere, (el) => el.hover((s) => s.bg(t.hover)));
    return hoverable(this.draggable(el, { kind: "space", id: w.id }, depth, t, () => run("space.select", { id: w.id }), !tree && !isArchived, !shown.length), this, w.id)
      .on_mouse_down("right", () => this.menu(r))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree && letters, el => el.child(letterMark(w.name, fill, 18, 10.5)))
          .when(!tree && !letters, el => el.child(h_flex().w(15).flex_none().items_center().justify_center()
            .child(emoji ? div().text_size(13).child(emoji) : div().size(10).rounded(2).bg(fill))))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().tooltip([w.name, where].filter(Boolean).join(" \u00b7 ")).text_color(on || isHead ? t.foreground : t.muted).when(isHead, el => el.font_semibold()).child(emoji && !tree ? w.name.slice(emoji.length).trimStart() : w.name))
          .child(where ? this.gitTail(where, t) : div().flex_1())
          .when(g?.ahead > 0 || g?.behind > 0, el => el.child(this.gitCounts(g, t)))
          .when(this.hovered === w.id && this.pressed === null, el => el.child(
            archiveButton(t, `space-${isArchived ? "restore" : "archive"}-${w.id}`, isArchived, () => {
              this.hovered = null; // the row leaves the pointer, and no hover-out comes
              isArchived ? restore("spaces", w.id) : archiveSpace(w.id);
            })))
          // Last, so the Archive button that comes with the pointer does not move it.
          .when(members.length > 0, el => el.child(agentsSeal(t, w.id, members, open, () => this.toggleAgents(w.id)))),
      );
  }

  compact(r, t, fill) {
    const { w } = r;
    const state = topState([w.status, ...this.agentsIn(w.id).map((m) => m.state)]);
    const emoji = EMOJI.exec(w.name)?.[0];
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .on_mouse_down("right", () => this.menu(r))
      .tooltip(w.name)
      // The same mark as the open list (the color dot a size up), so a folded space is still recognised.
      .child(lettersOn() ? letterMark(w.name, fill, 18, 10.5)
        : emoji ? div().text_size(14).child(emoji)
        : div().size(12).rounded(4).bg(fill).opacity(w.active ? 1 : 0.75))
      .child(state && state !== "idle" ? div().absolute().right(-4).child(AgentList.mark(t, state, true))
        : div().absolute().right(2).text_size(10).text_color(t.foreground).child("·")));
  }

  // `agentList`: given for the one-list view.
  rows(t, collapsed, sp, agentList = null) {
    this.agentList = agentList;
    const ms = machines();
    const colors = { ...(shared("space.colors") ?? {}) };
    let changed = false;
    // Absent spaces can be on a machine whose layout has not loaded yet.
    if (sp.length && this.machinesLoaded && ms.length && ms.every(m => m.layout === "ready")
      && this.machines.every(m => m.state === "connected" && ms.some(slot => slot.name === m.name))) {
      const ids = new Set(sp.map(p => p.id));
      for (const id of Object.keys(colors)) {
        if (ids.has(id)) continue;
        delete colors[id];
        changed = true;
      }
    }
    const counts = new Map(PALETTE.map(([token]) => [token, 0]));
    for (const color of Object.values(colors)) if (counts.has(color)) counts.set(color, counts.get(color) + 1);
    for (const p of sp) {
      if (colors[p.id] || p.name === "~") continue;
      let color = DEFAULT_COLOR;
      for (const [token, count] of counts) if (count < counts.get(color)) color = token;
      colors[p.id] = color;
      counts.set(color, counts.get(color) + 1);
      changed = true;
    }
    if (changed) setShared("space.colors", colors);
    const members = agentMembers(agentList?.read());
    this.agents = bySpace(members);
    this.awayAgents = members.filter((m) => m.isAway);
    this.toggled = loadSpaceIds(agentList ? FOLDED : OPENED);
    this.ages = [];
    const list = this.grouped(t, collapsed, sp, ms, colors);
    if (agentList) this.noteDrawn(collapsed);
    return collapsed ? list : [...list, ...this.archivedSection(t, colors)];
  }
}
