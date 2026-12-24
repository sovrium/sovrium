# Link Capacity and Choices

> Cap how many records may link to one record, and limit which records a link offers to the person writing it.

Use when the person asks: "no more than 20 registrations per event", "stop bookings once the session is full", "only offer contacts of the same company", "only show active clients in the picker".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: events
    fields: [{ id: 1, name: capacity, type: integer }]
  - name: contacts
    fields: [{ id: 1, name: company, type: single-line-text }]
  - name: registrations
    fields:
      - { id: 1, name: company, type: single-line-text }
      - {
          id: 2,
          name: event,
          type: relationship,
          relatedTable: events,
          relationType: many-to-one,
          maxPerTarget: { field: capacity },
        } # or a number
      - id: 3
        name: contact
        type: relationship
        relatedTable: contacts
        relationType: many-to-one
        selection: { filter: { field: company, operator: equals, value: $record.company } } # or view: <a view of contacts>
```

## Constraints on capacity (`maxPerTarget`)

- Refused with `409`: a write that would link one more record to a full one. The message names the field and limit: `event: the linked record has no room left; at most 3 records may link to it`. A `{ field }` limit names the related field, never its value.
- Every road is held to it: the API, forms, automations, batches and seeds. Two writes racing for the last place leave exactly one.
- Allowed on `many-to-one` and `many-to-many`. Refused on `one-to-one` and `one-to-many`, and when `field` names no number field of the related table. An empty limit value means no limit.
- Raising the limit admits links at once. Lowering it below the count removes nothing; new links wait until the count drops.
- A trashed linking record frees its place. Restoring a `many-to-one` one into a full record is refused.

## Constraints on choices (`selection`)

- `selection` takes a `view`, a `filter`, or both; `$record.<field>` reads the record as the write leaves it. A picker offers exactly what a write accepts (`offeredFor` in **Filtering, Sorting and Pagination**).
- Held to it: create, update, batch, upsert, API import, form, version restore, record template and AI tools. Not held: automations, an agent's own actions, seeds and `sovrium import`.
- Only added links are judged; a record keeps a link whose target left the view.
- Refused with `400`: `<field>: the linked record is not one this field offers`.
- `$currentUser` compares her id with a `user`, `created-by` or `updated-by` field; with any other field it is refused at load.
- On a new record, a condition on a field still empty matches nothing. A duplicate drops a copied link the selection no longer offers.
- Choices follow the reader's read rules and the view's order. The page never carries the view or filter.
- Refused at load: on a `one-to-many` link; with neither `view` nor `filter`; naming a view or field the related table lacks; reading a `$record` field the table lacks; on a `many-to-many` link the other table also writes through its reciprocal field.
- Refused at load: a role that may write the link but may not read a compared or sorted field whole (hidden or masked). A field read only through a group does not count as readable.
- Refused at load, on a form writing the link: a compared or sorted field some reader cannot read, `$record.<field>`, or `$currentUser` on a form nobody signs in to open.
- A hosted form's link question offers only rows its option source and the selection both hold.

## Prove it live

With `capacity: 3`, the fourth registration to the event answers `409` naming `event`.
