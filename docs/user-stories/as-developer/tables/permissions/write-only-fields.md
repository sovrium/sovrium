# Write-Only Fields

> **Feature Area**: Tables - Permissions (platform-wide security guarantee)
> **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`WriteOnlyOptionSchema`, shared with `long-text-field.ts`), `src/domain/models/api/tables/tables.ts` (`_writeOnly` on the record wire schema)
> **E2E Specs**: `specs/tables/permissions/write-only-fields.spec.ts`
> **Decision**: DEC-504, DEC-506, DEC-1268 (encryption at rest, ADR-060) and DEC-1298 (pages, manual runs, edit forms) in [`decisions.md`](../../../decisions.md)

---

## Overview

Some values are meant to be **set** by a person or an automation and **read**
only by the server: an OAuth client secret, an API token, a private signing
key. A hosting console stores each hosted app's sign-in client secret in a table
field, and its automations hand that secret to the app's machine.

A field read rule does not keep such a value from an operator: the admin role
(and the app's resolved top role) reads past every `permissions.fields[].read`
rule, because every other admin door depends on that override (DEC-256).

`writeOnly: true` on a `single-line-text` or `long-text` field is the one rule
the admin override does not cross. It is the OpenAPI keyword of the same name
applied to a stored column: present in a request, absent from every response.

### What a write-only field does

| Door                                                    | Behaviour                                                                                                                                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Records API list, single read, view records             | The key is absent from `fields` and from the flat aliases, for every role.                                                                                                           |
| Create (`POST`), update (`PATCH`), upsert, batch        | Accepted under the usual write rules; the answer never echoes the value.                                                                                                             |
| Presence                                                | `_writeOnly: { <field>: true \| false }` beside `fields` — set or not set, never the value.                                                                                          |
| `filter`, `sort`, `groupBy`, `aggregate`, `q`           | Answered as for a field the caller cannot read: **404**, admins included.                                                                                                            |
| CSV export, realtime subscription                       | The column is never exported or broadcast; `?fields=` cannot bring it back.                                                                                                          |
| MCP tools                                               | Omitted from every read tool, as from every records-API read; there is no AI-specific field list.                                                                                    |
| Operator console                                        | The grid cell and the drawer say **Set** or **Not set**.                                                                                                                             |
| Record history (`system.activity_logs`)                 | The change is recorded by field name; neither value is stored.                                                                                                                       |
| Automation run history                                  | Masked in the stored trigger data and step input/output, like a resolved `$env` secret.                                                                                              |
| Outgoing table webhooks, record trigger data            | Omitted: the value leaves the server only through an automation's own record step.                                                                                                   |
| Automation record steps, templates                      | **Read it unchanged** in a run nobody started. This is the road the value is meant to take.                                                                                          |
| A run a person started by hand, and what it calls       | Reads as that person: `***` where a value is stored, `''` where none, with `_writeOnly` presence beside it; the fields its manual trigger names in `revealWriteOnly` read as stored. |
| A called automation's answer                            | Masked in the caller's run history, like a value the caller read itself.                                                                                                             |
| A run's answers (`webhook/response`, manual run output) | Masked: the value leaves only on a request the automation makes.                                                                                                                     |
| A webhook answer to an authenticated machine            | Carries the fields its trigger names in `revealWriteOnly`, and only those; history masked.                                                                                           |
| Pages (any `auth` setup), view group/sort, form choices | The value is never drawn; `$record._writeOnly.<field>` and `visibility.record` read presence; a view, form choice or button condition on it is refused at validation.                |
| An edit form bound to the record                        | An empty set-or-replace control saying Set or Not set: empty keeps, a value replaces.                                                                                                |
| Seed files                                              | Write it unchanged; the command output never prints it.                                                                                                                              |

### Inspiration

| Platform                        | How it handles a secret column                                                                                                  | Lesson for Sovrium                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| OpenAPI / JSON Schema           | `writeOnly: true` — the property may appear in a request and never in a response                                                | Reuse the established word and its meaning                                                |
| Django REST framework           | `write_only=True` on a serializer field, the standard way passwords and tokens are accepted and never serialised back           | The rule belongs to the field, not to a role                                              |
| Strapi                          | `private: true` attribute hidden from API responses; CVE-2022-31367 was hidden attributes leaking through _admin_ API responses | The admin path is exactly where a hidden field leaks — pin it with specs                  |
| Retool, Zapier, n8n credentials | Secrets are write-only after saving; the UI shows that one is configured, never its value                                       | Show set / not set, not a masked value that invites "reveal"                              |
| Airtable, NocoDB, Baserow       | No write-only field; anyone who can read the base reads the column                                                              | A gap Sovrium closes rather than copies                                                   |
| Supabase                        | Column privileges and Vault; the service role still reads everything                                                            | The server-side reader (here, automations) keeps access — that is the point of storing it |

### Design choices

- **An option, not a new field type.** A secret is text; a `secret` type would
  duplicate `single-line-text` and `long-text` and their validation for one
  extra rule. `writeOnly` is accepted on those two types only — any other type
  refuses the key at validation, because a write-only date, choice, number or
  computed field has no use.
- **Stronger than a field rule, by design.** It applies to the admin and the
  app's top role. A field rule cannot express "nobody reads this", and making
  one do so would break the override every other admin door relies on.
- **Presence, not a mask.** `_writeOnly` reports `true` or `false`. A masked
  string (`••••abcd`) leaks the tail and invites a "reveal" button. Presence is
  reported only to a caller who could read the field under the ordinary field
  rules, so it reveals no more than they could already infer.
- **Oracle rule.** Anything that answers a question about the value — a filter,
  a sort, a group, an aggregate, a search, a unique constraint (a guess that
  answers 409), a word index — is refused. `unique` and `fullTextSearch` are
  therefore refused alongside `writeOnly`, and a formula, lookup or rollup
  cannot read a write-only field.
- **Automations read it.** Record steps run as the system and see the value, so
  `{{step.record.<field>}}` templates it into an outgoing request. A run a
  person started by hand reads as that person, and so does every automation it
  calls (`automation/call`): a step naming the field reads `***` where a value
  is stored and `''` where none is (DEC-677) — what `_writeOnly` already tells
  that person — and may not filter or sort on it. The run
  history stores a mask instead, as it already does for resolved `$env` values.
  A record trigger's data does not carry it, as it already does not carry a
  field only admins may read.
- **One named exception for a machine that pulls its secrets (DEC-506).** A
  fleet node asks the control plane for its apps' env and must receive the
  real client secret. `revealWriteOnly: [apps.sso_client_secret]` on the
  `webhook` trigger lets the synchronous answer to that request carry the
  named fields, and nothing else: only a webhook that authenticates a machine
  (`session` with a `requiredRole` other than the role every sign-up
  receives, answered only to an API-key caller; `bearer`; `apiKey`), only
  values the run's own record steps read from those fields, never a called
  automation's, never the run history, and never into a cache: the answer is
  sent with `Cache-Control: no-store`. Each run of such a trigger is still
  kept in the run history, with the values masked, as the trace of who pulled
  the secret and when: a run that only read and answered is not merely counted
  there, as other read-only webhook runs are (DEC-1637 A6, `-020`). On
  `session`, that API-key call runs as
  the system, as a `bearer` call does (DEC-677); the same URL called with a
  cookie still runs as the person. It sits on the
  trigger because the trigger owns the caller's authentication and an
  automation may have several; the response action cannot know which one
  started the run. Kubernetes, Vault and GitHub Actions hand a secret out the
  same way: by explicit name, to an authenticated non-human caller, never into
  a log.

---

## US-TABLES-PERMISSIONS-WRITE-ONLY-FIELDS: A Write-Only Field Is Set by Anyone Allowed to Write It and Read Back by No One

**As a** developer storing a secret in a table — an OAuth client secret, an API
token, a signing key,
**I want to** mark the field `writeOnly: true` so that no read path returns it
to any role, the admin included, while my automations can still read it and my
seed files can still set it,
**so that** a secret meant for a machine never passes through a person's screen,
export or assistant.

Which presence flags a view hands its reader is pinned with the other response shapes, in [`field-read-strip-response-shapes.md`](./field-read-strip-response-shapes.md) (`APP-TABLES-WRITE-ONLY-050`).
What an edit form does with a write-only field in the sheet a grid row opens is pinned with the other row-click drawers, in [`record-detail-view.md`](../../pages/data-components/record-detail-view.md) (`APP-TABLES-WRITE-ONLY-051`).

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                              | Status |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-WRITE-ONLY-001          | `writeOnly` validates on a single-line-text field and is refused on any other field type, the report naming where it stands                                                                                                                                                            | ✅     |
| APP-TABLES-WRITE-ONLY-002          | `writeOnly` together with `unique` or `fullTextSearch` is refused at validation, naming the field and the conflicting option                                                                                                                                                           | ✅     |
| APP-TABLES-WRITE-ONLY-003          | An admin listing or reading a record gets no write-only value, only whether one is stored                                                                                                                                                                                              | ✅     |
| APP-TABLES-WRITE-ONLY-004          | An admin can set and rotate a write-only value, and neither the create nor the update answer echoes it                                                                                                                                                                                 | ✅     |
| APP-TABLES-WRITE-ONLY-005          | Filtering, sorting or grouping on a write-only field answers 404, for an admin too                                                                                                                                                                                                     | ✅     |
| APP-TABLES-WRITE-ONLY-006          | A CSV export has no write-only column, even when the column is asked for by name                                                                                                                                                                                                       | ✅     |
| APP-TABLES-WRITE-ONLY-007          | A realtime subscription never includes a write-only field, even when it is asked for                                                                                                                                                                                                   | ✅     |
| APP-TABLES-WRITE-ONLY-008          | An MCP client holding an admin key lists the table without the write-only value                                                                                                                                                                                                        | ✅     |
| APP-TABLES-WRITE-ONLY-009          | The operator console shows whether a write-only value is set, never the value                                                                                                                                                                                                          | ✅     |
| APP-TABLES-WRITE-ONLY-010          | The record history names a change to a write-only field without recording either value                                                                                                                                                                                                 | ✅     |
| APP-TABLES-WRITE-ONLY-011          | An automation reads a write-only value and sends it on, and the run history never stores it                                                                                                                                                                                            | ✅     |
| APP-TABLES-WRITE-ONLY-012          | A table webhook announcing a change leaves the write-only value out of its payload                                                                                                                                                                                                     | ✅     |
| APP-TABLES-WRITE-ONLY-013          | A seed file sets a write-only value, and the seed command never prints it                                                                                                                                                                                                              | ✅     |
| APP-TABLES-WRITE-ONLY-014          | A page of an app with no auth draws neither a record binding nor a list row with the write-only value                                                                                                                                                                                  | ✅     |
| APP-TABLES-WRITE-ONLY-015          | A view cannot group or sort on a write-only field, and a form cannot offer it as a choice                                                                                                                                                                                              | ✅     |
| APP-TABLES-WRITE-ONLY-016          | A webhook answer and a loop step never carry a write-only value a record step read                                                                                                                                                                                                     | ✅     |
| APP-TABLES-WRITE-ONLY-017          | An automation a member started by hand calls another, and neither reads the write-only value for her                                                                                                                                                                                   | ✅     |
| APP-TABLES-WRITE-ONLY-018          | A webhook answering an API-key caller carries the write-only value its trigger names with `Cache-Control: no-store`, and `***` without the option                                                                                                                                      | ✅     |
| APP-TABLES-WRITE-ONLY-019          | A write-only field the trigger does not name stays masked in that same answer, behind a shared bearer token                                                                                                                                                                            | ✅     |
| APP-TABLES-WRITE-ONLY-020          | The run history of a run whose answer carried the value stores neither value                                                                                                                                                                                                           | ✅     |
| APP-TABLES-WRITE-ONLY-021          | A person signed in with a session cookie calling that webhook is answered `***`, where the API-key caller gets the value                                                                                                                                                               | ✅     |
| APP-TABLES-WRITE-ONLY-022          | A manual run of the same automation stays blind to the value, whatever its trigger names                                                                                                                                                                                               | ✅     |
| APP-TABLES-WRITE-ONLY-023          | A value a called automation returns stays masked in that answer, even from a named field                                                                                                                                                                                               | ✅     |
| APP-TABLES-WRITE-ONLY-024          | `revealWriteOnly` is refused on a webhook that does not authenticate a machine or requires the role every sign-up receives, and accepted on one that does                                                                                                                              | ✅     |
| APP-TABLES-WRITE-ONLY-025          | `revealWriteOnly` naming an unknown table or field, a field that is not write-only, or no table is refused, naming the entry                                                                                                                                                           | ✅     |
| APP-TABLES-WRITE-ONLY-026          | A revealing webhook requiring a non-admin role acts as the system only for an API key presented alone; with a session cookie, or without `revealWriteOnly`, the run acts as that person and a row rule she does not satisfy still refuses her the record                               | ✅     |
| APP-TABLES-WRITE-ONLY-027          | An encrypted value written by a create, an update, a batch or an upsert is stored as a `sovenc:v1:` envelope, never as plaintext                                                                                                                                                       | ✅     |
| APP-TABLES-WRITE-ONLY-028          | An encrypted value written by an MCP tool, an automation or a seed file is stored as an envelope, and the seed command never prints it                                                                                                                                                 | ✅     |
| APP-TABLES-WRITE-ONLY-029          | A run acting as the system reads an encrypted value as its plaintext, while the records API and MCP answer neither the value nor its envelope                                                                                                                                          | ✅     |
| APP-TABLES-WRITE-ONLY-030          | A value read with the wrong key, with a tampered tag, or moved to another field fails with a 5xx naming no value, and is never answered empty                                                                                                                                          | ✅     |
| APP-TABLES-WRITE-ONLY-031          | While `encrypted: migrating`, a value stored earlier in plaintext still reads; with `encrypted: true` it is refused                                                                                                                                                                    | ✅     |
| APP-TABLES-WRITE-ONLY-032          | The migration encrypts every legacy value once, leaves an empty value empty, changes nothing on a second run, and stops on a corrupted envelope naming the row                                                                                                                         | ✅     |
| APP-TABLES-WRITE-ONLY-033          | Writing the mask `***` to an encrypted field is refused, naming the field, and the stored value is kept                                                                                                                                                                                | ✅     |
| APP-TABLES-WRITE-ONLY-034          | Rewriting an encrypted value unchanged records no change; a real change is recorded by name, with neither value nor envelope in the history or the activity log                                                                                                                        | ✅     |
| APP-TABLES-WRITE-ONLY-035          | Run steps, a table webhook and a realtime subscription carry neither an encrypted value nor its envelope                                                                                                                                                                               | ✅     |
| APP-TABLES-WRITE-ONLY-036          | A value a person writes that begins with `sovenc:` is encrypted like any other and reads back unchanged                                                                                                                                                                                | ✅     |
| APP-TABLES-WRITE-ONLY-037          | `encrypted` is refused without `writeOnly`, on another type than long-text, without a table id, or with a default, a view filter or a watched trigger on the field, each naming the field                                                                                              | ✅     |
| APP-TABLES-WRITE-ONLY-038          | A record trigger hands its run neither an encrypted value nor its envelope, on a create or an update, the previous record included, while a record step in the same run reads the plaintext                                                                                            | ✅     |
| APP-TABLES-WRITE-ONLY-039          | A page bound to a record prints `$record._writeOnly.<field>` as `true` for a stored value and `false` for an empty one, the flags the records API answers the same reader, and the page never carries the value                                                                        | ✅     |
| APP-TABLES-WRITE-ONLY-040          | A `visibility.record` rule on `_writeOnly.<field>` shows a component while a value is stored and leaves it out of the page while none is                                                                                                                                               | ✅     |
| APP-TABLES-WRITE-ONLY-041          | A reader the records API gives no presence flag for a field, because its read rule excludes her, gets none on the page: nothing printed, and neither branch of a visibility rule on it drawn                                                                                           | ✅     |
| APP-TABLES-WRITE-ONLY-042          | An admin starting a manual automation whose trigger names a write-only field in `revealWriteOnly` has its record step read the stored value, while every unnamed field, the answer and the run history keep `***`, and the audit trail records who started the run and the field names | ✅     |
| APP-TABLES-WRITE-ONLY-043          | A record step of a run started by hand answers `_writeOnly.<field>` presence beside each masked write-only field, in what later steps template and in the run history                                                                                                                  | ✅     |
| APP-TABLES-WRITE-ONLY-044          | `revealWriteOnly` on a manual trigger is refused without `requiredRole` or naming a field that is not write-only, and on a schedule, each naming the option; beside a role it validates                                                                                                | ✅     |
| APP-TABLES-WRITE-ONLY-045          | An edit form bound to a record draws each write-only field it lists as an empty control whose helper says Set or Not set, and the page never carries the value                                                                                                                         | ✅     |
| APP-TABLES-WRITE-ONLY-046          | Saving that edit form with the control empty, or holding only spaces, keeps the stored value, and with a value replaces it, and the reopened page carries neither value                                                                                                                | ✅     |
| APP-TABLES-WRITE-ONLY-047          | A reader whose field write rule refuses a write-only field gets no control for it in an edit form, and a save naming it changes nothing                                                                                                                                                | ✅     |
| APP-TABLES-WRITE-ONLY-048          | A `visibility.record` on a presence flag the reader holds none for draws under no operator, so a "not set" notice written with `neq: true` or `isEmpty: true` is left out as surely as one written with `eq: false`                                                                    | ✅     |
| APP-TABLES-WRITE-ONLY-049          | Gallery cards, which judge `visibility.record` in the browser, read the same presence flags the records API gives the reader, and a flag she holds none for draws under no operator                                                                                                    | ✅     |
| APP-TABLES-WRITE-ONLY-REGRESSION   | A write-only secret is set, rotated and handed over without any reader seeing it                                                                                                                                                                                                       | ✅     |
| APP-TABLES-WRITE-ONLY-REGRESSION-2 | A fleet node pulls the one secret its webhook names, and nobody else reads it                                                                                                                                                                                                          | ✅     |

### Oracle design (why these absence assertions can fail)

The read-strip specs' third control — the same request as an admin **does**
see the value — is unavailable here by design. Each spec instead carries:

1. A database probe proving the secret **is** stored, so absence from an answer
   is a refusal rather than an empty column.
2. An **unflagged twin**: `sso_client_id`, the same field type on the same row
   without `writeOnly`, asserted **present** in the same answer.
3. A raw-text `not.toContain` on an odd, searchable marker where the shape is
   not fixed.

-018 to -025 (DEC-506) also carry a positive control: the API-key caller of a
webhook naming the field receives the real value. Each then asserts what stays
masked beside it — the twin automation without the option, an unnamed field, the
run history, the cookie caller, the manual run, the called automation. -024 and
-025 pair each refusal with a config that must validate, so a refusal for the
wrong reason (an unknown key) cannot pass.

### Presence on pages, a named reveal for a manual run, and the edit form (`-039` to `-047`)

Three readers work with a write-only field without being shown its value: a page
bound to the record, a maintenance automation a person starts by hand, and an
edit form.

- **Pages read presence, no new key.** `$record._writeOnly.<field>` is the
  same boolean the records API answers, readable in templates and in
  `visibility.record`, for exactly the readers the API gives it to. A reader
  whose read rule excludes the field gets nothing, so a visibility rule cannot
  be used to learn what the API would not tell her (`-041`).
- **A manual trigger can name what its run reads.** `revealWriteOnly` on a
  `manual` trigger, beside a declared `requiredRole`, lets the run's record
  steps read the named fields as stored. The starter's role is checked on every
  road that starts the run, and a starter without it is answered `404` with no
  run (`APP-AUTOMATION-TRIGGER-MANUAL-010`). Sovrium keeps no copy: the run
  history and every answer keep `***` (limits below), and the audit trail records
  the starter and the field names (`-042`). A schedule has no person to answer
  for a reveal, so it is refused there (`-044`). Every run started by hand also
  answers presence flags beside the mask, so a backfill tests presence without
  parsing `***` (`-043`).
- **An edit form sets or replaces.** A write-only field listed in an edit form
  bound to a record is an empty control saying Set or Not set: empty keeps the
  stored value, a value replaces it, and the field's write rule decides who
  gets the control (`-045` to `-047`). Create forms are unchanged.

**Oracle.** Each spec keeps the file's design: a database probe that the value
is stored, the visible twin drawn or delivered in the same answer, and a raw
`not.toContain` of the odd marker. `-041` and `-047` each carry a positive
control for the same reader (the flag she does hold, the control she may
write), so their absences cannot pass on a page that reads no presence at all.

**The limits (DEC-1308, `-046`, `-048`, `-049`).**

- **A gate on a flag the reader does not hold is false, whatever its
  operator** (`-048`). The one shared evaluator judges it, in kanban and gallery
  cards too (`-049`, the gallery as the representative). A `visibility.record` on
  or under a `repeat` is refused at validation, and a record drawer's
  `visibleWhen` cannot name `_writeOnly.<field>` (refused as a field the table
  does not have).
- **A control the server judges cannot name the flag (DEC-1314).** A button
  field's and a row action's `visibleWhen` and `disabledWhen`, and a
  record-bound button's `disabledWhen`, are judged on the stored row, which
  carries no flag.
  Such a
  condition is refused at validation, pointing at `visibility.record` for what
  is drawn and at a guard inside the automation for what may run, whose record
  step answers the presser's flags (`APP-TABLES-FIELD-TYPES-BUTTON-030`,
  `-031`, in the button field's story, this one being at its criteria cap).
  Every other place a config names a field in a condition (form rules, view
  and page filters, row and business rules, trigger conditions, record step
  filters) already refuses `_writeOnly.<field>` as a field the table does not
  have; a chart's `barColor` reads the flag the records API gives the reader,
  like a gallery card.
- **Spaces are empty.** A write-only control holding only spaces keeps the
  stored value, on the native post and through the island alike (`-046`:
  the island's save goes through the form route that trims).
- **The records API keeps its own write semantics.** `PATCH` omitting the
  field keeps the value; `null` or `''` clears it, which is the one road an
  operator has to retire a secret. Only the form reads empty as "keep", because
  a control that is never prefilled cannot tell untouched from cleared.
- **What a revealing run does with a value is its author's.** The masks cover
  what Sovrium records and answers (history, step outputs, approval messages,
  the run's answers), for the value as stored and in its JSON- and URL-escaped
  spellings; a step that transforms the value, writes it to another field,
  sends it out, or prints it from a `code` step's console (which reaches the
  server log as printed) is outside them. The manual says so where the option
  is documented.

### Encrypted at rest (`-027` to `-037`)

> Decisions DEC-1268, DEC-1272; engine design ADR-060.

`writeOnly` keeps a value from every reader, but stores it as plaintext: a
database dump, a snapshot or a leaked database credential reveals it.
`encrypted` on a write-only `long-text` field stores it as an envelope instead,
`sovenc:v1:<key fingerprint>:…`, AES-256-GCM under a key derived from the
instance's root secret, bound to the table and the field by their ids.

```yaml
fields:
  - id: 4
    name: secret_value
    type: long-text
    writeOnly: true
    encrypted: migrating # every new write is encrypted; plaintext stored earlier still reads
```

`sovrium migrate --encrypt-fields` then encrypts the values stored before, and
`encrypted: true` refuses any plaintext left. The migration never runs at boot,
never encrypts twice, and stops on a corrupted envelope naming the row.

Every road a value is written by encrypts it. Only a run acting as the system
reads the plaintext; every other reader gets the masked answer above. A value that
cannot be decrypted (wrong key, tampered, moved to another field) fails the
read with a 5xx naming no value, rather than answering an empty one.

**What it does not protect against**, stated in the manual as plainly as here:
someone holding the host or the running process; a key kept in a file under the
data directory, which `sovrium backup` archives with the data (set
`SOVRIUM_ENCRYPTION_KEY` in the environment); a caller allowed to reveal the
value and any automation that sends it on; copies made before the field was
encrypted, which is why a secret ever stored in plaintext is rotated; and a lost
key, which loses the values.

### A condition on the value itself

A `visibleWhen` or `disabledWhen` of a button field or a row action that reads a
write-only field's own value is refused at validation (DEC-1430, DEC-1814,
`APP-TABLES-FIELD-TYPES-BUTTON-032`).

### Implementation References

- **Canonical predicate**: `src/domain/models/app/tables/field-read-filter-service.ts` (`isFieldReadableByCaller` judges a write-only field before the admin override)
- **Sort**: `src/presentation/api/tables/sort-validation.ts`
- **Realtime whitelist**: `src/domain/models/app/tables/read-access-plan-service.ts`
- **Export**: `src/presentation/api/tables/export-handlers.ts`
- **MCP**: `src/presentation/api/mcp/tool-call.ts`, `tool-call-helpers.ts`, `tool-compiler.ts`
- **Run-history redaction**: `src/application/use-cases/automations/redact-secrets.ts`, `run/secret-props.ts`, `run/step-record.ts`
- **Record history**: `src/infrastructure/database/table-queries/query-helpers/activity-log-helpers.ts`
- **Table webhooks**: `src/application/use-cases/tables/record-webhook-outbox.ts`
- **Called automations (-017)**: `src/application/use-cases/automations/run/automation-call-invoker.ts` (`buildSubAutomationRun` hands the callee its caller's write-only inheritance: blind when the chain began by hand, and the chain's ledger of called-run reads) and `action-handlers/record/read-output.ts` (`readsWriteOnly` is `access.kind === 'system'` and not blind); the ledger masks the caller's step records (`run/step-record.ts`) and its answers (`RunAutomationResult.calledWriteOnly`), see `run/write-only-values.ts`
- **Answers to a machine (-018..-026, DEC-506)**: `src/domain/models/app/automations/trigger/webhook.ts` (`revealWriteOnly`, the schema); the masking it narrows is `buildSyncResponse` in `src/presentation/api/automations/webhook-sync-response.ts` over `writeOnlyValuesOfRun` in `src/application/use-cases/automations/run/write-only-values.ts`; the API-key-only clause needs the credential kind the request authenticated with (`src/presentation/api/middleware/request-credential.ts` reads the header); the validation is new app-level trigger validation beside `webhook-session-validation.ts`
- **Sibling stories**: [`field-read-strip-response-shapes.md`](./field-read-strip-response-shapes.md) (every response shape honours the field predicate), [`top-role-admin-doors.md`](./top-role-admin-doors.md) (the admin override this rule does not cross)

---

## Coverage Summary

| User Story                              | Title             | Spec Count               | Status   |
| --------------------------------------- | ----------------- | ------------------------ | -------- |
| US-TABLES-PERMISSIONS-WRITE-ONLY-FIELDS | Write-only fields | 49 @spec + 2 @regression | Complete |
