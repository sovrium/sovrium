# Third-Party Licenses

> `sovrium licenses` prints the license notice of every third-party component the binary carries (its version, its copyright line and its license text), read from the binary with no network.

Use when the person asks: "which open-source licenses does Sovrium use?", "I need the attribution file for my installer", "list the third-party components as JSON".

## Operation

No operation ships for this: the person's AI runs the command.

```bash
sovrium licenses --output THIRD-PARTY-LICENSES.md
```

`Usage: sovrium licenses [--format md|json] [--output <path>]`. It covers every production package, the Bun runtime, its fonts and the API descriptions behind the library's Stripe, Brevo, Lucca and WhatsApp operations. No project is read.

## What it prints

- **Components with a notice of their own**: the MPL 2.0, OFL 1.1 and PSF licenses, the Bun runtime, the API descriptions. Each gets its name, version, license, source and full text.
- **Other open-source components**, grouped by license text: each text printed once, after the packages it covers, with their versions and copyright lines.
- `--output <path>` writes the document to a file, creating parent directories, also with `--format json`. Use it when you ship Sovrium in your own image or installer.

## The JSON form

`sovrium licenses --format json` prints one document marked `"format": "sovrium-licenses"`, with three arrays:

- `notices`: `name`, `version` (`null` for a font or API description), `license`, `source`, `file` (its path in the source repository) and `text`.
- `components`: `name`, `version`, `spdx` (such as `MIT OR Apache-2.0`), `declared` (the license the package states), `copyright` (lines, possibly empty) and `textId`.
- `texts`: each distinct license text once, as `id` and `text`. A component's `textId` names its text.

## Constraints

- An unknown `--format` is refused with the accepted values, `md` and `json`, and exit 1.
- The source repository holds the hand-written notices in `licenses/` and Sovrium's own license in `LICENSE.md`. The desktop app bundles that folder, including `licenses/desktop/THIRD-PARTY-NOTICES.txt` for the desktop shell's own crates.

## Prove it live

`sovrium licenses --format json` prints a document starting with `"format": "sovrium-licenses"`.
