# AI Extract Fields

> **Feature Area**: Tables - Field Types - AI Extract
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-AI-AI-EXTRACT: AI Extract Fields

**As a** developer,
**I want to** define AI extract fields that pull structured data from unstructured text into JSON,
**so that** I can automatically parse entities, attributes, and facts from free-form content.

### Configuration

```yaml
tables:
  - id: 1
    name: invoices
    fields:
      - id: 1
        name: raw_text
        type: long-text
        required: true
      - id: 2
        name: extracted_data
        type: ai-extract
        sourceFields:
          - raw_text
        schema:
          type: object
          properties:
            vendor_name:
              type: string
              description: Name of the vendor or supplier
            invoice_number:
              type: string
              description: Invoice reference number
            total_amount:
              type: number
              description: Total amount due
            currency:
              type: string
              description: 'Currency code (e.g., USD, EUR)'
            due_date:
              type: string
              description: Payment due date in ISO 8601 format
            line_items:
              type: array
              items:
                type: object
                properties:
                  description:
                    type: string
                  quantity:
                    type: number
                  unit_price:
                    type: number
        computeOn: create
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                         | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-AI-EXTRACT-001        | Creates PostgreSQL JSONB column for extracted structured data                                                                     | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-002        | Extracts structured data matching the defined `schema` from source fields                                                         | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-003        | Schema validation requires `schema` property with a valid JSON Schema definition                                                  | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-004        | Validates AI output against the defined `schema`; stores NULL with error if invalid                                               | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-005        | Supports nested objects and arrays in `schema` definition                                                                         | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-006        | Uses default prompt when no custom `prompt` provided                                                                              | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-007        | Supports custom `prompt` to guide extraction focus                                                                                | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-008        | Returns NULL when all source fields are empty or NULL                                                                             | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-009        | A field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0 | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-010        | Calls the model the operator sets in `AI_MODEL`                                                                                   | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-011        | Computes on record creation when `computeOn` is `create` or `both`                                                                | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-012        | Recomputes on record update when `computeOn` is `update` or `both`                                                                | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-013        | Supports JSON path queries on the extracted JSONB data                                                                            | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-014        | Handles partial extraction gracefully (missing optional fields set to null)                                                       | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-015        | Asks the provider with temperature 0 and room for the answer up to `AI_MAX_TOKENS`                                                | ✅     |
| APP-TABLES-FIELD-AI-EXTRACT-REGRESSION | User can complete full AI extract workflow                                                                                        | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/ai/ai-extract-field.ts`
