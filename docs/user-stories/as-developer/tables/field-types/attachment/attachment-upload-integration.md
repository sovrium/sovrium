# Attachment Field Upload Integration

> **Feature Area**: Tables - Field Types - Attachment Upload Integration
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ATTACHMENT-ATTACHMENT-UPLOAD-INTEGRATION: Attachment Field Upload Integration

**As a** developer,
**I want to** upload real files through attachment fields and have them stored in the configured storage backend,
**so that** attachment fields provide a complete file management experience (upload, retrieve, replace, delete).

### Context

This user story covers the **real file upload integration** for attachment fields. It complements the database schema tests in:

- [single-attachment.md](single-attachment.md) — validates PostgreSQL column types and CHECK constraints
- [multiple-attachments.md](multiple-attachments.md) — validates JSONB array operations and GIN indexes

While those tests validate the database layer, this story validates the full pipeline: **upload → store → reference → retrieve → replace → delete**.

### Configuration

```yaml
buckets:
  - name: documents
    maxFileSize: 10485760
    allowedMimeTypes: ['application/pdf']
    permissions:
      upload: ['admin', 'editor']
      download: authenticated
      delete: ['admin']

  - name: photos
    maxFileSize: 5242880
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp']
    permissions:
      upload: authenticated
      download: authenticated
      delete: ['admin']

tables:
  - id: 1
    name: documents
    fields:
      - id: 1
        name: file
        type: single-attachment
        bucket: documents # references buckets[].name (DEC-015)
        allowedFileTypes: ['application/pdf']
        maxFileSize: 10485760 # 10MB
        storeMetadata: true
      - id: 2
        name: photos
        type: multiple-attachments
        bucket: photos # references buckets[].name (DEC-015)
        maxFiles: 5
        maxFileSize: 5242880 # 5MB per file
```

### A write answered by a deadline keeps nothing

A request the API deadline has answered writes nothing afterwards (DEC-1640 A7): the write checks, just before it commits, whether its request was already answered, and rolls back if it was; a file it stored for that write is removed. Only a cut that lands while the database is committing stays unknown: the caller was told the write failed, and it may have been kept (`-019`)

### A create its row rule refuses keeps nothing

A table may say which records a person may create (`rowLevelPermissions.create.when`). A create that rule refuses keeps neither the record nor the files sent inside it, whichever road it took: the records API, a copy of a record, a create from a template, or a create by an AI client (DEC-2091, `-020`). What decides is whether the record was written: a create the rule accepts keeps its files, even if a later step fails.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                        | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-ATTACHMENT-UPLOAD-001        | Creating a record with single-attachment via API stores file and returns URL                                                                                                                                                                     | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-002        | Creating a record with multiple-attachments via API stores all files                                                                                                                                                                             | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-003        | Attachment field enforces allowedFileTypes at API level                                                                                                                                                                                          | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-004        | Attachment field enforces maxFileSize at API level                                                                                                                                                                                               | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-005        | Multiple-attachments field enforces maxFiles count at API level                                                                                                                                                                                  | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-006        | Updating a record's attachment replaces the file in storage                                                                                                                                                                                      | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-007        | Deleting a record removes associated files from storage                                                                                                                                                                                          | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-008        | Attachment metadata (filename, size, mimeType, url) stored in record JSON                                                                                                                                                                        | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-009        | The stored metadata `url` names the bucket the column declares, not `default`                                                                                                                                                                    | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-010        | Purging a record removes the file of a `storeMetadata` attachment column, on both engines                                                                                                                                                        | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-011        | Purging a record deletes only the keys no other record references, across fields and soft-deleted rows                                                                                                                                           | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-012        | Purging a record with many attachment fields deletes every file and keeps the API responsive                                                                                                                                                     | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-013        | A purge sweeps the reference check a bounded number of times, not once per field-key pair                                                                                                                                                        | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-014        | A `maxFileSize` that cannot be verified is refused with 503, never waved through as zero bytes                                                                                                                                                   | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-015        | An inline attachment whose upload fails is refused with 503, never stored as a dangling key                                                                                                                                                      | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-016        | `storeMetadata` never persists a fabricated size when the file cannot be read                                                                                                                                                                    | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-017        | An inline `{ name, content }` attachment sent by an update is stored like one sent by a create: the answer carries its key and signed URL                                                                                                        | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-018        | An update whose inline attachment content is not base64 is refused with 400 naming the column, and nothing is written                                                                                                                            | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-019        | A record create carrying an inline attachment that is answered `504` keeps neither the record nor the file once the answer is sent                                                                                                               | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-020        | A create refused by the row rule of its table keeps neither the record nor the file it carried, sent to the records API, as a copy of a record, from a template or by an AI client, and a create the rule accepts keeps its file on each of them | ✅     |
| APP-TABLES-ATTACHMENT-UPLOAD-REGRESSION | Attachment field upload integration workflow end-to-end                                                                                                                                                                                          | ✅     |

#### On `-014`/`-015`/`-016` — a storage failure is never reported as a stored file

The three criteria share one rule: while writing a record, a storage operation that FAILS refuses
the write rather than substituting a value for the answer it could not get.

- `-014`: a size cap that cannot be checked, because the file cannot be read back, refuses the write.
- `-015`: an inline attachment whose upload fails refuses the write, so no record names a key nothing
  wrote.
- `-016`: `storeMetadata: true` writes the size it read, never one it invented; the object is stored,
  not recomputed on read (DEC-073).

**The refusal is 503 with `code: 'SERVICE_UNAVAILABLE'`** in the canonical
`{ success: false, message, code }` envelope — not 400 and not 404. `StorageService` exposes a
single `StorageError`, so a lost object, rotated credentials, a revoked bucket policy and an
object store that is down are indistinguishable at this seam. The server genuinely does not
know whether the write is valid, and 503 is the only status that says so; 400 would blame the
client for an outage, and a 2xx would claim a file that is not there. The message must not be the size verdict — the
server never measured the file, so it must not report a measurement.

Each spec drives the failure through the storage catalog every provider reads before touching bytes,
and asserts its subject once while storage is healthy first, so the 503 arm cannot pass against a
constraint that never ran.

#### On `-011`/`-012` — the purge counts references

`?purge=true` reference-counts every attachment key of the purged record against every attachment
field of the table (soft-deleted rows included) before deleting bytes: a file another record still
references is kept, and the purged record's own reference does not count. Both criteria run on both
engines.

#### On `-009` — the persisted url (DEC-073)

`storeMetadata: true` is the one attachment mode whose `url` is **written into the row** rather
than computed per request (`enrichAttachmentMetadata`, step 10 of `validateRecordCreate`). The url
names the bucket the column declares.

`-009` asserts the **stored cell**, not only the API response, because the read path leaves a
`storeMetadata` object untouched (DEC-071 §4 rule 2) and therefore only echoes what the write path
persisted. Rows an earlier version wrote with another bucket name are repaired by
[US-MIGRATIONS-ATTACHMENT-URL-BUCKET-BACKFILL](../../../migrations/attachment-url-bucket-backfill.md).

### Dependencies

- **Storage backend**: Requires a configured storage provider (S3, local, or bytea). See `docs/user-stories/as-developer/buckets/storage-configuration.md`.
- **Core upload API**: Requires `/api/buckets/{bucket}/files` and `/api/buckets/{bucket}/files/{key}` endpoints. See `docs/user-stories/as-developer/buckets/core-operations.md`.

### Implementation References

- Single attachment schema: `src/domain/models/app/tables/fields/field-types/media/single-attachment-field.ts`
- Multiple attachments schema: `src/domain/models/app/tables/fields/field-types/media/multiple-attachments-field.ts`
- Storage service port: `src/application/ports/services/storage-service.ts`

> **Note**: Storage backend infrastructure (S3, local, PostgreSQL bytea) is configured via environment variables (DEC-007). Bucket definitions (names, permissions, constraints) are configured in the app schema `buckets[]` array (DEC-015). Attachment fields reference buckets by name via the `bucket` property.
