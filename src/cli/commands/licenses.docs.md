# Third-Party Licenses

> `sovrium licenses` prints the license notice of every third-party component the binary carries (its version, its copyright line and its license text), read from the binary, with no network.

The binary carries the notices of every production package, the Bun runtime and the fonts it embeds. Print them with no network and no project.

```text
Usage: sovrium licenses [--format md|json] [--output <path>]
```

## Print every license

```bash
sovrium licenses
```

The document has two parts:

- **Components with a notice of their own**, such as the MPL 2.0, OFL 1.1 and PSF licenses, and the Bun runtime. Each gets its name, version, license, source and full text.
- **Other open-source components**, grouped by license text. Each distinct text is printed once, after the packages it covers, with their versions and copyright lines.

## Keep a copy beside a deployment

```bash
sovrium licenses --output THIRD-PARTY-LICENSES.md
```

This writes the document to a file and creates parent directories as needed. It works with `--format json` too. Use it when you ship Sovrium inside your own image or installer.

## For tooling

```bash
sovrium licenses --format json
```

One JSON document, marked `"format": "sovrium-licenses"`, with three arrays:

- `notices`: `name`, `version` (`null` for a font), `license`, `source`, `file` (the notice's path in the source repository) and `text`.
- `components`: `name`, `version`, `spdx` (such as `MIT OR Apache-2.0`), `declared` (the license as the package states it), `copyright` (a list of lines, possibly empty) and `textId`.
- `texts`: each distinct license text once, as `id` and `text`. A component's `textId` names its text.

:::details When the command refuses, and where else the texts live

- **An unknown `--format`** is refused with the accepted values, `md` and `json`, and exit 1.
- **The source repository** holds the hand-written notices in `licenses/` and Sovrium's own license in `LICENSE.md`. The desktop app bundles that folder, including `licenses/desktop/THIRD-PARTY-NOTICES.txt` for the desktop shell's own crates.

:::
