# Design first, in full

The canvas loop step by step, and what belongs on the canvas versus in the config.

## Contents

- Design first: the canvas loop

## Design first: the canvas loop

When the person asks to see a page before it is built ("design first", "mock it up", "prototype it before building"), every change under `pages` is drawn on a Claude Design canvas, approved, then read back into the config. Without that request, edit the config directly. The canvas is a folder of files: `sovrium design-system` writes it, `sovrium design-system import` reads it back, and only the nodes it stamped come back. Manual: `sovrium docs theming/design-pages-import`.

1. **Before.** Declare in the config any table, field, form or page the design needs, then validate. A node naming one the config lacks is left out by name.
2. **Export.** `sovrium design-system <config> --format bundle --pages --prototype=app --seed <dir> --output <dir>` draws every page as a clickable board, adds one stateful Prototype board, and, with `--seed`, takes the boards' rows from the app's seed folder (leave it out when the app has none). `--state <page>:<key>=<value>` adds a board for each state to review (an empty list, an error).
3. **Draft.** Read the canvas's own guide, `project/SOVRIUM.md` (beside the canvas, under `adapters/claude-design/` in a bundle), before editing a board: it says what the import carries, keeps and refuses. Rework a board by editing its `.dc.html` within that guide. A new page starts as a copy of the closest stamped board, with `data-sovrium-page`, `data-sovrium-path` and `data-sovrium-like` on its root (the page it takes its access from), and kit components only. Never add a stub entry to `pages` first: `--new-pages` creates the page from its board.
4. **Review.** The person opens the canvas folder in Claude Design, or reviews the board files, and the edited files come back into the same folder. The Prototype board is for clicking through and is never imported.
5. **Approval.** Write nothing until the person approves the boards, by name.
6. **Dry run.** `sovrium design-system import <dir> --pages --config <config> --dry-run --json` (add `--from claude-design` when the folder is a whole bundle) gives each board's verdict: carried, kept or refused, with node ids. Fix every refusal on the board or in the config, then run it again.
7. **Write.** Run the same command with `--write`: `--new-pages` for a board of a page the config does not have (in a YAML config it gets a file of its own, `config/pages/<name>.yaml`), `--page <name>` for one page, `--sidecar` when a TypeScript config computes `pages`. In a config split with `$ref`, each value is written into the partial that holds it, and the report's `file` and `pathInFile` name where; a fragment several pages include is written only when every board draws it the same, and a file outside the config's folder is refused, so change that one by hand. Edited copy behind a `$t:` key is written in the default language, and the report names the languages left to translate. Review the diff. Writing the same canvas back again changes nothing, so the loop can repeat.
8. **Verify.** The Verify pass in [critique.md](critique.md), as for any page change.

What belongs where:

- **Edit the canvas** for the page itself: layout on the spacing scale, copy, variants and sizes, order, adding or removing kit components, colours and type that match a token, and the rules a component carries in its `data-sovrium-*` attributes (a binding, a visibility rule, a data source, a form).
- **Edit the config** for anything new in kind: a table, a field, a form, an automation, an action, a component outside the kit, a value off the scale. The import refuses those, by name, rather than guessing. A TypeScript config is edited literal by literal; an edit to a computed value is refused with the file and line to change by hand.
- **Never** invent a `data-sovrium-*` stamp, write config from a screenshot or a picture, or draw a component outside the kit: the import refuses each, or silently leaves it out.

Colours, type and radii changed in the canvas's Theme menu come back through the token import, which is the `sovrium-design` skill. A client with no shell (the config MCP alone) cannot run the export or the import: say so and build config-first, or give the person the two commands.
