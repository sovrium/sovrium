# Field Read-Strip on Every Response Shape

> **Feature Area**: Tables - Permissions (platform-wide security guarantee)
> **Implementation**: `src/domain/models/app/tables/field-read-filter-service.ts` (`filterReadableFields`, `isFieldReadableByCaller`), `src/application/use-cases/tables/read-record-programs.ts`, `src/application/use-cases/tables/write-record-programs.ts`, `src/application/use-cases/tables/record-lifecycle-programs.ts`, `src/application/use-cases/tables/list-helpers.ts`, `src/domain/models/app/tables/read-access-plan-service.ts`, `src/presentation/api/tables/export-handlers.ts`
> **E2E Specs**: `specs/tables/permissions/field-read-strip-response-shapes.spec.ts`

---

## Overview

A field a caller may not READ must be absent from **every** response that
carries record data — not merely from the list endpoint.

Seven shapes carry record data: the list, the single-record `GET`, the `POST` 201
echo, the `PATCH` 200 echo, the view-records response, the CSV export and the
realtime broadcast. An echo is built from the whole row, not from the submitted
patch, so writing `name` must not return `salary`. Every surface asks the one
predicate in `field-read-filter-service.ts`, and this story pins that shape by
shape.

---

## US-TABLES-PERMISSIONS-FIELD-READ-STRIP-RESPONSE-SHAPES: A Read-Restricted Field Is Absent From Every Response Shape

**As a** developer configuring `permissions.fields[].read`,
**I want to** have the restriction honoured on every endpoint that returns record data —
single-record reads, create and update echoes, view records, CSV exports and
realtime broadcasts — not only on the list endpoint,
**so that** a caller cannot recover a field they may not read simply by asking
for it through a different verb or a different surface.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                               | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-READ-STRIP-001          | A single-record `GET` strips the field from the `fields` envelope **and** the root-level flat alias                                                                                                                     | ✅     |
| APP-TABLES-FIELD-READ-STRIP-002          | The `POST` 201 create echo strips the field, while the write itself still lands                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-READ-STRIP-003          | The `PATCH` 200 update echo strips the field: writing `name` does not return `salary`                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-READ-STRIP-004          | A view-records response strips the field                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-READ-STRIP-005          | A CSV export omits both the restricted column header and its values; `?fields=` cannot re-add it                                                                                                                        | ✅     |
| APP-TABLES-FIELD-READ-STRIP-006          | The realtime `X-Subscription-Fields` whitelist excludes the field; `?fields=` cannot widen it                                                                                                                           | ✅     |
| APP-TABLES-FIELD-READ-STRIP-007          | A `PATCH` reducing to only system-protected fields does not echo the raw unfiltered record                                                                                                                              | ✅     |
| APP-TABLES-FIELD-READ-STRIP-008          | The single-record restore echo strips the field                                                                                                                                                                         | ✅     |
| APP-TABLES-WRITE-ONLY-050                | A view gives a reader it alone lets in the presence flag of the write-only fields it lists, and of those alone, on the records API and on a page; someone who reads the table is given every flag her field rules allow | ✅     |
| APP-TABLES-FIELD-READ-STRIP-REGRESSION   | The six filtered shapes hold together in one member workflow                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-READ-STRIP-REGRESSION-2 | The two echoes with a path of their own also strip the field                                                                                                                                                            | ✅     |

### The flag of a write-only field follows the same answer (`APP-TABLES-WRITE-ONLY-050`)

A write-only value reaches nobody; what a response may carry is its presence flag, `_writeOnly.<field>`. A reader a view lets in is given the flags of the write-only fields the view lists, and of those alone, on the records API and on a page. A reader of the table is given every flag her field rules allow, through every view that admits her. The flag itself is the subject of [`write-only-fields.md`](./write-only-fields.md), whose ids this criterion continues.

### Two echoes with a path of their own (-007, -008)

- **-007**: a `PATCH` whose every field is dropped by the write filter, because
  it named only system-protected fields, answers the record unchanged, stripped
  as any other answer.
- **-008**: restoring one record answers that record, stripped the same way: a
  role that may delete and restore but may not read `salary` does not get it.

### Oracle design (why these absence assertions can fail)

An absence assertion passes when the feature is entirely broken, so every spec
carries positive controls:

1. An `executeQuery` probe proving the restricted value **is** on the row, so
   absence in the response means refusal rather than an empty column. The probe
   asserts on `rowCount` / `rows[0].<col>` — never `toBeDefined()`, which is
   unfalsifiable for a helper that always returns a constructed object.
2. A readable sibling field asserted **present** in the same response body, so a
   404, a shape change, or an empty payload fails loudly instead of satisfying
   the absence assertion.
3. Where the shape allows it, the same request as `admin`, which **must** see
   the field — proving the path can serve it and the member's absence is a
   permission decision.

### Implementation References

- **Canonical predicate**: `src/domain/models/app/tables/field-read-filter-service.ts`
- **Applied at**: `src/application/use-cases/tables/read-record-programs.ts:228` (single GET, in `createGetRecordProgram`), `src/application/use-cases/tables/write-record-programs.ts:125` (create echo) and `:235` (update echo), `src/application/use-cases/tables/record-lifecycle-programs.ts:70` (restore echo); `src/application/use-cases/tables/list-helpers.ts:119` (list, trash, views, CSV); `src/domain/models/app/tables/read-access-plan-service.ts:430` (realtime whitelist); `src/presentation/api/tables/batch-permission-helpers.ts:90` (batch); `src/presentation/api/tables/upsert-helpers.ts:270` (upsert)
- **E2E Spec**: `specs/tables/permissions/field-read-strip-response-shapes.spec.ts`
- **Sibling story**: [`field-level-permissions`](../permissions.md) covers the list endpoint and the write side
- **Default-rules branch**: [`viewer-role-read-strip.md`](./viewer-role-read-strip.md)
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (field-level permission enforcement)

---

## Coverage Summary

| User Story                                             | Title                                           | Spec Count              | Status   |
| ------------------------------------------------------ | ----------------------------------------------- | ----------------------- | -------- |
| US-TABLES-PERMISSIONS-FIELD-READ-STRIP-RESPONSE-SHAPES | Field read-strip on every record response shape | 9 @spec + 1 @regression | Complete |
