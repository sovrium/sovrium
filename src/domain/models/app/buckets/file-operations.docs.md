# File Operations

> The three endpoints every bucket exposes, and the ownership record that decides which bucket may read, write or delete a given key.

Every bucket takes uploads, serves downloads and deletes files at `/api/buckets/<name>/files`. The built-in bucket is `system`.

```bash
curl -X POST https://app.example.com/api/buckets/documents/files \
  -H "Cookie: $SESSION" \
  -F "file=@report.pdf" # answers 201 with the stored key
curl https://app.example.com/api/buckets/documents/files/$KEY -H "Cookie: $SESSION" -o report.pdf
curl -X DELETE https://app.example.com/api/buckets/documents/files/$KEY -H "Cookie: $SESSION" # 204
```

Keep the key an upload returns: it is your only handle to the file. Two uploads of one file never collide.

:::details When an upload is refused

- `400`: no `file` field, an unsafe filename, or a type the bucket does not allow.
- `401`: no session, where the bucket needs one. `404`: a role the bucket excludes.
- `413`: over the bucket's or the global size cap. `507`: over the total-storage quota.
- `404` for an unknown bucket, on every route.

:::

## Storing at a path you choose

`path` stores the file at that exact key, for example under a public prefix.

```bash
curl -X POST https://app.example.com/api/buckets/system/files \
  -F "file=@logo.png" -F "path=public/logo.png"
```

Uploading to the same path through the same bucket replaces the file.

:::details When a path is refused

- `400` for an absolute path, `..`, a backslash, a null byte, a trailing slash, an empty or `.` segment, a segment starting `.sovrium-staging-`, more than 1024 bytes, or a segment over 255 bytes.
- `400` when the path's extension names a type the bucket does not allow, or no type.
- `404` when another bucket owns the key. Upload under a new key.
- `404` or `409` when the key matches a stored one after Unicode normalisation, or ignoring case on a case-insensitive disk: `409` when you could have replaced that file.
- `409` when the file at that path is being deleted. Upload it again.

:::

## Downloading part of a file

Downloads answer a byte range, so a `video` or `audio` player can seek and a download can resume. `Range: bytes=1000-1999` gets `206` with exactly those bytes; a range that starts past the end gets `416`. A file sent as stored says `Accept-Ranges: bytes`, on the download route and on a signed URL alike.

:::details Ranges

- One range per request: `bytes=a-b`, `bytes=a-` or `bytes=-n`. Several ranges, or a malformed header, get the whole file.
- On the download route an image is sent whole, transformed or not, since its format can follow the browser's `Accept` header. A signed URL sends it as stored, and answers a range.
- A ranged read is checked like any download: a caller who may not download the file learns nothing of it, its size included.

:::

## Listing files

```http
GET /api/buckets/documents/files?prefix=2026/              # newest first, 50 a page
GET /api/buckets/documents/files?limit=200&cursor=<nextCursor> # the next page, up to 200
```

It lists the files you may download, each with `key`, `filename`, `mimeType`, `size` and `createdAt`. `nextCursor` is `null` on the last page.

:::details When a bucket cannot be listed

It answers `404` without a `download` permission, for `system` and the avatar bucket, and for a signed-out visitor even on a public bucket. Declare a `download` permission to list it.

:::

## Deleting

A delete does not clear an attachment field pointing at the file. Remove the attachment from the record instead.

## Which bucket owns a key

A key belongs to the bucket that first stored it. Through any other bucket, or an automation file action, it answers `404`.

:::details After upgrading an older install

Files stored before buckets recorded their owner are attributed on the first boot, in the background, from the attachment fields and profile images. Anything else answers `404`: files written to the store directly, orphans, files used only in rich text, and form uploads never saved to a record. Re-upload such a file under a new key.

:::
