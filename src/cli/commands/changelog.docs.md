# Release Notes

> `sovrium changelog` prints the release notes of the version you run, of any earlier version, or of everything since the version you upgraded from. It reads them from the binary, with no network.

The binary carries the published notes of every release, so "what changed?" has an answer offline.

```text
Usage: sovrium changelog [<version>] [--list] [--since <version>] [--format md|json] [--output <path>]
```

## What changed in the version I run

```bash
sovrium changelog
```

This prints the entry of the version `sovrium --version` reports, then how many earlier releases the binary knows:

```markdown
## 0.27.0 (2026-09-23)

### Features

- **cli**: add sovrium docs --export for documentation sites

### Bug Fixes

- **pages**: keep what is typed into a form inside a tab panel
```

The bold prefix names the part of Sovrium a change touches. A binary built between two releases says it has no entry yet and prints the latest one.

## One release

```bash
sovrium changelog 0.25.0
sovrium changelog v0.25.0
```

## Every release

```bash
sovrium changelog --list
```

One line per release, newest first, with its date and a count (`1 feature, 3 fixes`). The version you run is marked `current`.

## Everything since I upgraded

```bash
sovrium changelog --since 0.24.0
```

This prints every release after `0.24.0`, newest first. It opens with **every breaking change** of those releases, each naming its version: read that list first. If `0.24.0` is the version you run or newer, the answer is `Already up to date`.

## For tools and scripts

```bash
sovrium changelog --since 0.24.0 --format json
```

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

`--output <path>` writes the result to a file, creating missing folders:

```bash
sovrium changelog --since 0.24.0 --output notes/upgrade.md
```

:::details When `changelog` refuses

Each refusal exits 1 with what to do instead:

- **A version the binary does not carry**, or a word that is not a version. The message suggests the nearest versions it carries.
- **A version together with `--list` or `--since`.** Ask for one view at a time.
- **A `--format` other than `md` or `json`.**

:::
