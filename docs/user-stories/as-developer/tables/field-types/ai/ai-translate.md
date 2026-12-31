# AI Translate Fields

> **Feature Area**: Tables - Field Types - AI Translate
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-AI-AI-TRANSLATE: AI Translate Fields

**As a** developer,
**I want to** define AI translate fields that automatically translate content from a source field into a target language,
**so that** I can maintain multilingual records without manual translation effort.

### Configuration

```yaml
tables:
  - id: 1
    name: product_descriptions
    fields:
      - id: 1
        name: description_en
        type: long-text
        required: true
      - id: 2
        name: description_fr
        type: ai-translate
        sourceFields:
          - description_en
        targetLanguage: fr
        computeOn: both
      - id: 3
        name: description_es
        type: ai-translate
        sourceFields:
          - description_en
        targetLanguage: es
        computeOn: both
      - id: 4
        name: description_de
        type: ai-translate
        sourceFields:
          - description_en
        targetLanguage: de
        prompt: 'Translate the following product description to German. Use formal tone (Sie) and metric units.'
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                        | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-AI-TRANSLATE-001        | Creates PostgreSQL TEXT column for translated content                                                                                            | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-002        | Translates source field content to the specified `targetLanguage`                                                                                | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-003        | Schema validation requires `targetLanguage` property                                                                                             | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-004        | Schema validation requires `sourceFields` to contain exactly one field                                                                           | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-005        | Accepts ISO 639-1 language codes for `targetLanguage` (e.g., `fr`, `es`, `de`, `ja`)                                                             | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-006        | Uses default prompt when no custom `prompt` provided                                                                                             | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-007        | Supports custom `prompt` to control translation tone, formality, and style                                                                       | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-008        | Returns NULL when the source field is empty or NULL                                                                                              | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-009        | A field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0                | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-010        | Calls the model the operator sets in `AI_MODEL`                                                                                                  | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-011        | Computes on record creation when `computeOn` is `create` or `both`                                                                               | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-012        | Recomputes on record update when `computeOn` is `update` or `both`                                                                               | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-013        | Asks the provider with temperature 0 and room for the answer up to `AI_MAX_TOKENS`, or twice the source length in characters when that is larger | ✅     |
| APP-TABLES-FIELD-AI-TRANSLATE-REGRESSION | User can complete full AI translate workflow                                                                                                     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/ai/ai-translate-field.ts`
