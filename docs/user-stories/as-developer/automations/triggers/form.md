# Trigger Type: Form

> **Feature Area**: Automations - Form Trigger
> **Schema**: `src/domain/models/app/automations/trigger/form.ts`

> `form` is a reference to `app.forms[].name` (see the [forms feature](../../forms/README.md)), never a page path, and the trigger has no `formId` field. The validator names the offending automation when a config carries either.

## US-AUTOMATIONS-TRIGGERS-FORM: Form Trigger

**As a** developer,
**I want to** configure form triggers that fire when a top-level form (`app.forms[]`) is submitted, referenced by the form's `name`,
**so that** automations can process form data and respond to user submissions with a single canonical reference — the same `name` that pages use via `formRef` and that the canonical route `/forms/{name}` exposes.

### Overview

The form trigger fires on every successful submission of the referenced form. It receives the form's submitted payload, the submission ledger metadata, and the submitter context. The `form` property is a reference to a top-level `app.forms[].name`; cross-validation at the app schema level rejects unknown names with a clear error.

The trigger fires AFTER the submission ledger row commits and AFTER the bound `submitTo.table` row commits (when applicable), per the dual-write contract in [forms/submission-storage.md](../../forms/submission-storage.md). Trigger invocation failure does NOT roll back the writes — the submission is recorded with `status: failed` and the automation's own retry/failure machinery applies.

### Configuration

```yaml
forms:
  - id: 1
    name: contact
    title: Contact Sales
    path: /contact
    submitTo:
      table: leads
      automation: contact-handler # <- refers to automations[] by name
    fields:
      - { kind: table-field, column: name, required: true }
      - { kind: table-field, column: email, required: true }

automations:
  - name: contact-handler
    trigger:
      type: form
      form: contact # <- references forms[].name (NOT a path)
    actions:
      - name: notifySales
        type: http
        operator: post
        props:
          connection: slack
          url: $env.SLACK_WEBHOOK_URL
          body:
            text: 'New lead: {{trigger.data.name}} <{{trigger.data.email}}>'

  - name: application-processor
    trigger:
      type: form
      form: apply
    actions:
      - name: sendAcknowledgement
        type: email
        operator: send
        props:
          to: '{{trigger.data.email}}'
          subject: We received your application
          body: Thanks for applying. We will review and get back to you within 5 business days.

  - name: newsletter-signup
    trigger:
      type: form
      form: newsletter
```

### Trigger Data Context

When fired, the form trigger provides the following data to downstream actions. All envelope keys are exposed under `trigger.data.*` (matching the convention shared with record-event triggers via `buildAutomationContext`):

| Property                    | Type                  | Description                                                                                                                                |
| --------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `trigger.data.form`         | string                | The form's `name` from `app.forms[].name`.                                                                                                 |
| `trigger.data.formId`       | number                | The form's numeric `id` from `app.forms[].id`.                                                                                             |
| `trigger.data.submissionId` | string (UUID) \| null | The ledger row id (stable; useful for idempotent downstream actions). `null` when `storeSubmission: false`.                                |
| `trigger.data.<fieldName>`  | varies                | Form field values keyed by field name (flattened by the engine). Attachment fields contain file metadata: `{ url, name, size, mimeType }`. |
| `trigger.data.linkedRecord` | object \| null        | When `submitTo.table` is set, `{ table, id }` of the inserted row; otherwise `null`.                                                       |
| `trigger.data.meta`         | object                | Submitter metadata: `{ submittedAt, submitterUserId, submitterUserAgent, submitterIpHash }` — see below.                                   |

**`trigger.data.meta` members**:

| Member               | Type           | Description                                                                                                                                                                     |
| -------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `submittedAt`        | string (ISO)   | The instant the submission was accepted.                                                                                                                                        |
| `submitterUserId`    | string \| null | The authenticated submitter's id; `null`/empty for anonymous (public) submissions.                                                                                              |
| `submitterUserAgent` | string \| null | The submitting client's `User-Agent`, as recorded on the ledger row.                                                                                                            |
| `submitterIpHash`    | string         | `SHA-256(salt + submitter IP)` as 64 lowercase hex chars — the SAME digest stored in `submitter_ip_hash`. The salt is derived from the install's root secret, never configured. |

> **There is deliberately no raw `submitterIp`.** The route boundary hashes the address before
> calling `submitFormProgram`, so the application layer never holds one —
> `SubmitFormConfig.submitterIpHash` states the invariant outright: _"The application + persistence
> layers NEVER see the raw IP — APP-FORMS-101 + S5 GDPR-erasure require hash-on-write."_
> `trigger.data` is forwarded by `email`, `http` and `code` actions and kept in run history, so it
> carries the hash alone. The hash preserves the actual use case (recognising repeat submitters from
> one network, feeding abuse heuristics) without disclosing the address.
>
> **Stability**: the salt is derived from the install's persisted root secret
> (`src/infrastructure/forms/ip-hash.ts` → `resolveIpHashSalt`), so `submitterIpHash` is stable
> across restarts and unique to the install, with nothing for an operator to configure or forget. It
> is still an install-scoped **correlation token** and not an address: it identifies "the same
> network as last time" and discloses nothing about which network that is.

> Every envelope key is read as `trigger.data.<key>` (`dispatch-automation-trigger.ts`), never at the root.

### The Submitter Is the Run's Actor

Beyond the `trigger.data` envelope, the submitter is threaded to the engine as the run's **actor** (`AutomationContext.userId`). Anonymous submissions leave the run actor-less.

The actor is deliberately **not** a readable field: `system.automation_runs` has no actor column in either dialect, no audit row records it, and no permission gate reads it. It is observable only through its effects, of which there are two:

| Consumer                                                        | Effect                                                                                                                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `record` actions declaring `runAs: 'triggering-user'` (DEC-049) | The created/updated row's `created-by` / `updated-by` column is stamped with the submitter's id. With no actor it falls back to the system actor (the literal `system`). |
| `http` actions using an `oauth2` connection with `scope: user`  | The per-user token row is selected on the actor's id. With no actor the action refuses with a `no user context` error rather than sending an unauthenticated request.    |

Actions that do **not** opt in are unaffected: omitting `runAs` keeps the system actor even when a submitter exists.

**File metadata shape** (for attachment fields in `trigger.data.<fieldName>`):

| Property   | Type   | Description                                                           |
| ---------- | ------ | --------------------------------------------------------------------- |
| `url`      | string | Storage URL of the uploaded file (signed URL when bucket is private). |
| `name`     | string | Original filename.                                                    |
| `size`     | number | File size in bytes.                                                   |
| `mimeType` | string | MIME type of the uploaded file.                                       |

For `single-attachment` fields, `trigger.data.{field}` is a single file metadata object. For `multiple-attachments` fields, `trigger.data.{field}` is an array of file metadata objects.

### Who Asked (`-016`)

A form trigger whose submitter is signed in hands its run `trigger.user` — `{ id, role, email, name }`, the same shape a record trigger and a `session` webhook hand theirs — whether the form writes a table or only stores its submissions (DEC-577). It is a top-level key, read from the session, never from the submitted values: a field named `user` lands under `trigger.data`. An anonymous submission has no `trigger.user`; its four members render empty, and the run still runs. `trigger.data.meta.submitterUserId` carries the id alone.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                               | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-FORM-001          | The form trigger's `form` property references `app.forms[].name`; cross-validation at the app schema level rejects unknown names with an error naming the automation and the missing form                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-002          | Startup is rejected when a form trigger names an unknown `forms[].name`, and the thrown error carries that missing form name                                                                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-003          | `trigger.data` is keyed by form-field name (the resolved field id from `kind: table-field` column or `kind: standalone` name) and contains the submitted, validated values                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-004          | Only the matching form trigger fires: submitting one of two forms leaves the other form's table empty (form name disambiguation)                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-005          | `trigger.data.{attachmentField}` for `single-attachment` fields is a `{ url, name, size, mimeType }` object                                                                                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-006          | `trigger.data.{attachmentField}` for `multiple-attachments` fields is an array of file metadata objects                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-007          | Automation actions can read uploaded file URLs from `$trigger.data.{field}.url` (single) and `$trigger.data.{field}[N].url` (multiple)                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-008          | The trigger fires on a `submitTo.table`-bound submission after both the bound row and the ledger row commit, and surfaces `linkedRecord` (both `id` and `table`) through the engine                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-009          | Trigger invocation failure does NOT roll back the submission writes; the submission ledger row is preserved with `status: failed` and `status_reason` populated                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-010          | A trigger configured with a path-shaped form value (e.g. `form: /contact`) fails validation immediately with an error naming the offending automation and the unknown form reference                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-011          | `trigger.data.meta` carries `submittedAt`, `submitterUserId`, `submitterUserAgent` and `submitterIpHash` for an authenticated submission, matching the values recorded on the submission's own ledger row                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-012          | `trigger.data.meta.submitterUserId` is empty for an anonymous submission while the remaining meta members stay populated                                                                                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-013          | Meta members interpolate at `{{trigger.data.meta.<key>}}` inside a composed action template and survive a step boundary                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-014          | An authenticated submitter becomes the run's actor: a `record` action declaring `runAs: 'triggering-user'` stamps the created row's `created-by` column with the submitter's id rather than the system actor                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-015          | An anonymous submission leaves the run without an actor: the same `runAs: 'triggering-user'` action falls back to the system actor (`system`) and still writes the row                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-016          | A signed-in submitter is the run's `trigger.user`, with `id`, `role`, `email` and `name`, on a form that only stores its submissions; an anonymous submission has none                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-FORM-REGRESSION-3 | An access request names who asked, by email and name, and an anonymous one names nobody                                                                                                                                                                                 | [ ]    |
| APP-AUTOMATION-TRIGGER-FORM-017          | `{{trigger.data.meta.language}}` is the declared locale of the language the submission was made in: the `?lang=` it names, else the language of the page it was posted from, else the app's default language, so an anonymous entry can be answered in its own language | ✅     |

### The language a submission was made in (`-017`, DEC-1369)

`trigger.data.meta.language` is the language a submission was made in, the one its translatable answers are filed under: the `?lang=` the submission names, else the language of the page it was posted from (its `/{lang}/` address, then the remembered choice, then the page's own language), else the app's default language. It is read as a person's saved language is, as the declared locale (`fr-FR`), so a waitlist reply compares one value for a member and a visitor. Like every `meta` member it is always a string, empty in an app that declares no languages.

### A form is referenced by its name, never by a path

A trigger that references a page path is refused:

```text
# Refused
automations:
  - name: contact-handler
    trigger:
      type: form
      form: /contact # ❌ page path
      formId: contact-form # ❌ disambiguator (field removed)
```

The trigger references a top-level form by name:

```yaml
# Accepted
forms:
  - id: 1
    name: contact
    path: /contact
    submitTo: { table: leads }
    fields:
      - { kind: table-field, column: email, required: true }

automations:
  - name: contact-handler
    trigger:
      type: form
      form: contact # ✅ references forms[].name
```

The validator surfaces a clear error naming the offending automation when it detects a path-shaped value or a `formId` property.

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/form.ts` — `FormTriggerSchema` (`form` is a `FormNameSchema`-shaped reference)
- **Schema**: `src/domain/models/app/index.ts` — cross-validation filter linking `automations[].trigger.form` to `forms[].name`
- **Index**: `src/domain/models/app/automations/trigger/index.ts`
- **Envelope**: `src/application/use-cases/automations/trigger-form-submission.ts` — `buildFormTriggerData` assembles `trigger.data`, including the `meta` object (AC 011-013)
- **Upstream source of `meta` and the actor**: `src/application/use-cases/forms/submit-form.ts` — the `triggerFormSubmissionAutomations` call passes `meta: buildSubmitterMeta(config)` and, for authenticated submissions only, `userId: submitterUserId` (AC 014-015)
- **Actor consumers**: `src/application/use-cases/automations/action-handlers/record/record.ts` — `resolveRunAsActor` (`runAs: 'triggering-user'` → the actor, else `SYSTEM_USER_ID`); `src/application/use-cases/automations/action-handlers/auth-headers.ts` — `resolveOAuth2AccessToken` selects the per-user token row on the actor's id
- **IP hashing**: `src/infrastructure/forms/ip-hash.ts` — `hashIp` / `resolveIpHashSalt` (root-secret-derived, never an env var); the raw address is confined to the route boundary in `src/presentation/api/forms/routes.ts`
- **Related**: [../../forms/standalone-forms.md](../../forms/standalone-forms.md) — top-level form definition shape
- **Related**: [../../forms/submission-storage.md](../../forms/submission-storage.md) — submission lifecycle that drives trigger firing semantics
- **Related**: [../../forms/embedded-in-pages.md](../../forms/embedded-in-pages.md) — `formRef` on the page form component shares the same name reference
