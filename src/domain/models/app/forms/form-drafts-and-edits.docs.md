# Form Drafts & Edits

> Let a submitter save a long form and finish it later, and let them correct an answer they already sent.

`saveAndResume` lets a submitter save a long form and finish it later. `editAfterSubmit` lets them correct an answer they already sent.

```yaml
forms:
  - id: 1
    name: grant-application
    title: Community Grant 2026
    submitTo: { table: applications }
    saveAndResume:
      enabled: true
      expiresIn: 14d # the resume link stops working after this
    editAfterSubmit:
      window: 48h # the edit link stops working after this
    fields:
      - { kind: table-field, column: organisation, required: true }
      - { kind: table-field, column: project_summary, required: true }
      - { kind: table-field, column: budget, required: true }
```

## Save and resume

<!-- sovrium:options FormSaveAndResumeSchema -->

The form's page shows a "save and continue later" action. The submitter gives an email address and gets a link that reopens the form with their answers, at the same step. Nothing reaches the table until the form is submitted.

`autosave: true` keeps a signed-in respondent's answers under their account as they type. It needs `access.require`.

:::details What a draft does not keep, and where it is not offered

- Files picked in attachment fields are not kept. A resumed form asks for them again.
- A form placed in a page with `formRef` does not show the action. Link to its own page at `/forms/{name}` instead.
- An expired, used or unknown link opens the form empty, with a notice.
- A client saves a draft with `POST /api/forms/{name}/drafts` and `{ "email": "...", "data": { ... } }`, plus `"step"` on a multi-step form. It answers `201` with the expiry, never the link.
- Each save sends a mail, so saves count against the form's submission rate limits.
- A form without `saveAndResume` answers the drafts endpoint `404`.
- The page a resume link opens sends no referrer, so the next page you open never sees the link.

:::

## Edit after submit

<!-- sovrium:options FormEditAfterSubmitSchema -->

The confirmation shows a private edit link, also returned as `editUrl`. Saving through it updates the same submission and row. Each edit is written to the activity log.

The form's submit automation does not fire again; a table automation on record update does.

:::details When there is no edit link, or it answers 404

- `submitTo.storeSubmission: false` gives no edit link. Keep the submission stored.
- Once `window` has passed, the edit page answers 404, as it does for a link that never existed.
- A file already sent is kept when the edit picks no new one.
- A client saves an edit with `PUT /api/forms/{name}/submissions/edit/<token>`.
- The edit page sends no referrer, so the next page you open never sees the link.

:::
