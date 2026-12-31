# Formula Over Rollup Fields

> **Feature Area**: Tables - Field Types - Formula + Rollup
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-ROLLUP: Formula Fields That Reference Rollups

**As a** developer,
**I want to** define formula fields whose expressions reference rollup (and other
view-only) fields, including formulas that reference other such formulas,
**so that** I can compute derived totals (e.g. `total_heures = sum_heures + sum_minutes / 60`)
and chained balances (e.g. `remaining = prepaid - total_heures`) and read back the
**computed value** directly from the table on every dialect.

### Configuration

```yaml
tables:
  - id: 1
    name: factures
    fields:
      - id: 1
        name: prepaid
        type: decimal
      - id: 2
        name: lignes
        type: relationship
        relatedTable: temps
        relationType: one-to-many
        foreignKey: facture_id
      - id: 3
        name: sum_heures
        type: rollup
        relationshipField: lignes
        relatedField: heures
        aggregation: sum
      - id: 4
        name: sum_minutes
        type: rollup
        relationshipField: lignes
        relatedField: minutes
        aggregation: sum
      # formula over rollups (must be computed in the VIEW, not as a base column)
      - id: 5
        name: total_heures
        type: formula
        formula: sum_heures + sum_minutes / 60
        resultType: decimal
      # formula over a formula (transitive view-layering)
      - id: 6
        name: remaining
        type: formula
        formula: prepaid - total_heures
        resultType: decimal
  - id: 2
    name: temps
    fields:
      - id: 1
        name: heures
        type: integer
      - id: 2
        name: minutes
        type: integer
      - id: 3
        name: facture_id
        type: relationship
        relatedTable: factures
        relationType: many-to-one
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                 | Status |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-001        | Boots and computes a formula referencing rollup fields (`sum_heures + sum_minutes / 60`)  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-002        | Computes a formula-over-formula referencing a view-computed formula (`prepaid - total`)   | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-003        | Recomputes view-computed formulas after a child row is inserted (no stale/null values)    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-004        | Computes a `GREATEST()` formula over a rollup on both dialects (clamped and pass-through) | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-REGRESSION | User can complete full formula-over-rollup workflow on both dialects                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/formula-field.ts`
- **E2E Spec**: `specs/tables/field-types/advanced/formula-rollup.spec.ts`
