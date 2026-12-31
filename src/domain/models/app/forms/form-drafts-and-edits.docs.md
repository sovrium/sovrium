# Form Drafts & Edits

> Let a submitter save a long form and finish it later, and let them correct an answer they already sent.

Use when the person asks: "let applicants save and finish the application later", "people should be able to correct their answer", "keep my answers as I type".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: applications
    fields:
      - { id: 1, name: organisation, type: single-line-text }
      - { id: 2, name: project_summary, type: long-text }
forms:
  - id: 1
    name: grant-application
    title: Community Grant 2026
    submitTo: { table: applications }
    saveAndResume: { enabled: true, expiresIn: 14d } # the resume link stops working after this
    editAfterSubmit: { window: 48h } # the edit link stops working after this
    fields:
      - { kind: table-field, column: organisation, required: true }
      - { kind: table-field, column: project_summary, required: true }
```

<!-- sovrium:options FormSaveAndResumeSchema -->

<!-- sovrium:options FormEditAfterSubmitSchema -->

## Constraints on drafts

- The form's page shows a "save and continue later" action: the submitter gives an email and gets a link that reopens the form with her answers, at the same step. Nothing reaches the table until the form is submitted.
- Not offered while the app has no SMTP: the way back is a link sent by email.
- `autosave: true` keeps a signed-in respondent's answers under her account as she types. It needs `access.require`.
- Files picked in attachment fields are not kept; a resumed form asks for them again.
- A file over its field's size is refused with `413` on a draft and an autosave too.
- A form placed with `formRef` does not show the action: link to `/forms/{name}`.
- An expired, used or unknown link opens the form empty, with a notice.
- `POST /api/forms/{name}/drafts` with `{ "email": "...", "data": { ... } }`, plus `"step"` on a multi-step form, answers `201` with the expiry, never the link. Without `saveAndResume` it answers `404`.
- Each save sends a mail, so saves count against the form's submission rate limits.
- The page a resume link opens sends no referrer.

## Constraints on edits

- The confirmation shows a private edit link, also returned as `editUrl`. Saving through it updates the same submission and row; each edit goes to the activity log.
- The form's submit automation does not fire again; a table automation on record update does.
- `submitTo.storeSubmission: false` gives no edit link.
- Past `window`, the edit page answers `404`, as for a link that never existed.
- A file question left alone on an edit changes nothing: the record keeps the file it holds, or stays empty if someone cleared it.
- A client saves an edit with `PUT /api/forms/{name}/submissions/edit/<token>`. The edit page sends no referrer.

## Prove it live

Submit `/forms/grant-application`: the confirmation shows an edit link that reopens the answers for 48 hours.
