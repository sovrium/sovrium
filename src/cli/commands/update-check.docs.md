# Checking for Updates

> `sovrium update --check` says whether a newer release exists and whether a published security advisory covers the version you run. It changes nothing.

Use when the person asks: "is my version up to date?", "am I affected by a security problem?", "warn my monitoring when Sovrium needs an update", "stop the server asking GitHub".

## Operation

No operation ships for this: run the command, under any install method.

```console
$ sovrium update --check
Security update: Sovrium v0.48.2 is affected by 1 published advisory.
  GHSA-r7q2-4m8x-9vfc (high): Session cookie accepted after sign-out — fixed in v0.49.0
To upgrade: sovrium update
$ echo $?
2
```

`Usage: sovrium update --check [--json] [--latest <version>]`

- **Up to date**, exit 0: you run the newest release and no published advisory covers it.
- **Update available**, exit 1: a newer release exists and no published advisory is known to cover your version.
- **Security update**, exit 2: a published advisory covers your version. If no release fixes it yet, its line says `no fixed release yet` and the advisory page replaces the upgrade command.
- **Unknown**, exit 3: the check could not tell. A failed check never says up to date.

## Reading it from a program

`--json` prints one JSON document on stdout and nothing else. Every key is always present:

- `format`: `sovrium-release-status`. `schemaVersion`: `1`, changed only when a key is removed or changes meaning.
- `status`: `up-to-date`, `update-available`, `security-update` or `unknown`.
- `current`: the version you run. `latest`: the version compared with, or `null` when it could not be read.
- `advisories`: those covering `current`, gravest first. `[]`: read, none applies. `null`: not established, so claim nothing. Each has `id`, `severity`, `summary`, `url`, `fixedIn` (`null` while nothing fixes it) and `fixedByLatest`, `true` when installing `latest` ends the exposure.
- `failure`: `null`, or `read` (`latest`, `advisories` or `network`) and `message`. An `update-available` status can carry one.

`--latest 0.51.0` compares with that version and looks none up: GitHub is asked for the advisories only.

## The check a server makes

A server makes the same check after it starts, then once a day. A failed check counts toward the day, and a restart within the day asks nothing.

- It prints an update or security notice on stderr, with the upgrade command, and again only when the notice changes. Up to date and unknown print nothing.
- An admin sees the same on the console Overview and in the weekly summary, a failed check included.
- A failed check never clears a known update or alert. An alert goes when a check reads the advisories and none covers your version, or when you run another version.
- `SOVRIUM_UPDATE_CHECK` (default `auto`): `off` stops this check, and nothing is said about releases; `on` forces it. `auto` skips a development build. `--check` ignores it.

## Constraints

- `--json` or `--latest` without `--check` is refused with exit 1 and nothing is installed. Add `--check`.
- A value on `--check` or `--json` is not read: `--check=false` still checks, and installs nothing. To install, run `sovrium update` alone.
- Beside `--check`, a flag or word it does not read exits 3: remove it.
- A `--latest` that is not a version exits 3, with a message on stderr and no document. Write `0.51.0` or `v0.51.0`.
- Unknown, or advisories that could not be checked: read the reason given. For a rate limit, set `GH_TOKEN`.
- A published advisory that gives no version range counts as covering yours, unless the fix it names is your version or earlier.
- `SOVRIUM_DISABLE_NETWORK=1` stops every check: `Release status unknown: network access is disabled.`

## Prove it live

`sovrium update --check --json | jq -r .status` prints one of the four statuses.
