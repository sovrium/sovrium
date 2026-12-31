# Barcode Fields

> **Feature Area**: Tables - Field Types - Barcode
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SPECIAL-BARCODE: Barcode Fields

**As a** developer,
**I want to** define barcode fields for product codes,
**so that** I can store UPC, EAN, and other barcode formats.

### Configuration

```yaml
tables:
  - id: 1
    name: products
    fields:
      - id: 1
        name: upc
        type: barcode
        format: upc-a # or 'ean-13', 'code-128', etc.
        unique: true
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                           | Status |
| ----------------------------------------- | ------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-BARCODE-001        | Creates PostgreSQL VARCHAR column                                   | ✅     |
| APP-TABLES-FIELD-TYPES-BARCODE-002        | Validates barcode format (checksum)                                 | ✅     |
| APP-TABLES-FIELD-TYPES-BARCODE-003        | Stores valid barcode values                                         | ✅     |
| APP-TABLES-FIELD-TYPES-BARCODE-004        | Enforces a UNIQUE constraint for barcode uniqueness                 | ✅     |
| APP-TABLES-FIELD-TYPES-BARCODE-005        | A barcode a view looks records up by gets an index for fast lookups | ✅     |
| APP-TABLES-FIELD-TYPES-BARCODE-REGRESSION | User can complete full barcode workflow                             | ✅     |

### Implementation References
