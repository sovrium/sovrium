# Upload Security

> Every upload carries attacker-chosen bytes, an attacker-chosen name and an attacker-chosen type: the order those three are validated in, and what a served file carries back.

Use when the person asks: "is it safe to let visitors upload files?", "why was my upload refused with 400?", "stop uploaded files from running in the browser".

## Operation

No operation ships for this yet: the checks run on every upload. The types a bucket takes are its `allowedMimeTypes`, below.

## Config

```yaml
buckets:
  - { name: avatars, allowedMimeTypes: [image/*] } # a prefix wildcard
  - { name: invoices, allowedMimeTypes: [application/pdf] } # an exact type
```

Without a list, a bucket takes every type. How a type is judged from the bytes: **File Type Checks**.

| Step | Refused when                                              | Answer                             |
| ---- | --------------------------------------------------------- | ---------------------------------- |
| 1    | the bucket's `upload` permission excludes the caller      | `401` signed out, `404` wrong role |
| 2    | the filename holds a `..` segment, a slash or a backslash | `400`                              |
| 3    | the filename holds a null byte, or runs over 218 bytes    | `400`                              |
| 4    | the file is over the bucket's or the global size cap      | `413`                              |
| 5    | neither its claimed type nor its content matches the list | `400`, naming the file             |
| 6    | the file would push storage past the total quota          | `507`                              |

## Constraints on names and paths

- `public: true` grants reads only.
- A `path` you choose may hold slashes, but not a leading or trailing one, an empty, `.` or `..` segment, a backslash or a null byte. It runs to 1024 bytes, with segments of 255.
- `signature-evidence/` is the engine's: a `path` in it is refused with `400`.
- A `path` whose extension names a type outside the bucket's list, or no type, is refused with `400`. This holds for signed uploads too.
- On Windows (the desktop app), a name holding `<`, `>`, `:`, `"`, `|`, `?`, `*` or a control character, or a segment ending in `.` or a space, is refused with `400`.

## Constraints on served files and records

- Every download carries `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'` and `Content-Disposition: attachment; filename="report.pdf"`, which stop a browser from running it.
- Only non-SVG images show inline, through a signed download.
- A record may name only a file uploaded to that field's bucket, which the writer may download. Anything else answers `400`, whichever way the record is written: `Attachment must reference a file uploaded to this field's bucket that you can access`.
- Sending back a key the field already holds, unchanged, is allowed.

## Prove it live

Upload `../evil.pdf` to `invoices`: it answers `400`. Download a stored file with `curl -I`: the three headers above are on the response.
