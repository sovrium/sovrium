# Core File Operations

> **Feature Area**: Buckets - Core Operations
> **Schema**: Environment variables for infrastructure (DEC-007), app schema `buckets[]` for organization (DEC-015)
> **API Routes**: `POST /api/buckets/:bucketName/files` (answer: `bucketUploadResponseSchema` in `src/domain/models/api/buckets/files.ts`), `GET /api/buckets/:bucketName/files/:key`, `DELETE /api/buckets/:bucketName/files/:key`

## Overview

Core file upload, download, and delete API endpoints, security hardening (path traversal prevention, filename sanitization, security headers), per-bucket upload/download/delete permission enforcement, file lifecycle management with Sovrium's soft-delete pattern, large/streaming uploads, and per-application storage quota enforcement.

**Dependencies**: Requires a configured storage backend (S3, local, or bytea). See [storage-configuration.md](./configuration.md).

---

## US-BUCKETS-CORE-OPERATIONS-001: File Operations and Security

**As a** developer,
**I want to** upload, download, and delete files via a REST API with built-in security hardening,
**so that** file attachments can be stored and retrieved through Sovrium's storage backend without exposing it to path traversal, XSS, or guessable-URL attacks.

> **Who may call these endpoints** is
> [US-BUCKETS-CORE-OPERATIONS-003](#us-buckets-core-operations-003-bucket-permission-enforcement)
> below. The two were one story until its acceptance criteria passed the 30-AC cap;
> this half now covers only what the endpoints do and how they are hardened.

### API Endpoints

| Method   | Endpoint                            | Description                                 |
| -------- | ----------------------------------- | ------------------------------------------- |
| `POST`   | `/api/buckets/{bucket}/files`       | Upload file to bucket (multipart form data) |
| `GET`    | `/api/buckets/{bucket}/files/{key}` | Download file by key from bucket            |
| `DELETE` | `/api/buckets/{bucket}/files/{key}` | Delete file by key from bucket              |

The `{bucket}` path parameter references a bucket name defined in the app schema `buckets[]` array (DEC-015).

### Security Measures

- **Path traversal**: `../` sequences in filenames are sanitized or rejected
- **Null bytes**: Filenames with null bytes are rejected
- **Special characters**: Filenames are safely encoded for storage
- **Randomized keys**: File keys are unpredictable (UUID-based)
- **Security headers**: `X-Content-Type-Options: nosniff`, `Content-Security-Policy`
- **XSS prevention**: HTML/SVG files served with safe Content-Type or as attachment

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                          | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-CORE-001         | POST /api/buckets/{bucket}/files with valid file returns 201 and file key                                                                                                          | ✅     |
| APP-BUCKETS-CORE-002         | POST /api/buckets/{bucket}/files requires authentication (unless bucket allows `all`)                                                                                              | ✅     |
| APP-BUCKETS-CORE-003         | GET /api/buckets/{bucket}/files/{key} returns file content with correct Content-Type                                                                                               | ✅     |
| APP-BUCKETS-CORE-004         | POST /api/buckets/{bucket}/files with empty body returns 400                                                                                                                       | ✅     |
| APP-BUCKETS-CORE-005         | POST /api/buckets/{bucket}/files with multipart form data stores file in configured backend                                                                                        | ✅     |
| APP-BUCKETS-CORE-006         | DELETE /api/buckets/{bucket}/files/{key} removes file from storage                                                                                                                 | ✅     |
| APP-BUCKETS-CORE-007         | DELETE /api/buckets/{bucket}/files/{key} returns 404 for non-existent file                                                                                                         | ✅     |
| APP-BUCKETS-CORE-008         | POST /api/buckets/{bucket}/files generates unique key to prevent overwrites                                                                                                        | ✅     |
| APP-BUCKETS-CORE-009         | GET /api/buckets/{bucket}/files/{key} returns 404 for non-existent file                                                                                                            | ✅     |
| APP-BUCKETS-CORE-010         | POST /api/buckets/{bucket}/files rejects files exceeding bucket or global max size                                                                                                 | ✅     |
| APP-BUCKETS-SECURITY-001     | Upload with `../` in filename is sanitized or rejected (path traversal prevention)                                                                                                 | ✅     |
| APP-BUCKETS-SECURITY-002     | Upload with null bytes in filename is rejected                                                                                                                                     | ✅     |
| APP-BUCKETS-SECURITY-003     | Upload with special characters in filename stores safely                                                                                                                           | ✅     |
| APP-BUCKETS-SECURITY-004     | Filenames with unicode characters are handled correctly                                                                                                                            | ✅     |
| APP-BUCKETS-SECURITY-005     | Files stored with randomized keys prevent guessable URLs                                                                                                                           | ✅     |
| APP-BUCKETS-SECURITY-006     | Served files include Content-Security-Policy header                                                                                                                                | ✅     |
| APP-BUCKETS-SECURITY-007     | Served files have X-Content-Type-Options: nosniff header                                                                                                                           | ✅     |
| APP-BUCKETS-SECURITY-008     | HTML/SVG files served with safe Content-Type to prevent XSS                                                                                                                        | ✅     |
| APP-BUCKETS-SECURITY-009     | A bucket taking PDFs judges an upload by its content: an archive renamed .pdf is refused naming the file, and a real PDF is stored and served as a PDF, as a download              | ✅     |
| APP-BUCKETS-SECURITY-010     | A file whose type cannot be checked by its content keeps the type it claims: a drawing named plan.dwg is stored in a bucket that takes drawings, served as a download with nosniff | ⏳     |
| APP-BUCKETS-SECURITY-011     | A file of a format built on another one is admitted by its own name: a Keynote deck, a ZIP inside, is stored as a Keynote deck in a bucket that takes Keynote                      | ⏳     |
| APP-BUCKETS-SECURITY-012     | XML content is judged XML, not HTML: a GPX track is stored as GPX in a bucket that takes GPX                                                                                       | ⏳     |
| APP-BUCKETS-CORE-011         | A download asked for a byte range answers 206 with exactly those bytes, their Content-Range and Accept-Ranges, and a whole download says ranges are accepted                       | ✅     |
| APP-BUCKETS-CORE-012         | A byte range that starts past the end of the file answers 416 with Content-Range bytes */N and no file bytes                                                                       | ✅     |
| APP-BUCKETS-CORE-013         | A signed URL answers a byte range with 206 the same way on S3 storage and on local storage                                                                                         | ✅     |
| APP-BUCKETS-CORE-014         | A video component playing a bucket attachment can jump to any moment: its seekable range covers the whole recording                                                                | ✅     |
| APP-BUCKETS-FILES-REGRESSION | File upload/download API and security hardening end-to-end                                                                                                                         | ✅     |

> **A replacing write on the database provider is one transaction (unit level).** When a file is written over on the database storage provider, its catalog row (name, type, size) and its bytes are written in one transaction, as a create-only write is, so a failed write leaves the file as it was. Held by a unit test of the provider against a real catalog: a payload write that fails leaves the previous row and bytes unchanged, and a fresh key leaves no row. The bytea E2E specs (`APP-AUTOMATION-ACTION-FILE-SIGNURL-010`, `APP-AUTOMATION-ACTION-FILE-LIST-005`, `-006`) are its smoke test. (DEC-654 Amendment C.)

### Ranged downloads

Both download roads (`GET /api/buckets/{bucket}/files/{key}` and a signed URL) answer an HTTP `Range` request, on every storage provider, so a `video` or `audio` component can seek and an interrupted download can resume. One range per request: `bytes=a-b`, the open-ended `bytes=a-` and the suffix `bytes=-n`. A satisfiable range answers `206` with `Content-Range: bytes a-b/N` and exactly those bytes; one that starts at or past the end answers `416` with `Content-Range: bytes */N`; a header that is not a single valid byte range is ignored and the whole file is served (`200`), as HTTP allows. Every download, ranged or not, carries `Accept-Ranges: bytes`. A ranged read is a download like any other: the bucket's rules, the signed URL's expiry and the response's security headers apply unchanged, and a caller the bucket refuses learns nothing of the file's size. On S3 and local storage only the asked bytes are read from the store; on database storage the store may read the whole file and send the slice. An image transform (`?w=`, `?format=`, a preset) is answered whole, without ranges. Origin: GitHub #938.

### Implementation References

- E2E spec: `specs/buckets/core-operations/file-operations-and-security.spec.ts`
- Storage adapters: `src/infrastructure/storage/` (S3, local, bytea)
- Storage port: `src/application/ports/services/storage-service.ts`
- Route handlers: `src/presentation/api/buckets/routes.ts` (`createHandleGetBucketFile`, `createHandlePostBucketFile`, `createHandleDeleteBucketFile`)
- Test fixture: `specs/fixtures/storage.ts` (StorageTestHelper with MinIO)
- OWASP File Upload Cheat Sheet: filename sanitization, MIME type validation
- Security headers: applied in Hono middleware for storage routes

---

## US-BUCKETS-CORE-OPERATIONS-002: File Lifecycle, Streaming and Quota

**As a** developer,
**I want to** ensure attachments follow Sovrium's soft-delete lifecycle, support large/streaming uploads, and respect per-application storage quotas,
**so that** files are preserved or cleaned up correctly across record lifecycles, large uploads do not exhaust memory, and storage costs stay predictable in multi-tenant environments.

### Lifecycle Rules

| Action                      | File Behavior                                 |
| --------------------------- | --------------------------------------------- |
| Soft-delete record          | File preserved in storage                     |
| Restore record              | File access restored                          |
| Hard-delete (purge)         | File removed from storage                     |
| Replace attachment          | Old file removed, on the two conditions below |
| Clear attachment (set null) | File removed, on the two conditions below     |
| Shared reference            | File preserved if other records reference it  |

### What a change of field removes

Clearing a field that holds one file, or giving it another, always changes the
field. The file it held is then removed only when **both** answers are yes
(DEC-2097):

1. **May the person making the change delete that file?** It is the question the
   files API asks for a direct delete: the bucket's `delete`, its
   `fileRules.delete` condition, and, where `delete` is not declared, the file's
   uploader or an administrator.
2. **Has the last mention gone?** No record names it any more: not another
   record, not another field of the same one, not a list, not a field keeping
   the file's details, not a record in the trash.

When an answer is no, or cannot be read, the field changes and the file stays.
The answer to the change is the same either way.

The person asked about is the one who acts, whichever road the change takes and
whatever authority the write itself runs under:

| Road                                                     | Whose right is asked                     |
| -------------------------------------------------------- | ---------------------------------------- |
| Records API, spreadsheet                                 | The signed-in person                     |
| An AI client, a chat agent                               | The person it acts for                   |
| A form's edit link                                       | Whoever sends the edit, signed in or not |
| An automation step a person started, or that runs as one | That person                              |
| An automation step in a run nobody started               | The app's configuration: question 2 only |

Restoring an earlier version of a record never touches a file field, so it
neither removes a file nor names one again.

A file that came by email and that a record names stays when its message is
deleted for its age, and is then that record's file. An erasure asked for, by
address or with an account, removes it whatever names it.

A form's edit is written with the form's own authority. That authority decides
what the form may write, never what it may remove.

A value that names the file the field already holds is not a change, whether it
is written as the key, as the file's address, or as the object a read returns.

### What a purge removes

A purge removes each file the record names when it is purged: in a field that
holds one file, in a signature, and in a field that holds a list, file by file
(DEC-2249). Only the second question is asked: a file another record still names
stays, a record in the trash included. What the bucket declares about deleting a
file plays no part, a purge being an administrator's act. A file an update took
out of a list before is not the record's any more, and stays.

### Files of a write that does not last

An update that is refused keeps none of the files it carried, like a create
(DEC-2091, point 8). Undoing an automation's run removes the files its record
steps carried in the values they wrote, once nothing names them. A file a `file`
or `document` step wrote, or one the run only named, stays.

### Configuration

| Variable                   | Required | Description                                                               | Default                         |
| -------------------------- | -------- | ------------------------------------------------------------------------- | ------------------------------- |
| `STORAGE_MAX_FILE_SIZE`    | No       | Maximum single file size in bytes                                         | `104857600` (100MB)             |
| `STORAGE_MAX_TOTAL_SIZE`   | No       | Maximum total storage per application in bytes                            | Unlimited                       |
| `BUCKET_UPLOAD_TIMEOUT_MS` | No       | Longest an upload may take to arrive in full, in milliseconds             | `600000` (10 min)               |
| `UPLOAD_SPOOL_MAX_BYTES`   | No       | Most bytes uploads still arriving may hold on the server's disk at once   | `536870912` (512 MiB)           |
| `UPLOAD_SPOOL_DIR`         | No       | The directory uploads wait in while they arrive; checked private at start | a private directory in `TMPDIR` |

### Upload deadlines

An upload's duration follows the uploader's link, not the server: a 40 MB archive on a 1 MB/s uplink takes 40 seconds, and nothing about it is wrong. So the two upload routes, the multipart `POST /api/buckets/:bucket/files` and the signed `PUT /api/buckets/:bucket/signed`, do not run under `API_TIMEOUT_MS` the way every other API route does. They run under two limits of their own:

| Limit   | What it cuts                                    | Set by                                         | Answer |
| ------- | ----------------------------------------------- | ---------------------------------------------- | ------ |
| Stall   | An upload that has sent no byte for that long   | `API_TIMEOUT_MS` (30 s by default)             | `504`  |
| Ceiling | An upload still arriving after that long in all | `BUCKET_UPLOAD_TIMEOUT_MS` (10 min by default) | `504`  |

Every other `/api/*` route keeps the `API_TIMEOUT_MS` deadline it had (`-008`): a body still arriving there at that deadline is answered `503`, as on every route, because the server stopped waiting for the caller; a handler still working on a body that has arrived is answered `504`. A cut is logged as the `504` it was, once, and never a second time as an internal error of the same request (`-009`): an `AbortError` line with a report prompt tells the operator to file a crash that did not happen. An upload that is cut stores nothing.

While the file arrives, these two limits are the only ones: the server's idle guard (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`, which answers `503` when the server has gone quiet) does not cut an upload whose bytes are still coming, however long it takes (`-015`), nor one that went quiet for less than the stall limit, which answers it `504` itself (`-016`). The connection's own hard limit on these two routes is set behind the stall limit, so it never closes an upload first. Once the whole body has arrived, the idle guard applies as on any route: a store that answers later than the guard is answered `503`.

**A trickle is not an upload.** Bytes arriving below 1 KiB per second of the stall window (30 KiB per 30 s at the default) do not count as arriving: the stall limit cuts such an upload `504` (`-019`). A 100 MB file on a 1 Mbit/s uplink is far above that, and is bounded only by the ceiling. Everything the server can refuse from the request line, the headers and the session (an unknown bucket, a caller without upload permission, a signed URL that is invalid, expired or for another path, a declared `Content-Length` over a cap or the quota) is refused before the body is read, and the connection is not held open by whatever the caller keeps sending (`-018`).

**A cut never stores.** Once an upload has been answered with a cut (`504` from either limit, or `503` from the idle guard after the body arrived), the route does not start writing the file: nothing appears at its path. A cut that lands while the file is already being written to storage cannot take the write back, so its outcome is unknown: the caller was told the upload failed, and the file may or may not have been kept. A client that retries reads the path first, or uploads again over it. This is pinned at unit level (a deadline aborted before the store call means no store call), since the window between the last byte and the write is too short for an E2E spec to land a cut in.

### Streaming uploads

An upload is written to storage as its bytes arrive, with memory bounded whatever the file's size, on both upload routes, for the `local` and `s3` providers. The `bytea` provider keeps a file as one database value, so it holds that file in memory once while writing it, never more than once; an app that stores large files names `s3` or `local`. Two consequences are observable from outside, and both are pinned here:

- **Limits are counted as bytes arrive.** The bucket's `maxFileSize`, `STORAGE_MAX_FILE_SIZE`, a signed URL's `maxSize` and the `STORAGE_MAX_TOTAL_SIZE` quota are each judged on the bytes received so far, on both routes: a signed upload counts the quota exactly as the multipart route does. An upload that passes one is refused (`413`, or `507` for the quota) while it is still arriving, without the server waiting for a body it would never keep (`-012`, `-013`, `-017`). A body sent without `Content-Length` is counted the same way.
- **Nothing partial is ever visible.** An upload that is refused, cut or abandoned by its client leaves no object at its path, whole or partial, and does not hold the path: the same upload sent whole right after is stored (`-014`). The bytes stored are the bytes sent (`-011`).

Uploads still pass through the server: a signed upload URL stays the app's own route, never a storage provider's presigned URL, so the bucket's rules (its types, judged by the file's content, and its conditions on each file) apply to every byte stored.

### Uploads in flight

Uploads still arriving wait on the server's disk, so they are bounded together, not only one by one (DEC-1642 A1):

- **The quota counts what is arriving.** Each upload reserves the bytes it has spooled. An upload is refused `507` while it arrives once the stored bytes, the other uploads' reservations and its own bytes would pass `STORAGE_MAX_TOTAL_SIZE`. A reservation is released on every outcome: stored, refused, cut, abandoned, or stopped because the request was already answered (`QUOTA-008`).
- **A cap on the bytes in flight.** `UPLOAD_SPOOL_MAX_BYTES` (512 MiB by default) bounds the bytes all uploads in progress hold at once. Past it a new upload is refused `503` with `Retry-After`; an upload alone is never refused by it, since a single file is bounded by the size caps (`LARGE-020`).
- **Where they wait.** `UPLOAD_SPOOL_DIR` moves the spool out of `TMPDIR`. It is created private when absent and checked at start: a directory another user could reach refuses the start, naming the path (`LARGE-021`). A spool on `tmpfs` holds uploads in memory.
- **One address, eight uploads.** A client address holds at most 8 uploads in progress; a ninth is refused `429` with `Retry-After` before its body is read, and other addresses are unaffected (`LARGE-022`). Every road that spools counts, a hosted form with files included (APP-FORMS-649).

Refusals come in this order: the size caps (`413`), the quota (`507`), the per-address bound (`429`), the in-flight cap (`503`). The release of a reservation on every outcome, the stop by a request already answered included, is pinned at unit level.

### API Endpoints

| Method | Endpoint                      | Auth           | Description                                  |
| ------ | ----------------------------- | -------------- | -------------------------------------------- |
| `GET`  | `/api/admin/buckets/overview` | Admin/Operator | Returns current storage usage under `totals` |

#### Reading the storage usage

`GET /api/admin/buckets/overview` answers the usage under `totals`: `totals.totalBytes`
and `totals.files`. There is no `/api/admin/buckets/quota` address: it answers `404`.

Both numbers are a **live** reading of the active `StorageService` (`getTotalBytes()` +
`list('')`), not a rollup of audit events, so deleting files lowers them: an
event-derived total could only ever grow.

The response additionally carries `totals.buckets`, `totals.by_provider` and a
`?period`-selected `series` block. Those belong to `US-ADMIN-BUCKETS-OVERVIEW` and are
asserted in `specs/admin/buckets/overview.spec.ts`; this story pins only the two usage
figures.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                              | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-BUCKETS-LIFECYCLE-001              | Soft-deleting a record preserves the attached file in storage                                                                                                                                                                                          | ✅     |
| APP-BUCKETS-LIFECYCLE-002              | Restoring a soft-deleted record restores access to the attached file                                                                                                                                                                                   | ✅     |
| APP-BUCKETS-LIFECYCLE-003              | Hard-deleting a record (purge) removes the file from storage                                                                                                                                                                                           | ✅     |
| APP-BUCKETS-LIFECYCLE-004              | Replacing an attachment deletes the old file from storage                                                                                                                                                                                              | ✅     |
| APP-BUCKETS-LIFECYCLE-005              | Clearing an attachment field (set to null) deletes the file                                                                                                                                                                                            | ✅     |
| APP-BUCKETS-LIFECYCLE-006              | Multiple records referencing same file prevent premature deletion                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-LIFECYCLE-007              | Replacing an attachment on a table watched by an update automation deletes the old file                                                                                                                                                                | ✅     |
| APP-BUCKETS-LIFECYCLE-008              | Clearing or replacing a file the person may not delete changes the field and keeps the file, whichever rule of the bucket says so; one she may delete, or an administrator clears, is removed                                                          | ✅     |
| APP-BUCKETS-LIFECYCLE-009              | An AI client clearing a file removes it only when the person it acts for may delete it                                                                                                                                                                 | ✅     |
| APP-BUCKETS-LIFECYCLE-010              | An edit through a form edit link removes only the files the person sending it may delete, signed in or not                                                                                                                                             | ✅     |
| APP-BUCKETS-LIFECYCLE-011              | A cleared file stays while another field, a list, a field keeping file details or a trashed record names it, and goes with the last name                                                                                                               | ✅     |
| APP-BUCKETS-LIFECYCLE-012              | Sending a field the file it already holds, written as an address, as an object or as a read returned it, keeps the file                                                                                                                                | ✅     |
| APP-BUCKETS-LIFECYCLE-013              | A field keeping the file's details removes the file it held as any attachment field does                                                                                                                                                               | ✅     |
| APP-BUCKETS-LIFECYCLE-014              | When one person files a document while another clears it, no record is left naming a file that is gone                                                                                                                                                 | ✅     |
| APP-BUCKETS-LIFECYCLE-015              | A step attaching its output over a file, in a run a person started, keeps the file she may not delete                                                                                                                                                  | ✅     |
| APP-BUCKETS-LIFECYCLE-016              | An update that is refused keeps no file it carried, through the records API and for an AI client                                                                                                                                                       | ✅     |
| APP-BUCKETS-LIFECYCLE-017              | Undoing a run removes the files its record steps carried in the values they wrote                                                                                                                                                                      | ✅     |
| APP-BUCKETS-LIFECYCLE-018              | Purging a record removes every file of its lists as it removes the file of a single field, and keeps each one another record still names                                                                                                               | ✅     |
| APP-BUCKETS-LIFECYCLE-019              | A file of a list goes with its purged record whatever its bucket declares: a visitor of a public bucket and the person a download condition admits are answered 404, and the list of the bucket leaves it out                                          | ✅     |
| APP-BUCKETS-LARGE-001                  | Upload of file >10MB completes successfully with streaming                                                                                                                                                                                             | ✅     |
| APP-BUCKETS-LARGE-002                  | Upload of file >50MB completes within reasonable time (no memory spike)                                                                                                                                                                                | ✅     |
| APP-BUCKETS-LARGE-003                  | STORAGE_MAX_FILE_SIZE is configurable via environment variable                                                                                                                                                                                         | ✅     |
| APP-BUCKETS-LARGE-004                  | Upload exceeding STORAGE_MAX_FILE_SIZE returns 413 early (before full upload)                                                                                                                                                                          | ✅     |
| APP-BUCKETS-LARGE-005                  | Concurrent file uploads do not interfere with each other                                                                                                                                                                                               | ✅     |
| APP-BUCKETS-QUOTA-001                  | Uploads exceeding STORAGE_MAX_TOTAL_SIZE are rejected with 507                                                                                                                                                                                         | ✅     |
| APP-BUCKETS-QUOTA-002                  | GET /api/admin/buckets/overview returns current storage usage in bytes                                                                                                                                                                                 | ✅     |
| APP-BUCKETS-QUOTA-003                  | Deleting files reduces the tracked usage                                                                                                                                                                                                               | ✅     |
| APP-BUCKETS-QUOTA-004                  | Quota is enforced per application (multi-tenant safety)                                                                                                                                                                                                | ✅     |
| APP-BUCKETS-QUOTA-005                  | When no quota is configured, uploads are unrestricted                                                                                                                                                                                                  | ✅     |
| APP-BUCKETS-QUOTA-006                  | GET /api/admin/buckets/quota returns 404: the usage is read at `/overview`                                                                                                                                                                             | ✅     |
| APP-BUCKETS-LARGE-006                  | A file of exactly a bucket `maxFileSize` is accepted, and one byte more is refused with 413                                                                                                                                                            | ✅     |
| APP-BUCKETS-LARGE-007                  | A file of exactly `STORAGE_MAX_FILE_SIZE` is accepted, and one byte more is refused with 413                                                                                                                                                           | ✅     |
| APP-BUCKETS-LARGE-008                  | An upload whose bytes keep arriving is not cut at `API_TIMEOUT_MS`, through the multipart route and through a signed upload, while any other API request whose body is still arriving then is answered `503`                                           | ✅     |
| APP-BUCKETS-LARGE-009                  | An upload that stops sending is cut with 504 once `API_TIMEOUT_MS` passes without a byte, nothing is stored, and the cut is logged as a 504, never as an internal error                                                                                | ✅     |
| APP-BUCKETS-LARGE-010                  | An upload still arriving after `BUCKET_UPLOAD_TIMEOUT_MS` is cut with 504 and nothing is stored                                                                                                                                                        | ✅     |
| APP-BUCKETS-LARGE-011                  | A file stored through the multipart route or a signed upload reads back byte for byte                                                                                                                                                                  | ✅     |
| APP-BUCKETS-LARGE-012                  | An upload past the bucket's `maxFileSize`, or past a signed URL's `maxSize`, is refused with 413 while it is still arriving, and nothing is stored                                                                                                     | ✅     |
| APP-BUCKETS-LARGE-013                  | An upload that would take storage past `STORAGE_MAX_TOTAL_SIZE` is refused with 507 while it is still arriving, and nothing is stored                                                                                                                  | ✅     |
| APP-BUCKETS-LARGE-014                  | An upload abandoned in the middle of its body leaves nothing visible, and the path it named can be written right after                                                                                                                                 | ✅     |
| APP-BUCKETS-LARGE-015                  | An upload whose bytes keep arriving for longer than the server's idle guard is stored and answered as a success, through the multipart route and through a signed upload, never `503`                                                                  | ✅     |
| APP-BUCKETS-LARGE-016                  | An upload that goes quiet for longer than the idle guard but less than `API_TIMEOUT_MS` is cut by the stall limit with `504`, never `503` and never a closed connection, and nothing is stored                                                         | ✅     |
| APP-BUCKETS-LARGE-017                  | A signed upload that would take storage past `STORAGE_MAX_TOTAL_SIZE` is refused with `507` while it is still arriving, and nothing is stored                                                                                                          | ✅     |
| APP-BUCKETS-LARGE-018                  | A caller the bucket refuses is refused as soon as its request headers arrive, and a body it keeps trickling does not hold the connection open                                                                                                          | ✅     |
| APP-BUCKETS-LARGE-019                  | An upload trickling in below 1 KiB per second is not an upload: it is cut with `504` at the stall limit, nothing is stored, and the connection is closed                                                                                               | ✅     |
| APP-BUCKETS-QUOTA-007                  | `STORAGE_MAX_TOTAL_SIZE` counts the files of every record, whatever store the record names: files kept in the database still count once the app moves to S3                                                                                            | ✅     |
| APP-BUCKETS-QUOTA-008                  | Uploads arriving at once share the quota: an upload is refused with `507` while it arrives once its bytes and those another upload has already spooled would pass `STORAGE_MAX_TOTAL_SIZE`, and a reservation is released when its upload is abandoned | ✅     |
| APP-BUCKETS-LARGE-020                  | `UPLOAD_SPOOL_MAX_BYTES` caps the bytes of uploads arriving at once: an upload started while others already hold the cap is refused with `503` and `Retry-After`, and an upload arriving alone is never refused by it                                  | ✅     |
| APP-BUCKETS-LARGE-021                  | `UPLOAD_SPOOL_DIR` names where uploads wait: a directory open to other users refuses the start, naming its path, and a directory that does not exist yet is created private and used                                                                   | ✅     |
| APP-BUCKETS-LARGE-022                  | One client address holds at most 8 uploads in progress: a ninth from it is refused with `429` and `Retry-After` before its body is read, and an upload from another address is stored                                                                  | ✅     |
| APP-BUCKETS-LIFECYCLE-OPS-REGRESSION   | File lifecycle, streaming, and quota enforcement end-to-end                                                                                                                                                                                            | ✅     |
| APP-BUCKETS-LIFECYCLE-OPS-REGRESSION-2 | The global upload cap admits a file of exactly its size, as a bucket cap does                                                                                                                                                                          | ✅     |

### Listing order on local storage (unit-level)

A local bucket listing is sorted by storage key in code-point order, a key before any longer key it prefixes (S3 listings come sorted by the provider). The comparison walks the two keys with `codePointAt` and allocates nothing per comparison, so sorting a listing of a very large bucket costs one cheap comparison per pair. This criterion is a unit test, not an E2E spec — order is observable but allocation is not: `src/domain/kernel/identity/storage-key.test.ts` pins the order for keys with characters outside the Basic Multilingual Plane and for prefix pairs, and times a sort of 100,000 keys against the array-based comparison it replaces. Origin: GitHub #278.

### Upload memory stays bounded (unit and integration level)

Memory is not observable from an E2E spec, so the bound is pinned below it. Uploading a file through each road — the multipart route's handling and the signed `PUT`'s, down to each storage provider's write — holds at most a fixed number of bytes in memory, independent of the file's size: a test streams a body several times larger than that bound (generated on the fly, never held whole by the test either) and asserts the largest amount the road ever held at once stays under the bound, for `local` and `s3` (a multipart upload against an in-memory double of the S3 client). For `bytea` the test asserts the road holds the file once, not once per layer it crosses. The content check that judges a file by what it contains reads only the first bytes it needs. Origin: GitHub #940.

### An S3 write is bounded by its progress, and a cut write leaves nothing (unit and integration level)

A store write to S3 that keeps moving bytes is never cut: the deadline that bounds it measures how long the write goes without progress, not how long it takes in all, so a 1 GB file over a slow uplink is stored and recorded however many minutes it takes, within the upload's own ceiling (`BUCKET_UPLOAD_TIMEOUT_MS`, which still bounds the whole request). A write that does stop moving is ABORTED when its deadline passes, not merely given up on: the request to the store is cancelled (a multipart upload is aborted with the store, so no part is completed afterwards), no object is left in the bucket and no file record is written. The caller is answered `504` with an error naming a storage timeout, never a bare `500`. Time and the store are not controllable from an E2E spec, so these are held below it, against the adapter with a double of the store: (1) a write that sends a part every 30 s for 5 minutes, well past a fixed 2-minute deadline, completes and is recorded; (2) a write whose store stops reading for longer than the deadline is cancelled at the deadline, the double sees the request aborted (or the multipart upload aborted) and holds no object, and no catalogue row remains; (3) the failure the route receives maps to `504` with the code of a storage timeout. The same rule holds for the create-only write and the replacing write. Origin: GitHub #979.

### Implementation References

- Soft-delete pattern: `docs/architecture/patterns/soft-delete-by-default.md`
- File reference counting: needed for shared file deletion safety (LIFECYCLE-006)
- Bun streaming: `Bun.file()` API for streaming reads/writes
- Early rejection: Check `Content-Length` header before accepting body
- Usage tracking: the sum of the `size` column over every stored file's row in `system.file_storage_metadata`, whatever `storage_provider` the row names (QUOTA-007); an upload still in flight (a claim) is not a stored file.
- Admin endpoint: `src/presentation/api/admin/buckets-routes.ts` (`handleBucketsOverview`), gated by `requireAdminTier` (admin + operator); unauthorized callers receive 404 per anti-enumeration

---

## US-BUCKETS-CORE-OPERATIONS-003: Bucket Permission Enforcement

**As a** developer,
**I want to** declare per-bucket upload, download and delete permissions, and a condition on each file per action, and have them enforced on every file endpoint,
**so that** a bucket's stored objects are reachable only by the roles I named, and a caller who is refused learns nothing about whether the bucket exists.

> **What the endpoints do** — the upload/download/delete surface itself and its
> security hardening — is
> [US-BUCKETS-CORE-OPERATIONS-001](#us-buckets-core-operations-001-file-operations-and-security)
> above. The two were one story until its acceptance criteria passed the 30-AC cap.

### Permission Enforcement

Each file endpoint consults the matching entry in the bucket's `permissions` block. The rule is **enforce when declared** (DEC-072):

| `permissions.<action>` | Anonymous caller               | Signed-in caller                                                                                    |
| ---------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------- |
| `'all'`                | Allowed                        | Allowed                                                                                             |
| `'authenticated'`      | Denied                         | Allowed                                                                                             |
| `['admin', 'editor']`  | Denied                         | Allowed if the role matches, **or** the role is `admin` (admin override)                            |
| _not declared_         | See "Undeclared actions" below | Allowed — except a delete or an overwrite of another person's object (see "Object ownership" below) |

**Undeclared actions** keep the behaviour buckets have always had — a session is required — with one exception: deleting or overwriting an object somebody else uploaded needs its uploader or an admin (see "Object ownership" below). They do **not** inherit the admin-only default that governs signing, because that would lock every app that has never written a `permissions` block out of its own storage.

**`public: true` governs reads only.** It short-circuits the read gate (`APP-BUCKETS-BUCKET-004`) and grants nothing on `POST` or `DELETE`. An app that wants anonymous writes declares them: `permissions: { upload: 'all' }`, `permissions: { delete: 'all' }`. Undeclared, a `public: true` bucket takes uploads from an administrator only (`APP-BUCKETS-PERM-023`). On an app with **no `auth` at all** nobody can sign in, and so nobody can own a file: an undeclared upload, delete or overwrite admits no visitor (`-024`, `-025`), and a refused delete or overwrite answers `404` there, the unknown key's answer, since "authenticate" is not something a visitor of such an app can do. The declared grant is the one way to open either (`-026`). The built-in `system` bucket, where a form attachment lands, is the one bucket that takes a visitor's new file on such an app; it never lets a visitor delete or replace one (`-027`, `APP-FORMS-387`): an attachment goes with its record.

**Denial codes** differ by endpoint, and deliberately so:

| Endpoint         | Anonymous denial | Authenticated-but-wrong-role denial |
| ---------------- | ---------------- | ----------------------------------- |
| `GET` (download) | `404`            | `404`                               |
| `POST` (upload)  | `401`            | `404`                               |
| `DELETE`         | `401`            | `404`                               |

`GET` is the enumeration-sensitive surface — an attacker probes for stored objects by guessing URLs — so it answers `404` throughout (`APP-BUCKETS-BUCKET-005`). On a write, `401` carries no existence signal and tells an anonymous caller the actionable thing ("authenticate"); once authenticated, a role denial _would_ reveal that the bucket exists, so it drops to `404` (S1 anti-enumeration, matching the signed-URL denials in `APP-BUCKETS-SIGNED-URLS-043/044`).

**Ordering.** Filename, size and MIME validation run _before_ the permission check, so an oversized or disallowed upload is rejected with `413`/`400` regardless of the caller's role (`APP-BUCKETS-CORE-010`, `APP-BUCKETS-BUCKET-006/007`).

**Role-resolution cost.** The caller's role is looked up only when the declared value is a **role array**. `'all'`, `'authenticated'` and undeclared are all decided from session presence alone — `GET` on a bucket file backs every image on every page and must not carry a database round-trip per request.

### Object ownership: delete and overwrite (DEC-284)

Keys are not secret — the upload response returns them and record URLs publish
them — so an object in a bucket that declares no permission is protected by who
uploaded it.

Every upload records its uploader (the signed-in person; for a signed
upload, the person who signed the URL). When the bucket declares no
`permissions.delete` / `permissions.upload`:

| Action                                                                                                         | Who may                                                           |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Upload a new object                                                                                            | Any signed-in caller — unchanged (`APP-BUCKETS-PERM-013`, `-021`) |
| Delete an object                                                                                               | Its uploader, or an admin (`-018`, `-020`)                        |
| Overwrite an object (re-upload at its key)                                                                     | Its uploader, or an admin (`-019`)                                |
| Delete or overwrite an object no one uploaded while signed in (automation output, seeds, anonymous form files) | An admin                                                          |

The rule is the **fallback for an undeclared action only**. A declared `delete`
or `upload` — `'authenticated'`, `'all'` or a role list — keeps meaning exactly
what it says: `delete: ['editor']` lets an editor remove any object in the
bucket, because the operator wrote that grant down.

**The refusals say nothing more than they must.** A delete of someone else's
object answers the `404` an unknown key earns, body for body (`-018`). An
overwrite cannot be made indistinguishable from a fresh upload — any refusal
tells the caller the key is taken, only a `201` would not — so it answers the
`404` an upload at a key **another bucket** holds already earns
(`APP-BUCKETS-WRITE-CONFINEMENT-003`), body for body (`-019`): which boundary
the caller hit, and whose the object is, stay hidden. `409` was weighed and
rejected for this route: it would be the one answer that singles out "taken by
a person" from "taken by another bucket".

An app that wants every member to delete every file writes it down —
`permissions: { delete: 'authenticated' }` — as the bucket permissions article
says.

**An overwrite never changes who uploaded the object (DEC-307).** In a bucket
that DECLARES `upload` — `'authenticated'`, say — everyone that grant names may
write at any key, including one that already holds somebody else's object: the
author wrote the grant down. What an overwrite does not do is hand the object
over. The recorded uploader stays the person who first stored the object, so
when `delete` is undeclared the overwriter still cannot delete it, and its first
uploader still can (`-022`).

Under a declared `upload` grant, everyone it names may replace the bytes of any
object in the bucket. An author who wants each object writable only by its owner
leaves `upload` undeclared (`-019`).

### The built-in `system` bucket is a fallback, not a bypass

A request naming `system` resolves to the built-in bucket every app carries, whether
or not it declares any. (`default` is
an ordinary bucket name, and `/api/buckets/default/...` answers `404` unless an
app declares a bucket by that name.) That is on purpose — it is what gives an app with no `buckets[]`
block somewhere to put a form attachment (`APP-BUCKETS-PERM-013`/`-014`).

The built-in bucket declares no `permissions` of its own, and a storage key is
not secret.

The built-in bucket therefore **inherits the strictest role list the app's
declared buckets state for each file action** (`APP-BUCKETS-PERM-016`/`-017`):

- Only **role arrays** propagate. `'all'` is looser than the fallback already is,
  and `'authenticated'` is the same rung as undeclared on an auth-enabled app —
  on a no-auth app it would deny everyone and break the anonymous form upload the
  fallback exists for.
- Where several buckets restrict the same action, the result is their
  **intersection**: a flat key may belong to any of them. An empty intersection
  denies every role while the `admin` override still passes.
- Signing actions are **not** inherited: an undeclared `sign` is already
  admin-only, so inheriting `sign: ['member']` would loosen it.
- The `system` bucket cannot be declared — the name is reserved and a `buckets[]`
  entry called `system` fails validation. An operator who wants different rules
  points the attachment field's `bucket` at a bucket they declare.

This rule is about the **built-in** bucket. That a declared bucket reaches only
its own objects is
[US-BUCKETS-CORE-OPERATIONS-004](#us-buckets-core-operations-004-download-path-traversal).

### Conditions on each file (`fileRules`)

A role list says who may act on a bucket; it cannot say "a member reads only the
receipts she uploaded" or "each person stores files only under their own folder".
`permissions.fileRules` adds a condition per action, written exactly like one
operation of a table's `rowLevelPermissions` (`when`, with `and`/`or` groups and
`$currentUser.*` values, and an optional `exemptRoles`), and judged against the
file's metadata row:

| Field        | What it holds                                                                                 |
| ------------ | --------------------------------------------------------------------------------------------- |
| `uploadedBy` | The id of the account that stored the file                                                    |
| `folder`     | The first segment of the key (`receipts/2026-11-taxi.pdf` is in `receipts`); none without `/` |
| `key`        | The whole key, as the caller names it                                                         |
| `mimeType`   | The type the file was stored with                                                             |

Operators are `eq`, `neq` and `in`; `contains` is refused, since every field holds
one value.

```yaml
buckets:
  - name: receipts
    permissions:
      upload: authenticated
      download: authenticated
      delete: authenticated
      fileRules:
        upload:
          when: { field: folder, operator: eq, value: $currentUser.id }
        download:
          when: { field: uploadedBy, operator: eq, value: $currentUser.id }
          exemptRoles: [member]
        delete:
          when: { field: uploadedBy, operator: eq, value: $currentUser.id }
```

| Action     | Judged against                                                | Where                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `download` | The stored file                                               | Download, the listing, a download link, a record reader's attachment link, a record write naming the file by key, a run someone starts by hand reading, sending, copying or listing it |
| `upload`   | The file as it would be stored: its key, the caller, its type | Upload, an overwrite at a taken key, an upload link (whose type it binds)                                                                                                              |
| `delete`   | The stored file                                               | Delete, an overwrite at a taken key, a run someone starts by hand removing, moving or writing over it                                                                                  |

The condition **narrows** the roles the action's permission admits and never
widens them: the permission is judged first, exactly as above, then the
condition. An administrator and a role in `exemptRoles` are not narrowed; a
signed-out visitor is never exempt and fails a condition naming the signed-in
person. A refused file answers the `404` an unknown key earns, and an upload the
condition refuses answers `404` whether or not a file is already stored at its
path. `public: true` still serves a file by its key to anyone, so a public bucket
declaring a download condition is refused when the config is read; and a bucket
that declares one is private for every key, whatever the operator's
`STORAGE_PUBLIC_PATHS` or `STORAGE_DEFAULT_ACCESS` say.

**Where the upload condition does not apply.** An attachment written inline with a
record, a hosted form's file and a file an automation writes are stored under a
key the engine generates, governed by the record's or the form's own rule, as the
bucket's upload role is not consulted there either. A run nobody started, the
console and the engine's own processes (purges, erasure, retention) are not
narrowed: the configuration or an administrator acts.

**Listing a bucket.** `GET /api/buckets/{bucket}/files` lists the files the
caller may download, newest first, with `prefix`, `limit` (1 to 200, default 50)
and an opaque `cursor`. It answers only for a bucket the app declares that
declares a download condition: the built-in `system` bucket, the engine's avatar
bucket and a bucket without a download condition answer the unknown bucket's
`404`. The condition is applied in the query, so a page holds `limit` visible
files and the cursor never counts a hidden one. The listing follows the bucket's
condition, not the rules of the records the files are attached to. `public: true`
grants no listing, and an undeclared `download` asks for a session.

**A bucket declaring no condition keeps today's behaviour.** In particular, a
record reader's link to a private attachment is governed by the record's own read
rule: whoever may read the record gets a one-hour link to its attachment. That is
intended, an attachment being part of the record it belongs to. Once the bucket
declares a download condition, the link is minted only for a reader the condition
admits.

### Acceptance Criteria

| Spec ID                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-PERM-001                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `public: true` does not grant anonymous upload when the app configures auth                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-BUCKETS-PERM-002                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `public: true` does not grant anonymous delete when the app configures auth                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-BUCKETS-PERM-003                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `public: true` still serves anonymous reads after the write gate closes                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-BUCKETS-PERM-004                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A role listed in `permissions.upload` can upload                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-BUCKETS-PERM-005                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A role absent from `permissions.upload` is refused with 404                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-BUCKETS-PERM-006                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `permissions.upload: authenticated` admits any signed-in role                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-BUCKETS-PERM-007                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `permissions.upload: all` admits an anonymous upload even when auth is configured                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-BUCKETS-PERM-008                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A role absent from `permissions.delete` cannot delete                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-BUCKETS-PERM-009                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A role listed in `permissions.delete` can delete                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-BUCKETS-PERM-010                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A role absent from `permissions.download` cannot read a private bucket file                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-BUCKETS-PERM-011                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A role listed in `permissions.download` can read a private bucket file                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-PERM-012                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `admin` overrides a role list that does not name `admin`                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-BUCKETS-PERM-013                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A bucket declaring no permissions keeps admitting any signed-in caller                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-PERM-014                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Without auth a declared bucket stays unwritable while the built-in `system` does not                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-BUCKETS-PERM-015                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Without auth a declared bucket opens to anonymous upload via `permissions.upload: all`                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-PERM-016                                                                                                                                                                                                                                                                                                                                                                                                                                                               | The built-in `system` bucket confers no delete the declared buckets reserve to admin                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-BUCKETS-PERM-017                                                                                                                                                                                                                                                                                                                                                                                                                                                               | The built-in `system` bucket confers no read the declared buckets reserve to admin                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-BUCKETS-PERM-018                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A member cannot delete an object another member uploaded to a bucket declaring no permissions, and is answered exactly as for a key that does not exist                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-BUCKETS-PERM-019                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A member cannot overwrite an object another member uploaded by re-uploading at its key, and is answered as for a key another bucket holds                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-BUCKETS-PERM-020                                                                                                                                                                                                                                                                                                                                                                                                                                                               | An admin can delete an object a member uploaded to a bucket declaring no permissions                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-BUCKETS-PERM-021                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A member can still upload a new object to a bucket declaring no permissions where another member already has files, and remove her own                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-PERM-022                                                                                                                                                                                                                                                                                                                                                                                                                                                               | In a bucket declaring an upload grant, a member who overwrites, at its key, an object another member uploaded does not become its uploader, so he cannot then delete it and she can                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-BUCKETS-PERM-023                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A `public: true` bucket that declares no `permissions.upload` takes uploads from an administrator only: a member is refused (404) and nothing is stored, while a public bucket declaring an upload grant keeps admitting the roles it names                                                                                                                                                                                                                                                                 | ✅     |
| APP-BUCKETS-PERM-024                                                                                                                                                                                                                                                                                                                                                                                                                                                               | On an app with no `auth` block, a `public: true` bucket that declares no `permissions.upload` refuses an anonymous upload (401), while a bucket declaring `upload: all` and the built-in `system` bucket accept it                                                                                                                                                                                                                                                                                          | ✅     |
| APP-BUCKETS-PERM-025                                                                                                                                                                                                                                                                                                                                                                                                                                                               | On an app with no `auth` block, a `public: true` bucket that declares no `permissions.delete` refuses a visitor who deletes one of its files with the `404` an unknown key earns, body for body, and the file survives                                                                                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-PERM-026                                                                                                                                                                                                                                                                                                                                                                                                                                                               | On an app with no `auth` block, a bucket that declares `delete: all` lets a visitor delete its files, and one that declares `upload: all` lets a visitor replace a file at its key                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-BUCKETS-PERM-027                                                                                                                                                                                                                                                                                                                                                                                                                                                               | On an app with no `auth` block, the built-in `system` bucket takes a visitor's new file but refuses a visitor who deletes one (the unknown key's `404`) or replaces one at its key (the `404` of a key another bucket holds), and the file keeps its bytes                                                                                                                                                                                                                                                  | ✅     |
| APP-BUCKETS-PERM-028                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A download condition on `uploadedBy` lets a member download only the files she uploaded: another member's file answers the `404` an unknown key earns, body for body, while its uploader and an administrator download it                                                                                                                                                                                                                                                                                   | ✅     |
| APP-BUCKETS-PERM-029                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A role listed in the download condition's `exemptRoles` downloads every file, a role it narrows downloads only what the condition admits, and a signed-out visitor is refused on a bucket whose `download` is `all`                                                                                                                                                                                                                                                                                         | ✅     |
| APP-BUCKETS-PERM-030                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A delete condition refuses a member who deletes another member's file with the unknown key's `404`, body for body, and the file survives, while its uploader deletes it                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-BUCKETS-PERM-031                                                                                                                                                                                                                                                                                                                                                                                                                                                               | An upload condition on `folder` stores a file a member uploads under her own folder, and refuses with `404`, storing nothing, a file under another member's folder or one with no folder                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-BUCKETS-PERM-032                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Listing a bucket (`GET /api/buckets/{bucket}/files`) returns only the files the download condition admits, newest first, its page sizes and cursor counting those files only; every listed file downloads, an administrator lists them all, and a signed-out visitor is answered `404`                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-PERM-033                                                                                                                                                                                                                                                                                                                                                                                                                                                               | No download link is minted for a file the download condition hides, nor an upload link for a path the upload condition refuses: `404` for one link, `not_found` for that entry of a batch                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-BUCKETS-PERM-034                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A record reader receives no download link for an attachment the download condition of its bucket hides from her, while the attachment's uploader reading the same record receives a working one                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-BUCKETS-PERM-035                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A bucket declaring no condition narrows nobody: every reader of a record receives a working link to its private attachment, and a member downloads a file another member uploaded when `download` admits members                                                                                                                                                                                                                                                                                            | ✅     |
| APP-BUCKETS-PERM-036                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A file a condition hides is not downloaded nor deleted through another declared bucket or through the built-in `system` bucket                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-BUCKETS-PERM-037                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `sovrium validate` and the boot refuse a file condition naming a field a stored file does not have, one comparing with `contains`, and a download condition on a public bucket, each naming the problem; a condition over `uploadedBy`, `folder`, `key` and `mimeType` validates                                                                                                                                                                                                                            | ✅     |
| APP-BUCKETS-PERM-038                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Listing answers only for a bucket the app declares that declares a download condition: the built-in `system` bucket, the engine's avatar bucket and a declared bucket without a download condition answer the unknown bucket's `404`, body for body, an administrator included                                                                                                                                                                                                                              | ✅     |
| APP-BUCKETS-PERM-039                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A run someone starts by hand reads, lists and removes a stored file only as its starter's download and delete conditions allow, a refused key answering `Resource not found` as a key nothing holds; a record it reads carries no link the condition hides from her, while the conditions narrow neither a run nobody started nor one an administrator starts                                                                                                                                               | ✅     |
| APP-BUCKETS-PERM-040                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A record write that names by key a file the writer's download condition hides is refused with the answer a key nothing holds earns, on a create, an update and a batch alike, while the file's uploader and an administrator attach it                                                                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-PERM-041                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A bucket that declares a download condition is judged for every key even when the operator's `STORAGE_PUBLIC_PATHS` covers it or `STORAGE_DEFAULT_ACCESS` is `public`: another member and a signed-out visitor are answered `404`, and a record reader the condition refuses gets no working link                                                                                                                                                                                                           | ✅     |
| APP-BUCKETS-PERM-042                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A caller the upload condition refuses at a path is answered alike whether or not a file is stored there: `404` for an upload, `404` for an upload link and `not_found` for that entry of a batch, never `409` or `conflict`, and a caller it admits at a stored file her download condition hides gets that same refusal, on an upload at another spelling of its key and on an upload link or a batch entry at its key or another spelling, while one that condition admits keeps the `409` and `conflict` | ✅     |
| APP-BUCKETS-PERM-043                                                                                                                                                                                                                                                                                                                                                                                                                                                               | An overwrite at a taken key is refused with `404` when the bucket's delete condition refuses the stored file to the caller, and the stored bytes are unchanged, while the file's uploader replaces it                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-BUCKETS-PERM-044                                                                                                                                                                                                                                                                                                                                                                                                                                                               | An upload link is judged on the type it binds or its path names, and the signed `PUT` refuses any other type with `400`, storing nothing, while a link whose declared type the upload condition refuses is not minted                                                                                                                                                                                                                                                                                       | ✅     |
| APP-BUCKETS-PERM-045                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `sovrium validate` refuses a file condition naming a `$currentUser` spelling the engine does not resolve, `$currentUser.activeAssignment`, the assignments of a table the app does not declare, `eq` against a list of assignments, an undeclared role in `exemptRoles`, an undeclared attribute, and any `$currentUser` value on an app with no `auth`, each naming the bucket and the action                                                                                                              | ✅     |
| APP-BUCKETS-PERM-046                                                                                                                                                                                                                                                                                                                                                                                                                                                               | The listing and the download agree on a condition grouping `eq`, `neq` and `in` over all four fields: the files listed are exactly the files that download, a key with no folder and a file with no uploader included, and a role in `exemptRoles` lists every file                                                                                                                                                                                                                                         | ✅     |
| APP-BUCKETS-PERM-047                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A record embedded in another through `expand` carries no download link, signed or direct, for an attachment the download condition hides from its reader, on the list read and the single-record read; the embedded record is still returned, and its uploader receives a working link                                                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-PERM-REGRESSION                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Per-bucket upload/download/delete permissions enforced end-to-end                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-BUCKETS-PERM-REGRESSION-2                                                                                                                                                                                                                                                                                                                                                                                                                                                      | In a bucket declaring no permissions, a member neither deletes nor overwrites what another member uploaded                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-BUCKETS-PERM-REGRESSION-3                                                                                                                                                                                                                                                                                                                                                                                                                                                      | An overwrite under a declared upload grant never hands the object to the overwriter                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| Four of the `PERM` rows are controls without which a sibling could pass for the wrong reason — `PERM-003` (an implementation that simply 401s every anonymous request to a public bucket would satisfy `PERM-001`/`-002`), `PERM-009` (one that refuses every delete would satisfy `PERM-008`), `PERM-011` (a broken private-bucket read path would satisfy `PERM-010`), and `PERM-006` (which distinguishes "the role list denied you" from "any declaration denies non-admins"). |

### Implementation References

- E2E spec: `specs/buckets/core-operations/bucket-permission-enforcement.spec.ts`
- Permission schema: `src/domain/models/app/buckets/permissions.ts`
- File conditions: `fileRules` in `src/domain/models/app/buckets/permissions.ts`, judged by the table row-rule evaluator (`src/domain/models/app/tables/row-level-evaluator-service.ts`)
- Listing wire contract: `bucketFileListResponseSchema` in `src/domain/models/api/buckets/files.ts`
- Record attachment links: `src/application/use-cases/tables/attachment-url-enricher.ts`, withheld by `src/application/use-cases/buckets/attachment-link-withholding.ts`
- Attachment named by key on a record write: `src/application/use-cases/buckets/validate-attachment-references.ts`
- A run someone starts by hand: `src/application/use-cases/automations/action-handlers/starter-file-gate.ts` and `src/application/use-cases/automations/action-handlers/starter-file-list.ts`
- Listing: `src/application/use-cases/buckets/list-bucket-files.ts`, its condition compiled by `src/infrastructure/database/table-queries/bucket-file-rule-condition.ts`
- System-bucket tightening: `src/domain/models/app/buckets/system-bucket-permissions.ts` (`deriveSystemBucketPermissions`), consumed by `resolveUploadBucket`
- Route handlers: `src/presentation/api/buckets/routes.ts` (`createHandleGetBucketFile`, `createHandlePostBucketFile`, `createHandleDeleteBucketFile`)
- Signed-URL counterpart: `src/presentation/api/buckets/signed-urls.ts`
- Role resolution: `src/application/use-cases/tables/user-role.ts` (`getUserRole`)
- Test fixture: `specs/fixtures/storage.ts` (StorageTestHelper with MinIO)

---

## US-BUCKETS-CORE-OPERATIONS-004: Download Path Traversal

**As a** developer declaring several buckets with different postures,
**I want to** have the file download and delete endpoints reject traversal-shaped keys and refuse to act on an object outside the bucket named in the URL,
**so that** naming a permissive bucket cannot be used to read — or destroy — an object that belongs to a restricted one.

> **What the endpoints do**, and the upload-side traversal hardening, is
> [US-BUCKETS-CORE-OPERATIONS-001](#us-buckets-core-operations-001-file-operations-and-security).
> **Which roles may act** is
> [US-BUCKETS-CORE-OPERATIONS-003](#us-buckets-core-operations-003-bucket-permission-enforcement).
> This story is about the KEY and the BUCKET NAME, not the role.

### Why this story exists

A storage key is not secret: the upload response returns it, and the record
enricher publishes it in a URL to every reader of the owning record. So the
bucket named in the URL constrains the object itself, not only the permission
lookup.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                          | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-DOWNLOAD-TRAVERSAL-001        | A traversal-shaped key reaching the handler does not resolve to an existing object | ✅     |
| APP-BUCKETS-DOWNLOAD-TRAVERSAL-002        | A restricted object is not served through a sibling public bucket                  | ✅     |
| APP-BUCKETS-DOWNLOAD-TRAVERSAL-003        | A restricted object is not deleted through a sibling public bucket                 | ✅     |
| APP-BUCKETS-DOWNLOAD-TRAVERSAL-REGRESSION | Download and delete honour bucket boundaries and reject traversal-shaped keys      | ✅     |

### The rule

Reads, deletes and metadata lookups check a file against the bucket it was
stored under, and a file whose owning bucket is unrecorded is refused rather
than served. A refused delete leaves the object in place, which `-003` asserts
by reading the object after each attempt, never from the status alone. The write
path is
[US-BUCKETS-CORE-OPERATIONS-005](#us-buckets-core-operations-005-write-path-bucket-confinement).

### Why the restricted object is seeded through the API

The `storage.uploadFile` fixture writes no storage-catalog row, so `-002`, `-003`
and the rollup seed through the HTTP API; `-001`'s avatar stays fixture-seeded,
since it needs a servable object and nothing more. `-003`'s successful-delete
control asserts **204**, the status the DELETE handler returns
(`APP-BUCKETS-PERM-009` pins it).

### Scope of `-001`

URL parsing collapses a plain dot-segment key (`sub/../<key>`) before the
request leaves, so `-001` exercises the forms that survive it: percent-encoded,
NUL and backslash.

### Implementation References

- **Download handler**: `src/presentation/api/buckets/routes.ts:78-122`, route at `:790`; DELETE sibling at `:721-769`, route at `:792`
- **Upload-side guard**: `src/presentation/api/buckets/routes.ts:460-503` (`validateUploadFilename`, `validateUploadPath`)
- **Key publication**: `src/presentation/api/buckets/routes.ts:674`, `src/application/use-cases/tables/attachment-url-enricher.ts:126`
- **E2E Spec**: `specs/buckets/core-operations/download-path-traversal.spec.ts`

---

## US-BUCKETS-CORE-OPERATIONS-005: Write Path Bucket Confinement

**As a** developer declaring one permissive bucket alongside a restricted one,
**I want to** have signing and uploading refuse to act on an object outside the bucket named in the URL,
**so that** holding upload or signing rights on a drop zone cannot be used to read — or silently replace — an object that belongs to a restricted bucket.

> **The READ side** is
> [US-BUCKETS-CORE-OPERATIONS-004](#us-buckets-core-operations-004-download-path-traversal).
> This story is the WRITE side.

### Why this story exists

US-004 gives every keyed storage call an owning bucket, so a read or a delete
naming the wrong one is refused. Two write paths need the same comparison:

- **Signing.** `permissions.sign` and `permissions.signUpload` are judged on the
  bucket named in the URL, so every `path` in the request body must belong to that
  bucket. Binding the bucket into the token is a different property: it stops a
  token being altered, not one being issued for the wrong file.
- **Uploading.** Writing to an existing key must not change which bucket owns the
  object, or every later read would agree with the wrong owner.

### What already bounds it

`sign` and `signUpload` default to **admin-only** when undeclared. A foreign key
may be refused when the link is signed or when it is redeemed: the spec pins the
outcome, not the mechanism.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                        | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-WRITE-CONFINEMENT-001          | A signed download URL minted on one bucket does not serve another bucket key                                                                                                     | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-002          | A signed upload URL minted on one bucket does not overwrite another bucket object                                                                                                | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-003          | A plain upload at another bucket key does not rebind that object                                                                                                                 | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-004          | An upload path must name a key in canonical form                                                                                                                                 | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-005          | A signed upload path must name a key in canonical form                                                                                                                           | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-006          | A batch of signed uploads is refused whole when one path is not in canonical form                                                                                                | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-007          | An automation upload path must name a key in canonical form                                                                                                                      | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-008          | An upload path differing from a stored key only by letter case is refused where the storage disk ignores case                                                                    | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-009          | An upload path differing from a stored key only by Unicode normalisation is refused on every storage disk                                                                        | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-010          | An upload path differing only by Unicode normalisation from a key another member is still uploading is answered as for that member's stored file                                 | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-011          | An upload path naming the local store's mark file, in any spelling a disk folds onto it (`.SOVRIUM-STORE`, `.ſovrium-store`), is refused on every disk and the mark is unchanged | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-012          | An upload path differing from a stored key by a letter a case-insensitive disk folds beyond lower-casing (`ſ` for `s`) is refused where the storage disk ignores case            | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-REGRESSION   | Neither signing nor uploading reaches an object outside the named bucket                                                                                                         | ✅     |
| APP-BUCKETS-WRITE-CONFINEMENT-REGRESSION-2 | A second spelling the storage disk would fold onto a stored file reaches nothing                                                                                                 | ⏳     |

### One key, one spelling

A key the caller chooses — an explicit upload `path`, a signed upload `path`
(single or batch), an automation `file/upload` `path` — must be written in its
one canonical form: relative, with no empty, `.` or `..` segment, no trailing
`/`, no backslash and no null byte. The rules that protect a stored object
(only its uploader or an admin replaces it when `upload` is undeclared; a
signed upload never lands on a stored object) look the object up by the literal
key, while a storage provider reads the key as a path — so `brief.txt/`,
`drafts/../brief.txt` and `briefs//brief.txt` would each be a second spelling
of a file another key already names. A path breaking the form is refused with
`400` at upload and at signing — a batch is refused whole — and fails the
automation step, before anything is stored. `-004` to `-007` run on the local
provider, which rewrites every one of these spellings, and read the colleague's
file at rest.

### One file, one spelling

Some spellings are rewritten by the disk rather than by the path. On a
case-insensitive volume — the default on macOS and Windows — `Brief.txt` and
`brief.txt` open one file; APFS also treats an `é` written as one code point
and as `e` plus a combining accent as the same name. The rules that protect a
stored object look it up by the literal key, so a second spelling would find no
owner.

A key the caller chooses is therefore compared with the keys already stored
after Unicode normalisation (NFC) on every provider, and also after case
folding when the local storage directory is case-insensitive. The server
measures that on the directory itself when it starts; it never infers it from
the operating system. An object store keeps case, so only normalisation is
compared there.

A new key that reaches the file a different stored key already names is
refused before anything is written: a caller who may not replace the stored
object gets exactly the answer its own key would give them (`-008`, `-009`),
and a caller who may replace it gets `409`, saying the file exists under
another spelling without echoing that spelling, so they write the stored
spelling instead. Stored keys are never
rewritten: a key spelled with combining accents is stored and served as
written, and a case-sensitive disk keeps two spellings as two files, as
before. `-008` reads the case behaviour off the run's own directory, measured
the same way, so it asserts the refusal on a case-insensitive disk and the
unchanged behaviour on a case-sensitive one; `-009` holds on every disk.

The same holds while the other spelling is still being written: an upload in
flight already names its uploader in the catalog, so a second spelling of its
key is answered on that uploader exactly as for a stored file — the same `404`
to a member who did not start it, `409` to its uploader or an admin (`-010`).

Lower-casing alone is not how a disk folds. A case-insensitive macOS volume
also opens `briefſ/` (a long s) as `briefs/`, and the Kelvin sign as `k`, which
`toLowerCase` leaves alone. Both comparisons, the second spelling and the local
store's reserved mark file `.sovrium-store`, therefore fold a key by upper-casing
it, then lower-casing it ([DEC-1503](../../decisions.md)). The mark file's name
is refused in every such spelling on every disk (`-011`); a second spelling by
such a letter is refused where the disk ignores case, as `-008` does for case
(`-012`). Upper-casing also turns `ß` into `ss`, so `straße.txt` beside a stored
`strasse.txt` is refused on a case-insensitive disk that would in fact keep two
files: the check refuses rather than let two keys reach one file.

### Oracle design

Every negative here is an absence, and an absence proves nothing alone. Each
criterion carries two positive controls: **reachability** (the restricted object
exists and its owning bucket serves it to an admin) and **capability** (the
route under attack demonstrably works for the attacker on their own bucket).
Without the second, every assertion passes against a signing endpoint that
signs nothing.

The destructive criteria assert the **effect**, never the status alone.

### Implementation References

- **Signing**: `src/presentation/api/buckets/signed-urls.ts` — `canSign`, `createHandleSign`, `createHandleSignedUpload`, `storeSignedUpload`, `computeToken`
- **Bucket binding**: `src/infrastructure/storage/bytea-adapter.ts` — `bucketBindingMatches`
- **Explicit-path upload**: `src/presentation/api/buckets/routes.ts` — the `path` form field
- **Key form**: `src/domain/kernel/identity/storage-key.ts` — `isCanonicalStorageKey`
- **Local adapter**: `src/infrastructure/storage/local-adapter.ts` — `resolveStoragePath`
- **Upload rules**: `src/application/use-cases/buckets/upload-policy.ts` — `checkUploadPath`
- **E2E Spec**: `specs/buckets/core-operations/write-path-bucket-confinement.spec.ts`

### Decision References

- **DEC-104**: a signing grant covers the named bucket's own files only
- **DEC-105**: a write never rebinds an object's owning bucket
- **DEC-433**: a key the disk would fold onto a stored file is a second spelling of it

---

## US-BUCKETS-CORE-OPERATIONS-006: Attachment Reference Confinement

**As a** developer declaring an attachment column bound to one bucket, beside a bucket only some roles may read,
**I want to** have every record write and every form submission refuse an attachment value that names a stored file the writer could not reach themselves,
**so that** writing a record cannot be used to pull a file out of a restricted bucket into a place where the writer — or an automation acting for them — can read it.

> **What the file endpoints do** is
> [US-BUCKETS-CORE-OPERATIONS-001](#us-buckets-core-operations-001-file-operations-and-security),
> **which roles may act on a bucket** is
> [US-BUCKETS-CORE-OPERATIONS-003](#us-buckets-core-operations-003-bucket-permission-enforcement),
> and the **read and write sides of the file endpoints** are closed by
> [US-BUCKETS-CORE-OPERATIONS-004](#us-buckets-core-operations-004-download-path-traversal) and
> [US-BUCKETS-CORE-OPERATIONS-005](#us-buckets-core-operations-005-write-path-bucket-confinement).
> This story is about the storage keys a RECORD carries, which none of those reach.

### API Endpoints

| Method  | Endpoint                           | What this story checks                                                     |
| ------- | ---------------------------------- | -------------------------------------------------------------------------- |
| `POST`  | `/api/tables/{table}/records`      | Every attachment key in the body, before the record is written             |
| `PATCH` | `/api/tables/{table}/records/{id}` | The same check, on the attachment columns the update names                 |
| `POST`  | `/api/forms/{name}/submissions`    | The same check, on keys a JSON submission names                            |
| `POST`  | `/api/buckets/{bucket}/files`      | Used by the specs to obtain real keys; its own rules are US-001 and US-003 |

### Why this story exists

An attachment column stores a **storage key** — the string the upload endpoint
returns — and that key is not a secret. Every reader that trusts the record
follows it: the attachment URL the record carries, `storeMetadata`, and any
automation step that opens the attachment (`file/*`, `ai/transcribe`). So a
record write asks three questions of each key, beside the attachment's type, its
count and, where declared, its size:

1. does a file with this key exist in the storage catalog;
2. was that file uploaded into the bucket this column is bound to;
3. may the writer's role download files from that bucket.

### The rule

On `POST` and `PATCH` of a record, and on a JSON form submission, **every
attachment value that names a storage key** must satisfy all three conditions
above. A value that fails any of them refuses the whole write with **400** and
**one message, identical for all three reasons**: _"Attachment must reference a
file uploaded to this field's bucket that you can access"_. Nothing is written.

The message is deliberately the same. A different answer for "no such file"
and "a file you may not read" would turn the records endpoint into a way of
testing whether a key exists — the probing that the 404 policy of US-003 exists
to prevent.

**A row of a repeating group is a record like another** (DEC-2097). Each file a
row names is judged by the same three conditions, against the column of the
group's own table and for the person sending the form, signed in or not. It is
judged when the form is sent, so rows kept in a draft by an earlier step are
too. One refused row refuses the submission: nothing is written, neither the
record, nor its rows, nor the entry of the submissions list. The message is the
one above, on the field `<group>.<row>.<column>`, rows counted from zero.

**A stored file a form names is also held to its column**: the types, the size
and the number of files the column takes, at the top of the form and in a row.
The number is judged first, before the storage is asked about any of them: it
counts the names sent. The types and the size are judged only once the three
conditions hold, so their message describes a file the person may already read.

**The values judged are those the table receives** (DEC-2099): after the form's
mapping, its defaults and its calculations, whatever road they came by. A value
that names a stored file is judged whatever else it carries: an object with a
name and content that also carries a key or an address is refused with the one
message. A draft in several steps is read once, for the check and the write.

**An answer that fills no column** may name a file this submission sent, a file
the submission already holds when it is edited, and a stored file of the
question's bucket that its sender may download. Anything else is refused with
the one message, under the question.

**One function decides, and no write is made without its answer.** The account
and each file's existence in its bucket are read again inside the write's
transaction, by primary key.

Three things are **not** re-checked, by construction or by decision:

- **Inline values** — a `{ name, content }` payload is uploaded by the write
  itself, into the column's bucket, so it cannot name someone else's file.
  That holds on every attachment column type (`-008`, `-009`).
  A `content` that is not base64 is refused with
  **400** naming the column, and nothing is written (`-010`).
- **Multipart form uploads** — the form uploads the bytes into its own bucket
  before the write, for the same reason.
- **Seeds and rows already stored** — existing data is not re-validated; the
  rule applies to writes that arrive through the API or a form from now on.

**Every write road applies it**, not only the HTTP ones: an automation's
`record/create`, `record/update` and `record/upsert` steps hold the attachment
columns they write to the same three conditions (`-007`).
For condition 3 the writer of a run is the person
the step runs as (`runAs: triggering-user`), or the person who started the run
by hand (`-011`). The step fails with the same one message; nothing is written.

**A step that writes as nobody** — a webhook, a schedule, a record event, any
run without `runAs` that nobody started by hand — has no person whose download
right condition 3 could read. Such
a step (DEC-423) may attach only **a file its own run stored**
— a `file/upload` into the column's bucket, a generated document written by an
earlier step of the same run — **or an inline value**. Any key that existed
before the run is refused with the same one message, whoever triggered the run
and whoever stored the file, including a file an earlier run of the same
automation stored (`-014`). The same rule holds on the road a generated
document takes to a record (`output.attachTo`): `ifExists: skip` never
attaches a file an earlier run generated when the run acts for nobody
(`APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-014`). A workflow that must attach an
existing file runs as a person (`runAs: triggering-user`, or a run started by
hand), and is then judged on that person's download right.

A copy is not a fresh file for this rule (DEC-654 Amendment C, `-017`). A
`file/copy`, a `file/move`, or a `file/upload` whose `source` is a stored key
writes a new key holding bytes that existed before the run, so a step that
writes as nobody may not attach it: the refusal is the one message, and
nothing is written. The run still owns that new key — a later step of the same
run may read, replace, move or delete it — and a copy of a file whose bytes
the run itself brought in (a `data:` URI, a URL, an inline value, a generated
document) attaches like the original.

**The standing follows the bytes on every road a run takes** (DEC-682,
`-018` to `-022`). The run's ledger of what it wrote holds, for each key,
whether the bytes there came in with the run, and five roads are held to it:

- **A file the run wrote in no bucket, then uploaded** (`-018`): a CSV, an
  archive, a transformed image or a temporary document output is the run's own
  bytes when everything it was built from was, so a `file/upload` from its key
  into a column's bucket attaches. A `file/download` stages a copy that takes
  the standing of the file it copied: none for a file stored before the run, so
  an upload of that staged copy stays refused.
- **A file a step built from other files** (`-019`): a `pdf/*` or `document/*`
  output, an archive or a transformed image counts as the run's own bytes only
  when every file it was built from does. One page of a contract stored before
  the run is not the run's own bytes.
- **An upload from a URL of the app itself** (`-020`): a signed download link
  the app minted, or a file URL of a public bucket on the app's own origin,
  serves a file the app already holds. The upload takes that file's standing:
  the run's own bytes when the run wrote that key, otherwise none. A URL of
  any other origin still brings its bytes in with the run.
- **A key the run gave up** (`-021`): after a `file/delete` of a key, or a
  `file/move` away from it, the key is no longer the run's. A file another
  writer stores at that key while the run goes on is not attached by a step
  writing as nobody. The moved file keeps its standing at its new key.
- **A pause** (`-022`): an approval, or a wait long enough to park the run,
  does not forget what the run wrote before it. A file the run stored before
  the pause attaches after it, and a copy of a file that existed before the
  run stays refused after it.
- **`output.attachTo`** (`-023` to `-028`, DEC-682 Amendment A): in a run
  nobody started, a `document/*` or `pdf/*` step attaches its output only when
  every file it read came in with the run, or is an attachment of the very
  record it writes, read out of a field no fewer people may read than the field
  it writes. A declared asset whose path the configuration writes out counts as
  the run's own bytes (`-025`); one the run's data names does not (`-027`), and
  neither does a file a business user stored in a bucket (`-026`). "No fewer
  people" is judged for every reader: each role, each declared group, and a
  signed-out visitor when the table lets one read (`-028`); a reader the check
  cannot settle counts as reading more.

The permission check is **role-level**, like every bucket permission (US-003):
a member may attach any file of the column's bucket that the member role may
download, including a file another member uploaded. Per-uploader ownership is
not part of this rule.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                    | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-BUCKETS-ATTACHMENT-REF-001          | A record naming a file the writer's role cannot download is refused like a missing file                                                                                                                                                                      | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-002          | A record create or update naming a file stored outside the column bucket is refused                                                                                                                                                                          | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-003          | A record naming an upload of the writer in the column bucket is written                                                                                                                                                                                      | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-004          | A JSON form submission naming a file from a restricted bucket is refused                                                                                                                                                                                     | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-005          | A record naming a stored file that has no catalog entry is refused like a missing file                                                                                                                                                                       | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-006          | A signed-in writer whose role is named `guest` may name a file she may download, on a create and on an update, while a signed-out visitor still may not                                                                                                      | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-REGRESSION   | Record writes and form submissions accept only files the writer can reach in the column's bucket                                                                                                                                                             | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-007          | An automation record update naming a file stored outside the column bucket fails the step and leaves the record unchanged                                                                                                                                    | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-008          | An inline name and content value on a single attachment column is stored in the column bucket, not kept as text                                                                                                                                              | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-009          | Inline name and content values on a multiple attachments column are each stored in the column bucket, and the column holds their keys                                                                                                                        | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-010          | An inline value whose content is not base64 is refused with 400 naming the column, and nothing is written                                                                                                                                                    | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-011          | An automation running as the triggering person is held to that person's download right                                                                                                                                                                       | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-012          | An inline name and content value written by an automation record step is stored in the column bucket, not kept as text                                                                                                                                       | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-013          | An inline value whose name is not a single file name is refused with 400 naming the column, and no stored file is touched                                                                                                                                    | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-014          | An automation step that writes as nobody attaches only a file its own run stored, or an inline value; any key that existed before the run fails the step with the one refusal, whoever triggered it, and nothing is written                                  | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-REGRESSION-2 | Automation record steps and inline values on every attachment column type keep a column's files in its bucket                                                                                                                                                | ⏳     |
| APP-BUCKETS-ATTACHMENT-REF-015          | A record write naming the key of a chat upload is refused with the one message, as for a missing file, whoever made the upload and however the key's letters are cased, and nothing is written                                                               | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-016          | A record write naming a file in the avatar bucket the engine serves when the app declares none is judged as the files API judges a download of it, so a column bound to `avatars` takes a writer's avatar                                                    | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-REGRESSION-3 | A record never names a chat upload, and an avatar the engine serves is judged as a download of it                                                                                                                                                            | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-017          | An automation step that writes as nobody attaches no copy, move or upload its run made of a file that existed before the run, and fails with the one refusal; a copy of bytes the run brought in still attaches                                              | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-REGRESSION-4 | A step writing as nobody attaches no copy of a file that existed before its run                                                                                                                                                                              | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-018          | An automation step that writes as nobody attaches a file its run generated in no bucket and then uploaded into the column bucket; a stored file staged by a download and uploaded the same way stays refused                                                 | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-019          | An automation step that writes as nobody attaches a file a step built only from files its run brought in, and no page or archive built from a file that existed before the run                                                                               | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-020          | An automation step that writes as nobody attaches no upload from a signed download link of the app or a public bucket file URL serving a file stored before the run; an upload from a link to a file the run stored attaches                                 | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-021          | After a run deletes a key or moves its file away, a file another writer stores at that key during the run is not attached by a step writing as nobody; the moved file still attaches                                                                         | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-022          | A file a run stored before an approval still attaches as its own once the approval resumes the run; a copy of a file that existed before the run stays refused after the resume                                                                              | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-023          | A document or PDF step in a run nobody started attaches no file it built from a stored file of another record                                                                                                                                                | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-024          | A document or PDF step in a run nobody started attaches no file built from an attachment of the same record into a field more people may read                                                                                                                | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-025          | A document or PDF step in a run nobody started attaches a file built from files its run brought in, an asset its configuration names, and an attachment of the same record read by no more people than the field it writes                                   | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-026          | A document or PDF step in a run nobody started attaches no file built from a file a business user stored in a bucket before the run                                                                                                                          | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-027          | A document or PDF step in a run nobody started attaches no file built from an asset whose path the configuration does not write out                                                                                                                          | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-028          | A document or PDF step in a run nobody started attaches no file built from an attachment only signed-in people read into a field of the same record a signed-out visitor reads                                                                               | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-029          | An automation step that writes as nobody attaches no upload from a file URL of the app reached on an address `BASE_URL` does not name when it serves a file stored before the run; a file the run stored, and a file of another host, attach                 | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-030          | An automation step that writes as nobody attaches no upload from a link of another host that redirects to a file of the app stored before the run; a link redirecting to a file the run stored attaches                                                      | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-031          | Saving through a form's edit link is checked as a first submission: a file the editor may not reach in the column's bucket is refused with the same 400 and the stored answer stays, while her own upload and the file the submission already holds are kept | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-032          | An update that sends back the key a field already holds is no new reference and is written, even for a writer who may not download that file, while naming another file she may not reach stays refused                                                      | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-033          | On an attachment field the writer may write but not read, a key the field holds and a key it does not hold are refused alike, so the answer says nothing about the stored value                                                                              | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-034          | A held key whose file the bucket's download condition hides from the writer is served to her without a link, and sending it back unchanged is written, while naming another hidden file stays refused                                                        | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-035          | A row of a form's repeating group naming a file the submitter may not reach is refused as a record naming it is, and nothing of the submission is written                                                                                                    | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-036          | A row kept in a draft is judged when the form is sent, and a row naming the submitter's own file is written                                                                                                                                                  | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-037          | A stored file a form answer names is held to the types, the size and the number its column takes, at the top of the form and in a row                                                                                                                        | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-038          | A value that names a stored file is judged on every road that writes a record, whatever else the value carries, while a file sent as its name and content alone still names none                                                                             | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-039          | A stored file stays while any record names it, whatever else the value naming it carries                                                                                                                                                                     | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-040          | A form judges the values its table receives: an answer its mapping files into a file column, on the first submission and on the edit, a default the address fills, and a step kept while the submission is being stored                                      | ✅     |
| APP-BUCKETS-ATTACHMENT-REF-041          | An answer to a file question that fills no column names a file the submission sent, one it already holds, or one its sender may download from the bucket the question uploads to, and no other                                                               | ✅     |

### Oracle design

Each refusal is compared **byte for byte** with the answer to a key that does
not exist at all, in the same column, from the same caller. That comparison is
what proves the refusal leaks nothing; a status check alone would pass against
an endpoint that answers `400 "file belongs to another bucket"`.

Each criterion also carries a **capability** control — the same caller writes
a record, or submits the form, successfully without the foreign key — so a
refusal cannot be satisfied by an endpoint that refuses everything. `-003` is
the positive control for the whole story: a rule that refuses every key would
fail it.

A refusal is asserted by its **effect** too: the record is looked up in the
database afterwards and must be absent.

### A role named `guest` (`-006`)

Who is signed out is decided from the session, never from the role's name: a
signed-in writer whose app role is named `guest` is judged on that role, and a
signed-out visitor stays refused (the control, on a `create: 'all'` table). That table's
`read` is `authenticated`, which a signed-out visitor does not pass, so her
refusal is the `404` a caller who may only create gets for any refusal that
would describe the table, and nothing is written.

### Implementation References

- **Record write pipeline**: `src/application/use-cases/tables/record-rules.ts` (create, step 9) → `src/application/use-cases/tables/field-rules.ts` (`validateAttachmentConstraints`)
- **Attachment column helpers**: `src/application/use-cases/buckets/attachment-fields.ts` (`bucketForField`, `extractAttachmentKeys`)
- **Writer at that seam**: `ValidationContext.userRole` and `ValidationContext.signedOut`, the latter from the session's identity (`src/presentation/api/middleware/validation.ts`)
- **Form submission**: `src/presentation/api/forms/routes.ts` (`handlePostSubmission`, `transformMultipartFiles`) → `src/application/use-cases/forms/submit-form.ts`
- **Storage catalog**: `src/infrastructure/database/drizzle/schema/storage.ts` (`file_storage_metadata.bucket`)
- **Bucket permissions**: `src/domain/models/app/buckets/permissions.ts`
- **Readers that trust the key**: `src/application/use-cases/tables/attachment-url-enricher.ts`, `src/application/use-cases/automations/action-handlers/ai-transcribe-source.ts`
- **E2E Spec**: `specs/buckets/core-operations/attachment-reference-confinement.spec.ts`

### Decision References

- **DEC-164**: attachment keys are confined to the column's bucket and to the writer's role, and an uncatalogued key is refused
- **DEC-421** (Accepted 2026-10-08): the automation write road and inline values on every attachment column type follow the same rule
- **DEC-2097**: a form's rows name files by the same rule, and clearing or replacing a file asks who may delete it and what else names it
- **DEC-284**: every upload road records its uploader; delete and overwrite are owner-or-admin; erasure purges objects by owner; a size cap admits a file of exactly its size

---

## Summary

| User Story                     | Title                               | Acceptance Criteria | Status       |
| ------------------------------ | ----------------------------------- | ------------------- | ------------ |
| US-BUCKETS-CORE-OPERATIONS-001 | File Operations and Security        | 26                  | 23 ✅, 3 ⏳  |
| US-BUCKETS-CORE-OPERATIONS-002 | File Lifecycle, Streaming and Quota | 47                  | 47 ✅        |
| US-BUCKETS-CORE-OPERATIONS-003 | Bucket Permission Enforcement       | 47                  | 47 ✅        |
| US-BUCKETS-CORE-OPERATIONS-004 | Download Path Traversal             | 3                   | 3 ✅         |
| US-BUCKETS-CORE-OPERATIONS-005 | Write Path Bucket Confinement       | 12                  | 12 ✅        |
| US-BUCKETS-CORE-OPERATIONS-006 | Attachment Reference Confinement    | 41                  | 41 ✅        |
| **Total**                      |                                     | **176**             | 173 ✅, 3 ⏳ |

---

## Decision References

- **DEC-007**: Storage infrastructure credentials via environment variables (WHERE files are stored)
- **DEC-015**: Bucket definitions as app schema configuration (HOW files are organized)
- **DEC-018**: Decentralized permissions via shared `PermissionValueSchema`
- **Soft-delete**: `docs/architecture/patterns/soft-delete-by-default.md`
