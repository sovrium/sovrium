# Full-Text Search

> What `fullTextSearch` and the indexes the engine derives actually put in the database, how each dialect answers, and which of the product's searches reads an index.

Use when the person asks: "search the notes by word", "the search is slow on a big table", "find every log that mentions timeout", "search the comments".

## Operation

No operation ships for this yet: edit the config below.

## Config

`fullTextSearch: true` on a `long-text` field makes `?q=` search it by word, from an index, on SQLite and PostgreSQL alike. The engine indexes the fields views and data bindings filter and sort on; the config declares no index.

```yaml
tables:
  - name: logs
    fields:
      - { id: 1, name: received_at, type: datetime } # indexed once a view sorts on it
      - { id: 2, name: level, type: single-select, options: [debug, info, warn, error] }
      - { id: 3, name: body, type: long-text, fullTextSearch: true } # searched by word
```

## Constraints

- `q` reads the declared fields only, and only those the caller may read; narrow other text fields with `filter`. `total` counts the matches. Case never matters.
- Each query word matches a word starting with it: `time` finds `timeout`, `imeou` finds nothing. A word is a run of letters and digits; every word must be in the same field, in any order.
- Double quotes make a phrase: `"connection refused"` matches those words together, in order.
- Most relevant first when the request sends no `sort`; a `sort` replaces relevance. The two databases rank by different formulas: compare order, never scores.
- Punctuation splits words: `user_id=4821` holds `user`, `id` and `4821`. `"10.0.0.12"` finds that address however it is punctuated.
- A minus sign, a star, a colon, parentheses, `OR` or an unpaired quote are plain text. A query with no word matches nothing; no query makes the search fail.
- SQLite folds accents (`cafe` finds `café`); PostgreSQL does not. Search with the spelling the text uses.
- A table declaring no `fullTextSearch` field keeps a substring search over all its text fields. Removing the flag brings it back.
- Adding the flag to a table with rows indexes them at the next start. A backup restored with `sovrium restore` searches the same way after its first start.
- On PostgreSQL the index is `idx_<table>_<field>_fulltext`; on SQLite the search reads the engine's FTS5 table.

## Constraints on other indexes

- On a `rich-text` field the flag emits only a PostgreSQL GIN index over `to_tsvector('english', <field>)`, for SQL written by hand: `q` still matches rich text as a substring, and SQLite gets nothing.
- Each way a view, a data source, a row rule or retention reads a table gets a B-tree named `sovrium_<table>_<fields>`. An index makes writes slightly slower.
- No derived index for a long or rich text, a JSON, array, multi-select, attachment, geolocation or translatable field: their queries scan.
- The ⌘K command palette keeps an index of its own, whatever these flags say.
- Other searches: **Search Overview**. Unique rules: **Indexes & Constraints**.

## Prove it live

`GET /api/tables/logs/records?q=time` answers the logs whose `body` holds `timeout`, most relevant first.
