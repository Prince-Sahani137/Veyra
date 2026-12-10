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
  <title>Veyra APT Repository</title>
</head>
<body>
  <h1>Veyra APT Repository</h1>
  <p>Signed Debian package repository for the Veyra music player (amd64).</p>
  <p>Repository suite: <code>stable</code>; component: <code>main</code>.</p>
  <p>For installation instructions, visit
    <a href="https://github.com/Prince-Sahani137/Veyra/blob/main/docs/apt-repository.md">the Veyra APT setup guide</a>.
  </p>
  <p><a href="./veyra-archive-keyring-fingerprint.txt">Archive signing-key fingerprint</a></p>
</body>
</html>
HTML

echo "Built and verified signed Veyra APT repository:"
echo "  Package: $PACKAGE"
echo "  Version: $VERSION"
echo "  Architecture: $ARCHITECTURE"
echo "  Signing key: $KEY_FINGERPRINT"
echo "  Site directory: $SITE_DIR"
