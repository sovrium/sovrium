# Relationship Fields

> **Feature Area**: Tables - Field Types - Relationship
> **Schema**: `src/domain/models/app/tables/`

---

> **Simple Foreign Keys**: For simple parent-child references (e.g., `project_id` linking tasks to projects), use `type: 'relationship'` with the default `relationType: 'many-to-one'`. Only `relatedTable` and optionally `onDelete` are needed — no additional configuration required.

## US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP: Relationship Fields

**As a** developer,
**I want to** define relationship fields to link records between tables,
**so that** I can model relational data structures.

### Configuration

```yaml
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: customer
        type: relationship
        relatedTable: customers
        relationType: many-to-one
      - id: 2
        name: items
        type: relationship
        relatedTable: order_items
        relationType: one-to-many
```

### Acceptance Criteria

| Spec ID                                                         | Criterion                                                                                                                                                                                                                                                             | Status |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-001                         | Creates an INTEGER column for a many-to-one relationship (the FOREIGN KEY constraint itself is not asserted)                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-002                         | Rejects an invalid foreign key reference                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-003                         | CASCADE-deletes child records when the parent is deleted                                                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-004                         | Sets the foreign key to NULL on delete when `onDelete: set-null`                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-005                         | RESTRICTs deletion when child records exist                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION                  | User can complete full relationship workflow                                                                                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-006                         | should support one-to-one relationship with UNIQUE constraint                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-007                         | should support many-to-many via auto-generated junction table                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-008                         | should support self-referencing relationships                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-009                         | The foreign key of a many-to-one relationship is indexed, and a view filtering on it is served by that index alone                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-010                         | should support CASCADE updates when onUpdate=cascade                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-011                         | should create reciprocal link field in related table                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-012                         | should enforce single link when allowMultiple is false                                                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-014                         | should reject relationship when relatedTable does not exist                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-015                         | should allow NULL for root-level self-referencing records                                                                                                                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-016                         | should support tree traversal queries with self-referencing                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-017                         | should handle circular reference prevention in self-referencing                                                                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-018                         | should support ancestor queries in self-referencing                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-019                         | should return appropriate error on FK constraint violation                                                                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-020                         | should use displayField for UI representation                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-022                         | should support multiple display fields                                                                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-023                         | should return display value in API response                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-024                         | Refuses a `foreignKey` that is not a valid database identifier                                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-025                         | Refuses a `foreignKey` carrying SQL metacharacters before it reaches DDL                                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-026                         | Refuses a `reciprocalField` that is not a valid database identifier                                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-027                         | Still honours a well-formed `foreignKey` override end to end (inverse control)                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-FK-IDENTIFIER-REGRESSION    | A foreign-key override is validated before it reaches DDL                                                                                                                                                                                                             | [ ]    |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-028                         | Keeps showing the stored key to a reader who may not read the `displayField` column of the related table                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-LABEL-PERMISSION-REGRESSION | A relationship label follows the reader's field permissions                                                                                                                                                                                                           | [ ]    |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-029                         | A signed-out reader gets a relationship label only from a related table readable by everyone                                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-GUEST-LABEL-REGRESSION      | A signed-out reader sees labels only from tables open to everyone                                                                                                                                                                                                     | [ ]    |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-030                         | A relationship value is the related record's id as a string in the create and update responses, whichever spelling was sent, on both engines                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-031                         | A filter on a relationship finds the same records whether the id is sent as a number or as a string (`equals`, `in`, and the `field:value` shorthand), on both engines                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-2                | A sales team links contacts to companies and finds them again, one id spelling throughout, on either engine                                                                                                                                                           | [ ]    |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-032                         | A table linked to itself many-to-many boots and keeps the links written to it, on both engines                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-3                | A mentoring programme links people to their mentors in the same table, on either engine                                                                                                                                                                               | [ ]    |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-033                         | An update naming many-to-many links adds them to the links a record already has; leaving the field out keeps them; only an empty list or `null` removes links, so a record is refiled by clearing the field and sending the links to keep. This holds on both engines | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-4                | A project lead files a project under more labels, then refiles it under one, on either engine                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-034                         | An update that would make a record its own ancestor (or its own parent) through a relationship to its own table is refused naming the field and leaves the record unchanged, while a legitimate move still goes through, on both engines                              | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-035                         | A batch update that would make a record its own ancestor is refused whole and leaves every record unchanged, on both engines                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-5                | A librarian reorganises nested folders and can never close a loop                                                                                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-036                         | A loop of links between two tables that set no `required` validates, boots and stores the loop, on both engines (a link with no `required` counts as optional in the table-order check, as its nullable column does)                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-037                         | A loop of links between two tables where every link is `required: true` is refused, because no row could be created first                                                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-REGRESSION-6                | An editorial desk cites some sources and features others, each list kept apart, on either engine                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-038                         | Two many-to-many fields on one table that point at the same table keep separate links: a link written through one never reads back through the other, on the record or through a lookup, on both engines                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-039                         | A reader who may read only one of two many-to-many fields that point at the same table reads only that field’s links, on a single read and on the list, on both engines                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-040                         | Two many-to-many fields that link a table to itself (mentors, mentees) keep separate links, on both engines                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-041                         | The related table’s own many-to-many field shows the links of the field it is the reciprocal of, and not those of another field pointing at the same table, on both engines                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-042                         | A database where two many-to-many fields share one link table starts with every link kept under both fields, keeps them separate from then on, and names the table and fields to review, on both engines                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-043                         | Adding a second many-to-many field to the same table keeps the first field’s links under the first field alone, and starts the new field empty, on both engines                                                                                                       | ✅     |

> **A label is read from the related table, so it obeys that table's field
> permissions** (`-028`). `displayField` shows a column of the RELATED table in
> place of the stored key, on every read surface. A column an admin reserves
> with `permissions.fields: [{ field: email, read: [admin] }]` is refused on
> `authors` and one hop away too, as the label of `posts.author`. A reader who
> may not read that column sees the key, exactly as if no `displayField` were
> declared; the wire half is `API-TABLES-RECORDS-LIST-055`.
>
> **A signed-out reader meets the same rule on the related table** (`-029`). A
> visitor with no account reads a table declaring `read: 'all'`; a relationship
> column there carries its label only when the RELATED table is also
> `read: 'all'`. Linked to any other table, the visitor receives the stored key
> alone. A signed-in reader of that table gets the label, which is the control
> the spec keeps. A page grid bound to a public view follows the same rule
> (`APP-PAGES-DATATABLE-VIEWBIND-005`).

### A relationship value is a record id, spelled as one (`-030`, `-031`)

A record's own id reads as a string on every records surface, and so does a relationship, which
stores the related record's id: `company: "1"`, `tags: ["1", "2"]` (`-030`, and
`API-TABLES-RECORDS-GET-031` for the read surfaces). The `_display` labels beside it follow; a key
whose row is gone falls back to the id as a string there.

On input both spellings are accepted. A write sending `company: 1` or `company: "1"` stores the same
link, and a filter finds the same records with either spelling through `equals`, `in` and the
`field:value` shorthand (`-031`), on both engines.

### A table linked to itself many-to-many (`-032`)

A link table names its two key columns after the two tables it joins (`order_id`, `client_id`). When
both ends are the same table the two names would be the same, so the link table names them apart: a
`people` table whose `mentors` field links to `people` many-to-many boots, and the links written
through the records API read back.

> **A many-to-many update adds links** (`-033`, DEC-247 point 7): `["2"]` sent to a record linked to
> `["1", "3"]` leaves three links, and only an empty list or `null` removes links, every link the
> writer may read (`clearedManyToManySpecs`,
> `src/application/use-cases/tables/record-link-enrichment.ts`). Removing one link is two updates:
> clear, then send the links to keep.

### Two many-to-many fields that point at the same table (`-038` to `-043`)

An article cites its sources and features some of them: two many-to-many fields on `articles`, both
linking to `sources`.

**The contract.** Each many-to-many field keeps its own links (`-038`), so a
reader allowed only one of the two fields reads only that field's links
(`-039`). A table linked to itself by two fields is the same case (`-040`).
The related table's own field shows the links of the field it is the reciprocal
of — the one named by `reciprocalField` — and not those of another field
pointing at the same table (`-041`).

**How the links are stored** (DEC-960). A field that is the only many-to-many
from its table to the related table keeps the link table it always had,
`<table>_<related>` (`articles_sources`), with nothing to migrate. When two or more many-to-many fields of one table
point at the same table, each stores its links in a table named after the
field too, `<table>_<related>_<field>` (`articles_sources_source`,
`articles_sources_featured`). A name, rather than a column saying which field
`articles_sources_featured`). Every reader reaches a field's links by naming its table. The config check
PostgreSQL would cut at 63 characters into the name of another link table.

**Adding a second field** (`-043`). The links already stored belong to the one
field that existed, so they move to that field's own table, and the new field
starts empty. Nothing needs reviewing.

**A database where two fields already share one link table** (`-042`). The
links stored there cannot be told apart after the fact: nothing recorded which
field wrote them. Picking one field would silently move links away from a field
that had them, so the start keeps every stored link under **every** field that
shared the table, then keeps the fields separate from then on, and prints a warning naming the link
table, the fields and the number of links, so a person reviews each field and removes the links that
do not belong to it. No link is lost.

**After an upgrade, on a config that did not change** (`-044`, in the
sub-story [Link tables across upgrades and renames](./relationship-link-table-upgrade.md)).
The same split runs on the first start of an upgraded version even when the
config is unchanged, once, and a field alone with its related table keeps its
table and its fast start.
The same sub-story holds link tables named past the 63 characters PostgreSQL
keeps (`-045`) and the rename of one of the two fields under its id, alone or
with its sibling removed (`-046`, `-047`).

### How many records may link to one record (`-048` to `-052`)

A cap on the records that link to one related record, such as an event's
capacity, is `maxPerTarget`. Its criteria are in the sub-story
[How many records may link to one related record](./relationship-capacity.md).

### Implementation References
