# Single Attachment Fields

> **Feature Area**: Tables - Field Types - Single Attachment
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ATTACHMENT-SINGLE-ATTACHMENT: Single Attachment Fields

**As a** developer,
**I want to** define single attachment fields,
**so that** users can upload one file per record.

### Configuration

```yaml
tables:
  - id: 1
    name: documents
    fields:
      - id: 1
        name: file
        type: single-attachment
        bucket: documents # references buckets[].name (DEC-015)
        allowedFileTypes: ['application/pdf', 'application/msword']
        maxFileSize: 10485760 # 10MB

  - id: 2
    name: contacts
    fields:
      - id: 1
        name: avatar
        type: single-attachment
        bucket: avatars # references buckets[].name
        maxFileSize: 2097152 # 2MB
```

> **Note**: The `bucket` property references a bucket name from the app schema `buckets[]` array. When specified, uploads through this field are routed to the named bucket and inherit its permissions and constraints. When omitted, uploads go to a default storage path. See DEC-015.

### Acceptance Criteria (Database Schema)

> **Scope**: These criteria validate PostgreSQL column types, CHECK constraints, and metadata storage structure. They do NOT test actual file upload, storage backend integration, or file lifecycle. For real file upload/storage testing, see [US-TABLES-FIELD-TYPES-ATTACHMENT-UPLOAD-INTEGRATION](./attachment-upload-integration.md).

| Spec ID                                             | Criterion                                                          | Status |
| --------------------------------------------------- | ------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-TYPES-SINGLE-ATTACHMENT-001        | Creates VARCHAR column for single file URL storage                 | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-ATTACHMENT-002        | Stores file metadata as JSONB (name, size, type)                   | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-ATTACHMENT-003        | Enforces file type validation via CHECK constraint on select field | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-ATTACHMENT-004        | Enforces file size limit via CHECK constraint on integer field     | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-ATTACHMENT-005        | Supports NULL for optional attachments                             | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-ATTACHMENT-006        | Stores image dimensions (width, height) in metadata                | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-ATTACHMENT-007        | Stores video duration in metadata                                  | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-ATTACHMENT-REGRESSION | User can complete full single-attachment database schema workflow  | ✅     |

### Implementation References

> **Note**: Storage backend (S3, local, PostgreSQL bytea) is configured globally via environment variables, not per-field. See `docs/user-stories/as-developer/buckets/storage-configuration.md` (US-BUCKETS-CONFIG) and DEC-007.
>
> **Upload Integration**: For tests that exercise actual file upload, storage, retrieval, and lifecycle, see [US-TABLES-FIELD-TYPES-ATTACHMENT-UPLOAD-INTEGRATION](./attachment-upload-integration.md).
