// AC-D4-OP-1 [critical: data], part 1 of 4 (R147(10): the critical tests of D4c run in four files, in parallel): the three writes that make or
// delete a ref: "New branch here…", "New tag here…" (menu of a commit) and "Delete branch…" (menu of a local branch in Refs).
// Every one goes by the same road: the right press on the row, the row of the REAL popup copy (the request it posts), the card, the yes, the
// re-check, the lock, the root and .git check, ONE write, the outcome. Real scratch repos; EVERY exec of the module is recorded and every exec
// that is not a READ command counts as a write (tests/support/d4c-kit.js); the module is driven through mods/sh-git/main.js with a cx that dies
// when the call returns. After a test the whole state that must not change is compared: HEAD, the branch, every ref, `git status`, the index,
// the content of every file (untracked and ignored too) and the stash list (hash and message).
// The tests themselves are `op1Tests` of the kit (the stash file runs the same ones for the three stash writes).
import { after } from "node:test";
import { cleanTemps } from "./support/repo-kit.js";
import { OPS, op1Tests } from "./support/d4c-kit.js";

after(cleanTemps);

op1Tests(OPS.filter((op) => ["branch-at", "tag-at", "branch-delete"].includes(op.id)));
