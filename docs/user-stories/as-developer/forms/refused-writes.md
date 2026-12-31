# On Error: What a Form Shows When Its Table Refuses the Write

> **Feature Area**: Forms — Post-submit behavior
> **Schema**: `src/domain/models/app/forms/on-error.ts`
> **Origin**: split out of [On Success and On Error](onsuccess-and-onerror.md), which is at its fifty-criterion cap; the spec ids keep the `APP-FORMS-` sequence. Decision: DEC-1654.

---

## US-FORMS-REFUSED-WRITES: A Refused Write Speaks in the Author's Words

**As a** developer,
**I want to** have the `onError` message I wrote shown when the table my form writes refuses the row for a reason no single answer explains,
**so that** the person filling in the form reads what to change in my words, not a generic sentence, and does not have to type her answers again.

### Behaviour

A table can refuse a row for a reason the engine cannot pin on one field: a check constraint over a trimmed length, a rule combining several columns. The engine then names no field, keeps the database's own text out of the answer, and refuses the write with `422` and its generic sentence, "The submission could not be stored." Nothing is stored.

A form that declares an `onError` message has written the words for exactly that case, so the form shows them in place of the generic sentence, as the `onError` documentation promises for a write that was rejected. The answers the visitor typed stay in their fields. A form that declares no `onError` message keeps showing the generic sentence.

```yaml
tables:
  - name: notes
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
    constraints:
      - { name: chk_notes_title_10, check: 'length(trim(title)) >= 10' }
forms:
  - name: new-note
    submitTo: { table: notes }
    fields:
      - { kind: table-field, column: title, label: Title, required: true }
    onError: { type: message, message: 'A note title needs at least 10 characters.' }
```

A refusal the engine names for itself keeps its own words, which an author rewords per language with `sovrium.form.<key>`: a field refused under its label (a required answer, a value already taken, a format), a closed or not-yet-open form, a submission limit, a rate limit, a booked time. Those reasons say something the author's single message cannot. The JSON answer is unchanged: `422` with `error: submission_invalid` and the generic sentence, which never carries the constraint's name or the database's text.

The same holds when the write fails for a reason that has nothing to do with the answers: the database is unreachable, or the engine's own submission log is missing. Any failure the engine has no specific words for answers `422` with the generic sentence, as JSON and as the error page of a native post. The failure's own text (a table name, a query, a driver or network message) goes to the server log only.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                               | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-646                       | A submission a table check constraint refuses, naming no field, shows the `onError` message the form declares instead of the generic refusal, keeps the typed answer and stores nothing | ✅     |
| APP-FORMS-650                       | A submission the engine cannot record for a reason outside the table answers 422 with the generic sentence and none of the failure's own text, to a JSON client and to a native post    | ✅     |
| APP-FORMS-REFUSED-WRITES-REGRESSION | A colleague whose note the table refuses reads the form's own words and keeps her answer                                                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/forms/on-error.ts`
- **Refusal answer**: `src/presentation/api/forms/submission-responses.ts`
- **Runtime**: `src/presentation/render/forms/form-runtime-submit.ts`
- **E2E Spec**: `specs/forms/refused-writes.spec.ts`

---

## Coverage Summary

| User Story              | Title                                        | Spec Count | Status   |
| ----------------------- | -------------------------------------------- | ---------- | -------- |
| US-FORMS-REFUSED-WRITES | A Refused Write Speaks in the Author's Words | 2          | Complete |
| **Total**               |                                              | **2**      |          |
