# Veyra APT repository

This document covers the one-time maintainer setup and the installation steps for Linux users.

The repository is published as a signed APT archive at:

`https://prince-sahani137.github.io/Veyra/`

It currently publishes the `amd64` Debian package only. The repository tracks the latest stable Veyra release; older installers remain available on the [GitHub Releases page](https://github.com/Prince-Sahani137/Veyra/releases).

## Maintainer setup (one time)

### 1. Create a dedicated APT signing key

Create a dedicated key for the package repository. Do not reuse a personal signing key.

```bash
gpg --quick-generate-key "Veyra APT Repository Signing Key" rsa4096 sign 0
```

GPG will prompt you to create a passphrase. Keep it safe: the publishing workflow needs it to sign repository metadata.

Find the full fingerprint of the new key:

```bash
gpg --list-secret-keys --keyid-format LONG
```

Export the secret key in ASCII-armored form:

```bash
gpg --armor --export-secret-keys YOUR_FULL_FINGERPRINT > veyra-apt-signing-private.asc
```

Keep this file as an offline backup. Never commit it, upload it to a release, or send it in an issue or chat.

### 2. Add GitHub Actions secrets

In the Veyra repository, open **Settings → Secrets and variables → Actions** and create these repository secrets:

| Secret | Value |
|---|---|
| `APT_SIGNING_KEY` | Entire contents of `veyra-apt-signing-private.asc`, including the BEGIN/END lines |
| `APT_SIGNING_PASSPHRASE` | The passphrase used when creating the key |

Alternatively, with GitHub CLI:

```bash
gh secret set APT_SIGNING_KEY < veyra-apt-signing-private.asc
read -rsp "APT signing-key passphrase: " APT_SIGNING_PASSPHRASE
printf '\\n'
printf '%s' "$APT_SIGNING_PASSPHRASE" | gh secret set APT_SIGNING_PASSPHRASE
unset APT_SIGNING_PASSPHRASE
```

Do not paste either secret into workflow files.

### 3. Enable GitHub Pages

In the Veyra repository, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.

The release workflow deploys the generated APT archive to Pages. The site is public because APT clients need to download its index files and signing key.

### 4. Publish the first APT repository

After this change is merged and the two secrets and Pages source are configured:

1. Open the repository's **Actions** tab.
2. Select **Build and publish release**.
3. Choose **Run workflow** on `main`.

This rebuilds the current application version and publishes its Debian package to the APT repository. Future tagged releases publish the repository automatically.

If the signing secrets are not configured, the APT job deliberately skips publishing and reports that in the workflow summary.

### 5. Verify the deployment

The workflow should finish with a successful **Publish signed APT repository** job. These files should then be publicly accessible:

- [Repository index](https://prince-sahani137.github.io/Veyra/dists/stable/InRelease)
- [Public signing key](https://prince-sahani137.github.io/Veyra/veyra-archive-keyring.gpg)
- [Signing-key fingerprint](https://prince-sahani137.github.io/Veyra/veyra-archive-keyring-fingerprint.txt)

Keep an offline backup of the private key. Anyone who obtains it and its passphrase could publish packages that APT clients trust. Rotate the key if it is exposed.

## Install Veyra on Linux

These commands register the repository and its signing key once. After that, users can install and update Veyra with APT.

```bash
sudo install -d -m 0755 /etc/apt/keyrings

curl -fsSL https://prince-sahani137.github.io/Veyra/veyra-archive-keyring.gpg \
  | sudo tee /etc/apt/keyrings/veyra-archive-keyring.gpg >/dev/null

sudo chmod 0644 /etc/apt/keyrings/veyra-archive-keyring.gpg

echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/veyra-archive-keyring.gpg] https://prince-sahani137.github.io/Veyra stable main" \
  | sudo tee /etc/apt/sources.list.d/veyra.list >/dev/null

sudo apt update
sudo apt install veyra
```

To update Veyra later:

```bash
sudo apt update
sudo apt upgrade
```

The package declares its required runtime dependencies in its Debian metadata, so APT will resolve them from the user's configured distribution repositories.

## Hosting and package retention

The Pages deployment contains the current `.deb` plus its APT metadata and public key. Each successful release replaces the deployed site, so old `.deb` files are not accumulated in Pages. Previous versions remain on GitHub Releases.

GitHub Pages has a 1 GB published-site limit and a soft 100 GB/month bandwidth limit. If Veyra's package size or download traffic grows substantially, move the repository's static files to object storage or a dedicated Debian repository host.
