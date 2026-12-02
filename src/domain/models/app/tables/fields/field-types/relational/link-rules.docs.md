# Link Capacity and Choices

> Cap how many records may link to one record, and limit which records a link offers to the person writing it.

`maxPerTarget` caps how many records may link to one related record, such as registrations to an event. Give a number, or a number field of the related table:

```yaml
- id: 2
  name: event
  type: relationship
  relatedTable: events
  maxPerTarget:
    field: capacity
```

A write that would link one more record to a full one is refused with `409`.

:::details Capacity rules

- Every road is held to it: the API, forms, automations, batches and seeds.
- Allowed on `many-to-one` and `many-to-many`; refused on `one-to-one` and `one-to-many`, and when `field` names no number field of the related table. An empty limit value means no limit.
- Two writes racing for the last place leave exactly one.
- Raising the limit admits links at once. Lowering it below the count removes nothing; new links wait until the count drops.
- A trashed linking record frees its place. Restoring a `many-to-one` one into a full record is refused.
- The message names the field and the limit: `event: the linked record has no room left; at most 3 records may link to it`. A `{ field }` limit names the related field, never its value.

:::

## Which records a link offers

`selection` limits a link to a view's records, a filter's, or both. `$record.<field>` reads the record being written:

```yaml
- id: 3
  name: contact
  type: relationship
  relatedTable: contacts
  relationType: many-to-one
  selection:
    view: active_contacts
    filter: { field: company, operator: equals, value: $record.company }
```

A picker offers exactly what a write accepts (see `offeredFor` in **Filtering, Sorting and Pagination**).

:::details How a selection is judged

- Every write a person makes is held to it: create, update, batch, upsert, API import, form, version restore, record template, and AI tools. Automations, an agent's own actions, seeds and `sovrium import` are not.
- Only added links are judged; a record keeps a link whose target left the view. `$record.<field>` reads the record as the write leaves it.
- A refused write answers `400`, `<field>: the linked record is not one this field offers`.
- `$currentUser` compares her id with a `user`, `created-by` or `updated-by` field; with any other field it is refused at load.
- On a new record, a condition on a field still empty matches nothing.
- A duplicate drops a copied link the selection no longer offers.
- Choices follow the reader's read rules and the view's order. The page never carries the view or filter.

:::

:::details When a selection is refused at load

- On a `one-to-many` link, with neither `view` nor `filter`, naming a view or field the related table lacks, or reading a `$record` field the table lacks.
- When a role that may write the link may not read a compared or sorted field whole (hidden or masked), since the choices would reveal it. A field read only through a group does not count as readable.
- On a form that writes the link: a compared or sorted field some reader cannot read, `$record.<field>` (choices are drawn before answers), or `$currentUser` on a form nobody signs in to open.
- On a `many-to-many` link the other table also writes through its reciprocal field.

:::

A hosted form's link question offers only rows its option source and the selection both hold.
