# Lookup Fields

> **Feature Area**: Tables - Field Types - Lookup
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-LOOKUP: Lookup Fields

**As a** developer,
**I want to** define lookup fields that reference values from related tables,
**so that** I can display data from linked records.

### Configuration

```yaml
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: customer_email
        type: lookup
        relationshipField: customer
        relatedField: email
      - id: 2
        name: active_customer_email
        type: lookup
        relationshipField: customer
        relatedField: email
        filters:
          field: status
          operator: equals
          value: active
      - id: 3
        name: premium_active_customer_email
        type: lookup
        relationshipField: customer
        relatedField: email
        filters:
          and:
            - field: status
              operator: equals
              value: active
            - field: tier
              operator: equals
              value: premium
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                    | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-TYPES-LOOKUP-001          | Retrieves the related field via a JOIN                                                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-002          | Supports multiple lookup fields through the same relationship                                                                                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-003          | Creates a VIEW to encapsulate the lookup logic                                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-004          | Returns NULL when the relationship is NULL, via a LEFT JOIN                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-005          | Reflects updated values immediately when the related record changes                                                                                                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-006          | Concatenates values from multiple linked records                                                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-007          | Applies conditions to filter lookup results                                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-008          | Looks up different field types (text, number, date)                                                                                                                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-009          | Rejects a lookup field when `relationshipField` does not exist                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-010          | Rejects a lookup field when `relationshipField` is not a relationship type                                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-011          | Rejects a lookup when `relatedField` does not exist in the related table                                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-012          | Supports filtering lookup results                                                                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION   | User can complete full lookup workflow                                                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-013          | A lookup through a relationship to its own table (an employee's manager's name) boots and reads the related row, on PostgreSQL and on SQLite                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-2 | An HR lead builds an org chart whose people name their manager                                                                                                                                                                                                                                               | [ ]    |
| APP-TABLES-FIELD-TYPES-LOOKUP-014          | A lookup through a relationship to its own table may read another lookup of the related row, such as a person's skip-level manager, on PostgreSQL and on SQLite                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-3 | An HR lead reads each person's skip-level manager                                                                                                                                                                                                                                                            | [ ]    |
| APP-TABLES-FIELD-TYPES-LOOKUP-015          | Two tables whose lookups each read the other's lookup through the same link are refused when the config is read, with a message naming both lookups and the link, rather than failing at start-up                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-016          | A lookup through a many-to-many link joins the linked values with a comma and a space (`Alice, Bob, Charlie`), on PostgreSQL and on SQLite                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-4 | A project lead reads the team of each project as one list, whatever the engine                                                                                                                                                                                                                               | [ ]    |
| APP-TABLES-FIELD-TYPES-LOOKUP-017          | A signed-out visitor never reads through a lookup a value of a table only signed-in readers may read, on a single read and on a list. The lookup is left out, as the label of the same link is, and the record keeps its key                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-018          | A member never reads through a lookup a value of a table only admins may read, on a single read and on a list. The lookup is left out, as the label of the same link is, and the record keeps its key                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-019          | An export leaves out the column of a lookup into a table its reader may not read, header included, as the records API leaves out the lookup                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-020          | An AI client's list and read tools never hand a member, through a lookup, a value of a table only admins may read                                                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-021          | A page never shows a signed-out visitor, through a lookup, a value of a table only signed-in readers may read                                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-022          | A member never reads through a lookup a field of a related record only admins may read, though she may read the record itself                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-023          | A page rendered from one record never writes into its HTML, for a signed-out visitor, a lookup into a table only signed-in readers may read                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-024          | A rollup and a count into a table their reader may read still aggregate the related records her row-level rule hides                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-025          | A live change never carries to a member a lookup, a rollup, a count or a formula over one into a table or a field she may not read                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-026          | A formula over a lookup is left out wherever the lookup is, including when a row-level rule hides the linked record from its reader                                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-027          | A lookup of a related formula is left out when the formula is built, however many formulas deep, from a value its reader may not read                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-028          | An update, a form update, a batch update, an upsert, a restore and an AI client's update tool answer the writer with the record as her own read of it shows it                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-029          | A create, a batch create, an upsert that creates and an AI client's create tool answer the writer with the new record as her own read of it shows it                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-030          | A page bound to a lookup but not to the link it reads through never shows a value whose linked record a row-level rule hides from its reader                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-5 | A coworking space keeps its door code and salary bands from every reader who may not read them, by every road                                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-031          | A lookup of a lookup is left out when a row-level rule hides from its reader the record two tables away, though the record in between is hers to read                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-032          | A filter, a sort, a count and a grouping on a lookup of a lookup see the values of the rows their reader may read, and never a value a row-level rule hides two tables away                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-6 | A badge desk keeps a hidden attendee off every badge that copies a ticket                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-033          | A lookup of a many-to-many lookup carries only the names of the linked records its reader may read, on a read, a list, an export and the echo of an update                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-034          | A lookup of a reverse lookup carries only the names of the linked records its reader may read, on a read, a list, an export and the echo of an update                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-035          | A filter on a lookup of a many-to-many lookup finds a record by the list exactly as its reader is shown it: in the same order, mixed case and accents included, with no empty item                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-036          | A filter on a many-to-many lookup finds a record by the list exactly as its reader is shown it: in the same order, mixed case and accents included, with no empty item                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-9 | A guest desk finds a ticket and its badge by the guest list exactly as its reader is shown it                                                                                                                                                                                                                | ⏳     |
| APP-TABLES-FIELD-TYPES-LOOKUP-037          | A lookup filtered by an `or` or an `and` group boots and keeps exactly the related values the group selects, on a reverse and a forward lookup                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-038          | A lookup whose filter compares to `$currentUser`, with `equals` or `notEquals`, is refused when the config is read, and the refusal names the field                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-039          | Two tables whose computed fields read only stored columns of each other, such as a deal copying its company's name beside a company summing its deals' amounts, boot on both engines and compute each value                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-040          | A page shows a lookup into a related record exactly when its reader's records list of the related table returns that record, for a reader who reads only the records a grant opens to her as for any other                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-041          | A lookup of a lookup shows its reader a value two tables away only when her records list of the far table returns the record it is read from, on a records list, a single read and a page, also when no row-level rule but a grant alone narrows that list for her; the record in between stays hers to read | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-042          | A lookup of a lookup through a link to many records keeps the values of the linked records whose far record her list returns and drops only the others: the lookup is narrowed, never left out whole                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-043          | A lookup through a one-to-many link declared on its own table reads the related records through their key back to it: a create and a list answer, and the lookup joins the related values with a comma and a space, on PostgreSQL and on SQLite                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-044          | A lookup through a one-to-many link whose related table declares no key back to it is refused when the config is read, naming the lookup and the link, as a count or a rollup over that link is                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-045          | A lookup through a one-to-many link declared on its own table shows a member only the values of the related rows her row-level rule lets her read, and nothing to a reader refused the related field or the link, on the records list, a single read and a page                                              | ✅     |
| APP-TABLES-FIELD-TYPES-LOOKUP-046          | A grid draws a date and time read through a link as it draws the field it is read from, in the zone of the instance                                                                                                                                                                                          | ✅     |

### A page's lookup answers to the reader's list of the related table (`-040`)

A page shows a lookup exactly when the reader's records list of the related table returns the record (DEC-1453 point 4).

### The list a filter reads is the list shown (`-035`, `-036`)

For a reader a row-level rule narrows, a many-to-many lookup, and a lookup copying one, is joined in the server for display and recomputed in SQL for a filter, a sort or a grouping. The SQL list orders its items exactly as the display does and drops empty items, on both engines, for the one-hop list and the copied list alike (DEC-260): a reader shown `Zoé Martin, ana Ruiz, Élodie Brun` finds the record by a filter equal to it.

### Two tables that look each other up (`-015`)

A project listing the titles of the notes that point at it, and a note copying the title of the project it points at, through the same link: each table's view reads the other's, and neither can be computed. The config is refused when it is read, naming the cycle (DEC-228 point 11): « `projects.note_titles` and `notes.project_title` look each other up through `notes.project`; a lookup cannot read a lookup that reads it back ». A rollup or a count reads its related table the same way and closes a cycle too; a link to the table's own rows (`-013`, `-014`) is not one. A computed field that reads only a stored column of the related table reads its stored rows, so two tables whose computed fields read only stored columns of each other are not a cycle (`-039`).

### A lookup through a relationship to its own table (`-013`)

A lookup may read the related row through a relationship from a table to itself, such as an employee's manager's name in an org chart, on both engines: it is resolved without the view reading itself. The same holds across two tables, a `count` on one beside a `lookup` on the other reading back.

### A lookup of a lookup (`-014`)

A lookup that reads a column computed in the table's own view, another lookup for instance, reads the related row through the view rather than the base table (DEC-206). A lookup of a `formula` of the related row reads the table, where the formula is stored.

### One separator on both engines (`-016`)

A lookup through a many-to-many link reads `Design, Roadmap` on both engines (DEC-247 point 6), and the records API, pages and automations all pass that spelling on. Pointer: `stringAggExpression` (`src/infrastructure/database/sql/dialect-ddl.ts`).

### A lookup is a read of its related table (`-017` … `-023`)

A lookup is a read (DEC-257): it shows a related value only when the reader may read the related table, the related row and the related field, and is otherwise left out exactly as the label is. The AI chat's natural-language query path never reads a lookup column (it reads a table's own text, single-select and number columns only). Its tool-calling path does: the `query_<table>` and `count_<table>` tools read a table's lookups, rollups, counts and formulas over them as columns, advertise them to the model and accept them as filters, so the rule applies there too (`APP-AI-CHAT-TOOL-025` to `-027`).

A rollup or a count into a table its reader may not read, or over a related field she may not read, is left out like a lookup, and a formula over it follows it (`-017`, `-018`). Within a table she may read, it still aggregates every related record whatever her row-level rule, as the manual states. `-024` pins that deliberate behaviour: Lena reads one of the event's two registrations and still reads a seat total of 5 and a count of 2.

### What follows a lookup (`-025` … `-030`)

The rule of `-017` … `-023` follows the value off the read doors.

- **A live change** (`-025`): a change event carries a member no lookup, rollup, count or formula over one into a table or field she may not read; the event's own lookup she may read is carried (control).
- **A formula over a row-hidden lookup** (`-026`): a ticket copies the attendee of its registration, and `UPPER(attendee_name)` is a formula over that copy. A formula over a lookup follows the lookup, whichever of the three reasons left it out, on a single read, a list, a filter and a live change.
- **A lookup of a related formula** (`-027`): a formula has no read rule of its own; a lookup of one is judged on the values it was built from. A team's band is admin-only, so a wing copying `UPPER(salary_band)` or `SUBSTR(band_shout, 1, 6)` through a lookup leaves both out for a member.
- **Write echoes** (`-028`, `-029`): an echo omits exactly what a read by the same writer omits. That holds for every door that answers with the record: a single update, a form update (`POST …/records/:id/update` with no redirect), a batch update and an upsert asked for `returnRecords`, a restore, and the AI client's update tool (`-028`); a create, a batch create, an upsert that creates and the AI client's create tool (`-029`). A bulk form update and a batch restore answer no record, a button answers its run, a form submission answers the values submitted, and the AI chat answers the values it was asked to write: none of them echoes, so none carries a case.
- **A narrow binding** (`-030`): a list or a single-record card bound to some fields only, without the link itself, still answers to the linked record's row-level rule.

### A lookup of a lookup (`-031`)

A lookup of a lookup answers to the record it reads two tables away, and is left out, as a lookup through a hidden row is, when that record is hidden from its reader. A badge copies, through a lookup, the attendee its ticket copies through a lookup of a registration: Lena may read the ticket, her rule hides Omar's private registration, and his badge does not carry his name on a single read or a list.

### Steering on a lookup of a lookup (`-032`)

For a reader a row rule governs, a lookup of a lookup is narrowed per row: kept on the rows where every hop's row rule admits her, empty elsewhere. A filter, a sort, a grouping or an aggregate on it steers on the rows she may read and never confirms a hidden one.

### A lookup of a list (`-033`, `-034`)

A ticket names its guests through a many-to-many link (`-033`) or through the link each guest holds to its ticket (`-034`), and copies their names through a lookup; a badge copies that lookup through its ticket. The copied list keeps the linked records the reader may read through every hop, so for Lena, whose row rule hides Omar's private registration, the shared badge reads `Lena Hoffmann`, Omar's reads nothing, and a badge whose every guest she may read keeps them all; a chain that cannot be judged (too deep, a loop, a copied formula) stays hidden. This holds on a single read, a list, a CSV export and the echo of an update. A filter never confirms Omar; whether it finds her own name depends on whether the narrowing can be written in SQL alike on both engines, and stays fail-closed otherwise.

### A lookup never names its reader (`-038`)

A lookup is computed once, in the table's view, and every reader reads the same value, so a filter
comparing to `$currentUser` has no reader to resolve. `sovrium validate`, and every boot, refuses any
`$currentUser` reference in the filter of a count, a rollup or a lookup, wherever it sits in the
filter tree, and names the field (DEC-847). A filter on a literal value is unaffected. A per-reader
number or list is a view filtered on `$currentUser`, which is resolved per request.

### A lookup through its own one-to-many link (`-043`, `-044`)

A lookup whose `relationshipField` names a `one-to-many` relationship declared on its own table (a project listing the emails of its members) reads through the related table's key back to this one, as a count or a rollup over the same link does: the related values joined by `, `, live records only, as through any link to many records (`-043`). A one-to-many whose key cannot be determined (the related table declares no relationship back and no `foreignKey`, or several) is refused for a lookup with the message a count or a rollup over it gets (`-044`).

It answers to its reader exactly as a lookup through any link to many records does (`-045`): a member whose row-level rule shows her only her own related rows reads only their values, on the records list, a single read and a page, and a reader refused the related field or the link reads no value.

### A date and time read through a link (`-046`)

A lookup shows its value as the field it reads shows it, so a `datetime` read through a link reads `26 Nov 2026, 12:00` in a grid and the column needs no `format`; one that declares a `format` keeps it.

### Implementation References
