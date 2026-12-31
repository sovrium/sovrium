# AI Field Values a Person Reviews

> **Feature Area**: Tables - Field Types - AI - Review
> **Schema**: `src/domain/models/app/tables/fields/field-types/ai/ai-review.ts`
> **API Schema**: `src/domain/models/api/tables/proposals.ts`
> **API Routes**: `POST /api/tables/:tableId/proposals`, `POST /api/tables/:tableId/proposals/dismiss`
> **E2E Specs**: `specs/tables/field-types/ai/ai-review.spec.ts`
> **Decision**: DEC-1569

---

## US-TABLES-FIELD-TYPES-AI-AI-REVIEW: AI field values a person reviews before they are stored

**As a** developer,
**I want to** declare that an AI field proposes its value and waits for a person to accept or dismiss it,
**so that** the people using my app get suggestions on new and existing rows without any model answer reaching a record, a report, an automation or an export before someone has chosen it.

### How It Works

1. Any of the seven AI field types takes `review: true`. Such a field is never written by the engine: it gets no local value and no model answer is written into it.
2. When a write changes one of its sources (according to `computeOn`), the app asks the model, through the same queue, pace and provider as any AI field, and keeps the answer as a **proposal** beside the record. The record's column is unchanged, and the field's `_aiCompute` entry reads `proposed`.
3. A person may also ask for proposals on rows that already exist: `POST /api/tables/:tableId/proposals` with the field and 1 to 100 record ids.
4. She accepts a proposal by writing its value into the field with the ordinary update, single or batch: the value is checked as any value she types, stored, and recorded in the activity log as hers, coming from a proposal. Or she dismisses it (`POST /api/tables/:tableId/proposals/dismiss`), and the field keeps what it holds.
5. The grid shows a waiting proposal as text, with "Accept suggestion" and "Dismiss suggestion" for a person who reads it in full, may write the field and may update the record. The record drawer shows the text without the buttons.

### Configuration

```yaml
tables:
  - id: 1
    name: articles
    fields:
      - id: 1
        name: body
        type: long-text
      - id: 2
        name: summary
        type: ai-summary
        sourceFields: [body]
        computeOn: both
        review: true
      - id: 3
        name: topic
        type: ai-categorize
        sourceFields: [body]
        categories: [harbour, weather, events]
        review: true
```

### Who May Do What

- **Read a proposal**: a reader who may read the field and every one of its sources, through the records API (a single read, a list, a view, and the grid and drawer that draw from them) and the account export. A reader who may read the field but not a source sees that a proposal waits, without its text; a reader who may not read the field sees nothing of it.
- **Everything else sees the status, never the text**: automation steps (whoever started the run), webhooks, live updates, search, table exports, the table tools an MCP client or the in-app AI chat calls, and the operator console's own reports. The console's records grid is a records API read, so it shows the text under the same rule as any grid, without Accept or Dismiss: proposals are accepted in the app.
- **Only a person's update can accept**: the update of one record (which the grid's Accept sends), an edit form, and the batch update. Every other write of a reviewed field is ordinary: it stores the value, ends a waiting proposal, and is never recorded as accepted, even when it matches. That covers automations, restoring an earlier version of the record, imports and upserts, duplicating a record, and the table tools.
- **Ask, accept, dismiss**: a signed-in person who may read the field and its sources, write the field, and update the record. Anything else answers 404, before any model call; without a session the requests answer 401.
- **Accepting is recognised by its value**: an update, single or batch, that writes exactly the waiting proposal accepts it, whether the person pressed "Accept suggestion" or typed the same text, provided she may read the field and every one of its sources. Each record she accepts on is logged as her update, with the fields that came from a proposal.
- **A read never calls the model**, so nothing a reader may not read is sent to it on her behalf.
- **The grid's buttons** appear only when the cell shows the proposal's text, the field is one she may write and the record one she may edit. While one is being saved both are disabled and the cell reads "Saving…"; if the server refuses, nothing changes and the page says so. They are real buttons, reached with the keyboard and described by the proposal's text.

### Limits

- One field and 1 to 100 records per request, refused with 400 before any model call. The named records are resolved to their rows first: one record named twice counts once, and a record in the trash, missing or not of this table answers 404.
- One waiting proposal per record and field; a newer one replaces it.
- At most `AI_PROPOSALS_MAX_PER_FIELD` waiting proposals per field (10,000 by default), held approximately when several refinements of one field run at once. At the ceiling nothing is sent and the field reads failed, naming the ceiling.
- A proposal holds at most 32,768 bytes; a longer answer is not held and the field reads failed, naming the limit.
- A proposal lasts 30 days. An older one is not shown and cannot be accepted, and the daily sweep deletes it.
- With no AI provider configured, a field with no proposal waiting reads failed as any AI field does, and asking for proposals answers 503. A proposal held before the provider was removed stays shown and can be accepted until it expires or is dismissed.
- Dismissing also ends a proposal still being computed for the named records: its answer, when it arrives, is dropped.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                      | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-AI-REVIEW-001 | A reviewed AI field holds the answer of the model as a proposal and leaves the column empty, and a person accepts it with the ordinary update, which the activity log records as hers                          | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-002 | Editing a source of an existing record proposes a replacement while the field keeps its value, and writing a different value ends the proposal without recording it as accepted                                | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-003 | A person asks for proposals on rows that already exist, and dismissing one leaves the field as it was                                                                                                          | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-004 | The text of a proposal reaches only a reader who may read the field and every one of its sources, on a single read and on a list                                                                               | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-005 | Asking, accepting and dismissing answer 401 without a session and 404 to a person who may not write the field or read a source, and no model is asked                                                          | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-006 | An accepted value is checked as a value typed into the field, so a category the field no longer lists is refused and the proposal waits                                                                        | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-007 | The grid shows a waiting proposal as text, never as markup, with accept and dismiss only for a person who reads it in full and may write the field and update the record, and a refused accept changes nothing | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-008 | A request naming no record or more than 100 is refused before any model call, and a field at its proposal ceiling sends nothing and reads failed                                                               | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-009 | A proposal older than 30 days is not shown and cannot be accepted                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-010 | With no AI provider configured, a reviewed field reads failed, nothing is proposed, and asking for proposals answers 503                                                                                       | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-011 | The account export carries the waiting proposals of an authored record, and erasing the author deletes them                                                                                                    | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-012 | A batch update that writes the value of a proposal accepts it per record, logged as accepted only where the person may read the field and every source                                                         | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-013 | An automation step sees that a proposal waits and never its text, and an update step writing a reviewed field is an ordinary write that is never an acceptance                                                 | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-014 | The records a request names are resolved to their rows first, so one record named in several forms is asked for once, and a trashed, missing or malformed id answers 404 before any model call                 | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-015 | An answer longer than the size limit of a proposal is not held, and the field reads failed                                                                                                                     | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-016 | Restoring an earlier version whose value equals the waiting proposal is an ordinary write that ends it, never an acceptance                                                                                    | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-017 | A visitor who is not signed in reads that a proposal waits on a table everyone may read, never its text, while a signed-in person who may read the field and its sources reads it                              | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-018 | A record the row rule hides from a person, named in her request to ask for or dismiss proposals, answers 404 for the whole request before any model is asked                                                   | ✅     |
| APP-TABLES-FIELD-AI-REVIEW-019 | A share opens a record to read but never the proposal doors: a recipient the row rule hides it from answers 404 on ask and dismiss, whatever her role may update                                               | ✅     |

Records drafted for rows that do not exist yet are the page action `openAiDrafts` ([ai-drafts.md](../../../ai/chat/ai-drafts.md)).

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/ai/ai-review.ts`
- **Wire contract**: `src/domain/models/api/tables/proposals.ts`
- **E2E Spec**: `specs/tables/field-types/ai/ai-review.spec.ts`
- **Decision**: DEC-1569
