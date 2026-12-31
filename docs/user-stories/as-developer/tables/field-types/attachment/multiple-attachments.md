# Multiple Attachments Fields

> **Feature Area**: Tables - Field Types - Multiple Attachments
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ATTACHMENT-MULTIPLE-ATTACHMENTS: Multiple Attachments Fields

**As a** developer,
**I want to** define multiple attachment fields,
**so that** users can upload multiple files per record.

### Configuration

```yaml
tables:
  - id: 1
    name: posts
    fields:
      - id: 1
        name: images
        type: multiple-attachments
        bucket: post-images # references buckets[].name (DEC-015)
        allowedFileTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
        maxFileSize: 5242880 # 5MB per file
        maxFiles: 10
```

> **Note**: The `bucket` property references a bucket name from the app schema `buckets[]` array. When specified, uploads through this field are routed to the named bucket and inherit its permissions and constraints. When omitted, uploads go to a default storage path. See DEC-015.

### Acceptance Criteria (Database Schema)

> **Scope**: These criteria validate PostgreSQL column types (JSONB array), CHECK constraints, GIN indexes, and array operations. They do NOT test actual file upload, storage backend integration, or file lifecycle. For real file upload/storage testing, see [US-TABLES-FIELD-TYPES-ATTACHMENT-UPLOAD-INTEGRATION](./attachment-upload-integration.md).

| Spec ID                                                | Criterion                                                                 | Status |
| ------------------------------------------------------ | ------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-001        | Creates PostgreSQL JSONB array column for multiple files                  | ✅     |
| APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-002        | Stores an array of file metadata objects                                  | ✅     |
| APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-003        | Enforces the maximum attachment count (`maxFiles`) via a CHECK constraint | ✅     |
| APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-004        | Supports querying by attachment properties                                | ✅     |
| APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-005        | A multiple-attachments field a view sorts on gets no index                | ✅     |
| APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-006        | Supports JSONB array append operations                                    | ✅     |
| APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-007        | Stores metadata for each attachment: width, height and duration           | ✅     |
| APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-008        | Every read path returns an array, not a JSON string, on both engines      | ✅     |
| APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-REGRESSION | User can complete full multiple attachments database schema workflow      | ✅     |

#### The response shape does not depend on the read path (`-008`)

`multiple-attachments` compiles to `JSONB` on PostgreSQL and to `TEXT` on SQLite
(`sql-type-mappings.ts`). The record transformer
(`src/domain/models/app/tables/record-transformer-service.ts`) parses the stored document, so every
verb answers an array, on both engines.

### Implementation References

> **Note**: Storage backend (S3, local, PostgreSQL bytea) is configured globally via environment variables, not per-field. See `docs/user-stories/as-developer/buckets/storage-configuration.md` (US-BUCKETS-CONFIG) and DEC-007.
>
> **Upload Integration**: For tests that exercise actual file upload, storage, retrieval, and lifecycle, see [US-TABLES-FIELD-TYPES-ATTACHMENT-UPLOAD-INTEGRATION](./attachment-upload-integration.md).
