# The Search Box

> The `search-input` component: a search box that narrows the data components on its channel, or lists matching pages or records below it.

Use when the person asks: "add a search box above the contacts list", "let visitors search the guides and questions", "search the site's pages", "only search after two letters".

## Operation

No operation ships for this yet: edit the config below.

## Config

`publishes` narrows every data component on its channel to the records a full-text search matches. `scope: page` searches your pages; `scope: records` searches the records of the tables it names. Reference: shadcn/ui Input Group, Popover.

```yaml
tables:
  - name: contacts
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: guides
    fields: [{ id: 1, name: title, type: single-line-text }]
pages:
  - name: contacts
    path: /contacts
    components:
      - type: search-input
        publishes: { bindTo: contacts, param: q }
        minQueryLength: 2 # sends nothing shorter
      - { type: table, dataSource: { table: contacts } }
  - name: help
    path: /help
    components:
      - { type: search-input, scope: records, tables: [guides] }
```

<!-- sovrium:options type:search-input -->

## Constraints

- The box searches 250 ms after the last keystroke; a pasted term or Enter searches at once. Clearing it removes the search.
- Indexing and weights are configured on the tables, not here.
- `scope: records` lists what it finds below the box, grouped by table in the order of `tables`, each group headed by the table's plural label, with its first five records and the total.
- A table the reader may not read never appears. A record links to its page when the app has one for its table.
- Refused at load: no `scope` and no `publishes`, or both. Choose one.
- Refused at load, naming it: `scope: records` without `tables`, a name the app declares no table for, or a table held in an outside database.
- `scope: records` lists at most 10 tables.
- Refused at load: `scope: subscribers`. Use `publishes`.
- A key that belongs to the other role is ignored, with no error.

## Prove it live

Type "ri" in the box on `/contacts`: after a quarter of a second the table shows only the contacts matching it. Clear the box: every contact is back.
