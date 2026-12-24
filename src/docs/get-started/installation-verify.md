# Verify a Sovrium Download

> How the install script checks what it downloads, the options that relax those checks, and how to prove who built a release archive.

Use when the person asks: "is this download safe?", "how do I know the binary is genuine?", "the install script stopped on a signature error", "install an old version that has no signature".

## Operation

The install script checks every download on its own. To prove who built an archive, check its build provenance attestation with the GitHub CLI:

```bash
gh attestation verify sovrium-<version>-<platform>.tar.gz -R sovrium/sovrium
```

## Config

To install on the checksum alone when the signature cannot be checked on this machine:

```bash
curl -fsSL https://sovrium.com/install | sh -s -- --allow-unsigned
```

## Constraints

- The script downloads over HTTPS and installs only when the published sha256 matches. A missing or wrong checksum stops it with nothing installed.
- It then checks the release signature against the key written into the script, the one `sovrium update` trusts. A missing or invalid signature stops it.
- The check uses OpenSSL 3, or the system Perl where OpenSSL cannot verify the signature, as on stock macOS. With neither, the script stops and prints the commands to check the signature by hand.
- `--allow-unsigned` installs on the checksum alone when the signature cannot be checked on this machine. A signature that is checked and fails still stops the install.
- Versions older than 0.33.0 have no signature. Install them with `--allow-unsigned`.
- `--insecure-skip-checksum` skips both checks. Use it only when the archive was verified another way.
- On Windows, `install.ps1` runs the same checks with no OpenSSL or Perl, and takes `-AllowUnsigned` and `-InsecureSkipChecksum`.

## Constraints on provenance

- A checksum proves the download is intact, not who built it. Each release archive and checksums file also carries a build provenance attestation, which proves it came from the project's release workflow at a known commit.
- Releases published before attestations were added have none.
- The Docker image carries its provenance and SBOM in the registry.
- The desktop app's installers are checked with their `.sig`: **Troubleshooting: the App's Download Warnings**.

## Prove it live

`gh attestation verify` on a genuine archive reports the verification as passed. Without the two relaxing options, an install that ends with `sovrium --version` answering passed both checks: a failed one stops with nothing installed.
