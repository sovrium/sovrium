# Rating Fields

> **Feature Area**: Tables - Field Types - Rating
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SPECIAL-RATING: Rating Fields

**As a** developer,
**I want to** define rating fields for star ratings,
**so that** I can store review scores and ratings.

### Configuration

```yaml
tables:
  - id: 1
    name: reviews
    fields:
      - id: 1
        name: rating
        type: rating
        max: 5
        required: true
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                          | Status |
| ---------------------------------------- | ------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-TYPES-RATING-001        | Creates PostgreSQL INTEGER column                                  | ✅     |
| APP-TABLES-FIELD-TYPES-RATING-002        | Enforces CHECK constraint for 1-max range                          | ✅     |
| APP-TABLES-FIELD-TYPES-RATING-003        | Supports NOT NULL constraint when required                         | ✅     |
| APP-TABLES-FIELD-TYPES-RATING-004        | Supports DEFAULT value                                             | ✅     |
| APP-TABLES-FIELD-TYPES-RATING-005        | A rating field a view sorts on gets a btree index for fast queries | ✅     |
| APP-TABLES-FIELD-TYPES-RATING-REGRESSION | User can complete full rating workflow                             | ✅     |

### Implementation References

---
