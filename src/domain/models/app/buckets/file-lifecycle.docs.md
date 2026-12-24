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

A file stays until you delete it, purge the record that holds it, or replace the attachment. Trashing a record keeps its files, so a restore brings them back.

| The record or its attachment is… | The file is…                          |
| -------------------------------- | ------------------------------------- |
| trashed, then restored           | kept                                  |
| purged                           | removed once the purge commits        |
| hard-deleted                     | **kept**, with nothing pointing at it |
| replaced, or cleared to null     | the previous file is removed          |
| still referenced by another one  | kept, even during a purge             |

## Constraints

- Purge when the file must go too. Purging and hard-deleting need an admin-equivalent role (see **Roles & RBAC**).
- Admins and operators read usage: what is stored now, live from the backend.
- The overview's series block counts uploads per hour over 24 hours, or per day over seven or thirty.
- In the bucket list, a rule a bucket leaves out reads `null`: the global cap, or every type.
- An automation's scratch files are swept once older than `STORAGE_TEMP_CLEANUP_AFTER`, 24 hours by default, when the next one is written.

## Prove it live

Purge a record holding an attachment, then download its key: it answers `404`. The overview's byte count drops by the file's size.
