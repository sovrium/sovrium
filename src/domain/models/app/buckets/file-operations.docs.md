# File Operations

> The three endpoints every bucket exposes, and the ownership record that decides which bucket may read, write or delete a given key.

Use when the person asks: "upload a file from a script", "download a stored file", "delete a file", "store the logo at a fixed path".

## Operation

No operation ships for this: a program calls the bucket's routes below. A bucket is declared in **Buckets Overview**.

## Config

```bash
curl -X POST https://app.example.com/api/buckets/documents/files \
  -H "Cookie: $SESSION" -F "file=@report.pdf" # 201 with the stored key
curl https://app.example.com/api/buckets/documents/files/$KEY -H "Cookie: $SESSION" -o report.pdf
curl -X DELETE https://app.example.com/api/buckets/documents/files/$KEY -H "Cookie: $SESSION" # 204
curl -X POST https://app.example.com/api/buckets/system/files \
  -F "file=@logo.png" -F "path=public/logo.png" # stored at exactly that key
```

Every bucket takes uploads, serves downloads and deletes files at `/api/buckets/<name>/files`; the built-in bucket is `system`. Keep the key an upload returns: it is your only handle to the file. Two uploads of one file never collide. Uploading to the same `path` through the same bucket replaces the file.

## Constraints on uploads

- `400`: no `file` field, an unsafe filename, or a type the bucket does not allow.
- `401`: no session, where the bucket needs one. `404`: a role the bucket excludes.
- `413`: over the bucket's or the global size cap. `507`: over the total-storage quota.
- `404` for an unknown bucket, on every route, to a signed-in caller. Signed out, an upload or a delete answers as for a bucket that exists: `401`.
- A delete does not clear an attachment field pointing at the file. Remove the attachment from the record instead.

## Constraints on a chosen path

- `400` for an absolute path, `..`, a backslash, a null byte, a trailing slash, an empty or `.` segment, a segment starting `.sovrium-staging-`, more than 1024 bytes, or a segment over 255 bytes.
- `400` when the path's extension names a type the bucket does not allow, or no type.
- `404` when another bucket owns the key. Upload under a new key.
- `404` or `409` when the key matches a stored one after Unicode normalisation, or ignoring case on a case-insensitive disk: `409` when you could have replaced that file.
- `409` when the file at that path is being deleted. Upload it again.

## Constraints on ownership

- A key belongs to the bucket that first stored it. Through any other bucket, or an automation file action, it answers `404`.
- After upgrading an older install, files stored before buckets recorded their owner are attributed on the first boot, in the background, from the attachment fields and profile images.
- Anything else answers `404`: files written to the store directly, orphans, files used only in rich text, and form uploads never saved to a record. Re-upload such a file under a new key.

## Prove it live

Run the upload above: it answers `201` with a `key`. The download returns the same bytes, and the delete answers `204`; the same download then answers `404`.
