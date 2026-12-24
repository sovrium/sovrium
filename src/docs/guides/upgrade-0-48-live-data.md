# Upgrade to 0.48: live data keys removed

> The refresh, polling and refetch keys Sovrium 0.48 removes: a page now follows its tables live and refreshes what a write changed.

Use when the person asks: "refreshMode is refused since 0.48", "refetch is refused in my onSuccess", "how do I make my page update live now?".

## Operation

No operation ships for this yet: delete each line where `sovrium validate` points.

```bash
sovrium validate app.yaml   # with 0.48: names each removed key and its replacement
```

## Upgrading from 0.47 to 0.48: data sources

| Removed                                                                   | Replace with                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refreshMode` on a data source (a component's, a tab's count, a drawer's) | Nothing: a component bound to a table follows it live for every signed-in reader and is refreshed after every write on the page. A `table` with no `columns` no longer edits in place: declare its columns, with `editable: true` on those to edit. Delete the line. |
| `pollIntervalMs` on a data source bound to a table                        | Nothing: it only paced `refreshMode: poll`. Delete the line. It stays on a `system` read.                                                                                                                                                                            |
| `refreshMode` inside a `system` read, a KPI's included                    | `pollIntervalMs` alone re-reads the endpoint on its interval; a read without it is read once. Delete the line, and write `pollIntervalMs: 30000` where `refreshMode: poll` had no interval.                                                                          |

## Upgrading from 0.47 to 0.48: writes and comments

| Removed                                                                                           | Replace with                                                                                                                                     |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `refetch` in an `onSuccess` (a button's, an automation action's, an endpoint form's, an upload's) | Nothing: a write refreshes every element of the page reading what it changed. Delete the line. To read the whole page again, use `reload: true`. |
| `refreshMode` on `comments`                                                                       | Nothing: an open thread follows its record live for every signed-in reader. Delete the line.                                                     |

## Prove it live

Edit a record in one tab: a second signed-in tab on the same table shows the change without a reload.
