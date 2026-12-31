# Claude Design Canvas Rules

> A Claude Design board carries each component's rules (bindings, visibility, data source, form, link) as attributes the import writes back, and can create new pages and colours.

Use when the person asks: "add a page on the canvas and bring it into the app", "change what the button links to on the canvas", "bind this text to the record's title", "bring the canvas colours back".

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium design-system import design-system/ --pages --config app.yaml --from claude-design --dry-run --json  # one verdict per board
sovrium design-system import design-system/ --pages --config app.yaml --from claude-design --new-pages --tokens --write
```

## Constraints

- A board carries each component's rules as your config's own JSON in attributes. Edit or add one and the import writes the rule back. Figma and Penpot files carry no rules.
- `data-sovrium-bind` writes the bound text, such as `$record.title`.
- `data-sovrium-visible` writes `visibility`; `data-sovrium-source` writes `dataSource`; `data-sovrium-form` writes `formRef`.
- `data-sovrium-href`, on a button, writes its `navigate` action.
- The text a bound component shows is a sample, never read as copy.
- The canvas's `project/SOVRIUM.md` lists what comes back, and `--dry-run --json` gives one verdict per board before you hand it back.
- `--new-pages` creates a page from a board your config does not declare. Its name comes from the root's `data-sovrium-page`, its path from `data-sovrium-path` (else `/<name>`), and its access from the page `data-sovrium-like` names (else the app default).
- `--tokens` also writes colours changed in the canvas Theme menu to `design`. On a TypeScript config it reports the colours but does not write them.
- In a YAML config, a new page gets a file of its own, `config/pages/<name>.yaml`, and `app.yaml` gains one line naming it. A JSON config holds the page itself.
- In a TypeScript config, a new page is appended to the `pages` array of your module.

## Constraints on refusals

- A rule naming a table, field, form or page your config does not declare: refused by name, and nothing is written. On a node of a new page, only that node is left out (`UNDECLARED_REFERENCE`).
- A `data-sovrium-path` that is not a page path or is already taken, or a `data-sovrium-like` naming an unknown page: refused, naming the board.
- A new-page board redrawn since its page was created, or created with nodes left out: refused by name. Export again and redraw.
- In a TypeScript config whose `pages` is computed, a new page is refused with its file and line; use `--sidecar`.

## Prove it live

The `--dry-run --json` command prints one verdict per board; after `--write`, the new page is in `config/pages/` and `sovrium validate app.yaml` passes.
