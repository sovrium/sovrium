# Form Choices from a Table

> Offer a form question's choices from a table's rows with `optionsSource`, so a row added there is offered on the next load.

Use when the person asks: "the track list should come from our programmes table", "only offer active programmes", "let people pick a project from the list", "sort the choices by name".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: programmes
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: code, type: single-line-text }
      - { id: 3, name: active, type: checkbox }
    permissions: { fields: [{ field: name, read: all }, { field: code, read: all }] } # everyone who opens the form sees them
forms:
  - id: 1
    name: apply
    title: Apply
    submitTo: { storeSubmission: true }
    fields:
      - kind: standalone
        name: track
        inputType: select
        label: Preferred track
        optionsSource:
          table: programmes
          displayField: name
          valueField: code # default: id
          filter: [{ field: active, operator: eq, value: true }]
          sort: [{ field: name, direction: asc }]
```

## Constraints

- It replaces `options` on a standalone `select`, `multi-select` or `radio`, and the related rows on a `relationship` field.
- A link to several is a choice of several: a `many-to-many` field takes every record chosen, or none; `allowMultiple: false` keeps one choice. Past the field's `maxLinked`, the form refuses.
- An answer changed through its edit link replaces the whole set: a record left out is no longer linked.
- The form reads the rows itself, so a public form needs no read permission on the table. Do not grant one: it would open every column through the records API.
- Anyone who opens the form sees the `displayField` and `valueField` of the rows its `filter` keeps.
- `limit` defaults to 100, at most 1000.
- Refused: a column the table restricts in `permissions.fields`, or a sensitive one (`email`, `phone-number`, `long-text`, `rich-text`, an attachment, `user`, `created-by`, `updated-by`, `deleted-by`), or a lookup, rollup or formula reading one.
- Refused, on a table without `permissions.fields`: a column the built-in rules hide from a `member` or `viewer`, unless `access.require` admits neither role.
- Refused: a `filter` naming `$currentUser` on a form without `access.require`; an unknown table or column; `optionsSource` on an input with no choices.
- The table's row-level read rule still applies per visitor; a rule naming `$currentUser` shows a signed-out visitor no row.
- A submitted value outside the rows offered is answered as a row that does not exist, and nothing is stored.

## Prove it live

Add an active programme, reload `/forms/apply`: it is offered, sorted by name.
