# Record Action: Filter Field Resolution

> **Feature Area**: Automations - Record Action - Filter Field Resolution
> **Schema**: `src/domain/models/app/automations/conditions.ts`, `src/domain/models/app/automations/actions/record/delete.ts`, `src/domain/models/app/automations/actions/record/update.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-FILTER-FIELDS: A record-action filter field that names no column is refused, not silently matched

**As a** developer,
**I want to** have a record action whose filter names a column that does not exist be **refused**,
**so that** a single typo cannot silently delete or overwrite every row in a table.

### Overview

A record action's `filter.conditions[].field` — and `batchUpsert`'s `matchField` — becomes a SQL **identifier**. The identifier is
checked against the real columns of the table, and an unknown one is refused, whatever the operator. The two
database engines would otherwise read it differently: PostgreSQL raises an error, while SQLite takes a double-quoted
name that matches no column for a string literal. No operator is exempted from the check, because whether such a
comparison holds depends on the operand, not on the operator.

| Operator             | Field source              |
| -------------------- | ------------------------- |
| `record/update`      | `props.filter`            |
| `record/delete`      | `props.filter`            |
| `record/upsert`      | `props.filter`            |
| `record/batchUpdate` | `entry.filter` in `items` |
| `record/batchUpsert` | `props.matchField`        |
| `record/batchDelete` | `props.filter`            |
| `record/list`        | `props.filter`            |

Two layers are needed, because neither alone is sufficient:

1. **Boot time.** A field written **literally** in the config is checked against the target table's `fields[]` during schema decode, so `sovrium validate` reports
   the typo without booting. System columns (`id`, the timestamps, the authorship columns) are exempt — they exist without ever appearing in `fields[]`.
2. **Run time.** A field arriving through `{{...}}` from trigger data is invisible at config time — `resolveTriggerInValue` rewrites every string leaf, including
   a condition's `field`, so the column name is only known once a request arrives. `batchUpdate` is entirely in this category: its per-item filters live inside a
   template. Only the runtime seam can refuse those, and it refuses
   **loudly**: the step fails and names the field.

### Configuration

```yaml
tables:
  - name: events
    fields:
      - { name: kind, type: single-line-text }

automations:
  # REFUSED AT BOOT — `knid` is a typo of `kind` and names no column.
  - name: purge-events-literal
    trigger: { type: webhook, method: POST }
    actions:
      - name: purgeRecords
        type: record
        operator: delete
        props:
          table: events
          filter: { conditions: [{ field: knid, operator: notEquals, value: archived }] }

  # ACCEPTED AT BOOT — the field is only known at run time. Must be refused
  # THEN, when `{{trigger.data.column}}` resolves to a name that is not a column.
  - name: purge-events-runtime
    trigger: { type: webhook, method: POST }
    actions:
      - name: purgeRecords
        type: record
        operator: delete
        props:
          table: events
          filter:
            conditions: [{ field: '{{trigger.data.column}}', operator: notEquals, value: archived }]
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                                  | Status |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-001 | A runtime filter field naming no column deletes no rows, on SQLite and Postgres alike                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-002 | The refusal covers operand-driven tautologies (`contains` with an operand inside the field name), not just negating operators                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-003 | The refusal is reported as a failed run, not swallowed into a successful no-op                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-004 | A runtime filter field naming a real column filters normally                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-005 | A literal filter field naming no column is refused at boot                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-006 | A `record/list` filter field naming no column returns no rows instead of the whole table                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-007 | The `record/list` refusal is reported as a failed run, not a successful "read everything"                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-008 | A runtime `sort` field naming no column is refused, and does not silently return unordered rows                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-009 | A literal `sort` field naming no column is refused at boot                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-010 | A `record/delete` that leaves out a many-to-many link (`notEquals`, `notIn`) deletes only the records without that link, one with no link included; with an empty list to leave out its run fails and no record is deleted, on SQLite and PostgreSQL alike | ✅     |

### Sort fields

`record/list` adds a second author-supplied identifier to this surface: `sort[].field`. It is templated, so it reaches SQL as an identifier by exactly the route a filter field does.

A sort field is checked against the table's real columns, as a filter field is, because the two engines would otherwise read an unknown name differently: PostgreSQL raises an error, while SQLite takes the double-quoted name for a string literal and sorts every row by the same constant.

The same two layers apply, for the same reason neither alone suffices:

1. **Boot time.** `recordActionColumnRefs` collects `sort[].field` (and `fields[]`) alongside the `filter.conditions[].field` and `matchField` it already walks,
   so a literally-written typo is reported by `sovrium validate` without booting.
2. **Run time.** A `{{...}}`-templated sort field is invisible at config time and must be refused **before any SQL is built**, using the **same**
   `isResolvableColumnName` predicate as the boot half — a second predicate is precisely how the validator and the engine would come to opposite verdicts on one
   name.

Neither `,` nor `:`, the separators of the sort encoding, can appear in a resolvable column name; a test asserts it directly.

The boot-time message wording is **distinct per kind** — `sorts on field '…'` and `selects field '…'` alongside `filters on field '…'`.

### Implementation Notes

**Boot time.** An AppSchema cross-validation refinement walks every record action (descending
through `path` and `loop` containers), collects each field a filter, a sort, a projection or a
`matchField` names, and rejects any that names neither a declared field nor a system column. It
deliberately skips two cases: a value containing `{{` or starting with `$env.` (resolved at run
time), and an action whose `table` does not exist (the table rule owns that verdict).

**Run time.** Every operator resolves its fields against the table's declared fields and refuses one
it cannot resolve. Both halves share the `isResolvableColumnName` predicate, so the validator and
the engine cannot reach opposite verdicts on one name.

### Implementation References

- **Filter compilation**: `src/application/use-cases/automations/action-handlers/record/filters.ts` (`toQueryFilter`, `resolveIdsByFilter`, `resolveIdsByFilterLenient`)
- **SQL fragment generation**: `src/infrastructure/database/table-queries/filter-operators.ts` (`generateSqlConditionFragment`)
- **Syntactic-only guard**: `src/infrastructure/database/table-queries/statement/validation.ts` (`validateColumnName`)
- **Boot-time refinement**: `src/domain/models/app/index.ts`
- **System column namespace**: `src/domain/models/app/tables/system-fields.ts` (`isSystemFieldName`)
- **Template resolution**: `src/application/use-cases/automations/resolve-trigger-data.ts` (`resolveTriggerInValue`)
- **E2E Spec**: `specs/automations/actions/record/filter-fields.spec.ts`
