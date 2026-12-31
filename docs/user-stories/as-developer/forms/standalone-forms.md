# Standalone Forms

> **Feature Area**: Forms — Top-level `app.forms[]`
> **Schema**: `src/domain/models/app/forms/index.ts`
> **API Routes**: `GET /api/forms`, `GET /api/forms/:name`, `POST /api/forms/:name/submissions`, `GET /api/forms/:name/submissions/:id`

## US-FORMS-STANDALONE-FORMS: Standalone Forms

**As a** developer,
**I want to** declare forms as a top-level `forms[]` array in app config — independently of `pages` — with each form carrying a stable identity (`id`, `name`),
**so that** I can build form-only applications (no pages required), reference forms from page components and automation triggers by name, and replace SaaS form builders (Typeform, Tally, Jotform, Google Forms, Notion Forms, Airtable Forms) with a single configuration-as-code surface.

### Overview

Forms become first-class citizens of the app schema, alongside `tables`, `pages`, and `automations`. A form bundles its destination (`submitTo`), its inputs (`fields[]`), its layout, and its post-submit behavior into a single addressable definition. The same definition powers:

- A standalone HTML page reachable at `/forms/{name}` (and optionally a custom `path`).
- An inline render inside a page via the `type: 'form'` component with `formRef: <name>`.
- An automation trigger via `trigger: { type: form, form: <name> }`.

There is no iframe embed (DEC-264). For when to declare a form here rather than use the page `form` component, see [When to Use Which](./README.md#when-to-use-which).

This story covers the **schema shape and cross-validation** — the rules a config must follow for `forms[]` to validate. Routing, field rendering, conditional logic, multi-step, file uploads, submissions, and `onSuccess` are covered in sibling stories.

### Configuration

A minimal form-only app — no `pages` configured — that captures contact requests into a `leads` table:

```yaml
name: lead-capture
description: Standalone forms — no pages, just forms.

tables:
  - id: 1
    name: leads
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, required: true }
      - { id: 3, name: company, type: single-line-text }

forms:
  - id: 1
    name: contact
    title: Contact Sales
    description: We will get back to you within one business day.
    path: /contact
    submitTo:
      table: leads
    fields:
      - { kind: table-field, column: name, label: Your name }
      - { kind: table-field, column: email, label: Work email }
      - { kind: table-field, column: company, label: Company }
```

A form that routes to an automation only — no table persistence — keeping the submission ledger:

```yaml
automations:
  - name: post-feedback-to-slack
    trigger:
      type: form
      form: feedback # references forms[].name
    actions:
      - name: notifySlack
        type: http
        operator: post
        props:
          connection: slack
          url: $env.SLACK_WEBHOOK_URL
          body: { text: 'New feedback: {{trigger.data.message}}' }

forms:
  - id: 1
    name: feedback
    title: Send Feedback
    submitTo:
      automation: post-feedback-to-slack
      # storeSubmission omitted -> the ledger captures every submission made on the form's own route
    fields:
      - {
          kind: standalone,
          name: message,
          label: Your feedback,
          inputType: long-text,
          required: true,
        }
```

A multi-destination form: write a record AND fire an automation in one submission:

```yaml
forms:
  - id: 2
    name: support
    title: Support Request
    path: /support
    submitTo:
      table: support_tickets
      automation: notify-on-call-engineer
    fields:
      - { kind: table-field, column: subject, required: true }
      - { kind: table-field, column: body, required: true }
      - { kind: table-field, column: email, required: true }
```

A fully-decorated single-page form combining cosmetic display options, named field groups, and per-submitter behavior. `display` controls the form's visual presentation (column count, theme colors, progress bar visibility, submit-button label); `fieldGroups[]` carve the single page into labeled sections in render order; `submitter` governs how the same submitter interacts with the form across multiple sessions:

```yaml
forms:
  - id: 3
    name: job-application
    title: Engineering Application
    description: Tell us about yourself. You can save and resume at any time.
    path: /apply
    submitTo:
      table: applications
      automation: notify-recruiting

    display:
      submitLabel: Submit Application
      theme:
        primaryColor: '#0ea5e9'
        backgroundColor: '#f8fafc'
        borderRadius: '0.5rem'

    fieldGroups:
      - label: About you
        fields: [first_name, last_name, email, phone]
      - label: Your experience
        fields: [years_of_experience, current_role, github_url]
      - label: Why us
        fields: [cover_letter, salary_expectation]

    fields:
      - { kind: table-field, column: first_name, required: true }
      - { kind: table-field, column: last_name, required: true }
      - { kind: table-field, column: email, required: true }
      - { kind: standalone, name: phone, inputType: phone }
      - { kind: standalone, name: years_of_experience, inputType: number, required: true }
      - { kind: table-field, column: current_role }
      - { kind: standalone, name: github_url, inputType: url }
      - { kind: standalone, name: cover_letter, inputType: long-text, required: true }
      - { kind: standalone, name: salary_expectation, inputType: number }
```

### Schema Shape

```typescript
// Sketch — see src/domain/models/app/forms/index.ts
FormSchema = Schema.Struct({
  id: Schema.Number.pipe(Schema.int(), Schema.positive()),
  name: FormNameSchema, // /^[a-z][a-z0-9-]*$/
  title: Schema.String,
  description: Schema.optional(Schema.String),
  path: Schema.optional(FormPathSchema), // covered by public-routes.md
  submitTo: SubmitToSchema, // table? + automation? + storeSubmission?
  fields: Schema.Array(FormFieldSchema).pipe(Schema.minItems(1)),
  // ...layout, steps, fieldGroups, display, access, availability,
  //    antiSpam, prefill, submitter, onSuccess, onError, share
})

SubmitToSchema = Schema.Struct({
  table: Schema.optional(TableNameSchema),
  automation: Schema.optional(AutomationNameSchema),
  mapping: Schema.optional(Schema.Record({ key: String, value: String })),
  storeSubmission: Schema.optional(Schema.Boolean), // omitted: stored on the form's own route, not through a formRef embed
}).pipe(filter: at-least-one-of-{ table, automation, storeSubmission!==false })
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                 | Status |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-001                                   | `forms` is an optional top-level array in `AppSchema`; when present, must contain at least one form definition                                                                                            | ✅     |
| APP-FORMS-002                                   | Each form requires `id` (positive integer), `name` (kebab-case, matching `^[a-z][a-z0-9-]*$`), `title`, `submitTo`, and a non-empty `fields[]` array                                                      | ✅     |
| APP-FORMS-003                                   | `forms[].name` is unique across the array; duplicate names fail validation with an error naming both entries                                                                                              | ✅     |
| APP-FORMS-004                                   | `forms[].id` is unique across the array; duplicate ids fail validation with an error naming both entries                                                                                                  | ✅     |
| APP-FORMS-005                                   | A config with `forms[]` and no `pages[]` validates and serves form HTML at `/forms/{name}` (form-only app use case)                                                                                       | ✅     |
| APP-FORMS-006                                   | `submitTo` requires at least one of `table`, `automation`, or `storeSubmission: true`; a `submitTo` with all three falsy fails validation with a message that lists the three options                     | ✅     |
| APP-FORMS-007                                   | `submitTo.table` must reference an existing `tables[].name`; an unknown table name fails validation with an error pointing to the form and the missing table                                              | ✅     |
| APP-FORMS-008                                   | `submitTo.automation` must reference an existing `automations[].name`; an unknown automation name fails validation with an error pointing to the form and the missing automation                          | ✅     |
| APP-FORMS-419                                   | A hosted form page links the favicon the app declares (its home page's, else the first page's that declares one), so a browser opening the form never asks for an icon the app does not serve             | ✅     |
| APP-FORMS-323                                   | A field error on a hosted form, on its own page and placed on a page, has the colour and size of an auth form field error (the error style), and not those of body text                                   | ✅     |
| APP-FORMS-617                                   | A form at its own address shows a signed-in reader a link back to the app and Sign out, above the form and above its success screen, and Sign out ends her session                                        | ✅     |
| APP-FORMS-618                                   | A form that takes one answer per account shows a reader who has answered the "already answered" notice with a link back to the app and Sign out, while a signed-out visitor is offered no account control | ✅     |
| APP-FORMS-619                                   | A second answer sent without scripts, from a form opened before the first was sent, is answered with the "already answered" notice and its link back to the app and Sign out                              | ✅     |
| APP-FORMS-620                                   | The results page of a form shows a signed-in reader a link back to the app and Sign out above the summary                                                                                                 | ✅     |
| APP-FORMS-621                                   | A success page declaring `buttonLabel` and `buttonHref` draws that link after sending, with scripts and without, and it goes where `buttonHref` says                                                      | ✅     |
| APP-FORMS-STANDALONE-FORMS-ERROR-INK-REGRESSION | A hosted form field error reads like the auth form one                                                                                                                                                    | [ ]    |

### Validation Errors (illustrative messages)

The schema validator should produce errors that name both sides of every cross-reference, mirroring how `tables[]` and `pages[]` errors read:

- `forms[1] "contact": submitTo.table "leads" does not match any tables[].name`
- `forms[2] "support": submitTo requires at least one of: table, automation, storeSubmission: true`
- `forms[].name "contact" is duplicated at forms[0] and forms[3]`

### Implementation References

- **Schema**: `src/domain/models/app/forms/index.ts` (exports `FormsSchema`, `FormSchema`, and split per-property files under `src/domain/models/app/forms/`)
- **Schema**: `src/domain/models/app/index.ts` — the optional `forms` field to `AppSchema`, and the cross-validation filters (name uniqueness, id uniqueness, `submitTo.table`/`submitTo.automation` existence)
- **Related**: [public-routes.md](./public-routes.md) — `path` resolution and canonical `/forms/{name}` route
- **Related**: [fields.md](./fields.md) — `FormFieldSchema` shape (table-bound + standalone)
- **Related**: [submission-storage.md](./submission-storage.md) — what `storeSubmission` controls
- **Related**: [embedded-in-pages.md](./embedded-in-pages.md) — `formRef` on the in-page form component
- **Related**: [../automations/triggers/form.md](../automations/triggers/form.md) — trigger references forms by name
- **Related — properties shown in the YAML examples above**:
  - [display.md](./display.md) — `display.submitLabel`, `display.theme.*`
  - [field-groups.md](./field-groups.md) — `fieldGroups[].label`, `fieldGroups[].fields[]`, `fieldGroups[].visibleWhen`
  - [i18n.md](./i18n.md) — form-string `$t:` resolution against `app.languages.translations`
  - [prefill.md](./prefill.md) — `prefill[<field>]` literals and `$query.*` / `$user.*` references
