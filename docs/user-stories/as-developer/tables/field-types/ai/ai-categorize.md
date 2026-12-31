# AI Categorize Fields

> **Feature Area**: Tables - Field Types - AI Categorize
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-AI-AI-CATEGORIZE: AI Categorize Fields

**As a** developer,
**I want to** define AI categorize fields that automatically classify records into one category from a predefined list,
**so that** I can automate triage and routing without manual labeling.

### Configuration

```yaml
tables:
  - id: 1
    name: support_tickets
    fields:
      - id: 1
        name: subject
        type: text
        required: true
      - id: 2
        name: description
        type: long-text
        required: true
      - id: 3
        name: department
        type: ai-categorize
        sourceFields:
          - subject
          - description
        categories:
          - billing
          - technical
          - account
          - general
        computeOn: create
      - id: 4
        name: priority
        type: ai-categorize
        sourceFields:
          - subject
          - description
        categories:
          - critical
          - high
          - medium
          - low
        prompt: 'Assess the urgency of this support ticket and classify its priority'
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                         | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-AI-CATEGORIZE-001        | Creates PostgreSQL VARCHAR column for the computed category                                                                       | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-002        | Classifies record into exactly ONE category from the `categories` list                                                            | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-003        | Schema validation requires `categories` array with minimum 2 entries                                                              | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-004        | Schema validation rejects duplicate values in `categories` array                                                                  | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-005        | Output is always a value from the `categories` list (never a free-form value)                                                     | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-006        | Uses default prompt when no custom `prompt` provided                                                                              | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-007        | Supports custom `prompt` to guide classification logic                                                                            | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-008        | Returns NULL when all source fields are empty or NULL                                                                             | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-009        | A field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0 | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-010        | Calls the model the operator sets in `AI_MODEL`                                                                                   | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-011        | Computes on record creation when `computeOn` is `create` or `both`                                                                | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-012        | Recomputes on record update when `computeOn` is `update` or `both`                                                                | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-013        | Falls back to NULL with error logged if AI returns value outside categories list                                                  | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-014        | Asks the provider with temperature 0 and room for the answer up to `AI_MAX_TOKENS`                                                | ✅     |
| APP-TABLES-FIELD-AI-CATEGORIZE-REGRESSION | User can complete full AI categorize workflow                                                                                     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/ai/ai-categorize-field.ts`
