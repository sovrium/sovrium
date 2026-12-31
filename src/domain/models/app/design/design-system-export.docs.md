# Exporting the Design System

> `sovrium design-system` hands the `design` key over as an agent brief, a DTCG token file, a DESIGN.md or a folder bundle, offline.

Use when the person asks: "send our design system to the designer", "export our colours as tokens", "give the AI our design rules", "check the design in CI".

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium design-system app.yaml                                                 # the agent brief, on stdout
sovrium design-system app.yaml --format design-md --output DESIGN.md           # for design agents
sovrium design-system app.yaml --format json --output tokens.json              # light tokens
sovrium design-system app.yaml --format json --mode dark --output dark.json    # dark tokens
sovrium design-system app.yaml --format bundle --output design-system          # a folder
sovrium design-system app.yaml --format bundle --pages --output design-system  # with your pages
```

## Constraints

- The command runs offline, so it fits a pre-commit hook or a CI step.
- The brief, the default, lists each colour's light and dark value side by side.
- `--format json` writes a W3C DTCG document. Sovrium's own layer (principles, logo, voice, colour roles, imagery, guidance) sits in `$extensions` under `com.sovrium.design-system`.
- `--format bundle` writes the brief, the tokens for both modes, the theme CSS and a rendered component kit into a folder: **The Portable Bundle**. `--pages` adds your pages, drawn as the app draws them: **Exporting Pages to Design Tools**.
- `--format design-md` writes the file design agents read: **DESIGN.md for Design Agents**.
- Refused: an unknown `--format`, and `--mode` with any format but `json`.
- Refused: a config that fails validation, so nothing is exported for an app that cannot boot.
- DTCG has no dark scheme inside one file: export the dark palette as a second document with `--mode dark`. Its colours are your `darkColors`, then brand colours declared only in `colors`, then the platform's dark defaults.
- `design.elevation.*` and spacing values DTCG cannot express keep their raw CSS text under `$extensions`, not in the token tree.
- An admin reads the same content at runtime from `GET /api/admin/design-system.json` (`?mode=dark` for the dark palette), `GET /api/admin/design-system.md` and `GET /api/admin/design-system.zip`. Anyone else gets a `404`.
- The design-system console shows it as a page and can share it behind a revocable link.

## Prove it live

`sovrium design-system app.yaml --format json --output tokens.json` exits 0, and `tokens.json` holds a `color` group with your `primary` and an `$extensions` entry `com.sovrium.design-system`.
