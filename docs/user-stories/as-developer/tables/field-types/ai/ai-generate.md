# AI Generate Fields

> **Feature Area**: Tables - Field Types - AI Generate
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-AI-AI-GENERATE: AI Generate Fields

**As a** developer,
**I want to** define AI generate fields that produce free-form text from a prompt template and field context,
**so that** I can automate content creation such as descriptions, emails, and formatted output.

### Configuration

```yaml
tables:
  - id: 1
    name: products
    fields:
      - id: 1
        name: product_name
        type: text
        required: true
      - id: 2
        name: features
        type: long-text
        required: true
      - id: 3
        name: target_audience
        type: text
      - id: 4
        name: marketing_copy
        type: ai-generate
        sourceFields:
          - product_name
          - features
          - target_audience
        prompt: 'Write a compelling 2-paragraph marketing description for {{product_name}}. Key features: {{features}}. Target audience: {{target_audience}}.'
        systemPrompt: 'You are an expert marketing copywriter. Write engaging, persuasive product descriptions.'
        maxTokens: 500
        temperature: 0.7
        computeOn: both
      - id: 5
        name: seo_title
        type: ai-generate
        sourceFields:
          - product_name
          - features
        prompt: 'Write an SEO-optimized page title (under 60 characters) for {{product_name}} with features: {{features}}'
        maxTokens: 30
        temperature: 0.3
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                             | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-AI-GENERATE-001        | Creates PostgreSQL TEXT column for generated content                                  | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-002        | Generates text using the `prompt` template with `{{fieldName}}` variable substitution | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-003        | Schema validation requires `prompt` property (not optional for generate fields)       | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-004        | Validates that all `{{fieldName}}` placeholders reference fields in `sourceFields`    | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-005        | Supports `systemPrompt` for setting AI persona and context                            | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-006        | Respects `maxTokens` limit for generated output                                       | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-007        | Defaults to no token limit when `maxTokens` is omitted                                | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-008        | Replaces `{{fieldName}}` with empty string when source field is NULL                  | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-009        | Returns NULL when all source fields are empty or NULL                                 | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-010        | Supports `temperature` override for controlling creativity                            | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-011        | Calls the model the operator sets in `AI_MODEL`                                       | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-012        | Computes on record creation when `computeOn` is `create` or `both`                    | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-013        | Recomputes on record update when `computeOn` is `update` or `both`                    | ✅     |
| APP-TABLES-FIELD-AI-GENERATE-REGRESSION | User can complete full AI generate workflow                                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/ai/ai-generate-field.ts`

---
