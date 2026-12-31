# Command Palette

> The ⌘K overlay Sovrium appends to every page: what it searches and returns to whom, and the `palette` property that switches it off.

Use when the person asks: "how do I find a client quickly?", "turn off the Ctrl+K search", "why doesn't the search show this page?", "rename the palette's key hints".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
palette: { enabled: false } # no palette, and the keystroke stays free for the app's own overlay
```

<!-- sovrium:options PaletteSchema -->

## Constraints

- Every page gets the palette on ⌘K / Ctrl+K with no configuration: matching pages first, then records from every table the caller may read, her favourites first. It answers `GET /api/command-search?q=acme`.
- The footer shows its keys (↑ ↓ to move, ↵ to open, Esc to close) in the page language. Rename them with `sovrium.commandPalette.hintNavigate`, `hintOpen` and `hintClose`.
- Its pages and « create a record » dialogs follow the reader's access: only pages her session may open, only text fields her role may read.
- Not listed: a page behind `access` she cannot open; a table or field she may not read; a page behind a shared password, before or after it is typed; a page whose address is a pattern (`/files/*`, `/stories/:slug`).
- A `command` component on a page replaces the palette there (**Your Own Command Box**).

## Constraints on results

- Records come from `single-line-text`, `long-text`, `rich-text`, `email` and `url` fields. Up to ten pages, ten articles and twenty-five records answer.
- A query under two characters returns an empty list, not an error. Over 200 characters answers `400` naming the limit.
- With `auth` and no session: pages anyone may open, and no records. Without `auth`: records from tables whose `read` is open to everyone.
- A signed-in reader gets only the tables, fields and rows her records list would show. A page behind `access` answers only to readers who may open it; a page whose path has a `:param` is never listed.
- Answers carry `Cache-Control: private, max-age=10`.
- On PostgreSQL the palette's index is built after the server starts answering; until then searches take the unindexed path, complete but slower. Servers starting together build it once; `sovrium migrate` repairs an index a stopped build left unusable.

## Prove it live

Press Ctrl+K on any page and type "acme": matching pages, then matching records, are listed.
