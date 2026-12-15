// [critical] guards that scripts/lint.js must keep. scripts/lint.js is run as a child process on small fixture
// repos under the temp folder (never on the real tree). The fixture holds a copy of the real scripts/lint.js.
//   AC-FND-12  no mod or script calls layout.set or touches layouts/.state (rule L8)
//   AC-MOD-5   Send to agent never submits: no key send, no newline task (rule L10)
//   AC-GIT-5 / AC-CHG-6  no force push, no amend, no skipped hooks, no empty or all-in commit (rule L11)
//   AC-CHG-7   no delete outside the Trash path of the copied code (rule L12)
import { test } from "node:test";
import { MAIN, fails, passes } from "./support/lint-fixture.js";

const inMod = (src, file = "mods/sh-files/main.js") => ({ [file]: MAIN + src + "\n" });

test("AC-FND-12 a clean fixture passes, so every failure below is the seeded fault", () => passes({}));

// ---- AC-FND-12 (L8) ----
test("AC-FND-12 a mod that calls layout.set fails and names the file and the call", () => {
  for (const call of [
    'export const bad = (run) => run("layout.set", { id: "root" });',
    "export const bad = (run) => run('layout.set', {});",
    'export const bad = (herdr) => herdr.run( "layout.set" , {});',
    "export const bad = `layout.set`;",
  ]) fails(inMod(call), /mods\/sh-files\/main\.js/, /layout\.set/);
});
test("AC-FND-12 layout.set fails in any file of a mod folder, not only main.js", () => {
  fails(inMod('export const bad = "layout.set";', "mods/sh-rail/rail-view.js"), /mods\/sh-rail\/rail-view\.js/, /layout\.set/);
});
test("AC-FND-12 a script that calls layout.set fails", () => {
  fails({ "scripts/solo.js": 'export const bad = "layout.set";\n' }, /scripts\/solo\.js/, /layout\.set/);
});
test("AC-FND-12 a mod that names layouts/.state fails and names the file", () => {
  for (const src of [
    'export const bad = (home) => `${home}/layouts/.state/slate-herdr.json`;',
    'export const bad = (writeTextFile) => writeTextFile("layouts/.state/slate-herdr.json", "{}");',
    'export const bad = (join, home) => join(home, "layouts", ".state", "x.json");',
    "export const bad = (join, home) => join(home, 'layouts', '.state');",
    'export const STATE = ".state";',
  ]) fails(inMod(src), /mods\/sh-files\/main\.js/, /\.state/);
});
test("AC-FND-12 a script that names layouts/.state fails", () => {
  fails({ "scripts/solo.js": 'export const bad = "layouts/.state/x.json";\n' }, /scripts\/solo\.js/, /\.state/);
});
test("AC-FND-12 the clicks that Herdr saves (layout.select, layout.show, layout.hide, layout.resize, layout.toggle) pass", () => {
  passes(inMod([
    'export const a = (run) => run("layout.select", { stack: "side-body", child: "git" });',
    'export const b = (run) => run("layout.show", { id: "side-panel" });',
    'export const c = (run) => run("layout.hide", { id: "side-panel" });',
    'export const d = (run) => run("layout.resize", { id: "side-panel", px: 348 });',
    'export const e = (run) => run("layout.toggle", { id: "side-panel" });',
  ].join("\n")));
});

// ---- AC-MOD-5 (L10) ----
test("AC-MOD-5 a mod that sends keys or a task to a terminal fails (terminal.send_key, terminal.send, hc send, send:, \"enter\", task:)", () => {
  for (const [src, word] of [
    ['export const bad = (run) => run("terminal.send_key", { key: "x" });', /send_key/],
    ['export const bad = (run) => run("terminal.send", { text: "x" });', /terminal\.send/],
    ['export const bad = (exec) => exec("hc send hello");', /hc send/],
    ['export const bad = { send: "text" };', /send:/],
    ['export const bad = { key: "enter" };', /enter/i],
    ["export const bad = { key: 'enter' };", /enter/i],
    ['export const bad = { key: "Enter" };', /enter/i],
    ["export const bad = { key: 'Enter' };", /enter/i],
    ['export const bad = { task: "do it" };', /task:/],
  ]) fails(inMod(src), /mods\/sh-files\/main\.js/, word);
});
test("AC-MOD-5 terminal.paste and the words 'press Enter' in a message pass (paste is the only way in)", () => {
  passes(inMod([
    'export const a = (run) => run("terminal.paste", { text: "src/a.js" });',
    'export const note = "Review the text, then press Enter yourself.";',
  ].join("\n")));
});

// ---- AC-GIT-5 and AC-CHG-6 (L11) ----
test("AC-GIT-5 a mod with a force flag fails: --force, --force-with-lease, -f", () => {
  for (const [src, word] of [
    ['export const bad = ["push", "--force"];', /--force/],
    ['export const bad = ["push", "--force-with-lease"];', /--force-with-lease/],
    ['export const bad = "git push -f origin main";', /[^a-z]-f\b/],
    ['export const bad = ["push", "-f"];', /[^a-z]-f\b/],
  ]) fails(inMod(src), /mods\/sh-files\/main\.js/, word);
});
test("AC-CHG-6 a mod with --amend, --no-verify, --allow-empty or commit -a fails", () => {
  for (const [src, word] of [
    ['export const bad = ["commit", "--amend", "-m", "x"];', /--amend/],
    ['export const bad = ["commit", "--no-verify", "-m", "x"];', /--no-verify/],
    ['export const bad = ["commit", "--allow-empty", "-m", "x"];', /--allow-empty/],
    ['export const bad = "git commit -a -m x";', /commit -a/],
    ['export const bad = (m) => ["commit", "-a", "-m", m];', /commit -a|"-a"|-a\b/],
    ['export const bad = (m) => ["commit", "-am", m];', /commit -a|-am|-a\b/],
    ['export const bad = "git commit -am x";', /commit -a|-am|-a\b/],
  ]) fails(inMod(src), /mods\/sh-files\/main\.js/, word);
});
test("AC-GIT-5 safe git words pass: --ff-only, --no-rebase, --no-autostash, --no-optional-locks, commit -m, a name that holds 'force'", () => {
  passes(inMod([
    'export const pull = ["pull", "--ff-only", "--no-rebase", "--no-autostash"];',
    'export const status = ["--no-optional-locks", "status", "--porcelain=v1"];',
    'export const commit = (m) => ["commit", "-m", m];',
    'export const reinforce = 1;',
  ].join("\n")));
});

// ---- AC-CHG-7 (L12) ----
test("AC-CHG-7 a mod that deletes files fails: rm, rmdir, unlink, fs/promises, find -delete", () => {
  for (const [src, word] of [
    ['export const bad = (exec) => exec("rm", ["-rf", "x"]);', /\brm/],
    ['import { rmSync } from "node:fs";\nexport const bad = (p) => rmSync(p);', /\brm/],
    ['export const bad = (fs, p) => fs.rmdirSync(p);', /rmdir/],
    ['export const bad = (fs, p) => fs.unlinkSync(p);', /unlink/],
    ['import { readFile } from "node:fs/promises";\nexport const bad = readFile;', /fs\/promises/],
    ['export const bad = "find . -delete";', /delete/],
  ]) fails(inMod(src), /mods\/sh-files\/main\.js/, word);
});
test("AC-CHG-7 words that only contain rm (term, confirm, format, firm) pass", () => {
  passes(inMod('export const term = 1;\nexport const confirm = 2;\nexport const format = (x) => x;\nexport const firm = 3;'));
});
