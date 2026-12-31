# AI Tag Fields

> **Feature Area**: Tables - Field Types - AI Tag
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-AI-AI-TAG: AI Tag Fields

**As a** developer,
**I want to** define AI tag fields that automatically assign multiple labels from a predefined set,
**so that** I can auto-tag records for filtering and organization without manual effort.

### Configuration

```yaml
tables:
  - id: 1
    name: articles
    fields:
      - id: 1
        name: title
        type: text
        required: true
      - id: 2
        name: body
        type: long-text
        required: true
      - id: 3
        name: topics
        type: ai-tag
        sourceFields:
          - title
          - body
        tags:
          - technology
          - business
          - science
          - health
          - politics
          - entertainment
          - sports
        maxTags: 3
        computeOn: both
      - id: 4
        name: content_flags
        type: ai-tag
        sourceFields:
          - body
        tags:
          - contains-statistics
          - contains-quotes
          - opinion-piece
          - breaking-news
          - evergreen
        prompt: 'Identify which content characteristics apply to this article'
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                         | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-AI-TAG-001        | Creates PostgreSQL VARCHAR[] (text array) column for computed tags                                                                | ✅     |
| APP-TABLES-FIELD-AI-TAG-002        | Assigns zero or more tags from the `tags` list                                                                                    | ✅     |
| APP-TABLES-FIELD-AI-TAG-003        | Schema validation requires `tags` array with minimum 2 entries                                                                    | ✅     |
| APP-TABLES-FIELD-AI-TAG-004        | Schema validation rejects duplicate values in `tags` array                                                                        | ✅     |
| APP-TABLES-FIELD-AI-TAG-005        | Output values are always from the `tags` list (never free-form)                                                                   | ✅     |
| APP-TABLES-FIELD-AI-TAG-006        | Respects `maxTags` constraint; returns at most N tags                                                                             | ✅     |
| APP-TABLES-FIELD-AI-TAG-007        | Defaults to no tag limit when `maxTags` is omitted                                                                                | ✅     |
| APP-TABLES-FIELD-AI-TAG-008        | Uses default prompt when no custom `prompt` provided                                                                              | ✅     |
| APP-TABLES-FIELD-AI-TAG-009        | Supports custom `prompt` to guide tagging logic                                                                                   | ✅     |
| APP-TABLES-FIELD-AI-TAG-010        | Returns empty array when all source fields are empty or NULL                                                                      | ✅     |
| APP-TABLES-FIELD-AI-TAG-011        | A field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0 | ✅     |
| APP-TABLES-FIELD-AI-TAG-012        | Calls the model the operator sets in `AI_MODEL`                                                                                   | ✅     |
| APP-TABLES-FIELD-AI-TAG-013        | Computes on record creation when `computeOn` is `create` or `both`                                                                | ✅     |
| APP-TABLES-FIELD-AI-TAG-014        | Filters out any AI-returned values not in the `tags` list (silent discard)                                                        | ✅     |
| APP-TABLES-FIELD-AI-TAG-015        | Asks the provider with temperature 0 and room for the answer up to `AI_MAX_TOKENS`                                                | ✅     |
| APP-TABLES-FIELD-AI-TAG-REGRESSION | User can complete full AI tag workflow                                                                                            | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/ai/ai-tag-field.ts`
