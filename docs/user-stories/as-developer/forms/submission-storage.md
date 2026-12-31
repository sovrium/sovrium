# Submission Storage

> **Feature Area**: Forms — Persistence and submission ledger
> **Schema**: `src/domain/models/app/forms/submit-to.ts`

## US-FORMS-SUBMISSION-STORAGE: Dual-Write Submissions to Tables and the Ledger

**As a** developer (configuring the form) and **as a** business admin (viewing submissions),
**I want to** persist form submissions both to the bound table (when `submitTo.table` is set) and to a built-in `form_submissions` ledger (by default), with transactional dual-write semantics, a stable submission id, lifecycle status (received → processing → done / spam / failed), and submitter metadata,
**so that** I never lose a submission to a partial failure, the operator console always has data to display, and form-only apps that route exclusively to automations still have an auditable submission record.

### Overview

Every form submission produces ONE submission record in the built-in `form_submissions` ledger by default. The ledger is the canonical "did the form receive a submission" record, regardless of what `submitTo` does next. The ledger lives in an internal Sovrium-managed Postgres schema (mirroring the isolation pattern of `auth.*`) so users do NOT need to create or manage a `form_submissions` table themselves — it is part of the platform.

When `submitTo.table` is set, the submission ALSO produces a row in that user-defined table. The two writes happen inside a single transaction: if the table write fails (constraint violation, type error, FK miss), the ledger row is also rolled back and the submitter sees an error. This dual-write contract is intentional: we never want a "ghost" ledger entry that promises a record exists in `leads` when the `leads` write actually failed.

When `submitTo.automation` is set, the bound automation is invoked AFTER both writes commit. Automation invocation failure does NOT roll back the writes — the submission is recorded, and the automation's own retry/failure machinery applies (see `automations/retry-and-failure.md`).

`storeSubmission: false` opts out of the ledger. This is the only way to skip ledger writes. When `storeSubmission: false`, `submitTo` MUST specify either `table` or `automation` (the schema validation in [standalone-forms.md](./standalone-forms.md) AC `APP-FORMS-006` enforces this).

### What a Public Submission May Write

A public form's endpoint takes any body, so the server decides what reaches the table and the ledger, never the body. Only the fields the form declares are written; any other key — a `status` the form never offers, an `id`, an author stamp — is dropped without an error, so a browser extension or a page's own extra input never breaks a genuine submission. A hidden field is filled by the server, and a link it carries must name a row the submitter could read: anything else is answered exactly as a row that does not exist. Decision: [DEC-294](../../decisions.md).

### Submission Record Shape (ledger)

The internal ledger has the following columns. They are NOT user-configurable.

| Column                 | Type           | Description                                                                                            |
| ---------------------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `id`                   | UUID           | Stable submission identifier; surfaced to the submitter via `onSuccess` template variables.            |
| `form_name`            | text           | The `forms[].name` at submission time.                                                                 |
| `form_id`              | integer        | The `forms[].id` at submission time (denormalized for joins).                                          |
| `submitted_at`         | timestamptz    | Server timestamp at the moment the submission row was created.                                         |
| `submitter_user_id`    | UUID, nullable | When the form is `access: authenticated`, the authenticated user.                                      |
| `submitter_ip`         | inet, nullable | Submitter IP, used by anti-spam and audit. Stored hashed by default.                                   |
| `submitter_user_agent` | text, nullable | Submitter user-agent string.                                                                           |
| `data`                 | jsonb          | The full validated answer payload (mirrors what was written to `submitTo.table` when applicable).      |
| `linked_record_table`  | text, nullable | When `submitTo.table` is set, the bound table name.                                                    |
| `linked_record_id`     | text, nullable | When `submitTo.table` is set, the inserted record's id (text-typed to handle integer/UUID/string ids). |
| `status`               | enum           | `received` -> `processing` -> `done` (or `spam`, `failed`).                                            |
| `status_reason`        | text, nullable | When `status` is `failed` or `spam`, a short reason for audit.                                         |

### Lifecycle States

| State        | Meaning                                                                                                                                  | Transitions                                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `received`   | Submission accepted; written to ledger and to bound table (if any).                                                                      | -> `processing` (if automation), `done` (if no automation), `failed` (if dual-write rolled back — but in that case no row exists at all). |
| `processing` | Bound automation is running, in the background: the submission has already been answered.                                                | -> `done` on automation success, `failed` on terminal automation failure, interruption (server stop, config reload) or internal error.    |
| `done`       | Terminal: all writes and the bound automation completed successfully.                                                                    | (terminal)                                                                                                                                |
| `spam`       | Terminal: the anti-spam pipeline classified this as spam. The row is preserved for moderation.                                           | (terminal)                                                                                                                                |
| `failed`     | Terminal: a downstream step failed in a way the platform decided not to retry, or the runs were interrupted; `status_reason` says which. | (terminal)                                                                                                                                |

A submission is answered once its rows are committed; the automations it starts run in the background (DEC-515). When at least one form automation matches, the ledger row moves to `processing` before the answer, so a reader right after the answer sees the in-flight state, and to `done` or `failed` when the runs end (`APP-FORMS-319`). With no matching automation it reads `done` at once.

### Configuration

Default behavior — table + ledger:

```yaml
forms:
  - id: 1
    name: contact
    submitTo:
      table: leads
      # storeSubmission defaults to true
    fields:
      - { kind: table-field, column: email, required: true }
```

Ledger-only — no user table, just the built-in ledger feeding the operator console:

```yaml
forms:
  - id: 2
    name: feedback
    submitTo:
      storeSubmission: true # explicit; same as default
    fields:
      - { kind: standalone, name: message, inputType: long-text }
```

Bypass the ledger entirely (rare; usually for very high-volume forms that route to a stream):

```yaml
forms:
  - id: 3
    name: stream-event
    submitTo:
      automation: post-event-to-kafka
      storeSubmission: false # opt out — ledger is skipped
    fields:
      - { kind: standalone, name: event_payload, inputType: long-text }
```

Mapping fields onto differently-named columns:

```yaml
forms:
  - id: 4
    name: signup
    submitTo:
      table: users
      mapping:
        # Form field name -> table column name
        full_name: display_name
        work_email: email
    fields:
      - { kind: standalone, name: full_name, inputType: single-line-text, required: true }
      - { kind: standalone, name: work_email, inputType: email, required: true }
```

### A ticked box is true, and a required box must be ticked (APP-FORMS-287..289)

A browser posts a ticked checkbox as `on` and leaves an unticked one out of the body. A box is a yes-or-no answer, so it has two stored values, never three: ticked is `true` on every road a submission takes — the hosted page, the same form embedded in a page (`multipart`), a native form post and a client posting `on`, `true` or `1` as text, or the boolean `true` — and unticked is `false`, whether it was posted as `false`, as `0` or not at all. NULL would make "did not agree" and "was never asked" the same cell.

`required: true` on a box means it must be ticked. A box is the shape a consent takes, and a consent posted as `false` is no consent: a required box posted unticked, or left out, is refused with `400`, the box named in `fieldErrors`, and nothing is stored.

### A repeated submission is answered once (APP-FORMS-326..333)

A submission may carry an idempotency key: the `Idempotency-Key` header, or a `_idempotency` field in the body. A hosted form renders that field with a key the server mints for each request; a form placed on a page gets its key from the page's script as the page loads and after each success, so a cached page never shares one key between visitors. Within five minutes of a successful submission, the same caller — the same signed-in account, or for a visitor the same address — sending the same key and the same values receives the first answer again — same status, same body, same redirect — marked `Idempotency-Replayed: true`, and nothing is stored or run a second time. The same key with different values is refused with 422 `IDEMPOTENCY_MISMATCH`. A refused submission does not hold its key, so a corrected one goes through. A submission with no key is accepted every time.

### A standalone question named like a column (APP-FORMS-059, APP-FORMS-640)

A `table-field` question writes its column; a `standalone` question writes a column only when `submitTo.mapping` names it, and otherwise lives on the submission ledger and in what the form starts. Leaving `mapping` out renames nothing: it does not make a standalone question write the column that happens to share its name. Three kinds are written into the column they are named after with no mapping, because their answer has a shape only that column holds: an `address` into a `json` column, a `location` into a `geolocation` column, and a `color` into a text or colour column.

Writing every same-named standalone question by name would file answers a form's author meant to keep on the ledger only. So the engine says so: `sovrium validate` (and `start`) print one warning for a standalone question named like a column of `submitTo.table` that the mapping does not name, the three kinds above excepted, and the config is still accepted.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                                                                                                | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-052                             | A successful submission with `submitTo.table` set creates exactly one row in the bound table AND one row in `form_submissions`, both inside the same database transaction                                                                                                                                                                                                                | ✅     |
| APP-FORMS-053                             | When the bound table write fails (constraint violation, type error, FK miss), the ledger row is rolled back too; the submitter receives an HTTP 4xx/5xx error and no rows exist in either location                                                                                                                                                                                       | ✅     |
| APP-FORMS-054                             | A submission with `submitTo.automation` set invokes the bound automation AFTER both writes commit; automation invocation failure does NOT roll back the writes (status moves to `failed` and the ledger row remains for audit)                                                                                                                                                           | ✅     |
| APP-FORMS-055                             | `storeSubmission: false` skips the ledger entirely; the submission still requires `submitTo.table` or `submitTo.automation` to be set (per APP-FORMS-006)                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-056                             | Every ledger row gets a stable UUID `id` available to `onSuccess` redirects and templates via `$submission.id`                                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-057                             | The ledger row records `form_name`, `form_id`, `submitted_at`, submitter context (`user_id`, hashed `ip`, `user_agent`), `data` (full payload), and `linked_record_table` + `linked_record_id` when applicable                                                                                                                                                                           | ✅     |
| APP-FORMS-058                             | The ledger row's `status` transitions `received` -> `processing` (when an automation is bound) -> `done` on success, `failed` on terminal automation failure, with a non-null `status_reason` on `failed`                                                                                                                                                                                | ✅     |
| APP-FORMS-059                             | `submitTo.mapping` writes a standalone question into the column it names, and a standalone question it does not name writes no column, even one of the same name                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-060                             | A `submitTo.mapping` entry whose target column does not exist on `submitTo.table` fails app schema validation with an error naming the form, the form field, and the missing column                                                                                                                                                                                                      | ✅     |
| APP-FORMS-640                             | A standalone question named like a column of `submitTo.table` that the mapping does not name is read with a warning naming the form, the question and the column, saying its answer is not written there and that `submitTo.mapping` writes it; a mapped question, a table-field question and a colour, address or location question written into the column it is named after draw none | ✅     |
| APP-FORMS-110                             | A foreign-key violation on submit (e.g. user-typed column receives a non-UUID string) returns HTTP 400 with `fieldErrors:[{name, message}]` naming the offending column, matching the required-field envelope shape                                                                                                                                                                      | ✅     |
| APP-FORMS-111                             | An email-typed column rejects invalid email payloads server-side with HTTP 400 + `fieldErrors:[{name, message:/email/}]`; the record is NOT written                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-112                             | An email-typed column accepts a valid email payload with HTTP 201 (no false positives from the format validator)                                                                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-208                             | An anonymous submission to a public form records an activity-log row whose user is empty, and the server logs no foreign-key failure for it; anonymous and system writes stay in the audit trail rather than being silently dropped                                                                                                                                                      | ✅     |
| APP-FORMS-279                             | A key the form does not declare is ignored, not refused: a hand-posted `status`, `id` or author stamp never reaches the record or the ledger, and the record keeps its column defaults and a server-chosen id                                                                                                                                                                            | ✅     |
| APP-FORMS-280                             | A hidden link rewritten to a row the visitor cannot read (a draft post behind a row-level read rule) is answered exactly as a missing row, status and body, and nothing is stored                                                                                                                                                                                                        | ✅     |
| APP-FORMS-287                             | A box ticked on a hosted form, or on the same form embedded in a page, is stored as true, and a box left unticked as false                                                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-288                             | A submission posting a box as on, true or 1 stores true, and as false, 0 or nothing stores false, whether posted as JSON, as a native form or as multipart                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-289                             | A required box posted unticked or left out is refused naming the field and stores nothing, and posted ticked is accepted                                                                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-319                             | A submission whose form automation runs for twenty seconds answers within seconds; right after the answer its ledger row reads `processing`, and once the run has finished it reads `done`                                                                                                                                                                                               | ✅     |
| APP-FORMS-326                             | Two submissions with the same `Idempotency-Key` and the same values store one submission and one record; the second is answered with the first answer, status and body, plus `Idempotency-Replayed: true`, on SQLite and PostgreSQL alike                                                                                                                                                | ✅     |
| APP-FORMS-327                             | The same `Idempotency-Key` sent again with different values is refused with 422 `IDEMPOTENCY_MISMATCH`, and nothing more is stored                                                                                                                                                                                                                                                       | ✅     |
| APP-FORMS-328                             | Submissions with no idempotency key are accepted every time: two identical ones store two submissions                                                                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-329                             | A hosted form and a form placed on a page each render a hidden `_idempotency` field holding a key that differs on every render; the same rendered form posted twice natively stores one submission, both posts are sent to the same address, and the key is never stored with the submission                                                                                             | ✅     |
| APP-FORMS-330                             | A refused submission does not hold its key: the same key sent again with the missing value filled in is accepted                                                                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-331                             | Two submissions with the same key and values sent at the same moment store one submission, and both are answered with its answer                                                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-332                             | An idempotency key that is not 16 to 128 letters, digits, `-` or `_` is refused with 400, and nothing is stored                                                                                                                                                                                                                                                                          | ✅     |
| APP-FORMS-333                             | The key one visitor used is not another's: a signed-in member sending the same key and values as an anonymous visitor gets a submission of their own                                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-651                             | The key one visitor used is not another visitor's, even from the same address: a second visitor in her own browser who sends the same key gets an answer of her own, never the first visitor's                                                                                                                                                                                           | ✅     |
| APP-FORMS-382                             | A submission answering a `rich-text` field stores it cleaned as the records API cleans it: no script, no event handler, no script link, its ordinary markup kept                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-395                             | A signature answer mapped by `submitTo.mapping` onto a `signature` column is refused with 400 naming the column, and no row is created: a signature reaches a column only through the server's own signing path                                                                                                                                                                          | ✅     |
| APP-FORMS-609                             | An answer the form's mapping files into a link column is judged as a question bound to that link: a row the visitor may not read is answered exactly as a missing row, status and body, and nothing is stored                                                                                                                                                                            | ✅     |
| APP-FORMS-SUBMISSION-STORAGE-REGRESSION-2 | A submission whose form automation is slow is answered at once and its ledger row moves from processing to done in the background                                                                                                                                                                                                                                                        | ✅     |

### Validation Errors (illustrative messages)

- `forms[3] "stream-event" submitTo: storeSubmission is false; submitTo must also specify table or automation`
- `forms[4] "signup" submitTo.mapping: target column "displayname" does not exist on table "users" (did you mean "display_name"?)`

### Implementation References

- **Schema**: `src/domain/models/app/forms/submit-to.ts` — `SubmitToSchema` with at-least-one-of and mapping-target-exists filters
- **Schema**: `src/domain/models/app/forms/index.ts` — composes `SubmitToSchema` into `FormSchema`
- **Related**: [standalone-forms.md](./standalone-forms.md) — base `submitTo` rules
- **Related**: [onsuccess-and-onerror.md](./onsuccess-and-onerror.md) — `$submission.id` variable surfaced to onSuccess
- **Related**: [../automations/retry-and-failure.md](../automations/retry-and-failure.md) — automation invocation behavior on submission
