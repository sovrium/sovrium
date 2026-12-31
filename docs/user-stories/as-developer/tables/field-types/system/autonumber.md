# Autonumber Fields

> **Feature Area**: Tables - Field Types - Autonumber
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SYSTEM-AUTONUMBER: Autonumber Fields

**As a** developer,
**I want to** define auto-incrementing number fields,
**so that** I can generate sequential IDs or reference numbers.

### Configuration

```yaml
tables:
  - id: 1
    name: invoices
    fields:
      - id: 1
        name: invoice_number
        type: autonumber
```

`autonumber` takes no options. The column is a database sequence starting at 1; a
human-facing reference (prefix, zero-padding) is composed by a `formula` field.

```yaml
- { id: 2, name: number, type: autonumber }
- id: 4
  name: reference
  type: formula
  formula: "'TASK-' || LPAD(CAST(number AS TEXT), 4, '0')"
  resultType: string
```

The first task reads `TASK-0001`, the next `TASK-0002`. The reference is read-only:
a create or an update naming it is refused with a 400 that names the field. A table
holding the autonumber, a relationship and the formula accepts a create through the
records API on both engines.

The value is always assigned by the engine, whether or not the field is marked
`required`: a record created through the records API or by an automation's
`record` `create` action never names it, on SQLite as on PostgreSQL.

A computed field on the same table (a `lookup`, a `rollup`, a `count`) changes nothing
to that: the numbers are given in the order the records come, before and after a
change of the config, and in a database an earlier version of Sovrium built.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                  | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-001        | Creates PostgreSQL SERIAL/BIGSERIAL column                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-002        | Auto-increments on each new record                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-003        | Is immutable after creation: a manual UPDATE is silently reverted, never raised                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-004        | Is always NOT NULL (automatically generated)                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-005        | Creates a unique index automatically                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-006        | The records API assigns the next number to an autonumber field that is not marked required, on both engines                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-007        | A record create action assigns the next number to an autonumber field that is not marked required, on both engines                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-008        | A formula over an autonumber reads as a prefixed, zero-padded reference, cannot be written, and a table holding it beside a relationship accepts a create, on both engines | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-009        | The records API numbers the records of a table that also has a computed field (a lookup, a count) 1, 2, 3 in the order they come, on both engines                          | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-010        | Records created after the config of such a table changed are still numbered, and the numbers go on from one version of the config to the next, on both engines             | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-011        | A PostgreSQL database built by an earlier version numbers the records of such a table from its next start, with the config unchanged                                       | ✅     |
| APP-TABLES-FIELD-TYPES-AUTONUMBER-REGRESSION | User can complete full autonumber workflow                                                                                                                                 | ✅     |

### Implementation References
