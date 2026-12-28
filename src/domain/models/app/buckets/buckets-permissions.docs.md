# Bucket Permissions

> Five operations, one question each: who may upload, download, delete, and mint a signed URL for either direction.

Use when the person asks: "only editors can upload documents", "let any member download files", "only admins delete files", "let members share a download link".

## Operation

No operation ships for this yet: edit the config below. `set_access` sets who sees a kind of thing, never a bucket.

## Config

```yaml
buckets:
  - name: documents
    permissions:
      upload: [admin, member]
      download: authenticated
      sign: authenticated # may hand out download links
      signUpload: [admin, member] # may hand out upload links
      delete: [admin]
```

Each operation under `permissions` takes `all` (everyone), `authenticated` (anyone signed in) or a list of roles. An admin-equivalent role (`admin`, or the app's highest role) always passes a role list. To narrow an operation file by file (each member sees only their own uploads): **Bucket File Rules**.

## Constraints on omitted operations

- `upload` omitted: anyone signed in; on a public bucket, admins only.
- `download` omitted: anyone on a public bucket, anyone signed in otherwise.
- `delete` omitted: the file's uploader, or an admin. The same rule decides whether clearing or replacing a field removes its file.
- `sign` and `signUpload` omitted: admins only. Declare `sign` to let members hand out links.
- Without `upload`, replacing a file at its key follows the `delete` rule.
- A file with no recorded uploader (older files, or files a form, an automation or `sovrium seed` stored with nobody signed in) is an admin's alone.
- Replacing a file keeps its first uploader. The person who replaced it cannot then delete it under the uploader rule.
- Files the engine keeps for a signing follow the signing: they open for the readers of its record. Permissions here narrow that, never widen it.
- Earlier releases let any signed-in caller delete or replace any file when `delete` or `upload` was omitted. To keep that, declare `delete: authenticated` and `upload: authenticated`.

## Constraints on public buckets and refusals

- `public: true` grants reads only: every file is served to anyone, and a `download` permission cannot narrow it. Uploads stay admin-only unless you declare `upload`; deletes follow `delete` as on a private bucket.
- On an app without `auth`, nobody can sign in, so a public bucket takes uploads only with `upload: all`. The built-in `system` bucket still takes them, so file-upload forms keep working.
- On an app without `auth`, visitors delete or replace files only where `delete: all` or `upload: all` says so. On `system`, never: a form attachment kept in a `single-attachment` field goes away when its record is purged and no other record names it.
- A refused download answers `404`, signed in or not.
- In an app serving several organisations, a file belongs to the one its uploader works in, and answers `404` to every other. A file of none (stored by staff, a visitor, or an automation attaching it to nothing) is read and listed by staff alone, whatever `download` says, and nobody else may name it in a record. One exception: a person working in no organisation names the file she uploaded herself in a record she creates in a shared table.
- A file of none opens to others in four cases only: a public bucket, a record of a shared table that names it, for whoever reads that record, a profile picture, and a signed link. Only staff replace or remove it, whatever `delete` says, except a profile picture.
- A customer's record names a file of none only where a record of a shared table shows it to her; a public bucket opens it to be read, not to be attached. A file sent before joining is sent again from the organisation.
- A refused upload, delete or signing request answers `401` signed out, and `404` signed in with the wrong role.
- To a person who may not use it, a bucket answers exactly as one that does not exist, whatever is asked of it.
- An upload's permission is judged first, before its `400` and `413` checks.
- With `sign: all` or `signUpload: all`, anyone can mint a link, signed in or not. To serve files to everyone, make the bucket public instead.
- For each file operation, `system` takes the strictest role list your declared buckets give it, so a key reserved to `admin` cannot be reached through `system`. `all`, `authenticated` and signing permissions do not carry over.
- You cannot declare `system` yourself: point an attachment field's `bucket` at a bucket you declare to give it its own rules.

## Prove it live

Sign in as a `viewer` and `POST /api/buckets/documents/files`: it answers `404`. The same request as a `member` answers `201`; signed out, `401`.

## Configuration

<!-- sovrium:options BucketPermissionsSchema -->
