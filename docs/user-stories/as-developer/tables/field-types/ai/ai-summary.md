# AI Summary Fields

> **Feature Area**: Tables - Field Types - AI Summary
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-AI-AI-SUMMARY: AI Summary Fields

**As a** developer,
**I want to** define AI summary fields that automatically summarize content from other fields,
**so that** I can provide concise overviews of record data without manual effort.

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
        name: customer_notes
        type: long-text
      - id: 4
        name: ticket_summary
        type: ai-summary
        sourceFields:
          - subject
          - description
          - customer_notes
        maxLength: 200
        computeOn: both
      - id: 5
        name: executive_brief
        type: ai-summary
        sourceFields:
          - description
        prompt: 'Write a one-sentence executive brief for the following support ticket'
        maxLength: 100
        temperature: 0.3
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                    | Status |
| -------------------------------------- | ---------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-AI-SUMMARY-001        | Creates PostgreSQL TEXT column for computed summary                          | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-002        | Generates summary from all specified `sourceFields` content                  | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-003        | Uses default prompt "Summarize the following" when no custom prompt provided | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-004        | Supports custom `prompt` to control summarization style                      | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-005        | Respects `maxLength` constraint; truncates AI output if exceeded             | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-006        | Defaults to no length limit when `maxLength` is omitted                      | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-007        | Computes on record creation when `computeOn` is `create` or `both`           | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-008        | Recomputes on record update when `computeOn` is `update` or `both`           | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-009        | Does not auto-compute when `computeOn` is `manual`                           | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-010        | Returns NULL when all source fields are empty or NULL                        | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-011        | Skips NULL source fields gracefully (summarizes non-NULL fields only)        | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-012        | Supports `temperature` override for controlling output creativity            | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-013        | Calls the model the operator sets in `AI_MODEL`                              | ✅     |
| APP-TABLES-FIELD-AI-SUMMARY-REGRESSION | User can complete full AI summary workflow                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/ai/ai-summary-field.ts`

---
