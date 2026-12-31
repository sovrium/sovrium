# Rich Text Fields

> **Feature Area**: Tables - Field Types - Rich Text
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-TEXT-RICH-TEXT: Rich Text Fields

**As a** developer,
**I want to** define rich text fields for formatted content,
**so that** I can store HTML or Markdown content with formatting.

### Configuration

```yaml
tables:
  - id: 1
    name: articles
    fields:
      - id: 1
        name: body
        type: rich-text
        required: true
        maxLength: 50000
        toolbar: [bold, italic, link, heading, list, image, code-block, table]
        placeholder: 'Write your article...'
        fullTextSearch: true
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                               | Status |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-001        | Creates a PostgreSQL TEXT column for markdown/rich text storage                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-002        | Enforces the maximum length via a CHECK constraint                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-003        | Supports full-text search with a GIN index over `to_tsvector`                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-004        | Enables full-text search with `to_tsvector` and `to_tsquery`, including OR queries                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-005        | Enforces NOT NULL and UNIQUE constraints                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-006        | Supports a configurable toolbar array                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-007        | Supports placeholder text                                                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-008        | A link in a record's rich text opens without giving the opened page a handle on this one: it is served and drawn with `rel="noopener noreferrer nofollow"` whatever was stored, and a `target` is kept only as `_blank` | ✅     |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-009        | A record's rich text keeps its own formatting and none of the page's layout classes or ids, served and drawn, and what the rich-text editor writes is served back byte for byte                                         | ✅     |
| APP-TABLES-FIELD-TYPES-RICH-TEXT-REGRESSION | User can complete full rich text workflow                                                                                                                                                                               | ✅     |

### What a record's rich text keeps

A record's rich text is written by the app's users and drawn inside pages the operator designed, so it is cleaned with a profile of its own, separate from `customHTML`, which the operator writes and which keeps `class`, `id`, `target` and `rel`:

- every link is served with `rel="noopener noreferrer nofollow"`, the words the editor writes, and keeps `target` only as `_blank` (`-008`);
- no `class`, no `id`, no `style`, no `data-` attribute and no event attribute; the editor writes none of them for anything its toolbar offers, so nothing it writes is lost (`-009`). A code block's language class, which only pasted HTML carries, is dropped with the block kept;
- the same cleaning on every road the value leaves by (a read, a list, a view, the trash, an export, a webhook, an automation's record, the MCP tools) and every place it is drawn (a record field, a form, a list row's body);
- a value stored without it (seeded by an earlier version, written in SQL, kept from a column changed to rich text) is served cleaned and keeps its stored bytes until the field is next written. `sovrium seed` and `sovrium import --apply` store it cleaned (`CLI-COMMANDS-SEED-018`).

#### Unit contracts

- **Exports clean in chunks.** A CSV or JSON export reads and cleans its records in chunks, giving the server back between chunks; no single synchronous pass over a whole table.
- **Every record of a write event is cleaned.** The record and the previous record a write hands to automations and webhooks are both served cleaned.

### Implementation References
