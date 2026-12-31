# Classification Labels

> **Feature Area**: Forms - Display and governance
> **Schema**: `src/domain/models/app/forms/classification.ts` (`FormClassificationSchema`), `src/domain/models/api/admin/forms/list.ts` (`formAdminItemSchema.classification`), `src/domain/models/api/admin/forms/submissions-list.ts` (`formSubmissionSchema.classification`)
> **Decision**: DEC-1546 points 5 to 9.

---

## US-FORMS-CLASSIFICATION: A Form Carries a Classification Label Its Respondents Read and Its Answers Keep

**As a** developer building a form that collects sensitive answers (an incident report, a health declaration, an appraisal),
**I want to** give the form a classification label such as Confidential or Internal, with a sentence saying who reads the answers, shown wherever the form is answered and kept with each answer it accepts,
**so that** the respondent knows how her answers are handled before she gives them, and the people reading the answers later know under which label they were collected, as a Microsoft Forms form carrying an organisation's classification label shows it to its respondents.

### Behaviour

```yaml
tables:
  - id: 1
    name: incident_reports
    fields:
      - { id: 1, name: email, type: email, required: true }
      - { id: 2, name: what_happened, type: long-text, required: true }
      - { id: 3, name: classification, type: single-line-text }
forms:
  - id: 1
    name: incident-report
    title: Report an incident
    path: /report-incident
    submitTo: { table: incident_reports }
    fields:
      - { kind: table-field, column: email, label: Your email, required: true }
      - { kind: table-field, column: what_happened, label: What happened?, required: true }
    classification:
      label: Confidential
      description: Answers are read by the people team only and deleted after a year.
      column: classification
```

- **Where it is read.** The form's own page, at `/forms/{name}`, at its `path` and with `?embed=true`, draws a region named « Classification » before the first question, holding the label and, when declared, the sentence. A page placing the form with `formRef` draws the same region inside the placed form, and so does the page the embed launcher opens in its frame on another site. A form without `classification` draws no such region.
- **Written as text.** The label (1 to 60 characters) and the sentence (up to 500) are written as text: markup in them is shown as typed and never creates an element.
- **Translated.** Either may be a `$t:` key; the respondent reads it in her language.
- **Kept with each answer.** When the form accepts a submission, the submission ledger keeps the label as the form carried it at that moment, in the app's default language (a `$t:` key resolved in the default language), so a later change of the label does not rewrite earlier answers, and a submission accepted before the label was declared carries none. The console's submission list and detail carry it as `classification`, and the export (CSV, JSON, XLSX) carries a `classification` column.
- **In the form's table.** With `classification.column`, the server writes the same label into that column of each row the form writes; a value the browser sends for it is ignored. Without it, the row carries nothing and the ledger holds the label.
- **In the console.** The console's form read (`GET /api/admin/forms/{name}`) carries `classification: { label, description }` in the caller's console language; the console's form page shows it beside the form's title.

**Refused when the config is read** (`sovrium validate` and `start` alike):

- « Form '{form}': classification.column '{column}' is not a column of table '{table}' »
- « Form '{form}': classification.column '{column}' must be a single-line text column; it is {type} »
- « Form '{form}': classification.column '{column}' is written by question '{question}'; the label is written by the server only »
- « Form '{form}': classification.column needs submitTo.table; the form writes no table »

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                             | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-CLASSIFICATION-001        | The form's own page, at its canonical address, at its `path` and with `?embed=true`, shows the label and its sentence in a region named Classification before the first question, and a form without one shows no such region         | ✅     |
| APP-FORMS-CLASSIFICATION-002        | A page placing the form with `formRef`, and the frame the embed launcher opens on another site, show the label and its sentence inside the form                                                                                       | ✅     |
| APP-FORMS-CLASSIFICATION-003        | A label and a sentence given as translation keys are read in the respondent's language, while her answer keeps the label in the app's default language, in the form's table and on the ledger                                         | ✅     |
| APP-FORMS-CLASSIFICATION-004        | Each submission keeps the label the form carried when it was accepted: the console's submission list and the CSV export carry it, and a submission accepted before the label was declared carries none                                | ✅     |
| APP-FORMS-CLASSIFICATION-005        | With `classification.column`, the server writes the label into that column of each row the form writes, and a value the client sends for it is ignored                                                                                | ✅     |
| APP-FORMS-CLASSIFICATION-006        | The console's form read carries the label and its sentence in the caller's console language, and an unlabelled form carries none                                                                                                      | ✅     |
| APP-FORMS-CLASSIFICATION-007        | A `classification.column` that is not a column of the form's table, is not a single-line text column, is written by a question, or sits on a form writing no table is refused when the config is read, naming the form and the column | ✅     |
| APP-FORMS-CLASSIFICATION-008        | A label and a sentence holding markup are shown as text, and no element of them is created or run                                                                                                                                     | ✅     |
| APP-FORMS-CLASSIFICATION-REGRESSION | The people team classifies its incident report, every respondent reads the label, and each answer keeps it                                                                                                                            | ✅     |

### Inspiration

Microsoft Forms shows a form's classification label, chosen from the labels an organisation publishes, to everyone who answers it. Sovrium has no organisation-wide catalogue outside the app: the label is declared on the form, read by the respondent, and kept with every answer, on the ledger and in a column of the table when one is named.

### Out of Scope

- A catalogue of labels shared by every form of an organisation, published from outside the app.
- Policies attached to a label: encrypting, expiring or restricting answers because of it. The label informs; the form's `access`, the table's `permissions` and the data retention settings decide.
- A label per question.

### Implementation References

- **Schema**: `src/domain/models/app/forms/classification.ts`; the wire contracts in `src/domain/models/api/admin/forms/list.ts` and `src/domain/models/api/admin/forms/submissions-list.ts`
- **Renderer**: the form's page and the placed form (`src/presentation/render/forms/`), one region drawn once for both
- **Ledger**: a `classification` column on `system.form_submissions`, PostgreSQL and SQLite, written at acceptance
- **Export**: the submissions export adds the column
- **Validation**: `src/domain/models/app/forms/forms-validation.ts`
- **Console page**: `src/admin/config/` (the form page draws `classification` from the form read)
- **Decision**: DEC-1546 points 5 to 9
- **E2E Spec**: `specs/forms/classification.spec.ts`

- **Related**: [display.md](./display.md), [submission-storage.md](./submission-storage.md)

---

## Coverage Summary

| User Story              | Title                                                                           | Spec Count | Status   |
| ----------------------- | ------------------------------------------------------------------------------- | ---------- | -------- |
| US-FORMS-CLASSIFICATION | A Form Carries a Classification Label Its Respondents Read and Its Answers Keep | 9          | Complete |
| **Total**               |                                                                                 | **9**      |          |
