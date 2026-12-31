# Verifying a Sovrium Download

> **Audience**: anyone who installs Sovrium, and whoever answers "how do I know this binary is
> yours?". **Producer**: `.github/workflows/release.yml`. **Consumers**: `install.sh`,
> `sovrium update`, `.github/actions/setup-sovrium`, the Homebrew and Scoop generators, and
> humans with the `gh` CLI or OpenSSL 3.

Two different properties, and a release gives you a way to check each:

| Property         | Question it answers                                   | What proves it                                                                        | Same channel as the file?               |
| ---------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------- |
| **Integrity**    | Did the bytes arrive intact?                          | `sovrium-<v>-<target>.sha256`, `…-checksums.txt`                                      | **Yes** — same release page             |
| **Authenticity** | Did this file come out of Sovrium's release workflow? | GitHub build provenance attestation (Sigstore)                                        | No — signed by GitHub's OIDC issuer     |
| **Authorship**   | Was this file signed with Sovrium's release key?      | `<asset>.sig` (Ed25519): archives, checksums, installers, `install.sh`, `install.ps1` | No — the public key ships in the binary |

A checksum alone cannot prove authenticity: whoever can edit the release can edit
its `.sha256` too. The attestation is signed with a short-lived certificate bound
to the workflow run, so editing the release does not let anyone forge one.

## What is checked automatically

| Path                   | Integrity                                                                                                                                              | Authenticity                                                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `install.sh`           | **Fail closed.** Missing, unreadable or mismatching `.sha256` → nothing installed. HTTPS-only (`curl --proto '=https' --tlsv1.2`, `wget --https-only`) | Ed25519 `.sig` against `RELEASE_SIGNING_KEYS`, **fail closed**, with OpenSSL 3 or else the system Perl; no verifier, or a version before v0.33.0, is refused unless `--allow-unsigned`                                              |
| `install.ps1`          | **Fail closed**, same rule as `install.sh`. HTTPS-only (.NET refuses an HTTPS→HTTP redirect)                                                           | Ed25519 `.sig` against `$SovriumReleaseSigningKeys`, **fail closed**, with the script's own BigInteger verifier, proved on RFC 8032 test 2 first; a failed self-test or a version before v0.33.0 is refused unless `-AllowUnsigned` |
| `sovrium update`       | **Fail closed**, same rule. Refuses a download redirected to a non-HTTPS location                                                                      | Ed25519 `.sig` against the embedded keys, **fail closed**                                                                                                                                                                           |
| `setup-sovrium` action | **Fail closed** against the per-archive `.sha256`                                                                                                      | verify the archive's attestation, as below                                                                                                                                                                                          |
| Homebrew / Scoop       | the formula / manifest pins a sha256 proved when the tap is written: 64 hex, and the digest of the archive the generator downloaded                    | that archive's `.sig` verified against `EMBEDDED_RELEASE_SIGNING_KEYS` before any tap file is written (`scripts/lib/release-checksums.ts`)                                                                                          |

The only way past the integrity check is the explicit `--insecure-skip-checksum`
flag (install script and `sovrium update`). It is announced on stderr before the
download and repeated in the result, never silent.

Every release since v0.4.10 publishes the per-target `.sha256`, so fail-closed
breaks no published version.

## Checking authenticity by hand

Requires the [GitHub CLI](https://cli.github.com/) (`gh` 2.49+). Attestations exist
for releases cut after 2026-10-06; earlier releases have none.

```bash
# A CLI archive (any of the five targets)
gh attestation verify sovrium-<version>-linux-x64.tar.gz -R sovrium/sovrium

# The combined checksums file — then check every archive against it.
# Each file name appears once (the release refuses two hashes for one name).
gh attestation verify sovrium-<version>-checksums.txt -R sovrium/sovrium
sha256sum -c --ignore-missing sovrium-<version>-checksums.txt

# A desktop installer
gh attestation verify Sovrium-<version>-mac-arm64.dmg -R sovrium/sovrium
```

A pass prints the workflow (`.github/workflows/release.yml`), the commit and the
tag it was built from. Pin further with `--signer-workflow
sovrium/sovrium/.github/workflows/release.yml` and `--source-ref
refs/tags/v<version>`.

### The Ed25519 signature

Every CLI archive has a detached signature beside it, `<archive>.sig`: the base64 of
a 64-byte Ed25519 signature over the archive's exact bytes, made by
`scripts/build/sign-asset.ts` from the release key (below). So does the combined
`sovrium-<version>-checksums.txt`, so a verified checksums file vouches for every
archive it lists, and so do `install.sh` (published as a release asset) and every
desktop installer, under both its versioned and its version-less name (the bytes
are identical, and so is the signature). The release is refused (`publish-release`)
unless the eight CLI and script signatures are present, plus one for every installer
it carries (ten, unless a desktop lane was left out). Releases cut before the key existed
have none; the checksums signature exists from the first release cut after
`sign-release` landed, and the installer and `install.sh` signatures from the first
release cut after they were added to it.

Every `.sig` on a release is this format. The desktop updater's own signatures
(Tauri's minisign format, a different key) are not release assets: the updater reads
them from `latest.json`.

The signatures are NOT made in the build lanes. Those lanes run `bun install` and a
whole build, and the key never enters a process that did: a separate `sign-release`
job, in the `release` environment (required reviewer), downloads the built files and
signs them from a bare checkout with no dependencies installed
(docs/infrastructure/release/release-script.md, "No key enters a build").

```bash
# with the raw base64 public key of the release (the one `sovrium update` embeds)
bun run scripts/build/sign-asset.ts --verify sovrium-<version>-linux-x64.tar.gz \
  sovrium-<version>-linux-x64.tar.gz.sig <publicKeyBase64>

# or with OpenSSL 3, from a PEM public key (any asset: an archive, an installer, install.sh)
printf '%s\n' '-----BEGIN PUBLIC KEY-----' \
  'MCowBQYDK2VwAyEAuzZiNLZgfcvphKt/migBwIh4zENL2YNZE0FWTeJaLFY=' \
  '-----END PUBLIC KEY-----' > release-public.pem
openssl base64 -d -A -in Sovrium-mac-arm64.dmg.sig -out asset.sig.bin
openssl pkeyutl -verify -pubin -inkey release-public.pem -rawin \
  -in Sovrium-mac-arm64.dmg -sigfile asset.sig.bin
```

The PEM body above is `RELEASE_SIGNING_KEYS` in `install.sh`; after a rotation, use the
key that release's `install.sh` lists. Stock macOS `openssl` is LibreSSL and cannot verify
Ed25519; `brew install openssl@3` provides one.

`sovrium update` checks the `.sig` itself, fail closed, beside its sha256 check
([ADR-041](../../architecture/decisions/041-sovrium-cloud-fleet-systemd-per-app.md) D6). `install.sh`
checks it too. The script carries the public keys as PEM bodies in `RELEASE_SIGNING_KEYS` and
looks for a verifier, proving each candidate against RFC 8032 test 2 (accept the signature over
`r`, reject it over `s`) before trusting it:

| Order | Verifier                                                                                                     | Who has it                                                                                                                                                                                                                    |
| ----- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `openssl` on `PATH`, then Homebrew's `openssl@3` (both prefixes)                                             | OpenSSL 3 on Linux; macOS with Homebrew's OpenSSL. LibreSSL and OpenSSL 1.1.1 fail the probe                                                                                                                                  |
| 2     | the system Perl (`/usr/bin/perl`, then `perl`), with a verifier the script writes to its temporary directory | **stock macOS**: Perl ships with the OS, and `Math::BigInt`, `Digest::SHA` and `MIME::Base64` are core modules (measured on macOS 27; Perl 5.30, as on macOS 14, measured in a container); Linux with the full `perl` package |

The Perl verifier is RFC 8032 section 5.1.7 in about eighty lines, core modules only: it rejects
a non-canonical `S` and a point that does not decode, and hashes the archive in a stream (about
half a second for a 90 MB archive on Apple Silicon). It was chosen over the alternatives stock
macOS has: `openssl` there is LibreSSL 3.3.6 (no Ed25519, measured on macOS 27 as well), and
`/usr/bin/python3` and `/usr/bin/swift` are stubs that open the Command Line Tools installer
dialog when the tools are absent.

With no verifier (a minimal container whose `perl-base` lacks `Math::BigInt` and which has no
OpenSSL 3, for instance) the install **stops**, nothing written, and prints the OpenSSL 3
commands to verify by hand. `--allow-unsigned` installs on the checksum alone in that case, and
for a version older than `FIRST_SIGNED_VERSION` (0.33.0), which is refused otherwise; the closing
banner then says the signature was not checked. A signature that is checked and fails, or a
missing `.sig` for a signed version, stops the install whatever the flags short of
`--insecure-skip-checksum`. `release-signature.test.ts` holds the script's key list equal to
`EMBEDDED_RELEASE_SIGNING_KEYS`, so a rotation edits both.

### The Docker image

The image carries a GitHub build provenance attestation (Sigstore), bound to the
image index DIGEST and pushed to GHCR beside it:

```bash
gh attestation verify oci://ghcr.io/sovrium/sovrium:<version> -R sovrium/sovrium
```

`docker/build-push-action` also attaches SLSA provenance (`mode=max`) and an SPDX
SBOM to the image index. Those are BuildKit attestations — unsigned metadata, readable
but not a proof:

```bash
docker buildx imagetools inspect ghcr.io/sovrium/sovrium:<version> --format '{{ json .Provenance }}'
docker buildx imagetools inspect ghcr.io/sovrium/sovrium:<version> --format '{{ json .SBOM }}'
```

`:latest` moves only after the GitHub release is published, and points at the same
attested index as `:<version>` (a re-tag, not a rebuild). Pin the version, or the
digest, rather than `:latest`.

## What each root covers

- **The attestation and the Ed25519 `.sig`** are the authenticity roots of the CLI archives. An OS
  code signature (Developer ID, Authenticode) belongs to the desktop app.
- **`install.sh` itself** is an asset of each release, with its `install.sh.sig`: download both,
  verify the signature as above, read it, and run it locally. The website builds
  `sovrium.com/install` from the release it pins, byte for byte, and the release
  workflow's `verify-install-scripts` job compares the served script with the released one.
- **The attestation is checked by hand**, with `gh attestation verify`: `gh` is not a dependency a
  shell installer can assume.

## Release signing key (maintainers)

One Ed25519 key signs every CLI archive. Its custody follows
[ADR-036](../../architecture/decisions/036-desktop-app-local-development-environment.md) D8, the same
rule as the desktop updater key: **a secret of the GitHub `release` environment plus an offline
copy the maintainer holds**. A lost key strands every installed copy's ability to verify an update,
so the offline copy is the decision, not a precaution. The release workflow **fails closed**
without it: the signing step of `sign-release` exits 1 when the secret is absent.

**Generate it once, on a machine that is not CI, before the first release that signs:**

```bash
openssl genpkey -algorithm ed25519 -out sovrium-release-signing.pem   # the private key
chmod 600 sovrium-release-signing.pem

# The raw 32-byte public key, base64 — the value embedded in the binary
# (EMBEDDED_RELEASE_SIGNING_KEYS in src/domain/kernel/identity/release-signature.ts, as { id, publicKey, validFrom })
openssl pkey -in sovrium-release-signing.pem -pubout -outform DER | tail -c 32 | base64

# The CI secret — an ENVIRONMENT secret of `release`, never a repository one
# (PEM is accepted as-is; base64 PKCS#8 DER and a base64 raw seed also work)
gh secret set SOVRIUM_RELEASE_SIGNING_KEY -R sovrium/sovrium --env release < sovrium-release-signing.pem
```

Then move `sovrium-release-signing.pem` to its offline storage and delete the working copy. Check
the first signed run: `sign-asset.ts` prints `Public key (raw, base64): …` in `sign-release`, and
that value must equal the embedded one.

**Rotation** (ADR-041 D6): release N embeds the next public key N+1 beside the current one; the
workflow signs with N+1 from release N+1; key N stays verifiable until N+2 and is then removed. Each step
edits `install.sh`'s `RELEASE_SIGNING_KEYS` in the same commit (SPKI PEM body: the DER prefix
`302a300506032b6570032100` followed by the 32 raw bytes, base64).
