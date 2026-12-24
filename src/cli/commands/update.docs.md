# Updating Sovrium

> Upgrade the installed binary in place with `sovrium update`, checked against its signature, or be told which tool owns the install.

Use when the person asks: "update Sovrium", "install the latest version", "the update fails behind our company proxy", "update says rate limit reached".

## Operation

```bash
sovrium update
sovrium update --check
```

`Usage: sovrium update [--insecure-skip-checksum]`. It detects how Sovrium was installed:

- binary: self-replaces from GitHub Releases.
- homebrew: delegates to `brew upgrade sovrium/tap/sovrium`.
- scoop: delegates to `scoop update sovrium`.
- docker: prints the `docker pull` instruction.
- desktop: declines, and points at the app that owns it. Inside the Sovrium app it prints `Sovrium is running inside the Sovrium app, which keeps it up to date for you.`, downloads and changes nothing, exits `0`, and the startup notice stays silent. `sovrium update --check` still answers, with the app's update check as its upgrade line.

## How it decides and replaces

- Homebrew and Scoop are recognised by the binary's path (`Cellar/sovrium/`, `apps/sovrium/`). The official image sets `SOVRIUM_INSTALL_METHOD=docker`; set it too if you copy the binary into your own image. `SOVRIUM_INSTALL_METHOD` overrides detection with one of the five names.
- A self-replace checks the release's sha256 and its Ed25519 signature against the release keys in the binary you run. The new binary is swapped in with one rename, so an update completes or changes nothing.
- A raw Windows binary, from `install.ps1` or the release zip, updates in place: the running `sovrium.exe` becomes `sovrium.exe.old`, the new one takes its path, and a later run deletes the `.old` file.

## Checking without updating

`--check` prints the release status and changes nothing, under every install method:

```console
$ sovrium update --check
Security update: Sovrium v0.48.2 is affected by 1 published advisory.
  GHSA-r7q2-4m8x-9vfc (high): Session cookie accepted after sign-out — fixed in v0.49.0
To upgrade: sovrium update
$ echo $?
2
```

- **Up to date**, exit 0: you run the newest release and no published advisory covers it.
- **Update available**, exit 1: a newer release exists and no published advisory covers the version you run.
- **Security update**, exit 2: a published security advisory covers the version you run. If no release fixes it yet, its line says `no fixed release yet` and the advisory page replaces the upgrade command.
- **Unknown**, exit 3: the check could not tell. It never claims "up to date" then.

`sovrium start` makes the same check at most once a day and prints an update or security notice on stderr, ending with the upgrade command for your install. Up to date and unknown print nothing at start. Every check counts toward the day, a failed one included, and a restart within the day repeats the last notice without asking again.

- `SOVRIUM_UPDATE_CHECK` (default `auto`): `off` stops the release check `sovrium start` makes at most once a day; `on` forces it. `auto` checks on a released binary and skips a development build. `SOVRIUM_DISABLE_NETWORK=1` turns it off whatever the value.
- `SOVRIUM_UPDATE_API_HOST` (default `api.github.com`): the API host both reads go to: the newest release and the published advisories. A host other than `api.github.com` gets no token.
- `GH_TOKEN` (default unset): a GitHub token sent to `api.github.com` only, so the anonymous rate limit is lifted.
- `GITHUB_TOKEN` (default unset): the same, read when `GH_TOKEN` is unset.

GitHub allows 60 anonymous API requests an hour per address. A token lifts that. It goes to `https://api.github.com` only: a mirror named by `SOVRIUM_UPDATE_API_HOST`, a redirect away from GitHub and the download host never receive it. `--check` checks even with `SOVRIUM_UPDATE_CHECK=off`; only `SOVRIUM_DISABLE_NETWORK=1` stops it.

:::details When the status is unknown

- **The advisories cannot be read** (rate limit, proxy page, timeout) and you already run the newest release. With a newer release out, the answer is an update instead, with `Security advisories could not be checked: <reason>.`
- **The newest release cannot be read.** The reason follows; for a rate limit, set `GH_TOKEN`.
- **`SOVRIUM_DISABLE_NETWORK=1` is set.** Nothing is asked: `Release status unknown: network access is disabled.`

:::

## Constraints

Each case exits `1` and leaves the installed binary as it was.

- The checksum cannot be fetched, read, or does not match, or the signature is missing, unreadable, over other bytes, or by an untrusted key: run it again; if it keeps failing, report it to security@sovrium.com rather than installing by hand. `--insecure-skip-checksum` skips both checks, announced; use it only when you verified the archive another way.
- The download stalls for 30 seconds.
- The binary's directory is not writable, typically after a `sudo` install: run it as the owner, or reinstall into a directory you own.
- The anonymous API quota is spent: it first falls back to the `releases/latest/download/…` redirect. If that fails: `GitHub API rate limit reached, resets at HH:MM`. Set `GH_TOKEN`.
- A proxy or captive portal answers: `The GitHub releases API answered HTTP 200 with an unreadable reply (content type text/html; charset=utf-8). Nothing was replaced.` Check the proxy or sign in to the network. `Could not reach the GitHub releases API` means no answer at all.

## Prove it live

`sovrium --version` prints the new version after the update.
