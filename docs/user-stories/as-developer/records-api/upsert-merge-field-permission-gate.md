# Upsert: Merge-Field Permission Gate

> **Feature Area**: Records API - Upsert - Permission Gate
> **Schema**: `src/domain/models/api/tables/records.ts`, `src/domain/models/app/tables/permissions.ts`

## US-RECORDS-API-UPSERT-MERGE-FIELD-PERMISSION-GATE: An unresolvable merge field never bypasses the update-permission check

**As a** developer,
**I want to** have `POST /records/upsert` refuse a caller-supplied merge field that cannot resolve, exactly as it refuses a resolvable one,
**so that** a create-only caller cannot skip the update-permission gate — and cannot learn which field names are real by reading the status code.

### Overview

`POST /api/tables/:tableId/records/upsert` decides **which permission to demand** by asking the database whether the merge fields already match a row:

```
checkForExistingRecords(tableName, records, fieldsToMergeOn)
  → true  ⇒ this call will UPDATE ⇒ require update permission (404 if absent, per S1)
  → false ⇒ this call will only CREATE ⇒ require create permission
```

`fieldsToMergeOn` comes from the caller, so a merge field that does not resolve (absent from the record, or naming no column of the table) is settled **before** that question is asked, by the permission layer, ahead of the existence query.

### One answer for every merge field

The refusal owed to a caller lacking update permission is **404**, per the S1 anti-enumeration rule. A create-but-not-update member upserting an existing row gets the same 404 whether the merge field she names is right, misspelled or missing.

The rule holds on both databases.

### A merge field the caller cannot read, and a match she cannot see

Matching on a field is reading it: whether an upsert updates or creates tells the caller whether some row holds the value she sent. So the gate also answers two questions about what the caller may READ, on the records API's upsert and on the CSV import's « overwrite » strategy alike (`POST /records/import`, which is an upsert on `mergeOn`):

- **A merge field she cannot read is refused** — the field-level `read` rule of `permissions.fields` excludes her. The refusal is the one every field-permission refusal on a read answers (`404 NOT_FOUND`, as a filter, sort or group on that field gets), it is the same whether or not a row holds the value, and nothing is written. A clerk who may file a supplier's tax id but not read it therefore cannot learn, one guess at a time, which tax ids are on file.
- **A row she cannot read does not count as a match** — a row the table's row-level `read` rule hides from her. A record whose key matches only such rows is handled as if nothing matched: it is created, answering exactly what a create of it would answer (its own create gate included), and the hidden rows are untouched.

### Configuration

```yaml
tables:
  - name: employees
    fields:
      - { name: email, type: email, unique: true }
      - { name: name, type: single-line-text }
    # Create WITHOUT update.
    # Every operation is listed explicitly — an omitted key is not a grant.
    permissions:
      read: [admin, member]
      create: [admin, member]
      update: [admin]
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                               | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-UPSERT-MERGE-001 | A merge field absent from the record earns the same 404 refusal as a correct one, and modifies no row                                                   | ✅     |
| API-TABLES-RECORDS-UPSERT-MERGE-002 | A merge field present in the record but naming no column earns the same 404 refusal, on both dialects                                                   | ✅     |
| API-TABLES-RECORDS-UPSERT-MERGE-003 | The same member can create a genuinely new row                                                                                                          | ✅     |
| API-TABLES-RECORDS-UPSERT-MERGE-004 | An upsert merging on a field the caller cannot read is refused with the same 404 whether or not a row matches, and writes nothing                       | ✅     |
| API-TABLES-RECORDS-UPSERT-MERGE-005 | An upsert whose merge key matches only rows the caller cannot read answers as if nothing matched, and leaves those rows untouched                       | ✅     |
| API-TABLES-RECORDS-UPSERT-MERGE-006 | A CSV import overwriting duplicates by a field the caller cannot read is refused with the same 404 whether or not a row matches, and writes nothing     | ✅     |
| API-TABLES-RECORDS-UPSERT-MERGE-007 | A CSV import overwriting duplicates creates as new rows those whose key matches only records the caller cannot read, and leaves those records untouched | ✅     |

### Implementation References

- **Permission gate**: `src/presentation/api/tables/upsert-helpers.ts` (`checkUpsertPermissionsWithUpdateCheck`, `validateUpsertRequest`)
- **Existence query**: `src/infrastructure/database/table-queries/query-helpers/check-existing-records.ts`
- **Route handler**: `src/presentation/api/tables/batch-routes.ts` (`handleUpsert`)
- **Syntactic guard**: `src/infrastructure/database/table-queries/batch/batch-upsert.ts` (`validateColumnName`, `validateMergeFieldsPresent`)
- **Permission evaluators**: `src/domain/models/app/auth/permission-evaluator-service.ts` (`hasCreatePermission`, `hasUpdatePermission`)
- **System column namespace**: `src/domain/models/app/tables/system-fields.ts` (`isResolvableColumnName`)
- **E2E Spec**: `specs/records-api/upsert-merge-field-permission-gate.spec.ts`
