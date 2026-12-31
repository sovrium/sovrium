# Updating Sovrium

> Upgrade the installed binary in place with `sovrium update`, checked against its signature, or be told which tool owns the install.

Use when the person asks: "update Sovrium", "install the latest version", "the update fails behind our company proxy", "update says rate limit reached".

## Operation

```bash
sovrium update
```

`Usage: sovrium update [--insecure-skip-checksum]`. It detects how Sovrium was installed:

- binary: self-replaces from GitHub Releases.
- homebrew: delegates to `brew upgrade sovrium/tap/sovrium`.
- scoop: delegates to `scoop update sovrium`.
- docker: prints the `docker pull` instruction.
- desktop: declines, and points at the app that owns it. Inside the Sovrium app it prints `Sovrium is running inside the Sovrium app, which keeps it up to date for you.`, downloads and changes nothing, exits `0`. A server the app runs makes no release check.

To know whether an update is due without installing it, run `sovrium update --check` (**Checking for Updates**).

## How it decides and replaces

- Homebrew and Scoop are recognised by the binary's path (`Cellar/sovrium/`, `apps/sovrium/`). The official image sets `SOVRIUM_INSTALL_METHOD=docker`; set it too if you copy the binary into your own image. `SOVRIUM_INSTALL_METHOD` overrides detection with one of the five names.
- A self-replace checks the release's sha256 and its Ed25519 signature against the release keys in the binary you run. The new binary is swapped in with one rename, so an update completes or changes nothing.
- A raw Windows binary, from `install.ps1` or the release zip, updates in place: the running `sovrium.exe` becomes `sovrium.exe.old`, the new one takes its path, and a later run deletes the `.old` file.

## Reaching GitHub

- `SOVRIUM_UPDATE_API_HOST` (default `api.github.com`): the host asked for the newest release and the published advisories.
- `GH_TOKEN`, else `GITHUB_TOKEN` (default unset): a GitHub token that lifts the limit of 60 anonymous API requests an hour per address. It goes to `https://api.github.com` only, never to another `SOVRIUM_UPDATE_API_HOST`, a redirect or the download host.

## Constraints

Each case exits `1` and leaves the installed binary as it was.

- A flag or word it does not read, such as `--dry-run` or a version: `sovrium update does not read --dry-run, so nothing was changed.` Remove it; `update` always installs the newest release.
- The checksum cannot be fetched, read, or does not match, or the signature is missing, unreadable, over other bytes, or by an untrusted key: run it again; if it keeps failing, report it to security@sovrium.com rather than installing by hand. `--insecure-skip-checksum` skips both checks, announced; use it only when you verified the archive another way.
- The download stalls for 30 seconds.
- The binary's directory is not writable, typically after a `sudo` install: run it as the owner, or reinstall into a directory you own.
- The anonymous API quota is spent: it first falls back to the `releases/latest/download/…` redirect. If that fails: `GitHub API rate limit reached, resets at HH:MM`. Set `GH_TOKEN`.
- A proxy or captive portal answers: `The GitHub releases API answered HTTP 200 with an unreadable reply (content type text/html; charset=utf-8). Nothing was replaced.` Check the proxy or sign in to the network. `Could not reach the GitHub releases API` means no answer at all.

## Prove it live

`sovrium --version` prints the new version after the update.
