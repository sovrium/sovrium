# Custom-Named Authorship Fields

> **Feature Area**: Records API - Authorship Tracking (custom-named fields)
> **Schema**: `src/domain/models/app/tables/fields/field-types/user/created-by-field.ts`, `updated-by-field.ts` (a `created-by` / `updated-by`-typed field may carry ANY column name)
> **API Routes**: `POST /api/tables/:tableId/records`, `PATCH /api/tables/:tableId/records/:recordId`
> **E2E Specs**: `specs/records-api/authorship-custom-named-fields.spec.ts`

---

## Overview

A `created-by` / `updated-by`-typed table field can carry ANY column name — the literal `created_by` / `updated_by`, or a domain-meaningful custom name like `author`, `referent`, or `last_editor`. These fields are generated `TEXT NOT NULL` when auth is configured, so a write that leaves them unpopulated violates the NOT-NULL constraint and the request fails with HTTP 500.

Authorship is resolved BY FIELD TYPE, through `buildCreateAuthorshipOverrides` / `buildUpdateAuthorshipOverrides` (`src/domain/models/app/tables/authorship-fields.ts`), on every write path: the form submission (`writeBoundTableRecord` in `submit-form.ts`), the automation `record/*` actions and the records API (`src/application/use-cases/tables/write-record-programs.ts`). The infrastructure injection (`injectCreateAuthorship` / `injectUpdateAuthorship`) fills the literal `created_by` / `updated_by` columns only.

**Distinction from `US-RECORDS-API-AUTHORSHIP-METADATA`**: that story covers the literal `created_by` / `updated_by` / `deleted_by` columns. This story covers `created-by` / `updated-by`-typed fields declared under a CUSTOM column name.

---

## US-RECORDS-API-AUTHORSHIP-CUSTOM-NAMED-FIELDS: Records API stamps custom-named created-by / updated-by fields

**As a** developer,
**I want to** have the Records API direct-create and direct-update paths auto-populate `created-by` / `updated-by`-typed fields regardless of the column name I gave them (e.g. `author`, `referent`, `last_editor`, not only the literal `created_by` / `updated_by`),
**so that** a table that models authorship under a domain-meaningful column name does not 500 on a plain `POST .../records` because the generated `TEXT NOT NULL` column was left unpopulated.

### Behavior

- On **create**, stamp the authenticated actor's id into EVERY `created-by`-typed AND `updated-by`-typed field of the target table (custom-named or literal), in addition to the existing literal-column injection.
- On **update**, stamp the authenticated actor's id into every `updated-by`-typed field (custom-named or literal); `created-by`-typed fields are never touched on update.
- User-supplied values for these fields are still ignored (read-only authorship is preserved).
- When no auth is configured (guest/anonymous), authorship normalizes to NULL (a NOT-NULL custom authorship field on a no-auth table is a configuration error, out of scope here).

```json
POST /api/tables/1/records           // table declares { name: "author", type: "created-by" } NOT NULL
{ "fields": { "title": "Spec note" } }
// → 201, and the `author` column is stamped with the authenticated user's id
```

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                                                                        | Status |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-RECORDS-AUTHORSHIP-024                       | Direct API create stamps a custom-named (`author`) `created-by` field with the authenticated user id                                             | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-025                       | Direct API create on a NOT-NULL custom-named `created-by` field returns 201 (no NOT-NULL 500) when the field is omitted                          | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-026                       | Direct API create stamps a custom-named (`last_editor`) `updated-by` field with the authenticated user id on creation                            | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-027                       | Direct API create stamps BOTH the literal `created_by` and a custom-named `created-by` field in the same table                                   | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-028                       | Direct API update re-stamps a custom-named (`last_editor`) `updated-by` field with the updating user id                                          | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-029                       | Direct API update leaves a custom-named (`author`) `created-by` field unchanged after update by a different user                                 | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-030                       | A batch create stamps a custom-named (`author`) `created-by` field on every record it creates                                                    | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-CUSTOM-NAMED-REGRESSION   | Full custom-named authorship lifecycle across direct create and update                                                                           | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-031                       | A batch update re-stamps a custom-named (`last_editor`) `updated-by` field with the updating user id on every record it changes, on both engines | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-CUSTOM-NAMED-REGRESSION-2 | An editor renames two wiki pages in one batch and becomes their last editor                                                                      | [ ]    |

### Implementation References

- **Authorship resolution**: `src/domain/models/app/tables/authorship-fields.ts` (`buildCreateAuthorshipOverrides`, `buildUpdateAuthorshipOverrides`)
- **Create and update paths**: `src/application/use-cases/tables/write-record-programs.ts` (`createRecordProgram`, `updateRecordProgram`)
- **Batch paths**: `src/application/use-cases/tables/batch-operations.ts` (`stampBatchCreateRows`, `batchUpdateProgram`)
- **Literal columns**: `src/infrastructure/database/table-queries/mutation-helpers/authorship-helpers.ts`
- **Related**: [authorship-metadata.md](./authorship-metadata.md) — literal-column authorship behavior

---

## Coverage Summary

| User Story                                    | Title                                                          | Spec Count | Status   |
| --------------------------------------------- | -------------------------------------------------------------- | ---------- | -------- |
| US-RECORDS-API-AUTHORSHIP-CUSTOM-NAMED-FIELDS | Records API stamps custom-named created-by / updated-by fields | 7          | Complete |
| **Total**                                     |                                                                | **7**      |          |
