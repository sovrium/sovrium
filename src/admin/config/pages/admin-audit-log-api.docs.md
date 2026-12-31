# Audit Log Read API

> Read the audit trail over HTTP: `GET /api/admin/audit-log` a page at a time, its filters, its CSV download and its facets.

Use when the person asks: "export who changed what last month", "list everything this user did", "get the audit log into a spreadsheet", "hide the read entries from the log".

## Operation

No operation ships for this yet: this is a read over HTTP with an admin session.

```bash
curl -H 'Cookie: <admin session>' 'http://localhost:3000/api/admin/audit-log?reads=false&limit=100'
```

## Constraints

- Admin-only; anyone else gets `404`.
- Entries come newest first, a page at a time. Follow `nextCursor` (`null` on the last page) and you never repeat or skip an entry.
- `?limit=` caps a page: 50 by default, 200 at most.
- `?actorId=`, `?action=`, `?transport=` and `?resourceType=` match exactly. `?q=` searches the actor email, action and resource id. `?from=` and `?to=` take a period. Filters combine.
- `?reads=false` hides entries that only record a read (an action ending in `.queried` or `.read`). `reads` other than `true` or `false` answers `400`.
- `?format=csv` downloads every matching entry, not a page. Cells starting with `=`, `+`, `-` or `@` are escaped for spreadsheets. The download is itself logged as `audit.export.queried`.
- `GET /api/admin/audit-log/facets` lists actors and actions, most frequent first. `GET /api/admin/audit-log/:id` answers one entry.
- Reading the trail writes nothing to it.
- The console page over the same reads is `/_admin/audit-log`. What gets logged and how long it is kept: **Activity Monitoring**.

## Prove it live

```bash
curl -H 'Cookie: <admin session>' -o audit.csv 'http://localhost:3000/api/admin/audit-log?format=csv&reads=false'
```

`audit.csv` holds every matching entry, and the next read of the trail lists an `audit.export.queried` entry naming you.
