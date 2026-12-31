# File Lifecycle & Quotas

> When a file's bytes actually go away, reading current storage usage, and when an automation's scratch files are swept.

Use when the person asks: "do files go away when I delete a record?", "how much storage are we using?", "free up space from old uploads", "restore a trashed record with its files".

## Operation

No operation ships for this yet: a file goes with its record, as below. The size caps are **Storage Quotas & Upload Limits**.

## Config

```bash
curl https://app.example.com/api/admin/buckets/overview -H "Cookie: $ADMIN_SESSION" # bytes, files, buckets
curl https://app.example.com/api/admin/buckets -H "Cookie: $ADMIN_SESSION"          # each bucket and its rules
STORAGE_TEMP_CLEANUP_AFTER=0 # in milliseconds; 0 stops sweeping, a malformed value means 24 hours
```

A file stays until you delete it, purge the record that names it in an attachment or `signature` field, or clear or replace it in a field that holds one file. Trashing a record keeps its files, so a restore brings them back.

| The record or its attachment is…                                                    | The file is…                                                                  |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| trashed, then restored                                                              | kept                                                                          |
| purged, the file in an attachment field, a list included, or in a `signature` field | removed once the purge commits                                                |
| hard-deleted                                                                        | **kept**, with nothing pointing at it                                         |
| replaced, or cleared to null                                                        | removed if the person may delete it and nothing else names it; kept otherwise |
| still named by another record, field or list, or by a record in the trash           | kept, even during a purge                                                     |

## Constraints

- Purge when the files of a record must go too. Purging and hard-deleting need an admin-equivalent role (see **Roles & RBAC**).
- Who may delete a file is the bucket's `delete` rule (**Bucket Permissions**), asked of the person making the change. The field changes either way.
- A file left this way is deleted through the files API by its uploader or an admin. Nothing lists files that no record names.
- A batch update, an upsert, and taking files out of a list keep the old files, and a later purge leaves them.
- Admins and operators read usage: what is stored now, live from the backend.
- The overview's series block counts uploads per hour over 24 hours, or per day over seven or thirty.
- In the bucket list, a rule a bucket leaves out reads `null`: the global cap, or every type.
- An automation's scratch files are swept once older than `STORAGE_TEMP_CLEANUP_AFTER`, 24 hours by default, when the next one is written.

## Prove it live

Purge a record naming a file in an attachment field, then download its key: it answers `404`. The overview's byte count drops by the file's size.
