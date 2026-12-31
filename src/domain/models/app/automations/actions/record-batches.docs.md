# Record Actions: Batches

> Create, update, upsert or delete many records in one workflow step, from a list of items, with a choice to stop or carry on at a failing item.

Use when the person asks: "import the leads we just parsed", "update every row from the spreadsheet", "add or update contacts by email", "delete the drafts older than a month, at most 100".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: contacts
    fields:
      [
        { id: 1, name: email, type: email, unique: true },
        { id: 2, name: name, type: single-line-text },
      ]
automations:
  - name: import-contacts
    trigger: { type: webhook, method: POST, auth: { type: hmac, secret: $env.IMPORT_SECRET } }
    actions:
      - name: importRows
        type: record
        operator: batchUpsert # or batchCreate, batchUpdate
        props:
          table: contacts
          items: '{{trigger.data.body.contacts}}'
          matchField: email # decides update or insert
          continueOnItemError: true
env: [{ key: IMPORT_SECRET }]
```

## Constraints

- `batchCreate` (`table`, `items`) inserts many records from an array; `batchUpdate` (`table`, `items`) updates many; `batchUpsert` (`table`, `items`, `matchField`) upserts many, matched on a field.
- `batchDelete` (`table`, `filter`, optional `limit`) deletes the records matching the filter, up to a cap.
- `items` is usually one template. Each batch stops at the first failing item unless `continueOnItemError: true`.
- Refused at validation: `batchUpsert` without `matchField`, the field that decides update or insert.
- `batchDelete` past its `limit` fails the run and deletes nothing.
- `matches` is refused in a `batchDelete` filter.
- A `batchDelete`, or a `batchUpdate` item, whose filter leaves out nothing (`notIn` with an empty list) fails and touches no record: see **Record Actions**.

## Prove it live

Post `{ "contacts": [{ "email": "ana@riverside.example", "name": "Ana" }] }` twice: the contacts table holds one Ana, created by the first post and updated by the second.
