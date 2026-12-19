// Downloads the standalone yt-dlp build that Tauri bundles as a sidecar.
// The release is pinned in scripts/ytdlp-version.txt and verified against
// yt-dlp's published SHA2-256SUMS before it is written.
// Tauri wants the file named `<name>-<target-triple>[.exe]` in src-tauri/binaries.
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const triple = /host: (\S+)/.exec(execSync("rustc -vV", { encoding: "utf8" }))?.[1];
const targets = {
  "x86_64-unknown-linux-gnu": { asset: "yt-dlp_linux", suffix: "" },
  "aarch64-unknown-linux-gnu": { asset: "yt-dlp_linux_aarch64", suffix: "" },
  "x86_64-pc-windows-msvc": { asset: "yt-dlp.exe", suffix: ".exe" },
  // Official standalone macOS build is universal (Intel + Apple Silicon).
  "x86_64-apple-darwin": { asset: "yt-dlp_macos", suffix: "" },
  "aarch64-apple-darwin": { asset: "yt-dlp_macos", suffix: "" },
};
const target = targets[triple];
if (!target) throw new Error(`No standalone yt-dlp build known for ${triple}`);

const versionFile = "scripts/ytdlp-version.txt";
const version = readFileSync(versionFile, "utf8").trim();
if (!/^\d{4}\.\d{2}\.\d{2}$/.test(version)) {
  throw new Error(`Invalid pinned yt-dlp version in ${versionFile}: ${version}`);
}

const baseUrl = `https://github.com/yt-dlp/yt-dlp/releases/download/${version}`;
const assetUrl = `${baseUrl}/${target.asset}`;
const checksumsUrl = `${baseUrl}/SHA2-256SUMS`;
const fetchOptions = { signal: AbortSignal.timeout(120_000) };

async function fetchBytes(url) {
  const response = await fetch(url, fetchOptions);
  if (!response.ok) {
    throw new Error(`Download failed (${response.status} ${response.statusText}): ${url}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

const [binary, checksums] = await Promise.all([
  fetchBytes(assetUrl),
  fetchBytes(checksumsUrl),
]);
const checksumEntry = checksums
  .toString("utf8")
  .split(/\r?\n/)
  .map((line) => /^([a-f0-9]{64})\s+\*?(.+?)\s*$/i.exec(line))
  .find((match) => match?.[2] === target.asset);
const expectedHash = checksumEntry?.[1]?.toLowerCase();
if (!expectedHash) {
  throw new Error(`No SHA-256 entry for ${target.asset} in ${checksumsUrl}`);
}

const actualHash = createHash("sha256").update(binary).digest("hex");
if (actualHash !== expectedHash) {
  throw new Error(
    `yt-dlp checksum mismatch for ${target.asset}: expected ${expectedHash}, got ${actualHash}`,
  );
}

mkdirSync("src-tauri/binaries", { recursive: true });
const destination = `src-tauri/binaries/veyra-yt-dlp-${triple}${target.suffix}`;
writeFileSync(destination, binary);
chmodSync(destination, 0o755);
console.log(`Verified yt-dlp ${version} (${actualHash}) and saved ${destination}`);
