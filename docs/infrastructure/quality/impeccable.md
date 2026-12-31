# Impeccable (design skill and detector)

## Overview

**Package**: `impeccable`
**Version**: `4.13.16` — exact pin; the engine binaries arrive as the `@impeccable/cli-<os>-<arch>` optional dependencies (engine `0.1.51` at this pin)
**Purpose**: The Impeccable design skill (`/impeccable critique|audit|polish|…`) and its deterministic UI anti-pattern detector (`impeccable detect`)
**License**: Apache-2.0 ([impeccable.style](https://impeccable.style), [source](https://github.com/pbakaus/impeccable))
**Held by**: `Impeccable Version Drift` (`scripts/drift/check-impeccable-version-drift.ts`, `--skip-impeccable-version-drift`)

Impeccable reaches the repository twice: as an npm devDependency (a small launcher plus a
per-platform engine binary) and as **one** vendored skill copy that the package's installer
writes. `bun run design:review` drives the detector in URL mode
([design-system-review.md](./design-system-review.md)); agents use the skill through
`.claude/skills/impeccable/`. Nothing in `bun run quality` runs the detector itself: the
gate holds only the versions.

## What is in the repository, and who owns it

| Path                                        | What it is                                                                                                     | Owner                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `package.json` `impeccable`, `bun.lock`     | The pin and its resolution, with the five `@impeccable/cli-*` engine packages                                  | `repo-toolchain-architect`                                                            |
| `.claude/skills/impeccable/`                | The one vendored skill copy (`SKILL.md`, `reference/`, `scripts/` launcher, `VERSION`, `engine-checksums.txt`) | `repo-toolchain-architect`, refreshed only by the recipe below                        |
| `.impeccable/config.json`                   | Project config the skill and the detector read                                                                 | `repo-toolchain-architect`                                                            |
| `.impeccable/design.json`, root `DESIGN.md` | The design record and its sidecar the skill reads before it judges a surface                                   | Token values: `repo-toolchain-architect`; the narrative band: `product-surface-pilot` |
| `PRODUCT.md`                                | The product record the skill reads at the start of a session                                                   | `product-specs-architect`                                                             |
| `.impeccable/critique/`                     | Critique snapshots, local working notes: gitignored, never committed                                           | whoever ran the critique                                                              |

**Not in the repository, by decision:**

- **No Copilot copy.** Copilot is not used here, so `.github/skills/impeccable/`,
  `.github/agents/impeccable-*.agent.md` and `.github/hooks/impeccable.json` do not exist, and
  the gate fails if any `.github/{skills,agents,hooks}/impeccable*` entry comes back. A second
  copy is one nobody refreshes.
- **No design hook.** The per-edit detector hook is not used: no hook manifest is committed and
  `hook.enabled` is `false` in `config.json`, so `impeccable hook` runs nowhere.
- **Gitignored**: the engine download `.claude/skills/impeccable/scripts/bin/` and the live
  server state `.impeccable/live/` (`.gitignore`). Per-developer files
  (`.impeccable/config.local.json`, `.impeccable/hook.cache.json`) stay untracked.

## Licences of the copy

The installer writes no licence text, so the copy carries four files of its own at its root, and
the gate fails without them. The skill is a development tool: the binary does not embed it, so
it has no row in `licenses/`, which lists what ships.

| File                                 | Covers                                                                                                                                          | Licence                                                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `LICENSE`                            | The skill                                                                                                                                       | Apache-2.0, Copyright 2025 Paul Bakaus: the file of the npm package and of the tag `skill-v4.13.16`      |
| `NOTICE.md`                          | Upstream's own third-party notices, copied from the same tag (the npm package leaves it out); its browser-extension entries are not in the copy | as stated in each entry                                                                                  |
| `LICENSE-modern-screenshot.txt`      | `.claude/skills/impeccable/scripts/modern-screenshot.umd.js`, which is `dist/index.js` of `modern-screenshot` 4.7.0, byte for byte              | MIT, Copyright (c) 2021-present wxm ([source](https://github.com/qq15725/modern-screenshot))             |
| `LICENSE-platform-design-skills.txt` | `reference/ios.md` and `reference/android.md`, distilled from `platform-design-skills`                                                          | MIT, by ehmo ([source](https://github.com/ehmo/platform-design-skills)); upstream's line names no holder |

## Configuration (`.impeccable/config.json`)

```json
{
  "buildPath": "code",
  "hook": { "enabled": false },
  "detector": {
    "ignoreValues": [
      { "rule": "overused-font", "value": "Geist", "reason": "ADR-045 D4: …" },
      { "rule": "overused-font", "value": "Geist Mono", "reason": "ADR-045 D4: …" }
    ]
  }
}
```

| Key                     | Value and why                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buildPath`             | `"code"`: the skill builds in code, never by generating comps                                                                                                                                                                                                                                                                                                                             |
| `detector.ignoreValues` | `{rule, value, reason?, file?, files?}` rows. `overused-font` is silenced for `Geist` and `Geist Mono`: Geist is base-nova's preset, adopted with shadcn/ui whole (ADR-045 D4), so the typeface question is closed. The detector matches by family name, case-insensitively, so `Geist Variable` and `Geist Mono Variable` need no row of their own                                       |
| `hook`                  | `{ "enabled": false }`: the per-edit design hook is off (see above)                                                                                                                                                                                                                                                                                                                       |
| `projectRoots`          | Not set. Each template's own `DESIGN.md`, `PRODUCT.md` and briefs are found by nearest-file resolution: `detect` and `context --target <template file>` both judge a template file against its template's records without it. Setting it, even as `[".", "src/templates/*"]`, made an untargeted `context` at the root ask which template to use instead of reading the console's records |

A scan that must ignore the project's design system uses `impeccable detect
--no-design-system`, which keeps the config. Never `--no-config` in a repository run: it drops
the Geist rows with everything else.

## Refreshing the copy

The pin, the lockfile, the skill copy and the engine move together or not at all.

1. Set the `impeccable` pin in `package.json` (exact, never a range), then `bun install`.
2. Run the **pinned** CLI from `node_modules`, never the latest:
   ```bash
   bunx impeccable install -y --providers=claude --scope=project --no-hooks --force
   ```
   Never `impeccable update`: it installs the latest release, whatever the pin says.
3. Delete what the installer adds beyond the skill: any `.claude/agents/impeccable-*.md`, any
   `.github/` copy and any hook manifest. Restore the four licence files with
   `git checkout HEAD -- <file>` if the installer removed them, and re-read upstream's `LICENSE`
   and `NOTICE.md` at the new tag. Re-apply repository-local edits to the skill, if any.
4. Run the gate:
   ```bash
   bun run scripts/drift/check-impeccable-version-drift.ts
   ```
5. Update the `**Version**:` line of this page (held by `Doc Version Header Drift`) and, if
   the engine moved, the engine version beside it. Commit as `chore(deps):`.

## What the gate checks

| Clause   | Holds                                                                                                                                                                                                                                                                      |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pin      | `package.json` pins `impeccable` exactly; `bun.lock` carries that version as workspace specifier and as resolution                                                                                                                                                         |
| Skill    | `.claude/skills/impeccable/SKILL.md` front matter `version:` equals the pin                                                                                                                                                                                                |
| Engine   | Every `@impeccable/cli-*` package in `bun.lock`, every optional dependency of the resolution, `.claude/skills/impeccable/scripts/VERSION` and every `.claude/skills/impeccable/scripts/engine-checksums.txt` row name one engine version, with a checksum row per platform |
| One copy | No `.github/{skills,agents,hooks}/impeccable*` entry, and no `.claude/agents/impeccable-*.md` (`ASSERT_CLAUDE_AGENT_COPIES_ABSENT`, on since the four were deleted)                                                                                                        |
| Licences | The four licence files are in the copy and hold their upstream line                                                                                                                                                                                                        |

Floors (throw, never a verdict): at least 4 platform packages, 4 checksum rows and 50 files in
the skill copy. Not checked: the skill's bytes against the package, because the installer
renders the skill per harness.

## Troubleshooting

| Symptom                                                                                | Cause and fix                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SKILL.md says version: X, package.json pins "Y"`                                      | The pin moved without a re-vendor (or the reverse). Run the recipe above                                                                                                                                                                                                                                                                                                                      |
| `bun.lock resolves @impeccable/cli-<p>@…, the skill's engine is …`                     | `bun install` moved the engine but the copy's `.claude/skills/impeccable/scripts/VERSION` and checksums are from the old release. Re-vendor with the pinned CLI                                                                                                                                                                                                                               |
| `.github/... is a second Impeccable copy`                                              | An installer run without `--providers=claude`. Delete the copy                                                                                                                                                                                                                                                                                                                                |
| `impeccable: skipping <path to the binary>: it reports engine X but this skill pins Y` | A local engine binary left in the gitignored `.claude/skills/impeccable/scripts/bin/` by an older copy: a refresh replaces the tracked files and never touches it. The launcher already skips it and runs the verified pinned engine, so nothing is wrong with the vendored copy. Delete the stale binary in that checkout: `rm .claude/skills/impeccable/scripts/bin/<os>-<arch>/impeccable` |
| The launcher downloads an engine on first run                                          | `.claude/skills/impeccable/scripts/bin/` is gitignored; the download is verified against `engine-checksums.txt`. Set `IMPECCABLE_BIN` to `node_modules/.bin/impeccable-<os>-<arch>` to skip it                                                                                                                                                                                                |
| `overused-font` fires on Geist                                                         | The scan ran with `--no-config`, or outside the repository root                                                                                                                                                                                                                                                                                                                               |

## References

- [design-system-review.md](./design-system-review.md): `bun run design:review`, the URL-mode harness
- [ADR-045](../../architecture/decisions/045-shadcn-as-the-design-system.md): shadcn/ui as the design system, Geist included
- [Impeccable](https://impeccable.style): upstream documentation
