#!/usr/bin/env bash
set -euo pipefail

DEB_PATH="${1:?Usage: build-apt-repository.sh <deb-file> <site-directory> [expected-version]}"
SITE_DIR_INPUT="${2:?Usage: build-apt-repository.sh <deb-file> <site-directory> [expected-version]}"
EXPECTED_VERSION="${3:-}"

: "${APT_SIGNING_KEY:?APT_SIGNING_KEY must contain the ASCII-armored private signing key}"
: "${APT_SIGNING_PASSPHRASE:?APT_SIGNING_PASSPHRASE must contain the signing-key passphrase}"

for command in dpkg-deb dpkg-scanpackages apt-ftparchive gzip gpg gpgv; do
    command -v "$command" >/dev/null 2>&1 || {
        echo "Required command not found: $command" >&2
        exit 1
    }
done

[[ -f "$DEB_PATH" ]] || {
    echo "Debian package not found: $DEB_PATH" >&2
    exit 1
}

PACKAGE="$(dpkg-deb -f "$DEB_PATH" Package)"
VERSION="$(dpkg-deb -f "$DEB_PATH" Version)"
ARCHITECTURE="$(dpkg-deb -f "$DEB_PATH" Architecture)"

[[ "$PACKAGE" == "veyra" ]] || {
    echo "Expected package name 'veyra', received '$PACKAGE'." >&2
    exit 1
}
[[ "$ARCHITECTURE" == "amd64" ]] || {
    echo "Expected amd64 package, received '$ARCHITECTURE'." >&2
    exit 1
}
if [[ -n "$EXPECTED_VERSION" && "$VERSION" != "$EXPECTED_VERSION" ]]; then
    echo "Release tag version '$EXPECTED_VERSION' does not match Debian package version '$VERSION'." >&2
    exit 1
fi

SITE_DIR="$(mkdir -p "$SITE_DIR_INPUT" && cd "$SITE_DIR_INPUT" && pwd)"
find "$SITE_DIR" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
mkdir -p \
    "$SITE_DIR/pool/main/v/veyra" \
    "$SITE_DIR/dists/stable/main/binary-amd64"

cp "$DEB_PATH" "$SITE_DIR/pool/main/v/veyra/veyra_${VERSION}_amd64.deb"

cd "$SITE_DIR"

dpkg-scanpackages --arch amd64 pool /dev/null > dists/stable/main/binary-amd64/Packages
gzip -9n -c dists/stable/main/binary-amd64/Packages \
    > dists/stable/main/binary-amd64/Packages.gz

apt-ftparchive \
    -o APT::FTPArchive::Release::Origin="Veyra" \
    -o APT::FTPArchive::Release::Label="Veyra" \
    -o APT::FTPArchive::Release::Suite="stable" \
    -o APT::FTPArchive::Release::Codename="stable" \
    -o APT::FTPArchive::Release::Architectures="amd64" \
    -o APT::FTPArchive::Release::Components="main" \
    -o APT::FTPArchive::Release::Description="Veyra desktop music player" \
    release dists/stable > dists/stable/Release

GPG_HOME="$(mktemp -d)"
chmod 0700 "$GPG_HOME"
cleanup() {
    GNUPGHOME="$GPG_HOME" gpgconf --kill all >/dev/null 2>&1 || true
    rm -rf "$GPG_HOME"
}
trap cleanup EXIT
export GNUPGHOME="$GPG_HOME"

printf '%s' "$APT_SIGNING_KEY" | gpg --batch --import

KEY_FINGERPRINT="$(
    gpg --batch --with-colons --list-secret-keys |
        awk -F: '$1 == "fpr" { print $10; exit }'
)"
[[ -n "$KEY_FINGERPRINT" ]] || {
    echo "No private signing key was found in APT_SIGNING_KEY." >&2
    exit 1
}

gpg --batch --export "$KEY_FINGERPRINT" > "$SITE_DIR/veyra-archive-keyring.gpg"
printf '%s\n' "$KEY_FINGERPRINT" > "$SITE_DIR/veyra-archive-keyring-fingerprint.txt"

gpg --batch --yes --pinentry-mode loopback \
    --passphrase "$APT_SIGNING_PASSPHRASE" \
    --local-user "$KEY_FINGERPRINT" --digest-algo SHA256 \
    --clearsign --output dists/stable/InRelease dists/stable/Release

gpg --batch --yes --pinentry-mode loopback \
    --passphrase "$APT_SIGNING_PASSPHRASE" \
    --local-user "$KEY_FINGERPRINT" --digest-algo SHA256 \
    --detach-sign --output dists/stable/Release.gpg dists/stable/Release

# Verify both signatures against the public key exported into the site.
# Use an absolute path: GNUPGHOME is a temporary directory, and gpgv
# resolves relative --keyring paths from that directory.
gpgv --keyring "$SITE_DIR/veyra-archive-keyring.gpg" dists/stable/InRelease
gpgv --keyring "$SITE_DIR/veyra-archive-keyring.gpg" \
    dists/stable/Release.gpg dists/stable/Release

grep -Fqx "Package: veyra" dists/stable/main/binary-amd64/Packages
grep -Fqx "Version: $VERSION" dists/stable/main/binary-amd64/Packages
grep -Fqx "Architecture: amd64" dists/stable/main/binary-amd64/Packages
grep -Fq "Filename: pool/main/v/veyra/veyra_${VERSION}_amd64.deb" \
    dists/stable/main/binary-amd64/Packages
grep -Fq "main/binary-amd64/Packages.gz" dists/stable/Release

touch .nojekyll
cat > index.html <<'HTML'
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Signed Debian package repository for the Veyra music player.">
  <title>Veyra APT Repository</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f7f7f8;
      --card: #ffffff;
      --text: #18181b;
      --muted: #62626b;
      --border: #e4e4e7;
      --accent: #2563eb;
      --code: #f4f4f5;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0b0b0d;
        --card: #151518;
        --text: #f4f4f5;
        --muted: #a1a1aa;
        --border: #27272a;
        --accent: #60a5fa;
        --code: #1d1d21;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font: 16px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    main { max-width: 820px; margin: 0 auto; padding: 56px 24px 72px; }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border: 1px solid var(--border);
      border-radius: 999px;
      color: var(--muted);
      font-size: 12px;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    h1 {
      margin: 16px 0 8px;
      font-size: clamp(2rem, 5vw, 3rem);
      letter-spacing: -0.03em;
      line-height: 1.1;
    }
    h2 { margin: 0 0 16px; font-size: 1.1rem; }
    .lede { margin: 0 0 32px; color: var(--muted); font-size: 1.1rem; max-width: 62ch; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 24px;
    }
    pre {
      margin: 0;
      padding: 16px;
      overflow-x: auto;
      background: var(--code);
      border-radius: 10px;
      font-size: 13px;
      line-height: 1.55;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .meta {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin: 16px 0;
    }
    .meta div {
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .meta dt { color: var(--muted); font-size: 12px; letter-spacing: 0.04em; text-transform: uppercase; }
    .meta dd { margin: 2px 0 0; }
    .links ul { margin: 0; padding-left: 20px; }
    .links li + li { margin-top: 8px; }
    a { color: var(--accent); }
    footer { margin-top: 28px; color: var(--muted); font-size: 14px; }
    @media (max-width: 600px) {
      main { padding-top: 36px; }
      .meta { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <main>
    <header>
      <span class="badge">Signed Debian repository</span>
      <h1>Veyra for Linux</h1>
      <p class="lede">Install and update the Veyra music player with APT. Packages are published for Debian-based distributions on amd64 and signed with the Veyra archive key.</p>
    </header>

    <section class="card">
      <h2>Install with APT</h2>
      <pre><code>sudo install -d -m 0755 /etc/apt/keyrings

curl -fsSL https://prince-sahani137.github.io/Veyra/veyra-archive-keyring.gpg \
  | sudo tee /etc/apt/keyrings/veyra-archive-keyring.gpg >/dev/null
sudo chmod 0644 /etc/apt/keyrings/veyra-archive-keyring.gpg

echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/veyra-archive-keyring.gpg] https://prince-sahani137.github.io/Veyra stable main" \
  | sudo tee /etc/apt/sources.list.d/veyra.list >/dev/null

sudo apt update
sudo apt install veyra</code></pre>
    </section>

    <dl class="meta">
      <div><dt>Suite</dt><dd><code>stable</code></dd></div>
      <div><dt>Component</dt><dd><code>main</code></dd></div>
      <div><dt>Architecture</dt><dd><code>amd64</code></dd></div>
    </dl>

    <section class="card links">
      <h2>Repository details</h2>
      <ul>
        <li><a href="./veyra-archive-keyring.gpg">Archive signing key</a> (<a href="./veyra-archive-keyring-fingerprint.txt">fingerprint</a>)</li>
        <li><a href="https://github.com/Prince-Sahani137/Veyra/blob/main/docs/apt-repository.md">Full setup and maintainer guide</a></li>
        <li><a href="https://github.com/Prince-Sahani137/Veyra/releases">Previous versions and other platforms</a></li>
        <li><a href="https://github.com/Prince-Sahani137/Veyra">Veyra source code on GitHub</a></li>
      </ul>
    </section>

    <footer>Maintained by Prince Sahani · Updates are published automatically from tagged Veyra releases.</footer>
  </main>
</body>
</html>
HTML

echo "Built and verified signed Veyra APT repository:"
echo "  Package: $PACKAGE"
echo "  Version: $VERSION"
echo "  Architecture: $ARCHITECTURE"
echo "  Signing key: $KEY_FINGERPRINT"
echo "  Site directory: $SITE_DIR"
