// Files module, the path helpers of every Files file. A path is relative ("" is the root) or absolute, with "/" and none at the end.
// Pure: no imports. Finder gives names in NFD and a listing gives them as they are on disk: paths are compared in NFC and never rewritten (R115).
export const dirOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const leafOf = (path) => path.slice(path.lastIndexOf("/") + 1);
export const absOf = (root, path) => (path ? `${root}/${path}` : root);

const nfc = (text) => text.normalize("NFC");
export const samePath = (a, b) => nfc(a) === nfc(b);
// `path` is the folder itself or below it (`src-old` is not inside `src`).
export const isInside = (path, folder) => samePath(path, folder) || nfc(path).startsWith(`${nfc(folder).replace(/\/+$/, "")}/`);
