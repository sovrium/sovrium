# Buckets Overview

> A named container for uploaded files, with its own size limit, accepted types and visibility, and the line between what the app declares and what the operator decides.

A bucket holds uploaded files under its own rules. Attachment fields and forms write into it, and the API serves it at `/api/buckets/<name>/`.

```yaml
buckets:
  - name: avatars
    public: true # served to anyone, no session needed
    maxFileSize: 2097152 # 2 MB, this bucket only
    allowedMimeTypes: [image/*] # omit to accept every type
    permissions:
      upload: authenticated
      download: all
      delete: [admin]
```

Where the bytes live is the operator's choice, set with environment variables. See **Storage Backends**.

## Public or private

A bucket is private by default. A download then needs a session or a valid signed URL, and an anonymous request gets `404`.

```yaml
buckets:
  - name: documents
    maxFileSize: 52428800 # 50 MB
    allowedMimeTypes: [application/pdf]
    permissions:
      upload: [admin, editor]
      download: authenticated
      sign: authenticated # who may mint a signed download link
      signUpload: [admin, editor]
      delete: [admin]
```

## The built-in `system` bucket

Every app has a `system` bucket. It stores the files of every attachment field that names no `bucket`. It is private when the app has authentication, and public when it has none. Declare a bucket of your own when you want other rules.

:::details When a bucket name is refused

- Capitals, a leading digit, a character other than a letter, digit or hyphen, or more than 63 characters. Start with a lowercase letter.
- The same name twice in `buckets`.
- `system`, which is reserved for the built-in bucket. Pick another name.

:::

## Properties

<!-- sovrium:options BucketSchema depth=1 -->
