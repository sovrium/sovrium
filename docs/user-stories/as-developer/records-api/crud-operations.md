# CRUD Operations

> **Feature Area**: Records API
> **Schema**: `src/domain/models/app/tables/`
> **API Routes**: `POST /api/tables/:tableId/records`, `GET /api/tables/:tableId/records`, `GET /api/tables/:tableId/records/:recordId`, `PATCH /api/tables/:tableId/records/:recordId`, `DELETE /api/tables/:tableId/records/:recordId`

---

## US-RECORDS-API-CRUD-OPERATIONS-CREATE-RECORD: Create Record

**As a** developer,
**I want to** create new records in a table via API,
**so that** users can add data in my application.

> **Read side**: retrieving an individual record by ID is
> [US-RECORDS-API-CRUD-OPERATIONS-GET-SINGLE-RECORD](#us-records-api-crud-operations-get-single-record-get-single-record)
> below.

### API Request

```json
POST /api/tables/1/records
{
  "fields": {
    "email": "john@example.com",
    "first_name": "John",
    "last_name": "Doe"
  }
}
```

### Acceptance Criteria

| Spec ID                                                          | Criterion                                                                                                                                                          | Status |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-RECORDS-CREATE-001                                    | Returns 201 Created with record data                                                                                                                               | ✅     |
| API-TABLES-RECORDS-CREATE-002                                    | Returns 404 Not Found for non-existent table                                                                                                                       | ✅     |
| API-TABLES-RECORDS-CREATE-003                                    | Returns 400 Bad Request with a `VALIDATION_ERROR` when a required field is missing                                                                                 | ✅     |
| API-TABLES-RECORDS-CREATE-004                                    | Returns 409 Conflict for a unique-constraint violation                                                                                                             | ✅     |
| API-TABLES-RECORDS-CREATE-005                                    | Returns 401 when not authenticated                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-CREATE-006                                    | Returns 404 for a member without create permission (S1 anti-enumeration)                                                                                           | ✅     |
| API-TABLES-RECORDS-CREATE-007                                    | Returns 201 Created with all fields when the caller may write them                                                                                                 | ✅     |
| API-TABLES-RECORDS-CREATE-008                                    | Returns 404 when a member writes a write-protected field (S1)                                                                                                      | ✅     |
| API-TABLES-RECORDS-CREATE-009                                    | Returns 404 for a member writing a protected `email` field (S1)                                                                                                    | ✅     |
| API-TABLES-RECORDS-CREATE-010                                    | Returns 400 for readonly fields: writing `id` is a validation error, not a permission error                                                                        | ✅     |
| API-TABLES-RECORDS-CREATE-011                                    | Returns 404 for the first forbidden field when the payload mixes permitted and forbidden ones (S1)                                                                 | ✅     |
| API-TABLES-RECORDS-CREATE-012                                    | Validates URL format for URL fields                                                                                                                                | ✅     |
| API-TABLES-RECORDS-CREATE-013                                    | Returns 201 with the response filtered to the fields the caller may read                                                                                           | ✅     |
| API-TABLES-RECORDS-CREATE-014                                    | Uses the database defaults for a field omitted from the request                                                                                                    | ✅     |
| API-TABLES-RECORDS-CREATE-015                                    | Creates an activity log entry naming the action, the actor and the record, with no field values                                                                    | ✅     |
| API-TABLES-RECORDS-CREATE-020                                    | `required` text field accepts a one-character value and rejects only empty/whitespace                                                                              | ✅     |
| API-TABLES-RECORDS-CREATE-021                                    | A field named `user_id` round-trips through create and read-back                                                                                                   | ✅     |
| API-TABLES-RECORDS-CREATE-022                                    | A `required` `user_id` is satisfied by supplying it                                                                                                                | ✅     |
| API-TABLES-RECORDS-CREATE-023                                    | `user_id` as half of a composite primary key is writable                                                                                                           | ✅     |
| API-TABLES-RECORDS-CREATE-024                                    | Every malformed url in one request is reported, not only the first                                                                                                 | ✅     |
| API-TABLES-RECORDS-CREATE-025                                    | A malformed url is validated even when a VALID url field is declared before it                                                                                     | ✅     |
| API-TABLES-RECORDS-CREATE-026                                    | Every missing required field is named, not only the first                                                                                                          | ✅     |
| API-TABLES-RECORDS-CREATE-027                                    | Every blank required field is named, not only the first                                                                                                            | ✅     |
| API-TABLES-RECORDS-CREATE-028                                    | Every readonly computed field written is named, not only the first                                                                                                 | ✅     |
| API-TABLES-RECORDS-CREATE-029                                    | A rejected option value names the field that carried it                                                                                                            | ✅     |
| API-TABLES-RECORDS-CREATE-030                                    | A rejected format value names the field that carried it                                                                                                            | ✅     |
| API-TABLES-RECORDS-CREATE-035                                    | A field the table does not declare is refused with 400 naming it, and nothing is written, on SQLite and PostgreSQL                                                 | ✅     |
| API-TABLES-RECORDS-CREATE-036                                    | A create that leaves out a required field its writer may not read is refused without naming that field, while a missing required field she may read is still named | ✅     |
| API-RECORDS-CRUD-OPERATIONS-CREATE-RECORD-REGRESSION             | User creates records                                                                                                                                               | ✅     |
| API-RECORDS-CRUD-OPERATIONS-CREATE-RECORD-USER-ID-REGRESSION     | User creates records carrying a `user_id` column                                                                                                                   | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-CREATE-RECORD-MULTI-ERROR-REGRESSION | Developer sees every offending field in one response                                                                                                               | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-CREATE-RECORD-CONSTRAINT-REGRESSION  | A rejected value names the field that carried it                                                                                                                   | [ ]    |

### One request, every offending field — API-TABLES-RECORDS-CREATE-024..028

A developer who submits a record with three problems is told about three problems: each
validation rule inspects every declared field and reports every offender.

**Wire contract.** `success` / `error` / `message` / `code` / `field` describe the **first**
offender. An `errors: [{ field, message }]` array carries the full set in table field-declaration
order: the `errors` member of `validationErrorResponseSchema`, part of the `apiErrorSchema` union
that `validate-request.ts` serves for body validation. It is not `ValidationError.details`, whose
`record` key is a batch-row ordinal.

API-TABLES-RECORDS-CREATE-025 asserts the row is **absent**, not merely that an error came back.

**Scope.** Accumulation happens **within** one rule. `validateRecordCreation` yields its rules
sequentially, so the first failing _rule_ short-circuits: a missing required field and a malformed
url in the same request report the required-field failure alone.

The field-permission rule is deliberately **excluded**: its answer is the `404` of a missing
resource and names no field (S1 anti-enumeration).

**Client scope.** Server-side only. The crud-form island reads `code` + `field` and renders the
first error.

### A constraint rejection names its field — API-TABLES-RECORDS-CREATE-029/030

A `single-select` or `status` value outside the declared options is refused **before** the write
with the field-scoped `422 VALIDATION_ERROR` that `multi-select`, `email` and `url` answer
(DEC-710, `CREATE-029`). A rejection that happens **at** the write, because the value reaches a
column whose `CHECK` or `FOREIGN KEY` refuses it (a format, a range, a length, a link), names its
field too (`CREATE-030`).

**The answer is a translation, not a second validation.** The database constraint is the **single
decider**; the field name is recovered from the rejection, because constraints are emitted with the
field in their name:

| Constraint name            | Emitted for                              |
| -------------------------- | ---------------------------------------- |
| `check_<field>_enum`       | `single-select` / `status` membership    |
| `check_<field>_format`     | `barcode` format, `color` hex            |
| `check_<field>_range`      | `rating`, `progress` bounds              |
| `check_<field>_max_length` | text length ceiling                      |
| `check_<field>_max_items`  | `multi-select` / `array` item ceiling    |
| `check_<field>_max_files`  | `multiple-attachments` ceiling           |
| `<table>_<field>_fkey`     | `relationship` / `user` referential link |

Postgres hands the name back on the driver error's `constraint` property; SQLite writes it into the
message (`CHECK constraint failed: check_status_enum`).

**Wire contract, identical to 024..028.** The answer carries the same `field` key and
`errors: [{ field, message }]` array, so a caller parses one shape for every `400`.

**What the answer may name (S4).** The message is never derived from the driver's own text. The
field is named **only when it is a key of the submitted payload**; a derived name absent from the
request is dropped, and the answer keeps the generic wording. 029 pins this with a decoy, a second
constrained column the caller never mentions, asserted absent from the response. Allowed values are
not returned either: an option list is schema the caller has not seen.

### `user_id` is an ordinary column — API-TABLES-RECORDS-CREATE-021/022/023

A table field named `user_id` is the operator's own column and is written like any
other. It round-trips through create and read-back, satisfies a `required`
declaration when supplied, and works as half of a composite primary key.

The name carries no platform meaning:

- **Isolation is by schema, not by name.** `auth.*` and `system.*` are separate
  Postgres schemas precisely so, per
  `docs/architecture/patterns/internal-table-naming-convention.md`, "app authors can
  create any table name without colliding". Every internal `user_id` lives in those
  schemas and is unreachable from a records-API write.
- **There is no RLS.** `current_setting`, `SET LOCAL`, and `CREATE POLICY` appear
  nowhere in the codebase, so no row-level policy depends on this column.
- **The `user` field type does not create it.** That type's own documented example
  names its column `assigned_to`.
- **Reservations are type-driven and reject loudly.** `id` and computed field
  types (`formula`, `rollup`, `created-at`, …) return **400** naming the field
  (`validateReadonlyIdField` / `validateReadonlyComputedFields`).

### What `required` means — API-TABLES-RECORDS-CREATE-020

`required: true` constrains **presence**, not length. `BaseFieldSchema` and
`SingleLineTextFieldSchema` expose no `minLength` option, so a length floor is not
something an operator can declare, observe, or switch off — which means the platform
must not apply one. A one-character value ("A" as a product code, "P" as an initial) is
ordinary business data and is accepted; only a value that supplies nothing — an empty or
whitespace-only string — is rejected, and the rejection names the `required` constraint
the operator actually declared.

The check rejects a value that is empty after trim: the presence check above it tests key
presence only. A password policy is different: its minimum is declared and configurable
(`resolvePasswordPolicy`).

### E2E Spec File

- `specs/records-api/crud-operations/create-record.spec.ts`

### Implementation References

- **Validation rule**: `src/application/use-cases/tables/field-rules.ts` → `validateRequiredFields` (the emptiness branch, message "This field is required")
- **Field schema (no length option exists)**: `src/domain/models/app/tables/fields/field-types/base-field.ts`, `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts`
- **Client-side counterpart**: `src/presentation/islands/crud-form-island/submit-pipeline.ts` → `validateCrudInputs` (the same message)
- **Write filter (CREATE-021/022/023)**: `src/application/use-cases/tables/field-rules.ts` → `filterAllowedFields` — reservation is TYPE-driven, never NAME-driven
- **Readonly fields**: same file → `validateReadonlyIdField`, `validateReadonlyComputedFields`
- **Field formats (CREATE-024/025)**: same file → `validateFieldFormats`
- **Readonly-computed set (CREATE-028)**: `src/domain/models/app/tables/fields/index.ts` → `READONLY_COMPUTED_FIELD_TYPES` = `formula` / `rollup` / `count` / `lookup` / `autonumber`. Authorship and timestamp types (`created-at`, `updated-by`, …) are system-_stamped_: a supplied value is overridden and the request returns 201
- **Envelope**: `src/domain/models/api/error.ts` → `fieldErrorSchema` + `validationErrorResponseSchema`; built in `src/presentation/api/middleware/validation.ts`

---

## US-RECORDS-API-CRUD-OPERATIONS-GET-SINGLE-RECORD: Get Single Record

**As a** developer,
**I want to** retrieve an individual record by its ID via API,
**so that** users can view detailed data in my application.

> **Write side**: creating records is
> [US-RECORDS-API-CRUD-OPERATIONS-CREATE-RECORD](#us-records-api-crud-operations-create-record-create-record)
> above. **List** reads (many records, with filtering and sorting) are a different
> surface entirely — see [filtering-sorting.md](filtering-sorting.md).

### API Request

```
GET /api/tables/1/records/42
GET /api/tables/1/records/42?includeDeleted=true
```

### Acceptance Criteria

| Spec ID                                                     | Criterion                                                                                                                                                                                                                                                             | Status |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-GET-001                                  | Returns 200 OK with record data                                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-GET-002                                  | Returns 404 Not Found for non-existent record                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-GET-003                                  | Returns 401 when not authenticated                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-GET-004                                  | Returns 404 for a user without read permission on the table (S1 anti-enumeration)                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-GET-005                                  | Returns all fields, including restricted ones, for an admin                                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-GET-006                                  | Excludes an admin-only `salary` field from a member's response                                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-GET-007                                  | Returns a minimal field projection for a viewer                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-GET-008                                  | Includes readonly `created-at` / `updated-at` fields in the response                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-GET-009                                  | Returns 404 for a soft-deleted record by default                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-GET-010                                  | Returns the soft-deleted record when `includeDeleted=true` is passed                                                                                                                                                                                                  | ✅     |
| APP-RECORDS-CRUD-SQLITE-001                                 | Create+read round-trip typed correctly under SQLite                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-GET-011                                  | A record read with its current `ETag` in `If-None-Match` answers 304 with an empty body, while a different `ETag` answers 200 with the record                                                                                                                         | ✅     |
| API-TABLES-RECORDS-GET-012                                  | A caller without read permission replaying another caller's valid `ETag` answers 404, never 304 (S1 anti-enumeration)                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-GET-013                                  | A many-to-many field lists only the linked records the reader may read, on the record, on the list, and in the display names beside them                                                                                                                              | ✅     |
| API-TABLES-RECORDS-GET-014                                  | A many-to-one link to a record the reader may not read keeps its key (the value the record stores) but its name appears nowhere, on the record and on the list                                                                                                        | ✅     |
| API-TABLES-RECORDS-GET-015                                  | A `lookup` field copying a value of a linked record the reader may not read is left out of the record, while the link's key stays                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-GET-016                                  | On the list, the `lookup` of every linked record the reader may not read is left out, and the lookups of the others stay                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-GET-017                                  | A `?fields=` selection that names a lookup without its link, alone or beside another field, still leaves out the lookup of a linked record the reader may not read, on the record and on the list                                                                     | ✅     |
| API-TABLES-RECORDS-GET-018                                  | A reader who may not read the relationship field itself still never receives the lookup of a linked record they may not read through it                                                                                                                               | ✅     |
| API-TABLES-RECORDS-GET-019                                  | The trash leaves out the lookup of a linked record its reader may not read                                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-GET-020                                  | An export keeps the lookup column it was asked for and the value of every linked record its reader may read, and leaves out the others: its columns never follow one row                                                                                              | ✅     |
| API-TABLES-RECORDS-GET-021                                  | Grouping a list by a lookup never names a linked record its reader may not read                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-GET-022                                  | A lookup through a many-to-many link carries only the values of the linked records its reader may read, on the record, with `?fields=`, on the list and in a grouping                                                                                                 | ✅     |
| API-TABLES-RECORDS-GET-023                                  | A filter on a lookup treats the value of a linked record its reader may not read as empty: a guess at it finds nothing, and `isEmpty` finds the record                                                                                                                | ✅     |
| API-TABLES-RECORDS-GET-024                                  | A sort on a lookup places a record whose linked record its reader may not read among the empty values                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-GET-025                                  | An aggregate over a lookup counts nothing from a linked record its reader may not read                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-GET-026                                  | A lookup declared through the link a related table holds (a note's project, read on the project) carries only the values of the linked records its reader may read, on the record, on the list and in a grouping                                                      | ✅     |
| API-TABLES-RECORDS-GET-027                                  | A filter on such a lookup treats the linked records its reader may not read as absent: a guess at one finds nothing                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-GET-028                                  | In the trash, a filter or a sort on a lookup treats the value of a linked record its reader may not read as empty, as the list does                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-GET-029                                  | A filter on a many-to-many lookup of a value the linked table computes treats the linked records its reader may not read as absent                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-GET-030                                  | A lookup never reads a linked record in the trash, through a link to one record (many-to-one or one-to-one) as through a link to many: every reader reads it empty, the record keeps the key it stores, and no filter finds the record through the trashed one        | ✅     |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION    | User retrieves records by ID                                                                                                                                                                                                                                          | ✅     |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-2  | A reader revalidates a record with its `ETag`, and a reader who may not see it gets 404 whatever tag it sends                                                                                                                                                         | ⏳     |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-3  | A reader sees only the linked records they may read                                                                                                                                                                                                                   | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-4  | A reader never learns the name of a linked record they may not read                                                                                                                                                                                                   | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-5  | A reader never reads a linked record they may not read through a lookup                                                                                                                                                                                               | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-6  | A hidden linked record reaches its reader through a lookup by no road — a field selection, the grouping, the trash                                                                                                                                                    | ✅     |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-7  | A reader who may not read a link never reads a hidden record through its lookup                                                                                                                                                                                       | ✅     |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-8  | An export keeps a lookup column whose first row is hidden from its reader                                                                                                                                                                                             | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-9  | A hidden linked record neither shows through a many-to-many lookup nor steers a filter, a sort or an aggregate                                                                                                                                                        | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-10 | A hidden note neither shows nor steers through the link that points back at its project                                                                                                                                                                               | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-11 | The trash neither filters nor sorts on a lookup its reader may not read                                                                                                                                                                                               | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-12 | A hidden label steers no filter through a lookup of a value its view computes                                                                                                                                                                                         | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-13 | A label, a brief or a note in the trash is copied onto no project by a lookup                                                                                                                                                                                         | [ ]    |
| API-TABLES-RECORDS-GET-031                                  | A record read names its linked records by their ids as strings (the many-to-one key and every many-to-many key, on the record and on the list), and its `_display` labels are unchanged                                                                               | ✅     |
| API-TABLES-RECORDS-GET-032                                  | A one-to-many field reads the ids of the records whose reciprocal key points back at the record, as strings, with their labels under `_display`, on the record and on the list. It reads an empty list when none points back                                          | ✅     |
| API-TABLES-RECORDS-GET-033                                  | A one-to-many field leaves out a pointing record in the trash, on the record and on the list                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-GET-034                                  | A link to many records (one-to-many or many-to-many) into a table its reader may not read is left out of the record, its ids and its labels, on the record and on the list, as a count over the same link already is; a reader who may read that table reads the link | ✅     |
| API-TABLES-RECORDS-GET-035                                  | A link to many records that a field rule withholds from its reader is left out of the record, its ids and its labels, on the record and on the list, as any other withheld field is                                                                                   | ✅     |
| API-TABLES-RECORDS-GET-036                                  | A count or a lookup read through a link to many records that a field rule withholds from its reader is left out of the record, on the record and on the list, as the link itself is                                                                                   | ✅     |
| API-TABLES-RECORDS-GET-037                                  | On a table listed in `auth.scopeTables`, a reader holding one grant lists only the row it admits, with the fields she may read; a row in which she may read no field is not listed and is not counted                                                                 | ✅     |
| API-TABLES-RECORDS-GET-038                                  | On a scope table, a reader holding one grant reads the row it admits by its id, with the fields she may read, and every other row answers 404                                                                                                                         | ✅     |
| API-TABLES-RECORDS-GET-039                                  | A built-in `viewer` is not shown a link to many records, on SQLite as on PostgreSQL; a reader who is shown a link into a scope table sees only the rows she may read (ids and labels), on the record and on the list                                                  | ✅     |
| API-TABLES-RECORDS-GET-040                                  | A reader whose role may read no field of a table is answered 404 for the whole table, on the list and on each record                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-GET-041                                  | An export leaves out the column of a link to many records, a count or a lookup its reader may not read, header included, whether or not the export names it, in CSV as in JSON                                                                                        | ✅     |
| API-TABLES-RECORDS-GET-042                                  | On every table, field rules or none, a reader left with no field of a record, by a write-only field and the built-in role defaults alike, is answered 404 for the whole table, on the list and on each record, as a table that does not exist                         | ✅     |
| API-TABLES-RECORDS-GET-043                                  | An export of a table its reader may read no field of answers exactly as an export of a table that does not exist: the same 404 and the same body, in CSV and in JSON                                                                                                  | ✅     |
| API-TABLES-RECORDS-GET-044                                  | An MCP list tool over a table its reader may read no field of answers exactly as a tool the server does not have, as does one of a table out of her reach                                                                                                             | ✅     |
| API-TABLES-RECORDS-GET-045                                  | On a scope table, an aggregate agrees with the rows the reader can list: its count, and every sum it answers, covers the rows a grant admits and no other                                                                                                             | ✅     |
| API-TABLES-RECORDS-GET-046                                  | Under field rules, an aggregate counts only the rows its reader may read a field of, as the list lists them; a table its reader may read no field of answers its aggregate exactly as one that does not exist                                                         | ✅     |
| API-TABLES-RECORDS-GET-047                                  | A reader left with no field of a table by a write-only field and the built-in role defaults reads its aggregate exactly as that of a table that does not exist, while a reader who lists the table counts the rows he lists                                           | ✅     |
| API-RECORDS-CRUD-OPERATIONS-GET-SINGLE-RECORD-REGRESSION-14 | A client joins a contact to its company and tags by id, on either engine                                                                                                                                                                                              | [ ]    |

### Reading a record is a permission projection, not just a row fetch

A GET composes three filters, and each has its own failure shape:

- **Authentication** gates the request before anything else: no session, 401
  (GET-003).
- **Table-level read permission** decides whether the caller may see the table at
  all. A denial answers **404**, never 403, so the status code cannot be used to
  confirm that a table the caller may not read exists (S1 anti-enumeration).
  GET-004 pins that with a viewer reading a restricted table.
- **Field-level read permission** decides which columns survive into the response.
  The record is still returned; restricted keys are simply absent. GET-005 (admin
  sees every field), GET-006 (member cannot see `salary`) and GET-007 (viewer sees
  a minimal projection) pin three rungs of that ladder. GET-008 pins the other
  direction — readonly/computed columns are present on read even though they are
  rejected on write.
- **Soft-delete visibility** decides whether a `deleted_at`-bearing row is
  reachable. The default is invisible-and-404 (GET-009); `includeDeleted=true` opts
  back in (GET-010). It is the one filter a caller can switch off, which is exactly
  why both directions are asserted.

A single-record read carries the same validators as a list (see
[Conditional reads](filtering-sorting.md#conditional-reads-etag-and-304-list-057--list-060)): an
`ETag` computed over the bytes the caller receives, `Cache-Control: private, no-cache`, and a `304`
when the tag still matches (GET-011). The ORDER matters more here than anywhere else, and GET-012
pins it: the permission checks run before the tag is compared, so a tag copied from someone who may
read the record still answers **404** to someone who may not.

`APP-RECORDS-CRUD-SQLITE-001` sits alongside these because SQLite is the
zero-config default engine and the read path is where value **types** diverge:
`number` must come back as a JS number rather than a string, and `checkbox` as
`true`/`false` rather than SQLite's native `INTEGER` 0/1. It drives a full
create-then-read round-trip on a SQLite-backed app and asserts both directions,
including the `false`/`0` boundary that a truthy-only coercion would mask.

### A lookup answers to the linked record's read rule, by every road

A `lookup` copies a field of the linked record onto the record, so it is the linked record's value and answers to its read rule (GET-015, GET-016). GET-017 to GET-021 pin every road the value can take: a `?fields=` selection that names the lookup without its link, a role that may not read the relationship field, the trash, the export, a grouping.

- **An export's columns are the ones asked for, or the table's** (GET-020), whatever its first row carries.
- **A many-to-many lookup** (GET-022) carries the values of the linked records the reader may read, as the relationship field does (GET-013); when none remains, it is left out.
- **Filters, sorts and aggregates** (GET-023 to GET-025) evaluate a record whose lookup the reader may not read as if the lookup were empty. The list agrees with what the reader receives: `isEmpty` finds a record whose linked record is hidden, and a sort places it among the empty values.
- **A lookup declared through the link a RELATED table holds** (GET-026, GET-027: `relationshipField` naming the related table's many-to-one back to this one, one project to many notes) follows the many-to-many rule. The trash filters and sorts by the same rule (GET-028), and so does a many-to-many lookup of a value the linked table computes (GET-029).
- **A linked record in the trash** (GET-030, DEC-228 point 2) is logically gone: it contributes nothing to a `rollup`, a `count` or a lookup over its link, for every reader. The key stays, because it is the record's own value.

A **rollup** or a **count** over a to-many link is a field the app declares to publish an aggregate. A rollup aggregates every linked record regardless of the reader's row rules; what a count counts is stated in [US-RECORDS-API-CRUD-OPERATIONS-READ-AGREEMENT](#us-records-api-crud-operations-read-agreement-every-read-of-a-table-agrees-with-the-list).

### A linked record is named by its id as a string — API-TABLES-RECORDS-GET-031

A record's id reads as a string, and a relationship stores the related record's
id, so a client joins the two by comparing them: `company: "1"` and
`tags: ["1", "2"]`, on the record and on the list, with `_display` unchanged. The
write surfaces are pinned in `relationship.md`
(`APP-TABLES-FIELD-TYPES-RELATIONSHIP-030`).

### A one-to-many field reads the records that point back — API-TABLES-RECORDS-GET-032 to 035

A one-to-many relationship stores nothing on its own row: its links are the
rows of the related table whose many-to-one key, named by `reciprocalField`,
points at the record. The contract follows GET-031: the read names the
pointing records by their ids as strings, `site_visits: ["1", "2"]`, with their
`displayField` labels under `_display`, on the record and on the list; a record
nobody points at reads `[]`. A pointing record in the trash is left out, as a
`count` or a `rollup` over the same link leaves it out.

A link to many is a read of its related table, so it follows the rule a
`count`, a lookup and a relationship's label follow (API-TABLES-RECORDS-GET-034):
to a reader the related table refuses, the field is left out of the record —
no ids, no labels — rather than listing records she may not open. A list of
ids tells her those records exist and how many there are, which is what a
withheld count already keeps from her. The link is a field of the record too,
so a field rule that withholds it holds as it does for any other field
(API-TABLES-RECORDS-GET-035).

A row in which its reader may read no field is not a row she may read. Access
is decided in one order: the table's own read rule, then, on a table listed in
`auth.scopeTables`, the grants that admit rows, then the field rules. A row left
with no readable field is not listed and not counted (GET-037), answers 404 when
it is read by its id (GET-038), and is not named by a link to many records
(GET-039); a row a grant admits answers with every field she may read. A reader
whose role may read no field of a table at all is answered 404 for the whole
table (GET-040).

The rule holds on every table, not only on one that declares field rules or is
listed in `auth.scopeTables`: whether a row is left is decided from what its
reader would actually receive, once every trim has run — the field rules, the
write-only fields, the related-value rules and the built-in role defaults. A
row that would carry no field of the table is dropped, and a table where every
row would is answered 404 (GET-042). The built-in `viewer` defaults still keep
a link to many records out of a viewer's record, identically on both database
engines; a reader who is shown the link — a member, or a role a field rule
gives it — sees in it only the rows she may read (GET-039). The refusal is the
same answer on every surface: an export answers it as an export of a table that
does not exist (GET-043), and an MCP list tool as a tool the server does not
have, as one over a table out of the caller's reach does (GET-044).

### E2E Spec File

- `specs/records-api/crud-operations/get-single-record.spec.ts`

### Implementation References

- **Route handler**: `src/presentation/api/tables/record-read-handlers.ts` → `handleGetRecord` — resolves the table, applies the guards below, and shapes the response
- **Read program**: `src/application/use-cases/tables/table-operations.ts` — the table lookup is `app.tables.find((t) => String(t.id) === tableId || t.name === tableId)`, i.e. by DECLARED id, so a config may number its tables with gaps (the rollup in the spec file relies on this)
- **Field-level read projection (GET-006/007)**: `src/domain/models/app/tables/field-read-filter-service.ts` → `filterReadableFields` — drops keys the caller's role may not read, rather than failing the request
- **Row-level read guard (GET-005)**: `src/presentation/api/tables/row-level-read-helpers.ts` and `src/presentation/api/tables/row-level-guard.ts` — denials answer 404, never 403 (S1 anti-enumeration)
- **`includeDeleted` parsing (GET-009/010)**: `src/presentation/api/tables/param-parsers.ts` — soft-deleted rows are invisible unless the caller opts in
- **Value serialization (APP-RECORDS-CRUD-SQLITE-001)**: `src/domain/models/app/tables/record-transformer-service.ts` → `transformRecord` / `transformRecords` — where SQLite's `INTEGER` booleans and string-form numerics are coerced back to JS types
- **Hidden lookups** (GET-015 … GET-030): `src/application/use-cases/tables/hidden-lookup-omission.ts` (the omission), `src/application/use-cases/tables/lookup-read-masks.ts` and `src/infrastructure/database/table-queries/query-helpers/lookup-read-mask.ts` (filters, sorts and aggregates), `src/infrastructure/database/lookup/lookup-view-generators.ts` (the lookup view)
- **Response contract**: `src/domain/models/api/common.ts` → `timestampSchema`, the validator that makes the `createdAt`/`updatedAt` envelope in GET-008 a hard requirement rather than a convention

---

## US-RECORDS-API-CRUD-OPERATIONS-READ-AGREEMENT: Every read of a table agrees with the list

**As a** developer whose app narrows what each role may read of a table,
**I want to** have every other read of that table answer what its list answers the same reader,
**so that** no page, figure or error tells a reader about a row, a field or a table the list keeps from her.

### Behavior

The list is the reference read. A list drawn on the server, inside a page, draws the rows the list API lists the same reader, with the fields that read shows her, and its pager counts those rows alone: on a table listed in `auth.scopeTables` that is the rows a grant admits, and on a table she may read no field of it is no row at all.

A table a reader may not read — refused by its read rule, or a table she may read no field of — is answered on its list and its aggregate exactly as a table that does not exist, whatever the query asks: a query the endpoint would refuse as malformed is answered `404`, body for body, rather than `400`.

A page that shows one record — a page bound to the record its route names, or a collection page — shows it only when the list admits it, with the fields that read shows her, and answers any other record exactly as a record that does not exist: on a scope table that is every record no grant admits, and on a table she may read no field of — by its field rules, or because the one field she could read is write-only — it is every record.

A grid over a table she may read no field of is drawn exactly as a grid over a table she may not read: no grid, and nothing on the page marking the table readable. The table's permissions and views answer it as a table that does not exist.

A table whose only fields are computed from a table its reader may not read (a link to that table, and the lookups, rollups, counts and formulas read through it) closes its rows to her, as a table she may read no field of does. Its list, its aggregate and its export answer exactly as a table that does not exist, and each of its records, on the records API and on a record page, exactly as a missing one.

A `count` field over a link to many records counts only the linked rows the reader's list of the related table admits: on a table where a grant admits the rows she reads, the rows a grant admits. A reader whom that list admits no row has the count withheld, as any value read from a table she may not read is.

A table whose list admits a reader no row (a scope table where no grant admits her, or a table she may read no field of) is answered as a table that does not exist on every read around it as well: its trash, by its own route and by the list's `deleted=true` query, its definition, the definition of each of its views, the records a view returns and its export, whatever the export asks. The list of tables does not name it. Where a grant admits her rows, the trash lists the removed rows a grant admits, and a view and the export list the rows a grant admits, whether or not a row rule also keeps her to the rows she is assigned.

Favorites and recent items list back only the records the reader's list of their table admits: an entry for a record her list does not admit, for a removed record and for a missing one are all dropped alike. Keeping or opening a record of a table the app does not declare, or of a table whose list admits her no row, is refused exactly as for a table that does not exist, and an entry already on file for such a table is never listed back.

Restoring a removed record her list does not admit, alone or in a batch, answers exactly as restoring a missing one and leaves the record removed.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                                               | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-GET-048                   | On a scope table, a list drawn on the server agrees with the list API: it draws the rows a grant admits, with the fields the grant reads, and its pager counts those rows alone                                                                                                                         | ✅     |
| API-TABLES-RECORDS-GET-049                   | A list drawn on the server of a table its reader may read no field of draws no row and counts none, as the list API answers it as a table that does not exist                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-GET-050                   | A table its reader may not read answers its list and its aggregate exactly as a table that does not exist, whatever the query asks, a malformed query included                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-GET-051                   | On a scope table, a record page shows a record only when the list admits it, with the fields the grant reads, and answers a record the list does not admit exactly as a missing one                                                                                                                     | ✅     |
| API-TABLES-RECORDS-GET-052                   | A record page of a table whose field rules leave its reader no field answers every record exactly as a missing one, as the records API does                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-GET-053                   | A record page of a table whose only field its reader could read is write-only answers every record exactly as a missing one, as the records API does                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-GET-054                   | A grid over a table its reader may read no field of is drawn exactly as a grid over a table she may not read, and the table permissions and views routes answer it as a table that does not exist                                                                                                       | ✅     |
| API-TABLES-RECORDS-GET-055                   | A table whose only fields are computed from a table its reader may not read, a link to it and a count, a rollup or a formula over it, answers its list, aggregate and export exactly as a table that does not exist, and each record, on the records API and on a record page, exactly as a missing one | ✅     |
| API-TABLES-RECORDS-GET-056                   | A count over a link to many records counts only the linked rows its reader may list, on a table where a grant admits the rows she reads, on the record and on the list                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-GET-057                   | A count over a link to many records into a table whose list admits its reader no row is withheld from her, as any value read from a table she may not read is, on the record and on the list                                                                                                            | ✅     |
| API-TABLES-RECORDS-GET-058                   | The trash of a table lists its reader only the removed rows her list admits, and answers a reader whom the list admits no row exactly as a table that does not exist                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-GET-059                   | Favorites and recent items list back only the records the reader's list admits, and drop an entry for a record her list does not admit, a removed record and a missing one alike                                                                                                                        | ✅     |
| API-TABLES-RECORDS-GET-060                   | Keeping or opening a record of a table the app does not declare, or of a table whose list admits its reader no row, is refused exactly as for a table that does not exist, and such entries are never listed back                                                                                       | ✅     |
| API-TABLES-RECORDS-GET-061                   | The list of tables leaves out a table whose list admits its reader no row, and that table's definition and its view definitions answer exactly as a table that does not exist                                                                                                                           | ✅     |
| API-TABLES-RECORDS-GET-062                   | The records of a view and the export list a reader the rows her list admits, and answer a reader whom the list admits no row exactly as a table that does not exist, whatever the export asks                                                                                                           | ✅     |
| API-TABLES-RECORDS-GET-063                   | Restoring a removed record its reader's list does not admit, alone or in a batch, answers exactly as restoring a missing one and leaves it removed                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-GET-064                   | A favorite and a recent item are kept per table: the same record id kept in two tables is two entries, and removing or reopening one leaves the other in place                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-READ-AGREEMENT-REGRESSION | A reader is answered by every read of a table what its list answers her                                                                                                                                                                                                                                 | ✅     |

### E2E Spec File

- `specs/records-api/crud-operations/every-read-of-a-table-agrees.spec.ts`

### Implementation References

- **The server-drawn read**: `src/presentation/render/resolve/record-read-gate.ts` (`readRowsForCaller`)
- **The rows a reader may list**: `src/application/use-cases/tables/row-read-admission.ts` (`readerRowsOf`, `filterToReaderRows`)
- **The query validation of the read routes**: `src/presentation/api/tables/record-routes.ts`
- **The single-record read of a page**: `src/presentation/render/resolve/record-read-gate.ts` (`gateRecordForCaller`, `callerRecordGateOf`)
- **The table as a grid's reader may see it**: `src/presentation/api/pages/caller-table-reader.ts` (`readTableAsCaller`)
- **The routes that refuse a table with no reader row**: `src/presentation/api/tables/readable-table-gate.ts` (`refuseTableWithNoReaderRow`, `refuseUnreadableTable`)
- **The per-user favorites and recent items**: `src/application/use-cases/tables/user-entity-lists.ts`

---

## US-RECORDS-API-CRUD-OPERATIONS-DEFAULT-OVERRIDABLE: A field default is an overridable fallback, not a write-lock

**As a** developer,
**I want to** have a user-declared field `default` used as a fallback when the field is omitted on create, while still allowing an explicit value to override it,
**so that** I can declare sensible defaults (including on required fields) without making the field unwritable.

### Behavior

A field's `default` is documented as _"Default value for this field when creating new records"_ (`src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts`) — the schema's own example pairs `required: true` WITH `default: 'Untitled'`. The `default` is therefore a **fallback** applied when the field is **omitted**, and the field must remain **overridable** on create. At the DB layer the `default` becomes a column `DEFAULT` clause, so:

- Omitting the field on create → the default is stored.
- Supplying an explicit value → that value overrides the default.
- A `required: true` field with a `default` is **satisfiable both ways** — omitting it stores the default (satisfying the required constraint), supplying a value overrides it.

Readonly-ness is **type-driven, not default-driven**. System / computed field _types_ — `created-at`, `updated-at`, `created-by`, `updated-by`, `autonumber`, `formula`, `rollup`, `count` — stay read-only by virtue of their TYPE (e.g. `formula` columns are emitted as `GENERATED ALWAYS AS`). A user-declared `default` never makes a system or computed field writable.

### Configuration

```yaml
tables:
  - name: articles
    fields:
      - { name: title, type: single-line-text, required: true }
      # `status` has a fallback default; it MUST remain overridable on create
      - { name: status, type: single-line-text, default: draft }
```

### Acceptance Criteria

| Spec ID                                                  | Criterion                                                                                                                | Status |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-RECORDS-CREATE-016                            | Omitting a field with a default stores the default value                                                                 | ✅     |
| API-TABLES-RECORDS-CREATE-017                            | Supplying an explicit value for a defaulted field overrides the default (create succeeds; value is NOT readonly)         | ✅     |
| API-TABLES-RECORDS-CREATE-018                            | A `required: true` field with a `default` is satisfiable both ways: default applied when omitted, value applied when set | ✅     |
| API-TABLES-RECORDS-CREATE-019                            | System/computed field TYPES (e.g. `formula`) stay readonly: a direct write is rejected, never persisted                  | ✅     |
| API-TABLES-RECORDS-CREATE-DEFAULT-OVERRIDABLE-REGRESSION | User creates records with defaults applied, overridden, and computed fields kept readonly                                | ✅     |

### Implementation References

- **Validation**: `src/application/use-cases/tables/field-rules.ts` and `src/application/use-cases/tables/record-rules.ts` (`validateRecordCreation`)
- **Field schema (intent)**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`default` = "Default value … when creating new records"; example pairs `required: true` + `default`)
- **DDL default**: `src/infrastructure/database/sql/sql-column-generators.ts` (`formatDefaultValue` — user `default` → column `DEFAULT` clause)
- **Computed-field readonly-ness**: `src/infrastructure/database/sql/sql-column-generators.ts` (formula → `GENERATED ALWAYS AS`, DB-readonly)
- **Specs**: `specs/records-api/crud-operations/a-field-default-is-an-overridable.spec.ts`

---

## US-RECORDS-API-CRUD-OPERATIONS-TIMESTAMPS-ISO: Timestamps Serialize as ISO

**As a** developer reading and writing records through the records API on the zero-config SQLite default (or PostgreSQL),
**I want to** see auto-managed timestamps — the `created-at` field value plus the response `createdAt`/`updatedAt` envelope — always serialize as strict ISO-8601 (`YYYY-MM-DDTHH:MM:SS.sssZ`),
**so that** a client parses one timestamp format whatever the database.

### Overview

SQLite emits `DEFAULT (strftime(...))` (ISO) at DDL time ([`sql-column-generators.ts`](../../../../src/infrastructure/database/sql/sql-column-generators.ts)), and the read normalizes any bare SQLite timestamp string to ISO, in UTC ([`record-transformer-service.ts`](../../../../src/domain/models/app/tables/record-transformer-service.ts)), so both engines answer what `timestampSchema` ([`common.ts`](../../../../src/domain/models/api/common.ts)) accepts.

The regression spec boots a no-auth app (open writes) with a `created-at` field, creates a record (expects 201), reads the list (expects 200), and asserts that `createdAt`, `updatedAt`, and the `created-at` field value each match the strict ISO-8601 pattern. It runs once per dialect via the `eachDialect` wrapper.

An unknown time is answered as unknown (TIMESTAMP-ISO-002 and -003, DEC-1743): both stamps and the display form answer `null` (no display form), never the time of the read; the `Record` response declares `createdAt`/`updatedAt` as a date-time or `null`.

A `date` field has no time of day, so it reads as its day (TIMESTAMP-ISO-001, DEC-228 point 3): `YYYY-MM-DD` on the record, the list and both exports, on both engines.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                  | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-TIMESTAMP-ISO-REGRESSION   | A record created on a `created-at`-bearing table returns 201, the list returns 200, and the `createdAt`/`updatedAt` envelope plus the `created-at` field value each serialize as strict ISO-8601 on SQLite and PostgreSQL. | ✅     |
| API-TABLES-RECORDS-TIMESTAMP-ISO-001          | A `date` field reads as its day, `YYYY-MM-DD`, on SQLite and PostgreSQL alike: on the record, on the list, in the CSV and JSON exports, and as the `min` and `max` of the list                                             | ✅     |
| API-TABLES-RECORDS-TIMESTAMP-ISO-REGRESSION-2 | A due date reads as the same day on PostgreSQL as on SQLite                                                                                                                                                                | [ ]    |
| API-TABLES-RECORDS-TIMESTAMP-ISO-002          | A record whose stored creation time is empty or cannot be read as an instant answers `createdAt: null`, never the time of the read, on the record and on the list, and the read still succeeds                             | ✅     |
| API-TABLES-RECORDS-TIMESTAMP-ISO-003          | Read with `format=display`, a `date` field with no value has no display form and answers `null`, never today's date                                                                                                        | ✅     |

### E2E Spec File

- `specs/records-api/crud-operations/timestamps-serialize-as-iso.spec.ts`

### Implementation References

- **Response validator**: [`timestampSchema`](../../../../src/domain/models/api/common.ts) requires strict ISO-8601.
- **DDL default (SQLite ISO)**: [`sql-column-generators.ts`](../../../../src/infrastructure/database/sql/sql-column-generators.ts) emits `DEFAULT (strftime(...))` on SQLite.
- **Read-time normalization**: [`record-transformer.ts`](../../../../src/domain/models/app/tables/record-transformer-service.ts) — `toISOString()` normalizes a bare SQLite timestamp string to ISO.
- **Dialect wrapper**: [`specs/fixtures/dialect-parameterize.ts`](../../../../specs/fixtures/dialect-parameterize.ts) (`eachDialect`).

---

### List Records

**As a** developer,
**I want to** retrieve a list of records from a table,
**so that** users can view data in my application.

#### API Request

```
GET /api/tables/1/records?limit=10&offset=0&sort=created_at:desc
```

#### Acceptance Criteria

> List records functionality is documented in detail in [filtering-sorting.md](filtering-sorting.md).

#### Implementation References

---

## US-RECORDS-API-CRUD-OPERATIONS-UPDATE-RECORD: Update Record

**As a** developer,
**I want to** update existing records via API,
**so that** users can modify data in my application.

### API Request

```json
PATCH /api/tables/1/records/42
{
  "fields": {
    "first_name": "Jonathan",
    "last_name": "Smith"
  }
}
```

### Acceptance Criteria

| Spec ID                                                        | Criterion                                                                                                                                                                                                 | Status |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-UPDATE-001                                  | Returns 200 OK with updated record                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-UPDATE-002                                  | Returns 404 Not Found for non-existent record                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-UPDATE-003                                  | Returns 401 when not authenticated                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-UPDATE-004                                  | Returns 404 for a member without update permission (S1 anti-enumeration)                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-UPDATE-005                                  | Returns 404 for a viewer (S1 anti-enumeration)                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-UPDATE-006                                  | Allows an admin to update sensitive fields such as `salary`                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-UPDATE-007                                  | Returns 404 when updating a write-protected field (S1 anti-enumeration)                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-UPDATE-008                                  | Returns 400 for readonly fields: writing `id` is a validation error                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-UPDATE-009                                  | Updates only the permitted fields, leaving admin-only fields unchanged                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-UPDATE-010                                  | Enforces table and field permissions combined on a member update                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-UPDATE-011                                  | Returns 404 for the first forbidden field and leaves the record unchanged (S1)                                                                                                                            | ✅     |
| API-TABLES-RECORDS-UPDATE-012                                  | Excludes unreadable fields from the update response even though they persist                                                                                                                              | ✅     |
| API-TABLES-RECORDS-UPDATE-013                                  | Creates activity log entry for record update                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-UPDATE-014                                  | Only logs fields that actually changed                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-UPDATE-015                                  | Captures user who performed the update                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-UPDATE-016                                  | PATCH persists a `user_id` sent alongside other fields                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-UPDATE-017                                  | PATCH persists a `user_id` sent as the only field                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-UPDATE-018                                  | PATCH sanitizes a `rich-text` field before persistence                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-UPDATE-019                                  | PATCH and POST store the same sanitized `rich-text` for the same payload                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-UPDATE-020                                  | PATCH leaves plain-text columns byte-identical                                                                                                                                                            | ✅     |
| APP-RECORDS-CRUD-SQLITE-002                                    | Update round-trip typed correctly under SQLite                                                                                                                                                            | ✅     |
| API-RECORDS-CRUD-OPERATIONS-UPDATE-RECORD-REGRESSION           | User updates record with validation                                                                                                                                                                       | ✅     |
| API-RECORDS-CRUD-OPERATIONS-UPDATE-RECORD-USER-ID-REGRESSION   | User updates records carrying a `user_id` column                                                                                                                                                          | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-UPDATE-RECORD-USER-ID-REGRESSION-2 | A member cannot move a shared note out of their reach by naming a `user_id` they may not write                                                                                                            | [ ]    |
| API-RECORDS-CRUD-OPERATIONS-UPDATE-RECORD-SANITIZE-REGRESSION  | Developer cannot smuggle markup into a `rich-text` column via PATCH                                                                                                                                       | [ ]    |
| API-TABLES-RECORDS-UPDATE-021                                  | PATCH stores a `multi-select` as an array at arity 0, 1 and many (dual-dialect)                                                                                                                           | ✅     |
| API-TABLES-RECORDS-UPDATE-022                                  | PATCH stores an `array` field as an array, not JSON (sibling `text[]` type)                                                                                                                               | ✅     |
| API-TABLES-RECORDS-UPDATE-023                                  | PATCH leaves a JSONB array column encoded as JSON (control, dual-dialect)                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-UPDATE-024                                  | A PATCH carrying a `user_id` the role may not write is checked against the row as it will be written (the value that is dropped never counts), so a shared note cannot be moved out of its editor's reach | ✅     |
| API-RECORDS-CRUD-OPERATIONS-UPDATE-ARRAY-FIELDS-REGRESSION     | Developer edits array-valued fields on a record (regression, dual-dialect)                                                                                                                                | [ ]    |
| API-TABLES-RECORDS-UPDATE-028                                  | An update whose second new many-to-many link fails answers the failure and keeps the record's previous values and exactly its previous links, on SQLite and PostgreSQL                                    | ✅     |
| API-TABLES-RECORDS-UPDATE-029                                  | Two edits sent with the same `updatedAt` token while the first is still being written: exactly one is applied, the other answers `409 CONFLICT`, and the stored record is the applied edit                | ✅     |
| API-TABLES-RECORDS-UPDATE-030                                  | An update carrying `linkLists: "replace"` keeps exactly the links each many-to-many list it names holds: it adds the new ones and removes the rest                                                        | ✅     |
| API-TABLES-RECORDS-UPDATE-031                                  | A replacing update refused for an invalid value, a row-level write rule or a stale `updatedAt` removes none of the links it left out                                                                      | ✅     |
| API-TABLES-RECORDS-UPDATE-032                                  | A replacing update never removes a link to a record the caller may not read                                                                                                                               | ✅     |
| API-TABLES-RECORDS-UPDATE-033                                  | An update without `linkLists` adds the links a many-to-many list names and removes none                                                                                                                   | ✅     |
| API-TABLES-RECORDS-UPDATE-034                                  | An update naming a `formula`, `rollup` or `autonumber` field answers 400 `VALIDATION_ERROR` naming it, and writes nothing else the request carries; a caller who may not update the table still gets 404  | ✅     |
| API-TABLES-RECORDS-UPDATE-035                                  | An update naming several computed fields names the first in field order and lists every one, and writes nothing                                                                                           | ✅     |
| API-TABLES-RECORDS-UPDATE-036                                  | An update clearing a computed field with `null` is refused the same way, and writes nothing                                                                                                               | ✅     |
| API-TABLES-RECORDS-UPDATE-037                                  | An update naming only a many-to-many list answers the record with the count computed from its links as it stands after, and names the record in its write receipt                                         | ✅     |
| API-TABLES-RECORDS-UPDATE-038                                  | An update naming a field and a many-to-many list answers the count computed from the links as it stands after, as it answers the list                                                                     | ✅     |
| API-TABLES-RECORDS-UPDATE-039                                  | On SQLite, updating a record of a table with no formula and no autonumber costs one statement fewer than in a table that numbers its rows; on PostgreSQL the two cost the same                            | ✅     |

### A computed field is refused on update — API-TABLES-RECORDS-UPDATE-034 to 036

A `formula`, `rollup`, `count`, `lookup` or `autonumber` field takes no value from a caller. A
create refuses one (`API-TABLES-RECORDS-CREATE-028`); an update answers the same, on
every door it comes through — `PATCH`, the native edit-form post (`APP-PAGES-CRUD-111`), the
batch update and the bulk-form update (`API-TABLES-RECORDS-BATCH-PATCH-029`/`-030`), and the MCP
update tool (`APP-AI-MCP-TABLES-019`, which answers invalid params `-32602` with the same sentence):

- `400`, `code: "VALIDATION_ERROR"`, `message: "Cannot write to readonly field '<name>'"`, where
  `<name>` is the first computed field the request names, in the table's field order; on a
  single-record door `field` is that name and `errors` lists every computed field named (`-035`).
- Nothing is written: not the computed value, and not the ordinary fields sent beside it. A
  refused request changes nothing, as "One write per update" below states.
- A clear is a write. `null` in a JSON body, or a `_clear:<field>` mark on the edit form, is
  refused the same way (`-036`).
- The refusal comes after the table-level update gate: a caller who may not update the table gets
  the `404` of a record out of her reach, never a `400` that would tell her the table has a
  computed field of that name.

Decision: DEC-852.

### Replacing a record's links — API-TABLES-RECORDS-UPDATE-030 to 033

A many-to-many list in an update adds the links it names and never removes one it leaves out
(`-033`).

An update carrying `"linkLists": "replace"` beside `fields` writes each list it names as the whole
set of links kept, in the one write the update already is (`-030`). A refused update therefore
removes nothing (`-031`), whether it is refused before the write (an invalid value, a row-level
write rule judged on the row as it would be written) or inside it (a stale `updatedAt`). A link
to a record the caller may not read is never removed: the caller never saw it, so leaving it out
of the list cannot mean it (`-032`). The edit form saved without scripts writes this way;
the option is the same rule offered to every client of the records API. Decision: DEC-840.

### An update reads its row back once — API-TABLES-RECORDS-UPDATE-039

A single update answers the record as stored. PostgreSQL takes that answer from the statement that writes the row. SQLite also reads the row again after the write, so that a column the database computes on the row (a stored formula, an autonumber) is answered as stored. On a table with no such column that second read returns what the write already returned: `-039` holds that it is skipped there, one statement fewer than the same update on a table with an autonumber, on SQLite, while the two cost the same on PostgreSQL. The count is the request's `X-Sovrium-Db-Queries`, warm against warm.

### One write per update — API-TABLES-RECORDS-UPDATE-028/029

An update is applied whole or not at all. The new values and the many-to-many links the same
request adds are written together: when any part fails, the request answers the failure and the
record keeps its previous values and its previous links. A request answered with an error has
changed nothing.

The `updatedAt` token is checked as part of that same write. Two edits made from the same read
cannot both pass the check: the first one written is applied, and the second answers
`409 CONFLICT`, exactly as if it had arrived after the first had finished.

`-029` runs on PostgreSQL only: SQLite handles one request from its read to its write before the
next starts.

### Array-valued fields on the update path — API-TABLES-RECORDS-UPDATE-021/019/020

Every update path (a plain `PATCH`, `PATCH /batch` and the batch upsert) gives the clause builder the column's type, so an array bound for a `text[]` column is encoded as an array and one bound for a `jsonb` column as JSON. The criteria are dual-dialect: SQLite has no native array type and stores array-shaped values as JSON text, so a missing column type shows on PostgreSQL alone.

Each length is exercised (none, one, several), the empty list being the "clear this field" gesture a UI sends. `API-TABLES-RECORDS-UPDATE-023` is the **control**: encoding every array as `text[]` would corrupt every JSONB column that legitimately holds an array of primitives. `-022` is Postgres-only by construction, the `jsonb` to `text[]` cast having no SQLite counterpart.

**Implementation**: `resolveArrayColumnTypes` in `mutation-helpers/column-value-encoding.ts`, shared by the create and the update path.

### `user_id` on the update path — API-TABLES-RECORDS-UPDATE-016/017

A PATCH persists `user_id` like any other field, whether it is sent alone or
alongside others. See the create-side section (API-TABLES-RECORDS-CREATE-021/022/023)
for why the name is not reserved.

### Rich-text sanitization on the update path — API-TABLES-RECORDS-UPDATE-018/019/020

A `rich-text` value is HTML that some surface will eventually render, so the write path
scrubs it through `sanitizeRichTextHTML`, the single canonical sanitizer (security rule
S2), before it reaches the column. `POST` and `PATCH` store the same scrubbed value for
the same payload: `<p>Hi</p><script>…</script>` is stored as `<p>Hi</p>`.

The expected values in these criteria are the sanitizer's real allowlist, not a
convention: `<script>` is a `nonTextTag` so it is dropped together with its text; an
`on*` handler is stripped while its element survives; a `javascript:` URL is dropped
while the `<a>` and its text survive; `https:` and the safe tag set are preserved; and
every `<a>` of a record's rich text, with or without an `href`, carries
`rel="noopener noreferrer nofollow"` (DEC-1530).

UPDATE-020 is the scope guard on the other side. `sanitizeRichTextFields` selects columns
by declared field **type**, so `single-line-text` and `long-text` are untouched — widening
it to every text column would corrupt ordinary prose containing angle brackets.

### Implementation References

- **Update-path write filter (UPDATE-016/017)**: `src/presentation/api/tables/record-update-handler.ts` → `filterAllowedFieldsWithRole`
- **The canonical sanitizer (UPDATE-018/019/020)**: `src/domain/kernel/sanitize/html-sanitization.ts` → `sanitizeRichTextHTML`, the only one (security rule S2)
- **Where the create path runs it**: `src/application/use-cases/tables/record-rules.ts` → `sanitizeRichTextFields`, the last step of `validateRecordCreation`
- **Where the update path runs it**: `src/presentation/api/tables/record-write-handlers.ts` → `handleUpdateRecord` calls `sanitizedRichTextFields` (`record-update-guards.ts`) after the field-permission gates. The update doors refuse a write to a computed field (`validateUpdateComputedFields`)

---

### Delete Record

**As a** developer,
**I want to** delete records via API,
**so that** users can remove data from my application.

#### API Request

```
DELETE /api/tables/1/records/42
```

#### Acceptance Criteria

> Delete record functionality is documented in detail in [soft-delete-restore.md](soft-delete-restore.md), which covers soft delete, permanent delete, and cascade behaviors (`API-TABLES-RECORDS-DELETE-001` through `015`).

#### Implementation References

---

### Regression Tests

| Workflow                                      | Status |
| --------------------------------------------- | ------ |
| User creates and retrieves records            | `[x]`  |
| User lists records with filtering and sorting | `[x]`  |
| User updates record with validation           | `[x]`  |
| User soft-deletes and restores record         | `[x]`  |

---

## US-RECORDS-API-CRUD-OPERATIONS-CREATE-WITH-MANY-TO-MANY: Create a record with a many-to-many relationship

**As a** developer,
**I want to** create a record and set a many-to-many relationship field to an array of related record ids in the same request,
**so that** I can file linked records in one call — e.g. a client portal filing a request linked to the pain points it resolves.

> **Decision**: DEC-048

### Behavior

Create splits each `many-to-many` relationship field (`relationType: 'many-to-many'`, with an
auto-generated junction table) from the base insert and writes the junction rows, so the created
record references the given ids and the reciprocal side sees the link. Omitting the field succeeds
and links nothing. The behavior is the same on SQLite and on PostgreSQL.

### Acceptance Criteria

| Spec ID                                                         | Criterion                                                                                                                       | Status |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-CREATE-M2M-001                               | Creating a record with a many-to-many field set to an array of ids returns 201 and links those records                          | ✅     |
| API-TABLES-RECORDS-CREATE-M2M-002                               | The reciprocal side of the link sees the newly created record                                                                   | ✅     |
| API-TABLES-RECORDS-CREATE-M2M-003                               | Creating a record without a many-to-many value succeeds and links nothing                                                       | ✅     |
| API-TABLES-RECORDS-CREATE-M2M-004                               | Creating a record with a many-to-many field on a view-backed (rollup) table links records (records API + form)                  | ✅     |
| API-RECORDS-CRUD-OPERATIONS-CREATE-WITH-MANY-TO-MANY-REGRESSION | Create with a many-to-many field links records both ways; create without it links nothing (cross-dialect regression)            | ✅     |
| API-TABLES-RECORDS-CREATE-M2M-005                               | A create whose second many-to-many link fails answers the failure and keeps neither the record nor any of its links             | ✅     |
| API-TABLES-RECORDS-CREATE-M2M-006                               | The 201 answer of a create carries the many-to-many links it just wrote, as a read of the record does, on SQLite and PostgreSQL | ✅     |

A create and its links are one write: the record and every many-to-many link the request names are
stored together or not at all, on SQLite and PostgreSQL. A create answered with an error leaves no
record behind, so retrying it never produces a duplicate.

### E2E Spec File

- `specs/records-api/crud-operations/create-a-record-with-a-many-to-many.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts` (`relationType: 'many-to-many'`)
- **Junction generation**: `specs/tables/field-types/advanced/relationship.spec.ts` (`APP-TABLES-FIELD-TYPES-RELATIONSHIP-007` — auto-generated junction table `<a>_<b>`)

---

## US-RECORDS-API-CRUD-OPERATIONS-LINK-TARGET-READ: Link target read check

**As a** developer whose app hides some related rows from some roles,
**I want to** have every write that sets a relationship judged by the caller's read rules on the related table,
**so that** a caller can neither file a record under a row they may not see nor learn from the answer that such a row exists.

### Behavior

A relationship value is a claim about a row of another table. A caller who may not read that row — because the related table's read permission refuses their role, or because its row-level `read.when` rule hides that row from them — is answered exactly as if the row did not exist: the same status, the same error body, and nothing is written. Links to rows the caller may read keep working, and an admin, who may read every row, links as before.

A many-to-one value equal to the one the record already holds is not a new link: the caller already reads that key on the record, so saving a record filed under a hidden row, without changing that link, still works. A many-to-many value is judged whole — its hidden links are never shown to the caller, so naming one is always refused; leaving the field out of the write keeps them.

This covers many-to-one and many-to-many fields, on create and on update. The batch path, upsert and the edit form saved without scripts answer the same way; their criteria live in their own stories (`API-TABLES-RECORDS-BATCH-POST-029`, `API-TABLES-RECORDS-BATCH-PATCH-020`, `API-TABLES-RECORDS-UPSERT-016`, `APP-PAGES-CRUD-069`).

A link to a row that does not exist is answered `400` with the code `VALIDATION_ERROR` and the message "A submitted value references a resource that does not exist", and stores nothing — a many-to-many create included.

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                               | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-CREATE-031                    | Creating a record linked to a row a row-level read rule hides answers as a link to a missing row and stores nothing                                     | ✅     |
| API-TABLES-RECORDS-CREATE-032                    | Creating a record linked to a row of a table the caller may not read answers as a link to a missing row, and an admin still links it                    | ✅     |
| API-TABLES-RECORDS-UPDATE-025                    | Updating a link to a row a row-level read rule hides answers as a link to a missing row and keeps the stored link                                       | ✅     |
| API-TABLES-RECORDS-UPDATE-026                    | Updating a link to a row of a table the caller may not read answers as a link to a missing row, and an admin still links it                             | ✅     |
| API-TABLES-RECORDS-CREATE-033                    | Creating a record whose many-to-many links name a row the caller may not read answers as a link to a missing row and stores nothing                     | ✅     |
| API-TABLES-RECORDS-UPDATE-027                    | Setting many-to-many links that name a row the caller may not read answers as a link to a missing row and keeps the stored links                        | ✅     |
| API-TABLES-RECORDS-CREATE-034                    | A member granted read through a group links a row the related table's row-level read rule shows them, and a row it hides still answers as a missing one | ✅     |
| API-TABLES-RECORDS-LINK-TARGET-READ-REGRESSION   | A member cannot tell a hidden link target from a missing one on any single-record write, and an admin still links it                                    | ✅     |
| API-TABLES-RECORDS-LINK-TARGET-READ-REGRESSION-2 | A member granted through a group links the rows a row-level rule shows them                                                                             | ✅     |

### E2E Spec File

- `specs/records-api/crud-operations/link-target-read-check.spec.ts`

### Implementation References

- **Decision**: `docs/user-stories/decisions.md` DEC-224
- **The check**: `src/application/use-cases/tables/link-target-check.ts` (`refuseUnreadableLinkTargets`) — one read of every related table a write names, before the first write; judges each target with `readableKeys` (`src/application/use-cases/tables/linked-row-visibility.ts`), refuses with the `ForeignKeyViolationError` a missing row raises, confirms many-to-many ids exist whoever writes, and reads the held row only when a many-to-one value would be refused
- **Callers**: `src/application/use-cases/tables/write-record-programs.ts` (create and update, via `linkReaderOf`), `src/application/use-cases/tables/batch-operations.ts` (batch create, batch update, upsert), `src/application/use-cases/automations/action-handlers/record/caller-gate.ts` (record steps of a run someone started)

---

## US-RECORDS-API-CRUD-OPERATIONS-DUPLICATE: Duplicate a record

**As a** developer whose users copy a record to start the next one (a quote from last month's, a project with its tasks),
**I want to** duplicate a record through the records API, optionally with the child records linked to it,
**so that** nobody retypes a record, and a copy never carries a value its maker could not read.

### Behavior

`POST /api/tables/{table}/records/{id}/duplicate` creates a new record holding the source's stored values: every field the caller may read and may write on create. The copy gets its own id, a new autonumber and new created and updated stamps; computed fields recompute. Attachments, signatures, buttons and write-only fields are not copied. A field the caller may not read is left as a create omitting it leaves it, so a value she cannot see never moves into a record she owns. `fields` in the body replaces copied values; a unique value of the record is copied like any other, and a copy that collides is answered `409` as a create is, or `404` when the record holding the value is one the caller may not read. Colours set by hand are not copied.

`children` lists up to five links `{ table, field }`, each a many-to-one relationship of `table` pointing at this table. The child rows of the source the caller may read are copied by the same rules and linked to the copy, at most 500 of them, except their unique values, which are left as a create omitting them leaves them, since a child's value cannot be replaced in the request. The copy and its children are stored together or not at all, and the automations, webhooks and realtime notices of each created record start once they are stored.

A source the caller may not read, a deleted source, or a table she may not create in answers `404` as a missing record does. On an app with sign-in the caller must be signed in, even on a table open to everyone; on an app without sign-in a visitor may duplicate, and her duplicates count toward the limit on visitor creates. The answer is `201` with the copy, `duplicatedFrom` and `children: [{ table, field, count }]`. In a page, a data table row action posting to the address duplicates the row.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                 | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-DUPLICATE-001        | Duplicating a record creates a new record with the source's stored values, a new id and a new autonumber, its formula recomputed and the source unchanged | ✅     |
| API-TABLES-RECORDS-DUPLICATE-002        | Values sent with the duplicate replace the copied ones, and a copy whose unique value collides answers 409 and stores nothing                             | ✅     |
| API-TABLES-RECORDS-DUPLICATE-003        | A field the caller may not read is not copied: the copy holds that field's default, and the answer does not carry it                                      | ✅     |
| API-TABLES-RECORDS-DUPLICATE-004        | A source a row rule hides, a deleted source and a caller who may not create in the table are each answered as a missing record, and nothing is stored     | ✅     |
| API-TABLES-RECORDS-DUPLICATE-005        | Duplicating with children copies each child row the caller may read, linked to the copy, and leaves out the child rows a row rule hides from her          | ✅     |
| API-TABLES-RECORDS-DUPLICATE-006        | A child copy that fails leaves neither the copy nor any child behind                                                                                      | ✅     |
| API-TABLES-RECORDS-DUPLICATE-007        | A record-created automation runs once for the copy and once for each copied child, after they are stored                                                  | ✅     |
| API-TABLES-RECORDS-DUPLICATE-008        | A children entry that is not a link to the table answers 400 naming it, and more than 500 child rows answer 422, each storing nothing                     | ✅     |
| API-TABLES-RECORDS-DUPLICATE-009        | A data table row action duplicates its row, and the copy appears in the grid                                                                              | ✅     |
| API-TABLES-RECORDS-DUPLICATE-010        | On an app without sign-in, a visitor duplicating records is limited as a visitor creating them is, and a duplicate past the limit stores nothing          | ✅     |
| API-TABLES-RECORDS-DUPLICATE-011        | Duplicating with children leaves each copied child's unique value empty, so the children copy without colliding, and the source children keep theirs      | ✅     |
| API-TABLES-RECORDS-DUPLICATE-REGRESSION | A member duplicates a project with its tasks, and a copy never carries what she cannot read                                                               | ✅     |

### E2E Spec File

- `specs/records-api/crud-operations/duplicate-a-record.spec.ts`

### Implementation References

- **Decision**: `docs/user-stories/decisions.md` DEC-1513
- **Wire**: `src/domain/models/api/tables/duplicate.ts` (`duplicateRecordRequestSchema`, `duplicateRecordResponseSchema`)
- **Route**: `src/presentation/api/tables/record-routes.ts`, beside `/restore`
- **One write**: the `RecordWriteUnit` port and `afterCommit` of the forms batch
- **Link targets**: `src/application/use-cases/tables/link-target-check.ts` (a copied link to a row the caller may not read is left out)

---

---

## Coverage Summary

| User Story          | Title             | Spec Count            | Status   |
| ------------------- | ----------------- | --------------------- | -------- |
| US-RECORDS-CRUD-001 | Create Record     | 15                    | Complete |
| US-RECORDS-CRUD-002 | List Records      | 25                    | Complete |
| US-RECORDS-CRUD-003 | Get Single Record | 10                    | Complete |
| US-RECORDS-CRUD-004 | Update Record     | 16                    | Complete |
| US-RECORDS-CRUD-005 | Delete Record     | 16                    | Complete |
| **Total**           |                   | **82 + 5 regression** |          |
