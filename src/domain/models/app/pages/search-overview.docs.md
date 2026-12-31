# Search Overview

> The four places a query runs in Sovrium (a bound component, the records endpoint, the ⌘K palette, and the static public-page index), and which one a given configuration reaches.

Use when the person asks: "add search to the app", "find a product anywhere in the catalogue", "search all our tables at once", "a search box for the public site".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: logs
    fields:
      - { id: 1, name: service, type: single-line-text }
      - { id: 2, name: body, type: long-text, fullTextSearch: true } # ranked word search past 100 rows
pages:
  - name: logs
    path: /logs
    components:
      - type: list
        dataSource: { table: logs, mode: search, limit: 50 } # the first rows shown; at most 100
        children: [{ type: text, content: $record.body }]
```

## Constraints

- No outside search service is involved: a query runs in the database or the visitor's browser.
- Narrow a small list already on the page: `dataSource.mode: search`, in the browser up to 100 rows, in the database past that (**Search as You Type**).
- Find a row anywhere in a large table: `GET /api/tables/<table>/records?q=walnut`, or a `search-input` publishing `param: q` to a grid (**Search Components**).
- Search every table and page at once: the ⌘K palette, on by default (**Command Palette**).
- Search the text of public pages: a `search-input` with `scope: page`, in the browser (**Search Components**).
- Search a large text field by word, ranked: `fullTextSearch` on a `long-text` field (**Full-Text Search**).

## Constraints on `?q=`

- `?q=` searches the whole table in SQL, so the total counts matching rows. With `fullTextSearch` fields it is a ranked word search; otherwise a substring match whatever the capitals and the accents: `elodie` finds « Élodie ».
- Searched: `single-line-text`, `long-text`, `rich-text`, `email`, `url`, `phone-number`, `single-select`, `status`, `code`, `barcode`.
- Not searched: `formula`, `lookup`, `rollup`, `count`, even when shown as text; a field the caller may not read, so a match never reveals a hidden value.
- A term with nowhere to match returns nothing, not the whole table.
- A bound component past 100 rows searches what `?q=` searches, ignoring `searchFields`. A list that grows past 100 rows moves to the database at its next page load.

## Prove it live

`curl '/api/tables/logs/records?q=timeout'` answers only rows whose text holds "timeout", and its total counts them.
