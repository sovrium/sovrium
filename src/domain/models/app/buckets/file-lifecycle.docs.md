# File Lifecycle & Quotas

> When a file's bytes actually go away, the two size caps that bound storage, and reading current usage.

A file stays until you delete it, purge the record that holds it, or replace the attachment. Trashing a record keeps its files, so a restore brings them back.

| The record or its attachment is… | The file is…                          |
| -------------------------------- | ------------------------------------- |
| trashed, then restored           | kept                                  |
| purged                           | removed once the purge commits        |
| hard-deleted                     | **kept**, with nothing pointing at it |
| replaced, or cleared to null     | the previous file is removed          |
| still referenced by another one  | kept, even during a purge             |

Purge when the file must go too. Purging and hard-deleting need an admin-equivalent role (see **Roles & RBAC**).

## Size caps

```bash
STORAGE_MAX_FILE_SIZE=20971520 # one upload, 100 MB when unset; a bucket's maxFileSize overrides it
STORAGE_MAX_TOTAL_SIZE=10737418240 # every stored byte, unlimited when unset
```

An upload over the file cap answers `413`. One that would push the total past its cap answers `507`.

`STORAGE_MAX_TOTAL_SIZE` counts every stored file, whatever store it was saved to: files still kept in the database count after a move to S3. Run `sovrium storage transfer bytea` to move them. On S3 the total is the sizes Sovrium recorded, so an object another tool put in the bucket does not count.

:::details Limits on uploads and request bodies

- The server refuses to start when either cap is zero, negative or not a number.
- An upload waits in a temporary file until it has arrived and passed every check. Set `UPLOAD_SPOOL_DIR` to keep these files on a disk with room for uploads in progress. On `tmpfs` they are held in memory.
- Every cap counts the bytes received, so an upload past one is refused while still arriving, and nothing of it is kept.
- With `s3` or `local` storage, memory stays bounded. `bytea` holds a file in memory once while writing it: store large files on `s3` or `local`.
- An upload stops with `504`, storing nothing, when less than 1 KiB per second arrives over `API_TIMEOUT_MS`, or after `BUCKET_UPLOAD_TIMEOUT_MS` (ten minutes) in all. The idle guard does not cut it, and the same ceiling bounds storing it.
- An upload answered `504` stores nothing. Only a cut that lands while the file is being recorded may keep it: read the path before uploading again.
- A request the bucket refuses whatever its body (no upload right, an invalid or expired signed URL, a declared size over a cap or the quota) is refused as soon as its headers arrive.
- A route that takes a file accepts a body up to the largest file cap plus 1 MB, and never less than 25 MB.
- Every other API route accepts `API_BODY_LIMIT_BYTES`, 1 MB by default. A larger body answers `413`.

:::

:::details Limits on uploads in progress

- The quota counts uploads still arriving. An upload that would pass `STORAGE_MAX_TOTAL_SIZE` with them answers `507` while it arrives. Try again once they finish.
- `UPLOAD_SPOOL_MAX_BYTES` (512 MiB) caps what uploads in progress hold together. Past it a new upload answers `503` with `Retry-After`. A single upload is never refused by it.
- One client address can have 8 uploads in progress. A ninth answers `429` with `Retry-After`.
- `UPLOAD_SPOOL_DIR` must be a directory only the server's user can open, or the server refuses to start and names the path. Files left there by a crashed server can be deleted while no server uses the directory.

:::

## Reading current usage

```bash
curl https://app.example.com/api/admin/buckets/overview -H "Cookie: $ADMIN_SESSION" # bytes, files, buckets
curl https://app.example.com/api/admin/buckets -H "Cookie: $ADMIN_SESSION"          # each bucket and its rules
```

Admins and operators read what is stored now, live from the backend. The overview's series block counts uploads per hour over 24 hours, or per day over seven or thirty. A rule a bucket leaves out reads `null`: the global cap, or every type.

## Automation temp files

An automation's scratch files are swept once older than `STORAGE_TEMP_CLEANUP_AFTER`, 24 hours by default, when the next one is written.

```bash
STORAGE_TEMP_CLEANUP_AFTER=0 # in milliseconds; 0 stops sweeping, a malformed value means 24 hours
```
