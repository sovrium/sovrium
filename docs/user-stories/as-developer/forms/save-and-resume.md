# Save and Resume

> **Feature Area**: Forms — Partial save behind a token, resumed from a link sent by email
> **Schema**: `src/domain/models/app/forms/save-and-resume.ts`
> **E2E Specs**: `specs/forms/save-and-resume.spec.ts`

## US-FORMS-SAVE-AND-RESUME: Save a Long Form and Finish It Later

**As a** developer publishing a long form (a grant application, an onboarding questionnaire),
**I want to** declare `saveAndResume: { enabled, expiresIn }` on a form —
**so that** a submitter can keep a half-filled answer and reopen it later from a link mailed to them, instead of losing an evening's work or giving up.

### Overview

With `enabled: true` the form shows a "save and continue later" action. `POST /api/forms/{name}/drafts` with `{ email, data }` stores the answers as a ledger row in status `draft` — nothing is validated, nothing reaches the bound table, no automation fires — and mails a resume link `/forms/{name}?resume=<token>` to the address. The token travels only in that mail and is stored only as a hash. Opening the link reopens the form with the saved answers; submitting with `?resume=<token>` consumes the draft. A link older than `expiresIn` (default `30d`), already used, or never issued opens the form empty with the same notice. Attachment files are not part of a draft. Erasing an account deletes the drafts saved under its address.

### Configuration

```yaml
forms:
  - id: 1
    name: grant-application
    title: Community Grant 2026
    submitTo: { table: applications }
    saveAndResume:
      enabled: true
      expiresIn: 14d
    fields:
      - { kind: table-field, column: organisation, required: true }
      - { kind: table-field, column: project_summary, required: true }
      - { kind: table-field, column: budget, required: true }
```

### Every Layout, And Every Device (AC009 to AC017)

A long form is rarely a single page: a grant application has steps, an onboarding questionnaire asks one question at a time. The mailed link works on each:

- **Multi-step and one-question forms** offer "Save and continue later" on every step. The draft records the step it was saved on, and the link reopens the form at that step with every answer kept, those of earlier steps included. The link stays single-use: once the form is submitted it reopens nothing.
- **`autosave: true`** keeps a signed-in respondent's answers as she types, under her account, with no button and no mail. The form reopens with them on any device where her account signs in, with a notice saying the saved answers were restored. No address carries the draft; another account opens the form empty. Submitting consumes it. It is part of the account's data export, and erasing the account erases it with every other ledger row of that account. A script replaying the save is held to 120 saves per account and form in a minute, past which it is answered `429`; a person typing stays far under it.

```yaml
forms:
  - id: 2
    name: member-onboarding
    title: Member onboarding
    submitTo: { table: members }
    access: { require: authenticated }
    layout: multi-step
    saveAndResume:
      enabled: true
      autosave: true
      expiresIn: 30d
    steps:
      - { id: about-you, title: About you, fields: [full_name, company] }
      - { id: your-goals, title: Your goals, fields: [goals] }
    fields:
      - { kind: table-field, column: full_name, required: true }
      - { kind: table-field, column: company }
      - { kind: table-field, column: goals, required: true }
```

`autosave` needs an account to key the draft to: on a form everyone may answer it is refused when the config is read.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                                                                                                            | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-FORMS-SAVE-RESUME-001        | A form with `saveAndResume.enabled` shows a "save and continue later" action beside its submit button; a form without the block shows only the submit button                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-SAVE-RESUME-002        | Saving a half-filled form returns `201` with `expiresAt` and no token, mails a resume link to the given address, and keeps the answers in one `draft` ledger row without writing the bound table                                                                                                                                                                                     | ✅     |
| APP-FORMS-SAVE-RESUME-003        | Opening the resume link, with no session, reopens the form with the saved answers in their inputs and the unsaved ones empty                                                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-SAVE-RESUME-004        | Submitting with `?resume=<token>` creates the record once and consumes the draft; the same link then opens the form empty with the "saved answers are no longer available" notice                                                                                                                                                                                                    | ✅     |
| APP-FORMS-SAVE-RESUME-005        | A link older than `expiresIn` and a never-issued token open the same empty form with the same notice, and the expired draft is deleted                                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-SAVE-RESUME-006        | The resume token is stored only as a hash: the token from the mail appears nowhere in the draft row                                                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-SAVE-RESUME-007        | A form without `saveAndResume` answers `404` to a draft request and keeps nothing                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-SAVE-RESUME-008        | Erasing an account deletes the drafts saved under its address and keeps the drafts of other addresses                                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-SAVE-RESUME-009        | A multi-step form with `saveAndResume.enabled` offers "Save and continue later" on each step; saving on the second step mails a link that reopens the form, with no session, at that step with its answer filled in and the first step's answers kept                                                                                                                                | ✅     |
| APP-FORMS-SAVE-RESUME-010        | A one-question form with `saveAndResume.enabled` offers the action on each question, and the mailed link reopens it at the question it was saved on with the earlier answers kept                                                                                                                                                                                                    | ✅     |
| APP-FORMS-SAVE-RESUME-011        | Once a multi-step form is submitted through its resume link, the same link reopens the form at its first step, empty, with the "saved answers are no longer available" notice; a link issued for one form reopens nothing on another                                                                                                                                                 | ✅     |
| APP-FORMS-SAVE-RESUME-012        | With `autosave: true`, answers a signed-in respondent types are kept without pressing anything, and the same account opening the form from another browser that shares none of the first one's storage finds them filled in, with a notice that they were restored                                                                                                                   | ✅     |
| APP-FORMS-SAVE-RESUME-013        | An autosaved draft belongs to its account: another signed-in account opens the same form empty, and once the owner submits, the form opens empty for her too                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-SAVE-RESUME-014        | `autosave: true` on a form everyone may answer is refused when the config is read, the message naming the form; behind a sign-in it validates                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-SAVE-RESUME-015        | Past 120 autosaves of one account on one form within a minute, the next is answered `429` with `Retry-After`, and another account on the same form still autosaves                                                                                                                                                                                                                   | ✅     |
| APP-FORMS-SAVE-RESUME-016        | An autosaved draft is part of its account's data export: `GET /api/account/export` lists it among `formSubmissions` with status `draft` and the answers it holds                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-SAVE-RESUME-017        | Once an account is erased (its erasure scheduled, the grace period passed and the sweep run), no submission-ledger row of that account remains, its autosaved draft and its submitted answers alike, while another account's draft is kept                                                                                                                                           | ✅     |
| APP-FORMS-SAVE-RESUME-018        | An autosaved draft of a form asking a matrix and a ranking reopens, in a new session of the same account, with each statement answered and the options in the order she left them, the ranking still counted as answered                                                                                                                                                             | ✅     |
| APP-FORMS-SAVE-RESUME-019        | The save toggle carries `aria-expanded`; an empty address is refused in the browser on the field, a refused save is an alert on the field, and once the link is sent the focus moves to the message                                                                                                                                                                                  | ✅     |
| APP-FORMS-SAVE-RESUME-020        | An answer typed less than the pause before the page is hidden, or before it is closed, still reaches the autosaved draft                                                                                                                                                                                                                                                             | ✅     |
| APP-FORMS-SAVE-RESUME-021        | The page a resume link opens, and the page an unknown or spent link opens, are served with `Referrer-Policy: no-referrer`, so the next page the submitter opens never learns the link; the same form opened without a link keeps the app's usual policy. Sent without JavaScript, the resumed form still comes back to the form, at an address that no longer carries the spent link | ✅     |
| APP-FORMS-SAVE-RESUME-REGRESSION | An applicant saves a half-filled form, reopens it from the mailed link, submits it, and the link then reopens nothing                                                                                                                                                                                                                                                                | ✅     |

### Limits

- An autosave already on its way when the page closes carries the answers of the moment it was sent; a change made during that request is sent once it returns, which a closed page never sees, so that last change is lost.

### Implementation References

- **Schema**: `src/domain/models/app/forms/save-and-resume.ts` (re-exported by `src/domain/models/app/forms/index.ts`)
- **E2E Specs**: `specs/forms/save-and-resume.spec.ts`
- **Manual**: `src/domain/models/app/forms/form-drafts-and-edits.docs.md`
- **Runtime**: `POST /api/forms/{name}/drafts` and the resume page (`src/presentation/api/forms/access-link-handlers.ts`), `src/application/use-cases/forms/save-form-draft.ts`, `open-form-access-link.ts`, `submit-form-access-links.ts` (consume on submit), `purge-expired-form-drafts.ts` with its hourly sweep (`src/infrastructure/scheduling/register-form-draft-expiry.ts`), and account erasure (`src/infrastructure/database/account-purge-form-submissions.ts`). The token is issued and hashed in `src/infrastructure/forms/access-token.ts`; the ledger column is `access_token_hash`.
- **Scope note**: a `formRef`-embedded form does not offer the action.
- **Renderer (every layout)**: `src/presentation/render/forms/form-save-for-later-labels.ts` (`saveForLaterOffer`), `form-renderer-multi-step.tsx` and `form-renderer-one-question.tsx`; the draft request carries the step it was saved on
- **Schema (autosave)**: `src/domain/models/app/forms/save-and-resume.ts` — `autosave`; the public-form refusal is a check in `src/domain/models/app/forms/form.ts`

### Implementation Notes

- **Storage**: a draft is a `system.form_submissions` row in status `draft`, its address in `guest_email`, its token hash in the row; the expiry is measured from `submitted_at`. Draft rows must stay out of everything that reads submissions — `maxSubmissions` counts, analytics, the console inbox and exports.
- **Mail**: sent through the configured mail transport, like the auth mails; the link is absolute on the app's base URL.
- **GDPR**: drafts are personal data keyed by address; the account purge deletes them, and expired drafts are swept.
- **Inspiration**: Gravity Forms "Save and Continue" (resume link by email, 30-day expiry), Jotform "Save and continue later", Typeform partial responses. Sovrium keeps the token single-use and hashed, and the draft out of the bound table until submission.
