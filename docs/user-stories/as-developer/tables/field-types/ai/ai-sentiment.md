# AI Sentiment Fields

> **Feature Area**: Tables - Field Types - AI Sentiment
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-AI-AI-SENTIMENT: AI Sentiment Fields

**As a** developer,
**I want to** define AI sentiment fields that automatically analyze the emotional tone of text content,
**so that** I can track customer satisfaction, feedback polarity, and content mood at scale.

### Configuration

```yaml
tables:
  - id: 1
    name: customer_reviews
    fields:
      - id: 1
        name: review_text
        type: long-text
        required: true
      - id: 2
        name: review_title
        type: text
      - id: 3
        name: sentiment
        type: ai-sentiment
        sourceFields:
          - review_title
          - review_text
        computeOn: create
      - id: 4
        name: support_tone
        type: ai-sentiment
        sourceFields:
          - review_text
        prompt: "Analyze the customer's emotional state and urgency level in this review"
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                         | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-AI-SENTIMENT-001        | Creates PostgreSQL JSONB column for sentiment analysis result                                                                     | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-002        | Returns structured JSON with `label`, `score`, and `explanation` fields                                                           | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-003        | `label` is one of `positive`, `negative`, `neutral`, or `mixed`                                                                   | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-004        | `score` is a float between 0.0 and 1.0 representing confidence                                                                    | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-005        | `explanation` is a short text justifying the sentiment classification                                                             | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-006        | Validates AI output matches expected JSONB structure; stores NULL with error if invalid                                           | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-007        | Uses default prompt when no custom `prompt` provided                                                                              | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-008        | Supports custom `prompt` to adjust analysis focus (e.g., urgency, satisfaction)                                                   | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-009        | Returns NULL when all source fields are empty or NULL                                                                             | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-010        | A field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0 | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-011        | Calls the model the operator sets in `AI_MODEL`                                                                                   | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-012        | Computes on record creation when `computeOn` is `create` or `both`                                                                | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-013        | Supports JSON path queries on the sentiment JSONB data (e.g., filter by label)                                                    | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-014        | Asks the provider with temperature 0 and room for the answer up to `AI_MAX_TOKENS`                                                | ✅     |
| APP-TABLES-FIELD-AI-SENTIMENT-REGRESSION | User can complete full AI sentiment workflow                                                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/ai/ai-sentiment-field.ts`
