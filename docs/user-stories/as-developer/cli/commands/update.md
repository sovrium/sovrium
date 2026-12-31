# `sovrium update` — Self-Update the Binary

> **Feature Area**: CLI - Self-Update
> **Command**: `sovrium update`
> **Source**: `src/cli/commands/update.ts` (`handleUpdateCommand`)
> **E2E Specs**: `specs/cli/commands/update.spec.ts`

---

## US-CLI-COMMANDS-UPDATE: `sovrium update` Command Surface

**As a** developer who installed Sovrium by any supported method,
**I want to** run `sovrium update` and have it do the right thing for my install — self-replace a raw binary, or delegate to my package manager —
**so that** I can stay current with one command, without remembering whether I used the install script, Homebrew, Scoop, or Docker.

### Behavior

#### Source-aware dispatch

`sovrium update` first detects how Sovrium was installed and dispatches accordingly:

| Install method              | Behavior                                                                               |
| --------------------------- | -------------------------------------------------------------------------------------- |
| Raw binary (curl installer) | Self-replace from GitHub Releases (download → SHA256 verify → atomic `rename`)         |
| Homebrew                    | Runs `brew upgrade sovrium/tap/sovrium` — keeps Homebrew's own version ledger in sync  |
| Scoop (Windows)             | Runs `scoop update sovrium`                                                            |
| Docker                      | Prints `docker pull ghcr.io/sovrium/sovrium:latest` (a container can't replace itself) |
| Desktop (the Sovrium app)   | Declines and points at the app, which owns the update — see below                      |

#### The desktop install declines to update itself

The Sovrium desktop app supervises this binary as a sidecar and carries its own signed
updater ([ADR-036 D8](../../../../architecture/decisions/036-desktop-app-local-development-environment.md)).
A shell that updates and a binary that also updates would fight, and the loser is the
user: the pair ends up mismatched, with a shell expecting one command surface and a
sidecar offering another. The shell therefore sets `SOVRIUM_INSTALL_METHOD=desktop`, and
under it `sovrium update`:

- **replaces nothing** — no download, no package manager, no atomic rename;
- **names the owner** — the message says the Sovrium app updates itself and where to do
  it, because a refusal that does not say who is responsible reads as a defect;
- **exits `0`**, exactly as the `docker` branch does. Both are the same shape of answer —
  _this install is managed elsewhere, here is where_ — and both leave the system in the
  state the user asked for. A non-zero exit would make a wrapper script treat a correct
  refusal as a failure, and would tell a desktop user their app is broken when it is not.

The same marker suppresses the **background version nag**. A notice telling a desktop
user to run a command that will decline is worse than silence, and the shell already
surfaces available updates in its own UI.

`npm` is not one of the recognised install methods: there is no npm branch and no npm deprecation notice. `SOVRIUM_INSTALL_METHOD=npm` is an unrecognised value — the override is ignored and detection runs normally.

Detection reads no environment variable other than that override: it looks only at the running binary's own path. A path containing `/Cellar/sovrium/` is a Homebrew install (Homebrew links `bin/sovrium` into its Cellar, and the resolved path is what the binary sees); a path containing `/scoop/apps/sovrium/` is a Scoop install; anything else is a raw binary. The match ignores case and treats `\` and `/` alike. Ambient hints such as `HOMEBREW_PREFIX` are deliberately not read — every Mac with Homebrew sets it, which would send an install-script binary to a package manager that never installed it. A container is never inferred either (a marker file like `/.dockerenv` is present in devcontainers and CI jobs running the install-script binary, and absent under Podman or Kubernetes): the official Docker image declares itself by setting `SOVRIUM_INSTALL_METHOD=docker` in its `Dockerfile`, the same way the desktop app sets `desktop`.

Detection is overridable via `SOVRIUM_INSTALL_METHOD` (advanced/testing seam, and escape hatch for a layout the path match misreads), which honours only the recognised methods above. A raw Windows binary that is **not** Scoop-managed is directed to Scoop or Docker rather than attempting to overwrite a running `.exe`.

#### Update source

The update handler queries the GitHub Releases API for the latest published `sovrium-*` binary matching the current platform (darwin-arm64, darwin-x64, linux-x64, etc.), over HTTPS only — a download redirected to a non-HTTPS location is refused.

#### The GitHub API rate limit (CLI-COMMANDS-UPDATE-018 to -020)

GitHub's releases API allows an address 60 anonymous requests an hour. Once they are spent it answers `403` (or `429`) with `x-ratelimit-remaining: 0` and the epoch second the quota resets at in `x-ratelimit-reset` — a shared office or CI address spends them quickly. `sovrium update` reports that answer as what it is: `GitHub API rate limit reached, resets at HH:MM` (the reset in the machine's local time), naming `GITHUB_TOKEN` as the way past it, and never as an API it "could not reach". A network failure keeps its own message.

When `GH_TOKEN` or `GITHUB_TOKEN` is set (in that order, the order the `gh` CLI reads them), a request to GitHub's API carries it as `Authorization: Bearer <token>`, which lifts the limit to the authenticated quota. The token is read from the environment only: Sovrium never runs `gh` or reads its configuration. It is sent only to `https://api.github.com` itself (HTTPS, default port, that exact host). An API host named by `SOVRIUM_UPDATE_API_HOST` that is anything else — a mirror, a loopback stand-in, a look-alike name such as `api.github.com.example.net`, or `http://api.github.com` — gets no `Authorization` header, and neither does a redirect hop that leaves `https://api.github.com`. The host the release files are downloaded from, which can be a mirror (`SOVRIUM_UPDATE_DOWNLOAD_HOST`), never gets it either. An empty variable counts as unset.

When the API is rate-limited, the command still finds the newest version through the road GitHub does not count against the API quota: `https://github.com/sovrium/sovrium/releases/latest/download/<file>` redirects to the same file under the newest release's tag, and the tag in that redirect is the version. The release found that way is downloaded and verified exactly like any other — checksum and signature — and the output says the version was read that way because the API was rate-limited. Only when that road fails too does the command stop with the rate-limit message.

#### An unreadable reply (CLI-COMMANDS-UPDATE-021)

A captive portal, a hotel Wi-Fi page or a corporate proxy can answer in GitHub's place with `200` and an HTML page; a misbehaving mirror can answer `200` with JSON that is no release (`null`, an error object). The network worked in both cases, so neither is reported as an API the command "could not reach". The command reads the body in its own step and, when it is not JSON or carries no `tag_name`, stops with `The GitHub releases API answered HTTP <status> with an unreadable reply (content type <type>). Nothing was replaced.`, where `<type>` is the reply's `content-type` header as sent (`none` when absent). The guidance names a proxy or captive portal as the likely cause and the releases page as the way around it. The network-failure message stays reserved for a request that never got an answer.

#### Checksum verification (fail closed)

Every release publishes `sovrium-<version>-<target>.sha256` beside its archive. The handler fetches it and compares it with the downloaded archive **before anything is replaced**:

- checksum missing, unreachable or not a sha256 → exit `1`, nothing replaced, guidance names how to report it and the opt-out;
- checksum mismatch → exit `1`, nothing replaced;
- `--insecure-skip-checksum` → the checksum is not fetched, a `Warning:` line is printed before the download, and the result says `Checksum not verified — installed with --insecure-skip-checksum`.

The install script (`install.sh`) applies the same rule with the same flag.

#### Signature verification (fail closed)

A checksum comes from the same release page a tamperer would edit, so it proves the download arrived intact and never who built it. Every release archive therefore also carries `<archive>.sig`: the base64 of a 64-byte Ed25519 signature over the archive's exact bytes, made by the release workflow with the project's release key. The binary embeds the public half of every release key it trusts, as `{ id, publicKey, validFrom }` (`publicKey` is the 32 raw bytes in base64). After the checksum passes, and still **before anything is replaced**:

- signature missing, unreachable or unreadable → exit `1`, nothing replaced, the same report-it guidance as a checksum refusal, and the opt-out named;
- a signature that verifies under none of the trusted keys — made over other bytes, or by a key the binary does not embed → exit `1`, nothing replaced. A `.sig` carries no key id, so the check tries every key whose `validFrom` has passed; a key's name proves nothing, only its bytes do;
- valid → the result adds `Signature verified`;
- `--insecure-skip-checksum` skips **both** checks: nothing is fetched beyond the archive, the `Warning:` line printed before the download names the signature as well as the checksum, and the result says neither was verified.

**Rotation.** A key is trusted from its `validFrom` date. A new key is embedded one release before the release workflow starts signing with it, so every installed binary already trusts the key that signs its next update; the old key stays embedded for one more release and is then removed.

`SOVRIUM_UPDATE_SIGNING_KEYS` (`<id>:<base64>[,…]`, the format of `SOVRIUM_BUNDLE_PUBLIC_KEYS`) replaces the embedded keys **only when the download host is a loopback address** — the stand-in release a spec serves. A release downloaded from anywhere else is always judged against the embedded keys, so the variable cannot make a real download trust a key the binary does not ship. Like the host seams below, it is a testing seam, not a supported setting.

`SOVRIUM_UPDATE_API_HOST` overrides the API host (default `api.github.com`, resolved in `src/cli/commands/update.ts`); `SOVRIUM_UPDATE_DOWNLOAD_HOST` overrides the release-asset host (default `github.com`), and `SOVRIUM_UPDATE_INSTALL_PATH` names the file to replace instead of the running executable. A loopback host (`127.0.0.1`, `localhost`, `::1`) is reached over plain HTTP — the only exception to HTTPS — so a spec can stand a local server in for GitHub; under `bun run src/cli/index.ts` the running executable is Bun itself, which is why the install-path seam is mandatory in any spec that lets a self-replace complete. It exists so the E2E specs can point the update check at an unroutable address (`192.0.2.1`, TEST-NET-1) and assert the no-network exit path without reaching GitHub. It is a **testing seam, not a supported user-facing setting** — deliberately kept out of `README.md` and the published env-var tables.

#### Atomic replace

The replace path is:

1. Download the new binary to a sibling tempfile (`<binary>.update`)
2. `chmod +x` the tempfile
3. `rename()` over the existing binary atomically — POSIX rename guarantees the old binary remains executable for any concurrent process

#### Background version check

A running server also checks for releases in the background, once after it starts and then once a day (`src/infrastructure/process/release-check.ts`, on the server's scheduler). It reports a **release status**, described below, in its log, and to an admin in the console and the weekly summary (`US-ADMIN-DASHBOARD-OVERVIEW-RELEASE-STATUS`, `US-ADMIN-NOTIFICATIONS-WEEKLY-DIGEST`). No other command checks by itself.

#### Release status (CLI-COMMANDS-UPDATE-022 to -038)

Knowing that a newer version exists is rarely why an operator upgrades in a hurry; knowing that the version they run has a **published security advisory** is. Sovrium therefore computes one release status from two reads of the GitHub API host, the latest release (`/repos/sovrium/sovrium/releases/latest`) and the published security advisories (`/repos/sovrium/sovrium/security-advisories`):

| Status           | When                                                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Up to date       | The running version is the newest release, and no published advisory covers it                                                                                                   |
| Update available | A newer release exists, and no published advisory covers the running version                                                                                                     |
| Security update  | A **published** advisory's vulnerable range for the `sovrium` package covers the running version                                                                                 |
| Unknown          | The check could not establish the status: the newest version could not be read, the network is disabled, or the newest release already runs and the advisories could not be read |

A failed or partial check is **never** reported as up to date. Only published advisories count: a draft, closed or withdrawn one never raises the security level. When the newest version is read but the advisories are not (a spent rate limit, a timeout, an unreadable reply) and a newer release exists, the status is _update available_ with the line `Security advisories could not be checked: <reason>.` — never _security update_. An advisory that covers the running version but lists no patched version is still _security update_: its line says `no fixed release yet` and points at the advisory, since upgrading would not help.

**`sovrium update --check`** prints the status on stdout and **changes nothing** under any install method: no download, no package manager run, no file replaced. Its exit code follows the convention monitoring probes use: `0` up to date, `1` update available, `2` security update, `3` unknown.

```bash
$ sovrium update --check
Security update: Sovrium v0.48.2 is affected by 1 published advisory.
  GHSA-aaaa-bbbb-cccc (high): <the advisory's summary> — fixed in v0.49.0
To upgrade: sovrium update
$ echo $?
2
```

The lines it prints:

- `Up to date: Sovrium v<current> is the latest release.`
- `Update available: Sovrium v<latest> (you run v<current>).`
- `Security update: Sovrium v<current> is affected by <n> published advisory.` (`advisories` from two), then one line per advisory: its id, its severity in parentheses, its summary, and `fixed in v<version>` or `no fixed release yet`
- `Security advisories could not be checked: <reason>.`
- `Release status unknown: <reason>.`
- `To upgrade: <command>`, closing every _update available_ and _security update_ answer when a newer release exists — the command for **this** install, printed and never run: `sovrium update` (binary), `brew upgrade sovrium/tap/sovrium` (Homebrew), `scoop update sovrium` (Scoop), `docker pull ghcr.io/sovrium/sovrium:latest` (Docker), and for the desktop app `open the Sovrium app and use its update check`. When no release fixes an advisory yet, the closing line points at the advisory page instead.

#### The release status for a program (CLI-COMMANDS-UPDATE-039 to -048)

A program that acts on the status, the desktop app first ([ADR-036 A6](../../../../architecture/decisions/036-desktop-app-local-development-environment.md)), needs neither sentences to parse nor a lookup of a version it already holds. Two flags of `--check` serve it. Neither means anything without `--check`: given alone, each is refused with exit `1` before any request, so `sovrium update --json` never installs.

**`--json`** prints one document on stdout, and nothing else there:

```json
{
  "format": "sovrium-release-status",
  "schemaVersion": 1,
  "status": "security-update",
  "current": "0.50.0",
  "latest": "0.51.0",
  "advisories": [
    {
      "id": "GHSA-aaaa-bbbb-cccc",
      "severity": "high",
      "summary": "<the advisory's summary>",
      "url": "https://github.com/sovrium/sovrium/security/advisories/GHSA-aaaa-bbbb-cccc",
      "fixedIn": "0.51.0",
      "fixedByLatest": true
    }
  ],
  "failure": null
}
```

- `advisories`: those covering `current`, gravest first. `[]` means they were read and none applies; `null` means they were not established. The difference is the whole point: a check that failed must not read as good news.
- `fixedByLatest`: whether installing `latest` ends the exposure. It takes a fix at or below `latest`, and ranges that no longer cover `latest`.
- `failure`: `null`, or the read that gave no answer (`latest`, `advisories`, or `network` when network access is disabled) and why. An update whose advisories could not be read carries both `status: "update-available"` and a `failure`.

**`--latest <version>`** compares with that version instead of looking one up. The newest-release read and its fallback on the download host are both skipped, so the advisories are the only thing asked for. A value that is not a version, or none, exits `3` with a message on stderr, an empty stdout and no request.

**A flag with a value is that flag.** `--check=true`, `--check=false` and `--json=true` read as `--check` and `--json`: the value is not looked at, so naming the check always answers and never installs. `--latest=<version>` reads as `--latest <version>`, and `--help=true` as `--help`. `--insecure-skip-checksum` is the exception: it is a consent, so it is taken bare or not at all.

**What `update` does not read, it refuses.** It reads `--check`, `--json`, `--latest`, `--insecure-skip-checksum` and `--help`. Any other flag, one that belongs to another command included (`--dry-run`, `--force`), any word (`0.49.0`), and a value on `--insecure-skip-checksum` stop it before any request: whoever adds one expects something `update` does not do. `--version` is answered before any command runs.

```
$ sovrium update --dry-run
Error: sovrium update does not read --dry-run, so nothing was changed.
Run sovrium update --help for the flags it reads. To see whether an update is due, run sovrium update --check.
```

Exit `1`; beside `--check`, exit `3` and `so nothing was checked`, since `1` there means an update is available. Only the flag's name is quoted, never the value given to it.

**An advisory that gives no version range counts.** It is listed against the running version, with its page, unless the fix it names is that version or an earlier one. The same holds for a range that cannot be read, and for the version compared with: `fixedByLatest` is `true` once the fix named is at or below `latest`.

**Every page of the advisories is read.** GitHub lists at most 100 at a time. The check asks for the next page while GitHub names one, always at the configured API host, and a list it cannot read to its end counts as not read. This holds for `--check` and for a server's daily check alike.

**The server's notice.** A server checks in the background after it starts, and again each day while it runs — nothing waits on it — and prints the same lines on **stderr**, on _update available_ and _security update_ only; _up to date_ and _unknown_ print nothing (`--check` reports a failure). The notice is printed once after a start, then again only when its text changes, so a server that runs for months does not repeat it daily. Binary, Homebrew, Scoop **and Docker** installs see it, so a container's log carries it; the **desktop** sidecar does not, because the Sovrium app owns its updates and shows them itself.

**At most once a day, and every check counts.** The automatic check runs at most once every 24 hours, whatever its outcome: a successful check, an up-to-date one and a failed one all start the window, so a server restarting in a loop does not spend GitHub's 60 anonymous requests an hour. A server that keeps running checks again when the window closes, within the hour that follows. The result is kept with its time in `~/.sovrium/last-update-check` (under the `HOME` of the user running Sovrium), and a start inside the window repeats a kept _update available_ or _security update_ notice without asking GitHub again.

**Turning it off, or on.** `SOVRIUM_UPDATE_CHECK` takes three values. `off` turns the automatic check off; `SOVRIUM_DISABLE_NETWORK=1` implies it and beats every other value. `on` forces it on, even on a development build. Unset, empty or `auto` means on for a released binary and off for a development build (a version such as `0.50.0-dev+<sha>`, which no release can be compared with): running Sovrium from source stays quiet. The switch governs the automatic check only: `sovrium update --check` is an explicit request and still checks, on any build. `SOVRIUM_DISABLE_NETWORK=1` stops every network call, `--check` included, which then answers _unknown_ (`network access is disabled`).

**A mirror serves both reads.** `SOVRIUM_UPDATE_API_HOST` carries the release read and the advisory read alike. A `GH_TOKEN` or `GITHUB_TOKEN` in the environment is sent with neither: a GitHub token goes to `https://api.github.com` alone. Nothing else is sent: no instance id, no identity, only GET requests: one for the newest release, and one for each hundred advisories published.

### Example Invocations

```bash
# Update to the latest release
# Step narration goes to stderr; the closing banner to stdout.
$ sovrium update
Checking for updates… (times out after 3s)
Downloading sovrium-0.5.0-darwin-arm64.tar.gz… (24.1 MB)
Verifying the checksum…
Extracting…

  Sovrium v0.5.0

  ✓ Downloaded sovrium-0.5.0-darwin-arm64.tar.gz
  ✓ Checksum verified
  ✓ Replaced /usr/local/bin/sovrium

  Updated from v0.4.8 to v0.5.0.

# Already up to date
$ sovrium update
Checking for updates… (times out after 3s)
Already on v0.5.0 — that is the latest release.
$ echo $?
0

# Network failure
$ sovrium update
Current version: 0.4.8
Error: failed to query GitHub Releases API: connection refused
$ echo $?
1

# Unsupported platform
$ sovrium update
Current version: 0.4.8
Latest version: 0.5.0
Error: no platform-matching artifact for win32-arm64 in release v0.5.0
$ echo $?
1
```

### Acceptance Criteria

The criteria below cover the **invocation contract** for `sovrium update` (subcommand dispatch, no-args parsing, exit codes when the network is unreachable), the **source-aware dispatch** (binary vs. Homebrew vs. Scoop vs. Docker) and the **checksum rule** (against a loopback stand-in release, replacing a scratch file through `SOVRIUM_UPDATE_INSTALL_PATH`). They do **not** exercise the privileged atomic-replace path against a real release — that is a deployment-time concern, not an automatable CI test surface. The package-manager branches are asserted via the `SOVRIUM_UPDATE_DRY_RUN` seam (the resolved command is printed, not executed) so they run on a CI runner with neither `brew` nor `scoop` installed.

| Spec ID                                | Criterion                                                                                                                                                                              | Status |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-UPDATE-001                | `sovrium update --help` exits 0 (the subcommand exists and is reachable from dispatch)                                                                                                 | ✅     |
| CLI-COMMANDS-UPDATE-002                | `sovrium update` prints the current installed version somewhere in stdout                                                                                                              | ✅     |
| CLI-COMMANDS-UPDATE-003                | `sovrium update` with the GitHub Releases API blocked (host override) exits non-zero with an error                                                                                     | ✅     |
| CLI-COMMANDS-UPDATE-004                | `sovrium update` does not emit a generic "An error has occurred" banner on any failure path                                                                                            | ✅     |
| CLI-COMMANDS-UPDATE-005                | A Homebrew install resolves to `brew upgrade sovrium/tap/sovrium`                                                                                                                      | ✅     |
| CLI-COMMANDS-UPDATE-006                | A Scoop install resolves to `scoop update sovrium`                                                                                                                                     | ✅     |
| CLI-COMMANDS-UPDATE-007                | A Docker install instructs `docker pull` rather than self-updating                                                                                                                     | ✅     |
| CLI-COMMANDS-UPDATE-008                | `SOVRIUM_INSTALL_METHOD=npm` prints no npm deprecation notice and exits 0                                                                                                              | ✅     |
| CLI-COMMANDS-UPDATE-009                | `SOVRIUM_INSTALL_METHOD=desktop` declines, names the Sovrium app as the updater, and exits 0                                                                                           | ✅     |
| CLI-COMMANDS-UPDATE-010                | The desktop branch reaches neither a package manager nor the network, unlike the fall-through                                                                                          | ✅     |
| CLI-COMMANDS-UPDATE-011                | A release whose `.sha256` cannot be fetched is refused: exit 1, the opt-out is named, nothing is replaced                                                                              | ✅     |
| CLI-COMMANDS-UPDATE-012                | `--insecure-skip-checksum` installs without verification and says so                                                                                                                   | ✅     |
| CLI-COMMANDS-UPDATE-013                | A release signed by a trusted release key is verified and installed                                                                                                                    | ✅     |
| CLI-COMMANDS-UPDATE-014                | A release with a checksum but no signature is refused and nothing is replaced                                                                                                          | ✅     |
| CLI-COMMANDS-UPDATE-015                | A signature that does not match the downloaded archive is refused and nothing is replaced                                                                                              | ✅     |
| CLI-COMMANDS-UPDATE-016                | A release signed by a key the binary does not trust is refused and nothing is replaced                                                                                                 | ✅     |
| CLI-COMMANDS-UPDATE-017                | `--insecure-skip-checksum` installs an unsigned release and says neither the checksum nor the signature was verified                                                                   | ✅     |
| CLI-COMMANDS-UPDATE-REGRESSION         | Full `sovrium update` invocation-contract + source-aware-dispatch workflow                                                                                                             | ✅     |
| CLI-COMMANDS-UPDATE-REGRESSION-2       | A desktop install declines to update itself and touches nothing                                                                                                                        | ✅     |
| CLI-COMMANDS-UPDATE-018                | A rate-limited releases API is reported as a rate limit with its reset time, not as an unreachable API                                                                                 | ✅     |
| CLI-COMMANDS-UPDATE-019                | With a token in `GITHUB_TOKEN` or `GH_TOKEN`, a releases API host other than https://api.github.com and every download get no authorization header, and the update still installs      | ✅     |
| CLI-COMMANDS-UPDATE-020                | When the releases API is rate-limited, reads the newest version from the latest-release download road and still installs it, verified                                                  | ✅     |
| CLI-COMMANDS-UPDATE-REGRESSION-3       | An update from an address that spent its GitHub API quota says so, names the token that lifts the limit, and still finds the newest release                                            | [ ]    |
| CLI-COMMANDS-UPDATE-021                | A releases API reply that is not a readable release is reported as an unreadable reply with its status and content type, not as an unreachable API                                     | ✅     |
| CLI-COMMANDS-UPDATE-PENDING-REGRESSION | An update behind a proxy that answers in GitHub's place says the reply was unreadable (021; folds in when green)                                                                       | [ ]    |
| CLI-COMMANDS-UPDATE-022                | `sovrium update --check` on the newest release with no advisory covering it says it is up to date, exits 0, and changes nothing                                                        | ✅     |
| CLI-COMMANDS-UPDATE-023                | `sovrium update --check` with a newer release says an update is available, ends with the upgrade command, exits 1, and downloads nothing                                               | ✅     |
| CLI-COMMANDS-UPDATE-024                | `sovrium update --check` lists each published advisory covering the running version with its fix, leaves out advisories that do not cover it or are not published, and exits 2         | ✅     |
| CLI-COMMANDS-UPDATE-025                | `sovrium update --check` ends with the upgrade command of each install method, Docker and the desktop app included, and never runs a package manager                                   | ✅     |
| CLI-COMMANDS-UPDATE-026                | When the advisories cannot be read, `--check` reports an update available with the advisories unchecked, or unknown on the newest release, and never "up to date" or "security update" | ✅     |
| CLI-COMMANDS-UPDATE-027                | When the newest version cannot be read, `--check` reports the status as unknown, exits 3, and never says "up to date"                                                                  | ✅     |
| CLI-COMMANDS-UPDATE-028                | A published advisory with no fixed release that covers the newest release is reported as a security update with no fixed release yet, and points at the advisory                       | ✅     |
| CLI-COMMANDS-UPDATE-029                | A mirror named by `SOVRIUM_UPDATE_API_HOST` serves both the release read and the advisory read, and receives no GitHub token with either                                               | ✅     |
| CLI-COMMANDS-UPDATE-030                | `SOVRIUM_UPDATE_CHECK=off` does not stop an explicit `--check`; `SOVRIUM_DISABLE_NETWORK=1` does, and `--check` then reports unknown without a request                                 | ✅     |
| CLI-COMMANDS-UPDATE-031                | `sovrium start` with a newer release prints the update notice on stderr, never stdout, ending with the upgrade command                                                                 | ✅     |
| CLI-COMMANDS-UPDATE-032                | `sovrium start` on a version a published advisory covers prints the security notice on stderr, naming the advisory and its fix                                                         | ✅     |
| CLI-COMMANDS-UPDATE-033                | A Docker install gets the startup notice, ending with `docker pull`, a Homebrew install ends with `brew upgrade`, and a desktop sidecar makes no release request                       | ✅     |
| CLI-COMMANDS-UPDATE-034                | `SOVRIUM_UPDATE_CHECK=off`, or `SOVRIUM_DISABLE_NETWORK=1`, keeps `sovrium start` from making any release request                                                                      | ✅     |
| CLI-COMMANDS-UPDATE-035                | An up-to-date install that checked at start makes no release request on a second start within 24 hours                                                                                 | ✅     |
| CLI-COMMANDS-UPDATE-036                | A failed check at start also counts: a second start within 24 hours makes no release request                                                                                           | ✅     |
| CLI-COMMANDS-UPDATE-037                | A second start within 24 hours repeats a kept security notice without a new request                                                                                                    | ✅     |
| CLI-COMMANDS-UPDATE-038                | `sovrium update --help` names `--check`, its exit codes and `SOVRIUM_UPDATE_CHECK`                                                                                                     | ✅     |
| CLI-COMMANDS-UPDATE-039                | `sovrium update --check --json` prints one JSON document on stdout and nothing else, at each of the four statuses, with the exit code of the status                                    | ✅     |
| CLI-COMMANDS-UPDATE-040                | The JSON release status lists the advisories covering the running version, gravest first, each saying whether the version compared with fixes it                                       | ✅     |
| CLI-COMMANDS-UPDATE-041                | `sovrium update --check --latest <version>` compares with that version and makes one request, for the advisories, never for the newest release                                         | ✅     |
| CLI-COMMANDS-UPDATE-042                | The JSON release status tells advisories that were read and none apply (an empty list) from advisories that were not read (null), and says which read failed                           | ✅     |
| CLI-COMMANDS-UPDATE-043                | `sovrium update --check --latest` with a value that is not a version, or with none, exits 3 with a message on stderr and asks for nothing                                              | ✅     |
| CLI-COMMANDS-UPDATE-044                | `--json` or `--latest` without `--check` is refused with exit 1 before any request, and nothing is installed                                                                           | ✅     |
| CLI-COMMANDS-UPDATE-045                | `sovrium update --help` names `--json` and `--latest <version>` as flags of `--check`                                                                                                  | ✅     |
| CLI-COMMANDS-UPDATE-046                | `--check` with a value, `--check=true` or `--check=false`, is the check, with `--json=true` and `--latest=<version>` beside it too: it reports the status and installs nothing         | ✅     |
| CLI-COMMANDS-UPDATE-047                | `sovrium update` refuses a flag or a word it does not read, naming it, with exit 1, or 3 beside `--check`, before any request, and changes nothing; `--help=true` prints the help      | ✅     |
| CLI-COMMANDS-UPDATE-048                | A published advisory that gives no version range counts against the running version, unless the fix it names is that version or an earlier one                                         | ✅     |

### Implementation References

- Command handler: `src/cli/commands/update.ts` (`handleUpdateCommand`)
- Download trust rules: `src/cli/commands/update-verify.ts` (`verifyChecksum`, `fetchPublishedSignature`, `verifySignature`); the pure rules (`isTrustedFinalUrl`, `originFor`, `isSignedByTrustedKey`) in `src/domain/kernel/identity/release-signature.ts`, the download host and key override in `src/domain/models/process-env/release-download.ts`
- Release signing keys: `src/domain/kernel/identity/release-signature.ts` (`EMBEDDED_RELEASE_SIGNING_KEYS`, `{ id, publicKey, validFrom }[]`); signature primitive `verifyDetached` in `src/domain/kernel/identity/ed25519.ts`; how releases are signed: `docs/infrastructure/release/verifying-downloads.md`
- Decision: DEC-350; the release status, `--check` and the server's notice: DEC-1751; the daily repeat while a server runs, and what a failed check leaves standing: DEC-2012; `--json`, `--latest` and the paged advisory read: DEC-2020
- Install-method union: `src/domain/kernel/identity/install-method.ts` (`InstallMethod`, `INSTALL_METHODS`) — `desktop` is one of its members, so the override is _recognised_ rather than falling through to detection (`CLI-COMMANDS-UPDATE-010`)
- The server's own check: `src/infrastructure/process/release-check.ts`, kept between starts by `kept-release-check.ts`, armed by `src/infrastructure/scheduling/register-release-check.ts`; which installs it serves, `checksForReleases` in `src/domain/kernel/identity/install-method.ts`: every method but `desktop`
- Version helper: `src/cli/commands/update.ts` (`getCurrentVersion`)
- Dispatch wiring: `src/cli/index.ts` (`exitCommands.update`)
- E2E spec: `specs/cli/commands/update.spec.ts`
- Distribution model: see `CLAUDE.md` "Distribution" section — the binary is primary, and there is no npm install method
