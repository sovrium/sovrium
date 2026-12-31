# Release Notes

> `sovrium changelog` prints the release notes of the version you run, of any earlier version, or of everything since the version you upgraded from. It reads them from the binary, with no network.

Use when the person asks: "what changed in the new version?", "what's new since I upgraded?", "will the update break my app?", "list every release".

## Operation

No operation ships for this: the person's AI runs, in any folder:

```bash
sovrium changelog                    # the version you run
sovrium changelog 0.25.0             # one release (v0.25.0 also works)
sovrium changelog --list             # every release, one line each
sovrium changelog --since 0.24.0     # everything after 0.24.0
```

`Usage: sovrium changelog [<version>] [--list] [--since <version>] [--format md|json] [--output <path>]`

## What it prints

- No argument: the entry of the version `sovrium --version` reports, then how many earlier releases the binary knows. A binary built between two releases says it has no entry yet and prints the latest one.
- An entry is a `## 0.27.0 (2026-09-23)` heading, then `### Features`, `### Bug Fixes` and the like. The bold prefix of a line (`**pages**:`) names the part of Sovrium the change touches.
- `--list`: one line per release, newest first, with its date and a count (`1 feature, 3 fixes`). The version you run is marked `current`.
- `--since 0.24.0`: every release after `0.24.0`, newest first. It opens with **every breaking change** of those releases, each naming its version: read that list first. When `0.24.0` is the version you run or newer, the answer is `Already up to date`.
- `--output <path>` writes the result to a file, creating missing folders: `sovrium changelog --since 0.24.0 --output notes/upgrade.md`.

## For tools and scripts

`sovrium changelog --since 0.24.0 --format json` prints one document:

```json
{
  "format": "sovrium-changelog",
  "schemaVersion": 1,
  "engine": "0.28.0",
  "releases": [
    {
      "version": "0.27.0",
      "date": "2026-09-23",
      "compareUrl": "https://github.com/sovrium/sovrium/compare/v0.26.0...v0.27.0",
      "current": false,
      "sections": [
        {
          "kind": "features",
          "title": "Features",
          "entries": [
            { "scope": "cli", "text": "add sovrium docs --export for documentation sites" }
          ]
        }
      ]
    }
  ]
}
```

`kind` is `breaking`, `features`, `fixes`, `performance` or `other`. `scope` is `null` for a change that names no area.

## Constraints

Each refusal exits 1 with what to do instead:

- A version the binary does not carry, or a word that is not a version: refused. The message suggests the nearest versions it carries.
- A version together with `--list` or `--since`: refused. Ask for one view at a time.
- A `--format` other than `md` or `json`: refused.

## Prove it live

`sovrium changelog --list` prints one line per release, and the line of the version `sovrium --version` reports is marked `current`.
