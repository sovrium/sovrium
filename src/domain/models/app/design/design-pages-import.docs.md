# Importing Designed Pages

> Bring a page reworked in Claude Design, Figma or Penpot back into the config: the command, what it reads, and how it matches each drawn node to the page.

Use when the person asks: "bring the designer's changes back into the app", "apply the Figma redesign of the dashboard", "import the page from Penpot", "update our pages from the Claude Design canvas".

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium design-system import dashboard.figma.json --pages --config app.yaml          # what would change; writes nothing
sovrium design-system import dashboard.figma.json --pages --config app.yaml --write  # write it, then review the diff in git
sovrium design-system import harbour-desk.penpot --pages --config app.yaml --page dashboard --write
sovrium design-system import design-system/ --pages --config app.yaml --from claude-design
```

## Constraints

- Export the pages first with `sovrium design-system app.yaml --format bundle --pages --output design-system`.
- It reads a Figma page document (`<page>.figma.json`, which the Sovrium Figma plugin reads and writes), a Penpot file (`.penpot`) or a Claude Design canvas folder (the one holding `canvas.json`).
- `--page <name>` imports one page and leaves the others alone.
- A drawing imported back with no edit changes nothing. So does the same drawing imported twice.
- A whole bundle folder holds all three tools' files: name one with `--from claude-design`, `--from figma` or `--from penpot`.
- A board drawing a page your config does not declare, or naming no page, is skipped and named; the other pages are imported. Use `--new-pages` to create it: **Claude Design Canvas Rules**.
- A canvas exported with `--seed` records its seed folder. Refused, writing nothing: that folder missing or no longer readable. A seed folder outside your project is read but never written.
- Refused: a URL. The import reads local files only and makes no network call.
- What each edit writes: **What a Page Import Writes**. How the file is written: **Writing an Imported Page**.

## Constraints on matching

- The import never traces pixels. It matches each drawn node to the page node it came from, reads the few properties a designer may change, and compares the result with your config as it is now.
- A node with a `key` matches that key, wherever it moved.
- Otherwise it matches by position, and only with the same component type. A button drawn where a card was removes the card and adds a button.
- A drawn node matching nothing is new. A page node missing from the drawing is removed, but only if the export drew it.
- A node the page repeats (a child of a container repeated per list entry) is one node, however many copies the drawing shows.
- Every board of a page (dark, phone, role) is that page. A seeded value, a branch the default board did not draw and the Prototype board are never read as edits.
- A board with no export stamp (one `--new-pages` created, say) matches by position only while it keeps the page's shape. Once a node is added, removed or swapped for another kind, the board is refused by name and nothing is written. Export the page again and redraw the edit on the new board.

## Prove it live

The first command prints each page's changes and writes nothing; after `--write`, `git diff app.yaml` shows only the edited page entries and `sovrium validate app.yaml` passes.
