# Bucket & Storage Configuration

> **Feature Area**: Buckets - Configuration
> **API Routes**: `GET /api/admin/storage/status`

## Overview

File storage configuration has two layers:

- **Infrastructure (WHERE)**: Storage backend credentials are configured via **environment variables** (like `DATABASE_URL`). This includes S3 endpoints, access keys, local directory paths. See DEC-007.
- **Application (HOW)**: Bucket definitions (names, permissions, file constraints, public/private toggle) are configured in the **app schema `buckets[]` array**. See DEC-015.

This follows the same pattern as database: `DATABASE_URL` is an env var, but `tables[]` is app schema.

**Storage Provider Priority**:

1. `STORAGE_PROVIDER=s3` + S3 env vars → S3-compatible storage
2. `STORAGE_PROVIDER=local` + `STORAGE_LOCAL_DIRECTORY` → Local filesystem
3. `STORAGE_PROVIDER` not set + `DATABASE_URL` set → PostgreSQL bytea (auto-fallback)
4. Nothing configured → Local filesystem under the data directory (zero-config SQLite)

---

## US-BUCKETS-CONFIGURATION-PROVIDERS: Storage Provider Backends (S3, Local, Bytea)

**As a** developer,
**I want to** configure file storage via environment variables across multiple backend types (S3-compatible, local filesystem, or PostgreSQL bytea auto-fallback),
**so that** I can choose the right storage backend for each deployment scenario without changing app schema.

### Configuration

**S3-compatible storage**:

| Variable                       | Required | Description                                   | Example                     |
| ------------------------------ | -------- | --------------------------------------------- | --------------------------- |
| `STORAGE_PROVIDER`             | Yes      | Must be `s3`                                  | `s3`                        |
| `STORAGE_S3_ENDPOINT`          | Yes      | S3-compatible endpoint URL                    | `https://s3.amazonaws.com`  |
| `STORAGE_S3_BUCKET`            | Yes      | Bucket name for file storage                  | `my-app-files`              |
| `STORAGE_S3_REGION`            | No       | AWS region (defaults to `us-east-1`)          | `eu-west-1`                 |
| `STORAGE_S3_ACCESS_KEY_ID`     | Yes      | Access key for authentication                 | `AKIAIOSFODNN7EXAMPLE`      |
| `STORAGE_S3_SECRET_ACCESS_KEY` | Yes      | Secret key for authentication                 | `wJalrXUtnFEMI/K7MDENG/...` |
| `STORAGE_S3_FORCE_PATH_STYLE`  | No       | Use path-style URLs (for MinIO compatibility) | `true`                      |

**Local filesystem storage**:

| Variable                  | Required | Description                                | Example     |
| ------------------------- | -------- | ------------------------------------------ | ----------- |
| `STORAGE_PROVIDER`        | Yes      | Must be `local`                            | `local`     |
| `STORAGE_LOCAL_DIRECTORY` | Yes      | Absolute or relative path for file storage | `./storage` |

**PostgreSQL bytea auto-fallback**:

- When `STORAGE_PROVIDER` is NOT set and `DATABASE_URL` IS set → PostgreSQL bytea is selected automatically
- Binary content is stored in `system.file_storage_bytea` (`metadata_id` FK + `content` bytea); per-file metadata (key, filename, mime type, size, storage_provider) lives in `system.file_storage_metadata`
- Intended for development and small deployments only; not recommended for production with large files (>10MB)

**SQLite zero-config local default**:

- When `STORAGE_PROVIDER` is NOT set and `DATABASE_URL` is also unset (the zero-config SQLite mode) → local filesystem storage is selected automatically at `./.sovrium/storage`, under the consolidated runtime data dir (alongside the SQLite database and lock file)
- The directory is created automatically on first use; `STORAGE_LOCAL_DIRECTORY` overrides the location, and the whole `.sovrium/` data dir is relocatable via the `SOVRIUM_DATA_DIR` env var

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                          | Status |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-S3-001               | When `STORAGE_PROVIDER=s3` and all required S3 env vars are set, storage initializes with S3 backend                                                                                               | ✅     |
| APP-BUCKETS-S3-002               | When `STORAGE_PROVIDER=s3` but `STORAGE_S3_BUCKET` is missing, startup fails with descriptive error                                                                                                | ✅     |
| APP-BUCKETS-S3-003               | When `STORAGE_PROVIDER=s3` but `STORAGE_S3_ACCESS_KEY_ID` is missing, startup fails with descriptive error                                                                                         | ✅     |
| APP-BUCKETS-S3-004               | `STORAGE_S3_REGION` defaults to `us-east-1` when not set                                                                                                                                           | ✅     |
| APP-BUCKETS-S3-005               | `STORAGE_S3_FORCE_PATH_STYLE=true` enables path-style URLs for MinIO/self-hosted S3                                                                                                                | ✅     |
| APP-BUCKETS-S3-006               | S3 listing returns every key under a prefix and excludes keys outside it                                                                                                                           | ✅     |
| APP-BUCKETS-S3-007               | A presigned S3 download URL resolves to the stored bytes                                                                                                                                           | ✅     |
| APP-BUCKETS-LOCAL-001            | When `STORAGE_PROVIDER=local` and `STORAGE_LOCAL_DIRECTORY` is set, storage initializes with local backend                                                                                         | ✅     |
| APP-BUCKETS-LOCAL-002            | When `STORAGE_PROVIDER=local` but `STORAGE_LOCAL_DIRECTORY` is missing, startup fails with descriptive error                                                                                       | ✅     |
| APP-BUCKETS-LOCAL-003            | If directory does not exist, it is created automatically at startup                                                                                                                                | ✅     |
| APP-BUCKETS-LOCAL-004            | If directory is not writable, startup fails with descriptive error                                                                                                                                 | ✅     |
| APP-BUCKETS-LOCAL-SQLITE-001     | Under the SQLite engine with `STORAGE_PROVIDER=local`, a file upload/download round-trips byte-exact and, when attached to a record, the attachment reference persists in the SQLite dynamic table | ✅     |
| APP-BUCKETS-BYTEA-001            | When `STORAGE_PROVIDER` is not set but `DATABASE_URL` is set, storage auto-detects bytea backend                                                                                                   | ✅     |
| APP-BUCKETS-BYTEA-002            | A `system.file_storage_bytea` table is created automatically with columns: `id`, `metadata_id` (FK to `system.file_storage_metadata.id`), `content` (bytea)                                        | ✅     |
| APP-BUCKETS-BYTEA-003            | Startup log indicates "Storage: PostgreSQL bytea (auto-detected)"                                                                                                                                  | ✅     |
| APP-BUCKETS-BYTEA-004            | Files can be stored and retrieved via the bytea backend                                                                                                                                            | ✅     |
| APP-BUCKETS-BYTEA-005            | `STORAGE_PROVIDER=bytea` set explicitly on PostgreSQL stores files in the database, exactly as leaving it unset does                                                                               | ✅     |
| APP-BUCKETS-BYTEA-006            | Startup refuses `STORAGE_PROVIDER=bytea` on SQLite, naming the variable and saying it needs PostgreSQL                                                                                             | ✅     |
| APP-BUCKETS-PROVIDERS-001        | Startup refuses an unknown `STORAGE_PROVIDER` value and lists the accepted ones                                                                                                                    | ✅     |
| APP-BUCKETS-PROVIDERS-REGRESSION | End-to-end workflow exercising S3, local, and bytea provider backends                                                                                                                              | ✅     |

**There is no "storage disabled" state.** An unknown `STORAGE_PROVIDER` value stops the server at startup, so every host resolves a working store: the database on PostgreSQL, the local disk on SQLite. An app that takes no uploads simply declares no bucket and no file field, and a store that is resolved but never written costs nothing.

### Compatibility

S3-compatible storage works with any S3-compatible service:

- AWS S3
- MinIO (self-hosted, set `STORAGE_S3_FORCE_PATH_STYLE=true`)
- Cloudflare R2
- DigitalOcean Spaces
- Backblaze B2

### Implementation References

- **Spec**: `specs/buckets/configuration/storage-provider-backends-s3-local-bytea.spec.ts`
- **Schema**: `src/domain/models/app/buckets/bucket.ts`
- **Decision**: DEC-007 (env-var-based infrastructure credentials)

---

## US-BUCKETS-CONFIGURATION-SCHEMA-LIFECYCLE: Bucket Schema, Startup Validation & Logging

**As a** developer,
**I want to** define named storage buckets in the app schema with per-bucket permissions and constraints, and have storage configuration validated and logged at startup,
**so that** I can organize files logically, control access at the bucket level, and get immediate feedback when storage is misconfigured.

### Context: WHERE vs HOW

Storage configuration is split into two layers (DEC-015):

| Concern                     | Mechanism                        | Example                                                                | Version-Controlled? |
| --------------------------- | -------------------------------- | ---------------------------------------------------------------------- | ------------------- |
| **WHERE** files are stored  | Environment variables (DEC-007)  | `STORAGE_S3_ENDPOINT`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID` | No (secrets)        |
| **HOW** files are organized | App schema `buckets[]` (this US) | Bucket names, permissions, constraints                                 | Yes                 |

This follows the same pattern as database: `DATABASE_URL` is an env var, but `tables[]` is app schema.

### Bucket Schema Configuration

```yaml
buckets:
  - name: avatars
    public: true
    maxFileSize: 2097152 # 2MB
    allowedMimeTypes:
      - image/jpeg
      - image/png
      - image/webp
    permissions:
      upload: authenticated
      download: all
      delete: ['admin']

  - name: documents
    maxFileSize: 52428800 # 50MB
    allowedMimeTypes:
      - application/pdf
      - text/csv
    permissions:
      upload: ['admin', 'editor']
      download: authenticated
      sign: authenticated
      signUpload: ['admin', 'editor']
      delete: ['admin']

  - name: temp-uploads
    maxFileSize: 10485760 # 10MB
    permissions:
      upload: authenticated
      download: authenticated
      delete: authenticated
```

Bucket names become path prefixes inside the S3 bucket configured via `STORAGE_S3_BUCKET` env var (e.g., `s3://my-app-files/avatars/`, `s3://my-app-files/documents/`).

### Startup Log Messages

| Scenario                 | Log Message                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| S3 configured            | `Storage: S3 (endpoint: {endpoint}, bucket: {bucket})`                                                      |
| Local configured         | `Storage: Local filesystem (directory: {directory})`                                                        |
| Bytea auto-detected      | `Storage: PostgreSQL bytea (auto-detected from DATABASE_URL)`                                               |
| Neither provider nor DB  | `Storage: Local ({data directory}/storage)` — file storage is never off; it follows the database            |
| S3 bucket did not answer | warn: `[storage] S3 bucket "{bucket}" did not answer a reachability probe: … will surface their own errors` |

### Two Kinds of Startup Validation — Fatal vs Advisory

Startup validation splits by **who can fix it, and when**:

| Class        | Examples                                                                                          | Behaviour                                    |
| ------------ | ------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| **Fatal**    | missing `STORAGE_S3_ENDPOINT`, duplicate bucket name, undeclared role, unwritable local directory | boot is REFUSED with the offending name      |
| **Advisory** | the configured S3 bucket does not answer a reachability probe                                     | warn, keep serving, fail closed on first use |

A configuration error is the operator's to correct before the process is useful,
so refusing the boot is the fastest honest answer. An unreachable bucket is a
condition that can resolve itself while the server runs, and most routes never
touch storage, so the probe is advisory: at most one `LIST` per process per
endpoint, a warning naming the bucket, and the storage call itself reporting the
error a caller can act on: `500` with `code: "STORAGE_ERROR"`, never a silent
success.

> **"Once per process" is the PROBE, not the log line.** `probeS3BucketOnce`
> memoises the `LIST`; `warnIfS3BucketUnreachable` awaits that memo and logs on
> every layer build, so the warning may be printed more than once at boot. The
> criterion therefore says "warns at startup", and the spec asserts at least one
> line plus a count that does not grow with traffic. The memo itself is
> unit-pinned in `s3-bucket-probe.test.ts`.

### Deprecated Environment Variables

The following env vars are deprecated in favor of per-bucket configuration:

| Deprecated Env Var       | Replacement               |
| ------------------------ | ------------------------- |
| `STORAGE_PUBLIC_PATHS`   | Per-bucket `public: true` |
| `STORAGE_DEFAULT_ACCESS` | Per-bucket `permissions`  |

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                              | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-BUCKET-001                    | Buckets array is defined in app schema and parsed at startup                                                                                                                                                                                                                           | ✅     |
| APP-BUCKETS-BUCKET-002                    | Bucket names must be unique (validation error on duplicates)                                                                                                                                                                                                                           | ✅     |
| APP-BUCKETS-BUCKET-003                    | Bucket names follow kebab-case pattern (lowercase, alphanumeric, hyphens, starts with letter)                                                                                                                                                                                          | ✅     |
| APP-BUCKETS-BUCKET-004                    | Public buckets serve files without authentication                                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-BUCKET-005                    | Private buckets (default) require authentication or signed URLs                                                                                                                                                                                                                        | ✅     |
| APP-BUCKETS-BUCKET-006                    | Per-bucket `maxFileSize` overrides global `STORAGE_MAX_FILE_SIZE`                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-BUCKET-007                    | Per-bucket `allowedMimeTypes` restricts upload content types                                                                                                                                                                                                                           | ✅     |
| APP-BUCKETS-BUCKET-008                    | Per-bucket permissions use `PermissionValueSchema` format                                                                                                                                                                                                                              | ✅     |
| APP-BUCKETS-BUCKET-009                    | Role names in bucket permissions are cross-validated against `auth.roles`                                                                                                                                                                                                              | ✅     |
| APP-BUCKETS-BUCKET-010                    | When no buckets are defined, storage operates without bucket-level restrictions                                                                                                                                                                                                        | ✅     |
| APP-BUCKETS-BUCKET-011                    | A bucket named `system` is refused at boot, since the name belongs to the built-in bucket every app carries; `default` is an ordinary bucket name                                                                                                                                      | ✅     |
| APP-BUCKETS-BUCKET-012                    | An attachment field whose `bucket` the app does not declare is refused by `validate` and at boot, naming the table, the field and the bucket, whether or not the app declares any bucket; `avatars`, which the engine serves on its own, and a field that names no bucket are accepted | ✅     |
| APP-BUCKETS-BUCKET-013                    | An upload stored at an explicit `path` is refused with 400, and nothing is stored there, when the type the path names (its extension) is not one the bucket allows, a path naming no type included. A path naming an allowed type is stored                                            | ✅     |
| APP-BUCKETS-VALID-001                     | An unreachable S3 bucket warns at startup, serving continues, and storage calls fail closed                                                                                                                                                                                            | ✅     |
| APP-BUCKETS-VALID-002                     | Local provider validates directory exists and is writable                                                                                                                                                                                                                              | ✅     |
| APP-BUCKETS-VALID-003                     | Bytea provider validates database connection and creates table if needed                                                                                                                                                                                                               | ✅     |
| APP-BUCKETS-VALID-004                     | Validation errors include the specific env var that needs to be set/fixed                                                                                                                                                                                                              | ✅     |
| APP-BUCKETS-VALID-005                     | With neither a storage provider nor a database configured, startup succeeds on the zero-config defaults (SQLite, files on local disk)                                                                                                                                                  | ✅     |
| APP-BUCKETS-LOG-001                       | Storage provider type is logged at startup                                                                                                                                                                                                                                             | ✅     |
| APP-BUCKETS-LOG-002                       | S3 log includes endpoint and bucket (NOT credentials)                                                                                                                                                                                                                                  | ✅     |
| APP-BUCKETS-LOG-003                       | Local log includes directory path                                                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-LOG-004                       | Bytea log indicates auto-detection                                                                                                                                                                                                                                                     | ✅     |
| APP-BUCKETS-LOG-005                       | With neither a storage provider nor a database configured, the startup log names local-disk storage and never warns that file storage is off                                                                                                                                           | ✅     |
| APP-BUCKETS-SCHEMA-LIFECYCLE-REGRESSION   | End-to-end workflow exercising bucket schema parsing, startup validation, and provider logging                                                                                                                                                                                         | ✅     |
| APP-BUCKETS-SCHEMA-LIFECYCLE-REGRESSION-2 | A developer is told at validate and at boot that an attachment field names a bucket the app does not declare                                                                                                                                                                           | ✅     |

### Implementation References

> **The `APP-BUCKETS-LOG-*` fixtures each declare a bucket, and the declaration is load-bearing.** The `✓ Storage: <provider>` banner phase is config-gated (`cli/server-logging.md`, CLI-LOG-OUTPUT-016/017): it appears only for an app that can actually put a byte in storage — a bucket, an attachment field, or a file-upload form field. With no provider named, storage follows the database (bytea on PostgreSQL, local disk on SQLite), so the line always names a working backend.

- **Spec**: `specs/buckets/configuration/bucket-schema-startup-validation-logging.spec.ts`
- **Schema**: `src/domain/models/app/buckets/bucket.ts` (BucketSchema)
- **Permissions**: `src/domain/models/app/buckets/permissions.ts` (BucketPermissionsSchema)
- **Shared**: `src/domain/models/app/auth/permissions.ts` (PermissionValueSchema)
- **Cross-validation**: `src/domain/models/app/app.ts` (the `AppSchema` refinements — role reference and bucket reference validation)
- **Env + reachability**: `src/infrastructure/storage/storage-service-live.ts` (`findMissingS3EnvVar` — fatal; `warnIfS3BucketUnreachable` — advisory)
- **Reachability memo**: `src/infrastructure/storage/s3-bucket-probe.ts` (`probeS3BucketOnce`, unit-pinned in its sibling `.test.ts`)
- **Decision**: DEC-015 (buckets as app schema), DEC-018 (decentralized permissions)

---

## Summary

| User Story                                | Title                                        | Acceptance Criteria | Status   |
| ----------------------------------------- | -------------------------------------------- | ------------------- | -------- |
| US-BUCKETS-CONFIGURATION-PROVIDERS        | Storage Provider Backends (S3, Local, Bytea) | 15                  | Complete |
| US-BUCKETS-CONFIGURATION-SCHEMA-LIFECYCLE | Bucket Schema, Startup Validation & Logging  | 21                  | Complete |
| **Total**                                 |                                              | **35**              |          |

---

## Decision References

- **DEC-007**: Storage infrastructure credentials via environment variables (WHERE files are stored)
- **DEC-015**: Bucket definitions as app schema configuration (HOW files are organized)
- **DEC-018**: Decentralized permissions via shared `PermissionValueSchema`
