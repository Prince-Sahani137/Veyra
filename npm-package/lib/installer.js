
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const REPO = "Prince-Sahani137/Veyra";
const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;

async function request(url) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "veyra-music-installer"
    },
    signal: AbortSignal.timeout(180000)
  });

  if (!response.ok) {
    throw new Error(
      `Request failed (${response.status}): ${url}`
    );
  }

  return response;
}

function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    windowsHide: false
  });

  if (result.error) {
    throw result.error;
  }

  if (result.signal) {
    throw new Error(`${command} was terminated by ${result.signal}.`);
  }

  if (result.status !== 0) {
    throw new Error(
      `${command} exited with code ${result.status ?? "unknown"}.`
    );
  }
}

export async function getLatestRelease() {
  const response = await request(API_URL);
  const release = await response.json();

  if (!release.tag_name || !Array.isArray(release.assets)) {
    throw new Error("Invalid GitHub release response.");
  }

  if (release.assets.length === 0) {
    throw new Error("The latest release has no downloadable assets.");
  }

  return release;
}

function selectAsset(release) {
  let pattern;

  if (process.platform === "linux") {
    if (process.arch !== "x64") {
      throw new Error(
        "Veyra currently supports x64 Linux installations only."
      );
    }

    pattern = /_amd64\.deb$/i;
  } else if (process.platform === "win32") {
    if (process.arch !== "x64") {
      throw new Error(
        "Veyra currently supports x64 Windows installations only."
      );
    }

    pattern = /_x64-setup\.exe$/i;
  } else {
    throw new Error(
      `Unsupported operating system: ${process.platform}`
    );
  }

  const asset = release.assets.find(item =>
  pattern.test(item.name)
  );

  const checksum = release.assets.find(item =>
  item.name === "SHA256SUMS.txt"
  );

  if (!asset) {
    throw new Error(
      `No compatible installer found in release ${release.tag_name}.`
    );
  }

  if (!checksum) {
    throw new Error(
      "SHA256SUMS.txt is missing from the GitHub release."
    );
  }

  return { asset, checksum };
}

async function download(url, destination, expectedSize) {
  const parsedUrl = new URL(url);

  if (parsedUrl.protocol !== "https:") {
    throw new Error("Refusing to download from a non-HTTPS URL.");
  }

  const response = await request(url);
  const buffer = Buffer.from(await response.arrayBuffer());

  if (buffer.length === 0) {
    throw new Error("The downloaded file is empty.");
  }

  if (
    Number.isSafeInteger(expectedSize) &&
    expectedSize > 0 &&
    buffer.length !== expectedSize
  ) {
    throw new Error(
      `Download size mismatch for ${destination}.`
    );
  }

  await writeFile(destination, buffer);

  return buffer;
}

function verifyChecksum(buffer, filename, checksumText) {
  let expected;

  for (const line of checksumText.split(/\r?\n/)) {
    const match = line.trim().match(
      /^([a-fA-F0-9]{64})\s+(.+)$/
    );

    if (!match) {
      continue;
    }

    const listedFilename = match[2]
    .trim()
    .replace(/^\*/, "")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "");

    const basename = listedFilename.split("/").pop();

    if (basename === filename) {
      expected = match[1].toLowerCase();
      break;
    }
  }

  if (!expected) {
    throw new Error(
      `No checksum found for ${filename}.`
    );
  }

  const actual = createHash("sha256")
  .update(buffer)
  .digest("hex");

  if (actual !== expected) {
    throw new Error(
      `SHA-256 verification failed for ${filename}. Installation aborted.`
    );
  }

  console.log("SHA-256 checksum verified.");
}

async function ensureDebianBasedLinux() {
  let osRelease;

  try {
    osRelease = await readFile("/etc/os-release", "utf8");
  } catch {
    throw new Error(
      "Cannot identify this Linux distribution."
    );
  }

  const getValue = key => {
    const match = osRelease.match(
      new RegExp(`^${key}=(.*)$`, "m")
    );

    return match
    ? match[1].trim().replace(/^["']|["']$/g, "").toLowerCase()
    : "";
  };

  const id = getValue("ID");
  const idLike = getValue("ID_LIKE").split(/\s+/);

  const supported =
  id === "debian" ||
  id === "ubuntu" ||
  idLike.includes("debian") ||
  idLike.includes("ubuntu");

  if (!supported) {
    throw new Error(
      "The DEB installer requires Debian or an Ubuntu-based distribution."
    );
  }

  const aptCheck = spawnSync("apt", ["--version"], {
    stdio: "ignore"
  });

  if (aptCheck.error || aptCheck.status !== 0) {
    throw new Error("APT was not found on this system.");
  }
}

async function installLinux(installerPath) {
  await ensureDebianBasedLinux();

  console.log("Installing Veyra through APT...");

  const isRoot =
  typeof process.getuid === "function" &&
  process.getuid() === 0;

  if (isRoot) {
    run("apt", ["install", "-y", installerPath]);
  } else {
    run("sudo", ["apt", "install", "-y", installerPath]);
  }
}

function installWindows(installerPath) {
  console.log("Starting the Veyra Windows installer...");

  // NSIS uses the current-user installation mode
  // configured in Veyra's Tauri configuration.
  run(installerPath, []);
}

export async function installVeyra() {
  const release = await getLatestRelease();
  const { asset, checksum } = selectAsset(release);

  const directory = await mkdtemp(
    join(tmpdir(), "veyra-music-")
  );

  try {
    console.log(`Veyra ${release.tag_name} detected.`);
    console.log(`Downloading ${asset.name}...`);

    const installerPath = join(directory, asset.name);
    const checksumPath = join(directory, checksum.name);

    const [installerBuffer, checksumBuffer] = await Promise.all([
      download(
        asset.browser_download_url,
        installerPath,
        asset.size
      ),
      download(
        checksum.browser_download_url,
        checksumPath,
        checksum.size
      )
    ]);

    verifyChecksum(
      installerBuffer,
      asset.name,
      checksumBuffer.toString("utf8")
    );

    if (process.platform === "linux") {
      await installLinux(installerPath);
    } else if (process.platform === "win32") {
      installWindows(installerPath);
    }

    console.log(
      `Veyra ${release.tag_name} installation completed successfully.`
    );
  } finally {
    await rm(directory, {
      recursive: true,
      force: true
    });
  }
}
