# Bucket Permissions

> Five operations, one question each: who may upload, download, delete, and mint a signed URL for either direction.

`permissions` says who may act on a bucket's files: `all` (everyone), `authenticated` (anyone signed in) or a list of roles.

```yaml
buckets:
  - name: documents
    permissions:
      upload: [admin, editor]
      download: authenticated
      sign: authenticated # may hand out download links
      signUpload: [admin, editor]
      delete: [admin]
```

An admin-equivalent role (`admin`, or the app's highest role) always passes a role list.

## What an omitted operation allows

| Operation    | When omitted                                          |
| ------------ | ----------------------------------------------------- |
| `upload`     | anyone signed in; on a public bucket, admins only     |
| `download`   | anyone on a public bucket, anyone signed in otherwise |
| `delete`     | the file's uploader, or an admin                      |
| `sign`       | admins only                                           |
| `signUpload` | admins only                                           |

Declare `sign` to let members hand out links. Without `upload`, replacing a file at its key follows the `delete` rule.

:::details Who owns a file

- A file with no recorded uploader (older files, or files a form, an automation or `sovrium seed` stored with nobody signed in) is an admin's alone.
- Replacing a file keeps its first uploader. The person who replaced it cannot then delete it under the uploader rule.
- Earlier releases let any signed-in caller delete or replace any file when `delete` or `upload` was omitted. To keep that, declare `delete: authenticated` and `upload: authenticated`.

:::

## Conditions on each file

`fileRules` narrows an operation file by file, with a `when` condition like a table row rule and optional `exemptRoles`. A condition reads `uploadedBy`, `folder` (the key's first segment), `key` and `mimeType`, compared with `eq`, `neq` or `in`.

```yaml
buckets:
  - name: receipts
    permissions:
      upload: authenticated
      download: authenticated
      delete: authenticated
      fileRules:
        upload:
          when: { field: folder, operator: eq, value: $currentUser.id } # receipts/<your id>/...
        download:
          when: { field: uploadedBy, operator: eq, value: $currentUser.id }
          exemptRoles: [member]
        delete:
          when: { field: uploadedBy, operator: eq, value: $currentUser.id }
```

`download` also filters listings and links. `delete` also gates overwriting. A refused file answers as if it did not exist.

:::details Limits of file conditions

- A `download` condition also decides which files a writer may name in a record, and which attachment links a reader gets.
- A public bucket cannot declare a `download` condition. A bucket that declares one is private for every key, whatever `STORAGE_PUBLIC_PATHS` or `STORAGE_DEFAULT_ACCESS` say.
- The `upload` condition covers the files API and upload links. Record attachments, form files and automation writes follow their record's or form's rules.
- A run someone starts by hand is judged as that person. Other runs, the console and engine clean-ups are not narrowed.
- Links minted before a condition changed keep working until they expire: up to seven days, or an hour for an attachment link.
- Without a condition, whoever may read a record may open its private attachment for an hour.

:::

## `public: true` grants reads only

A public bucket serves every file to anyone, and a `download` permission cannot narrow it. Uploads stay admin-only unless you declare `upload`, and deletes follow `delete` as on a private bucket.

:::details Public buckets on an app without `auth`

- Nobody can sign in, so a public bucket takes uploads only with `upload: all`. The built-in `system` bucket still takes them, so file-upload forms keep working.
- Visitors delete or replace files only where `delete: all` or `upload: all` says so. On `system`, never: a form attachment goes away with its record.

:::

## What a refusal answers

| Request                                          | Answer |
| ------------------------------------------------ | ------ |
| a download refused, signed in or not             | `404`  |
| an upload, delete or signing request, signed out | `401`  |
| the same, signed in with the wrong role          | `404`  |

An upload's `400` and `413` checks run before permissions. With `sign: all` or `signUpload: all`, anyone can mint a link, signed in or not; to serve files to everyone, make the bucket public instead.

:::details How the built-in `system` bucket is guarded

For each file operation, `system` takes the strictest role list your declared buckets give it, so a key reserved to `admin` cannot be reached through `system`. `all`, `authenticated` and signing permissions do not carry over. You cannot declare `system` yourself: point an attachment field's `bucket` at a bucket you declare to give it its own rules.

:::

## Configuration

<!-- sovrium:options BucketPermissionsSchema -->
