# Upload Security

> Every upload carries attacker-chosen bytes, an attacker-chosen name and an attacker-chosen type: the order those three are validated in, and what a served file carries back.

Sovrium checks an upload's name, size and type before storing it.

`allowedMimeTypes` lists the types a bucket takes.

```yaml
buckets:
  - name: avatars
    allowedMimeTypes: [image/*] # a prefix wildcard
  - name: invoices
    allowedMimeTypes: [application/pdf] # an exact type
```

Without a list, a bucket takes every type.

## The order of the checks

| Step | Refused when                                              | Answer                             |
| ---- | --------------------------------------------------------- | ---------------------------------- |
| 1    | the filename holds a `..` segment, a slash or a backslash | `400`                              |
| 2    | the filename holds a null byte, or runs over 218 bytes    | `400`                              |
| 3    | the file is over the bucket's or the global size cap      | `413`                              |
| 4    | neither its claimed type nor its content matches the list | `400`, naming the file             |
| 5    | the bucket's `upload` permission excludes the caller      | `401` signed out, `404` wrong role |
| 6    | the file would push storage past the total quota          | `507`                              |

`public: true` grants reads only.

:::details When a name or path is refused

- A `path` you choose may hold slashes, but not a leading or trailing one, an empty, `.` or `..` segment, a backslash or a null byte. It runs to 1024 bytes, with segments of 255.
- A `path` whose extension names a type outside the bucket's list, or no type, is refused with `400`. This holds for signed uploads too.
- On Windows (the desktop app), a name holding `<`, `>`, `:`, `"`, `|`, `?`, `*` or a control character, or a segment ending in `.` or a space, is refused with `400`.

:::

## Types are checked against content

Every upload route checks the claimed type against the bytes, so an archive renamed `march.pdf` is refused by a PDF list.

:::details How a type is judged

- PDF, raster images, ZIP and its formats (Office, OpenDocument, EPUB, Keynote), MP4 and other ISO media, Ogg, TIFF, camera RAW, gzip and executables are recognised by content. A claim of one of them must match the content's family.
- Text claims (YAML, JSON, CSV, subtitles, `.eml`) hold for any readable text in UTF-8, Latin-1, Windows-1252 or UTF-16 with a byte-order mark. A CSV declared `application/vnd.ms-excel` is a CSV.
- Formats the content cannot reveal (CAD, 3D models, Photoshop, SQLite, disk images, many audio, video and font formats) keep the type they claim.
- HTML, SVG and executables are always their own type: HTML renamed `photo.png` is refused by an image list. XML such as GPX or KML keeps the type it claims.
- A file claiming nothing that the content does not reveal is stored as `application/octet-stream`.
- Only the signature and the first 64 KiB are read. There is no virus scanning: put a scanner in front of uploads or behind an automation if you need one.

:::

## What a served file carries

Every download carries three headers that stop a browser from running it:

```http
X-Content-Type-Options: nosniff
Content-Security-Policy: default-src 'none'
Content-Disposition: attachment; filename="report.pdf"
```

Only non-SVG images show inline, through a signed download.

## Files named by a record

A record may name only a file uploaded to that field's bucket, which the writer may download. Anything else answers `400`, whichever way the record is written:

```text
Attachment must reference a file uploaded to this field's bucket that you can access
```

Sending back a key the field already holds, unchanged, is allowed.
