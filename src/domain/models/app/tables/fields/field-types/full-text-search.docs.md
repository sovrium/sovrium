# Full-Text Search

> What `fullTextSearch` and the indexes the engine derives actually put in the database, how each dialect answers, and which of the product's searches reads an index.

The engine indexes the fields your views and data bindings filter and sort on; you declare none. `fullTextSearch: true` on a `long-text` field makes `?q=` search it by word, from an index, on SQLite and PostgreSQL alike.

```yaml
name: monitoring
tables:
  - name: logs
    fields:
      - { name: received_at, type: datetime } # indexed once a view sorts on it
      - { name: level, type: single-select, options: [debug, info, warn, error] }
      - { name: body, type: long-text, fullTextSearch: true } # searched by word
```

## The indexes the engine derives

For each way a view, a data source, a row rule or retention reads a table, the engine builds a B-tree named `sovrium_<table>_<fields>`, on SQLite and PostgreSQL alike.

:::details Which fields get no index

- A long or rich text, a JSON, array, multi-select, attachment or geolocation field, and a translatable one, get no derived index. Their queries still answer; they scan.
- An index makes writes slightly slower.

:::

## `fullTextSearch` on long text

Once declared, `GET /api/tables/logs/records?q=…`, and every search box that sends it, answers from the index:

- **Declared fields only.** `q` no longer reads the table's other text fields. Narrow those with `filter` instead.
- **Word prefixes.** Each query word matches a word that starts with it: `time` finds `timeout`, `imeou` finds nothing. A word is a run of letters and digits.
- **Every word, same field, any order.** Double quotes make a phrase: `"connection refused"` matches those words together, in order.
- **Most relevant first** when the request sends no `sort`; a `sort` replaces relevance.

Case never matters. Only the declared fields the caller may read are searched, and `total` counts the matches.

:::details Search surprises

- Punctuation splits words: `user_id=4821` holds `user`, `id` and `4821`. `"10.0.0.12"` finds that address however it is punctuated.
- A minus sign, a star, a colon, parentheses, `OR` or an unpaired quote are plain text. A query with no word matches nothing; no query makes the search fail.
- SQLite folds accents (`cafe` finds `café`); PostgreSQL does not. Search with the spelling the text uses.
- The two databases rank by different formulas: compare order, never scores.
- A table declaring no `fullTextSearch` field keeps a substring search over all its text fields.
- Adding the flag to a table with rows indexes them at the next start. Removing it brings the substring search back. A backup restored with `sovrium restore` searches the same way after its first start.
- On PostgreSQL the index is `idx_<table>_<field>_fulltext`. On SQLite the search reads the engine's existing FTS5 table.
- The ⌘K command palette keeps an index of its own, whatever these flags say.

:::

## `fullTextSearch` on rich text

On a `rich-text` field, the flag emits a PostgreSQL GIN index over `to_tsvector('english', <field>)`, named `idx_<table>_<field>_fulltext`. No search reads it: `q` still matches rich text as a substring. Use it for SQL you write yourself. SQLite gets nothing.

```yaml
name: my-app
tables:
  - name: articles
    fields:
      - name: body
        type: rich-text
        fullTextSearch: true # PostgreSQL index for your own SQL
        maxLength: 10000
```

## Related reading

- **Search Overview**: the four search mechanisms and which one a configuration reaches.
- **Search Components**: the components that put a search box on a page.
- **Field Types Overview**: the base properties every field shares.
- **Text Fields**: `rich-text`, `long-text` and the rest of the text family.
- **Indexes & Constraints**: the indexes the engine derives, and the unique rules a table declares.
