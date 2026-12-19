// Downloads a pinned official Deno runtime and verifies its published SHA-256
// checksum before Tauri packages it as an external sidecar.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const triple = /host: (\S+)/.exec(
  execFileSync("rustc", ["-vV"], { encoding: "utf8" }),
)?.[1];

const targets = {
  "x86_64-unknown-linux-gnu": {
    archive: "deno-x86_64-unknown-linux-gnu.zip",
    executable: "deno",
    suffix: "",
  },
  "aarch64-unknown-linux-gnu": {
    archive: "deno-aarch64-unknown-linux-gnu.zip",
    executable: "deno",
    suffix: "",
  },
  "x86_64-pc-windows-msvc": {
    archive: "deno-x86_64-pc-windows-msvc.zip",
    executable: "deno.exe",
    suffix: ".exe",
  },
  "aarch64-apple-darwin": {
    archive: "deno-aarch64-apple-darwin.zip",
    executable: "deno",
    suffix: "",
  },
  "x86_64-apple-darwin": {
    archive: "deno-x86_64-apple-darwin.zip",
    executable: "deno",
    suffix: "",
  },
};

const target = targets[triple];
if (!target) {
  throw new Error(`No bundled Deno runtime is configured for Rust target ${triple ?? "unknown"}`);
}

const versionFile = path.join("scripts", "deno-version.txt");
const version = readFileSync(versionFile, "utf8").trim().replace(/^v/, "");
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`Invalid pinned Deno version in ${versionFile}: ${version}`);
}

const baseUrl = `https://github.com/denoland/deno/releases/download/v${version}`;
const archiveUrl = `${baseUrl}/${target.archive}`;
const checksumUrl = `${archiveUrl}.sha256sum`;
const fetchOptions = { signal: AbortSignal.timeout(120_000) };

async function fetchBytes(url) {
  const response = await fetch(url, fetchOptions);
  if (!response.ok) {
    throw new Error(`Download failed (${response.status} ${response.statusText}): ${url}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

const [archiveBytes, checksumBytes] = await Promise.all([
  fetchBytes(archiveUrl),
  fetchBytes(checksumUrl),
]);
const checksumText = checksumBytes.toString("utf8").trim();

// Deno publishes Unix-style sha256sum output for Linux/macOS, but its Windows
// checksum assets use PowerShell Get-FileHash output:
//   Algorithm : SHA256
//   Hash      : <64 hex characters>
//   Path      : ...
// Accept both formats while requiring an actual SHA-256 digest.
const unixChecksum = /^\s*([a-f0-9]{64})(?:\s+\*?[^\r\n]+)?\s*$/im.exec(checksumText);
const powershellAlgorithm = /^\s*Algorithm\s*:\s*SHA256\s*$/im.test(checksumText);
const powershellChecksum = powershellAlgorithm
  ? /^\s*Hash\s*:\s*([a-f0-9]{64})\s*$/im.exec(checksumText)
  : null;
const expectedHash = (unixChecksum?.[1] ?? powershellChecksum?.[1])?.toLowerCase();
if (!expectedHash) {
  throw new Error(
    `Could not parse a SHA-256 checksum from ${checksumUrl}. Checksum response was: ${checksumText.slice(0, 300)}`,
  );
}

const actualHash = createHash("sha256").update(archiveBytes).digest("hex");
if (actualHash !== expectedHash) {
  throw new Error(
    `Deno archive checksum mismatch for ${target.archive}: expected ${expectedHash}, got ${actualHash}`,
  );
}

const tempDir = mkdtempSync(path.join(os.tmpdir(), "veyra-deno-"));
try {
  const archivePath = path.join(tempDir, target.archive);
  writeFileSync(archivePath, archiveBytes);
  const extractDir = path.join(tempDir, "extracted");
  mkdirSync(extractDir, { recursive: true });
  // Use native archive tools so no extra npm dependency is needed.
  const isWindows = process.platform === "win32";
  if (isWindows) {
    const escapedArchive = archivePath.replaceAll("'", "''");
    const escapedDestination = extractDir.replaceAll("'", "''");
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${escapedArchive}', '${escapedDestination}')`,
      ],
      { stdio: "inherit" },
    );
  } else {
    execFileSync("unzip", ["-q", archivePath, "-d", extractDir], { stdio: "inherit" });
  }

  const extractedExecutable = path.join(extractDir, target.executable);
  const destinationDir = path.join("src-tauri", "binaries");
  const destination = path.join(destinationDir, `deno-${triple}${target.suffix}`);
  mkdirSync(destinationDir, { recursive: true });
  copyFileSync(extractedExecutable, destination);
  if (!isWindows) chmodSync(destination, 0o755);
  console.log(`Verified Deno ${version} (${actualHash}) and saved ${destination}`);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
