# Upgrade to 0.48: webhook and index keys removed

> The table webhook retry keys and the index keys Sovrium 0.48 removes: retries follow one backoff, and the engine builds the indexes its reads need.

Use when the person asks: "validate refuses indexes on my table", "where do I set webhook retry delays now?", "indexed is refused since 0.48".

## Operation

No operation ships for this yet: delete or move each key where `sovrium validate` points.

```bash
sovrium validate app.yaml    # with 0.48: names each removed key
sovrium advise --database    # names each older index a derived one now covers
```

## Upgrading from 0.47 to 0.48: webhook retries

| Removed                                  | Replace with                                                                                                                             |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `tables[].webhooks[].retry.backoff`      | Nothing: every retry follows exponential backoff with full jitter, or waits the `Retry-After` a busy receiver names. Keep `maxAttempts`. |
| `tables[].webhooks[].retry.initialDelay` | Nothing: the first retry waits a random share of one second, or the receiver's `Retry-After`. Keep `maxAttempts`.                        |
| `tables[].webhooks[].retry.maxDelay`     | Nothing: a retry waits at most sixty seconds, or the receiver's `Retry-After`, at most one hour. Keep `maxAttempts`.                     |

## Upgrading from 0.47 to 0.48: indexes

| Removed            | Replace with                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fields[].indexed` | Nothing: the engine indexes a field when a view, a page or component data source, a row rule or the retention sweep compares it or sorts on it. Delete the key. An index an earlier version built from it stays in the database; `sovrium advise --database` names each one a derived index now covers.                                                                  |
| `tables[].indexes` | A unique entry becomes an entry of the table's `unique`, with the same `fields`, its `where` and its `name`, so the index keeps its name. A read needs nothing: the engine indexes every view, so describe as a view a read an outside client makes (an API caller, a report). Any other index is a statement of your own on the database, which the engine never drops. |

## Prove it live

`sovrium advise --database` lists each index an earlier version built as `superseded-index` when a derived one covers it.
