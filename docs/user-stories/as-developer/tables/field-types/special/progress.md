# Progress Fields

> **Feature Area**: Tables - Field Types - Progress
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SPECIAL-PROGRESS: Progress Fields

**As a** developer,
**I want to** define progress fields for completion tracking,
**so that** I can visualize task or project progress.

### Configuration

```yaml
tables:
  - id: 1
    name: projects
    fields:
      - id: 1
        name: completion
        type: progress
        default: 0
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                 | Status |
| ------------------------------------------ | ----------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-PROGRESS-001        | Creates PostgreSQL INTEGER column         | ✅     |
| APP-TABLES-FIELD-TYPES-PROGRESS-002        | Enforces CHECK constraint for 0-100 range | ✅     |
| APP-TABLES-FIELD-TYPES-PROGRESS-003        | Supports NOT NULL constraint (default 0)  | ✅     |
| APP-TABLES-FIELD-TYPES-PROGRESS-004        | Supports DEFAULT value                    | ✅     |
| APP-TABLES-FIELD-TYPES-PROGRESS-005        | Returns as percentage in API responses    | ✅     |
| APP-TABLES-FIELD-TYPES-PROGRESS-REGRESSION | User can complete full progress workflow  | ✅     |

### Implementation References
