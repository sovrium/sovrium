# Relationship Fields — How Many Records May Link to One Related Record

> **Feature Area**: Tables - Field Types - Relationship
> **Schema**: `src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts`
> **E2E Spec**: `specs/tables/field-types/advanced/relationship-capacity.spec.ts`
> **Parent story**: [Relationship Fields](./relationship.md)

---

## US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP-CAPACITY: A capacity on the records that link to one record

**As a** developer running a meetup's registrations,
**I want to** say how many registrations may point at one event, as a number or as the event's own capacity,
**so that** an event never takes more registrations than it has places, even when two people register at the same moment.

### Configuration

```yaml
tables:
  - id: 1
    name: events
    fields:
      - id: 1
        name: title
        type: single-line-text
      - id: 2
        name: capacity
        type: integer
  - id: 2
    name: registrations
    fields:
      - id: 1
        name: attendee
        type: single-line-text
      - id: 2
        name: event
        type: relationship
        relatedTable: events
        maxPerTarget:
          field: capacity # or a number, the same limit for every event
```

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                                                                                                                                       | Status |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-048                 | A registration that would pass a fixed limit of three is refused with 409 and a message naming the field; the event keeps its three registrations, and another event with room still takes one                  | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-049                 | Two registrations sent at the same moment for an event's last place leave exactly one accepted and one refused, and the event holds exactly its limit                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-050                 | A limit read from the event's own capacity admits a third registration once the capacity is raised from two to three, and lowering it to one keeps all three registrations while refusing a new one             | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-051                 | Moving a registration to a full event is refused and leaves it where it was, and a batch that would pass an event's limit is refused whole                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-052                 | An app is refused at start when its limit names a field the related table does not have, names a field that holds no number, or is declared on a one-to-many relationship                                       | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-053                 | The refusal names the field and a fixed limit ("event: … at most 2 records may link to it"), and a limit read from the event names the event's capacity field and carries no number                             | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-CAPACITY-REGRESSION | An organiser fills an event to its capacity, sees the next registration and a move into it refused, sees two simultaneous registrations for the last place leave one, and raises the capacity to admit one more | ✅     |

### Behaviour

**Incoming, not outgoing.** `maxLinked` caps how many records one value of a
field may hold. `maxPerTarget` caps the other side: how many records of this
table may link to the same record of the related table. It is declared on the
field of the table that links (the registration's `event`), and a
many-to-many field counts each linked record on its own.

**Every write that sets a link is checked.** A create, an update that points a
record at another related record, a batch, an upsert, a form, an automation or
a seed: each counts the related record's links before writing. Two writes for
the last place are serialised, so exactly one wins. A refused write writes
nothing, and a batch is refused whole.

**The refusal says why.** The 409 names the field, then the limit: a fixed
limit by its number (`event: the linked record has no room left; at most 3
records may link to it`), a limit read from the related record by the field
that holds it (`… its capacity field sets how many records may link to it`),
without the value, which is the related record's data. It never says how many
records already link, since those were written by others.

**The limit can move.** Read from a field of the related record, the limit is
the value that record holds when a link is written. Raising it admits new
links at once; lowering it below the current count removes nothing and
refuses new links until the count is under it. An empty value means no limit
for that record. A record in the trash frees its place.

**Out of scope.** Waiting lists.

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts`
- **E2E Spec**: `specs/tables/field-types/advanced/relationship-capacity.spec.ts`
- **Sibling criteria**: `specs/tables/field-types/advanced/relationship.spec.ts`
