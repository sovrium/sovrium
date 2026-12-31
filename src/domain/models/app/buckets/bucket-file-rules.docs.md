# Bucket File Rules

> Narrow a bucket's upload, download or delete permission file by file, with a condition on who uploaded it, its folder, its key or its type.

Use when the person asks: "each member only sees the receipts they uploaded", "people can only delete their own files", "upload only into your own folder", "managers see every file".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] } # a condition on $currentUser needs sign-in
buckets:
  - name: receipts
    permissions:
      upload: authenticated
      download: authenticated
      delete: authenticated
      fileRules:
        upload: { when: { field: folder, operator: eq, value: $currentUser.id } } # receipts/<your id>/...
        download:
          when: { field: uploadedBy, operator: eq, value: $currentUser.id }
          exemptRoles: [member] # members see every receipt, viewers only their own
        delete: { when: { field: uploadedBy, operator: eq, value: $currentUser.id } }
```

`fileRules` narrows an operation's permission with a `when` condition written like a table row rule, and optional `exemptRoles`. It never widens it: an admin, and a role in `exemptRoles`, is not narrowed.

## Constraints on conditions

- A condition reads `uploadedBy`, `folder` (the key's first segment), `key` and `mimeType`, compared with `eq`, `neq` or `in`, in `and`/`or` groups, with literals or `$currentUser` values. `contains` is refused, since each field holds one value.
- A refused file answers as if it did not exist.
- `download` also filters listings and links: it decides which files a listing returns, which files a writer may name in a record, and which attachment links a reader gets.
- `delete` also gates overwriting.
- The `upload` condition covers the files API and upload links. Record attachments, form files and automation writes follow their record's or form's rules.

## Constraints on scope

- A public bucket cannot declare a `download` condition. A bucket that declares one is private for every key, whatever `STORAGE_PUBLIC_PATHS` or `STORAGE_DEFAULT_ACCESS` say.
- A run someone starts by hand is judged as that person. Other runs, the console and engine clean-ups are not narrowed.
- Links minted before a condition changed keep working until they expire: up to seven days, or an hour for an attachment link.
- Without a condition, whoever may read a record may open its private attachment for an hour.

## Prove it live

Upload a receipt as a member, then list `GET /api/buckets/receipts/files` as a `viewer`: the receipt is not listed, and its download answers `404`. The same listing as another member shows it.
