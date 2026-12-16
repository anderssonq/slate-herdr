// A full commit hash. Canonical copy: lib/git-hash.js. Pure.
const HASH = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
// So nothing that looks like a flag, a name or a path.
export const isHash = (value) => typeof value === "string" && HASH.test(value);
