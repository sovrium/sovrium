# Flags: Design System Import

> The flags of `sovrium design-system import`, which reads design tokens or a page drawing from Claude Design, Figma or Penpot back into the config.

Use when the person asks: "bring my Figma changes back into the app", "import the colours from my design tool", "add the page I drew in Penpot", "what would the import change?".

## Operation

No operation ships for this: the person's AI runs, in the project folder, first with `--dry-run`:

```console
$ sovrium design-system import design/ --from figma --pages --dry-run
$ sovrium design-system import design/ --from figma --pages --new-pages --write
```

## Flags

- `--from <format>`: `claude-design`, `figma`, `tokens-studio`, `style-dictionary`, `dtcg`, `css` or `design-md`; with `--pages`, the design tool the drawing comes from: `claude-design`, `figma` or `penpot`, which a bundle folder needs.
- `--pages`: read a page drawing from Claude Design, Figma or Penpot back into the config's pages. `--page <name>` imports only this page; a name the drawing does not hold is refused.
- `--new-pages`: with `--pages`, import a board drawing a page the config does not declare as a new page, named after the page the board's root names, at its `data-sovrium-path` (else `/<name>`), with the access of the page its `data-sovrium-like` names, the rules drawn on its nodes carried. A path that is no page path, or that a declared page takes, is refused by name. A TypeScript config gets the page appended to its `pages` array literal.
- `--tokens`: with `--pages` on a Claude Design canvas, also read the canvas's `ds/<app>/tokens.json` and write a changed colour to `design`; reported, not written, for a TypeScript config.
- `--sidecar`: with `--pages` and a TypeScript config, write each changed page whole to its `<name>.page.json` sidecar instead of rewriting the edited literals in place.
- `--write` writes the design into the config instead of printing it; `--dry-run` writes nothing; `--json` gives one verdict per board; `--config <file>` names the app config.

## Prove it live

`--dry-run` prints the changes it would write and exits 0; after `--write`, `sovrium validate app.yaml` passes and the page shows the drawn change.
