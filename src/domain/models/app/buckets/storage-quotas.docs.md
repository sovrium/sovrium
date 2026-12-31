# Storage Quotas & Upload Limits

> The per-file and total-storage caps the operator sets, how uploads in progress count against them, and the time and body limits every upload meets.

Use when the person asks: "limit uploads to 20 MB", "cap total storage at 10 GB", "why was my upload refused with 413?", "big uploads time out".

## Operation

No operation ships for this yet: set the environment variables below. They are operator settings, never keys of the app config; a bucket's own cap is its `maxFileSize`.

## Config

```bash
STORAGE_MAX_FILE_SIZE=20971520 # one upload, 100 MB when unset; a bucket's maxFileSize overrides it
STORAGE_MAX_TOTAL_SIZE=10737418240 # every stored byte, unlimited when unset
UPLOAD_SPOOL_DIR=/var/lib/sovrium/spool # where uploads wait while they arrive
```

An upload over the file cap answers `413`. One that would push the total past its cap answers `507`.

## Constraints on the caps

- The server refuses to start when either cap is zero, negative or not a number.
- `STORAGE_MAX_TOTAL_SIZE` counts every stored file, whatever store it was saved to: files still kept in the database count after a move to S3. Run `sovrium storage transfer bytea` to move them.
- On S3 the total is the sizes Sovrium recorded, so an object another tool put in the bucket does not count.
- Every cap counts the bytes received, so an upload past one is refused while still arriving, and nothing of it is kept.
- A request the bucket refuses whatever its body (no upload right, an invalid or expired signed URL, a declared size over a cap or the quota) is refused as soon as its headers arrive.
- A multipart post to a route that takes a file, and a signed upload, accept a body up to the largest file cap plus 1 MB, and never less than 25 MB. Any other body sent to them, and every body on a route that takes no file, is held to `API_BODY_LIMIT_BYTES`, 1 MB by default; a larger one answers `413` (**Cross-Origin Front-Ends**).

## Constraints on uploads in progress

- An upload waits in a temporary file under `UPLOAD_SPOOL_DIR` until it has arrived and passed every check. On `tmpfs` these files are held in memory.
- `UPLOAD_SPOOL_DIR` must be a directory only the server's user can open, or the server refuses to start and names the path. Files a crashed server left there can be deleted while no server uses the directory.
- With `s3` or `local` storage, memory stays bounded. `bytea` holds a file in memory once while writing it: store large files on `s3` or `local`.
- The quota counts uploads still arriving: one that would pass `STORAGE_MAX_TOTAL_SIZE` with them answers `507`. Try again once they finish.
- `UPLOAD_SPOOL_MAX_BYTES` (512 MiB) caps what uploads in progress hold together. Past it a new upload answers `503` with `Retry-After`; a single upload is never refused by it.
- One client address can have 8 uploads in progress. A ninth answers `429` with `Retry-After`. A form's file answers and a comment's files count the same way.
- An upload stops with `504`, storing nothing, when less than 1 KiB per second arrives over `API_TIMEOUT_MS`, or after `BUCKET_UPLOAD_TIMEOUT_MS` (ten minutes) in all. The idle guard does not cut it, and the same ceiling bounds storing it.
- Only a cut that lands while the file is being recorded may keep it: read the path before uploading again.

## Prove it live

With `STORAGE_MAX_FILE_SIZE=20971520`, upload a 25 MB file to a bucket with no `maxFileSize`: it answers `413` and nothing is stored.
