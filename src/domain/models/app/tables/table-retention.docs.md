# Table Retention

> Keep a table to a fixed window (which rows a daily sweep deletes, when it runs, and what it leaves alone), and what a busy table costs its activity log.

Add `retention` to a table whose rows only accumulate, such as an event log, and a daily sweep deletes its oldest rows for good. Without it, rows stay until someone deletes them.

```yaml
tables:
  - id: 1
    name: events
    fields:
      - { id: 1, name: message, type: long-text }
      - { id: 2, name: received_at, type: datetime }
    retention:
      field: received_at # left out, the window counts from created_at
      days: 30
  - id: 2
    name: uptime_checks
    fields:
      - { id: 1, name: status, type: single-line-text }
    retention:
      days: 7
```

## Which rows go

A row goes once its `field` falls before the start of the day `days` days ago, in the operator timezone (`SOVRIUM_TIMEZONE`, UTC when unset). With `days: 30`, a sweep on 1 October keeps every row from 1 September onwards. A row whose field is empty is kept.

`field` names a `date`, `datetime`, `created-at` or `updated-at` field, or the table's own `created_at` or `updated_at`.

## What the sweep does

The sweep runs daily at 03:30 in the operator timezone, never at startup, and nothing runs it early. It deletes for good: the rows skip the trash and cannot be restored. It starts no automation, sends no webhook and writes no record history. The server log gets one line per table with the number of rows deleted.

:::details What the sweep keeps, and when it fails

- A row that another table points at through a link with `onDelete: restrict` is kept, and counted as kept in the log line. Under `cascade` or `set-null`, linked rows follow the link's rule.
- A trashed row inside the window stays restorable; one past it is deleted like any other.
- A table frozen by an approval request is swept too. A request on a removed record ends `cancelled`.
- A `field` the table lacks or of another type, or a `days` that is not a whole number from 1 to 36500, is refused at load.
- A sweep the database refuses (a read-only standby, for instance) is logged with the table and the rows that were due. The next day's sweep runs regardless. A PostgreSQL server that ran out of disk still accepts the sweep, so it keeps freeing space.
- On SQLite, deleted rows free space inside the file; the file only shrinks after a `VACUUM`.

:::

## A busy table and the activity log

Every table is logged.

:::details What a busy table costs its log

- An update's entry holds only the fields it changed, so the log grows with the changes, not the rows. Entries age out after one year, whatever the table's `retention`.

:::

## Configuration

<!-- sovrium:options TableRetentionSchema -->
