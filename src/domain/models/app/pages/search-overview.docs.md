# Search Overview

> The four places a query runs in Sovrium (a bound component, the records endpoint, the ⌘K palette, and the static public-page index), and which one a given configuration reaches.

A query runs in one of four places, inside your database or the visitor's browser. No outside search service is involved.

| Mechanism         | Declared by                                | Searches                                      |
| ----------------- | ------------------------------------------ | --------------------------------------------- |
| Bound component   | `dataSource.mode: search`                  | One table, in the browser or the database     |
| Records endpoint  | `?q=` on `GET /api/tables/<table>/records` | One table, in the database                    |
| Command palette   | ⌘K, on by default                          | Every table you may read, and your pages      |
| Public-page index | `search-input` with `scope: page`          | The text of your public pages, in the browser |

## Searching a bound component

`mode: search` narrows a component's records as the visitor types, in the browser up to 100 rows, in the database past that.

```yaml
name: monitoring
tables:
  - name: logs
    fields:
      - { name: service, type: single-line-text }
      - { name: body, type: long-text, fullTextSearch: true }
pages:
  - name: Logs
    path: /logs
    components:
      - type: list
        dataSource:
          table: logs
          mode: search
          limit: 50 # the first rows shown; at most 100
        children:
          - { type: text, content: '$record.body' }
```

## `?q=` on the records endpoint

`?q=<term>` searches the whole table in SQL, so the total counts matching rows. On a table with `fullTextSearch` fields it is a ranked word search (see **Full-Text Search**); otherwise a case-insensitive substring match.

```http
GET /api/tables/products/records?q=walnut
```

A `search-input` publishing `param: q` sends it from every grid on its channel.

:::details What `?q=` does not search

- Only text fields: `single-line-text`, `long-text`, `rich-text`, `email`, `url`, `phone-number`, `single-select`, `status`, `code`, `barcode`.
- Not `formula`, `lookup`, `rollup` or `count`, even when they show as text.
- Not a field the caller may not read, so a match never reveals a hidden value.
- A term with nowhere to match returns nothing, not the whole table.
- A bound component past 100 rows searches what `?q=` searches, ignoring `searchFields`. A list that grows past 100 rows moves to the database at its next page load.

:::

## The command palette

⌘K (Ctrl+K) opens a palette on every page: matching pages first, then records from every table the caller may read, her favourites first. **Command Palette** covers placing your own.

```http
GET /api/command-search?q=acme
```

:::details What the palette returns, to whom

- Records come from `single-line-text`, `long-text`, `rich-text`, `email` and `url` fields. Up to ten pages, ten articles and twenty-five records answer.
- A query under two characters returns an empty list, not an error.
- With `auth` and no session, it returns pages anyone may open, and no records. Without `auth`, records come from tables whose `read` is open to everyone.
- A signed-in reader gets only the tables, fields and rows her records list would show. A page behind `access` answers only to readers who may open it. Pages with a `:param` are skipped.
- Answers carry `Cache-Control: private, max-age=10`.

:::

## Public pages

A `search-input` with `scope: page` searches the text of your pages, in the browser. **Search Components** has the details.

```yaml
- type: search-input
  scope: page
  index: session # ask the server, so signed-in readers find the pages they may open
```

## Choosing an approach

| Need                                          | Reach for                                              |
| --------------------------------------------- | ------------------------------------------------------ |
| Narrow a small bound list already on the page | `dataSource.mode: search`                              |
| Find a row anywhere in a large table          | `?q=`, or a `search-input` publishing `q` to a `table` |
| Search every table at once                    | the ⌘K palette                                         |
| Search the content of your public pages       | `search-input` with `scope: page`                      |
| Search a large text field by word, ranked     | `fullTextSearch` on a `long-text` field                |

## Related reading

- **Search Components**: `search-input` and its two roles, the `list` display.
- **Command Palette**: the ⌘K overlay, switching it off, and placing your own.
- **Full-Text Search**: what `fullTextSearch` and the derived indexes emit, per dialect, and the word-search grammar.
- **Data Binding**: every `dataSource` property, including the search ones.
- **Records: Filtering & Sorting**: the `?q=`, `filter` and `sort` query parameters.
