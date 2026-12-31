# The Values a Row Rule Compares

> **Feature Area**: Tables — Permissions (row rules)
> **Schema**: `src/domain/models/app/tables/index.ts` (`rowLevelPermissions`)
> **API Routes**: `GET`, `POST`, `PATCH /api/tables/:tableId/records`, `GET /api/tables/:tableId/aggregate`
> **E2E Specs**: `specs/tables/permissions/row-rule-compared-values.spec.ts`
> **Decision**: DEC-2257 in `docs/user-stories/decisions.md`

---

## US-TABLES-PERMISSIONS-ROW-RULE-COMPARED-VALUES: A row rule reads a value as its field keeps it

**As a** developer writing a row rule on a number, a day, a time or a value worked out by the engine,
**I want to** have the rule read the value as its field keeps it,
**so that** the list, one record, a change and a create give one answer, on SQLite and on PostgreSQL.

What a rule filters and refuses is `row-level-permissions.md`. This story holds how it compares.

### Behaviour

- `17:30` and `17:30:00` are one time.
- A formula, a rollup or a lookup is read by the type of its result.
- A create rule and a change rule judge the day a `date` field keeps, in the field's zone, else in the zone of the instance.
- A value that cannot be one of the field's matches no record, under `neq` as under `eq`.
- A value copied through links is read under the rule of every row on the way.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                            | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-ROW-LEVEL-049         | A rule on a formula or on a lookup shows the same records on the list and one by one, whether the value is a number, a day or a yes or no (SQLite and PostgreSQL)                    | ✅     |
| APP-TABLES-ROW-LEVEL-050         | A rule on a time written without its seconds means that time, under `eq` and under `neq`, on the list and one by one (SQLite and PostgreSQL)                                         | ✅     |
| APP-TABLES-ROW-LEVEL-051         | A value copied through two links is empty, in a filter and in a group too, for a reader whose account carries no value for the rule of the row it comes from (SQLite and PostgreSQL) | ✅     |
| APP-TABLES-ROW-LEVEL-052         | A create rule and a change rule on a date judge the day the record keeps, in the zone of the instance (SQLite and PostgreSQL)                                                        | ✅     |
| APP-TABLES-ROW-VALUES-REGRESSION | A member is answered by a rule the same on the list and one by one, whatever the type of its value                                                                                   | ✅     |

### Implementation References

- **Rule reading**: `src/domain/models/app/tables/` (row rule services)
- **E2E Spec**: `specs/tables/permissions/row-rule-compared-values.spec.ts`
