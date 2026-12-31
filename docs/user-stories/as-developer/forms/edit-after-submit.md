# Edit After Submit

> **Feature Area**: Forms — A time-limited private link letting a submitter change a submission
> **Schema**: `src/domain/models/app/forms/edit-after-submit.ts`
> **E2E Specs**: `specs/forms/edit-after-submit.spec.ts`

## US-FORMS-EDIT-AFTER-SUBMIT: Correct a Submission Already Sent

**As a** developer running registrations or applications,
**I want to** declare `editAfterSubmit: { window }` on a form —
**so that** a submitter who picked the wrong option can correct it themselves within a stated time, instead of emailing the organiser to edit the record by hand.

### Overview

A successful submission to such a form answers with an `editUrl` (`/forms/{name}/edit/<token>`), also offered on the success page. Opening it reopens the form with the submitted answers; `PUT /api/forms/{name}/submissions/edit/<token>` updates the same ledger row and the same bound-table row, under the same validation as the first submission. The window is measured from the submission's `submitted_at`; past it, and for a token never issued, the page and the endpoint answer `404`. Each edit leaves an `update` entry in the activity log naming the fields it changed. The form's submit automation does not fire again; a record-update automation on the bound table does.

### Configuration

```yaml
forms:
  - id: 1
    name: summit-registration
    title: Open Data Summit — Registration
    submitTo: { table: registrations }
    editAfterSubmit:
      window: 48h
    fields:
      - { kind: table-field, column: attendee, required: true }
      - { kind: table-field, column: email, required: true }
      - { kind: table-field, column: workshop, required: true }
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                              | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-EDIT-AFTER-SUBMIT-001        | A submission to a form with `editAfterSubmit` answers with an `editUrl` under the form's path, also shown on the success page; a form without the block returns none                                                                                                   | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-002        | Opening the edit link, with no session, reopens the form with every submitted answer in its input                                                                                                                                                                      | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-003        | Saving an edit answers `200` with the same submission id and updates the same record and the same ledger row; no second record or row is created                                                                                                                       | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-004        | An edit is validated like a first submission; a refused edit answers `400` `validation_failed` naming the field and changes nothing                                                                                                                                    | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-005        | Once `window` has passed since the submission, the edit page and the edit endpoint answer `404`, byte for byte like a token that was never issued, and nothing changes                                                                                                 | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-006        | Every edit leaves one `update` entry in the activity log for the record, whose changes name the edited fields and not the untouched ones                                                                                                                               | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-007        | An edit does not fire the form's submit automation again, while a record-update automation on the bound table does fire                                                                                                                                                | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-008        | On a form with `availability.maxSubmissions`, saving an edit through the edit link updates the record the submission wrote, and the stored submission names that record                                                                                                | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-009        | An edit moving an answer the form's mapping files into a link column to a row the submitter may not read is answered exactly as an edit naming a missing row, and the record keeps its link                                                                            | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-010        | A link question answers the same way on the first submission and on the edit, even to a visitor who cannot read the linked table: a row the form offers is accepted, and a row it does not offer gets exactly the answer a missing row gets                            | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-011        | A question the mapping files into a link draws no list, so it accepts any row the form could offer, on the first submission and on the edit alike; a missing row is refused the same way on both, and the linked row's name never reaches a visitor who cannot read it | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-012        | The edit page is served with `Referrer-Policy: no-referrer`, so the next page the submitter opens never learns the link; an edit sent from it without JavaScript comes back to the edit page, which sends no referrer either, and the record holds the edit            | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-013        | An edit that leaves a file question alone saves the other answers, whatever the office has done with the file since: its field keeps what the office left there, and the submission no longer lists a file that is gone                                                | ✅     |
| APP-FORMS-EDIT-AFTER-SUBMIT-REGRESSION | An attendee registers, reopens the edit link, switches workshop, and the link closes once the window has passed                                                                                                                                                        | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/forms/edit-after-submit.ts` (re-exported by `src/domain/models/app/forms/index.ts`)
- **E2E Specs**: `specs/forms/edit-after-submit.spec.ts`
- **Manual**: `src/domain/models/app/forms/form-drafts-and-edits.docs.md`
- **Runtime**: the edit page and `PUT`/`POST /api/forms/{name}/submissions/edit/<token>` (`src/presentation/api/forms/access-link-handlers.ts`), `src/application/use-cases/forms/edit-form-submission.ts` (through `updateRecordWithSideEffects`, whose `auditContext` records only the changed fields), and the post-submit link (`src/presentation/render/forms/form-runtime-edit-link.ts`).

### Implementation Notes

- **Files** (DEC-2099, point 14): an edit writes only the answers she changed. A file question left alone leaves the record's field as the office made it, and still counts as answered.
- **Token**: random, single-purpose, stored only as a hash on the ledger row; the link is the only key. Anyone holding it may edit within the window, which is the trade-off every edit-link product makes; a form needing identity should require sign-in.
- **Access**: the form's `access` rule and field permissions apply to the edit exactly as to the first submission.
- **Links**: a link answer is judged by one rule on both doors: the rows the form offers its submitter (its option source and filter, the column's selection, under the linked table's row-level read rule for her). The form reads those rows with its own authority, so whether she could read the linked table through the records API is not asked, on either door. A row outside that set and a row that does not exist get the same answer.
- **Inspiration**: Jotform "Allow editing after submission", Google Forms "Allow response editing", Microsoft Forms. Sovrium adds the explicit window and the audit entry.
