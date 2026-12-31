# Submission Authorship

> **Feature Area**: Forms — bound-table write carries the authenticated submitter's authorship
> **Schema**: `src/domain/models/app/forms/submit-to.ts`, `src/domain/models/app/tables/fields/field-types/user/created-by-field.ts`

## US-FORMS-SUBMISSION-AUTHORSHIP: Form submissions carry submitter authorship

**As a** developer,
**I want to** have a form's bound-table write populate `created-by` columns with the **authenticated submitter's** user id (for both the literal `created_by` and a custom-named
`created-by` field),
**so that** intake forms produce complete, attributable rows instead of writing NULL into a NOT-NULL authorship column and failing the submission outright.

### Overview

When a form declares `submitTo.table`, `submitFormProgram`
(`src/application/use-cases/forms/submit-form.ts`) writes the bound-table row through `createRecordProgram`, in the session of the person who submits. Two things follow:

1. **The literal `created_by` holds the submitter's id.**

2. **So does every field of type `created-by`, whatever its name** (`author`, for instance).

Both columns are generated `TEXT NOT NULL`, so a row is never stored without its author.

### Configuration

```yaml
auth:
  strategies: [{ type: emailAndPassword }]

tables:
  - name: applications
    fields:
      - { name: company, type: single-line-text, required: true }
      # literal authorship column (TEXT NOT NULL)
      - { name: created_by, type: created-by }
      # custom-named authorship column (TEXT NOT NULL) — must also be populated
      - { name: author, type: created-by }

forms:
  - name: apply
    title: Apply
    access: { require: authenticated }
    submitTo: { table: applications }
    fields:
      - { kind: table-field, column: company, required: true }
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                            | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-153                                | Authenticated form submission populates the literal `created_by` column with the submitter's id                                                                                                                                                      | ✅     |
| APP-FORMS-154                                | Authenticated form submission populates a custom-named `created-by` field with the submitter's id                                                                                                                                                    | ✅     |
| APP-FORMS-207                                | An anonymous submission to a public form over a table with `created-by` fields answers 201 and every `created-by` column reads `system`                                                                                                              | ✅     |
| APP-FORMS-655                                | A form whose questions are bound to `created_at` and `deleted_at` declared as datetimes is refused at start, naming the form, each field and to write a date field of the author's own; bound to such fields, the dates the visitor types are stored | ✅     |
| APP-FORMS-656                                | A form with a question bound to a `deleted-at` field is refused at start, naming the form, the field and to write a date field of the author's own; the table may still declare the `deleted-at` field                                               | ✅     |
| APP-FORMS-SUBMISSION-AUTHORSHIP-REGRESSION-2 | An anonymous submission into a table with `created-by` fields is authored by the system actor                                                                                                                                                        | ✅     |

### Anonymous submissions

The criteria above cover a signed-in submitter. A **public** form — one with no `access` block — has none.

**Decision**: an anonymous submission is a write the system makes on a visitor's behalf, so it is authored by the system actor — `created_by = 'system'` on every `created-by` column, literal or custom-named. An automation fired by the same submission writes the same author when it creates a record. Authorship columns carry no foreign key to the user table, so the sentinel is a valid value; the activity-log `user_id` column, which does reference it, keeps storing NULL for the same write (see `US-FORMS-SUBMISSION-STORAGE`, `APP-FORMS-208`).

### Implementation References

- **Bound-table write**: `src/application/use-cases/forms/submit-form.ts` (`persistSubmission`), in a submitter-scoped session.
- **Authorship injection**: `src/infrastructure/database/table-queries/mutation-helpers/authorship-helpers.ts` (`injectCreateAuthorship`) — populates any `created-by`-typed field by name, not only the literal `created_by`.
- **Created-by field**: `src/domain/models/app/tables/fields/field-types/user/created-by-field.ts`
- **Anonymous branch**: `writeBoundTableRecord` in `src/application/use-cases/forms/submit-form.ts` — `buildSystemSession()` + `buildCreateAuthorshipOverrides(app.tables, tableName, SYSTEM_USER_ID)`, the shape `src/application/use-cases/automations/action-handlers/record/record.ts` uses.
