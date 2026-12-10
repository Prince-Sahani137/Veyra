// Downloads the standalone yt-dlp build that Tauri bundles as a sidecar.
// Tauri wants the file named `<name>-<target-triple>[.exe]` in src-tauri/binaries.
import { execSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";

const triple = /host: (\S+)/.exec(execSync("rustc -vV", { encoding: "utf8" }))?.[1];
const assets = {
  "x86_64-unknown-linux-gnu": ["yt-dlp_linux", ""],
  "aarch64-unknown-linux-gnu": ["yt-dlp_linux_aarch64", ""],
  "x86_64-pc-windows-msvc": ["yt-dlp.exe", ".exe"],
  // Official standalone macOS build is universal (Intel + Apple Silicon).
  "x86_64-apple-darwin": ["yt-dlp_macos", ""],
  "aarch64-apple-darwin": ["yt-dlp_macos", ""],
};
const [asset, ext] = assets[triple] ?? [];
if (!asset) throw new Error(`No standalone yt-dlp build known for ${triple}`);

const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
const response = await fetch(url);
if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);

mkdirSync("src-tauri/binaries", { recursive: true });
const target = `src-tauri/binaries/veyra-yt-dlp-${triple}${ext}`;
writeFileSync(target, Buffer.from(await response.arrayBuffer()));
chmodSync(target, 0o755);
console.log(`Saved ${target}`);
