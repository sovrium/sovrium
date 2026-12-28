# Activity Monitoring

> The app-wide activity log: who created, changed, deleted or shared which record, and when, filtered and paged, for each reader as far as she may see.

Use when the person asks: "who deleted this order", "show everything Alice changed this week", "an audit log of the app", "what happened on the invoices table today".

## Operation

Nothing to enable: read `GET /api/activity`, filtered and paged, and `GET /api/activity/:activityId` for one entry in full. For one record's field-by-field changes, read **Record History and Comments**.

```bash
curl -b cookies.txt "http://localhost:3000/api/activity?page=1&pageSize=20&tableName=orders&action=update&startDate=2026-12-01"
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

## Constraints on what is tracked

- Record changes: `create`, `update`, `delete`, `restore` and `permanent_delete` on any table record; `share` and `unshare` when a record is shared or a share removed, read by an admin alone. An update's entry holds only the fields it changed.
- Authentication events (sign-in, sign-up, password reset, session revocation), administrative actions (user creation, role changes, bans, schema publishes, force-deletes) and system events (migrations, account-deletion scheduling and purge).
- Role changes, impersonations, bans and admin-set passwords (`user.role.changed`, `user.impersonation.started`, `user.banned`, `user.password.set` and their pairs) are filtered through `GET /api/admin/audit-log?action=` instead; `GET /api/activity` filters record actions only.
- Beside `activities`, the list carries `entries`: what your AI agents did (**Agent Activity Entries**). Retention is in **Activity Retention**.

## Constraints on parameters

- `page` (default `1`); `pageSize` (default `50`, from `1` to `100`); `tableName`, one table by name; `userId`, one actor; `startDate`, entries at or after this ISO 8601 date.
- `action`: `create`, `update`, `delete`, `restore`, `permanent_delete`, `share` or `unshare`; the last two match nothing for anyone but an admin.
- `tableName`, `action` and `userId` hold 256 characters each; a longer one answers `400` naming it.

## Constraints on who may read it

- An admin (the built-in `admin` role or the app's top role, signed in with a passkey when `auth.passkeys.requireForAdmin` is on) reads the whole feed. Anyone else reads only the entries of tables and rows the records API lets her read, and `pagination.total` counts what she is shown. Anonymous requests answer `401`.
- A table you may read no row of is left out whole; `?tableName=` naming it answers as for a table that does not exist. An entry of a table the app no longer declares is shown to an admin only.
- One entry by id that you may not read answers `404`. One you may read keeps, in `changes`, only your readable fields. The list carries no `changes`.
- `?userId=` naming someone else answers `404` unless you are an admin.
- Another actor's email is shown only to an admin. You see your own email on your own entries.

## Prove it live

Update an order, then `GET /api/activity?tableName=orders&action=update`: the first entry names the order's `recordId` and your account.
