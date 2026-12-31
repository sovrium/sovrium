# Signed URLs

> **Feature Area**: Buckets - Signed URLs
> **Schema**: `src/domain/models/app/buckets/permissions.ts` (per-bucket signed URL permissions)
> **E2E Specs**: `specs/buckets/signed-urls/`

---

## Overview

Sovrium supports time-limited signed URLs for secure access to private files. Signed URLs use HMAC-SHA256 signatures with configurable expiry to grant temporary read or write access without exposing storage credentials. This enables private file access patterns (download links, client-side uploads) while keeping files inaccessible by default.

Signed URLs work with all three storage backends (S3, local filesystem, PostgreSQL bytea). For S3 backends, Sovrium delegates to native S3 presigned URL generation; for local and bytea backends, Sovrium generates and validates signatures internally.

### Competitive Landscape

| Platform          | Implementation                                                                                                  | Pros                                                                 | Cons                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **AWS S3**        | SDK `getSignedUrl` / `createPresignedPost`; expiry up to 7 days; supports GET/PUT/POST; IAM credential-scoped   | Industry standard; highly configurable; supports upload conditions   | Requires AWS SDK; credential-based expiry constraints; complex IAM setup |
| **Supabase**      | `createSignedUrl(path, expiresIn)` / `createSignedUploadUrl(path)`; RLS policy gated; 2-hour upload URL default | Simple SDK; integrated with RLS/auth; supports TUS resumable uploads | SaaS dependency; upload URLs fixed at 2 hours; limited customization     |
| **Cloudflare R2** | S3-compatible presigned URL API; Workers integration for custom signing; no egress fees                         | Zero egress cost; S3 compatibility; Workers for custom logic         | Requires Workers for advanced flows; R2-specific quirks                  |

### Sovrium Approach

- **Self-Hosted**: HMAC-SHA256 signatures generated and validated locally using `AUTH_SECRET`
- **Backend-Agnostic**: Unified API regardless of storage backend; S3 backends delegate to native presigning
- **Configurable Expiry**: From 1 minute to 7 days; per-request or globally defaulted
- **Upload + Download**: Separate endpoints for read (download) and write (upload) signed URLs
- **RBAC Integration**: Role-based access control determines who can generate signed URLs
- **No External Service**: No dependency on AWS SDK at the application layer for local/bytea backends

### Authenticating the signing endpoints

`POST /api/buckets/{bucket}/sign` and `/sign/batch` are auth-gated like every other `/api/*`
route. They accept the **session cookie** (`better-auth.session_token`), as issued by
`/api/auth/sign-in/email`, or an API key in the `x-api-key` header
([`authentication/api-keys.md`](../authentication/api-keys.md)). An `Authorization: Bearer` token
authenticates **nothing** here: it answers `401`. Contract:
[`15-authentication-testing-strategy.md`](../../../architecture/testing-strategy/15-authentication-testing-strategy.md).

This governs the **signing request** only. The signed URL it returns is deliberately
self-authenticating — it carries its own HMAC token and needs no session at all
(`APP-BUCKETS-SIGNED-URLS-002`).

### The address a signed URL names

A signed URL is handed to someone on the far side of any proxy: a browser on an https page, a
script that uploads a recording. It must therefore name the address that caller reached, never
the internal one the server sees behind a TLS-terminating proxy, or the browser blocks it as
mixed content and a large upload to it fails. Every signed URL the instance prints, from
`/sign`, `/sign/batch` and the `signedUrl` of an attachment in any record response, takes its
origin from the one resolver every printed address uses:

1. `BASE_URL`, when the operator declared it.
2. Otherwise, behind a proxy the operator declared (`TRUSTED_PROXY_HOPS` of 1 or more), the
   `X-Forwarded-Proto` and `X-Forwarded-Host` that proxy set.
3. Otherwise the address the request was sent to. With no declared proxy, forwarding headers
   are whatever the caller typed and never change the URL, so `sovrium dev` keeps
   `http://localhost`.

The token does not cover the origin, so a URL whose origin a proxy rewrites still verifies.

---

## US-BUCKETS-SIGNED-URLS-001: Generate Download Signed URLs

**As a** developer,
**I want to** generate time-limited download URLs for private files,
**so that** authorized users can access files temporarily without permanent public exposure.

### API Usage

```http
POST /api/buckets/{bucket}/sign
Content-Type: application/json
Cookie: better-auth.session_token=<session-token>

{
  "path": "documents/contract.pdf",
  "expiresIn": 3600,
  "operation": "download"
}
```

Response:

```json
{
  "signedUrl": "https://app.example.com/api/buckets/{bucket}/files/documents/contract.pdf?token=eyJhbGciOiJIUzI1NiJ9...",
  "path": "documents/contract.pdf",
  "expiresAt": "2026-04-05T11:00:00Z"
}
```

### Parameters

| Parameter   | Type    | Required | Default    | Description                                     |
| ----------- | ------- | -------- | ---------- | ----------------------------------------------- |
| `path`      | string  | Yes      | -          | File path relative to storage root              |
| `expiresIn` | integer | No       | `3600`     | Expiry in seconds (min 60, max 604800 = 7 days) |
| `operation` | string  | No       | `download` | `download` or `upload`                          |

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                   | Status |
| --------------------------- | ------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-SIGNED-URLS-001 | `POST /api/buckets/{bucket}/sign` with valid path returns a signed URL and expiry timestamp | ✅     |
| APP-BUCKETS-SIGNED-URLS-002 | Signed download URL serves the file without further authentication                          | ✅     |
| APP-BUCKETS-SIGNED-URLS-003 | Signed URL expires after `expiresIn` seconds; accessing after returns 403 Forbidden         | ✅     |
| APP-BUCKETS-SIGNED-URLS-004 | Default expiry is 3600 seconds (1 hour) when `expiresIn` is omitted                         | ✅     |
| APP-BUCKETS-SIGNED-URLS-005 | `expiresIn` below 60 or above 604800 returns 400 Bad Request                                | ✅     |
| APP-BUCKETS-SIGNED-URLS-006 | Signing a non-existent file path returns 404 Not Found                                      | ✅     |
| APP-BUCKETS-SIGNED-URLS-007 | Signed URL token is HMAC-SHA256 signed and tamper-proof (modified token returns 403)        | ✅     |

### Implementation References

- **Cross-Feature**: Depends on `US-BUCKETS-CONFIGURATION` for backend selection

---

## US-BUCKETS-SIGNED-URLS-002: Public and Private File Access Toggle

**As a** developer,
**I want to** mark files or directories as public or private,
**so that** public files are served without signed URLs while private files require them.

### Configuration

Environment variables:

| Variable                 | Required | Description                                              | Default   |
| ------------------------ | -------- | -------------------------------------------------------- | --------- |
| `STORAGE_DEFAULT_ACCESS` | No       | Default access level for new files                       | `private` |
| `STORAGE_PUBLIC_PATHS`   | No       | Comma-separated path prefixes served without signed URLs | (none)    |

```bash
STORAGE_DEFAULT_ACCESS=private
STORAGE_PUBLIC_PATHS=assets/,avatars/,logos/
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                            | Status |
| --------------------------- | ---------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-SIGNED-URLS-008 | Files under `STORAGE_PUBLIC_PATHS` prefixes are served without authentication or signed URLs         | ✅     |
| APP-BUCKETS-SIGNED-URLS-009 | Files outside public paths return 404 when accessed without a valid signed URL (S1 anti-enumeration) | ✅     |
| APP-BUCKETS-SIGNED-URLS-010 | Default access is `private` when `STORAGE_DEFAULT_ACCESS` is not set                                 | ✅     |
| APP-BUCKETS-SIGNED-URLS-011 | `STORAGE_DEFAULT_ACCESS=public` makes all files accessible without signed URLs                       | ✅     |
| APP-BUCKETS-SIGNED-URLS-012 | Public paths configuration is validated on startup (no trailing wildcards, no overlapping prefixes)  | ✅     |

### Implementation References

---

## US-BUCKETS-SIGNED-URLS-003: Generate Upload Signed URLs

**As a** developer,
**I want to** generate time-limited upload URLs for client-side direct uploads,
**so that** files can be uploaded directly from the browser without proxying through the application server.

### API Usage

```http
POST /api/buckets/{bucket}/sign
Content-Type: application/json
Cookie: better-auth.session_token=<session-token>

{
  "path": "uploads/user-123/profile-photo.jpg",
  "expiresIn": 600,
  "operation": "upload",
  "contentType": "image/jpeg",
  "maxSize": 5242880
}
```

Response:

```json
{
  "signedUrl": "https://app.example.com/api/buckets/{bucket}/files/uploads/user-123/profile-photo.jpg?token=eyJhbGciOiJIUzI1NiJ9...",
  "path": "uploads/user-123/profile-photo.jpg",
  "expiresAt": "2026-04-05T10:10:00Z",
  "method": "PUT",
  "headers": {
    "Content-Type": "image/jpeg"
  }
}
```

### Additional Parameters (upload only)

| Parameter     | Type    | Required | Default    | Description                                          |
| ------------- | ------- | -------- | ---------- | ---------------------------------------------------- |
| `contentType` | string  | No       | -          | Required MIME type for upload (enforced server-side) |
| `maxSize`     | integer | No       | `10485760` | Maximum upload size in bytes (default 10MB)          |

**The bucket's own rules bind a signed upload (DEC-284).** A signed URL is
a capability handed to a browser, so what it may write is the bucket's to
decide, not the caller's. The caller may narrow the bucket's rules and never
widen them:

- **Size**: the bound `maxSize` is the smaller of what was asked (or the 10 MB
  default) and the bucket's effective cap — its `maxFileSize`, else
  `STORAGE_MAX_FILE_SIZE`, else 100 MB. A body of exactly the cap is stored
  (`-057`).
- **Type**: a `contentType` the bucket's `allowedMimeTypes` does not accept is
  refused at signing with `400` and no URL. A URL signed with no `contentType`
  accepts only the types the bucket accepts — silence from the caller is not
  "any type" when the bucket names its types (`-058`).
- **Existing objects**: signing an upload for a key that already holds an
  object is refused with `409` and no URL (`-059`). A signed upload writes a new
  object; replacing one goes through the upload route, where the object's
  uploader is checked (`APP-BUCKETS-PERM-019`). `409` rather than a `404`: the
  `signUpload` grant is admin-only unless the operator writes it down, so the
  caller is one the operator trusted to address keys, and the answer tells her
  what to do — pick another path. A key that is stored by the time the URL is
  used is refused at the `PUT` the same way.
- **Attribution**: the stored object is recorded against the person who signed
  the URL — the `PUT` carries no session — so erasing her account removes it
  (`API-ACCOUNT-DELETE-042`).

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                     | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-SIGNED-URLS-013 | `operation=upload` returns a signed URL accepting PUT requests                                                                                                                                | ✅     |
| APP-BUCKETS-SIGNED-URLS-014 | Uploading via signed URL stores the file at the specified path                                                                                                                                | ✅     |
| APP-BUCKETS-SIGNED-URLS-015 | Upload signed URL expires after `expiresIn` seconds; uploading after returns 403                                                                                                              | ✅     |
| APP-BUCKETS-SIGNED-URLS-016 | When `contentType` is specified, uploads with wrong MIME type are rejected with 400                                                                                                           | ✅     |
| APP-BUCKETS-SIGNED-URLS-017 | When `maxSize` is specified, uploads exceeding the limit are rejected with 413                                                                                                                | ✅     |
| APP-BUCKETS-SIGNED-URLS-018 | Default `maxSize` is 10MB when not specified                                                                                                                                                  | ✅     |
| APP-BUCKETS-SIGNED-URLS-019 | Upload signed URLs cannot be reused for download (operation is encoded in token)                                                                                                              | ✅     |
| APP-BUCKETS-SIGNED-URLS-057 | A signed upload URL never admits more than the bucket `maxFileSize`, whatever `maxSize` the caller asked for                                                                                  | ✅     |
| APP-BUCKETS-SIGNED-URLS-058 | Signing an upload is refused with 400 for a content type the bucket does not accept, and a URL signed without one only accepts the types the bucket does                                      | ✅     |
| APP-BUCKETS-SIGNED-URLS-059 | Signing an upload for a key that already holds an object is refused with 409, and the stored object is left as it was                                                                         | ✅     |
| APP-BUCKETS-SIGNED-URLS-060 | Signing an upload is refused with 400 when the type its `path` names (its extension) is not one the bucket allows, a path naming no type included, whatever content type the request declares | ✅     |
| APP-BUCKETS-SIGNED-URLS-061 | A path ending in `.vtt` names `text/vtt` to the allowed types of a bucket: a list naming `text/vtt` or `text/*` signs it, a list naming only `application/octet-stream` refuses it with 400   | ✅     |

### Implementation References

---

## US-BUCKETS-SIGNED-URLS-004: Batch Signed URL Generation

**As a** developer,
**I want to** generate signed URLs for multiple files in a single request,
**so that** I can efficiently serve pages with many private images.

### API Usage

```http
POST /api/buckets/{bucket}/sign/batch
Content-Type: application/json
Cookie: better-auth.session_token=<session-token>

{
  "files": [
    { "path": "photos/photo-1.jpg", "expiresIn": 3600 },
    { "path": "photos/photo-2.jpg", "expiresIn": 3600 },
    { "path": "documents/report.pdf", "expiresIn": 7200 }
  ]
}
```

Response:

```json
{
  "signedUrls": [
    {
      "path": "photos/photo-1.jpg",
      "signedUrl": "https://app.example.com/api/buckets/{bucket}/files/photos/photo-1.jpg?token=...",
      "expiresAt": "2026-04-05T11:00:00Z"
    },
    {
      "path": "photos/photo-2.jpg",
      "signedUrl": "https://app.example.com/api/buckets/{bucket}/files/photos/photo-2.jpg?token=...",
      "expiresAt": "2026-04-05T11:00:00Z"
    },
    {
      "path": "documents/report.pdf",
      "signedUrl": "https://app.example.com/api/buckets/{bucket}/files/documents/report.pdf?token=...",
      "expiresAt": "2026-04-05T12:00:00Z"
    }
  ]
}
```

Each entry is permission-checked as if it had been sent to the single form on its own: a download entry against the bucket's `sign` permission, an upload entry against `signUpload`. A batch never widens what its caller could sign one file at a time. An upload entry accepts the same `contentType` and `maxSize` constraints as a single upload request.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                      | Status |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-SIGNED-URLS-020 | Batch endpoint accepts an array of file paths and returns signed URLs for all                                                                                                                                                                                                                  | ✅     |
| APP-BUCKETS-SIGNED-URLS-021 | Each file in the batch can have its own `expiresIn` value                                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-SIGNED-URLS-022 | Non-existent files in a batch are included in response with `error: "not_found"` (partial success)                                                                                                                                                                                             | ✅     |
| APP-BUCKETS-SIGNED-URLS-023 | Batch size is limited to 100 files; exceeding returns 400 Bad Request                                                                                                                                                                                                                          | ✅     |
| APP-BUCKETS-SIGNED-URLS-053 | A batch download entry is judged by the bucket's `sign` permission exactly as the single form is: a signed-in caller without it gets 404 and no URL, the same answer whether the named file exists or not, and an anonymous caller gets 401                                                    | ✅     |
| APP-BUCKETS-SIGNED-URLS-054 | A batch upload entry is judged by the bucket's `signUpload` permission (404 without it, nothing written) and carries its own `contentType` and `maxSize`, so a permitted caller's upload succeeds within them and is refused outside them (413 over the ceiling, 400 for another content type) | ✅     |
| APP-BUCKETS-SIGNED-URLS-055 | A download URL from the batch form cannot be re-read as an upload URL for another file, even when the downloaded file's key contains a pipe character: the forged upload is refused 403 and the other file is left untouched                                                                   | ✅     |
| APP-BUCKETS-SIGNED-URLS-056 | A batch entry that names no path, or a path that is not text, is refused like the single form (400, `Missing path`), and no URL is signed for it                                                                                                                                               | ✅     |

### Implementation References

---

## US-BUCKETS-SIGNED-URLS-005: Signed URL API Endpoint

**As a** developer,
**I want to** use a dedicated API endpoint for signed URL operations,
**so that** signed URL management is centralized and discoverable.

### API Endpoints Summary

| Method | Endpoint                                           | Description                                       |
| ------ | -------------------------------------------------- | ------------------------------------------------- |
| `POST` | `/api/buckets/{bucket}/sign`                       | Generate a single signed URL (download or upload) |
| `POST` | `/api/buckets/{bucket}/sign/batch`                 | Generate multiple signed URLs                     |
| `GET`  | `/api/buckets/{bucket}/files/{path}?token={token}` | Access file via signed download URL               |
| `PUT`  | `/api/buckets/{bucket}/files/{path}?token={token}` | Upload file via signed upload URL                 |

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                     | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-SIGNED-URLS-024 | `POST /api/buckets/{bucket}/sign` requires authentication                                                                                                                                                                                     | ✅     |
| APP-BUCKETS-SIGNED-URLS-025 | `POST /api/buckets/{bucket}/sign/batch` requires authentication                                                                                                                                                                               | ✅     |
| APP-BUCKETS-SIGNED-URLS-026 | `GET /api/buckets/{bucket}/files/{path}?token=...` does not require authentication (token is auth)                                                                                                                                            | ✅     |
| APP-BUCKETS-SIGNED-URLS-027 | `PUT /api/buckets/{bucket}/files/{path}?token=...` does not require authentication (token is auth)                                                                                                                                            | ✅     |
| APP-BUCKETS-SIGNED-URLS-028 | All sign endpoints return 401 when called without valid session                                                                                                                                                                               | ✅     |
| APP-BUCKETS-SIGNED-URLS-029 | API responses include `Content-Disposition` header for downloads (attachment for non-image files)                                                                                                                                             | ✅     |
| APP-BUCKETS-SIGNED-URLS-062 | With `BASE_URL` declared, a signed upload or download URL starts with that origin, and the same path and token sent to the server directly still upload                                                                                       | ✅     |
| APP-BUCKETS-SIGNED-URLS-063 | Behind a declared proxy that forwards `https` and a public host, a signed URL is an `https` URL on that host                                                                                                                                  | ✅     |
| APP-BUCKETS-SIGNED-URLS-064 | With no declared proxy, forged forwarding headers never change a signed URL: it stays on the plain-http address the caller reached                                                                                                            | ✅     |
| APP-BUCKETS-SIGNED-URLS-067 | A link asked for with a name the route does not know, alone, in an entry of a batch or beside `files`, is refused with `400` naming it and no link is made, while `expiresIn`, `maxSize` and `contentType` bound the links they are given for | ✅     |

### What a request may hold

`/sign` takes `path`, `operation`, `expiresIn`, `maxSize` and `contentType`. `/sign/batch` takes `files`, whose entries take the same five. `expiresIn` belongs to each entry: beside `files` it bounds nothing, so it is refused there. Any other name answers `400` naming it, and a batch holding one signs nothing. A caller who may not sign in that bucket is told so first, whatever the body holds.

### Implementation References

---

## US-BUCKETS-SIGNED-URLS-006: Table Attachment Field Integration

**As a** developer,
**I want to** automatically include signed URLs in table record API responses for attachment fields,
**so that** private file attachments are accessible in record data without manual URL signing.

### Behavior

When a table has an attachment column and its bucket is private, the record API response automatically includes a signed download URL with a default 1-hour expiry.

```json
{
  "id": 1,
  "name": "Q1 Report",
  "createdAt": "2026-04-05T10:00:00Z",
  "attachment": {
    "key": "6f1c…-q1-report.pdf",
    "filename": "q1-report.pdf",
    "size": 245760,
    "mimeType": "application/pdf",
    "signedUrl": "https://app.example.com/api/buckets/documents/signed?path=…&token=…",
    "signedUrlExpiresAt": "2026-04-05T11:00:00Z"
  }
}
```

#### Which columns are enriched

All three attachment column types are enriched — the two documented types and the `attachment` JSONB test alias:

| Column type            | Stored shape                 | Enriched shape                       |
| ---------------------- | ---------------------------- | ------------------------------------ |
| `single-attachment`    | bare storage-key string      | object — the key plus the URL fields |
| `multiple-attachments` | array of storage-key strings | array of those objects               |
| `attachment` (alias)   | `{ key, name, mimeType, … }` | same object, plus the URL fields     |

Enriching `single-attachment` and `multiple-attachments` **widens the response shape** (string → object, `string[]` → `object[]`). The object shape is the contract; a bare string is the un-enriched fallback. See DEC-071.

Two shape rules bound that widening, and both are load-bearing:

- **Only a bare string is promoted.** A value that is already an object must be spread-merged, never replaced. A `single-attachment` column with `storeMetadata: true` stores `{ filename, mimeType, size, url }` — with **no** `key` — and `APP-TABLES-ATTACHMENT-UPLOAD-008` asserts all four survive the read path. Replacing such a value with `{ key, signedUrl, … }` would drop them.
- **An object with no string `key` is left untouched.** There is nothing to sign without a key.

#### Which bucket the URL names

The bucket segment comes from the `bucket` declared on the **column** (`single-attachment` / `multiple-attachments` both accept it). When the column declares none, the read path falls back to the built-in `system` bucket.

A form keeps the file of a table field by the same rule: the bucket the column names, else `system` (`APP-BUCKETS-SIGNED-URLS-069`). Adopting the first entry of `app.buckets[]` would file every unbound attachment in a bucket made for something else, and `APP-BUCKETS-SIGNED-URLS-049` guards against it. Only a form question bound to no column goes to the first declared bucket, since no column says where it belongs. A file an earlier version filed in that bucket keeps the link it was stored with and is given no signed one (`APP-BUCKETS-SIGNED-URLS-068`).

#### Signed versus direct

A direct `url` (no token, no expiry) is emitted when **either** the operator-level `STORAGE_DEFAULT_ACCESS=public` toggle is set, **or** the column's declared bucket is `public: true`. Otherwise a `signedUrl` + `signedUrlExpiresAt` pair is emitted. The operator toggle is global and keeps winning (see `US-BUCKETS-SIGNED-URLS-002`); the bucket flag adds a per-bucket case that matches `BucketSchema`'s own contract — "public buckets serve files without signed URLs" (`APP-BUCKETS-BUCKET-004`).

#### The URL is bound to the column's bucket

The record read path mints a signed URL automatically, for a reader who may download the file
(`src/presentation/api/pages/file-url-signer.ts`); any other reader gets no address. The token _is_
the authorization of `GET /api/buckets/{bucket}/signed` (`APP-BUCKETS-SIGNED-URLS-026`), and it is
bound to the bucket the column declares. Every acceptance criterion below is asserted against the
URL **string**, never against a response status.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                 | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-SIGNED-URLS-030 | `single-attachment` columns in record responses include `signedUrl` for private buckets                                                                                                                   | ✅     |
| APP-BUCKETS-SIGNED-URLS-031 | `signedUrlExpiresAt` reflects the expiry timestamp of the auto-generated URL                                                                                                                              | ✅     |
| APP-BUCKETS-SIGNED-URLS-032 | `STORAGE_DEFAULT_ACCESS=public` yields a direct URL with no token and no `signedUrl`                                                                                                                      | ✅     |
| APP-BUCKETS-SIGNED-URLS-033 | Auto-generated signed URLs default to 1-hour expiry                                                                                                                                                       | ✅     |
| APP-BUCKETS-SIGNED-URLS-034 | Transform parameters appended to a signed URL survive signature validation                                                                                                                                | ✅     |
| APP-BUCKETS-SIGNED-URLS-047 | The emitted URL names the bucket declared on the column, never the built-in `system`                                                                                                                      | ✅     |
| APP-BUCKETS-SIGNED-URLS-048 | Every element of a `multiple-attachments` array value is enriched and bound to the declared bucket                                                                                                        | ✅     |
| APP-BUCKETS-SIGNED-URLS-049 | A column declaring no `bucket` falls back to `system`, not to the first entry of `app.buckets[]`                                                                                                          | ✅     |
| APP-BUCKETS-SIGNED-URLS-050 | A column bound to a `public: true` bucket yields a direct `url`, never a signed capability                                                                                                                | ✅     |
| APP-BUCKETS-SIGNED-URLS-051 | Inline-uploaded `attachment` JSONB values keep their metadata and enrich against `system`                                                                                                                 | ✅     |
| APP-BUCKETS-SIGNED-URLS-052 | `format=display` renders a human-readable file name for an enriched attachment, never `[object Object]`                                                                                                   | ✅     |
| APP-BUCKETS-SIGNED-URLS-065 | Behind a declared proxy that forwards `https`, the `signedUrl` of an attachment is on the forwarded https address in the responses that create, read, list and update the record                          | ✅     |
| APP-BUCKETS-SIGNED-URLS-066 | A file stored as a link with no key, as a form stored it before, is signed on read from the key its link names when the link names the column's own bucket, and never signed when it names another bucket | ✅     |
| APP-BUCKETS-SIGNED-URLS-068 | A file stored with its key and a link to another bucket than its column's keeps that link, which opens it, and is given no signed link                                                                    | ✅     |
| APP-BUCKETS-SIGNED-URLS-069 | A file sent through a form for a table field that names no bucket opens from the link of its record, in an app that declares a bucket for something else, and that bucket's rules are not applied to it   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/media/single-attachment-field.ts`, `multiple-attachments-field.ts` (`bucket`); `src/domain/models/app/buckets/bucket.ts` (`public`)
- **Read path**: `src/application/use-cases/tables/attachment-url-enricher.ts`
- **E2E Spec**: `specs/buckets/signed-urls/table-attachment-field-integration.spec.ts`
- **Decision**: DEC-071 (shape widening, bucket resolution, signed-vs-public precedence)
- **Cross-Feature**: Depends on `US-TABLES-FIELD-TYPES-*` for attachment field type; `US-RECORDS-CRUD-*` for record API. The same column-`bucket` binding is asserted on the two other surfaces that carry it — the CRUD-form upload target (`US-PAGES-DATA-COMPONENTS-DATA-FORM-007`, `APP-PAGES-FORM-063` / `-064`) and the read-only `record-field` link (`US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-006`, `APP-PAGES-RECORD-DETAIL-024`) — and is already honoured on the form file-upload path by `resolveFormBucket` (`US-FORMS-FILE-UPLOADS`).

---

## US-BUCKETS-SIGNED-URLS-007: Bucket-Based Signed URL Access

**As a** developer,
**I want to** control which roles can generate signed URLs on a per-bucket basis,
**so that** file access is governed by bucket-level permissions using the shared `PermissionValueSchema` format.

### Configuration

```yaml
buckets:
  - name: documents
    permissions:
      sign: authenticated
      signUpload: ['admin', 'editor']
      upload: ['admin', 'editor']
      download: authenticated
      delete: ['admin']

  - name: public-assets
    public: true
    permissions:
      sign: all
      signUpload: ['admin']
      upload: ['admin']
      download: all
      delete: ['admin']
```

Permission values use `PermissionValueSchema` (DEC-018):

- `'all'` — Everyone (including unauthenticated)
- `'authenticated'` — Any logged-in user
- `['admin', 'editor']` — Specific role names

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                             | Status |
| --------------------------- | ----------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-SIGNED-URLS-041 | Users matching a bucket's `permissions.sign` can generate download signed URLs for that bucket        | ✅     |
| APP-BUCKETS-SIGNED-URLS-042 | Users matching a bucket's `permissions.signUpload` can generate upload signed URLs for that bucket    | ✅     |
| APP-BUCKETS-SIGNED-URLS-043 | Users NOT matching a bucket's `permissions.sign` receive 404 when requesting download signed URLs     | ✅     |
| APP-BUCKETS-SIGNED-URLS-044 | Users NOT matching a bucket's `permissions.signUpload` receive 404 when requesting upload signed URLs | ✅     |
| APP-BUCKETS-SIGNED-URLS-045 | When bucket has no `permissions` defined, only admin role can generate signed URLs (default)          | ✅     |
| APP-BUCKETS-SIGNED-URLS-046 | Public buckets (`public: true`) allow `sign: all` without authentication                              | ✅     |

### Implementation References

- **Cross-Feature**: Depends on `US-AUTH-*` for authentication and role definitions
- **Schema**: `src/domain/models/app/buckets/permissions.ts` (BucketPermissionsSchema)
- **Shared**: `src/domain/models/app/auth/permissions.ts` (PermissionValueSchema)
- **Decision**: DEC-015 (buckets as app schema), DEC-018 (decentralized permissions)

---

## US-BUCKETS-SIGNED-URLS-008: Role-Based Signed URL Access

**As a** developer,
**I want to** control signed URL generation via role-level storage permissions,
**so that** individual user roles can be granted or denied the ability to generate download and upload signed URLs independently of bucket-level configuration.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: member
    - name: viewer

buckets:
  - name: documents
    permissions:
      # members may mint download URLs; only admins may mint upload URLs.
      # A role absent from a list gets 404 (S1 anti-enumeration), not 403.
      sign: [admin, member]
      signUpload: [admin]
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                     | Status |
| --------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-SIGNED-URLS-035 | Users with `storage.sign: true` can generate download signed URLs                             | ✅     |
| APP-BUCKETS-SIGNED-URLS-036 | Users with `storage.signUpload: true` can generate upload signed URLs                         | ✅     |
| APP-BUCKETS-SIGNED-URLS-037 | Users with `storage.sign: false` get 404 for download sign requests (S1 anti-enumeration)     | ✅     |
| APP-BUCKETS-SIGNED-URLS-038 | Users with `storage.signUpload: false` get 404 for upload sign requests (S1 anti-enumeration) | ✅     |
| APP-BUCKETS-SIGNED-URLS-039 | Admin role has full signed URL permissions by default                                         | ✅     |
| APP-BUCKETS-SIGNED-URLS-040 | No storage permissions defined defaults to admin-only signed URL access                       | ✅     |

### Implementation References

- **Cross-Feature**: Depends on `US-AUTH-*` for authentication and role definitions
- **Schema**: `src/domain/models/app/buckets/permissions.ts` (BucketPermissionsSchema)
- **E2E Spec**: `specs/buckets/signed-urls/role-based-signed-url-access.spec.ts`

---

## US-BUCKETS-SIGNED-URLS-SVG-XSS: SVG XSS Neutralization

**As a** developer,
**I want to** have signed downloads of active content (SVG and other non-raster
active types) served as a forced `attachment` with a blocking
`Content-Security-Policy: default-src 'none'`,
**so that** an attacker who uploads a scripted SVG cannot turn its signed URL
into a stored-XSS payload that executes in a victim's browser in the app's origin.

### Overview

SVG is an _active_ image format — a browser rendering `image/svg+xml` **inline**
will execute any embedded `<script>` in the file's origin. The signed-download
path must neutralize this exactly as the main download path
(`buckets.ts` `buildTransformResponse`) does:

- **SVG / active types → `attachment`** (forced download), never `inline`.
- **Blocking CSP** `default-src 'none'` is emitted on every signed download so
  no embedded script, network request, or style can execute even if rendered.
- **Raster images** (png/jpeg/gif/webp) may still render `inline` — they carry
  no active content and are safe to display.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                 | Status |
| ------------------------------- | ------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-SIGNED-URLS-SVG-001 | A signed SVG download is forced to `attachment` (never `inline`)          | ✅     |
| APP-BUCKETS-SIGNED-URLS-SVG-002 | A signed SVG download carries a blocking `Content-Security-Policy`        | ✅     |
| APP-BUCKETS-SIGNED-URLS-SVG-003 | A signed raster image (PNG) may still render `inline` (no active content) | ✅     |

### Implementation References

- **Implementation**: `src/presentation/api/buckets/signed-urls.ts` (`streamSignedDownload`, `buildSignedContentDisposition`)
- **Mirror of**: `src/presentation/api/buckets/routes.ts` (`buildTransformResponse` — main download path)
- **E2E Spec**: `specs/buckets/signed-urls/svg-xss-neutralization.spec.ts`
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (HTML/active-content rendering)

---

## Cross-Feature Dependencies

| Dependency                    | Feature           | Reason                                                                  |
| ----------------------------- | ----------------- | ----------------------------------------------------------------------- |
| `US-BUCKETS-CONFIGURATION`    | Storage backends  | Signed URLs work with S3 (native presigning), local, and bytea backends |
| `US-BUCKETS-IMAGE-TRANSFORMS` | Image transforms  | Signed URLs can include transform parameters                            |
| `US-AUTH-*`                   | Authentication    | Sign endpoints require auth; RBAC controls who can sign                 |
| `US-TABLES-FIELD-TYPES-*`     | Attachment fields | Auto-signing in record API responses                                    |
| `US-RECORDS-CRUD-*`           | Records API       | Attachment data included in record responses                            |

## Inspiration

- [AWS S3 Presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) - Industry standard for time-limited file access; upload and download support; 7-day max expiry
- [Supabase Storage Signed URLs](https://supabase.com/docs/reference/javascript/storage-from-createsignedurl) - Simple SDK API; RLS-gated signing; upload signed URLs with 2-hour default
- [Cloudflare R2 Presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) - S3-compatible API; zero egress fees; Workers integration for custom signing logic
