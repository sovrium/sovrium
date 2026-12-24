# Buckets Overview

> A named container for uploaded files, with its own size limit, accepted types and visibility, and the line between what the app declares and what the operator decides.

Use when the person asks: "let people upload files", "keep contracts in their own folder with a 50 MB limit", "make the logos public", "only accept PDFs".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets:
  - { name: avatars, public: true, maxFileSize: 2097152, allowedMimeTypes: [image/*] } # 2 MB, served to anyone
  - name: documents # private: the default
    maxFileSize: 52428800 # 50 MB, this bucket only
    allowedMimeTypes: [application/pdf] # omit to accept every type
    permissions: { upload: [admin, member], download: authenticated, delete: [admin] }
```

A bucket holds uploaded files under its own rules. Attachment fields and forms write into it, and the API serves it at `/api/buckets/<name>/`. Where the bytes live is the operator's choice, set with environment variables: **Storage Backends**. Who may do what: **Bucket Permissions**.

## Constraints

- A bucket is private by default. A download then needs a session or a valid signed URL, and an anonymous request gets `404`.
- `public: true` serves every file to anyone, with no session.
- `maxFileSize` is in bytes and overrides the operator's global `STORAGE_MAX_FILE_SIZE` for this bucket.
- Every app has a built-in `system` bucket. It stores the files of every attachment field that names no `bucket`. It is private when the app has authentication, and public when it has none. Declare a bucket of your own when you want other rules.
- Refused: a name with capitals, a leading digit, a character other than a letter, digit or hyphen, or more than 63 characters. Start with a lowercase letter.
- Refused: the same name twice in `buckets`.
- Refused: `system`, which is reserved for the built-in bucket. Pick another name.

## Prove it live

`sovrium validate` accepts the config and refuses a bucket named `system`. After a start, a file of `avatars` downloads with no session at `/api/buckets/avatars/files/<key>`, while the same request on `documents` answers `404`.

## Properties

<!-- sovrium:options BucketSchema depth=1 -->
