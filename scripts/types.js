// Type check of lib/ with TypeScript (`npm run types`). The code stays JavaScript: tsc only reads it, and the types are JSDoc comments.
// The files of scripts/upstream.json cannot change, so their faults are counted and do not fail the check.
// Exit 0 when the own files are clean, 1 with one line per fault, 2 when tsc is missing or does not run.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const upstream = JSON.parse(readFileSync(new URL("./upstream.json", import.meta.url), "utf8"));
const r = spawnSync("tsc", ["-p", ".", "--pretty", "false"], { cwd: root, encoding: "utf8" });
if (r.error) {
  console.error(r.error.code === "ENOENT" ? "types: tsc is not in PATH (TypeScript 5 or later: npm install -g typescript)" : `types: ${r.error.message}`);
  process.exit(2);
}
// A fault starts at the first column; the indented lines below it explain it.
const faults = r.stdout.split(/\n(?=\S)/).map((f) => f.trimEnd()).filter(Boolean);
const isUpstream = (fault) => { const name = /^lib\/([^/(]+)\(\d+,\d+\): error /.exec(fault)?.[1]; return name !== undefined && Object.hasOwn(upstream, name); };
const own = faults.filter((f) => !isUpstream(f));
if (own.length) {
  console.error(own.join("\n"));
  process.exit(1);
}
// tsc ends with 1 or 2 when it found faults. Another end, words in stderr or a failure with no fault: it did not finish, so its list
// can be cut. Never call that clean.
if (![0, 1, 2].includes(r.status) || r.stderr.trim() || (r.status !== 0 && !faults.length)) {
  console.error(`types: tsc ended with ${r.status ?? r.signal}: ${r.stderr.trim()}`);
  process.exit(2);
}
console.log(`types ok (${faults.length} known in the upstream copies)`);
