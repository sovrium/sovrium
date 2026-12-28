# Activity Retention

> How long activity entries, the audit log and soft-deleted rows are kept, what erasing an account leaves behind, and how to confirm the daily sweep ran.

Use when the person asks: "how long is the activity log kept", "delete old logs automatically", "what is left after we erase a user", "prove a GDPR erasure happened".

## Operation

Nothing to enable: activity entries are kept one year, then deleted for good by a daily sweep at 03:15 in `SOVRIUM_TIMEZONE` (UTC when unset). Each run writes one `[activity-log-retention]` line to the server log, zero included.

```bash
SOVRIUM_TIMEZONE=Europe/Paris sovrium start app.yaml
```

## Constraints on each store

- Activity log: 1 year, swept daily. An operational change feed; it carries record content, so it ages out.
- Canonical audit log: retained, no expiry window. The compliance record of who did what, including the `account.deletion.purged` entry that proves an erasure happened; a control that must outlive a person cannot expire on a timer.
- Soft-deleted source rows: kept until you remove them. No timer purges them unless the table declares a `retention` window (**Table Retention**), which deletes them with the rest of its rows once they are old enough.
- There is no `ECO_RETENTION_PURGE_DAYS`; setting it does nothing.

## Constraints on erasure and the sweep

- When an account is erased, its entries keep the act but lose the actor link and the email. The `account.deletion.purged` entry keeps the one copy of the address, as proof of the erasure. One erased account has one `account.deletion.purged` entry, however many times it was asked for.
- On a PostgreSQL that has run out of disk, the sweep still runs and frees space.
- A sweep the server refuses, as a standby does, is logged and retried the next day.

## Prove it live

After 03:15 local time, the server log holds one `[activity-log-retention]` line naming how many entries it deleted.
