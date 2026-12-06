import { readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const playlistDirectory = fileURLToPath(
  new URL("../src/components/playlist/", import.meta.url),
);
const legacyNames = new Set(["importeditems.ts", "importeditems.tsx"]);

let removed = 0;
for (const entry of await readdir(playlistDirectory)) {
  if (!legacyNames.has(entry.toLowerCase())) continue;
  await rm(path.join(playlistDirectory, entry), { force: true });
  console.log(`Removed stale playlist module: ${entry}`);
  removed += 1;
}

if (removed === 0) {
  console.log("No stale playlist module casing conflicts found.");
}
