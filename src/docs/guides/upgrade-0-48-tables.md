# Upgrade to 0.48: table keys removed

> The table keys Sovrium 0.48 removes because the engine now decides them: force delete, view refresh on migration, concurrent refresh, access methods, the activity log switch and guest comment spam settings.

Use when the person asks: "validate refuses allowForceDelete", "refreshOnMigration is refused since 0.48", "where did activityLog go?", "spamProtection is refused on my comments".

## Operation

No operation ships for this yet: delete each key where `sovrium validate` points.

```bash
sovrium validate app.yaml   # with 0.48: names each removed key and its replacement
```

## Upgrading from 0.47 to 0.48: tables

| Removed                                 | Replace with                                                                                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tables[].allowForceDelete`             | Nothing: it was never read. Delete the key. A record is erased for good with `?permanent=true` on its `DELETE`, which only an admin may send, on every table.                                                 |
| `tables[].views[].refreshOnMigration`   | Nothing: every migration that changes a materialized view, or a table it reads, recreates it with fresh rows. Delete the key; `refresh.schedule` and `sovrium refresh` still recompute it between migrations. |
| `tables[].views[].refresh.concurrently` | `refresh.key`: a materialized view that names its key is always recomputed without blocking its readers. Delete `concurrently`.                                                                               |

## Upgrading from 0.47 to 0.48: storage and the activity log

| Removed                  | Replace with                                                                                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres.accessMethods` | `DATABASE_TABLE_ACCESS_METHOD` on the server: every table the engine creates is placed in that method, and a table created before keeps the one it has. Delete the key. |
| `tables[].activityLog`   | Nothing: every table is logged, and each activity entry holds only the fields a write changed. Delete the key.                                                          |

## Upgrading from 0.47 to 0.48: guest comments

| Removed                                           | Replace with                                                                                                                                              |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tables[].comments.spamProtection.honeypot`       | Nothing: every guest comment form carries the honeypot, always on. Delete the key; `maxLinksBeforeModeration` and `blockedWords` stay.                    |
| `tables[].comments.spamProtection.rateLimitPerIp` | Nothing: guest comments take at most five comments a minute from one address, always. Delete the key; `maxLinksBeforeModeration` and `blockedWords` stay. |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`, and `sovrium refresh` still recomputes a materialized view on demand.
