# Exporting the Design System

> `sovrium design-system` exports the app's design as a brief for an agent, a DESIGN.md for design agents, standard tokens, or a portable bundle, offline.

Use when the person asks: "give my designer the brand colours", "export the design to Figma", "make a DESIGN.md for the design agent", "bring in the tokens from Figma".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```bash
sovrium design-system app.yaml                                       # the brief, on stdout
sovrium design-system app.yaml --format design-md --output DESIGN.md # for design agents, with its records
sovrium design-system app.yaml --format json --output tokens.json    # DTCG tokens, for tooling
sovrium design-system import ./tokens.json --config app.yaml         # tokens back into design
```

`Usage: sovrium design-system [config] [options]`. It exports the `design` block, and everything it inherits, from a valid config. Markdown is the default, written for a model to read.

## Formats

- **Markdown** (default): the brief, listing each colour's light and dark value side by side.
- **`--format json`**: W3C Design Tokens (DTCG 2025.10), with principles, voice, colour roles and component guidance under `$extensions`. `--mode dark` gives the dark palette: your `darkColors`, brand colours kept, platform defaults for the rest. `--mode light` is the default.
- **`--format design-md`**: the DESIGN.md design agents read, with token front matter and eight sections. With `--output`, it also writes `.impeccable/design.json`, one surface brief per zone under `.impeccable/surfaces/`, and a `PRODUCT.md` when none exists.
- **`--format bundle`**: a directory with the brief, both token documents and a DTCG resolver, the theme CSS and a Tailwind `@theme`, an offline component kit with its fonts, one adapter per design tool under `adapters/` (Claude Design, Figma, Tokens Studio, Penpot, Style Dictionary, DESIGN.md), and a checksummed `manifest.json`. See **The portable bundle** in the design system console article.
- `--pages` adds your pages to a bundle under `pages/`, each drawn with every node tagged and mapped. `--page <name>` (repeatable) limits it to those pages.
- A colour a colour role defines is exported as a token, with the value it paints in each scheme.
- From a running app, admins fetch the same content from `GET /api/admin/design-system.md`, `GET /api/admin/design-system.json` (`?mode=dark` for the dark palette) and `GET /api/admin/design-system.zip` (the bundle; `?pages=true` adds the pages).

## Importing tokens back

`sovrium design-system import <file|folder> --config <file>` reads a Claude Design system (0.2.47 format), Figma Variables in DTCG form, Tokens Studio or Penpot sets, a Style Dictionary source, DTCG, or a stylesheet. It prints what would change in `design`, and `--write` writes it. A TypeScript config gets a `design.json` and the `import design from './design.json'` line to paste. It maps tokens only, never components; see [Importing tokens back](/en/docs/design#importing-tokens-back).

## Constraints

- The output depends on the config: regenerate a committed brief in a pre-commit hook or CI step when the design changes.
- A config that fails validation: refused.
- An unknown `--format` or `--mode`, or `--mode` without `--format json`: refused.
- `--pages` with any format but `bundle`: refused.
- A non-empty `--output` directory for a bundle: refused, unless `--force`, which overwrites only the bundle's own files.
- A DESIGN.md it did not write: refused, unless `--force`. Existing surface briefs and `PRODUCT.md` are never replaced.

## Prove it live

`sovrium design-system app.yaml --format json` prints a token document whose colours match the `design` block.
