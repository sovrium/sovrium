# Long Text Search — an indexed word search on a `long-text` field

> **Feature Area**: Tables — Field Types — Long Text — search
> **Schema**: `src/domain/models/app/tables/fields/field-types/text/long-text-field.ts` (`fullTextSearch`), `src/domain/models/app/pages/components/data-source.ts` (`mode: search`)
> **Decision**: [DEC-449](../../../decisions.md) (long-text word search)

---

## US-TABLES-FIELD-TYPES-LONG-TEXT-SEARCH: Search a long text field by word, from an index, on both databases

**As a** developer,
**I want to** mark a `long-text` field `fullTextSearch: true` so that `?q=` and a search list too large for one page find its rows by word, from an index the engine keeps on SQLite and PostgreSQL alike,
**so that** a table holding hundreds of thousands of log lines, notes or messages stays searchable in milliseconds instead of being scanned row by row on every keystroke.

### Configuration

```yaml
name: monitoring
tables:
  - id: 1
    name: logs
    fields:
      - { id: 1, name: received_at, type: datetime }
      - { id: 2, name: level, type: single-select, options: [debug, info, warn, error] }
      - { id: 3, name: service, type: single-line-text }
      - { id: 4, name: body, type: long-text, fullTextSearch: true }
pages:
  - name: Logs
    path: /logs
    components:
      - type: list
        dataSource:
          table: logs
          mode: search
          limit: 50
        children:
          - { type: text, content: '$record.body' }
```

### Behaviour

- **The declaration.** `fullTextSearch: true` on a `long-text` field. On a table that declares one or more such fields, `?q=` searches **those fields only**, by word. A table that declares none keeps the substring search over all its text-shaped fields.
- **A word** is a run of letters and digits; every other character separates words. `user_id=4821` is the words `user`, `id`, `4821`.
- **The query.** Bare words must all appear in the same field, in any order, and each matches a word that **starts with** it (`time` finds `timeout`; `imeou` finds nothing). Text in double quotes is a phrase: its words must appear in that order, next to each other, matched whole. Case never matters. No other character is an operator: `-`, `*`, `OR`, `:`, parentheses and an unpaired quote are ordinary text, and a query with no word in it matches nothing.
- **Order.** Without `sort`, matches come most relevant first — the field where the query's words occur most often — then newest record first. A `sort` replaces relevance.
- **Unchanged.** Field-level read permissions decide which declared fields a caller searches; `filter`, row-level rules, pagination and the response shape are those of any list.
- **A search box.** A `mode: search` binding over more rows than one records page sends the visitor's query to the database (the engine chooses, DEC-1624): the page ships only the first `limit` rows, and each query shows what `?q=` answers for that term, within the binding's own `filter`.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                      | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-001        | Among 10,000 log lines, `?q=` finds the lines whose searchable long text field contains the word, and `total` counts them, on SQLite and PostgreSQL                            | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-002        | A searched word matches the start of a word in the field and never the middle of one                                                                                           | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-003        | Several words must all appear in the same field, in any order                                                                                                                  | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-004        | Words in double quotes must appear next to each other in that order, which finds an address or an identifier written with punctuation                                          | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-005        | The search ignores case on both databases                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-006        | Without a sort, the line where the words occur most comes first; with a sort, the sort decides the order                                                                       | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-007        | A table with no searchable field keeps matching `?q=` anywhere inside its text fields                                                                                          | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-008        | On a table with a searchable field, `?q=` searches that field only and no longer the table's other text fields                                                                 | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-009        | A role that may not read the searchable field finds nothing by its content                                                                                                     | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-010        | Quotes, stars, minus signs, colons and parentheses in the query are plain text: the search answers 200, never an error                                                         | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-011        | Marking an existing field searchable on a table that already holds rows makes those rows findable by word after the restart, and unmarking it brings back the substring search | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-012        | A SQLite install restored from a backup starts on the next version of its configuration and still finds its old and new lines by word                                          | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-SEARCH-REGRESSION | A developer can search a long text field by word, phrase and prefix, ranked, on both databases                                                                                 | ✅     |

### E2E Spec Files

- `specs/tables/field-types/long-text-search.spec.ts` — 001 to 012 and the regression; each criterion runs on SQLite and PostgreSQL in one test.
- `specs/pages/search/index/search-engine-selection.spec.ts` — the search box half, `APP-SEARCH-ENGINE-006`, carried by the search story `US-PAGES-SEARCH-001` (`docs/user-stories/as-developer/pages/search/index.md`).

### Known differences between the two databases

- **Accents.** SQLite's index folds accents (`cafe` finds `café`); PostgreSQL matches them exactly. Search with the spelling the text uses.
- **Relevance scores** are computed differently (BM25 on SQLite, `ts_rank` on PostgreSQL); the ORDER the criteria pin — more occurrences first, ties newest first — holds on both.

### Inspiration

- Datadog log search: free text matches words, a quoted string is a phrase ([search syntax](https://docs.datadoghq.com/logs/explorer/search_syntax/)).
- Hosted log viewers: one search box, level and service filters, time range, "load more".
- SQLite [FTS5](https://www.sqlite.org/fts5.html) column filters and `bm25()`; PostgreSQL `to_tsvector`/`to_tsquery` with the `simple` configuration and GIN expression indexes.

### Implementation References

- Decision: [DEC-449](../../../decisions.md)
- Manual: `src/domain/models/app/tables/fields/field-types/full-text-search.docs.md`, `src/domain/models/app/pages/search-overview.docs.md`, `src/presentation/api/tables/records-filtering-sorting.docs.md`
