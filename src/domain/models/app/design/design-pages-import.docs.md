`sovrium design-system import --pages` turns a page reworked in Claude Design, Figma or Penpot back into the page entries of your config. Export the pages first with `sovrium design-system --format bundle --pages`.

```bash
sovrium design-system import dashboard.figma.json --pages --config app.yaml          # what would change; writes nothing
sovrium design-system import dashboard.figma.json --pages --config app.yaml --write  # write it, then review the diff in git
sovrium design-system import harbour-desk.penpot --pages --config app.yaml --page dashboard --write
sovrium design-system import design-system/ --pages --config app.yaml --from claude-design
```

It reads a Figma page document (`<page>.figma.json`, which the Sovrium Figma plugin reads and writes), a Penpot file (`.penpot`) or a Claude Design canvas folder (the one holding `canvas.json`). `--page <name>` imports one page and leaves the others alone.

A drawing imported back with no edit changes nothing. So does the same drawing imported twice.

:::details When a file or a board is refused or skipped

- A whole bundle folder holds all three tools' files. Name one with `--from claude-design`, `--from figma` or `--from penpot`.
- A board drawing a page your config does not declare, or naming no page, is skipped and named. The other pages are imported. Use `--new-pages` to create it.
- A canvas exported with `--seed` records its seed folder. If that folder is missing or no longer reads, the import is refused and writes nothing. A seed folder outside your project is read but never written.
- A URL is refused: the import reads local files only and makes no network call.

:::

## How it reads a drawing

The import never traces pixels. It matches each drawn node to the page node it came from, reads the few properties a designer may change, and compares the result with your config as it is now.

1. A node with a `key` matches that key, wherever it moved.
2. Otherwise it matches by position, and only with the same component type. A button drawn where a card was removes the card and adds a button.
3. A drawn node matching nothing is new. A page node missing from the drawing is removed, but only if the export drew it.
4. A node the page repeats (a child of a container repeated per list entry) is one node, however many copies the drawing shows.

Every board of a page (dark, phone, role) is that page. A seeded value, a branch the default board did not draw and the Prototype board are never read as edits.

:::details When a board cannot be matched

A board with no export stamp (one `--new-pages` created, say) matches by position only while it keeps the page's shape. Once a node is added, removed or swapped for another kind, the board is refused by name and nothing is written. Export the page again with `--format bundle --pages` and redraw the edit on the new board.

:::

## What comes back

| On a page node                                                                              | Written                                                                |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Its place among its siblings, or a move to another parent on the page                       | as a move, its bindings and rules carried along                        |
| Its existence                                                                               | a deletion removes it                                                  |
| Its `variant` and `size`                                                                    | as drawn; a badge's tone as its `badgeVariant`                         |
| A container's direction, gap, alignment, padding and width, at the base and each breakpoint | as the token's utility class (`gap-6`), on the spacing scale only      |
| A colour equal to a colour token, and a text size equal to a type step                      | as the token's class: `bg-muted`, `text-primary`, `text-lead`          |
| Its literal text                                                                            | as drawn                                                               |
| Its translated copy (`$t:`)                                                                 | in the default language's entry for that key                           |
| A value a template placement passes as one text input (`$heading`)                          | as that placement's `vars.heading`                                     |
| A new node drawn with a kit component                                                       | added without bindings, with its `class` list, and named in the report |

Structure (order, moves, deletions, additions) is read at the base width. A breakpoint's drawing contributes its layout only, written to `responsive.<bp>.props.className`. Without `design.spacing`, lengths are read against the default scale (`4` is `1rem`).

Edits to the components a page passes into a template's `children` or `slots` are written like any other edit.

An edit to `$t:` text rewrites only the default language's entry. The report lists every other language holding the key as needing translation.

:::details What is kept whatever the drawing says

- A value off the token scale, or a colour or size no token holds: reported with the nearest token, never written.
- A class or style the import does not read (`italic`, a border): named on its node.
- A layer that is no kit component: refused by name. The kit components inside it are still read.
- Text a binding fills (`$record.*`, `$currentUser.*`, `$param.*`): refused, the binding stays.
- The page `path` and `meta`: refused.
- A template's, a library block's or an expanded reference's own nodes: refused. The placement's move, removal and `$variable` values are written. Templates themselves are never imported.
- An island's internals, such as a bound table's rows: not read.
- A new collapsible with an empty trigger: refused, since it needs a `triggerLabel`. Its children are still read.
- A `$t:` edit when the text holds more than its key, when the default language has no entry, or in a TypeScript config.
- Two different edits of one translated key: the import is refused and writes nothing.

Every edit not carried is named in the report with its reason.

:::

## Writing

Without `--write` (or with `--dry-run`) nothing is written. The report lists each page's changes and what it refused. The whole config is validated before anything is written.

- **JSON**: the changed page entries are replaced.
- **YAML**: only the changed lines are rewritten, keeping comments and quoting. A move, addition or removal rewrites that page's entry.
- **TypeScript**: edited in place, one string or number literal at a time, in the module that owns the page.

In a config split with `$ref`, each value is written to the file that holds it, and every change in the report names its `file` and `pathInFile`. `--json` prints the report as one document.

:::details When a write is refused

- A TypeScript value that is computed (a helper's return, an expression, an imported constant): refused with the file and line to edit by hand.
- A TypeScript structure change (a move, an addition, a new class): refused whole. Pass `--sidecar` to write the page to `<name>.page.json` instead; the command prints the import line to add.
- A fragment several pages include, drawn differently on two boards: refused, naming the file.
- A `$ref` file outside the config's folder: refused by name.
- A write that would fail `sovrium validate`: refused with the validator's finding.

Removing a node that is a whole included file removes the include line, never the file.

:::

## Round trip through a Claude Design canvas

A Claude Design board also carries each component's rules, as your config's own JSON in attributes. Edit or add one and the import writes the rule back. Figma and Penpot files carry no rules.

| Attribute                         | Writes                                  |
| --------------------------------- | --------------------------------------- |
| `data-sovrium-bind`               | the bound text, such as `$record.title` |
| `data-sovrium-visible`            | `visibility`                            |
| `data-sovrium-source`             | `dataSource`                            |
| `data-sovrium-form`               | `formRef`                               |
| `data-sovrium-href` (on a button) | its `navigate` action                   |

The text a bound component shows is a sample, never read as copy. The canvas's `project/SOVRIUM.md` lists what comes back, and `--dry-run --json` gives one verdict per board before you hand it back.

`--new-pages` creates a page from a board your config does not declare. Its name comes from the root's `data-sovrium-page`, its path from `data-sovrium-path` (else `/<name>`), and its access from the page `data-sovrium-like` names (else the app default). `--tokens` also writes colours changed in the canvas Theme menu to `design`.

:::details When a canvas rule or a new page is refused

- A rule naming a table, field, form or page your config does not declare: refused by name, and nothing is written. On a node of a new page, only that node is left out (`UNDECLARED_REFERENCE`).
- A `data-sovrium-path` that is not a page path or is already taken, or a `data-sovrium-like` naming an unknown page: refused, naming the board.
- A new-page board redrawn since its page was created, or created with nodes left out: refused by name. Export again and redraw.
- In a TypeScript config, a new page is appended to the `pages` array of your module. When `pages` is computed, the import is refused with its file and line; use `--sidecar`.
- `--tokens` on a TypeScript config reports the colours but does not write them.

:::
