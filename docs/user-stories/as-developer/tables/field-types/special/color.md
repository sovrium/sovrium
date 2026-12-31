# Color Fields

> **Feature Area**: Tables - Field Types - Color
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SPECIAL-COLOR: Color Fields

**As a** developer,
**I want to** define color fields for hex color values,
**so that** I can store color preferences and themes.

### Configuration

```yaml
tables:
  - id: 1
    name: categories
    fields:
      - id: 1
        name: color
        type: color
        default: '#3B82F6'
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                            | Status |
| --------------------------------------- | ---------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-COLOR-001        | Creates PostgreSQL VARCHAR(7) column                 | ✅     |
| APP-TABLES-FIELD-TYPES-COLOR-002        | Validates hex color format (#RRGGBB)                 | ✅     |
| APP-TABLES-FIELD-TYPES-COLOR-003        | Stores valid hex color values                        | ✅     |
| APP-TABLES-FIELD-TYPES-COLOR-004        | Supports NULL for optional colors                    | ✅     |
| APP-TABLES-FIELD-TYPES-COLOR-005        | Requires NOT NULL when the color field is `required` | ✅     |
| APP-TABLES-FIELD-TYPES-COLOR-REGRESSION | User can complete full color workflow                | ✅     |

### Implementation References
