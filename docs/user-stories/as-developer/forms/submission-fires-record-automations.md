# Submission Fires Record Automations

> **Feature Area**: Forms — Submission side-effects / automations integration
> **Schema**: `src/domain/models/app/forms/submit-to.ts`, `src/domain/models/app/automations/` (`record`-trigger)
> **API Routes**: `POST /api/forms/:name/submissions`
> **E2E Specs**: `specs/forms/submission-fires-record-automations.spec.ts`

---

## Overview

A record created through the **records-API direct create path** fires the bound table's `record` / `create` automations: the route handler (`src/presentation/api/tables/record-write-handlers.ts`, `buildCreateRecordProgram`) taps `triggerRecordEventAutomations({ event: 'create', ... })` onto `createRecordProgram` after the row commits.

A record created through a **form submission** (`POST /api/forms/:name/submissions`) writes the bound-table row via the same `createRecordProgram`, and fires the same `record` / `create` automations, beside the **form-submission** triggers (`triggerFormSubmissionAutomations`).

---

## US-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS: Form submissions fire the bound table's record-create automations

**As a** developer,
**I want to** have a form submission that creates a row in its bound `submitTo.table` fire that table's `record` / `create` automations — exactly as a direct `POST /api/tables/<table>/records` create does,
**so that** record-derived workflows (snapshots, derived rollups, notifications, downstream record writes) trigger consistently no matter whether the row entered the table via the records-API or via a form.

### Behavior

When a form submission creates a row in `submitTo.table`, the bound table's `record` / `create` automations fire **once**, **after the bound-table row is persisted** (and, per the dual-write contract, after the ledger row commits — matching the form-trigger ordering), with the same trigger payload shape a direct API create produces (`trigger.data.record` carries the created row including its `id`). Properties:

- Fires exactly once per created row (no duplication with the form-submission trigger family; the two trigger types are independent and both fire for a submission that has both a `record/create` automation on the bound table and a `form` automation on the form).
- Does NOT fire when `submitTo.table` is unset (a form routing only to an automation or only to the ledger has no bound-table create event).
- An automation invocation failure follows the existing record-trigger fire-and-forget semantics (it never rolls back the submission, mirroring `APP-FORMS-054`).
- The submission answers once its rows are committed: the bound table's record automations run in the background, so the page's `onSuccess` (a redirect, a success page) fires right after the write, not after the run. A recorded form transcribed by a 30-second `ai/transcribe` run therefore confirms at once, and the transcript reaches the record when the run ends (`APP-FORMS-317`, `APP-FORMS-318`).

### Worked Pattern: a Recorded Form Gets Its Transcript

This is the documented way to put a transcript on a form-created record — there is no transcript field type. The form records audio into an attachment column ([file-uploads.md](./file-uploads.md), `recordAudio`); the bound table's record-created automation transcribes it and writes the text back:

```yaml
automations:
  - name: transcrire-compte-rendu
    trigger: { type: record, table: comptes_rendus, events: [create] }
    actions:
      - name: transcrire
        type: ai
        operator: transcribe
        props:
          source: '{{trigger.data.record.enregistrement}}'
          language: fr
      - name: enregistrerTexte
        type: record
        operator: update
        props:
          table: comptes_rendus
          data: { transcription: '{{steps.transcrire.text}}' }
          filter:
            conditions: [{ field: id, operator: equals, value: '{{trigger.data.record.id}}' }]
```

### Acceptance Criteria

| Spec ID                                                    | Criterion                                                                                                                                                                                | Status |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-160                                              | A form submission that creates a bound-table row fires that table's `record` / `create` automation (observable side-effect row written)                                                  | ✅     |
| APP-FORMS-161                                              | The bound table's `record` / `create` automation fires exactly once per form-created row (one persisted automation run)                                                                  | ✅     |
| APP-FORMS-162                                              | The `record` / `create` automation receives the created row in `trigger.data.record` (a templated field value from the new row is propagated)                                            | ✅     |
| APP-FORMS-163                                              | Both the bound table's `record` / `create` automation AND a `form`-trigger automation fire for the same submission (independent trigger families)                                        | ✅     |
| APP-FORMS-188                                              | A form recording submitted to a table ends with its transcript in the same record, written by a record-created `ai/transcribe` then `record/update` automation                           | ✅     |
| APP-FORMS-317                                              | A form submission answers `201` within seconds while the bound table's record automation it started runs for twenty seconds, and the run completes afterwards                            | ✅     |
| APP-FORMS-318                                              | A hosted form whose `onSuccess` redirects takes the visitor to the next page as soon as the submission is written, before the bound table's twenty-second record automation has finished | ✅     |
| APP-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS-REGRESSION   | Full form-create record-automation lifecycle: form submission fires the bound table's record-create automation with the created-row payload                                              | ✅     |
| APP-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS-REGRESSION-2 | A recorded form submission is transcribed onto its own record                                                                                                                            | [ ]    |
| APP-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS-REGRESSION-3 | A form submission and a hosted form's redirect both happen before the slow record automation they started finishes                                                                       | ✅     |

### Implementation References

- **Form submit path**: `src/application/use-cases/forms/submit-form.ts` (`writeBoundTableRecord` / `persistSubmission` — after the bound-table row commits, it calls `triggerRecordEventAutomations({ app, tableName, event: 'create', record: { id, ...fields }, processEnv, userId: submitterUserId })` for the bound `submitTo.table`, mirroring `buildCreateRecordProgram` in `record-write-handlers.ts`)
- **Record-event dispatcher**: `src/application/use-cases/automations/trigger-record-event.ts` (`triggerRecordEventAutomations`)
- **Reference**: `src/presentation/api/tables/record-write-handlers.ts` (`buildCreateRecordProgram` — direct-create tap)
- **Related**: [submission-storage.md](./submission-storage.md) — dual-write bound-table + ledger behavior
- **Related**: [../automations/triggers/record.md](../automations/triggers/record.md) — record trigger family
- **Related**: [../automations/triggers/form.md](../automations/triggers/form.md) — form trigger family (independent)
- **Related**: [../automations/actions/ai.md](../automations/actions/ai.md) — the `ai/transcribe` step the worked pattern uses

---

## Coverage Summary

| User Story                                   | Title                                                             | Spec Count | Status  |
| -------------------------------------------- | ----------------------------------------------------------------- | ---------- | ------- |
| US-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS | Form submissions fire the bound table's record-create automations | 7          | Partial |
| **Total**                                    |                                                                   | **7**      |         |
