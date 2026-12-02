# Activity Monitoring

> System-wide activity logging (record CRUD, authentication events and administrative actions) with filtering, pagination, and an audit trail that outlives the rows it describes.

The activity log answers "who did what, when" across the whole app: record changes, sign-ins and administrative actions. Read it through the API, filtered and paged.

```text
GET /api/activity?page=1&pageSize=20&tableName=orders&action=update
```

```json
{
  "activities": [
    {
      "id": "act_123",
      "action": "update",
      "tableName": "orders",
      "recordId": "456",
      "createdAt": "2025-01-15T10:30:00Z",
      "user": { "id": "1", "name": "Alice" }
    }
  ],
  "pagination": { "total": 150, "page": 1, "pageSize": 20, "totalPages": 8 }
}
```

| Endpoint                        | Description                                     |
| ------------------------------- | ----------------------------------------------- |
| `GET /api/activity`             | Paginated, filterable list of activity entries. |
| `GET /api/activity/:activityId` | Full detail for a single activity entry.        |

For one record's field-by-field changes, read **Record History and Comments** instead.

## What gets tracked

| Category                   | Examples                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Record CRUD**            | `create`, `update`, `delete`, `restore` and `permanent_delete` on any table record; `share` and `unshare` when a record is shared or a share removed, read by an admin alone. |
| **Authentication events**  | Sign-in, sign-up, password reset, session revocation.                                                                                                                         |
| **Administrative actions** | User creation, role changes, bans, schema publishes, force-deletes.                                                                                                           |
| **System events**          | Migrations, account-deletion scheduling and purge.                                                                                                                            |

An update's entry holds only the fields it changed. Role changes, impersonations, bans and admin-set passwords (`user.role.changed`, `user.impersonation.started`, `user.banned`, `user.password.set` and their pairs) are filtered through `GET /api/admin/audit-log?action=` instead; `GET /api/activity` filters record actions only.

## Query parameters

| Parameter   | Type   | Description                                                                                                                                              |
| ----------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page`      | number | Page number (default: `1`).                                                                                                                              |
| `pageSize`  | number | Entries per page (default: `50`, from `1` to `100`).                                                                                                     |
| `tableName` | string | Filter to a single table by name.                                                                                                                        |
| `action`    | string | Filter by action: `create`, `update`, `delete`, `restore`, `permanent_delete`, `share` or `unshare`; the last two match nothing for anyone but an admin. |
| `userId`    | string | Filter to one actor. See the access rule below.                                                                                                          |
| `startDate` | string | Only entries created at or after this ISO 8601 date.                                                                                                     |

## Who may read it

An admin reads the whole feed. Anyone else reads only the entries of tables and rows the records API lets her read, and `pagination.total` counts what she is shown. Anonymous requests answer `401`.

:::details Reading rules at the edges

- An admin is the built-in `admin` role or the app's top role.
- A table you may read no row of is left out whole; `?tableName=` naming it answers as for a table that does not exist. An entry of a table the app no longer declares is shown to an admin only.
- One entry by id that you may not read answers `404`. One you may read keeps, in `changes`, only your readable fields. The list carries no `changes`.
- `?userId=` naming someone else answers `404` unless you are an admin.
- Another actor's email is shown only to an admin. You see your own email on your own entries.

:::

### AI agent entries

Beside `activities`, the list carries `entries`: what your AI agents did, and the human decisions on the actions they queued for approval.

:::details Who sees agent entries

- An approval decision (`approval.approved` or `approval.rejected`) carries `approvalId`, `agentName` and the deciding `actor`. A non-admin sees the decisions she made and those on runs she started.
- An agent action carries `agentName`, an `actor` of type `agent`, `targetTable` and, when known, `recordId`. A non-admin sees it as she would see that record. An action with no row id is left out on a table with a row-level rule that applies to her.
- An action that touched no table is shown to whoever started its run. A scheduled run has no starter.

:::

## Retention

Activity entries are kept one year, then deleted for good by a daily sweep at 03:15 in `SOVRIUM_TIMEZONE` (UTC when unset). Each run writes one `[activity-log-retention]` line to the server log, zero included.

| Store                        | Lifetime                   | Why                                                                                                                                                                                       |
| ---------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Activity log** (this page) | 1 year, swept daily        | An operational change feed. It carries record content, so it ages out.                                                                                                                    |
| **Canonical audit log**      | Retained, no expiry window | The compliance record of who did what, including the `account.deletion.purged` entry that proves an erasure happened. A control that must outlive a person cannot expire on a timer.      |
| **Soft-deleted source rows** | Kept until you remove them | Recoverable tombstones. No timer purges them unless the table declares a `retention` window (see Table Retention), which deletes them with the rest of its rows once they are old enough. |

:::details Retention and erasure details

- There is no `ECO_RETENTION_PURGE_DAYS`; setting it does nothing. Soft-deleted rows stay until you delete them or a table `retention` window does.
- When an account is erased, its entries keep the act but lose the actor link and the email. The `account.deletion.purged` entry keeps the one copy of the address, as proof of the erasure.
- On a PostgreSQL that has run out of disk, the sweep still runs and frees space. A sweep the server refuses, as a standby does, is logged and retried the next day.

:::

## Related reading

- **Record History and Comments**: field-level before-and-after diffs per record.
- **Soft Delete and Restore**: recoverable deletes and the `deleted_at` tombstone.
- **Admin Dashboard**: the operator read API over the rest of the platform.
- **GDPR & Privacy**: erasure records and the audit trail of deletion.
- **User Management**: the admin actions that produce activity entries.
